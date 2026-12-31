// The season on one strip: water use as an area, rain from above, satellite passes below. Drag to travel in time.
import { dayToIso } from './engine.js'
import { greenness } from './colour.js'

const C = { crop: '#2f7d4f', soil: '#e0a51b', ref: '#8a98a0', rain: '#1f6fb2', ink: '#2a2530', soft: '#66727a', line: '#d5dee1', chalk: '#f8fafa' }
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function createTimeline(canvas, { still, onPick, onIrrigate }) {
  const g = canvas.getContext('2d')
  let days = [], today = 0, at = 0, W = 0, H = 0, reveal = 1, raf = 0, hover = null, scenes = [], max = 8, rainMax = 20
  const pad = { l: 14, r: 14, t: 8, b: 40 }
  const x = (i) => pad.l + ((i + 0.5) / days.length) * (W - pad.l - pad.r)
  const base = () => H - pad.b
  const y = (v) => base() - (v / max) * (base() - pad.t - 4)

  function resize() {
    const r = canvas.getBoundingClientRect(), k = Math.min(2, window.devicePixelRatio || 1)
    W = r.width; H = r.height
    if (!W) return
    canvas.width = W * k; canvas.height = H * k; g.setTransform(k, 0, 0, k, 0, 0); draw()
  }

  function area(lower, upper, from, to) {
    g.beginPath()
    for (let i = from; i <= to; i++) g[i === from ? 'moveTo' : 'lineTo'](x(i), y(upper(days[i])))
    for (let i = to; i >= from; i--) g.lineTo(x(i), y(lower(days[i])))
    g.closePath()
  }

  function draw() {
    g.clearRect(0, 0, W, H)
    if (!days.length || !W) return
    const n = days.length, end = Math.max(1, Math.floor(reveal * (n - 1))), bw = Math.max(1, ((W - pad.l - pad.r) / n) * 0.62)
    g.font = '500 12px "Anek Telugu Variable", sans-serif'; g.textBaseline = 'alphabetic'
    // months
    g.strokeStyle = C.line; g.lineWidth = 1; let lastLabel = -100
    days.forEach((d, i) => {
      const [yy, m, dd] = d.iso.split('-')
      if (dd !== '01' && i !== 0) return
      const px = x(i); if (dd === '01') { g.beginPath(); g.moveTo(px, pad.t); g.lineTo(px, base()); g.stroke() }
      if (px - lastLabel > 58 && px < W - 40) { g.fillStyle = C.soft; g.textAlign = 'left'; g.fillText(`${dd === '01' ? '' : Number(dd) + ' '}${MONTH[m - 1]}${m === '01' || i === 0 ? ' ' + yy : ''}`, px, H - 5); lastLabel = px }
    })
    // rain hangs from the top
    g.fillStyle = C.rain
    for (let i = 0; i <= end; i++) if (days[i].rain >= 0.5) { g.globalAlpha = days[i].forecast ? 0.45 : 0.8; const hh = Math.min(1, days[i].rain / rainMax) * (base() - pad.t) * 0.5; g.fillRect(x(i) - bw / 2, pad.t, bw, hh) }
    g.globalAlpha = 1
    // water use
    const t = days.findIndex((d) => d.day === today), split = t < 0 ? end : Math.min(end, t)
    const part = (a, b, alpha) => {
      if (b <= a) return
      g.globalAlpha = alpha
      g.fillStyle = C.crop; area(() => 0, (d) => d.crop || 0, a, b); g.fill()
      g.fillStyle = C.soil; area((d) => d.crop || 0, (d) => d.etc || 0, a, b); g.fill()
      g.globalAlpha = 1
    }
    part(0, split, 1); part(split, end, 0.45)
    g.strokeStyle = C.ref; g.lineWidth = 1.25; g.beginPath()
    let pen = false; for (let i = 0; i <= end; i++) { const v = days[i].eto; if (v === null) { pen = false; continue } g[pen ? 'lineTo' : 'moveTo'](x(i), y(v)); pen = true } g.stroke()
    // measured values
    for (let i = 0; i <= end; i++) if (days[i].observed !== null) { g.beginPath(); g.arc(x(i), y(days[i].observed), 3, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = C.ink; g.lineWidth = 1.6; g.stroke() }
    // satellite passes
    const row = base() + 13
    scenes.forEach((s) => { const i = s.day - days[0].day; if (i < 0 || i > end) return; g.beginPath(); g.arc(x(i), row, s.kept ? 4.6 : 2.2, 0, 7); g.fillStyle = s.kept ? greenness(s.ndvi) : '#c3ced2'; g.fill(); if (s.kept) { g.strokeStyle = 'rgba(42,37,48,.55)'; g.lineWidth = 1; g.stroke() } })
    // irrigation
    for (let i = 0; i <= end; i++) if (days[i].irrigated) drop(x(i), base() - 5, days[i].known)
    if (t >= 0 && t < n - 1) { g.strokeStyle = C.ink; g.setLineDash([2, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(x(t) + bw * 0.8, pad.t); g.lineTo(x(t) + bw * 0.8, base()); g.stroke(); g.setLineDash([]); g.fillStyle = C.soft; g.textAlign = 'left'; if (W - x(t) > 56) g.fillText('forecast', x(t) + bw * 0.8 + 5, pad.t + 10) }
    if (hover !== null && hover !== at) { g.strokeStyle = 'rgba(42,37,48,.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x(hover), pad.t); g.lineTo(x(hover), base()); g.stroke() }
    // the chosen day
    const px = x(at); g.strokeStyle = C.ink; g.lineWidth = 2; g.beginPath(); g.moveTo(px, pad.t - 4); g.lineTo(px, base() + 6); g.stroke()
    g.fillStyle = C.ink; g.beginPath(); g.moveTo(px - 7, 0); g.lineTo(px + 7, 0); g.lineTo(px + 7, 6); g.lineTo(px, 14); g.lineTo(px - 7, 6); g.closePath(); g.fill()
    const v = days[at].etc; if (v !== null) { g.beginPath(); g.arc(px, y(v), 4.5, 0, 7); g.fillStyle = '#fff'; g.fill(); g.stroke() }
  }
  function drop(cx, cy, solid) {
    g.beginPath(); g.moveTo(cx, cy - 11); g.bezierCurveTo(cx + 6, cy - 4, cx + 5, cy + 2, cx, cy + 2); g.bezierCurveTo(cx - 5, cy + 2, cx - 6, cy - 4, cx, cy - 11); g.closePath()
    g.fillStyle = solid ? '#fff' : 'rgba(255,255,255,.75)'; g.fill(); g.strokeStyle = C.rain; g.lineWidth = solid ? 2.4 : 1.2; g.stroke(); if (solid) { g.fillStyle = C.rain; g.fill() }
  }

  /* pointer and keys */
  const index = (e) => { const r = canvas.getBoundingClientRect(); return Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - r.left - pad.l) / (r.width - pad.l - pad.r)) * days.length))) }
  let down = false
  canvas.addEventListener('pointerdown', (e) => { if (!days.length) return; down = true; canvas.setPointerCapture(e.pointerId); pick(index(e)) })
  canvas.addEventListener('pointermove', (e) => { if (!days.length) return; const i = index(e); if (down) pick(i); else if (i !== hover) { hover = i; draw() } })
  canvas.addEventListener('pointerup', () => { down = false })
  canvas.addEventListener('pointerleave', () => { hover = null; draw() })
  canvas.addEventListener('dblclick', (e) => { const i = index(e); if (days[i] && !days[i].forecast) onIrrigate?.(days[i].day) })
  canvas.addEventListener('keydown', (e) => {
    const s = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7 }[e.key]
    if (s) { e.preventDefault(); pick(at + s) } else if (e.key === 'Home') { e.preventDefault(); pick(0) } else if (e.key === 'End') { e.preventDefault(); pick(days.length - 1) }
  })
  function pick(i) { i = Math.max(0, Math.min(days.length - 1, i)); if (i !== at) { at = i; draw(); onPick(days[i], i) } }

  return {
    resize, draw, pick,
    get at() { return at },
    set(result, passes, now, index, animate) {
      days = result.days; scenes = passes; today = now; at = index
      max = Math.max(6, ...days.map((d) => Math.max(d.eto || 0, d.etc || 0, d.observed || 0))) * 1.12; rainMax = Math.max(20, ...days.map((d) => d.rain))
      canvas.setAttribute('aria-valuemax', days.length - 1)
      cancelAnimationFrame(raf)
      if (!animate || still) { reveal = 1; draw(); return }
      const t0 = performance.now(); reveal = 0
      const step = (t) => { const k = Math.min(1, (t - t0) / 1100); reveal = 1 - (1 - k) ** 3; draw(); if (k < 1) raf = requestAnimationFrame(step) }
      raf = requestAnimationFrame(step)
    },
    label: (d) => { const [yy, m, dd] = (d.iso || dayToIso(d)).split('-'); return `${Number(dd)} ${MONTH[m - 1]} ${yy}` }
  }
}
export { MONTH }
