// All arithmetic of the app. No network, no DOM.
// Days are whole day numbers counted from 1970-01-01 in the local time of the field.

const DAY_MS = 86400000
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length

export function isoToDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null
  const n = Math.round(Date.parse(s + 'T00:00:00Z') / DAY_MS)
  return Number.isFinite(n) && dayToIso(n) === s ? n : null
}
export const dayToIso = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10)
export const msToDay = (ms, offsetSec) => Math.floor((ms / 1000 + offsetSec) / 86400)
export function dayOfYear(n) {
  const y = new Date(n * DAY_MS).getUTCFullYear()
  return n - Math.round(Date.UTC(y, 0, 1) / DAY_MS) + 1
}

/* ---------- Reference ET (FAO-56 Penman-Monteith) ---------- */

export const satVP = (T) => 0.6108 * Math.exp((17.27 * T) / (T + 237.3)) // Eq. 11

export function extraRad(latDeg, J) { // Eq. 21
  const phi = (latDeg * Math.PI) / 180
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * J) / 365)
  const dec = 0.409 * Math.sin((2 * Math.PI * J) / 365 - 1.39)
  const ws = Math.acos(clamp(-Math.tan(phi) * Math.tan(dec), -1, 1))
  return ((24 * 60) / Math.PI) * 0.082 * dr *
    (ws * Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.sin(ws))
}

// w: tmax, tmin °C; ea kPa; u2 m/s; rs MJ/m²/day. site: lat, elev. Returns mm/day (Eq. 6, G = 0)
export function referenceET(w, site, J) {
  const T = (w.tmax + w.tmin) / 2
  const delta = (4098 * satVP(T)) / (T + 237.3) ** 2
  const P = 101.3 * ((293 - 0.0065 * site.elev) / 293) ** 5.26
  const gamma = 0.000665 * P
  const vpd = Math.max(0, (satVP(w.tmax) + satVP(w.tmin)) / 2 - w.ea)
  const rso = (0.75 + 2e-5 * site.elev) * extraRad(site.lat, J)
  const tk4 = ((w.tmax + 273.16) ** 4 + (w.tmin + 273.16) ** 4) / 2
  const rnl = 4.903e-9 * tk4 * (0.34 - 0.14 * Math.sqrt(w.ea)) * (1.35 * clamp(w.rs / rso, 0.3, 1) - 0.35)
  const rn = 0.77 * w.rs - rnl
  const et = (0.408 * delta * rn + ((gamma * 900) / (T + 273)) * w.u2 * vpd) / (delta + gamma * (1 + 0.34 * w.u2))
  return Math.max(0, et)
}

// Hourly series (local time) -> {day: weather}. Only days with 24 complete hours.
export function dailyWeather(h) {
  const out = {}
  for (let i = 0; i + 23 < h.time.length; i += 24) {
    const cut = (k) => h[k].slice(i, i + 24)
    const t = cut('temperature_2m'), d = cut('dew_point_2m'), v = cut('wind_speed_10m'), s = cut('shortwave_radiation'), p = cut('precipitation')
    if ([t, d, v, s].some((a) => a.some((x) => x === null || x === undefined))) continue
    out[isoToDay(h.time[i].slice(0, 10))] = {
      tmax: Math.max(...t), tmin: Math.min(...t), ea: mean(d.map(satVP)),
      u2: mean(v) * 0.748, // 10 m to 2 m, Eq. 47
      rs: s.reduce((a, x) => a + x, 0) * 0.0036, rain: p.reduce((a, x) => a + (x || 0), 0)
    }
  }
  return out
}

/* ---------- Crop coefficient from NDVI, soil evaporation, root zone ---------- */

export const EQUATION = { slope: 1.44, intercept: -0.1 } // Campos et al. (2010)
const KCB_MAX = 1.15, KC_MAX = 1.2, KC_FLOODED = 1.05
const NDVI_BARE = 0.15, NDVI_FULL = 0.85, NDVI_CROP = 0.3, NDVI_GREEN = 0.4
const ROOT_DEPTH = 0.6, DEPLETION = 0.5
export const IMAGE_OK_DAYS = 15
export const SPIN_UP = 15
export const LOOKBACK = 40

// tew, rew: mm that can evaporate from the top soil (all, easily). awc: mm of water per m of soil. FAO-56 Table 19, middle values
export const SOILS = {
  loam: { name: 'Loam, or not known', tew: 19, rew: 9, awc: 155 },
  sand: { name: 'Sandy', tew: 9, rew: 4.5, awc: 85 },
  clay: { name: 'Clay or black soil', tew: 25.5, rew: 10, awc: 160 }
}

export const kcbFromNdvi = (n, eq) => clamp(eq.slope * n + eq.intercept, 0, KCB_MAX)

