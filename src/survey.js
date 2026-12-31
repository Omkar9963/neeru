// District, block, village, survey number, sub-division: each choice brings the map closer.
import { ringBox, areaM2, centroid, inside, fieldGrid } from './geo.js'

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true })

export function decodeRing(e, [x0, y0]) {
  const out = []; let x = 0, y = 0
  for (let i = 0; i < e.length; i += 2) { x += e[i]; y += e[i + 1]; out.push([+(x0 + x / 1e6).toFixed(6), +(y0 + y / 1e6).toFixed(6)]) }
  return out
}
// File of one village -> surveys with their outlines
export function readVillage({ o, s }) {
  return Object.keys(s).sort(natural).map((n) => {
    const parts = Object.keys(s[n].p).sort(natural).map((d) => ({ d, ring: decodeRing(s[n].p[d], o) }))
    return { n, parts, ring: s[n].r ? decodeRing(s[n].r, o) : parts[0].ring, pieces: !!s[n].x }
  })
}
// The parcel under a point; the smallest one where shapes lie over each other
export function parcelAt(surveys, p) {
  let best = null
  for (const s of surveys) for (const q of s.parts) {
    q.box ||= ringBox(q.ring)
    if (p[0] < q.box[0] || p[0] > q.box[2] || p[1] < q.box[1] || p[1] > q.box[3] || !inside(p, q.ring)) continue
    const a = areaM2(q.ring); if (!best || a < best.a) best = { a, survey: s, part: q }
  }
  return best
}

/* A list that narrows while typing */
function combo(box, { label, onPick }) {
  const id = 'c' + label.replace(/\W/g, '')
  box.innerHTML = `<label for="${id}">${label}</label><input id="${id}" role="combobox" autocomplete="off" aria-expanded="false" aria-controls="${id}l" disabled><ul id="${id}l" role="listbox" hidden></ul>`
  const input = box.querySelector('input'), list = box.querySelector('ul')
  let items = [], shown = [], chosen = null, at = -1
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.value = chosen ? chosen.text : '' }
  const draw = (q) => {
    const k = q.trim().toLowerCase(); shown = k ? items.filter((i) => i.text.toLowerCase().startsWith(k)) : items
    if (k && !shown.length) shown = items.filter((i) => i.text.toLowerCase().includes(k))
    at = shown.length && k ? 0 : -1
    list.innerHTML = shown.slice(0, 200).map((i, n) => `<li role="option" id="${id}-${n}" data-n="${n}" aria-selected="${n === at}">${esc(i.text)}${i.note ? `<small>${esc(i.note)}</small>` : ''}</li>`).join('') || '<li class="none">Not in this list</li>'
    list.hidden = false; input.setAttribute('aria-expanded', 'true'); list.scrollTop = 0; mark()
  }
  const mark = () => { list.querySelectorAll('[role=option]').forEach((l, n) => l.setAttribute('aria-selected', n === at)); const l = list.children[at]; if (l && at >= 0) { l.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', l.id) } }
  const pick = (i) => { chosen = i; close(); onPick(i) }
  input.addEventListener('focus', () => { input.select(); draw('') })
  input.addEventListener('click', () => { if (list.hidden) draw('') })
  input.addEventListener('input', () => draw(input.value))
  input.addEventListener('blur', () => setTimeout(close, 120))
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) draw(''); at = Math.max(0, Math.min(Math.min(shown.length, 200) - 1, at + (e.key === 'ArrowDown' ? 1 : -1))); mark() }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[at]) { pick(shown[at]); input.blur() } }
    else if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); input.blur() }
  })
  list.addEventListener('pointerdown', (e) => { const l = e.target.closest('[data-n]'); e.preventDefault(); if (l) { pick(shown[+l.dataset.n]); input.blur() } })
  return {
    fill(next, hint) { items = next; chosen = null; input.value = ''; input.disabled = !next.length; input.placeholder = hint || '' },
    set(v) { chosen = items.find((i) => i.value === v) || null; input.value = chosen ? chosen.text : '' },
    focus() { input.focus() }
  }
}

