import './style.css'
import * as E from './engine.js'
import { areaM2, centroid, fieldGrid, readOutline, crosses } from './geo.js'
import { loadWeather, listScenes, loadScenes, findPlace } from './sources.js'
import { createTimeline } from './timeline.js'
import { createSurvey } from './survey.js'
import { gridPicture, fieldPicture } from './colour.js'
import { panel, settingsForm, checkForm, fmt, needText } from './views.js'

const $ = (s) => document.querySelector(s)
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const small = matchMedia('(max-width: 820px), (pointer: coarse)').matches
const EXAMPLE = { name: 'Field at TNAU, Coimbatore', ring: [[76.93807552687423, 11.007849809987379], [76.93859855763213, 11.007849809987379], [76.93859855763213, 11.008476429795728], [76.93807552687423, 11.008476429795728]] }
const DEFAULTS = () => ({ eq: { ...E.EQUATION }, soil: 'loam', soilEvap: true, flooded: false, irrigationMode: 'auto', irrigations: [], factor: [1] })
const ACRE = 4046.8564

const app = { field: null, grid: null, data: null, result: null, at: 0, unit: read('neeru.unit') || 'litres', view: 'field' }
let map = null, survey = null, block = null, job = null, playing = 0

function read(k) { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }
function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private window: nothing is kept */ } }

/* ---------- small things ---------- */

const state = (s) => { document.body.dataset.state = s; $('#drawbar').hidden = s !== 'drawing'; $('#reading').hidden = s !== 'reading'; $('#survey').hidden = s !== 'survey' }
let noticeTimer
function notice(text, ms = 6000) { const n = $('#notice'); n.textContent = text; n.hidden = !text; clearTimeout(noticeTimer); if (text) noticeTimer = setTimeout(() => { n.hidden = true }, ms) }
const covered = () => document.body.dataset.state === 'result' && app.view === 'field' && !!block
const day = () => app.result.days[app.at]
const todayIndex = () => { const i = app.result.days.findIndex((d) => d.day === app.data.today); return i < 0 ? app.result.days.length - 1 : i }

/* ---------- fields ---------- */

function saveField() {
  const f = app.field, all = (read('neeru.fields') || []).filter((x) => x.id !== f.id)
  all.unshift(f); write('neeru.fields', all.slice(0, 40)); listFields()
}
function listFields() {
  const all = read('neeru.fields') || [], box = $('#saved')
  box.hidden = !all.length
  box.querySelector('ul').replaceChildren(...all.map((f) => {
    const li = document.createElement('li'), open = document.createElement('button'), del = document.createElement('button')
    open.append(f.name + ' ', Object.assign(document.createElement('small'), { textContent: areaText(areaM2(f.ring)) })); open.onclick = () => openField(f)
    del.className = 'icon'; del.setAttribute('aria-label', 'Remove ' + f.name); del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'
    del.onclick = () => { write('neeru.fields', all.filter((x) => x.id !== f.id)); listFields() }
    li.append(open, del); return li
  }))
}
const areaText = (m2) => (m2 / ACRE < 1000 ? fmt(m2 / ACRE, m2 / ACRE < 10 ? 2 : 0) + ' acres' : fmt(m2 / 1e6, 1) + ' km²')
function newField(ring, name, start) {
  const known = (read('neeru.fields') || []).find((f) => JSON.stringify(f.ring) === JSON.stringify(ring))
  if (known && !start) return openField(known)
  const n = (read('neeru.fields') || []).filter((f) => /^Field \d+$/.test(f.name)).length + 1
  openField({ id: Date.now().toString(36), name: name || 'Field ' + n, ring, start: start || null, settings: DEFAULTS(), observed: '' })
}

