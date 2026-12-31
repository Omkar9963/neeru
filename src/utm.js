// Longitude and latitude to UTM metres and back (Krüger series, better than 1 mm), WGS84.
// Sentinel-2 pixels are squares on this grid.
const A = 6378137, F = 1 / 298.257223563, K0 = 0.9996, RAD = Math.PI / 180
const n = F / (2 - F), n2 = n * n, n3 = n2 * n, n4 = n3 * n
const M = (A / (1 + n)) * (1 + n2 / 4 + n4 / 64), E2 = Math.sqrt(F * (2 - F))
const FWD = [n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180, (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440, (61 * n3) / 240 - (103 * n4) / 140, (49561 * n4) / 161280]
const INV = [n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360, n2 / 48 + n3 / 15 - (437 * n4) / 1440, (17 * n3) / 480 - (37 * n4) / 840, (4397 * n4) / 161280]

export const zoneOf = (lon) => Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1))
export const epsgOf = (zone, south) => (south ? 32700 : 32600) + zone

export function toUtm([lon, lat], zone, south) {
  const phi = lat * RAD, l = (lon - (zone * 6 - 183)) * RAD, s = Math.sin(phi)
  const t = Math.sinh(Math.atanh(s) - E2 * Math.atanh(E2 * s))
  const xi = Math.atan2(t, Math.cos(l)), eta = Math.asinh(Math.sin(l) / Math.hypot(t, Math.cos(l)))
  let x = eta, y = xi
  FWD.forEach((c, i) => { const j = 2 * (i + 1); x += c * Math.cos(j * xi) * Math.sinh(j * eta); y += c * Math.sin(j * xi) * Math.cosh(j * eta) })
  return [5e5 + K0 * M * x, K0 * M * y + (south ? 1e7 : 0)]
}
export function fromUtm([x, y], zone, south) {
  const xi0 = (y - (south ? 1e7 : 0)) / (K0 * M), eta0 = (x - 5e5) / (K0 * M)
  let xi = xi0, eta = eta0
  INV.forEach((c, i) => { const j = 2 * (i + 1); xi -= c * Math.sin(j * xi0) * Math.cosh(j * eta0); eta -= c * Math.cos(j * xi0) * Math.sinh(j * eta0) })
  const tau0 = Math.sin(xi) / Math.hypot(Math.sinh(eta), Math.cos(xi))
  let tau = tau0
  for (let i = 0; i < 5; i++) { // latitude from conformal latitude
    const sig = Math.sinh(E2 * Math.atanh((E2 * tau) / Math.hypot(1, tau))), ti = tau * Math.hypot(1, sig) - sig * Math.hypot(1, tau)
    tau += ((tau0 - ti) / Math.hypot(1, ti)) * ((1 + (1 - E2 * E2) * tau * tau) / ((1 - E2 * E2) * Math.hypot(1, tau)))
  }
  return [zone * 6 - 183 + Math.atan2(Math.sinh(eta), Math.cos(xi)) / RAD, Math.atan(tau) / RAD]
}
