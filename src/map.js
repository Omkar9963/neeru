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
    draft: { type: 'geojson', data: EMPTY }
  },
  layers: [
    { id: 'space', type: 'background', paint: { 'background-color': '#5f7d8b' } },
    { id: 'photo', type: 'raster', source: 'photo', paint: { 'raster-fade-duration': 160 } },
    { id: 'names', type: 'raster', source: 'names', maxzoom: 15, paint: { 'raster-opacity': 0.85 } },
    { id: 'field-fill', type: 'fill', source: 'field', paint: { 'fill-color': '#1f6fb2', 'fill-opacity': 0 } },
    { id: 'parcel-under', type: 'line', source: 'parcels', paint: { 'line-color': '#2a2530', 'line-opacity': 0.35, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1, 17, 4] } },
    { id: 'parcel-line', type: 'line', source: 'parcels', paint: { 'line-color': '#ffffff', 'line-opacity': 0.85, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.4, 17, 1.6] } },
    { id: 'parcel-number', type: 'symbol', source: 'numbers', minzoom: 13.6, layout: { 'text-field': ['get', 't'], 'text-font': ['Anek Telugu Variable'], 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 12, 18, 17], 'text-padding': 6 }, paint: { 'text-color': '#ffffff', 'text-halo-color': '#2a2530', 'text-halo-width': 1.4 } },
    { id: 'field-line-under', type: 'line', source: 'field', paint: { 'line-color': '#2a2530', 'line-width': 6, 'line-opacity': 0.55 } },
    { id: 'field-line', type: 'line', source: 'field', paint: { 'line-color': '#ffffff', 'line-width': 2.5 } },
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
  map.on('mousemove', (e) => onMove?.([e.lngLat.lng, e.lngLat.lat], e.point)); map.on('mouseout', () => onMove?.(null)); map.on('click', (e) => onMove?.([e.lngLat.lng, e.lngLat.lat], e.point))
  map.on('mousemove', (e) => { if (points?.length && !handles.length) { cursor = [e.lngLat.lng, e.lngLat.lat]; map.getCanvas().style.cursor = near(e) ? 'pointer' : 'crosshair'; show() } })

  const dropHandles = () => { handles.forEach((m) => m.remove()); handles = [] }
  function adjust(ring) { // drag the corners of an existing outline
    points = ring.map((p) => [...p]); cursor = null; dropHandles()
    handles = points.map((p, i) => {
      const d = document.createElement('div'); d.className = 'handle'
      const m = new Marker({ element: d, draggable: true }).setLngLat(p).addTo(map)
      m.on('drag', () => { const q = m.getLngLat(); points[i] = [q.lng, q.lat]; show() })
      return m
    })
    map.getSource('field').setData(EMPTY); show()
  }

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

  return {
    map,
    draw() { stop(); points = []; cursor = null; dropHandles(); setField(null); map.getCanvas().style.cursor = 'crosshair'; show() },
    adjust,
    undo() { if (points && !handles.length) { points.pop(); cursor = null; show() } },
    finish() { const r = points; this.cancel(); return r },
    cancel() { points = null; cursor = null; dropHandles(); map.getCanvas().style.cursor = ''; map.getSource('draft')?.setData(EMPTY) },
    get drawing() { return !!points },
    setField, paint, stop, resize, sharpen,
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

  function setField(ring) { map.getSource('field')?.setData(ring ? poly(ring) : EMPTY); if (!ring) paint(null) }
  // Picture of the pixel values, laid on the exact corners of the pixel grid
  function paint(canvas, coordinates) {
    if (!canvas) { if (map.getLayer('pixels')) map.removeLayer('pixels'); if (map.getSource('pixels')) map.removeSource('pixels'); return }
    const url = canvas.toDataURL(), s = map.getSource('pixels')
    if (s) s.updateImage({ url, coordinates })
    else {
      map.addSource('pixels', { type: 'image', url, coordinates })
      map.addLayer({ id: 'pixels', type: 'raster', source: 'pixels', paint: { 'raster-fade-duration': 0, 'raster-opacity': 0.94 } }, 'field-line-under')
    }
  }
}