export function createSurvey(el, { map, small, areaText, onUse, onClose, onError }) {
  el.innerHTML = `<h1>Choose a survey number</h1><div class="combos"><div></div><div></div><div></div><div></div><div></div></div>
    <p id="parcel" aria-live="polite"></p><div class="row"><button class="primary" id="useParcel" disabled>Use this field</button><button id="closeSurvey">Cancel</button></div>`
  const [d, b, v, s, q] = [...el.querySelectorAll('.combos > div')], text = el.querySelector('#parcel'), use = el.querySelector('#useParcel')
  let index = null, village = null, surveys = [], survey = null, part = null
  const files = new Map()
  const pad = () => { const r = el.getBoundingClientRect(); return small || innerWidth <= 820 ? { top: 70, left: 24, right: 24, bottom: Math.min(r.height + 40, innerHeight * 0.62) } : { top: 80, left: r.right + 40, right: 60, bottom: 60 } }
  const opt = (a) => a.map((x) => ({ text: x.n, value: x.n, ref: x }))
  const cD = combo(d, { label: 'District', onPick: (i) => { cB.fill(opt(i.ref.blocks), 'Choose'); none(); one(cB, i.ref.blocks, pickBlock) } })
  const cB = combo(b, { label: 'Block', onPick: (i) => pickBlock(i.ref) })
  const cV = combo(v, { label: 'Village', onPick: (i) => openVillage(i.ref) })
  const cS = combo(s, { label: 'Survey number', onPick: (i) => pickSurvey(i.ref) })
  const cQ = combo(q, { label: 'Sub-division', onPick: (i) => pickPart(i.ref) })
  const one = (c, list, go) => { if (list.length === 1) { c.set(list[0].n); go(list[0]) } }
  const none = () => { village = survey = part = null; surveys = []; cV.fill([]); cS.fill([]); cQ.fill([]); map.parcels(null); map.setField(null); tell() }
  const pickBlock = (x) => { none(); cV.fill(opt(x.villages), 'Choose'); one(cV, x.villages, openVillage) }

  async function openVillage(x) {
    village = x; survey = part = null; map.setField(null); map.look(x.box, pad())
    try {
      if (!files.has(x.f)) files.set(x.f, fetch('./places/' + x.f).then((r) => { if (!r.ok) throw new Error('places'); return r.json() }).then(readVillage))
      const got = await files.get(x.f)
      if (village !== x) return
      surveys = got
    } catch { files.delete(x.f); village = null; onError('The survey map did not load. Check your connection and choose the village again.'); return }
    cS.fill(surveys.map((y) => ({ text: y.n, value: y.n, note: y.parts.length > 1 ? y.parts.length + ' sub-divisions' : '', ref: y })), 'Type or choose'); cQ.fill([])
    allParcels(); tell()
  }
  const allParcels = () => map.parcels(surveys.flatMap((y) => y.parts.map((z) => z.ring)), surveys.map((y) => [y.n, centroid(y.ring)]))

  function pickSurvey(x, sub) {
    survey = x; cS.set(x.n)
    const whole = { d: null, ring: x.ring }, lone = x.parts.length === 1
    const names = x.parts.map((y) => ({ text: y.d === 'Nill' ? (lone ? 'No sub-division' : 'Nill') : y.d, value: y.d, note: areaText(areaM2(y.ring)), ref: y }))
    cQ.fill(lone || x.pieces ? names : [{ text: 'Whole', value: null, note: areaText(areaM2(x.ring)), ref: whole }, ...names], 'Choose')
    const first = sub || (lone ? x.parts[0] : x.pieces ? null : whole)
    if (first) pickPart(first, true); else { part = null; map.setField(null); tell() }
    if (!sub) map.look(ringBox(x.pieces ? x.parts.flatMap((y) => y.ring) : x.ring), pad(), 18)
  }
  function pickPart(y, quiet) {
    part = y; cQ.set(y.d); map.setField(y.ring)
    // only the chosen survey number stays on the map
    if (y.d === null || survey.parts.length > 1) map.parcels(survey.parts.map((z) => z.ring), survey.parts.length > 1 ? survey.parts.map((z) => [z.d, centroid(z.ring)]) : [])
    else map.parcels([])
    if (!quiet) map.look(ringBox(y.ring), pad(), 18.4)
    tell()
  }
  function tell() {
    const a = part ? areaM2(part.ring) : 0, whole = part ? fieldGrid(part.ring).use.length : 0
    use.disabled = !whole
    text.textContent = !village ? 'Survey maps are loaded for the villages in this list. For any other place, outline the field.'
      : !survey ? 'Type the survey number, or tap a field on the map.'
        : !part ? `Survey ${survey.n} lies in separate pieces. Choose a sub-division.`
          : !whole ? `No whole 10 m satellite pixel fits inside this one (${Math.round(a)} m²). Choose the whole survey number.`
            : `${title()}: ${areaText(a)}, ${whole} whole ${whole === 1 ? 'pixel' : 'pixels'}.`
  }
  const title = () => `Survey ${survey.n}${part?.d && !(part.d === 'Nill') ? '/' + part.d : ''}`

  use.onclick = () => { const ring = part.ring, name = `${village.n} ${title().toLowerCase()}`; hide(); onUse(ring, name) }
  el.querySelector('#closeSurvey').onclick = () => { hide(); onClose() }
  const hide = () => { map.parcels(null); map.setField(null) }

  return {
    async open() {
      try { index ||= await fetch('./places/index.json').then((r) => { if (!r.ok) throw new Error('places'); return r.json() }) } catch { onError('The list of villages did not load. Check your connection and try again.'); return }
      cD.fill(opt(index.districts), 'Choose'); cB.fill([]); none()
      one(cD, index.districts, (x) => { cB.fill(opt(x.blocks), 'Choose'); one(cB, x.blocks, pickBlock) })
    },
    // a tap on the map
    tap(p) { const hit = parcelAt(surveys, p); if (hit) { pickSurvey(hit.survey, hit.part); map.look(ringBox(hit.part.ring), pad(), 17.8) } },
    hide
  }
}
