// Words, numbers and tables. Plain functions that return HTML.
import { dayToIso, EQUATION } from './engine.js'
import { areaM2 } from './geo.js'
import { niceDate } from './chart.js'

const ACRE = 4046.8564
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
export const fmt = (x, k = 0) => (x === null || x === undefined || !Number.isFinite(x) ? 'no data' : x.toLocaleString('en-IN', { minimumFractionDigits: k, maximumFractionDigits: k }))
const day = (d) => niceDate(dayToIso(d))
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
export const areaText = (m2) => (m2 / ACRE < 1000 ? fmt(m2 / ACRE, m2 / ACRE < 10 ? 2 : 0) + ' acres' : fmt(m2 / 1e6, 1) + ' km²')
const volume = (mm, m2) => { const v = (mm * m2) / 1000; return `${fmt(v, v < 100 ? 1 : 0)} m³` }
const perAcre = (mm) => `${fmt(Math.round((mm * ACRE) / 100) * 100)} litres an acre`

export function setupForm(f, today, m2, pixels) {
  const sowing = f.mode !== 'range', max = dayToIso(today)
  return `<form novalidate><h1>Crop period</h1>
    <label class="f"><span>Field name</span><input name="name" value="${esc(f.name)}" maxlength="60"></label>
    <p class="note">${areaText(m2)}, ${count(pixels, 'whole satellite pixel')}</p>
    <div class="switch dark" role="group" aria-label="Period"><button type="button" data-mode="sowing" aria-pressed="${sowing}">Sowing date</button><button type="button" data-mode="range" aria-pressed="${!sowing}">Start and end date</button></div>
    <div data-for="sowing"${sowing ? '' : ' hidden'}><label class="f"><span>Sowing or planting date</span><input type="date" name="sown" value="${f.sown || ''}" min="${dayToIso(today - 365)}" max="${max}"></label><p class="note">Calculated from this date to today, with a 7-day forecast.</p></div>
    <div data-for="range"${sowing ? ' hidden' : ''}><div class="two"><label class="f"><span>Start date</span><input type="date" name="start" value="${f.start || ''}" min="2017-04-01" max="${max}"></label><label class="f"><span>End date</span><input type="date" name="end" value="${f.end || ''}" min="2017-04-01" max="${dayToIso(today + 7)}"></label></div></div>
    <div class="f"><label for="irrigated">Irrigation dates (optional)</label><div class="add"><input type="date" id="irrigated" max="${max}"><button type="button" id="addIrrigation">Add date</button></div>
      <ul class="chips" id="irrigations"></ul><p class="note">The last irrigation date alone is enough. If empty, irrigation is estimated from crop greenness and soil water.</p></div>
    <p class="bad" role="alert"></p>
    <div class="row"><button class="primary">Calculate</button><button type="button" id="setupBack">Back</button></div></form>`
}
export const chips = (list) => list.map((d) => `<li>${day(d)}<button type="button" data-day="${d}" aria-label="Remove ${day(d)}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></li>`).join('')

export const periodText = (f, r) => (f.mode === 'range' ? `${day(r.days[0].day)} to ${day(r.days.filter((d) => !d.forecast).pop()?.day ?? r.days[r.days.length - 1].day)}, ${r.total.days} days` : `Sown ${niceDate(f.sown)}, ${count(r.days.filter((d) => !d.forecast).pop().das, 'day')} ago`)
const irrigationText = (r) => (r.irrigation.known ? count(r.irrigation.known, 'date') + ' entered' : r.irrigation.auto ? 'estimated' : 'none found, rain only')

export function warnings(app) {
  const { result: r, data, field: f } = app, out = []
  if (r.greenAtSowing !== null) out.push(`The field was already green (NDVI ${fmt(r.greenAtSowing, 2)}) just after this sowing date. Check the date.`)
  if (!r.imageCount) out.push('There is no clear satellite image in this period yet, so bare soil is assumed.')
  if (r.missing.length) out.push(`${count(r.missing.length, 'day has', 'days have')} no weather data and ${r.missing.length === 1 ? 'is' : 'are'} left out.`)
  if (data.failed) out.push(`${count(data.failed, 'satellite pass', 'satellite passes')} could not be read.`)
  return out
}

