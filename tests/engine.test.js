import test from 'node:test'
import assert from 'node:assert/strict'
import * as E from '../src/engine.js'
import * as G from '../src/geo.js'
import { readNpy, readScene } from '../src/sources.js'
import { toUtm, fromUtm } from '../src/utm.js'

const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m}: ${a} vs ${b}`)
const opt = { eq: E.EQUATION, soil: E.SOILS.loam, soilEvap: true }

test('reference ET matches FAO-56 worked examples', () => {
  near(E.extraRad(50.8, 187), 41.09, 0.1, 'Ra')
  near(E.referenceET({ tmax: 21.5, tmin: 12.3, ea: 1.409, u2: 2.078, rs: 22.07 }, { lat: 50.8, elev: 100 }, 187), 3.88, 0.05, 'Example 18')
  near(E.referenceET({ tmax: 34.8, tmin: 25.6, ea: 2.85, u2: 2, rs: 22.65 }, { lat: 13.73, elev: 2 }, 105), 5.72, 0.08, 'Example 17')
})
test('dates', () => {
  assert.equal(E.isoToDay('2026-02-31'), null); assert.equal(E.isoToDay('x'), null)
  assert.equal(E.dayToIso(E.isoToDay('2026-12-31')), '2026-12-31')
  assert.equal(E.dayToIso(E.msToDay(Date.UTC(2026, 11, 30, 19), 19800)), '2026-12-31')
})
test('soil evaporation is limited by the water in the top soil', () => {
  const k = E.kcDaily(Array.from({ length: 40 }, (_, i) => ({ ndvi: 0.15, eto: 5, rain: i ? 0 : 50 })), opt)
  near(k[0].kc, 1.2, 1e-9, 'wet bare soil'); const e = k.reduce((s, x) => s + x.ke * 5, 0)
  assert.ok(e > 18 && e <= 19); assert.ok(k[39].ke < 0.02)
  assert.ok(E.kcDaily(Array.from({ length: 20 }, () => ({ ndvi: 0.85, eto: 5, rain: 10 })), opt).every((x) => x.kc <= 1.2 + 1e-9))
})
test('automatic irrigation follows the root zone; bare fields get none', () => {
  const run = (n) => E.kcDaily(Array.from({ length: 100 }, () => ({ ndvi: n, eto: 5, rain: 0, auto: true })), opt)
  const ir = run(0.7).map((x, i) => (x.irrigated ? i : -1)).filter((i) => i >= 0)
  assert.ok(ir.length > 5); ir.slice(1).forEach((d, i) => assert.ok(d - ir[i] >= 9 && d - ir[i] <= 12))
  assert.ok(!run(0.2).some((x) => x.irrigated))
})
test('images: the live value never uses a later image', () => {
  const a = E.dailyNdvi({ 10: 0.2, 20: 0.6 }, 5, 30), b = E.dailyNdvi({ 10: 0.2 }, 5, 30)
  for (let d = 5; d < 20; d++) assert.equal(a[d].seen, b[d].seen)
  near(a[15].final, 0.4, 1e-9, 'between'); assert.equal(a[30].final, 0.6); assert.equal(a[7].seen, null)
})
test('haze is removed, clear images stay', () => {
  const s = [0.05, 0.055, 0.06, 0.11, 0.052, 0.13].map((blue, i) => ({ day: i * 5, clear: 1, blue, ndvi: 0.5 }))
  assert.deepEqual(E.pickClear(s).map((x) => x.day), [0, 5, 10, 20])
  assert.equal(E.pickClear([{ day: 1, clear: 0.4, blue: 0.05, ndvi: 0.5 }]).length, 0)
})
const weather = {}; for (let d = 900; d <= 1110; d++) weather[d] = { tmax: 32, tmin: 21, ea: 2.1, u2: 1.8, rs: 20, rain: d % 40 === 0 ? 15 : 0 }
const base = { start: 1000, end: 1107, today: 1100, weather, site: { lat: 11, elev: 420 } }
const every = (v, from = 965) => { const o = {}; for (let d = from; d <= 1100; d += 5) o[d] = Float32Array.from(v); return o }
test('whole calculation adds up and decides irrigation from crop health', () => {
  const r = E.compute({ ...base, pixels: every([0.65]) })
  assert.equal(r.days.length, 108); assert.ok(r.irrigation.auto && r.irrigation.days.length > 3)
  const p = r.days.filter((x) => !x.forecast); near(p.reduce((s, x) => s + x.etc, 0), r.total.etc, 1e-9, 'total'); near(r.total.kc, r.total.etc / r.total.eto, 1e-12, 'kc'); assert.equal(r.total.days, 101)
  r.days.forEach((x) => { assert.ok(x.kc <= 1.2 + 1e-6 && x.rootZone >= 0 && x.rootZone <= 1 && x.topSoil >= 0 && x.topSoil <= 1) })
  const bare = every([0.17]); assert.equal(E.compute({ ...base, pixels: bare }).irrigation.auto, false)
  const known = E.compute({ ...base, pixels: bare, irrigations: [1098] })
  assert.deepEqual(known.irrigation.days, [1098]); assert.ok(known.days.find((x) => x.day === 1099).kc > 1)
  assert.throws(() => E.compute({ ...base, pixels: {} }), /no-images/)
})
test('pixels: the field is the mean of its pixels, and one pixel gives the same as the field method', () => {
  const v = [0.2, 0.45, 0.7, 0.8], r = E.compute({ ...base, pixels: every(v) }), n = 4
  near(Array.from(r.pixels.total).reduce((a, b) => a + b) / n, r.total.etc, 1e-3, 'mean of pixel totals')
  r.days.forEach((d, i) => near(Array.from(r.pixels.kc.subarray(i * n, i * n + n)).reduce((a, b) => a + b) / n, d.kc, 1e-6, 'kc of ' + d.iso))
  assert.ok(r.pixels.total[3] > r.pixels.total[1] && r.pixels.total[1] > r.pixels.total[0])
  const one = E.compute({ ...base, pixels: every([0.6]) }), alone = E.kcDaily(one.days.map((d) => ({ ndvi: 0.6, eto: d.eto, rain: d.rain, irrigated: d.irrigated })), opt)
  one.days.slice(60).forEach((d, i) => near(d.kc, alone[i + 60].kc, 0.02, 'one pixel ' + d.iso))
})
test('a cut pixel counts by its part inside the field', () => {
  const r = E.compute({ ...base, pixels: every([0.2, 0.8]), weights: [1, 0.25] }), i = 60, k = r.pixels.kc
  near(r.days[i].kc, (k[i * 2] + 0.25 * k[i * 2 + 1]) / 1.25, 1e-6, 'weighted'); near(r.days[i].ndvi, 0.32, 1e-6, 'ndvi')
})
test('a sowing date drops the last crop and starts from bare soil', () => {
  const px = { ...every([0.8, 0.75]) }; Object.keys(px).forEach((d) => { if (d > 1000) px[d] = Float32Array.from([0.15 + (d - 1000) * 0.006, 0.12 + (d - 1000) * 0.006]) })
  const a = E.compute({ ...base, pixels: px }), b = E.compute({ ...base, sown: 1002, start: 1002, pixels: px })
  near(b.days[0].ndvi, 0.15, 0.02, 'bare at sowing'); assert.equal(b.days[0].das, 0); assert.equal(b.greenAtSowing, null); assert.ok(a.days[0].ndvi > 0.7)
  const wrong = E.compute({ ...base, sown: 1002, start: 1002, pixels: every([0.6]) }); near(wrong.greenAtSowing, 0.6, 1e-6, 'warning')
  const none = E.compute({ ...base, sown: 1099, start: 1099, pixels: {}, count: 3 }); assert.equal(none.pixels.n, 3); assert.equal(none.lastImage, null); assert.equal(none.imageCount, 0)
})
test('a small cloud in a clear image is filled from the same pixel on other days', () => {
  const s = [{ day: 0, ndvi: 0.3, grid: [0.2, 0.4, 9] }, { day: 10, ndvi: 0.5, grid: [NaN, 0.5, 9] }, { day: 20, ndvi: 0.7, grid: [0.6, 0.8, 9] }], f = E.fillPixels(s, [0, 1])
  near(f[10][0], 0.4, 1e-6, 'between'); near(f[10][1], 0.5, 1e-6, 'kept'); assert.equal(f[0].length, 2)
})
test('measurements', () => {
  const s = E.skill([4, 5, 6, 5, 4], [4.5, 5.5, 6.5, 5.5, 4.5]); near(s.rmse, 0.5, 1e-9, 'rmse'); near(s.bias, 0.5, 1e-9, 'bias'); near(s.r2, 1, 1e-9, 'r2')
  assert.equal(Object.keys(E.parseObserved('date,etc\n2026-07-01,4.2\n2026-07-02,4.6').values).length, 2); assert.ok(E.parseObserved('2026-07-01,4.22026-07-02').bad)
})
test('field geometry: pixels fill the field exactly and are cut at its boundary', () => {
  const ring = [[76.93807552687423, 11.007849809987379], [76.93859855763213, 11.007849809987379], [76.93859855763213, 11.008476429795728], [76.93807552687423, 11.008476429795728]]
  near(G.areaM2(ring), 3977.7, 25, 'area'); const g = G.fieldGrid(ring), sum = (a) => a.reduce((x, y) => x + y, 0)
  assert.equal(g.epsg, 32643); assert.equal(g.cell, 10); assert.ok(g.utm.every((v) => v % 10 === 0)); assert.equal(g.share.length, g.use.length); assert.ok(g.share.some((v) => v < 0.9) && g.share.filter((v) => v > 0.9999).length === 30)
  near(sum(g.share) * 100 / G.areaM2(ring), 1, 0.004, 'pieces add up to the field')
  const c = g.corner(g.use[9] % g.w + 0.5, Math.floor(g.use[9] / g.w) + 0.5); assert.equal(G.pixelAt(g, c), 9); assert.equal(G.pixelAt(g, [76.94, 11.02]), -1)
  // a bent field with an inner corner
  const bent = [ring[0], ring[1], ring[2], [76.93835, 11.00848], [76.93834, 11.0081], [76.93808, 11.0081]], b = G.fieldGrid(bent); near(sum(b.share) * 100 / G.areaM2(bent), 1, 0.004, 'bent field'); assert.ok(b.share.every((v) => v > 0 && v <= 1))
  const back = g.toLonLat(g.local[0]); near(back[0], ring[0][0], 1e-9, 'lon'); near(back[1], ring[0][1], 1e-9, 'lat')
  assert.ok(!G.crosses(ring)); assert.ok(G.crosses([ring[0], ring[2], ring[1], ring[3]])); assert.equal(G.readOutline(JSON.stringify({ type: 'Polygon', coordinates: [[...ring, ring[0]]] })).length, 4)
  const n = g.w * g.h, px = new Uint16Array(5 * n); for (let i = 0; i < n; i++) { px[i] = 1600; px[n + i] = 1700; px[2 * n + i] = 4100; px[3 * n + i] = 4 } px[3 * n + g.use[0]] = 9
  const s = readScene(px, { id: 'x', time: 0, baseline: 5.1 }, g, 0); near(s.ndvi, (3100 - 700) / 3800, 1e-6, 'ndvi'); near(s.blue, 0.06, 1e-9, 'blue'); near(s.clear, 1 - g.share[0] / sum(g.share), 1e-9, 'clear'); assert.ok(Number.isNaN(s.grid[g.use[0]]))
  const head = "{'descr': '<u2', 'fortran_order': False, 'shape': (5, 1, 1), }".padEnd(117) + '\n', buf = new Uint8Array(128 + 10); buf.set([0x93, 78, 85, 77, 80, 89, 1, 0, 118, 0]); buf.set(new TextEncoder().encode(head), 10); new Uint16Array(buf.buffer, 128, 5).set([1, 2, 3, 4, 5]); assert.deepEqual([...readNpy(buf.buffer)], [1, 2, 3, 4, 5])
})
test('UTM agrees with PROJ', () => {
  const [x, y] = toUtm([76.93807552687423, 11.007849809987379], 43, false); near(x, 711754.9052, 0.001, 'east'); near(y, 1217531.4275, 0.001, 'north')
  const b = fromUtm([x, y], 43, false); near(b[0], 76.93807552687423, 1e-10, 'lon'); near(b[1], 11.007849809987379, 1e-10, 'lat')
})