async function openField(f) {
  if (areaM2(f.ring) < 400) { notice('That outline is smaller than a tenth of an acre. The satellite sees 10 m squares, so draw a larger field.'); return }
  if (areaM2(f.ring) > 4e7) { notice('That outline is larger than 40 km². Draw one field, not a region.'); return }
  stopPlay(); job?.abort(); job = new AbortController()
  const { signal } = job
  f.settings = { ...DEFAULTS(), ...f.settings }
  app.field = f; app.grid = fieldGrid(f.ring); app.data = null
  history.replaceState(null, '', '#' + link(f))
  state('reading'); map.setField(f.ring)
  const landed = map.showField(f.ring, small ? 60 : 120)
  $('#passes').replaceChildren()
  const say = { weather: 'Weather: asking', passes: 'Satellite passes: asking' }
  const tell = () => { $('#readtext').textContent = `${say.weather}. ${say.passes}.` }
  tell()
  const here = centroid(f.ring), now = E.msToDay(Date.now(), Math.round(here[0] / 15) * 3600)
  const start = f.start ? E.isoToDay(f.start) : now - 90
  const lift = import('./block.js') // the 3D view loads while the data does
  try {
    const wait = Promise.all([
      loadWeather(here, start - E.SPIN_UP, signal).then((w) => { say.weather = 'Weather: ready'; tell(); return w }),
      listScenes(here, start - E.LOOKBACK, now, signal)
    ])
    const [weather, list] = await wait
    say.passes = `Satellite passes: 0 of ${list.length} read`; tell()
    let clear = 0
    const { scenes, failed } = await loadScenes(list, app.grid, weather.offset, (s, done, all) => {
      if (s) { const ok = s.clear >= 0.8 && s.blue < 0.12; clear += ok; const c = gridPicture(app.grid, s.grid); if (!ok) c.className = 'cloud'; c.title = E.dayToIso(s.day); if ($('#passes').childElementCount < 66) $('#passes').append(c) }
      say.passes = `Satellite passes: ${done} of ${all} read, ${clear} clear`; tell()
    }, signal)
    const kept = E.pickClear(scenes)
    if (!kept.length) throw new Error('no-images')
    const keptIds = new Set(kept.map((s) => s.id))
    app.data = {
      weather: weather.days, today: weather.today, start: Math.min(start, weather.today - 7), site: { lat: here[1], elev: weather.elev }, failed,
      images: Object.fromEntries(kept.map((s) => [s.day, s.ndvi])), grids: Object.fromEntries(kept.map((s) => [s.day, s.grid])),
      passes: scenes.map((s) => ({ day: s.day, ndvi: s.ndvi, kept: keptIds.has(s.id) }))
    }
    if (!f.start) f.start = E.dayToIso(app.data.start)
    await landed // the block takes the place of the outline on the map
    if (signal.aborted) return
    if (!block) {
      const { createBlock } = await lift
      if (signal.aborted) return
      try { block = createBlock($('#block'), { still, small }); block.onFrame = placeTags } catch (e) { console.warn(e); setView('map'); $('#view').hidden = true }
    }
    if (signal.aborted) return
    recalc(); app.at = todayIndex(); saveField()
    if (block) {
      block.resize(); block.setField(app.grid, f.settings.soil)
      await Promise.race([block.ready(), new Promise((r) => setTimeout(r, 4000))])
      if (signal.aborted) return
    }
    state('result')
    setView(app.view); renderPanel(); showDay(app.at, true)
    timeline.resize(); timeline.set(app.result, app.data.passes, app.data.today, app.at, true)
    setTimeout(settle, 800)
    if (failed) notice(`${failed} satellite passes could not be read. The result uses the others.`)
  } catch (e) {
    if (e.name === 'AbortError') return
    console.error(e); state('start')
    notice(e.message === 'no-images' ? 'No clear satellite image of this field in this period. Choose an earlier start date or try again after the clouds pass.'
      : e.message === 'weather-limit' ? 'The free weather service has reached its daily limit for this internet connection. Try another connection, such as mobile data, or try again tomorrow.'
      : e.message === 'satellite' ? 'The satellite service is not answering. Try again in a few minutes.'
        : navigator.onLine === false ? 'You are offline. Connect to the internet and try again.' : 'The weather or satellite service did not answer. Try again in a minute.', 20000)
  }
}

