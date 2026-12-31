// Greenness scale shared by the map, the 3D field and the timeline
const STOPS = [[0, [150, 112, 74]], [0.18, [190, 156, 96]], [0.35, [196, 186, 98]], [0.5, [122, 164, 78]], [0.7, [52, 128, 66]], [0.9, [20, 84, 48]]]
export function greenRgb(n) {
  n = Number.isFinite(n) ? Math.max(0, Math.min(0.9, n)) : 0
  let i = 0; while (i < STOPS.length - 2 && n > STOPS[i + 1][0]) i++
  const [a, ca] = STOPS[i], [b, cb] = STOPS[i + 1], t = (n - a) / (b - a)
  return ca.map((c, k) => Math.round(c + (cb[k] - c) * t))
}
export const greenness = (n) => `rgb(${greenRgb(n).join(',')})`
export function gridPicture(grid, values, canvas = document.createElement('canvas')) {
  canvas.width = grid.w; canvas.height = grid.h
  const g = canvas.getContext('2d'), im = g.createImageData(grid.w, grid.h)
  for (let i = 0; i < values.length; i++) { const c = greenRgb(values[i]); im.data.set([c[0], c[1], c[2], grid.field[i] ? 255 : 0], i * 4) }
  g.putImageData(im, 0, 0); return canvas
}
// The same picture cut to the outline of the field, for the map
export function fieldPicture(grid, values) {
  const k = Math.max(4, Math.round(480 / Math.max(grid.w, grid.h))), c = document.createElement('canvas'), g = c.getContext('2d')
  c.width = grid.w * k; c.height = grid.h * k
  g.beginPath(); grid.local.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](((x - grid.x0) / grid.cell) * k, ((grid.y1 - y) / grid.cell) * k)); g.closePath(); g.clip()
  for (let i = 0; i < values.length; i++) { g.fillStyle = greenness(values[i]); g.fillRect((i % grid.w) * k, Math.floor(i / grid.w) * k, k, k) }
  return c
}
