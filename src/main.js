import './style.css'
import * as E from './engine.js'
import { areaM2, centroid, fieldGrid, pixelAt, readOutline, crosses } from './geo.js'
import { loadWeather, listScenes, loadScenes, findPlace } from './sources.js'
import { createChart, niceDate } from './chart.js'
import { createSurvey } from './survey.js'
import { LAYERS, passPicture } from './colour.js'
import { createPixels } from './pixels.js'
import { setupForm, chips, panel, checkForm, reportPage, spread, fmt, areaText } from './views.js'

const $ = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)]
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const small = matchMedia('(max-width: 820px), (pointer: coarse)').matches, narrow = () => innerWidth <= 820
const EXAMPLE = { name: 'Field at TNAU, Coimbatore', mode: 'range', start: '2025-11-01', end: '2026-03-31', ring: [[76.93807552687423, 11.007849809987379], [76.93859855763213, 11.007849809987379], [76.93859855763213, 11.008476429795728], [76.93807552687423, 11.008476429795728]] }

const app = { field: null, grid: null, data: null, result: null, at: 0, layer: 'etc', span: 'total', view: 'map', pixel: -1 }
let map = null, survey = null, block = null, job = null, playing = 0, draft = null

function read(k) { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }
function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private window: nothing is kept */ } }
const localToday = () => E.msToDay(Date.now(), -new Date().getTimezoneOffset() * 60)

/* ---------- states ---------- */

const SHEETS = ['start', 'survey', 'drawing', 'setup', 'reading']
const now = () => document.body.dataset.state
const state = (s) => { document.body.dataset.state = s; SHEETS.forEach((k) => { $(k === 'drawing' ? '#drawbar' : '#' + k).hidden = k !== s }) }
let noticeTimer
function notice(text, ms = 6000) { const n = $('#notice'); n.textContent = text; n.hidden = !text; clearTimeout(noticeTimer); if (text) noticeTimer = setTimeout(() => { n.hidden = true }, ms) }
const onMap = () => app.view !== 'field'
const covered = () => now() === 'result' && app.view === 'field' && !!block
const today = () => app.result.days[app.at]
const lastPast = () => { const i = app.result.days.findIndex((d) => d.forecast); return (i < 0 ? app.result.days.length : Math.max(1, i)) - 1 }
// Free part of the map, where the field should land
function free(result) {
  if (narrow()) return { top: 66, left: 18, right: 18, bottom: (result ? innerHeight * 0.54 + 104 : Math.min(innerHeight * 0.66, ($('.sheet:not([hidden])')?.offsetHeight || 0) + 40)) }
  const css = getComputedStyle(document.documentElement), side = parseInt(css.getPropertyValue('--panel')), low = parseInt(css.getPropertyValue('--strip'))
  return result ? { top: 84, left: innerWidth > 1180 ? 350 : 40, right: side + 70, bottom: low + 62 } : { top: 80, left: 530, right: 60, bottom: 60 }
}

/* ---------- fields ---------- */

function saveField(f) { const list = (read('neeru.fields') || []).filter((x) => x.id !== f.id); list.unshift(f); write('neeru.fields', list.slice(0, 40)); listFields() }
function listFields() {
  const list = read('neeru.fields') || [], box = $('#saved'); box.hidden = !list.length
  box.querySelector('ul').replaceChildren(...list.map((f) => {
    const li = document.createElement('li'), open = document.createElement('button'), del = document.createElement('button')
    const when = f.mode === 'sowing' ? `sown ${niceDate(f.sown)}` : f.start && f.end ? `${niceDate(f.start)} to ${niceDate(f.end)}` : areaText(areaM2(f.ring))
    open.append(f.name + ' ', Object.assign(document.createElement('small'), { textContent: when })); open.onclick = () => (ready(f) ? run(f) : openSetup(f))
    del.className = 'icon'; del.setAttribute('aria-label', 'Remove ' + f.name); del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'
    del.onclick = () => { write('neeru.fields', list.filter((x) => x.id !== f.id)); listFields() }
    li.append(open, del); return li
  }))
}
const ready = (f) => (f.mode === 'sowing' && E.isoToDay(f.sown) !== null) || (f.mode === 'range' && E.isoToDay(f.start) !== null && E.isoToDay(f.end) !== null)
function newField(ring, name, more = {}) {
  const known = (read('neeru.fields') || []).find((f) => JSON.stringify(f.ring) === JSON.stringify(ring))
  const n = (read('neeru.fields') || []).filter((f) => /^Field \d+$/.test(f.name)).length + 1
  const f = { id: known?.id || Date.now().toString(36), name: name || known?.name || 'Field ' + n, ring, mode: 'sowing', sown: null, start: null, end: null, irrigations: [], observed: '', ...(known || {}), ...more }
  openSetup(f)
}

/* ---------- inputs: period and irrigation ---------- */

