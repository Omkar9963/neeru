// The words and numbers. Plain functions that return HTML.
import { SOILS, IMAGE_OK_DAYS, dayToIso, EQUATION } from './engine.js'
import { areaM2 } from './geo.js'

const ACRE = 4046.8564
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
export const fmt = (x, k = 0) => (x === null || x === undefined || !Number.isFinite(x) ? '–' : x.toLocaleString('en-IN', { minimumFractionDigits: k, maximumFractionDigits: k }))
const nice = (d) => { const [y, m, dd] = dayToIso(d).split('-'); return `${Number(dd)} ${MONTH[m - 1]} ${y}` }
const short = (d) => nice(d).replace(/ \d{4}$/, '')
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

export function needText(app, d) {
  const today = app.data.today, lead = d.day === today ? 'Today this field needs' : d.day > today ? `On ${nice(d.day)} it will need about` : `On ${nice(d.day)} it needed`
  if (d.etc === null) return { lead, value: null, unit: '', digits: 0 }
  if (app.unit === 'mm') return { lead, value: d.etc, unit: 'millimetres of water', digits: 1 }
  if (app.unit === 'field') { const v = (d.etc * areaM2(app.field.ring)) / 1000; return { lead, value: v, unit: 'cubic metres for the whole field', digits: v < 100 ? 1 : 0 } }
  return { lead, value: Math.round((d.etc * ACRE) / 10) * 10, unit: 'litres an acre', digits: 0 }
}

export function panel(app) {
  const { field: f, result: r, data } = app, u = (k, t) => `<button data-unit="${k}" aria-pressed="${app.unit === k}">${t}</button>`
  const ahead = r.days.map((d, i) => ({ ...d, i })).filter((d) => d.forecast).slice(0, 7), top = Math.max(3, ...ahead.map((d) => d.etc || 0))
  const last = r.irrigation.days[r.irrigation.days.length - 1], known = f.settings.irrigations.filter((d) => d >= r.days[0].day)
  return `
  <div class="p fieldname"><input id="rename" value="${esc(f.name)}" maxlength="60" aria-label="Field name">
    <button class="icon" id="edit" title="Adjust the outline" aria-label="Adjust the outline"><svg viewBox="0 0 24 24"><path d="M4 20l1-5L16.5 3.5l4 4L9 19z"/></svg></button>
    <button class="icon" id="leave" title="Another field" aria-label="Another field"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
  <div class="p need">
    <p class="lead"></p><p class="big">0</p><p class="unit"></p>
    <div class="units" role="group" aria-label="Unit">${u('litres', 'Litres an acre')}${u('mm', 'Millimetres')}${u('field', 'Whole field')}</div>
    <div class="split"><div class="bar"><i class="soil"></i><i class="crop"></i></div>
      <dl><dt class="c">Used by the crop</dt><dd id="dCrop"></dd><dt class="s">Lost from wet soil</dt><dd id="dSoil"></dd><dt class="r">Reference ET</dt><dd id="dRef"></dd></dl>
      <p class="sum" id="dSum"></p><p class="sum">This is the full water need. Rain and water already in the soil cover part of it.</p></div>
    <button class="link" id="now" style="margin-top:10px" hidden>Back to today</button>
  </div>
  ${ahead.length ? `<div class="p"><h2>Next ${ahead.length} days: ${fmt(ahead.reduce((s, d) => s + (d.etc || 0), 0), 0)} mm</h2>
    <div class="week">${ahead.map((d) => `<button data-i="${d.i}" aria-label="${nice(d.day)}: ${fmt(d.etc, 1)} mm"><div class="col"><i class="soil" style="height:${((d.soil || 0) / top) * 100}%"></i><i class="crop" style="height:${((d.crop || 0) / top) * 100}%"></i></div><b>${fmt(d.etc, 1)}</b><span>${WEEK[new Date(d.day * 864e5).getUTCDay()]}</span><span class="${d.rain >= 1 ? 'wet' : ''}">${d.rain >= 1 ? fmt(d.rain, 0) + ' mm' : '&nbsp;'}</span></button>`).join('')}</div>
    ${ahead.some((d) => d.rain >= 1) ? '<p class="sum">Blue numbers are rain.</p>' : ''}</div>` : ''}
  <div class="p season"><h2>${fmt(r.total.mm, 0)} mm so far</h2>
    <p>Crop ${fmt(r.total.crop, 0)} mm, wet soil ${fmt(r.total.soil, 0)} mm. Rain in the same ${r.total.days} days: ${fmt(r.total.rain, 0)} mm.</p>
    <div class="inline"><label for="since">Counted from</label><input type="date" id="since" value="${f.start}" max="${dayToIso(data.today - 7)}"></div></div>
  <div class="p"><h2>Irrigation</h2>
    <p>${irrigationText(r, f, last)}</p>
    ${known.length ? `<div class="chips">${known.map((d) => `<button data-day="${d}" title="Remove">${short(d)}</button>`).join('')}</div>` : ''}
    <button class="plain" id="mark"></button>
    <p class="sum">To mark another day, pick it on the season strip first.</p></div>
  <div class="p sure"><h2>How sure is this?</h2><ul>${sureness(r, data, f, app.grid)}</ul></div>
  <div class="p acts"><button class="link" id="openCheck">Check with measurements</button><button class="link" id="openSettings">Change the method</button><button class="link" id="csv">Download daily values</button><button class="link" id="picture">Save a picture</button><button class="link" id="share">Copy a link to this field</button></div>
  <div class="p credit"><p>Contains Copernicus Sentinel-2 data, read from <a href="https://planetarycomputer.microsoft.com/">Microsoft Planetary Computer</a>. Weather from <a href="https://open-meteo.com/">Open-Meteo</a> (CC BY 4.0). Place search from <a href="https://photon.komoot.io/">Photon</a> and OpenStreetMap.</p><p>Your fields are kept only in this browser.</p></div>`
}