function recalc() {
  const d = app.data, f = app.field
  app.observed = E.parseObserved(f.observed)
  app.result = E.compute({ start: d.start, end: d.today + 7, today: d.today, weather: d.weather, images: d.images, site: d.site, settings: f.settings, observed: app.observed.values })
}
function refresh() { recalc(); app.at = Math.min(app.at, app.result.days.length - 1); renderPanel(); showDay(app.at); timeline.set(app.result, app.data.passes, app.data.today, app.at, false); saveField() }

/* ---------- a day ---------- */

let shown = 0, tween = 0
function showDay(i, first) {
  app.at = i
  const d = day(), [a, b, t] = d.blend, { grids } = app.data
  block?.setDay(d, grids[a], grids[b], t, app.field.settings.flooded)
  if (app.view === 'map') paintMap()
  const strip = $('#strip'); strip.setAttribute('aria-valuenow', i); strip.setAttribute('aria-valuetext', `${timeline.label(d)}, ${fmt(d.etc, 1)} millimetres`)
  // text
  const text = needText(app, d), big = $('#panel .big'), aim = text.value
  $('#panel .lead').textContent = text.lead; $('#panel .unit').textContent = text.unit
  cancelAnimationFrame(tween)
  if (aim === null) big.textContent = 'No data'
  else {
    const from = first ? 0 : shown, t0 = performance.now(), run = (now) => {
      const k = still || playing ? 1 : Math.min(1, (now - t0) / (first ? 1100 : 320)); shown = from + (aim - from) * (1 - (1 - k) ** 3)
      big.textContent = fmt(app.unit === 'litres' ? Math.round(shown / 10) * 10 : shown, text.digits); if (k < 1) tween = requestAnimationFrame(run)
    }; run(t0)
  }
  const mm = (x) => fmt(x, 1) + ' mm', full = Math.max(d.eto || 1, d.etc || 0) * 1.02
  $('#panel .bar .crop').style.transform = `scaleX(${(d.crop || 0) / full})`; $('#panel .bar .soil').style.transform = `scaleX(${((d.crop || 0) + (d.soil || 0)) / full})`
  $('#dCrop').textContent = mm(d.crop); $('#dSoil').textContent = mm(d.soil); $('#dRef').textContent = mm(d.eto)
  $('#dSum').textContent = `Crop factor ${fmt(d.kcb, 2)} from greenness (NDVI ${fmt(d.ndvi, 2)}), plus ${fmt(d.ke, 2)} from wet soil.`
  const mark = $('#mark'), known = app.field.settings.irrigations.includes(d.day)
  mark.hidden = d.forecast; mark.textContent = known ? `Remove irrigation on ${timeline.label(d)}` : d.day === app.data.today ? 'Irrigated today' : `Irrigated on ${timeline.label(d)}`
  $('#now').hidden = d.day === app.data.today
  // labels on the cut face
  const soil = E.SOILS[app.field.settings.soil], taw = soil.awc * 0.6
  $('#tagTop b').textContent = 'Top soil'; $('#tagTop span').textContent = d.topSoil > 0.66 ? 'wet' : d.topSoil > 0.25 ? 'drying' : 'dry'
  $('#tagRoot b').textContent = 'Root zone'; $('#tagRoot span').textContent = `${fmt(d.rootZone * taw, 0)} of ${fmt(taw, 0)} mm left`
}
let smooth = null
function placeTags() {
  if (small && innerWidth <= 820) return // on a phone they are one line under the block
  const a = block.cornerAt(0.085), b = block.cornerAt(0.6); if (!a) return
  const aim = [a[0], a[1], b[0], b[1]]
  smooth = smooth ? smooth.map((v, i) => v + (aim[i] - v) * 0.16) : aim
  const edge = $('#land').clientWidth, wide = 178
  const put = (el, x, y) => { el.style.transform = `translate(${Math.round(Math.min(x, edge - wide) * 2) / 2}px,${Math.round((y - 10) * 2) / 2}px)` }
  put($('#tagTop'), smooth[0], Math.min(smooth[1], smooth[3] - 46)); put($('#tagRoot'), smooth[2], smooth[3])
}
function paintMap() {
  const [a, b, t] = day().blend, A = app.data.grids[a], B = app.data.grids[b]
  map.paint(fieldPicture(app.grid, A.map((v, i) => v + (B[i] - v) * t)), app.grid.box)
}
function setView(v) {
  app.view = block ? v : 'map'; document.body.dataset.view = app.view
  document.querySelectorAll('#view button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === app.view))
  block?.setActive(app.view === 'field' && document.body.dataset.state === 'result')
  if (app.view === 'map' && app.result) { paintMap(); requestAnimationFrame(() => { map.resize(); map.showField(app.field.ring, small ? 40 : 90) }) }
}
function settle() { map.resize(); map.sharpen(); if (app.result) { block?.resize(); timeline.resize() } }

/* ---------- panel ---------- */

function renderPanel() {
  $('#panel').innerHTML = panel(app)
  const on = (s, f, e = 'click') => { const n = $(s); if (n) n.addEventListener(e, f) }
  on('#rename', (e) => { app.field.name = e.target.value.trim() || app.field.name; e.target.value = app.field.name; saveField() }, 'change')
  on('#leave', leave); on('#edit', () => { state('drawing'); setView('map'); map.adjust(app.field.ring); app.editing = app.field })
  document.querySelectorAll('.units button').forEach((b) => { b.onclick = () => { app.unit = b.dataset.unit; write('neeru.unit', app.unit); document.querySelectorAll('.units button').forEach((x) => x.setAttribute('aria-pressed', x === b)); showDay(app.at) } })
  document.querySelectorAll('.week button').forEach((b) => { b.onclick = () => timeline.pick(Number(b.dataset.i)) })
  on('#since', (e) => { const d = E.isoToDay(e.target.value); if (d === null || d > app.data.today - 7) { notice('Choose a start date at least a week ago.'); e.target.value = app.field.start; return } if (d < app.data.today - 730) { notice('Choose a start date within the last two years.'); e.target.value = app.field.start; return } app.field.start = e.target.value; openField(app.field) }, 'change')
  on('#mark', () => toggleIrrigation(day().day)); on('#now', () => timeline.pick(todayIndex()))
  document.querySelectorAll('.chips button').forEach((b) => { b.onclick = () => toggleIrrigation(Number(b.dataset.day)) })
  on('#openSettings', openSettings); on('#openCheck', openCheck); on('#csv', saveCsv); on('#picture', savePicture); on('#share', share)
}
function toggleIrrigation(d) {
  const s = app.field.settings, i = s.irrigations.indexOf(d)
  if (i >= 0) s.irrigations.splice(i, 1); else { s.irrigations.push(d); s.irrigations.sort((a, b) => a - b) }
  refresh()
}
function leave() { stopPlay(); job?.abort(); block?.setActive(false); app.result = null; app.field = null; map.setField(null); state('start'); history.replaceState(null, '', location.pathname); listFields(); setTimeout(settle, 800) }

/* ---------- drawing ---------- */

function drawInfo({ count, area, crossed, close }) {
  if (close) { useDrawing(); return }
  const t = $('#drawtext')
  if (crossed) t.textContent = 'The edges cross each other. Move or undo a corner.'
  else if (app.editing) t.innerHTML = `Drag the corners. <b>${areaText(area)}</b>`
  else if (count === 0) t.textContent = map.zoom() < 13 ? 'Zoom in to your field first, then tap each corner.' : 'Tap each corner of the field.'
  else if (count < 3) t.textContent = 'Keep going: tap the next corner.'
  else t.innerHTML = `<b>${areaText(area)}</b>. Tap the first corner again, or press “Use this field”.`
  $('#finish').disabled = count < 3 || crossed; $('#undo').hidden = !!app.editing; $('#undo').disabled = !count
}
function useDrawing() {
  const ring = map.finish()
  if (!ring || ring.length < 3 || crosses(ring)) return
  if (app.editing) { const f = app.editing; app.editing = null; f.ring = ring; openField(f) } else newField(ring)
}
function startDrawing() { app.editing = null; state('drawing'); map.draw() }
function cancelDrawing() { map.cancel(); if (app.editing) { const f = app.editing; app.editing = null; map.setField(f.ring); state('result'); setView('field') } else state('start') }

/* ---------- playing ---------- */

function stopPlay() { clearInterval(playing); playing = 0; $('#play').classList.remove('on'); $('#play').setAttribute('aria-label', 'Play the season') }
function togglePlay() {
  if (playing) { stopPlay(); return }
  const end = todayIndex(); if (app.at >= end) timeline.pick(0)
  $('#play').classList.add('on'); $('#play').setAttribute('aria-label', 'Pause')
  playing = setInterval(() => { if (app.at >= end) { stopPlay(); return } timeline.pick(app.at + 1) }, Math.max(60, Math.min(170, 15000 / end)))
}

/* ---------- dialogs ---------- */

function openSettings() {
  const d = $('#settings'), form = d.firstElementChild, s = app.field.settings
  form.innerHTML = settingsForm(s); d.showModal()
  form.onsubmit = (e) => {
    if (e.submitter?.value === 'reset') { app.field.settings = { ...DEFAULTS(), irrigations: s.irrigations }; refresh(); block?.setField(app.grid, 'loam'); showDay(app.at); return }
    if (e.submitter?.value !== 'save') return
    const v = Object.fromEntries(new FormData(form)), slope = Number(v.slope), intercept = Number(v.intercept)
    const factor = v.factor.split(',').map((x) => Number(x.trim()))
    const wrong = !(slope > 0 && slope <= 8) || !(Math.abs(intercept) <= 2) ? 'The slope must be above 0, and the intercept between -2 and 2.'
      : ![1, 12].includes(factor.length) || !factor.every((x) => x >= 0.5 && x <= 2) ? 'Reference ET correction: enter 1 number, or 12 numbers for January to December, each from 0.5 to 2.' : ''
    if (wrong) { e.preventDefault(); form.querySelector('.bad').textContent = wrong; return }
    const soil = v.soil !== s.soil
    Object.assign(s, { eq: { slope, intercept }, factor, soil: v.soil, soilEvap: v.soilEvap === 'on', flooded: v.flooded === 'on', irrigationMode: v.irrigationMode })
    refresh(); if (soil && block) { block.setField(app.grid, s.soil); showDay(app.at) }
  }
}
function openCheck() {
  const d = $('#check'), form = d.firstElementChild
  const draw = () => {
    form.innerHTML = checkForm(app); const text = form.querySelector('textarea')
    form.querySelector('#obsFile').onchange = async (e) => { const f = e.target.files[0]; if (f) { text.value = (await f.text()).trim(); apply(text.value) } }
    form.querySelector('#compare').onclick = () => apply(text.value)
    const use = form.querySelector('#useFit')
    if (use) use.onclick = () => { const f = app.result.check.fit; Object.assign(app.field.settings, { eq: { slope: +f.slope.toFixed(3), intercept: +f.intercept.toFixed(3) }, soilEvap: false }); refresh(); draw(); notice('The local equation is now used for this field. Test it on another season.') }
    scatter(form.querySelector('#scatter'))
  }
  const apply = (t) => {
    const p = E.parseObserved(t)
    if (p.bad) { form.querySelector('.bad').textContent = `This line could not be read: “${p.bad}”. Write one day per line, for example 2026-07-01,4.2`; return }
    app.field.observed = t; refresh(); draw()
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
  g.fillText('Measured, mm/day', (X(0) + X(m)) / 2, H - 2); g.textAlign = 'left'; g.fillText('Neeru, mm/day', X(0) + 6, 12)
  g.strokeStyle = '#8a98a0'; g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(m), Y(m)); g.stroke()
  p.forEach((x) => { g.beginPath(); g.arc(X(x.observed), Y(x.etc), 4, 0, 7); g.fillStyle = 'rgba(31,111,178,.6)'; g.fill() })
}

/* ---------- taking it away ---------- */

const link = (f) => 'f=' + f.ring.map((p) => p.map((x) => x.toFixed(6)).join(',')).join(';') + (f.start ? '&s=' + f.start : '') + '&n=' + encodeURIComponent(f.name)
function fromLink() {
  const q = new URLSearchParams(location.hash.slice(1)); if (!q.get('f')) return null
  const ring = q.get('f').split(';').map((p) => p.split(',').map(Number))
  if (ring.length < 3 || ring.some((p) => p.length !== 2 || !p.every(Number.isFinite) || Math.abs(p[1]) > 90)) return null
  return { ring, start: E.isoToDay(q.get('s')) !== null ? q.get('s') : null, name: (q.get('n') || '').slice(0, 60) }
}
function download(name, blob) { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000) }
const fileName = () => 'neeru-' + (app.field.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'field')
function saveCsv() {
  const n = (x, k) => (x === null || !Number.isFinite(x) ? '' : x.toFixed(k))
  const rows = ['date,reference_et_mm,kc,kc_crop,kc_soil,water_need_mm,crop_mm,soil_mm,rain_mm,ndvi,clear_image,image_age_days,irrigated,forecast,measured_mm',
    ...app.result.days.map((d) => [d.iso, n(d.eto, 2), n(d.kc, 3), n(d.kcb, 3), n(d.ke, 3), n(d.etc, 2), n(d.crop, 2), n(d.soil, 2), n(d.rain, 1), n(d.ndvi, 3), d.image !== null ? 1 : 0, d.age ?? '', d.irrigated ? (d.known ? 'known' : 'assumed') : '', d.forecast ? 1 : 0, n(d.observed, 2)].join(','))]
  download(fileName() + '.csv', new Blob([rows.join('\n')], { type: 'text/csv' }))
}
async function savePicture() {
  const c = document.createElement('canvas'), W = (c.width = 1600), H = (c.height = 1000), g = c.getContext('2d'), d = day(), t = needText(app, d)
  const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#5f7d8b'); sky.addColorStop(0.5, '#a9bfc8'); sky.addColorStop(1, '#dbe6e9'); g.fillStyle = sky; g.fillRect(0, 0, W, H)
  if (block) { const im = new Image(); im.src = block.picture(1500, 1000); await im.decode(); g.drawImage(im, 290, -40) }
  const F = '"Anek Telugu Variable", sans-serif'
  g.fillStyle = '#fff'; g.font = `600 34px ${F}`; g.fillText(app.field.name, 70, 100); g.font = `520 32px ${F}`; g.fillText(t.lead, 70, 620)
  g.font = `700 150px ${F}`; g.fillText(fmt(t.value, t.digits), 62, 760); g.fillStyle = '#2a2530'; g.font = `600 38px ${F}`; g.fillText(t.unit, 70, 815); g.font = `500 25px ${F}`
  g.fillText(`${timeline.label(d)}. From Sentinel-2 images and ECMWF weather. Not checked against measurements.`, 70, 940)
  c.toBlob((b) => download(fileName() + '-' + d.iso + '.png', b))
}
async function share() {
  const url = location.origin + location.pathname + '#' + link(app.field)
  if (navigator.share && small) { try { await navigator.share({ title: app.field.name, url }) } catch { /* closed */ } return }
  try { await navigator.clipboard.writeText(url); notice('Link copied. It contains the outline of this field.') } catch { notice(url, 20000) }
}