export function panel(app) {
  const { field: f, result: r, data } = app, m2 = areaM2(f.ring), now = r.days.find((d) => d.day === data.today), ahead = r.days.filter((d) => d.forecast && d.etc !== null), next = ahead.reduce((s, d) => s + d.etc, 0)
  const t = r.pixels.total, lo = Math.min(...t), hi = Math.max(...t), row = (a, b, c = '') => `<tr><th scope="row">${a}</th><td>${b}</td></tr>${c}`
  return `<div class="p top"><div class="name"><h2>${esc(f.name)}</h2><button class="icon" id="leave" title="Another field" aria-label="Another field"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <p class="note">${periodText(f, r)}<br>${areaText(m2)}, ${count(app.grid.use.length, 'pixel')} of ${app.grid.cell} m</p>
      <button class="plain" id="edit">Change dates or irrigation</button>
      ${warnings(app).map((w) => `<p class="warn">${w}</p>`).join('')}</div>
    <div class="p"><h2>Crop water requirement (ETc)</h2><p class="big"><b id="total">0</b> mm</p><p class="note">${volume(r.total.etc, m2)} for the field, ${perAcre(r.total.etc)}</p>
      <table class="rows"><tbody>${row('Reference ET (ET₀)', fmt(r.total.eto) + ' mm')}${row('Average crop coefficient (Kc)', fmt(r.total.kc, 2))}${row('ETc across the pixels', Math.round(lo) === Math.round(hi) ? fmt(lo) + ' mm' : `${fmt(lo)} to ${fmt(hi)} mm`)}${row('Irrigation', irrigationText(r))}</tbody></table></div>
    ${now && ahead.length ? `<div class="p"><h2>Now</h2><table class="rows"><tbody>${row('ETc today', fmt(now.etc, 1) + ' mm')}${row(`ETc in the next ${ahead.length} days`, fmt(next) + ' mm')}${row('Water for those days', perAcre(next))}</tbody></table></div>` : ''}
    <div class="p acts"><button class="plain" id="report">Print or save report</button><button class="link" id="csv">Daily values (CSV)</button><button class="link" id="pixels">Pixel values (GeoJSON)</button><button class="link" id="openCheck">Compare with measured ETc</button><button class="link" id="share">Copy link</button></div>
    <div class="p"><details><summary>Method and data</summary>${method()}</details></div>`
}
export const method = () => `<p>ETc = (Kcb + Ke) × ET₀, for each satellite pixel and each day.</p>
  <p>ET₀: FAO-56 Penman-Monteith, from hourly ECMWF weather. The weather grid is about 9 km, so ET₀ is one value for the whole field.</p>
  <p>Kcb = ${EQUATION.slope} × NDVI − ${Math.abs(EQUATION.intercept).toFixed(2)} (Campos and others, 2010). NDVI is from Sentinel-2 at 10 m. Pixels cut by the boundary are left out.</p>
  <p>Ke: FAO-56 soil evaporation from a daily top soil water balance, loam soil.</p>
  <p>With a sowing date, the season starts from bare soil (NDVI 0.15). For flooded paddy the early values are too low, because NDVI does not see standing water.</p>
  <p>ETc has not been validated with measured ETc yet. Use “Compare with measured ETc” to do so.</p>
  <p>Contains Copernicus Sentinel-2 data from <a href="https://planetarycomputer.microsoft.com/">Microsoft Planetary Computer</a>. Weather from <a href="https://open-meteo.com/">Open-Meteo</a> (CC BY 4.0). Place search from <a href="https://photon.komoot.io/">Photon</a> and OpenStreetMap.</p>`

