import test from 'node:test'
import assert from 'node:assert/strict'
import * as E from '../src/engine.js'
import * as G from '../src/geo.js'
import { readNpy, readScene } from '../src/sources.js'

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
test('whole calculation adds up and decides irrigation from crop health', () => {
  const weather = {}; for (let d = 900; d <= 1110; d++) weather[d] = { tmax: 32, tmin: 21, ea: 2.1, u2: 1.8, rs: 20, rain: d % 40 === 0 ? 15 : 0 }
  const base = { start: 1000, end: 1107, today: 1100, weather, site: { lat: 11, elev: 420 } }
  const settings = { eq: E.EQUATION, soil: 'loam', factor: [1], irrigations: [], irrigationMode: 'auto' }
  const green = {}; for (let d = 965; d <= 1100; d += 5) green[d] = 0.65
  const r = E.compute({ ...base, images: green, settings })
  assert.equal(r.days.length, 108); assert.ok(r.irrigation.auto && r.irrigation.days.length > 3)
  const p = r.days.filter((x) => !x.forecast); near(p.reduce((s, x) => s + x.etc, 0), r.total.mm, 1e-9, 'total'); near(r.total.crop + r.total.soil, r.total.mm, 1e-9, 'parts')
  r.days.forEach((x) => { assert.ok(x.kc <= 1.2 + 1e-9 && x.rootZone >= 0 && x.rootZone <= 1 && x.topSoil >= 0 && x.topSoil <= 1) })
  const bare = {}; for (let d = 965; d <= 1100; d += 5) bare[d] = 0.17
  assert.equal(E.compute({ ...base, images: bare, settings }).irrigation.auto, false)
  const known = E.compute({ ...base, images: bare, settings: { ...settings, irrigations: [1098] } })
  assert.deepEqual(known.irrigation.days, [1098]); assert.ok(known.days.find((x) => x.day === 1099).kc > 1)
  assert.throws(() => E.compute({ ...base, images: {}, settings }), /no-images/)
})
test('measurements: skill and local equation', () => {
  const s = E.skill([4, 5, 6, 5, 4], [4.5, 5.5, 6.5, 5.5, 4.5]); near(s.rmse, 0.5, 1e-9, 'rmse'); near(s.bias, 0.5, 1e-9, 'bias'); near(s.r2, 1, 1e-9, 'r2')
  const x = Array.from({ length: 20 }, (_, i) => 0.2 + 0.03 * i), f = E.fitEquation(x, x.map((n) => 1.3 * n + 0.05)); near(f.slope, 1.3, 1e-9, 'slope'); near(f.intercept, 0.05, 1e-9, 'intercept')
  assert.equal(Object.keys(E.parseObserved('date,etc\n2026-07-01,4.2\n2026-07-02,4.6').values).length, 2); assert.ok(E.parseObserved('2026-07-01,4.22026-07-02').bad)
})
test('field geometry and the image grid', () => {
  const ring = [[76.93807552687423, 11.007849809987379], [76.93859855763213, 11.007849809987379], [76.93859855763213, 11.008476429795728], [76.93807552687423, 11.008476429795728]]
  near(G.areaM2(ring), 3977.7, 25, 'area'); const g = G.fieldGrid(ring); assert.ok(g.use.length >= 12 && g.use.length <= 30, 'core ' + g.use.length)
  assert.ok(g.box[0] < 76.938076 && g.box[2] > 76.938598 && g.box[3] > 11.00847); assert.ok(!G.crosses(ring)); assert.ok(G.crosses([ring[0], ring[2], ring[1], ring[3]]))
  assert.equal(G.readOutline(JSON.stringify({ type: 'Polygon', coordinates: [[...ring, ring[0]]] })).length, 4)
  const n = g.w * g.h, px = new Uint16Array(5 * n); for (let i = 0; i < n; i++) { px[i] = 1600; px[n + i] = 1700; px[2 * n + i] = 4100; px[3 * n + i] = 4 }
  const s = readScene(px, { id: 'x', time: 0, baseline: 5.1 }, g, 0); near(s.ndvi, (3100 - 700) / 3800, 1e-6, 'ndvi'); near(s.blue, 0.06, 1e-9, 'blue'); assert.equal(s.clear, 1)
  const head = "{'descr': '<u2', 'fortran_order': False, 'shape': (5, 1, 1), }".padEnd(117) + '\n', buf = new Uint8Array(128 + 10); buf.set([0x93, 78, 85, 77, 80, 89, 1, 0, 118, 0]); buf.set(new TextEncoder().encode(head), 10); new Uint16Array(buf.buffer, 128, 5).set([1, 2, 3, 4, 5]); assert.deepEqual([...readNpy(buf.buffer)], [1, 2, 3, 4, 5])
})
