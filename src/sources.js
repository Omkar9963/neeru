// Everything that comes over the network. No keys, no server of our own.
import { dailyWeather, isoToDay, dayToIso, msToDay } from './engine.js'

const PC = 'https://planetarycomputer.microsoft.com/api'
const HOURLY = 'temperature_2m,dew_point_2m,wind_speed_10m,shortwave_radiation,precipitation'

async function get(url, options = {}, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, options)
      if (r.ok) return r
      if (r.status === 429 && /daily|hourly/i.test(await r.clone().text().catch(() => ''))) throw Object.assign(new Error('weather-limit'), { final: true })
      if (r.status < 500 && r.status !== 429) throw Object.assign(new Error('HTTP ' + r.status), { final: true })
      throw new Error('HTTP ' + r.status)
    } catch (e) {
      if (e.name === 'AbortError' || e.final || i >= tries - 1) throw e
      await new Promise((ok) => setTimeout(ok, 500 * 2 ** i))
    }
  }
}

/* ---------- Weather: ECMWF through Open-Meteo ---------- */

// Weather is kept for 3 hours, which spares the free service; if it does not answer, up to 2 days old weather is used
async function weatherJson(url, signal) {
  const c = 'caches' in self ? await caches.open('neeru-weather-1').catch(() => null) : null, hit = c && await c.match(url)
  const age = hit ? (Date.now() - Number(hit.headers.get('x-saved'))) / 36e5 : Infinity
  if (age < 3) return hit.json()
  try {
    const text = await (await get(url, { signal })).text()
    c?.put(url, new Response(text, { headers: { 'x-saved': String(Date.now()) } })).catch(() => {})
    return JSON.parse(text)
  } catch (e) { if (age < 48 && !signal?.aborted) return hit.json(); throw e }
}

export async function loadWeather([lon, lat], fromDay, toDay, signal) {
  const q = `latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&hourly=${HOURLY}&wind_speed_unit=ms&timezone=auto`
  const about = msToDay(Date.now(), Math.round(lon / 15) * 3600)
  let days = {}, info = null
  if (fromDay < about - 13) {
    info = await weatherJson(`https://archive-api.open-meteo.com/v1/archive?${q}&start_date=${dayToIso(fromDay)}&end_date=${dayToIso(Math.min(toDay, about - 10))}`, signal)
    days = dailyWeather(info.hourly)
  }
  if (toDay > about - 11) { // the last two weeks and the week ahead
    info = await weatherJson(`https://api.open-meteo.com/v1/forecast?${q}&past_days=14&forecast_days=8`, signal)
    days = { ...days, ...dailyWeather(info.hourly) }
  }
  return { days, today: msToDay(Date.now(), info.utc_offset_seconds), offset: info.utc_offset_seconds, elev: info.elevation }
}

/* ---------- Satellite: Sentinel-2 L2A through Microsoft Planetary Computer ---------- */

export async function listScenes(point, zone, fromDay, toDay, signal) {
  const body = {
    collections: ['sentinel-2-l2a'], intersects: { type: 'Point', coordinates: point }, limit: 500,
    datetime: `${dayToIso(fromDay - 1)}T00:00:00Z/${dayToIso(toDay + 1)}T00:00:00Z`,
    fields: { include: ['id', 'properties.datetime', 'properties.eo:cloud_cover', 'properties.s2:processing_baseline'], exclude: ['links', 'assets', 'geometry', 'bbox'] }
  }
  const j = await (await get(`${PC}/stac/v1/search`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })).json()
  // One tile per overpass is enough: keep the least cloudy one
  const best = new Map(), own = j.features.filter((f) => Number(/_T(\d\d)/.exec(f.id)?.[1]) === zone) // tiles on the same pixel grid
  for (const f of own.length ? own : j.features) {
    const p = f.properties, key = p.datetime.slice(0, 10), cloud = p['eo:cloud_cover'] ?? 100
    if (cloud >= 85) continue
    if (!best.has(key) || cloud < best.get(key).cloud) best.set(key, { id: f.id, time: Date.parse(p.datetime), cloud, baseline: parseFloat(p['s2:processing_baseline']) || 0 })
  }
  return [...best.values()].sort((a, b) => b.time - a.time)
}

let store
const openStore = () => (store ??= 'caches' in self ? caches.open('neeru-sentinel-2').catch(() => null) : Promise.resolve(null))