export function checkForm(app) {
  const c = app.result.check, row = (t, s) => (s ? `<tr><td>${t}</td><td>${fmt(s.rmse, 2)}</td><td>${s.bias > 0 ? '+' : ''}${fmt(s.bias, 2)}</td><td>${fmt(s.r2, 2)}</td><td>${fmt(s.nse, 2)}</td></tr>` : '')
  return `<h1>Compare with measured ETc</h1><p>Paste measured ETc of this field in mm a day, from a lysimeter, flux tower or soil moisture. One day per line. The crop must have been well watered.</p>
  <label class="f"><span>Measured values</span><textarea placeholder="2026-07-01,4.2&#10;2026-07-02,4.6" spellcheck="false">${esc(app.field.observed || '')}</textarea></label>
  <p class="bad" role="alert"></p>
  <div class="row"><button type="button" class="primary" id="compare">Compare</button><button type="button" id="pickObs">Open a CSV file</button><input type="file" id="obsFile" accept=".csv,.txt" hidden><button value="close">Close</button></div>
  ${c ? (c.live ? `<table class="skill"><thead><tr><th>${c.used} days, mean ${fmt(c.live.mean, 1)} mm</th><th>RMSE</th><th>Bias</th><th>R²</th><th>NSE</th></tr></thead><tbody>${row('Value given on the day', c.live)}${row('After later images', c.later)}</tbody></table><canvas id="scatter"></canvas>` : `<p>Only ${count(c.used, 'day matches', 'days match')} this period. At least 5 are needed.</p>`) : ''}`
}

export function reportPage(app, map, legend, chart) {
  const { field: f, result: r } = app, m2 = areaM2(f.ring), past = r.days.filter((d) => !d.forecast), blocks = []
  for (let i = 0; i < past.length; i += 10) { const b = past.slice(i, i + 10), s = (k) => b.reduce((t, d) => t + (d[k] || 0), 0); blocks.push(`<tr><td>${niceDate(b[0].iso)}${b.length > 1 ? ' to ' + niceDate(b[b.length - 1].iso) : ''}</td><td>${b.length}</td><td>${fmt(s('eto'), 1)}</td><td>${s('eto') ? fmt(s('etc') / s('eto'), 2) : ''}</td><td>${fmt(s('etc'), 1)}</td></tr>`) }
  const t = r.pixels.total
  return `<h1>Crop water requirement report</h1><p class="sub">${esc(f.name)}. ${periodText(f, r)}. ${areaText(m2)} (${fmt(m2 / 1e4, 2)} ha).</p>
    <table class="key"><tbody><tr><th>Crop water requirement (ETc)</th><td>${fmt(r.total.etc)} mm</td><th>Volume for the field</th><td>${volume(r.total.etc, m2)}</td></tr><tr><th>Reference ET (ET₀)</th><td>${fmt(r.total.eto)} mm</td><th>Average Kc</th><td>${fmt(r.total.kc, 2)}</td></tr><tr><th>ETc across the pixels</th><td>${fmt(Math.min(...t))} to ${fmt(Math.max(...t))} mm</td><th>Irrigation</th><td>${irrigationText(r)}${r.irrigation.known ? ': ' + f.irrigations.map(day).join(', ') : ''}</td></tr></tbody></table>
    <div class="figs"><figure><img src="${map}" alt="ETc of each pixel"><figcaption>ETc of each ${app.grid.cell} m satellite pixel over the period. ${legend}</figcaption></figure>
    <figure><img src="${chart}" alt="Daily ET₀ and ETc"><figcaption>Daily <i style="background:#c9731a"></i> ET₀ and <i style="background:#1f6fb2"></i> ETc in mm.${r.days.some((d) => d.observed !== null) ? ' Circles: measured ETc.' : ''}</figcaption></figure></div>
    <h2>10-day values</h2><table class="ten"><thead><tr><th>Period</th><th>Days</th><th>ET₀, mm</th><th>Kc</th><th>ETc, mm</th></tr></thead><tbody>${blocks.join('')}<tr class="sum"><td>Total</td><td>${past.length}</td><td>${fmt(r.total.eto, 1)}</td><td>${fmt(r.total.kc, 2)}</td><td>${fmt(r.total.etc, 1)}</td></tr></tbody></table>
    <h2>Method</h2><div class="m">${method()}</div><p class="sub">Made on ${day(app.data.today)} with the Crop Water Requirement DSS, ${location.origin + location.pathname}</p>`
}
