// Field outlines. A ring is an array of [lon, lat] without the closing point.
import { toUtm, fromUtm, zoneOf, epsgOf } from './utm.js'

const R = 6371008.8, RAD = Math.PI / 180

export function ringBox(ring) {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
export function areaM2(ring) {
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length]
    s += (x2 - x1) * RAD * (2 + Math.sin(y1 * RAD) + Math.sin(y2 * RAD))
  }
  return Math.abs((s * R * R) / 2)
}
export function centroid(ring) {
  const [x0, y0] = ring[0]
  let a = 0, x = 0, y = 0
  for (let i = 0; i < ring.length; i++) {
    const p = [ring[i][0] - x0, ring[i][1] - y0], n = ring[(i + 1) % ring.length], q = [n[0] - x0, n[1] - y0]
    const c = p[0] * q[1] - q[0] * p[1]
    a += c; x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c
  }
  if (Math.abs(a) < 1e-16) { const b = ringBox(ring); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] }
  return [x0 + x / (3 * a), y0 + y / (3 * a)]
}
export function inside(p, poly) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}
export function crosses(ring) {
  const o = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
  const n = ring.length
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue
    const a = ring[i], b = ring[(i + 1) % n], c = ring[j], d = ring[(j + 1) % n]
    if (o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)) return true
  }
  return false
}

// The satellite's own 10 m pixels over the field (larger squares above 950 m). Every pixel that touches the field is used.
// Pixels on the boundary are cut to it: share is the part of the pixel inside the field, piece its outline.
export function fieldGrid(ring, maxSide = 96) {
  const [lon, lat] = centroid(ring), zone = zoneOf(lon), south = lat < 0, u = ring.map((p) => toUtm(p, zone, south))
  const xs = u.map((p) => p[0]), ys = u.map((p) => p[1]), X0 = Math.min(...xs), X1 = Math.max(...xs), Y0 = Math.min(...ys), Y1 = Math.max(...ys)
  const cell = 10 * Math.max(1, Math.ceil((Math.max(X1 - X0, Y1 - Y0) + 20) / 10 / maxSide))
  const left = Math.floor(X0 / cell) * cell, top = Math.ceil(Y1 / cell) * cell
  const w = Math.max(1, Math.ceil((X1 - left) / cell)), h = Math.max(1, Math.ceil((top - Y0) / cell))
  const o = [left + (w * cell) / 2, top - (h * cell) / 2], local = u.map((p) => [p[0] - o[0], p[1] - o[1]])
  const x0 = left - o[0], y1 = top - o[1], field = new Uint8Array(w * h), use = [], share = [], pieces = []
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const piece = cutToSquare(local, x0 + c * cell, y1 - (r + 1) * cell, cell), part = piece.length > 2 ? planeArea(piece) / (cell * cell) : 0
    if (part < 1e-4) continue
    field[r * w + c] = 1; use.push(r * w + c); share.push(Math.min(1, part)); pieces.push(piece)
  }
  const corner = (c, r) => fromUtm([left + c * cell, top - r * cell], zone, south), toLonLat = (p) => fromUtm([p[0] + o[0], p[1] + o[1]], zone, south)
  // pixels that are at least half inside set the colour range and the lowest and highest value
  let main = share.map((v, i) => (v >= 0.5 ? i : -1)).filter((i) => i >= 0); if (!main.length) main = share.map((_, i) => i)
  return { zone, south, epsg: epsgOf(zone, south), origin: o, local, x0, y1, cell, w, h, field, use, share, pieces, main,
    utm: [left, top - h * cell, left + w * cell, top], corners: [corner(0, 0), corner(w, 0), corner(w, h), corner(0, h)], corner, toLonLat }
}
const planeArea = (p) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1] }, 0)) / 2
function cutToSquare(poly, x, y, a) { // Sutherland-Hodgman
  const sides = [[0, x, 1], [0, x + a, -1], [1, y, 1], [1, y + a, -1]]
  let out = poly
  for (const [k, v, s] of sides) {
    const input = out; out = []
    for (let i = 0; i < input.length; i++) {
      const p = input[i], q = input[(i + 1) % input.length], a1 = (p[k] - v) * s, b1 = (q[k] - v) * s
      if (a1 >= 0) out.push(p)
      if (a1 >= 0 !== b1 >= 0) { const t = a1 / (a1 - b1), c = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; c[k] = v; out.push(c) }
    }
    if (!out.length) return out
  }
  return out
}
// Position in grid.use of the pixel under a point, or -1
export function pixelAt(grid, lonlat) {
  const [x, y] = toUtm(lonlat, grid.zone, grid.south), c = Math.floor((x - grid.utm[0]) / grid.cell), r = Math.floor((grid.utm[3] - y) / grid.cell)
  return c < 0 || r < 0 || c >= grid.w || r >= grid.h ? -1 : grid.use.indexOf(r * grid.w + c)
}

// GeoJSON, KML text -> ring of the largest polygon
export function readOutline(text) {
  let rings = []
  const t = text.trim()
  if (t.startsWith('<')) {
    const doc = new DOMParser().parseFromString(t, 'text/xml')
    rings = [...doc.getElementsByTagNameNS('*', 'Polygon')].map((p) => {
      const outer = p.getElementsByTagNameNS('*', 'outerBoundaryIs')[0] || p
      return (outer.getElementsByTagNameNS('*', 'coordinates')[0]?.textContent || '').trim().split(/\s+/).map((c) => c.split(',').slice(0, 2).map(Number))
    })
  } else {
    const walk = (g) => {
      if (!g) return
      if (g.type === 'FeatureCollection') g.features.forEach(walk)
      else if (g.type === 'Feature') walk(g.geometry)
      else if (g.type === 'GeometryCollection') g.geometries.forEach(walk)
      else if (g.type === 'Polygon') rings.push(g.coordinates[0])
      else if (g.type === 'MultiPolygon') g.coordinates.forEach((p) => rings.push(p[0]))
    }
    walk(JSON.parse(t))
  }
  rings = rings.map(openRing).filter((r) => r.length >= 3 && r.every((p) => Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90))
  if (!rings.length) return null
  return rings.sort((a, b) => areaM2(b) - areaM2(a))[0]
}
export function openRing(r) {
  const a = r.map((p) => [Number(p[0]), Number(p[1])])
  const f = a[0], l = a[a.length - 1]
  return a.length > 1 && f[0] === l[0] && f[1] === l[1] ? a.slice(0, -1) : a
}
