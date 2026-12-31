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
const KCB_MAX = 1.15, KC_MAX = 1.2
export const NDVI_SOWN = 0.15 // a field on its sowing day
const NDVI_BARE = 0.15, NDVI_FULL = 0.85, NDVI_CROP = 0.3, NDVI_GREEN = 0.4
const ROOT_DEPTH = 0.6, DEPLETION = 0.5
export const SPIN_UP = 15
export const LOOKBACK = 40

// tew, rew: mm that can evaporate from the top soil (all, easily). awc: mm of water per m of soil. FAO-56 Table 19, middle values
export const SOILS = {
  loam: { name: 'Loam, or not known', tew: 19, rew: 9, awc: 155 },
  sand: { name: 'Sandy', tew: 9, rew: 4.5, awc: 85 },
  clay: { name: 'Clay or black soil', tew: 25.5, rew: 10, awc: 160 }
}

export const kcbFromNdvi = (n, eq) => clamp(eq.slope * n + eq.intercept, 0, KCB_MAX)

// One day of one place. s keeps mm missing from the top soil (de) and from the root zone (dr).
function dayStep(s, ndvi, eto, rain, irrigated, auto, opt) {
  const { soil } = opt, taw = soil.awc * ROOT_DEPTH, kcb = kcbFromNdvi(ndvi, opt.eq)
  let ke = 0
  s.de = Math.max(0, s.de - rain); s.dr = Math.max(0, s.dr - rain)
  s.irrigated = irrigated || (auto && s.dr >= DEPLETION * taw && ndvi >= NDVI_CROP)
  if (s.irrigated) { s.de = 0; s.dr = 0 }
  const bare = 1 - clamp((ndvi - NDVI_BARE) / (NDVI_FULL - NDVI_BARE), 0.01, 0.99), kcMax = Math.max(KC_MAX, kcb + 0.05)
  const kr = s.de <= soil.rew ? 1 : Math.max(0, (soil.tew - s.de) / (soil.tew - soil.rew))
  ke = Math.min(kr * (kcMax - kcb), bare * kcMax)
  if (eto) { ke = Math.min(ke, ((soil.tew - s.de) * bare) / eto); s.de += (ke * eto) / bare }
  s.dr = Math.min(taw, s.dr + (kcb + ke) * (eto || 0))
  s.kcb = kcb; s.ke = ke
  return kcb + ke
}
const startState = (opt) => ({ de: 0.7 * opt.soil.tew, dr: 0, kcb: 0, ke: 0, irrigated: false })