// days: [{ndvi, eto, rain, irrigated, auto}] in order. opt: eq, soil, soilEvap, flooded
export function kcDaily(days, opt) {
  const { soil } = opt
  const taw = soil.awc * ROOT_DEPTH
  let de = 0.7 * soil.tew, dr = 0 // mm missing from the top soil and from the root zone
  return days.map((x) => {
    if (x.ndvi === null) return null
    const kcb = kcbFromNdvi(x.ndvi, opt.eq)
    let ke = 0, irrigated = !!x.irrigated
    de = Math.max(0, de - x.rain)
    dr = Math.max(0, dr - x.rain)
    if (x.auto && dr >= DEPLETION * taw && x.ndvi >= NDVI_CROP) irrigated = true
    if (irrigated) { de = 0; dr = 0 }
    if (opt.soilEvap) {
      const bare = 1 - clamp((x.ndvi - NDVI_BARE) / (NDVI_FULL - NDVI_BARE), 0.01, 0.99)
      const kcMax = Math.max(KC_MAX, kcb + 0.05)
      const kr = de <= soil.rew ? 1 : Math.max(0, (soil.tew - de) / (soil.tew - soil.rew))
      ke = Math.min(kr * (kcMax - kcb), bare * kcMax)
      if (x.eto) {
        ke = Math.min(ke, ((soil.tew - de) * bare) / x.eto)
        de += (ke * x.eto) / bare
      }
    }
    let kc = kcb + ke
    if (opt.flooded && kc < KC_FLOODED) { ke += KC_FLOODED - kc; kc = KC_FLOODED; de = 0; dr = 0 }
    const wetTop = 1 - de / soil.tew
    dr = Math.min(taw, dr + kc * (x.eto || 0))
    return { kc, kcb, ke, irrigated, empty: dr >= taw, topSoil: clamp(wetTop, 0, 1), rootZone: 1 - dr / taw }
  })
}

// images {day: value} -> per day: seen (last image up to that day) and final (interpolated, then held)
export function dailyNdvi(images, d0, d1) {
  const ds = Object.keys(images).map(Number).sort((a, b) => a - b)
  const out = {}
  let k = -1
  for (let d = d0; d <= d1; d++) {
    while (k + 1 < ds.length && ds[k + 1] <= d) k++
    const p = k >= 0 ? ds[k] : null, n = k + 1 < ds.length ? ds[k + 1] : null
    const o = { seen: p === null ? null : images[p], age: p === null ? null : d - p, final: null, a: p ?? n, b: n ?? p, t: 0 }
    if (p !== null && n !== null) { o.t = (d - p) / (n - p); o.final = images[p] + (images[n] - images[p]) * o.t }
    else if (p !== null) o.final = images[p]
    else if (n !== null) o.final = images[n]
    out[d] = o
  }
  return out
}

/* ---------- Clear images ---------- */

// scenes: [{day, clear (share of field pixels not cloud), blue, ndvi, grid}]
// Haze that the scene classification misses is brighter in blue than the field normally is.
export function pickClear(scenes) {
  const ok = scenes.filter((s) => s.clear >= 0.8 && Number.isFinite(s.ndvi)).sort((a, b) => a.day - b.day)
  const keep = ok.filter((s) => {
    const near = ok.filter((q) => Math.abs(q.day - s.day) <= 45).map((q) => q.blue).sort((a, b) => a - b)
    return s.blue < 0.12 && s.blue < near[Math.floor(near.length * 0.3)] + 0.035
  })
  const byDay = new Map()
  for (const s of keep) { const q = byDay.get(s.day); if (!q || s.blue < q.blue) byDay.set(s.day, s) }
  return [...byDay.values()]
}

/* ---------- The whole calculation ---------- */

const factorFor = (list, d) => (list.length === 12 ? list[Number(dayToIso(d).slice(5, 7)) - 1] : list[0])