/* ---------- wiring ---------- */

const timeline = createTimeline($('#strip'), { still, onPick: (d, i) => showDay(i), onIrrigate: toggleIrrigation })
$('#strip').addEventListener('pointerdown', stopPlay); $('#play').onclick = togglePlay
$('#view').onclick = (e) => { const v = e.target.dataset.view; if (v) { setView(v); if (v === 'field') { block?.resize(); block?.regrow() } } }
$('#outline').onclick = startDrawing; $('#finish').onclick = useDrawing; $('#undo').onclick = () => map.undo(); $('#cancel').onclick = cancelDrawing
$('#bySurvey').onclick = () => { state('survey'); survey.open() }
$('#example').onclick = () => newField(EXAMPLE.ring, EXAMPLE.name)
$('#stop').onclick = () => { job?.abort(); app.result ? (state('result'), setView('field')) : leave() }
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
      places.replaceChildren(...(found.length ? found.map((p) => { const li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.append(p.name, Object.assign(document.createElement('span'), { textContent: p.detail })); b.onclick = () => go(p); li.append(b); return li }) : [Object.assign(document.createElement('li'), { textContent: 'No place found. Try a nearby town.', style: 'padding:9px 14px 7px' })]))
      places.hidden = false
    } catch (err) { if (err.name !== 'AbortError') notice('Place search is not answering. Move the map by hand, or enter coordinates.') }
  }, 260)
})
const go = (p) => { places.hidden = true; $('#place').value = p.name; $('#place').blur(); map.goTo(p.at, p.detail === 'Coordinates' ? 16.5 : 14.6); if (document.body.dataset.state === 'survey') survey.hide(); if (document.body.dataset.state !== 'drawing') leave() }
$('#search').onsubmit = (e) => { e.preventDefault(); if (found[0] && !places.hidden) go(found[0]) }
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#search')) places.hidden = true })
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { places.hidden = true; if (map?.drawing) cancelDrawing() } else if (map?.drawing && !app.editing && e.key === 'Backspace' && !/INPUT|TEXTAREA/.test(e.target.tagName)) map.undo(); else if (map?.drawing && e.key === 'Enter' && e.target === document.body) useDrawing() })
$('#block').addEventListener('pointermove', (e) => {
  const box = $('#pixel'), v = e.pointerType === 'mouse' && !e.buttons && block ? block.pixelAt(e.offsetX, e.offsetY) : null
  box.hidden = v === null; if (v === null) return
  box.textContent = `Greenness ${fmt(v, 2)}, crop factor ${fmt(E.kcbFromNdvi(v, app.field.settings.eq), 2)}`; box.style.transform = `translate(${Math.min(e.offsetX + 14, $('#land').clientWidth - 240)}px,${e.offsetY - 42}px)`
})
$('#block').addEventListener('pointerleave', () => { $('#pixel').hidden = true })
let sizing = 0
new ResizeObserver(() => { cancelAnimationFrame(sizing); sizing = requestAnimationFrame(() => { map?.resize(); if (document.body.dataset.state === 'result') { block?.resize(); timeline.resize() } }) }).observe($('#stage'))
document.fonts?.ready.then(() => timeline.draw())