function openSetup(f) {
  const m2 = areaM2(f.ring), grid = m2 < 4e7 ? fieldGrid(f.ring) : null
  if (!grid) { notice('That outline is larger than 40 km². Draw one field, not a region.'); state('start'); return }
  if (m2 < 100) { notice('That outline is smaller than one 10 m satellite pixel. Draw a larger field.', 9000); map.setField(null); state('start'); return }
  stopPlay(); job?.abort(); block?.setActive(false); map.cancel()
  draft = { ...f, irrigations: [...(f.irrigations || [])] }
  const box = $('#setup'); box.innerHTML = setupForm(draft, localToday(), m2, grid.use.length); state('setup'); app.view = 'map'; document.body.dataset.view = 'map'
  map.setField(f.ring); map.resize(); map.showField(f.ring, free(false))
  const form = box.querySelector('form'), bad = form.querySelector('.bad'), list = form.querySelector('#irrigations')
  const drawChips = () => { list.innerHTML = chips(draft.irrigations); list.querySelectorAll('button').forEach((b) => { b.onclick = () => { draft.irrigations = draft.irrigations.filter((d) => d !== Number(b.dataset.day)); bad.textContent = ''; drawChips() } }) }
  drawChips()
  form.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { draft.mode = b.dataset.mode; form.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', x === b)); form.querySelectorAll('[data-for]').forEach((x) => { x.hidden = x.dataset.for !== draft.mode }); bad.textContent = '' } })
  const add = () => {
    const el = form.querySelector('#irrigated'), d = E.isoToDay(el.value); if (d === null) return !el.value
    if (d > localToday()) { bad.textContent = 'An irrigation date cannot be in the future.'; return false }
    if (!draft.irrigations.includes(d)) draft.irrigations = [...draft.irrigations, d].sort((a, b) => a - b)
    el.value = ''; bad.textContent = ''; drawChips(); return true
  }
  form.querySelector('#addIrrigation').onclick = add
  form.querySelector('#setupBack').onclick = () => { if (app.result && app.field?.id === f.id) { map.setField(app.field.ring); showResult(false) } else leave() }
  form.onsubmit = (e) => {
    e.preventDefault(); if (!add()) return
    const v = Object.fromEntries(new FormData(form)), t = localToday(), s = E.isoToDay(v.sown), a = E.isoToDay(v.start), b = E.isoToDay(v.end); let wrong = ''
    if (draft.mode === 'sowing') wrong = s === null ? 'Enter the sowing or planting date.' : s > t ? 'The sowing date cannot be in the future.' : s < t - 365 ? 'For a crop sown more than a year ago, use a start and end date.' : ''
    else wrong = a === null || b === null ? 'Enter the start date and the end date.' : a > t ? 'The start date cannot be in the future.' : b <= a ? 'The end date must be after the start date.' : b - a > 730 ? 'Choose a period of two years or less.' : a < E.isoToDay('2017-04-01') ? 'Satellite images start in April 2017.' : ''
    const from = draft.mode === 'sowing' ? s : a, to = draft.mode === 'sowing' ? t : b
    if (!wrong && draft.irrigations.some((d) => d < from || d > to)) wrong = `Irrigation dates must be between ${niceDate(E.dayToIso(from))} and ${niceDate(E.dayToIso(to))}.`
    bad.textContent = wrong; if (wrong) return
    Object.assign(draft, { name: v.name.trim() || draft.name }, draft.mode === 'sowing' ? { sown: v.sown } : { start: v.start, end: v.end })
    run(draft)
  }
}

/* ---------- calculation ---------- */

async function run(f) {
  stopPlay(); job?.abort(); job = new AbortController(); block?.setActive(false)
  const { signal } = job, grid = fieldGrid(f.ring), sown = f.mode === 'sowing' ? E.isoToDay(f.sown) : null
  history.replaceState(null, '', '#' + link(f)); state('reading'); app.view = 'map'; document.body.dataset.view = 'map'
  map.setField(f.ring); map.resize(); const landed = map.showField(f.ring, free(true))
  $('#passes').replaceChildren(); $('.progress i').style.transform = 'scaleX(.04)'
  const say = { weather: 'Weather: asking', passes: 'Satellite images: asking' }, tell = () => { $('#readtext').textContent = `${say.weather}. ${say.passes}.` }; tell()
  const here = centroid(f.ring), about = E.msToDay(Date.now(), Math.round(here[0] / 15) * 3600)
  const start = sown ?? E.isoToDay(f.start), end = sown === null ? E.isoToDay(f.end) : about + 7
  try {
    const [weather, list] = await Promise.all([
      loadWeather(here, start - E.SPIN_UP, end, signal).then((w) => { say.weather = 'Weather: ready'; tell(); return w }),
      listScenes(here, grid.zone, sown ?? start - E.LOOKBACK, Math.min(about, end + 15), signal)
    ])
    say.passes = `Satellite images: 0 of ${list.length} read`; tell()
    let clear = 0
    const { scenes, failed } = list.length ? await loadScenes(list, grid, weather.offset, (s, done, n) => {
      if (s && $('#passes').childElementCount < 66) { const ok = s.clear >= 0.8 && s.blue < 0.12, c = passPicture(grid, s.grid); clear += ok; if (!ok) c.className = 'cloud'; $('#passes').append(c) }
      say.passes = `Satellite images: ${done} of ${n} read, ${clear} clear`; $('.progress i').style.transform = `scaleX(${0.08 + 0.92 * done / n})`; tell()
    }, signal) : { scenes: [], failed: 0 }
    const kept = E.pickClear(scenes).sort((a, b) => a.day - b.day)
    if (!kept.length && sown === null) throw new Error('no-images')
    const last = sown === null ? end : weather.today + 7
    const data = { weather: weather.days, today: weather.today, start, end: Math.min(last, weather.today + 7), site: { lat: here[1], elev: weather.elev }, failed, sown, pixels: E.fillPixels(kept, grid.use) }
    await landed; if (signal.aborted) return
    Object.assign(app, { field: f, grid, data, layer: 'etc', span: 'total' }); draft = null
    recalc(); app.at = lastPast(); saveField(f); showResult(true)
  } catch (e) {
    if (e.name === 'AbortError' || signal.aborted) return
    console.error(e); openSetup(f)
    notice(e.message === 'no-images' ? 'There is no clear satellite image of this field in this period. Choose a longer period.'
      : e.message === 'weather-limit' ? 'The free weather service has reached its daily limit for this internet connection. Try another connection, such as mobile data, or try again tomorrow.'
        : e.message === 'satellite' ? 'The satellite service is not answering. Try again in a few minutes.'
          : navigator.onLine === false ? 'You are offline. Connect to the internet and try again.' : 'The weather or satellite service did not answer. Try again in a minute.', 20000)
  }
}
function recalc() {
  const d = app.data, f = app.field, observed = E.parseObserved(f.observed)
  app.result = E.compute({ start: d.start, end: d.end, today: d.today, weather: d.weather, pixels: d.pixels, site: d.site, sown: d.sown, irrigations: f.irrigations, observed: observed.values, count: app.grid.use.length, weights: app.grid.share })
  app.means = null; app.blockField = null; app.pixel = -1
}
function showResult(first) {
  state('result'); $('#panel').innerHTML = panel(app); $('#panel').scrollTop = 0; $('#dock').scrollTop = 0; wirePanel()
  const aim = app.result.total.etc, big = $('#total'), t0 = performance.now()
  const count = (t) => { const k = still || !first ? 1 : Math.min(1, Math.max(0, (t - t0) / 1300)); big.textContent = fmt(aim * (1 - (1 - k) ** 3)); if (k < 1 && big.isConnected) requestAnimationFrame(count) }; count(t0)
  requestAnimationFrame(() => requestAnimationFrame(() => $('#panel').classList.add('in'))); $('#panel').classList.remove('in')
  app.view = 'map'; document.body.dataset.view = 'map'; pressView()
  pixels.setGrid(app.grid); map.paint(pixels.canvas, app.grid.corners); map.shade(app.field.ring)
  map.columns(app.grid.pieces.map((p, i) => { const cx = p.reduce((t, z) => t + z[0], 0) / p.length, cy = p.reduce((t, z) => t + z[1], 0) / p.length, q = p.map(([x, y]) => app.grid.toLonLat([cx + (x - cx) * 0.95, cy + (y - cy) * 0.95])); return { type: 'Feature', id: i, properties: {}, geometry: { type: 'Polygon', coordinates: [[...q, q[0]]] } } }))
  if (!first) map.showField(app.field.ring, free(true))
  $('.k-obs').hidden = !app.result.days.some((d) => d.observed !== null)
  app.span = 'total'; chart.resize(); choosePixel(-1, first); showDay(app.at); paintMap(first ? 0 : 420)
}

/* ---------- pixel map ---------- */

const pixels = createPixels({ still, onFrame: () => map.moving(true), onRest: () => map.moving(false) })
const nice = (lo, hi, step, least) => { if (hi - lo < least) { const m = (lo + hi) / 2; lo = Math.max(0, m - least / 2); hi = m + least / 2 } return [Math.floor(lo / step + 1e-6) * step, Math.ceil(hi / step - 1e-6) * step] }
function ndviOf(i) { const d = app.result.days[i], [a, b, t] = d.blend, A = app.result.pixels.ndvi[a], B = app.result.pixels.ndvi[b]; return A.map((v, p) => v + (B[p] - v) * t) }
function values(layer = app.layer, span = app.span, i = app.at) {
  const r = app.result, n = r.pixels.n, d = r.days[i], kc = r.pixels.kc.subarray(i * n, (i + 1) * n)
  if (span === 'day') return layer === 'etc' ? kc.map((k) => k * (d.eto ?? 0)) : layer === 'eto' ? new Float32Array(n).fill(d.eto ?? 0) : layer === 'kc' ? kc : ndviOf(i)
  if (layer === 'etc') return r.pixels.total
  if (layer === 'eto') return new Float32Array(n).fill(r.total.eto)
  if (layer === 'kc') return r.pixels.total.map((v) => v / r.total.eto)
  if (!app.means) { const past = r.days.filter((x) => !x.forecast).length; app.means = new Float32Array(n); for (let k = 0; k < past; k++) ndviOf(k).forEach((v, p) => { app.means[p] += v / past }) }
  return app.means
}
// The range comes from pixels that are at least half inside the field
function scale(v, layer, span) {
  if (layer === 'eto') return [v[0], v[0]]
  const m = app.grid.main.map((i) => v[i]), lo = Math.min(...m), hi = Math.max(...m)
  if (span === 'day') return layer === 'etc' ? [0, Math.max(4, Math.ceil(Math.max(...app.result.days.map((d) => (d.eto || 0) * 1.2))))] : layer === 'kc' ? [0, 1.2] : [0, 0.9]
  return layer === 'etc' ? nice(lo, hi, hi > 100 ? 5 : 1, Math.max(4, hi * 0.05)) : nice(lo, hi, 0.05, 0.1)
}
const digits = (layer = app.layer, span = app.span) => (layer === 'kc' || layer === 'ndvi' ? 2 : span === 'day' ? 1 : 0)
function paintMap(time = 420) {
  const { layer, span, result: r } = app, L = LAYERS[layer], v = values(), [lo, hi] = scale(v, layer, span), k = digits(), past = r.days.filter((d) => !d.forecast), d = today(), real = Object.keys(r.pixels.ndvi).map(Number)
  pixels.sleep(app.view !== 'map'); pixels.show(v, [lo, hi], L.ramp, k, playing ? 90 : time)
  if (app.view === 'relief') map.setHeights(heights(v, lo, hi), pixels.colours, playing ? 90 : 420)
  const when = span === 'day' ? niceDate(d.iso) : `${niceDate(past[0].iso)} to ${niceDate(past[past.length - 1].iso)}`
  $('#layername').textContent = `${span === 'total' && (layer === 'kc' || layer === 'ndvi') ? 'Average ' : ''}${L.name}${L.unit ? ' in ' + L.unit : ''}, ${when}`
  $('#ramp i').style.background = lo === hi ? L.ramp[3] : `linear-gradient(90deg, ${L.ramp.join(',')})`
  const [a, b] = all('#ramp span'); a.textContent = fmt(lo, k); b.textContent = lo === hi ? '' : fmt(hi, k)
  const image = app.data.sown !== null && !r.imageCount ? 'No clear image yet.' : span === 'day' && d.image ? 'Satellite image of this day.' : r.lastImage ? `Latest clear image: ${niceDate(E.dayToIso(real.filter((x) => x <= past[past.length - 1].day).pop() ?? r.lastImage))}.` : ''
  $('#layernote').textContent = layer === 'eto' ? 'ET₀ comes from weather, so it is the same for every pixel of a field.' : `${app.grid.use.length} pixels of ${app.grid.cell} m, cut to the boundary. ${image}`
  all('#layer button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.layer === layer)); all('#span button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.span === span))
}
function setSpan(s) { app.span = s; paintMap() }
// Height: mostly the differences inside the field, partly the value itself, so a season grows when played
function heights(v, lo, hi) {
  const g = app.grid, top = Math.max(g.w, g.h) * g.cell * 0.3, m = g.main.map((i) => v[i]), a = Math.min(...m), b = Math.max(...m), wide = Math.max(b - a, hi * 0.06, 1e-6), one = (x) => Math.max(0, Math.min(1, x))
  return Float32Array.from(v, (x) => top * (0.06 + 0.3 * (hi > lo ? one(x / hi) : 0.6) + 0.64 * (hi > lo ? one((x - a) / wide) : 0)))
}
function hoverPixel(at, point, tapped) {
  const box = $('#pixel'), on = at && now() === 'result' && onMap(), i = !on ? -1 : app.view === 'relief' ? map.columnAt(point) : pixelAt(app.grid, at)
  box.hidden = i < 0; if (now() === 'result') pixels.hover(app.view === 'map' ? i : -1); $('#map').classList.toggle('overpixel', i >= 0)
  if (tapped && on) choosePixel(i === app.pixel ? -1 : i)
  if (i < 0) return
  const s = app.span, n = (l) => fmt(values(l, s)[i], digits(l, s)), part = app.grid.share[i]
  box.innerHTML = `<b>ETc ${n('etc')} mm</b><br>ET₀ ${n('eto')} mm, Kc ${n('kc')}, NDVI ${n('ndvi')}${part < 0.995 ? `<br><span>${Math.max(1, Math.round(part * 100))}% of this pixel is inside the field</span>` : ''}`
  box.style.transform = `translate(${Math.min(point.x + 18, innerWidth - box.offsetWidth - 12)}px,${point.y - box.offsetHeight - 16 < 64 ? point.y + 22 : point.y - box.offsetHeight - 16}px)`
}
// A chosen pixel shows its own ETc in the chart
function choosePixel(i, first) {
  app.pixel = i; pixels.pick(i); const r = app.result, n = r.pixels.n
  app.series = i < 0 ? r.days : r.days.map((d, k) => ({ ...d, kc: r.pixels.kc[k * n + i], etc: d.eto === null ? null : d.eto * r.pixels.kc[k * n + i], observed: null }))
  $('#charttitle').textContent = i < 0 ? 'Daily ET₀ and ETc' : `Chosen pixel: ETc ${fmt(r.pixels.total[i])} mm`; $('#wholeField').hidden = i < 0
  chart.set(app.series, app.at, !!first); if (!first) showDay(app.at)
}

/* ---------- a day ---------- */

function showDay(i) {
  app.at = i; const d = app.series[i]
  $('#chartday').textContent = niceDate(d.iso) + (d.das === null ? '' : `, day ${d.das} after sowing`) + (d.forecast ? ', forecast' : '')
  $('#dEto').textContent = fmt(d.eto, 1); $('#dEtc').textContent = fmt(d.etc, 1)
  const strip = $('#strip'); strip.setAttribute('aria-valuenow', i); strip.setAttribute('aria-valuetext', `${niceDate(d.iso)}, ET₀ ${fmt(d.eto, 1)}, ETc ${fmt(d.etc, 1)} millimetres`)
  if (app.view === 'field') blockDay()
}
const pickDay = (i) => { showDay(i); app.span = 'day'; if (onMap()) paintMap(160) }

/* ---------- 3D field ---------- */

const wide = (v) => { const g = new Float32Array(app.grid.w * app.grid.h).fill(NaN); app.grid.use.forEach((c, i) => { g[c] = v[i] }); return g }
function blockDay() {
  if (!block) return; const d = today(), [a, b, t] = d.blend, P = app.result.pixels.ndvi
  block.setDay(d, wide(P[a]), wide(P[b]), t, false)
  $('#tagTop span').textContent = d.topSoil > 0.66 ? 'wet' : d.topSoil > 0.25 ? 'drying' : 'dry'
  const taw = E.SOILS.loam.awc * 0.6; $('#tagRoot span').textContent = `${fmt(d.rootZone * taw)} of ${fmt(taw)} mm left`
}
const pressView = () => all('#view button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === app.view))
async function setView(v) {
  if (v === 'field' && !block) {
    try { const { createBlock } = await import('./block.js'); block = createBlock($('#block'), { still, small }); block.onFrame = placeTags } catch (e) { console.warn(e); notice('This browser cannot show the soil view.'); return }
  }
  if (now() !== 'result') return
  const before = app.view; app.view = v; pressView(); $('#pixel').hidden = true; pixels.hover(-1)
  if (v === 'field') {
    block.resize()
    if (app.blockField !== app.field) { app.blockField = app.field; block.setField(app.grid, 'loam'); blockDay(); await Promise.race([block.ready(), new Promise((r) => setTimeout(r, 4000))]) } else blockDay()
    if (app.view !== 'field' || now() !== 'result') return
  }
  document.body.dataset.view = v; block?.setActive(v === 'field')
  pixels.sleep(v !== 'map')
  if (v !== 'field') { map.resize(); map.relief(v === 'relief', app.field.ring, free(true)); paintMap(); if (before === 'field') map.sharpen() }
}
let smooth = null
function placeTags() {
  if (narrow()) return
  const a = block.cornerAt(0.085), b = block.cornerAt(0.6); if (!a) return
  const aim = [a[0], a[1], b[0], b[1]]; smooth = smooth ? smooth.map((v, i) => v + (aim[i] - v) * 0.16) : aim
  const put = (el, x, y) => { el.style.transform = `translate(${Math.round(Math.min(x, $('#block').clientWidth - 178) * 2) / 2}px,${Math.round((y - 10) * 2) / 2}px)` }
  put($('#tagTop'), smooth[0], Math.min(smooth[1], smooth[3] - 46)); put($('#tagRoot'), smooth[2], smooth[3])
}

/* ---------- results panel ---------- */

// Pointing at a bar lights its pixels on the map, or its columns in 3D
function light(set) {
  if (app.view !== 'relief') return pixels.light(set)
  const c = Float32Array.from(pixels.colours); if (set) for (let i = 0; i < c.length / 3; i++) if (!set.has(i)) c.set([196, 208, 216], i * 3)
  map.tint(c)
}
function wirePanel() {
  const bins = spread(app), say = $('#binText'), idle = say.textContent
  all('.spread button').forEach((b) => { const q = bins[b.dataset.bin]; const on = () => { if (!q.area) return; light(q.set); say.textContent = `${fmt(q.lo)} to ${fmt(q.hi)} mm: ${areaText(q.area)}` }, off = () => { light(null); say.textContent = idle }; b.onpointerenter = on; b.onfocus = on; b.onpointerleave = off; b.onblur = off })
  const on = (s, f) => { const n = $(s); if (n) n.onclick = f }
  on('#leave', leave); on('#edit', () => openSetup(app.field)); on('#csv', saveCsv); on('#pixels', savePixels); on('#share', share); on('#openCheck', openCheck); on('#report', report)
}
function leave() { stopPlay(); job?.abort(); block?.setActive(false); app.result = null; app.field = null; draft = null; app.view = 'map'; document.body.dataset.view = 'map'; map.level(); map.setField(null); state('start'); history.replaceState(null, '', location.pathname); listFields(); map.resize(); map.sharpen() }

/* ---------- drawing ---------- */

function drawInfo({ count, area, crossed, close }) {
  if (close) { useDrawing(); return }
  const t = $('#drawtext')
  if (crossed) t.textContent = 'The edges cross each other. Undo a corner.'
  else if (count === 0) t.textContent = map.zoom() < 13 ? 'Zoom in to your field first, then tap each corner.' : 'Tap each corner of the field.'
  else if (count < 3) t.textContent = 'Keep going: tap the next corner.'
  else t.innerHTML = `<b>${areaText(area)}</b>. Tap the first corner again, or press “Use this field”.`
  $('#finish').disabled = count < 3 || crossed; $('#undo').disabled = !count
}
function useDrawing() { const ring = map.finish(); if (ring && ring.length > 2 && !crosses(ring)) newField(ring.map((p) => p.map((x) => +x.toFixed(6)))) }

/* ---------- playing ---------- */

function stopPlay() { const was = playing; clearInterval(playing); playing = 0; $('#play').classList.remove('on'); $('#play').setAttribute('aria-label', 'Play the season'); if (was && app.result && onMap()) paintMap() }
function togglePlay() {
  if (playing) { stopPlay(); return }
  const end = lastPast(); if (app.at >= end) chart.pick(0)
  $('#play').classList.add('on'); $('#play').setAttribute('aria-label', 'Pause')
  playing = setInterval(() => { if (app.at >= end) { stopPlay(); return } chart.pick(app.at + 1) }, Math.max(70, Math.min(170, 15000 / end)))
}

/* ---------- comparing with measurements ---------- */

function openCheck() {
  const d = $('#check'), form = d.firstElementChild
  const draw = () => {
    form.innerHTML = checkForm(app); const text = form.querySelector('textarea'), file = form.querySelector('#obsFile')
    form.querySelector('#pickObs').onclick = () => file.click()
    file.onchange = async () => { const f = file.files[0]; if (f) { text.value = (await f.text()).trim(); apply(text.value) } }
    form.querySelector('#compare').onclick = () => apply(text.value); scatter(form.querySelector('#scatter'))
  }
  const apply = (t) => {
    const p = E.parseObserved(t); if (p.bad) { form.querySelector('.bad').textContent = `This line could not be read: “${p.bad}”. Write one day per line, for example 2026-07-01,4.2`; return }
    app.field.observed = t; saveField(app.field); recalc(); choosePixel(-1); $('.k-obs').hidden = !app.result.days.some((x) => x.observed !== null); draw()
  }
  draw(); if (!d.open) d.showModal(); scatter(form.querySelector('#scatter'))
}
function scatter(c) {
  if (!c || !c.clientWidth) return
  const p = app.result.days.filter((x) => x.observed !== null && x.etc !== null && !x.forecast), k = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight, g = c.getContext('2d')
  c.width = W * k; c.height = H * k; g.scale(k, k)
  const m = Math.ceil(Math.max(4, ...p.map((x) => Math.max(x.observed, x.etc)))), X = (v) => 40 + (v / m) * (W - 56), Y = (v) => H - 34 - (v / m) * (H - 46)
  g.font = '500 13px "Anek Telugu Variable", sans-serif'; g.fillStyle = '#5a666e'; g.strokeStyle = '#d5dee1'
  for (let i = 0; i <= m; i += m > 8 ? 2 : 1) { g.beginPath(); g.moveTo(X(0), Y(i)); g.lineTo(X(m), Y(i)); g.stroke(); g.textAlign = 'right'; g.fillText(i, 32, Y(i) + 4); g.textAlign = 'center'; g.fillText(i, X(i), H - 18) }
  g.fillText('Measured ETc, mm/day', (X(0) + X(m)) / 2, H - 2); g.textAlign = 'left'; g.fillText('Calculated ETc, mm/day', X(0) + 6, 12)
  g.strokeStyle = '#8a98a0'; g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(m), Y(m)); g.stroke()
  p.forEach((x) => { g.beginPath(); g.arc(X(x.observed), Y(x.etc), 4, 0, 7); g.fillStyle = 'rgba(31,111,178,.6)'; g.fill() })
}

/* ---------- taking it away ---------- */

const link = (f) => `f=${f.ring.map((p) => p.map((x) => x.toFixed(6)).join(',')).join(';')}&n=${encodeURIComponent(f.name)}` + (f.mode === 'sowing' && f.sown ? `&sown=${f.sown}` : f.start && f.end ? `&from=${f.start}&to=${f.end}` : '') + (f.irrigations?.length ? `&i=${f.irrigations.map(E.dayToIso).join(',')}` : '')
function fromLink() {
  const q = new URLSearchParams(location.hash.slice(1)); if (!q.get('f')) return null
  const ring = q.get('f').split(';').map((p) => p.split(',').map(Number)); if (ring.length < 3 || ring.some((p) => p.length !== 2 || !p.every(Number.isFinite) || Math.abs(p[1]) > 80)) return null
  const ok = (k) => (E.isoToDay(q.get(k)) !== null ? q.get(k) : null), sown = ok('sown'), start = ok('from'), end = ok('to')
  return { ring, name: (q.get('n') || '').slice(0, 60), more: { ...(sown ? { mode: 'sowing', sown } : start && end ? { mode: 'range', start, end } : {}), irrigations: (q.get('i') || '').split(',').map(E.isoToDay).filter((d) => d !== null) } }
}
function openLink(l) { const f = { id: Date.now().toString(36), name: l.name || 'Field', ring: l.ring, mode: 'sowing', sown: null, start: null, end: null, observed: '', ...l.more }, known = (read('neeru.fields') || []).find((x) => JSON.stringify(x.ring) === JSON.stringify(l.ring)); if (known) { f.id = known.id; f.observed = known.observed || '' } if (ready(f) && areaM2(f.ring) >= 100 && areaM2(f.ring) < 4e7) run(f); else openSetup(f) }
function download(name, blob) { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000) }
const fileName = () => app.field.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'field'
const num = (x, k) => (x === null || x === undefined || !Number.isFinite(x) ? '' : x.toFixed(k))
function saveCsv() {
  const rows = ['date,day_after_sowing,eto_mm,kc,etc_mm,ndvi,clear_image,irrigation,forecast,measured_etc_mm', ...app.result.days.map((d) => [d.iso, d.das ?? '', num(d.eto, 2), num(d.kc, 3), num(d.etc, 2), num(d.ndvi, 3), d.image ? 1 : 0, d.irrigated ? (d.known ? 'entered' : 'estimated') : '', d.forecast ? 1 : 0, num(d.observed, 2)].join(','))]
  download(fileName() + '-daily.csv', new Blob([rows.join('\n')], { type: 'text/csv' }))
}
function savePixels() { // each pixel as it lies in the field, cut at the boundary
  const { grid, result: r } = app, v = { etc: values('etc', 'total'), kc: values('kc', 'total'), ndvi: values('ndvi', 'total') }
  const features = grid.pieces.map((p, i) => { const q = p.map((z) => grid.toLonLat(z).map((x) => +x.toFixed(7))); return { type: 'Feature', properties: { pixel: i + 1, etc_mm: +v.etc[i].toFixed(1), eto_mm: +r.total.eto.toFixed(1), kc_mean: +v.kc[i].toFixed(3), ndvi_mean: +v.ndvi[i].toFixed(3), area_m2: +(grid.share[i] * grid.cell ** 2).toFixed(1) }, geometry: { type: 'Polygon', coordinates: [[...q, q[0]]] } } })
  download(fileName() + '-pixels.geojson', new Blob([JSON.stringify({ type: 'FeatureCollection', features })], { type: 'application/geo+json' }))
}
async function share() {
  const url = location.origin + location.pathname + '#' + link(app.field)
  if (navigator.share && small) { try { await navigator.share({ title: app.field.name, url }) } catch { /* closed */ } return }
  try { await navigator.clipboard.writeText(url); notice('Link copied. It holds the outline, dates and irrigation of this field.') } catch { notice(url, 20000) }
}
async function report() {
  const v = values('etc', 'total'), s = scale(v, 'etc', 'total'), copy = createPixels({ still: true }); copy.setGrid(app.grid); copy.show(v, s, LAYERS.etc.ramp, 0)
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const page = $('#report-page'); page.innerHTML = reportPage(app, copy.picture(), `Light to dark: ${fmt(s[0])} to ${fmt(s[1])} mm.`, chart.image(app.result.days, 760, 300))
  await Promise.all([...page.querySelectorAll('img')].map((x) => x.decode().catch(() => {}))); const old = document.title; document.title = `Crop water requirement, ${app.field.name}`; print(); document.title = old
}

/* ---------- wiring ---------- */

const chart = createChart($('#strip'), $('#tip'), { still, onPick: pickDay })
$('#strip').addEventListener('pointerdown', stopPlay); $('#play').onclick = togglePlay
$('#view').onclick = (e) => { const v = e.target.dataset.view; if (v && v !== app.view) setView(v) }
all('#layer button').forEach((b) => { b.lastElementChild.style.background = `linear-gradient(90deg, ${LAYERS[b.dataset.layer].ramp.join(',')})`; b.onclick = () => { app.layer = b.dataset.layer; paintMap() } })
$('#wholeField').onclick = () => choosePixel(-1)
$('#span').onclick = (e) => { if (e.target.dataset.span) { stopPlay(); setSpan(e.target.dataset.span) } }
$('#outline').onclick = () => { state('drawing'); map.draw() }; $('#finish').onclick = useDrawing; $('#undo').onclick = () => map.undo(); $('#cancel').onclick = () => { map.cancel(); state('start') }
$('#bySurvey').onclick = () => { state('survey'); survey.open() }
$('#example').onclick = () => { const { ring, name, ...more } = EXAMPLE; newField(ring, name, more) }
$('#stop').onclick = () => { job?.abort(); openSetup({ ...(draft || app.field) }) }
$('#home').onclick = (e) => { e.preventDefault(); map.cancel(); survey.hide(); leave() }
$('#open').onclick = () => $('#file').click()
$('#file').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return
  let ring = null; try { ring = readOutline(await f.text()) } catch { /* handled below */ }
  if (ring) newField(ring, f.name.replace(/\.[^.]+$/, '')); else notice('No field outline found in that file. Open a GeoJSON or KML file with a polygon.')
}
$('#locate').onclick = () => {
  if (!navigator.geolocation) { notice('This browser cannot share your location. Search for your village instead.'); return }
  navigator.geolocation.getCurrentPosition((p) => map.goTo([p.coords.longitude, p.coords.latitude], 16.5), () => notice('Your location was not shared. Search for your village instead.'), { enableHighAccuracy: true, timeout: 12000 })
}
let asking = null, wait = 0, found = []
const places = $('#places')
$('#place').addEventListener('input', (e) => {
  clearTimeout(wait); asking?.abort(); const q = e.target.value.trim(); if (q.length < 3) { places.hidden = true; return }
  wait = setTimeout(async () => {
    asking = new AbortController()
    try {
      found = await findPlace(q, map.zoom() > 5 ? map.center() : [79, 16], asking.signal)
      places.replaceChildren(...(found.length ? found.map((p) => { const li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.append(p.name, Object.assign(document.createElement('span'), { textContent: p.detail })); b.onclick = () => go(p); li.append(b); return li }) : [Object.assign(document.createElement('li'), { textContent: 'No place found. Try a nearby town.', className: 'none' })]))
      places.hidden = false
    } catch (err) { if (err.name !== 'AbortError') notice('Place search is not answering. Move the map by hand, or enter coordinates.') }
  }, 260)
})
const go = (p) => { places.hidden = true; $('#place').value = p.name; $('#place').blur(); if (now() === 'survey') survey.hide(); if (now() !== 'drawing') leave(); map.goTo(p.at, p.detail === 'Coordinates' ? 16.5 : 14.6) }
$('#search').onsubmit = (e) => { e.preventDefault(); if (found[0] && !places.hidden) go(found[0]) }
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#search')) places.hidden = true })
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { places.hidden = true; if (map?.drawing) $('#cancel').click() } else if (map?.drawing && e.key === 'Backspace' && !/INPUT|TEXTAREA/.test(e.target.tagName)) map.undo(); else if (map?.drawing && e.key === 'Enter' && e.target === document.body) useDrawing() })
let sizing = 0
addEventListener('resize', () => { cancelAnimationFrame(sizing); sizing = requestAnimationFrame(() => { map?.resize(); if (now() === 'result') { chart.resize(); if (covered()) block.resize(); else map.relief(app.view === 'relief', app.field.ring, free(true)), paintMap() } }) })

