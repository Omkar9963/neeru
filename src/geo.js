// Field outlines. A ring is an array of [lon, lat] without the closing point.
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
// Metres east and north of an origin
export function toLocal(ring, origin) {
  const kx = R * RAD * Math.cos(origin[1] * RAD), ky = R * RAD
  return ring.map(([lon, lat]) => [(lon - origin[0]) * kx, (lat - origin[1]) * ky])
}
export function inside(p, poly) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}
export function edgeDistance(p, poly) {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)))
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy))
  }
  return best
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

// 10 m pixel grid over the field: size, box, which pixels lie in the field and which are clear of its edge
export function fieldGrid(ring, maxSide = 96) {
  const origin = centroid(ring), local = toLocal(ring, origin)
  const xs = local.map((p) => p[0]), ys = local.map((p) => p[1])
  const pad = 8
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad
  const cell = Math.max(10, (x1 - x0) / maxSide, (y1 - y0) / maxSide)
  const w = Math.max(3, Math.ceil((x1 - x0) / cell)), h = Math.max(3, Math.ceil((y1 - y0) / cell))
  const kx = R * RAD * Math.cos(origin[1] * RAD), ky = R * RAD
  const box = [origin[0] + x0 / kx, origin[1] + y1 / ky - (h * cell) / ky, origin[0] + (x0 + w * cell) / kx, origin[1] + y1 / ky]
  const field = new Uint8Array(w * h), core = []
  const all = []
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const p = [x0 + (c + 0.5) * cell, y1 - (r + 0.5) * cell]
    if (!inside(p, local)) continue
    field[r * w + c] = 1; all.push(r * w + c)
    if (edgeDistance(p, local) >= Math.min(9, cell * 0.9)) core.push(r * w + c)
  }
  const use = core.length >= 6 ? core : all.length ? all : [Math.floor(h / 2) * w + Math.floor(w / 2)]
  return { origin, local, x0, y1, cell, w, h, box, field, use, clean: core.length }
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