import('./map.js').then(({ createMap }) => {
  let first = true
  map = createMap($('#map'), { still, hidden: covered, onParcel: (p) => survey.tap(p), onDraft: drawInfo, onReady: () => { if (!first) return; first = false; const l = fromLink(); if (l) newField(l.ring, l.name, l.start); requestIdleCallback?.(() => import('./block.js')) } })
  survey = createSurvey($('#survey'), { map, small, areaText, onUse: (ring, name) => newField(ring, name), onClose: () => state('start'), onError: notice })
  window.neeru = { app, map, get block() { return block }, timeline }
}).catch((e) => { // no 3D graphics: the numbers still work, from a survey number, a file or a saved field
  console.error(e); const nothing = () => {}, now = async () => {}
  map = { map: {}, drawing: false, draw: nothing, adjust: nothing, undo: nothing, finish: () => null, cancel: nothing, setField: nothing, paint: nothing, stop: nothing, resize: nothing, sharpen: nothing, parcels: nothing, look: now, goTo: now, showField: now, center: () => [79, 16], zoom: () => 0 }
  survey = createSurvey($('#survey'), { map, small, areaText, onUse: (ring, name) => newField(ring, name), onClose: () => state('start'), onError: notice })
  $('#outline').disabled = $('#locate').disabled = true
  notice('This browser cannot show the map. You can still choose a survey number or open a file. For the map, update the browser or try Chrome.', 15000)
  const l = fromLink(); if (l) newField(l.ring, l.name, l.start)
})
listFields()
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js').catch(() => {})