export function compute({ start, end, today, weather, images, site, settings, observed = {} }) {
  const eq = settings.eq, soil = SOILS[settings.soil]
  const opt = { eq, soil, soilEvap: settings.soilEvap !== false, flooded: !!settings.flooded }
  const imageDays = Object.keys(images).map(Number).sort((a, b) => a - b)
  if (!imageDays.length) throw new Error('no-images')
  const nd = dailyNdvi(images, start - SPIN_UP, end)
  const dates = [...(settings.irrigations || [])].sort((a, b) => a - b)

  const base = []
  for (let d = start - SPIN_UP; d <= end; d++) {
    const w = weather[d]
    base.push({ day: d, w, rain: w ? w.rain : 0, irrigated: dates.includes(d),
      eto: w ? factorFor(settings.factor, d) * referenceET(w, site, dayOfYear(d)) : null })
  }
  const run = (key, extra) => kcDaily(base.map((x, i) => ({ ndvi: nd[x.day][key], eto: x.eto, rain: x.rain, irrigated: x.irrigated, ...extra?.(x, i) })), opt)

  // Crop health check: still green although rain alone would have left the root zone empty
  const rainOnly = run('final', () => ({ irrigated: false }))
  const proof = base.filter((x, i) => rainOnly[i]?.empty && images[x.day] >= NDVI_GREEN && x.day <= today).length
  const mode = settings.irrigationMode || 'auto'
  const auto = mode === 'yes' || (mode === 'auto' && (proof >= 2 || dates.length > 0))
  const firstKnown = dates.length ? dates[0] : Infinity
  const final = run('final', (x) => ({ auto: auto && x.day < firstKnown }))
  const seen = run('seen', (x, i) => ({ irrigated: final[i].irrigated }))

  const days = base.map((x, i) => {
    const n = nd[x.day], f = final[i], s = seen[i], has = x.eto !== null
    return {
      day: x.day, iso: dayToIso(x.day), ndvi: n.final, image: images[x.day] ?? null, age: n.age, blend: [n.a, n.b, n.t],
      eto: x.eto, rain: x.rain, wind: x.w ? x.w.u2 : 1.5, tmax: x.w?.tmax ?? null, tmin: x.w?.tmin ?? null,
      kc: f.kc, kcb: f.kcb, ke: f.ke, irrigated: f.irrigated, known: x.irrigated, topSoil: f.topSoil, rootZone: f.rootZone,
      etc: has ? x.eto * f.kc : null, crop: has ? x.eto * f.kcb : null, soil: has ? x.eto * f.ke : null,
      etcSeen: has && s ? x.eto * s.kc : null, forecast: x.day > today, observed: observed[x.day] ?? null
    }
  }).slice(SPIN_UP)

  const past = days.filter((x) => x.day <= today && x.etc !== null)
  const sum = (a, k) => a.reduce((s, x) => s + x[k], 0)
  const lastImage = imageDays.filter((d) => d <= Math.min(today, end)).pop() ?? imageDays[0]
  const pairs = past.filter((x) => x.observed !== null && x.etcSeen !== null)
  const fitDays = pairs.filter((x) => x.eto >= 1)
  return {
    days, lastImage, imageAge: Math.min(today, end) - lastImage, imageCount: imageDays.filter((d) => d >= start).length,
    missing: days.filter((x) => x.eto === null).map((x) => x.iso),
    total: { mm: sum(past, 'etc'), crop: sum(past, 'crop'), soil: sum(past, 'soil'), rain: sum(past, 'rain'), days: past.length },
    irrigation: { auto, proof, known: dates.length, days: past.filter((x) => x.irrigated).map((x) => x.day) },
    check: Object.keys(observed).length ? {
      used: pairs.length, given: Object.keys(observed).length,
      live: skill(pairs.map((x) => x.observed), pairs.map((x) => x.etcSeen)),
      later: skill(pairs.map((x) => x.observed), pairs.map((x) => x.etc)),
      fit: fitEquation(fitDays.map((x) => x.ndvi), fitDays.map((x) => x.observed / x.eto))
    } : null
  }
}

/* ---------- Checking against measurements ---------- */

export function skill(obs, sim) {
  const n = obs.length
  if (n < 5) return null
  const mo = mean(obs), ms = mean(sim)
  let se = 0, so = 0, ss = 0, sp = 0
  for (let i = 0; i < n; i++) {
    se += (sim[i] - obs[i]) ** 2; so += (obs[i] - mo) ** 2; ss += (sim[i] - ms) ** 2; sp += (obs[i] - mo) * (sim[i] - ms)
  }
  return { n, mean: mo, bias: ms - mo, rmse: Math.sqrt(se / n), nse: so > 0 ? 1 - se / so : null, r2: so > 0 && ss > 0 ? (sp * sp) / (so * ss) : null }
}

export function fitEquation(x, y) {
  const n = x.length
  if (n < 10) return { reason: 'few' }
  const range = Math.max(...x) - Math.min(...x)
  if (range < 0.25) return { reason: 'range', range }
  const mx = mean(x), my = mean(y)
  let sxx = 0, sxy = 0, syy = 0
  for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) ** 2 }
  return { slope: sxy / sxx, intercept: my - (sxy / sxx) * mx, r2: syy > 0 ? (sxy * sxy) / (sxx * syy) : null, n }
}

// Lines or semicolon separated "2026-07-01,4.2". Returns {values: {day: mm}, bad: first unreadable text}
export function parseObserved(text) {
  const values = {}
  for (const raw of (text || '').split(/[;\n\r]+/)) {
    const s = raw.trim()
    if (!s || /^date\b/i.test(s)) continue
    const m = s.match(/^(\d{4}-\d{2}-\d{2})\s*[,\t ]\s*(\d+(?:\.\d+)?)$/)
    const d = m ? isoToDay(m[1]) : null
    if (d === null) return { values, bad: s.slice(0, 40) }
    values[d] = parseFloat(m[2])
  }
  return { values, bad: null }
}