function irrigationText(r, f, last) {
  const m = f.settings.irrigationMode, n = r.irrigation.days.length
  if (r.irrigation.known && last !== undefined) return `Last irrigated ${nice(last)}, as you marked it.`
  if (r.irrigation.auto && n) return `${m === 'yes' ? '' : 'The field stayed green when rain alone could not have kept it so, which means it is probably irrigated. '}${count(n, 'irrigation is', 'irrigations are')} assumed, the last around ${nice(last)}. Mark a real date for a better value today.`
  if (r.irrigation.auto) return 'Treated as irrigated. The soil has not dried enough yet for the first irrigation.'
  return m === 'no' ? 'Only rain is counted.' : 'No sign of irrigation in the greenness, so only rain is counted. If you irrigated, mark the day.'
}

function sureness(r, data, f, grid) {
  const age = r.imageAge, a = []
  a.push([age <= 7 ? '' : age <= IMAGE_OK_DAYS ? 'fair' : 'poor', `Last clear satellite image: ${nice(r.lastImage)}, ${age === 0 ? 'today' : count(age, 'day') + ' ago'}.${age > IMAGE_OK_DAYS ? ' The crop may have changed since then.' : ''}`])
  a.push(['', 'Weather is from ECMWF. At Coimbatore airport its reference ET was 3% below the station, with a typical daily error of 0.6 mm.'])
  const c = r.check
  if (c?.live) a.push([Math.abs(c.live.bias) < 0.5 && c.live.rmse < 1 ? '' : 'fair', `Checked against ${c.live.n} measured days: typical error ${fmt(c.live.rmse, 2)} mm a day.`])
  else a.push(['poor', 'Not checked against measured water use of this field. Published equations for different crops differ by about 20%.'])
  if (grid.clean < 6) a.push(['fair', 'This field is small. Most of its 10 m satellite squares also see the land next to it.'])
  if (f.settings.flooded) a.push(['fair', 'For flooded rice, water that seeps down is not included.'])
  if (r.missing.length) a.push(['fair', `${count(r.missing.length, 'day has', 'days have')} no weather data and ${r.missing.length === 1 ? 'is' : 'are'} left out.`])
  return a.map(([k, t]) => `<li class="${k}">${t}</li>`).join('')
}

