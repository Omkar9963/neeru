import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readVillage, parcelAt } from '../src/survey.js'
import { areaM2, centroid } from '../src/geo.js'

const S = readVillage(JSON.parse(readFileSync(new URL('../public/places/periyapodu.json', import.meta.url))))
test('the village file holds every survey number and sub-division', () => {
  assert.equal(S.length, 1054)
  assert.equal(S.reduce((n, s) => n + s.parts.length, 0), 3251)
})
test('areas match Earth Engine for the largest parcels', () => {
  const ha = (n, d) => areaM2(S.find((s) => s.n === n).parts.find((p) => p.d === d).ring) / 1e4
  for (const [n, d, want] of [['779', 'A56', 246.485], ['890', 'Nill', 23.675], ['909', '1', 20.535]]) assert.ok(Math.abs(ha(n, d) / want - 1) < 0.01, `${n}/${d}: ${ha(n, d)}`)
})
test('a tap finds the parcel under it', () => {
  const s = S.find((x) => x.n === '131'), p = s.parts.find((x) => x.d === '3C'), hit = parcelAt(S, centroid(p.ring))
  assert.equal(hit.survey.n + '/' + hit.part.d, '131/3C')
  assert.equal(parcelAt(S, [77.5, 10.5]), null)
})
