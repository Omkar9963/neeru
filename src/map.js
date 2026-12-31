import { Map as GlMap, Marker, NavigationControl, AttributionControl, setWorkerUrl, setMaxParallelImageRequests } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { ringBox, areaM2, crosses } from './geo.js'

setWorkerUrl(new URL(workerUrl, import.meta.url).href)
setMaxParallelImageRequests(32)

const EMPTY = { type: 'FeatureCollection', features: [] }
const STYLE = {
  version: 8,
  projection: { type: 'globe' },
  sources: {
    photo: {
      type: 'raster', tileSize: 256, maxzoom: 19,
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false'],
      attribution: 'Imagery: Esri, Maxar, Earthstar Geographics'
    },
    names: {
      type: 'raster', tileSize: 256, maxzoom: 19,
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}']
    },
    parcels: { type: 'geojson', data: EMPTY },
    numbers: { type: 'geojson', data: EMPTY },
    field: { type: 'geojson', data: EMPTY },
    shade: { type: 'geojson', data: EMPTY },
    columns: { type: 'geojson', data: EMPTY },
    draft: { type: 'geojson', data: EMPTY }
  },
  layers: [
    { id: 'space', type: 'background', paint: { 'background-color': '#5f7d8b' } },
    { id: 'photo', type: 'raster', source: 'photo', paint: { 'raster-fade-duration': 160 } },
    { id: 'names', type: 'raster', source: 'names', maxzoom: 15, paint: { 'raster-opacity': 0.85 } },
    { id: 'shade', type: 'fill', source: 'shade', paint: { 'fill-color': '#08202e', 'fill-opacity': 0, 'fill-opacity-transition': { duration: 900 }, 'fill-antialias': false } },
    { id: 'field-fill', type: 'fill', source: 'field', paint: { 'fill-color': '#1f6fb2', 'fill-opacity': 0 } },
    { id: 'parcel-under', type: 'line', source: 'parcels', paint: { 'line-color': '#2a2530', 'line-opacity': 0.35, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1, 17, 4] } },
    { id: 'parcel-line', type: 'line', source: 'parcels', paint: { 'line-color': '#ffffff', 'line-opacity': 0.85, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.4, 17, 1.6] } },
    { id: 'parcel-number', type: 'symbol', source: 'numbers', minzoom: 13.6, layout: { 'text-field': ['get', 't'], 'text-font': ['Anek Telugu Variable'], 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 12, 18, 17], 'text-padding': 6 }, paint: { 'text-color': '#ffffff', 'text-halo-color': '#2a2530', 'text-halo-width': 1.4 } },
    { id: 'field-line-under', type: 'line', source: 'field', layout: { 'line-join': 'round' }, paint: { 'line-color': '#08202e', 'line-width': 9, 'line-opacity': 0.5, 'line-blur': 5 } },
    { id: 'field-line', type: 'line', source: 'field', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 2.5 } },
    { id: 'columns', type: 'fill-extrusion', source: 'columns', layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': ['to-color', ['feature-state', 'c'], '#5d9ed3'], 'fill-extrusion-height': ['coalesce', ['feature-state', 'h'], 0], 'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': true } },
    { id: 'draft-fill', type: 'fill', source: 'draft', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#1f6fb2', 'fill-opacity': 0.28 } },
    { id: 'draft-under', type: 'line', source: 'draft', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#2a2530', 'line-width': 5, 'line-opacity': 0.5 } },
    { id: 'draft-line', type: 'line', source: 'draft', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#ffffff', 'line-width': 2.5 } },
    { id: 'draft-dot', type: 'circle', source: 'draft', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#ffffff', 'circle-stroke-color': '#1f6fb2', 'circle-stroke-width': 3 } }
  ],
  sky: { 'sky-color': '#7f9fae', 'horizon-color': '#dbe6e9', 'fog-color': '#dbe6e9', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.9 }
}
const poly = (ring) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } })

export function createMap(el, { still, onDraft, onReady, onParcel, onMove, hidden = () => false }) {
  const map = new GlMap({ container: el, style: STYLE, center: [79.5, 16], zoom: 2.1, pitch: 0, maxPitch: 75, attributionControl: false, canvasContextAttributes: { antialias: false }, fadeDuration: 0, cancelPendingTileRequestsWhileZooming: false, trackResize: false })
  map.addControl(new AttributionControl({ compact: true }), 'bottom-left')
  map.addControl(new NavigationControl({ visualizePitch: true }), 'top-left')
  map.doubleClickZoom.disable()

  /* The globe turns slowly until it is touched */
  let turning = !still
  const stop = () => { turning = false }
  for (const e of ['mousedown', 'touchstart', 'wheel']) map.on(e, stop)
  const turn = () => { if (!turning) return; const c = map.getCenter(); map.jumpTo({ center: [c.lng + 0.045, c.lat] }); requestAnimationFrame(turn) }
  map.on('load', () => {
    if (el.clientWidth < 820) { const a = el.querySelector('.maplibregl-ctrl-attrib'); a?.classList.remove('maplibregl-compact-show'); a?.removeAttribute('open') }
    requestAnimationFrame(turn); onReady?.()
  })

  /* ---------- drawing ---------- */
  let points = null, cursor = null, handles = []
  const show = () => {
    const f = []
    if (points?.length) {
      const line = cursor ? [...points, cursor] : points
      if (line.length > 2) f.push(poly(line))
      else if (line.length === 2) f.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } })
      points.forEach((p) => f.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } }))
    }
    map.getSource('draft')?.setData({ type: 'FeatureCollection', features: f })
    const ring = points || []
    onDraft({ count: ring.length, area: ring.length > 2 ? areaM2(ring) : 0, crossed: ring.length > 3 && crosses(ring) })
  }
  const near = (e) => points?.length > 2 && (() => { const a = map.project(points[0]); return Math.hypot(a.x - e.point.x, a.y - e.point.y) < 16 })()
  let picking = false
  map.on('click', (e) => {
    if (picking && !points) { onParcel?.([e.lngLat.lng, e.lngLat.lat]); return }
    if (!points || handles.length) return
    if (near(e)) { onDraft({ close: true }); return }
    points.push([e.lngLat.lng, e.lngLat.lat]); cursor = null; show()
  })
  map.on('mousemove', (e) => onMove?.([e.lngLat.lng, e.lngLat.lat], e.point)); map.on('mouseout', () => onMove?.(null)); map.on('click', (e) => onMove?.([e.lngLat.lng, e.lngLat.lat], e.point, true))
  map.on('mousemove', (e) => { if (points?.length && !handles.length) { cursor = [e.lngLat.lng, e.lngLat.lat]; map.getCanvas().style.cursor = near(e) ? 'pointer' : 'crosshair'; show() } })

  const dropHandles = () => { handles.forEach((m) => m.remove()); handles = [] }
  // Asks for the pictures along the way before a flight, so the ground is there on arrival
  const warmed = new Set()
  function warm([lon, lat], zoom) {
    const top = Math.min(18, Math.round(zoom)), rad = (lat * Math.PI) / 180
    for (let z = 4; z <= top; z++) {
      const n = 2 ** z, x = Math.floor(((lon + 180) / 360) * n), y = Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n), wide = z >= top - 1 ? 2 : 1
      for (let i = -wide; i <= wide; i++) for (let j = -1; j <= 1; j++) {
        const url = STYLE.sources.photo.tiles[0].replace('{z}', z).replace('{y}', y + j).replace('{x}', x + i)
        if (!warmed.has(url)) { warmed.add(url); fetch(url).catch(() => warmed.delete(url)) }
      }
    }
  }

  // Flights draw fewer pixels and no place names, so they stay smooth on small graphics chips
  const sharp = Math.min(window.devicePixelRatio || 1, 2)
  function sharpen() { // not while the 3D field covers the map
    if (hidden() || map.isMoving()) return
    map.setPixelRatio(sharp); map.setLayoutProperty('names', 'visibility', 'visible')
  }
  const resize = () => { if (!hidden()) map.resize() }
  function fly(to) {
    if (still) { map.jumpTo(to); return Promise.resolve() }
    map.stop()
    return new Promise((done) => {
      map.setPixelRatio(1); map.setLayoutProperty('names', 'visibility', 'none')
      map.flyTo({ ...to, essential: true })
      map.once('moveend', () => { done(); setTimeout(sharpen, 60) })
    })
  }

  function setField(ring) {
    map.getSource('field')?.setData(ring ? poly(ring) : EMPTY)
    if (!ring) { paint(null); shade(null); columns(null) }
  }
  // Everything outside the field goes darker, so the pixels stand out
  function shade(ring) {
    if (ring) { const [x, y] = ring[0], d = 0.6, box = [[x - d, y - d], [x + d, y - d], [x + d, y + d], [x - d, y + d], [x - d, y - d]]; map.getSource('shade').setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [box, [...ring, ring[0]]] } }) }
    map.setPaintProperty('shade', 'fill-opacity', ring ? 0.46 : 0)
  }
  // The pixel canvas lies on the exact corners of the pixel grid
  function paint(canvas, coordinates) {
    const s = map.getSource('pixels')
    if (!canvas) { if (s) { map.removeLayer('pixels'); map.removeSource('pixels') } return }
    if (s) { map.removeLayer('pixels'); map.removeSource('pixels') }
    map.addSource('pixels', { type: 'canvas', canvas, coordinates, animate: false })
    map.addLayer({ id: 'pixels', type: 'raster', source: 'pixels', paint: { 'raster-fade-duration': 0, 'raster-opacity': 1, 'raster-opacity-transition': { duration: 500 } } }, 'field-line-under')
  }
  const moving = (on) => { const s = map.getSource('pixels'); if (!s) return; if (on) s.play(); else { s.play(); requestAnimationFrame(() => requestAnimationFrame(() => s.pause?.())) } }

  /* 3D: one column for every pixel */
  let raised = 0, rise = 0, before = 0, heights = null, tall = 0
  function columns(features) { map.setLayoutProperty('columns', 'visibility', 'none'); map.getSource('columns').setData(features ? { type: 'FeatureCollection', features } : EMPTY); raised = 0; heights = null; cancelAnimationFrame(rise) }
  const lift = (colours) => { if (!heights) return; for (let i = 0; i < heights.length; i++) map.setFeatureState({ source: 'columns', id: i }, { h: heights[i] * raised + 0.05, ...(colours ? { c: `rgb(${colours[i * 3] | 0},${colours[i * 3 + 1] | 0},${colours[i * 3 + 2] | 0})` } : {}) }) }
  function setHeights(next, colours, time = 420) {
    const a = heights || new Float32Array(next.length), from = a.slice(), t0 = performance.now(); before = t0; if (!heights) { heights = a; lift(colours) }
    cancelAnimationFrame(rise); if (still || next.length > 2600) time = 0
    const step = (t) => { const q = time ? Math.min(1, (t - t0) / time) : 1, e = 1 - (1 - q) ** 3; for (let i = 0; i < next.length; i++) heights[i] = from[i] + (next[i] - from[i]) * e; if (raised < tall) raised = Math.min(1, raised + Math.min(40, Math.max(0, t - before)) / 850); before = t; lift(colours); if (q < 1 || raised < tall) rise = requestAnimationFrame(step) }
    rise = requestAnimationFrame(step)
  }
  function relief(on, ring, pad) {
    const b = ringBox(ring), box = [[b[0], b[1]], [b[2], b[3]]], cam = map.cameraForBounds(box, { padding: pad, maxZoom: 19.4 }) || {}
    tall = on ? 1 : 0; raised = 0; map.setLayoutProperty('columns', 'visibility', on ? 'visible' : 'none'); map.setPaintProperty('pixels', 'raster-opacity', on ? 0 : 1)
    map.easeTo({ ...cam, zoom: (cam.zoom || 17) - (on ? 0.35 : 0), pitch: on ? 58 : 0, bearing: on ? -28 : 0, duration: still ? 0 : 1300, essential: true })
  }

  return {
    map,
    draw() { stop(); points = []; cursor = null; dropHandles(); setField(null); map.getCanvas().style.cursor = 'crosshair'; show() },
    level() { tall = 0; if (map.getPitch()) map.easeTo({ pitch: 0, bearing: 0, duration: still ? 0 : 700 }) },
    undo() { if (points && !handles.length) { points.pop(); cursor = null; show() } },
    finish() { const r = points; this.cancel(); return r },
    cancel() { points = null; cursor = null; dropHandles(); map.getCanvas().style.cursor = ''; map.getSource('draft')?.setData(EMPTY) },
    get drawing() { return !!points },
    setField, shade, paint, moving, columns, setHeights, relief, stop, tint: (colours) => lift(colours),
    columnAt: (point) => { const f = map.queryRenderedFeatures([point.x, point.y], { layers: ['columns'] })[0]; return f ? f.id : -1 }, resize, sharpen,
    goTo(at, zoom = 16.2) { stop(); warm(at, zoom); return fly({ center: at, zoom, pitch: 0, bearing: 0, duration: 3600 }) },
    showField(ring, pad) {
      stop()
      const b = ringBox(ring), box = [[b[0], b[1]], [b[2], b[3]]], cam = map.cameraForBounds(box, { padding: pad, maxZoom: 19.4 }) || map.cameraForBounds(box, { padding: 20, maxZoom: 19.4 })
      if (!cam) return Promise.resolve()
      warm([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], cam.zoom)
      return fly({ ...cam, pitch: 0, bearing: 0, duration: Math.abs(map.getZoom() - cam.zoom) < 3 ? 900 : 3200 })
    },
    // Survey map: rings with their survey numbers, or nothing
    parcels(rings, numbers = []) {
      picking = !!rings; stop(); map.setPaintProperty('field-fill', 'fill-opacity', picking ? 0.34 : 0)
      map.getSource('parcels').setData({ type: 'FeatureCollection', features: (rings || []).map(poly) })
      map.getSource('numbers').setData({ type: 'FeatureCollection', features: numbers.map(([t, at]) => ({ type: 'Feature', properties: { t }, geometry: { type: 'Point', coordinates: at } })) })
      map.getCanvas().style.cursor = picking ? 'pointer' : ''
    },
    look(box, pad, maxZoom = 18) {
      stop()
      const b = [[box[0], box[1]], [box[2], box[3]]], cam = map.cameraForBounds(b, { padding: pad, maxZoom }) || map.cameraForBounds(b, { padding: 20, maxZoom })
      if (!cam) return Promise.resolve()
      warm([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], cam.zoom)
      return fly({ ...cam, pitch: 0, bearing: 0, duration: Math.abs(map.getZoom() - cam.zoom) < 3 ? 1100 : 3200 })
    },
    center: () => { const c = map.getCenter(); return [c.lng, c.lat] },
    zoom: () => map.getZoom()
  }
}
