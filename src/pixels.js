// The pixel layer: one canvas on the map, cut to the field. Colours glide from one state to the next.
import { rampColour } from './colour.js'

const ease = (x) => 1 - (1 - x) ** 3
export function createPixels({ still, onFrame, onRest }) {
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d')
  canvas.width = canvas.height = 2
  let grid = null, n = 0, k = 1, path = null, cur = null, from = null, to = null, text = [], t0 = 0, ms = 0, raf = 0, reveal = 1, revealing = false, lit = null, hover = -1, picked = -1, order = null, mid = null, last = 0, asleep = false

  function setGrid(next) {
    grid = next; n = grid.use.length; k = Math.max(8, Math.min(96, Math.floor((n <= 260 ? 1150 : 860) / Math.max(grid.w, grid.h))))
    canvas.width = grid.w * k; canvas.height = grid.h * k
    path = new Path2D(); grid.local.forEach((p, i) => path[i ? 'lineTo' : 'moveTo'](...at(p))); path.closePath()
    cur = new Float32Array(n * 3).fill(235); from = cur.slice(); to = cur.slice(); text = []; lit = null; hover = picked = -1
    order = Float32Array.from(grid.use, (i) => ((i % grid.w) / grid.w + Math.floor(i / grid.w) / grid.h) / 2) // sweep from the top left corner
    mid = grid.pieces.map((q) => { const b = at([(Math.min(...q.map((p) => p[0])) + Math.max(...q.map((p) => p[0]))) / 2, (Math.min(...q.map((p) => p[1])) + Math.max(...q.map((p) => p[1]))) / 2]); return b })
    reveal = still ? 1 : 0; revealing = !still; last = 0
  }
  const at = ([x, y]) => [((x - grid.x0) / grid.cell) * k, ((grid.y1 - y) / grid.cell) * k]

  function draw() {
    g.clearRect(0, 0, canvas.width, canvas.height); g.save(); g.clip(path)
    for (let i = 0; i < n; i++) {
      const x = (grid.use[i] % grid.w) * k, y = Math.floor(grid.use[i] / grid.w) * k, a = revealing ? Math.max(0, Math.min(1, reveal * 1.9 - order[i] * 0.9)) : 1; if (!a) continue
      g.globalAlpha = a * (lit && !lit.has(i) ? 0.16 : 1); g.fillStyle = `rgb(${cur[i * 3] | 0},${cur[i * 3 + 1] | 0},${cur[i * 3 + 2] | 0})`
      const s = k * (0.55 + 0.45 * ease(a)), d = (k - s) / 2; g.fillRect(x + d, y + d, s + 0.6, s + 0.6)
    }
    g.globalAlpha = revealing ? Math.max(0, reveal * 2 - 1) : 1
    if (k >= 9) { // fine lines between pixels
      g.strokeStyle = 'rgba(255,255,255,.26)'; g.lineWidth = Math.max(1, k * 0.018); g.beginPath()
      for (let c = 1; c < grid.w; c++) { g.moveTo(c * k, 0); g.lineTo(c * k, canvas.height) } for (let r = 1; r < grid.h; r++) { g.moveTo(0, r * k); g.lineTo(canvas.width, r * k) } g.stroke()
    }
    if (text.length && k >= 40) {
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${Math.round(k * 0.29)}px "Anek Telugu Variable", sans-serif`
      for (let i = 0; i < n; i++) { if (grid.share[i] < 0.62 || (lit && !lit.has(i))) continue; g.fillStyle = 0.3 * cur[i * 3] + 0.59 * cur[i * 3 + 1] + 0.11 * cur[i * 3 + 2] > 140 ? '#17303f' : '#fff'; g.fillText(text[i], mid[i][0], mid[i][1] + k * 0.03) }
    }
    g.restore(); g.globalAlpha = 1
    for (const [i, w, c] of [[hover, 0.05, 'rgba(255,255,255,.95)'], [picked, 0.09, '#ffd166']]) if (i >= 0) { g.beginPath(); grid.pieces[i].forEach((p, j) => g[j ? 'lineTo' : 'moveTo'](...at(p))); g.closePath(); g.strokeStyle = c; g.lineWidth = Math.max(3, k * w); g.lineJoin = 'round'; g.stroke() }
  }
  function tick(t) {
    const q = ms ? Math.min(1, (t - t0) / ms) : 1, e = ease(Math.max(0, q))
    for (let i = 0; i < cur.length; i++) cur[i] = from[i] + (to[i] - from[i]) * e
    if (revealing) { reveal = Math.min(1, reveal + Math.min(40, last ? t - last : 16) / 900); last = t; if (reveal === 1) revealing = false }
    draw(); onFrame?.(cur)
    if (q < 1 || revealing) raf = requestAnimationFrame(tick); else { raf = 0; onRest?.() }
  }
  const kick = () => { if (!raf && !asleep) raf = requestAnimationFrame(tick) }
  return {
    canvas, setGrid,
    show(values, [lo, hi], ramp, digits, time = 420) {
      from = cur.slice(); for (let i = 0; i < n; i++) to.set(rampColour(ramp, hi > lo ? (values[i] - lo) / (hi - lo) : 0.6), i * 3)
      text = n <= 260 && k >= 40 ? Array.from(values, (v) => v.toFixed(digits)) : []
      ms = still ? 0 : time; t0 = performance.now(); if (raf) { cancelAnimationFrame(raf); raf = 0 } if (asleep) cur.set(to); kick()
    },
    light(set) { lit = set; ms = 0; kick() }, hover(i) { if (i === hover) return; hover = i; kick() }, pick(i) { picked = i; kick() },
    // behind the 3D view nothing is drawn; coming back draws the state of that moment once
    sleep(on) { if (on === asleep) return; asleep = on; if (on) { if (raf) { cancelAnimationFrame(raf); raf = 0; onRest?.() } reveal = 1; revealing = false; if (to) cur.set(to) } else { ms = 0; kick() } },
    get colours() { return to },
    // still picture for the report, with the outline
    picture() { const m = 16, c = document.createElement('canvas'), q = c.getContext('2d'); c.width = canvas.width + 2 * m; c.height = canvas.height + 2 * m; q.drawImage(canvas, m, m); q.translate(m, m); q.strokeStyle = '#17303f'; q.lineWidth = Math.max(4, c.width / 260); q.lineJoin = 'round'; q.stroke(path); return c.toDataURL('image/png') }
  }
}