const makeSurvey = () => { survey = createSurvey($('#survey'), { map, small, areaText, onUse: (ring, name) => newField(ring, name), onClose: () => state('start'), onError: notice }) }
import('./map.js').then(({ createMap }) => {
  let first = true
  map = createMap($('#map'), { still, hidden: covered, onParcel: (p) => survey.tap(p), onDraft: drawInfo, onMove: (at, p, tapped) => hoverPixel(at, p, tapped), onReady: () => { if (!first) return; first = false; const l = fromLink(); if (l) openLink(l) } })
  makeSurvey(); window.dss = { app, map, chart, values, get block() { return block } }
}).catch((e) => { // no 3D graphics: the numbers still work, from a survey number, a file or a saved field
  console.error(e); const nothing = () => {}, soon = async () => {}
  map = { map: {}, drawing: false, draw: nothing, undo: nothing, finish: () => null, cancel: nothing, setField: nothing, shade: nothing, moving: nothing, tint: nothing, columns: nothing, setHeights: nothing, relief: nothing, level: nothing, columnAt: () => -1, paint: nothing, stop: nothing, resize: nothing, sharpen: nothing, parcels: nothing, look: soon, goTo: soon, showField: soon, center: () => [79, 16], zoom: () => 0 }
  makeSurvey(); $('#outline').disabled = $('#locate').disabled = true
  notice('This browser cannot show the map. You can still choose a survey number or open a file. For the map, update the browser or try Chrome.', 15000)
  const l = fromLink(); if (l) openLink(l)
})
listFields()
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js').catch(() => {})
