// Daily ET₀ and ETc. Point or drag to choose a day.
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const SERIES = { eto: { name: 'ET₀', colour: '#c9731a' }, etc: { name: 'ETc', colour: '#1f6fb2' } }
const C = { ink: '#2a2530', soft: '#5a666e', grid: '#e1e8ea', axis: '#a9b6bc', chalk: '#f8fafa', ahead: '#eef3f4' }
export const niceDate = (iso) => { const [y, m, d] = iso.split('-'); return `${Number(d)} ${MONTH[m - 1]} ${y}` }

function draw(g, W, H, { days, at, hover, reveal, size = 13 }) {
  g.clearRect(0, 0, W, H); if (!days.length || !W) return
  const n = days.length, top = Math.max(3, ...days.map((d) => Math.max(d.eto || 0, d.etc || 0, d.observed || 0))), step = top > 9 ? 3 : top > 4.5 ? 2 : 1, max = Math.ceil((top * 1.04) / step) * step
  const L = size * 2.6, R = W - 12, T = 8, B = H - size * 1.9, x = (i) => (n === 1 ? (L + R) / 2 : L + (i / (n - 1)) * (R - L)), y = (v) => B - (v / max) * (B - T)
  g.font = `480 ${size}px "Anek Telugu Variable", sans-serif`; g.textBaseline = 'middle'; g.lineJoin = 'round'
  const first = days.findIndex((d) => d.forecast)
  if (first > 0) { g.fillStyle = C.ahead; g.fillRect(x(first - 1), T, R - x(first - 1), B - T); g.fillStyle = C.soft; g.textAlign = 'right'; g.fillText('Forecast', R - 5, T + size * 0.8) }
  g.textAlign = 'right'; g.lineWidth = 1
  for (let v = 0; v <= max; v += step) { g.strokeStyle = v ? C.grid : C.axis; g.beginPath(); g.moveTo(L, Math.round(y(v)) + 0.5); g.lineTo(R, Math.round(y(v)) + 0.5); g.stroke(); g.fillStyle = C.soft; g.fillText(v, L - 8, y(v) + 1) }
  // dates: first day, then month starts (or every few days in a short period)
  g.textAlign = 'center'; let last = -1e3
  const every = n <= 45 ? Math.max(1, Math.ceil(n / Math.max(3, Math.floor((R - L) / (size * 5))))) : 0
  days.forEach((d, i) => {
    const [yy, m, dd] = d.iso.split('-'); if (every ? i % every : dd !== '01') return
    const px = x(i), text = every ? `${Number(dd)} ${MONTH[m - 1]}` : MONTH[m - 1] + (m === '01' || last < 0 ? ' ' + yy : ''), half = g.measureText(text).width / 2
    g.strokeStyle = C.axis; g.beginPath(); g.moveTo(Math.round(px) + 0.5, B); g.lineTo(Math.round(px) + 0.5, B + 4); g.stroke()
    if (px - half < last + 10 || px + half > W || px - half < 0) return
    g.fillStyle = C.soft; g.fillText(text, px, B + size * 1.15); last = px + half
  })
  const end = reveal * (n - 1)
  const line = (key, a, b, dash) => {
    g.strokeStyle = SERIES[key].colour; g.lineWidth = size / 6.2; g.setLineDash(dash ? [5, 4] : []); g.beginPath(); let pen = false
    for (let i = a; i <= Math.min(b, end); i++) { const v = days[i][key]; if (v === null) { pen = false; continue } g[pen ? 'lineTo' : 'moveTo'](x(i), y(v)); pen = true }
    g.stroke(); g.setLineDash([])
  }
  const now = first > 0 ? first - 1 : n - 1
  for (const k of ['eto', 'etc']) { line(k, 0, now, false); if (first > 0) line(k, now, n - 1, true) }
  days.forEach((d, i) => { if (d.observed === null || d.observed === undefined || i > end) return; g.beginPath(); g.arc(x(i), y(d.observed), 3.5, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = C.ink; g.lineWidth = 1.6; g.stroke() })
  const mark = (i, strong) => {
    g.strokeStyle = strong ? C.ink : 'rgba(42,37,48,.4)'; g.lineWidth = strong ? 1.5 : 1; g.beginPath(); g.moveTo(x(i), T); g.lineTo(x(i), B); g.stroke()
    for (const k of ['eto', 'etc']) if (days[i][k] !== null) { g.beginPath(); g.arc(x(i), y(days[i][k]), 4.5, 0, 7); g.fillStyle = SERIES[k].colour; g.fill(); g.strokeStyle = C.chalk; g.lineWidth = 2; g.stroke() }
  }
  if (hover !== null && hover !== undefined && hover !== at) mark(hover, false)
  if (at !== null) mark(at, true)
  return { L, R }
}

export function createChart(canvas, tip, { still, onPick }) {
  const g = canvas.getContext('2d')
  let days = [], at = 0, hover = null, W = 0, H = 0, reveal = 1, raf = 0, box = null
  const paint = () => { box = draw(g, W, H, { days, at, hover, reveal }) || box }
  function resize() { const r = canvas.getBoundingClientRect(), k = Math.min(2, window.devicePixelRatio || 1); W = canvas.clientWidth; H = canvas.clientHeight; if (!r.width) return; canvas.width = W * k; canvas.height = H * k; g.setTransform(k, 0, 0, k, 0, 0); paint() }
  const index = (e) => { const r = canvas.getBoundingClientRect(); return Math.max(0, Math.min(days.length - 1, Math.round(((e.clientX - r.left - box.L) / (box.R - box.L)) * (days.length - 1)))) }
  function pick(i) { i = Math.max(0, Math.min(days.length - 1, i)); if (i === at) return; at = i; paint(); onPick(i) }
  let down = false
  canvas.addEventListener('pointerdown', (e) => { if (!days.length) return; down = true; canvas.setPointerCapture(e.pointerId); hover = null; tip.hidden = true; pick(index(e)) })
  canvas.addEventListener('pointermove', (e) => {
    if (!days.length) return; const i = index(e); if (down) { pick(i); return }
    if (e.pointerType !== 'mouse') return
    if (i !== hover) { hover = i; paint() }
    const d = days[i], row = (k) => { const p = document.createElement('p'), s = document.createElement('i'), b = document.createElement('b'); s.style.background = SERIES[k].colour; b.textContent = d[k] === null ? 'no data' : d[k].toFixed(1) + ' mm'; p.append(s, b, ' ' + SERIES[k].name); return p }
    const head = document.createElement('p'); head.textContent = niceDate(d.iso) + (d.das === null ? '' : `, day ${d.das}`); tip.replaceChildren(head, row('eto'), row('etc')); tip.hidden = false
    const r = canvas.getBoundingClientRect(), host = tip.offsetParent.getBoundingClientRect(), left = e.clientX - host.left + 14; tip.style.transform = `translate(${left + tip.offsetWidth > host.width ? left - tip.offsetWidth - 28 : left}px,${r.top - host.top + 6}px)`
  })
  canvas.addEventListener('pointerup', () => { down = false })
  canvas.addEventListener('pointerleave', () => { hover = null; tip.hidden = true; paint() })
  canvas.addEventListener('keydown', (e) => {
    const s = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7 }[e.key]
    if (s) { e.preventDefault(); pick(at + s) } else if (e.key === 'Home') { e.preventDefault(); pick(0) } else if (e.key === 'End') { e.preventDefault(); pick(days.length - 1) }
  })
  return {
    resize, pick,
    set(next, i, animate) {
      days = next; at = i; hover = null; canvas.setAttribute('aria-valuemax', days.length - 1); cancelAnimationFrame(raf)
      if (!animate || still) { reveal = 1; paint(); return }
      const t0 = performance.now(), run = (t) => { const k = Math.min(1, Math.max(0, (t - t0) / 1000)); reveal = 1 - (1 - k) ** 3; paint(); if (k < 1) raf = requestAnimationFrame(run) }
      reveal = 0; raf = requestAnimationFrame(run)
    },
    image(w, h) { const c = document.createElement('canvas'); c.width = w * 2; c.height = h * 2; const q = c.getContext('2d'); q.scale(2, 2); draw(q, w, h, { days, at: null, hover: null, reveal: 1 }); return c.toDataURL('image/png') }
  }
}
