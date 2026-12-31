// Colour ramps, one hue each, light = low, dark = high. Pictures of the pixel values.
export const LAYERS = {
  etc: { name: 'ETc', unit: 'mm', ramp: ['#e2eef8', '#a5cbe9', '#5d9ed3', '#1f6fb2', '#0b3b69'] },
  eto: { name: 'ET₀', unit: 'mm', ramp: ['#fbe9d5', '#f2be8b', '#e19550', '#c9731a', '#77400b'] },
  kc: { name: 'Kc', unit: '', ramp: ['#dcf0ec', '#98d0c6', '#4aa396', '#1c786b', '#0a463f'] },
  ndvi: { name: 'NDVI', unit: '', ramp: ['#eef4dc', '#bdd88f', '#7ab155', '#398344', '#134a2b'] }
}
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
export function rampColour(ramp, t) {
  t = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0)) * (ramp.length - 1)
  const i = Math.min(ramp.length - 2, Math.floor(t)), a = rgb(ramp[i]), b = rgb(ramp[i + 1])
  return a.map((c, k) => Math.round(c + (b[k] - c) * (t - i)))
}
// Small picture of one satellite pass, whole field, for the loading screen
export function passPicture(grid, values) {
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = grid.w; c.height = grid.h
  for (const i of grid.use) { g.fillStyle = Number.isFinite(values[i]) ? `rgb(${rampColour(LAYERS.ndvi.ramp, values[i] / 0.9)})` : '#c3ced2'; g.fillRect(i % grid.w, Math.floor(i / grid.w), 1, 1) }
  return c
}
// One square for every whole pixel, with its value written in it when there is room
export function pixelPicture(grid, values, [lo, hi], ramp, digits, side = 1280) {
  const k = Math.max(5, Math.min(120, Math.floor(side / Math.max(grid.w, grid.h)))), c = document.createElement('canvas'), g = c.getContext('2d')
  c.width = grid.w * k; c.height = grid.h * k
  const gap = k >= 16 ? Math.max(1, k * 0.02) : 0, write = grid.use.length <= 150 && k >= 40
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${Math.round(k * 0.3)}px "Anek Telugu Variable", sans-serif`
  grid.use.forEach((i, n) => {
    const x = (i % grid.w) * k, y = Math.floor(i / grid.w) * k, q = rampColour(ramp, hi > lo ? (values[n] - lo) / (hi - lo) : 0.6)
    g.fillStyle = `rgb(${q})`; g.fillRect(x + gap / 2, y + gap / 2, k - gap, k - gap)
    if (write) { g.fillStyle = 0.3 * q[0] + 0.59 * q[1] + 0.11 * q[2] > 140 ? '#20303a' : '#ffffff'; g.fillText(values[n].toFixed(digits), x + k / 2, y + k * 0.54) }
  })
  return c
}