async function getStored(url, signal) {
  const c = await openStore()
  const hit = c && await c.match(url)
  if (hit) return hit.arrayBuffer()
  const r = await get(url, { signal })
  if (c) c.put(url, r.clone()).catch(() => {})
  return r.arrayBuffer()
}

// One slow picture must not hold up the rest: 25 seconds, then one more try
async function patient(ask, signal) {
  const limit = (ms) => (AbortSignal.any && AbortSignal.timeout ? AbortSignal.any([signal, AbortSignal.timeout(ms)].filter(Boolean)) : signal)
  try { return await ask(limit(25000)) } catch (e) { if (signal?.aborted) throw e; return ask(limit(40000)) }
}

// .npy, little endian uint16, shape (bands, h, w)
export function readNpy(buf) {
  const v = new DataView(buf), major = v.getUint8(6)
  const start = major === 1 ? 10 + v.getUint16(8, true) : 12 + v.getUint32(8, true)
  const head = new TextDecoder('latin1').decode(new Uint8Array(buf, 8, start - 8))
  if (!/<u2/.test(head)) throw new Error('Unexpected image format')
  return new Uint16Array(buf.slice(start))
}

// Scene -> field mean of NDVI and blue, share of clear pixels and the NDVI of every pixel (no number where cloudy)
export function readScene(px, scene, grid, offset) {
  const n = grid.w * grid.h, off = scene.baseline >= 4 ? 1000 : 0
  const ndvi = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const r = px[n + i] - off, q = px[2 * n + i] - off
    const s = px[3 * n + i]
    ndvi[i] = s >= 4 && s <= 7 && r + q > 0 ? Math.max(-0.2, Math.min(1, (q - r) / (q + r))) : NaN
  }
  let clear = 0, blue = 0, sum = 0, m = 0
  const whole = grid.share.reduce((a, b) => a + b, 0)
  grid.use.forEach((i, k) => { // weighted by the part of the pixel inside the field
    const a = grid.share[k]; blue += (a * (px[i] - off)) / 1e4
    if (Number.isFinite(ndvi[i])) { clear += a; sum += a * ndvi[i]; m += a }
  })
  return { id: scene.id, day: msToDay(scene.time, offset), clear: clear / whole, blue: blue / whole, ndvi: m ? sum / m : NaN, grid: ndvi }
}

export async function loadScenes(scenes, grid, offset, onScene, signal) {
  const queue = scenes.slice(), out = []
  let failed = 0
  const work = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const url = `${PC}/data/v1/item/bbox/${grid.utm.join(',')}/${grid.w}x${grid.h}.npy?collection=sentinel-2-l2a&item=${s.id}&assets=B02&assets=B04&assets=B08&assets=SCL&asset_as_band=true&coord_crs=EPSG:${grid.epsg}&dst_crs=EPSG:${grid.epsg}`
      try {
        const r = readScene(readNpy(await patient((x) => getStored(url, x), signal)), s, grid, offset)
        out.push(r); onScene?.(r, out.length, scenes.length)
      } catch (e) {
        if (signal?.aborted) throw e
        failed++; onScene?.(null, out.length, scenes.length)
      }
    }
  }
  await Promise.all(Array.from({ length: 20 }, work))
  if (scenes.length && failed > scenes.length / 2) throw new Error('satellite')
  return { scenes: out, failed }
}

/* ---------- Place search ---------- */

export async function findPlace(text, near, signal) {
  const m = text.trim().match(/^(-?\d{1,2}(?:\.\d+)?)[\s,]+(-?\d{1,3}(?:\.\d+)?)$/)
  if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) return [{ name: `${m[1]}, ${m[2]}`, detail: 'Coordinates', at: [+m[2], +m[1]] }]
  const bias = near ? `&lon=${near[0].toFixed(2)}&lat=${near[1].toFixed(2)}` : ''
  const j = await (await get(`https://photon.komoot.io/api/?limit=5&lang=en&q=${encodeURIComponent(text)}${bias}`, { signal }, 2)).json()
  return j.features.map((f) => ({
    name: f.properties.name || f.properties.street || text,
    detail: [f.properties.district || f.properties.county, f.properties.state, f.properties.country].filter(Boolean).join(', '),
    at: f.geometry.coordinates
  }))
}
export { isoToDay }