// days: [{ndvi, eto, rain, irrigated, auto}] in order. opt: eq, soil
export function kcDaily(days, opt) {
  const s = startState(opt), taw = opt.soil.awc * ROOT_DEPTH
  return days.map((x) => {
    if (x.ndvi === null) return null
    const kc = dayStep(s, x.ndvi, x.eto, x.rain, !!x.irrigated, !!x.auto, opt)
    return { kc, kcb: s.kcb, ke: s.ke, irrigated: s.irrigated, empty: s.dr >= taw, topSoil: clamp(1 - s.de / opt.soil.tew, 0, 1), rootZone: 1 - s.dr / taw }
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

// Pixels hidden by a small cloud in an otherwise clear image take their own value from the images before and after.
// scenes: [{day, ndvi, grid}] in order; use: pixels to keep. -> {day: value of each kept pixel}
export function fillPixels(scenes, use) {
  const out = scenes.map((s) => Float32Array.from(use, (i) => s.grid[i]))
  for (let p = 0; p < use.length; p++) for (let k = 0; k < out.length; k++) {
    if (Number.isFinite(scenes[k].grid[use[p]])) continue
    let a = k - 1, b = k + 1
    while (a >= 0 && !Number.isFinite(scenes[a].grid[use[p]])) a--
    while (b < out.length && !Number.isFinite(scenes[b].grid[use[p]])) b++
    const A = a >= 0 ? scenes[a].grid[use[p]] : null, B = b < out.length ? scenes[b].grid[use[p]] : null
    out[k][p] = A !== null && B !== null ? A + ((B - A) * (scenes[k].day - scenes[a].day)) / (scenes[b].day - scenes[a].day) : A ?? B ?? scenes[k].ndvi
  }
  return Object.fromEntries(scenes.map((s, k) => [s.day, out[k]]))
}

// Images from before sowing show the last crop, so they are dropped and the season starts from bare soil
export function fromSowing(pixels, sown, count) {
  const days = Object.keys(pixels).map(Number).filter((d) => d >= sown).sort((a, b) => a - b), out = {}
  const first = days.length ? pixels[days[0]] : null, n = Object.values(pixels)[0]?.length ?? count
  if (days[0] !== sown) out[sown] = Float32Array.from({ length: n }, (_, p) => (first ? Math.min(NDVI_SOWN, first[p]) : NDVI_SOWN))
  days.forEach((d) => { out[d] = pixels[d]; if (d === sown) out[d].fromImage = true })
  return out
}

/* ---------- The whole calculation ---------- */

export const METHOD = { eq: EQUATION, soil: 'loam', factor: [1] }
const factorFor = (list, d) => (list.length === 12 ? list[Number(dayToIso(d).slice(5, 7)) - 1] : list[0])

// pixels {day: NDVI of each pixel}. sown: day number, or null for a start and end date.
// Irrigation days are found once for the field and used for every pixel. Field values are the mean of the pixels,
// weighted by the part of each pixel inside the field (weights).
export function compute({ start, end, today, weather, pixels, site, irrigations = [], sown = null, observed = {}, method = METHOD, count = 1, weights = null }) {
  const opt = { eq: method.eq, soil: SOILS[method.soil] }
  if (sown !== null) pixels = fromSowing(pixels, sown, count)
  const imageDays = Object.keys(pixels).map(Number).sort((a, b) => a - b)
  if (!imageDays.length) throw new Error('no-images')
  const np = pixels[imageDays[0]].length, share = weights || new Array(np).fill(1), whole = share.reduce((a, b) => a + b, 0)
  const average = (v) => { let t = 0; for (let p = 0; p < np; p++) t += v[p] * share[p]; return t / whole } // by area inside the field
  const images = Object.fromEntries(imageDays.map((d) => [d, average(pixels[d])]))
  const real = imageDays.filter((d) => sown === null || d !== sown || pixels[d].fromImage)
  const d0 = start - SPIN_UP, nd = dailyNdvi(images, d0, end), dates = [...irrigations].sort((a, b) => a - b)

  const base = []
  for (let d = d0; d <= end; d++) {
    const w = weather[d]
    base.push({ day: d, w, rain: w ? w.rain : 0, irrigated: dates.includes(d), eto: w ? factorFor(method.factor, d) * referenceET(w, site, dayOfYear(d)) : null })
  }
  const run = (key, extra) => kcDaily(base.map((x, i) => ({ ndvi: nd[x.day][key], eto: x.eto, rain: x.rain, irrigated: x.irrigated, ...extra?.(x, i) })), opt)

  // Crop health check: still green although rain alone would have left the root zone empty
  const rainOnly = run('final', () => ({ irrigated: false }))
  const proof = base.filter((x, i) => rainOnly[i]?.empty && images[x.day] >= NDVI_GREEN && x.day <= today).length
  const auto = proof >= 2 || dates.length > 0, firstKnown = dates.length ? dates[0] : Infinity
  const field = run('final', (x) => ({ auto: auto && x.day < firstKnown }))
  const seen = run('seen', (x, i) => ({ irrigated: field[i].irrigated }))

  // Every pixel, every day
  const D = end - start + 1, kc = new Float32Array(D * np)
  for (let p = 0; p < np; p++) {
    const s = startState(opt)
    for (let i = 0; i < base.length; i++) {
      const x = base[i], n = nd[x.day], a = pixels[n.a][p], v = dayStep(s, a + (pixels[n.b][p] - a) * n.t, x.eto, x.rain, field[i].irrigated, false, opt)
      if (i >= SPIN_UP) kc[(i - SPIN_UP) * np + p] = v
    }
  }

  const days = base.slice(SPIN_UP).map((x, i) => {
    const n = nd[x.day], f = field[i + SPIN_UP], s = seen[i + SPIN_UP], has = x.eto !== null
    const k = average(kc.subarray(i * np, (i + 1) * np))
    return {
      day: x.day, iso: dayToIso(x.day), das: sown === null ? null : x.day - sown, ndvi: n.final, image: real.includes(x.day), blend: [n.a, n.b, n.t],
      eto: x.eto, kc: k, etc: has ? x.eto * k : null, rain: x.rain, wind: x.w ? x.w.u2 : 1.5,
      irrigated: f.irrigated, known: x.irrigated, topSoil: f.topSoil, rootZone: f.rootZone, crop: has ? x.eto * f.kcb : null, soil: has ? x.eto * f.ke : null,
      etcSeen: has && s ? x.eto * s.kc : null, forecast: x.day > today, observed: observed[x.day] ?? null
    }
  })

  const past = days.filter((x) => !x.forecast && x.etc !== null), sum = (a, k) => a.reduce((t, x) => t + x[k], 0)
  const total = new Float32Array(np)
  days.forEach((x, i) => { if (!x.forecast && x.eto !== null) for (let p = 0; p < np; p++) total[p] += x.eto * kc[i * np + p] })
  const eto = sum(past, 'eto'), etc = sum(past, 'etc'), pairs = past.filter((x) => x.observed !== null && x.etcSeen !== null)
  const lastImage = real.filter((d) => d <= Math.min(today, end)).pop() ?? null, firstImage = real[0] ?? null
  return {
    days, lastImage, imageCount: real.filter((d) => d >= start && d <= end).length, missing: days.filter((x) => x.eto === null).map((x) => x.iso),
    greenAtSowing: sown !== null && firstImage !== null && firstImage - sown <= 12 && images[firstImage] >= NDVI_GREEN ? images[firstImage] : null,
    total: { etc, eto, kc: eto > 0 ? etc / eto : null, days: past.length, rain: sum(past, 'rain') },
    pixels: { n: np, kc, total, ndvi: pixels },
    irrigation: { auto, proof, known: dates.length, days: past.filter((x) => x.irrigated).map((x) => x.day) },
    check: Object.keys(observed).length ? { used: pairs.length, live: skill(pairs.map((x) => x.observed), pairs.map((x) => x.etcSeen)), later: skill(pairs.map((x) => x.observed), pairs.map((x) => x.etc)) } : null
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