export function settingsForm(s) {
  const opt = (v, t, now) => `<option value="${v}"${v === now ? ' selected' : ''}>${t}</option>`
  return `<h1>Change the method</h1><p>Crop factor = slope × NDVI + intercept. The first values are the general relation of Campos and others (2010).</p>
  <div class="f two"><label class="f" style="margin:0"><span>Slope</span><input name="slope" inputmode="decimal" value="${s.eq.slope}"></label><label class="f" style="margin:0"><span>Intercept</span><input name="intercept" value="${s.eq.intercept}"></label></div>
  <label class="tick"><input type="checkbox" name="soilEvap"${s.soilEvap ? ' checked' : ''}><span>Add evaporation from wet soil. Turn this off if your own equation already includes it.</span></label>
  <label class="f"><span>Soil</span><select name="soil">${Object.entries(SOILS).map(([k, v]) => opt(k, v.name, s.soil)).join('')}</select></label>
  <label class="f"><span>Irrigation when no date is marked</span><select name="irrigationMode">${opt('auto', 'Decide from how green the field stays', s.irrigationMode)}${opt('yes', 'The field is irrigated', s.irrigationMode)}${opt('no', 'Rain only', s.irrigationMode)}</select></label>
  <label class="tick"><input type="checkbox" name="flooded"${s.flooded ? ' checked' : ''}><span>Flooded rice. Satellites cannot see evaporation from standing water, so the factor is kept at 1.05 or more.</span></label>
  <label class="f"><span>Reference ET correction</span><input name="factor" value="${s.factor.join(', ')}"><small>Station value divided by this app’s value. One number, or 12 numbers for January to December.</small></label>
  <p class="bad" role="alert"></p>
  <div class="row"><button class="primary" value="save">Save</button><button value="close" formnovalidate>Cancel</button><button value="reset" formnovalidate>Back to ${EQUATION.slope} and ${EQUATION.intercept}</button></div>`
}

export function checkForm(app) {
  const c = app.result.check, row = (t, s) => (s ? `<tr><td>${t}</td><td>${fmt(s.rmse, 2)}</td><td>${s.bias > 0 ? '+' : ''}${fmt(s.bias, 2)}</td><td>${fmt(s.r2, 2)}</td><td>${fmt(s.nse, 2)}</td></tr>` : '')
  const fit = c?.fit
  return `<h1>Check with measurements</h1><p>Paste measured water use of this field in mm a day, from a lysimeter, flux tower or soil moisture. One day per line. The field must have been well watered.</p>
  <label class="f"><span>Measured values</span><textarea placeholder="2026-07-01,4.2&#10;2026-07-02,4.6" spellcheck="false">${esc(app.field.observed || '')}</textarea></label>
  <p class="bad" role="alert"></p>
  <div class="row" style="margin-top:10px"><button type="button" class="primary" id="compare">Compare</button><button type="button" onclick="this.nextElementSibling.click()">Open a CSV file</button><input type="file" id="obsFile" accept=".csv,.txt" hidden><button value="close">Close</button></div>
  ${c ? (c.live ? `<table><thead><tr><th>${c.used} days, mean ${fmt(c.live.mean, 1)} mm</th><th>Error</th><th>Bias</th><th>R²</th><th>NSE</th></tr></thead><tbody>${row('As shown on the day', c.live)}${row('After later images', c.later)}</tbody></table><canvas id="scatter"></canvas>` : `<p>Only ${count(c.used, 'day matches', 'days match')} this period. At least 5 are needed.</p>`) +
    (c.live && fit ? (fit.reason === 'few' ? '<p>A local equation needs at least 10 days.</p>' : fit.reason === 'range' ? '<p>A local equation needs measurements from both bare and green stages.</p>' :
      `<p>Local equation: crop factor = ${fmt(fit.slope, 2)} × NDVI ${fit.intercept < 0 ? '−' : '+'} ${fmt(Math.abs(fit.intercept), 2)} (R² ${fmt(fit.r2, 2)}).</p><div class="row" style="margin-top:10px"><button type="button" id="useFit">Use this equation</button></div>`) : '') : ''}`
}
