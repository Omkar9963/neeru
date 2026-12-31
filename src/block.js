// The field as a cut block of ground: plants follow the NDVI of their own pixel,
// the cut face shows the water left in the soil, vapour shows today's evaporation.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Vector3, Vector2, Color, Group, Mesh, Points, LineSegments, Sprite, SpriteMaterial,
  Shape, ShapeGeometry, BufferGeometry, InstancedBufferGeometry, InstancedBufferAttribute, BufferAttribute, PlaneGeometry,
  ShaderMaterial, MeshBasicMaterial, DataTexture, CanvasTexture, RGBAFormat, UnsignedByteType, LinearFilter, DoubleSide,
  DynamicDrawUsage, Raycaster, Plane, ColorManagement, LinearSRGBColorSpace
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { inside } from './geo.js'

ColorManagement.enabled = false // colours are used as written

const DEPTH = 2.3, TOP_BAND = 0.17, SUN = new Vector3(-0.55, 0.72, 0.42).normalize()
const SOIL = { // surface, deep
  loam: ['#a4744f', '#7d5337'], sand: ['#cfae82', '#ab8658'], clay: ['#5b4d50', '#40363a']
}
const NOISE = /* glsl */`
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ return noise(p)*.55+noise(p*2.1+7.)*.3+noise(p*4.3+3.)*.15; }`

const seeded = (s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const ease = (x) => 1 - (1 - x) ** 3

export function createBlock(canvas, { still = false, small = false } = {}) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' })
  const full = Math.min(window.devicePixelRatio || 1, small ? 1.6 : 2)
  let kept = 0; try { kept = Number(localStorage.getItem('neeru.ratio')) } catch { /* private window */ }
  let ratio = kept >= 1 && kept < full ? kept : full // what this device managed last time
  renderer.setPixelRatio(ratio)
  renderer.outputColorSpace = LinearSRGBColorSpace
  renderer.setClearColor(0, 0)
  const scene = new Scene(), camera = new PerspectiveCamera(30, 1, 0.1, 120)
  const controls = new OrbitControls(camera, canvas)
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.07, enablePan: false, minPolarAngle: 0.35, maxPolarAngle: 1.42, rotateSpeed: 0.65, zoomSpeed: 0.7 })
  controls.autoRotate = !still; controls.autoRotateSpeed = 0.45
  controls.addEventListener('start', () => { controls.autoRotate = false })

  const U = { // shared by all materials
    uTime: { value: 0 }, uWind: { value: 1.5 }, uGrow: { value: 0 }, uTop: { value: 0.5 }, uRoot: { value: 0.5 }, uWater: { value: 0 },
    uRain: { value: 0 }, uCrop: { value: 0 }, uSoilEt: { value: 0 }, uSun: { value: SUN }, uPx: { value: ratio }
  }
  const now = { uWind: 1.5, uTop: 0.5, uRoot: 0.5, uWater: 0, uRain: 0, uCrop: 0, uSoilEt: 0 } // targets
  let field = null, active = false, frame = 0, last = 0, grown = 0, growing = false, shift = 0, slow = 0, measured = 0
  const world = new Group(); scene.add(world)

  /* ---------- building ---------- */

  function clear() {
    world.traverse((o) => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose() } })
    world.clear(); field?.tex.dispose(); field = null
  }

  function setField(grid, soilKey) {
    clear()
    const { local, x0, y1, cell, w, h } = grid
    const xs = local.map((p) => p[0]), ys = local.map((p) => p[1])
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
    const s = 9 / Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    let ring = local.map(([x, y]) => [(x - cx) * s, (y - cy) * s]) // scene x, north
    const signed = ring.reduce((a, p, i) => { const q = ring[(i + 1) % ring.length]; return a + p[0] * q[1] - q[0] * p[1] }, 0)
    if (signed < 0) ring = ring.reverse()
    const cellOf = (x, n) => {
      const c = Math.floor((x / s + cx - x0) / cell), r = Math.floor((y1 - (n / s + cy)) / cell)
      return Math.max(0, Math.min(h - 1, r)) * w + Math.max(0, Math.min(w - 1, c))
    }
    const tex = new DataTexture(new Uint8Array(w * h * 4), w, h, RGBAFormat, UnsignedByteType)
    tex.magFilter = tex.minFilter = LinearFilter; tex.needsUpdate = true
    field = { grid, ring, s, cx, cy, cellOf, tex, cur: new Float32Array(w * h).fill(0.15), aim: new Float32Array(w * h).fill(0.15) }

    // rows run along the longest side
    let long = 0, dir = 0
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > long) { long = l; dir = Math.atan2(q[1] - p[1], q[0] - p[0]) } })
    const area = Math.abs(signed) / 2
    const count = Math.min(small ? 2600 : 6200, Math.floor(area / 0.0085))
    const row = Math.sqrt((area / count) * 1.7), step = area / count / row
    const [surface, deep] = SOIL[soilKey].map((c) => new Color(c))
    addGround(ring, tex, surface, dir, row, { w, h, cell, x0, y1 })
    addWalls(ring, surface, deep)
    addPlants(ring, count, row, step, dir)
    addVapour(ring); addRain(ring); addShadow(ring)
    frameField()
    grown = still ? 1 : 0; growing = !still; measured = 0; slow = 0
  }

  function addGround(ring, tex, surface, dir, row, g) {
    const geo = new ShapeGeometry(new Shape(ring.map((p) => new Vector2(p[0], p[1]))))
    const p = geo.attributes.position, uv = geo.attributes.uv
    for (let i = 0; i < p.count; i++) uv.setXY(i, ((p.getX(i) / field.s + field.cx - g.x0) / g.cell) / g.w, ((g.y1 - (p.getY(i) / field.s + field.cy)) / g.cell) / g.h)
    geo.rotateX(-Math.PI / 2)
    const m = new ShaderMaterial({
      uniforms: { ...U, uMap: { value: tex }, uSurface: { value: surface }, uRow: { value: new Vector2(-Math.sin(dir), Math.cos(dir)).multiplyScalar((Math.PI * 2) / row) } },
      vertexShader: 'varying vec2 vUv; varying vec3 vP; void main(){ vUv=uv; vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: NOISE + /* glsl */`
        uniform sampler2D uMap; uniform vec3 uSurface; uniform vec2 uRow; uniform float uTop,uWater,uTime,uRain; varying vec2 vUv; varying vec3 vP;
        void main(){
          vec2 q=vec2(vP.x,-vP.z); float n=texture2D(uMap,vUv).r;
          float ridge=sin(dot(q,uRow)); float grit=fbm(q*3.5);
          vec3 c=uSurface*(.86+.24*grit+.07*ridge);
          c=mix(c,c*vec3(.47,.45,.5),smoothstep(.05,.95,uTop));
          c=mix(c,vec3(.16,.3,.15),smoothstep(.22,.7,n)*.72);
          float rip=noise(q*5.+uTime*vec2(.35,.2))*noise(q*9.-uTime*vec2(.2,.4));
          float pool=smoothstep(1.-uWater,1.25-uWater,.55+.45*(1.-ridge)*.5+grit*.3)*step(.01,uWater);
          c=mix(c,vec3(.34,.56,.7)+rip*.5,pool*.8);
          gl_FragColor=vec4(c,1.);
        }`
    })
    world.add(new Mesh(geo, m))
  }

  function addWalls(ring, surface, deep) {
    const pos = [], uv = [], shade = [], idx = []
    let run = 0
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(len / 0.5))
      const nx = (b[1] - a[1]) / len, nn = -(b[0] - a[0]) / len
      const lit = 0.8 + 0.3 * Math.max(-0.7, nx * SUN.x - nn * SUN.z)
      for (let k = 0; k < n; k++) {
        const base = pos.length / 3
        for (const t of [k / n, (k + 1) / n]) for (const d of [0, 1]) {
          pos.push(a[0] + (b[0] - a[0]) * t, -d * DEPTH, -(a[1] + (b[1] - a[1]) * t)); uv.push(run + len * t, d); shade.push(lit)
        }
        idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3)
      }
      run += len
    })
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
    geo.setAttribute('shade', new BufferAttribute(new Float32Array(shade), 1))
    geo.setIndex(idx)
    const m = new ShaderMaterial({
      side: DoubleSide, uniforms: { ...U, uSurface: { value: surface }, uDeep: { value: deep } },
      vertexShader: 'attribute float shade; uniform float uGrow; varying vec2 vUv; varying float vS; void main(){ vUv=uv; vS=shade; vec3 p=position; p.y*=uGrow; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }',
      fragmentShader: NOISE + /* glsl */`
        uniform vec3 uSurface,uDeep; uniform float uTop,uRoot,uTime; varying vec2 vUv; varying float vS;
        void main(){
          float d=vUv.y,u=vUv.x; float n=fbm(vec2(u*1.6,d*5.)); float band=${TOP_BAND.toFixed(2)};
          vec3 c=mix(uSurface,uDeep,smoothstep(band-.04,.75,d+(n-.5)*.25))*(.82+.36*n);
          float stone=smoothstep(.79,.83,noise(vec2(u*4.2,d*9.+3.))); c=mix(c,c*1.35+.05,stone*smoothstep(.25,.6,d)*.6);
          float root=smoothstep(.62,.7,noise(vec2(u*9.+sin(d*14.+u)*.6,d*2.2)))*(1.-smoothstep(band,.75,d)); c=mix(c,vec3(.86,.78,.62),root*.28);
          float wave=sin(u*2.2+uTime*.9)*.006+sin(u*5.1-uTime*1.4)*.004;
          float level=mix(1.02,band+.03,uRoot)+wave; float w=smoothstep(level-.004,level+.004,d);
          vec3 water=mix(vec3(.24,.55,.8),vec3(.07,.26,.5),smoothstep(level,1.05,d))*(.88+.24*n);
          c=mix(c,water,w*.78); c+=vec3(.5,.72,.85)*exp(-abs(d-level)*170.)*step(.001,uRoot)*.55;
          float top=1.-smoothstep(band-.012,band+.002,d); c=mix(c,mix(c*.42,vec3(.12,.34,.58),.55),top*uTop*.9);
          c=mix(c,vec3(.97,.98,.98),(1.-smoothstep(.0,.0045,abs(d-band)))*.55);
          gl_FragColor=vec4(c*vS,1.);
        }`
    })
    world.add(new Mesh(geo, m))
  }

  function scatter(ring, n, rnd) {
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]), lo = [Math.min(...xs), Math.min(...ys)], hi = [Math.max(...xs), Math.max(...ys)], out = []
    for (let tries = 0; out.length < n && tries < n * 60; tries++) { const p = [lo[0] + rnd() * (hi[0] - lo[0]), lo[1] + rnd() * (hi[1] - lo[1])]; if (inside(p, ring)) out.push(p) }
    return out
  }

  function addPlants(ring, count, row, step, dir) {
    const rnd = seeded(7), ca = Math.cos(dir), sa = Math.sin(dir), at = []
    for (let r = -Math.ceil(9 / row); r <= 9 / row; r++) for (let k = -Math.ceil(9 / step); k <= 9 / step; k++) {
      const a = k * step + (rnd() - 0.5) * step * 0.7, b = r * row + (rnd() - 0.5) * row * 0.22
      const p = [a * ca - b * sa, a * sa + b * ca]
      if (inside(p, field.ring) && field.grid.field[field.cellOf(p[0], p[1])]) at.push(p) // plants stand on whole pixels only
    }
    // shuffled, so that a lower instance count thins the field evenly
    for (let i = at.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1));[at[i], at[j]] = [at[j], at[i]] }
    const blades = 6, seg = 3, pos = [], nor = [], idx = []
    for (let b = 0; b < blades; b++) {
      const a = (b / blades) * Math.PI * 2 + b * 0.7, dx = Math.cos(a), dz = Math.sin(a), lean = 0.5 + (b % 3) * 0.22, tall = 1 - (b % 3) * 0.14
      for (let j = 0; j <= seg; j++) {
        const t = j / seg, y = tall * (t - 0.28 * t * t * lean * 1.6), out = lean * t * t * 0.55 + 0.03, wd = 0.085 * (1 - t) ** 0.7 + 0.004
        for (const e of [-1, 1]) { pos.push(dx * out - dz * wd * e, y, dz * out + dx * wd * e); nor.push(-dx * t * 0.8, 1 - t * 0.5, -dz * t * 0.8) }
        if (j < seg) { const o = (b * (seg + 1) + j) * 2; idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3) }
      }
    }
    const geo = new InstancedBufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3)); geo.setIndex(idx)
    const n = at.length, iPos = new Float32Array(n * 4), iRot = new Float32Array(n * 2), cells = new Uint32Array(n)
    at.forEach((p, i) => { const a = rnd() * 6.283; iPos.set([p[0], -p[1], rnd(), 0], i * 4); iRot.set([Math.cos(a), Math.sin(a)], i * 2); cells[i] = field.cellOf(p[0], p[1]) })
    const live = new InstancedBufferAttribute(new Float32Array(n).fill(0.15), 1).setUsage(DynamicDrawUsage)
    geo.setAttribute('iPos', new InstancedBufferAttribute(iPos, 4)); geo.setAttribute('iRot', new InstancedBufferAttribute(iRot, 2)); geo.setAttribute('iN', live)
    geo.instanceCount = n
    const size = Math.max(0.3, Math.min(0.72, Math.sqrt(row * step) * 5.2))
    const m = new ShaderMaterial({
      side: DoubleSide, uniforms: { ...U, uSize: { value: size } },
      vertexShader: /* glsl */`
        attribute vec4 iPos; attribute vec2 iRot; attribute float iN; uniform float uTime,uWind,uGrow,uSize; uniform vec3 uSun; varying vec3 vC; 
        void main(){
          float g=smoothstep(.17,.78,iN), r=iPos.z; float up=clamp(uGrow*1.6-r*.6,0.,1.); up=up*up*(3.-2.*up);
          float h=uSize*mix(.1,1.,g)*(.78+.44*r)*up; vec3 p=position; float y=p.y; p.xz*=uSize*mix(.45,.95,g)*up; p.y*=h;
          p.xz=vec2(p.x*iRot.x-p.z*iRot.y,p.x*iRot.y+p.z*iRot.x);
          float gust=sin(uTime*(.9+uWind*.22)+iPos.x*.8+iPos.y*.55)+.45*sin(uTime*2.6+iPos.x*2.1-iPos.y*1.3+r*3.);
          float bend=gust*(.012+.022*min(uWind,6.))*y*y*h*2.2; p.x+=bend+.02*uWind*y*y*h; p.z+=bend*.4;
          vec3 nn=vec3(normal.x*iRot.x-normal.z*iRot.y,normal.y,normal.x*iRot.y+normal.z*iRot.x);
          float l=.62+.5*max(0.,dot(normalize(nn),uSun));
          vec3 dry=vec3(.74,.62,.33), mid=vec3(.45,.62,.23), lush=vec3(.13,.45,.2);
          vec3 c=mix(dry,mid,smoothstep(.17,.42,iN)); c=mix(c,lush,smoothstep(.42,.78,iN)); c*=.88+.24*r;
          vC=c*l*mix(.42,1.12,y); gl_Position=projectionMatrix*modelViewMatrix*vec4(p+vec3(iPos.x,0.,iPos.y),1.);
        }`,
      fragmentShader: 'varying vec3 vC; void main(){ gl_FragColor=vec4(vC,1.); }'
    })
    const mesh = new Mesh(geo, m); mesh.frustumCulled = false; world.add(mesh)
    Object.assign(field, { plants: geo, live, cells, full: n })
  }

  function addVapour(ring) {
    const rnd = seeded(11), at = scatter(ring, small ? 260 : 460, rnd), geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(at.flatMap((p) => [p[0], 0, -p[1]])), 3))
    geo.setAttribute('r', new BufferAttribute(new Float32Array(at.flatMap(() => [rnd(), rnd(), rnd(), rnd()])), 4))
    const m = new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: U,
      vertexShader: /* glsl */`
        attribute vec4 r; uniform float uTime,uCrop,uSoilEt,uGrow,uPx,uWind; varying float vA; varying vec3 vC;
        void main(){
          float soil=step(.5,r.x), rate=soil>.5?uSoilEt:uCrop; float on=smoothstep(r.y-.02,r.y+.02,rate);
          float t=fract(uTime*(.09+.07*r.z)+r.w); vec3 p=position; p.y=.15+t*3.1; float s=t*(1.2+r.z);
          p.x+=sin(s*4.+r.w*6.)*.12+t*t*uWind*.28; p.z+=cos(s*3.+r.z*6.)*.12;
          vA=on*uGrow*sin(t*3.1416)*.62; vC=soil>.5?vec3(1.,.83,.42):vec3(.93,1.,.95);
          vec4 q=modelViewMatrix*vec4(p,1.); gl_PointSize=uPx*(5.+13.*t)*(16./-q.z); gl_Position=projectionMatrix*q;
        }`,
      fragmentShader: 'varying float vA; varying vec3 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=exp(-d*d*3.2)*(1.-smoothstep(.8,1.,d)); if(vA*a<.01) discard; gl_FragColor=vec4(vC,vA*a); }'
    })
    const p = new Points(geo, m); p.frustumCulled = false; p.renderOrder = 3; world.add(p)
  }

  function addRain(ring) {
    const rnd = seeded(23), at = scatter(ring, small ? 260 : 520, rnd), pos = [], r = []
    at.forEach((p) => { const a = rnd(), b = rnd(); for (const e of [0, 1]) { pos.push(p[0], e, -p[1]); r.push(a, b) } })
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); geo.setAttribute('r', new BufferAttribute(new Float32Array(r), 2))
    const m = new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: U,
      vertexShader: 'attribute vec2 r; uniform float uTime,uRain,uWind; varying float vA; void main(){ float t=fract(uTime*(.85+.3*r.y)+r.x); vec3 p=position; float y=4.3*(1.-t); p.x+=(y-2.)*uWind*.05; p.y=y+position.y*.34; vA=step(r.y,uRain)*(.35+.65*position.y)*step(.0,y); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }',
      fragmentShader: 'varying float vA; void main(){ if(vA<.01) discard; gl_FragColor=vec4(.12,.4,.68,vA*.75); }'
    })
    const rain = new LineSegments(geo, m); rain.frustumCulled = false; rain.renderOrder = 4; world.add(rain)
    // a small cloud that forms on rainy days
    const c = document.createElement('canvas'); c.width = c.height = 128
    const g = c.getContext('2d'), grad = g.createRadialGradient(64, 64, 4, 64, 64, 62)
    grad.addColorStop(0, 'rgba(255,255,255,.95)'); grad.addColorStop(0.5, 'rgba(240,245,248,.55)'); grad.addColorStop(1, 'rgba(226,234,240,0)')
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128)
    const map = new CanvasTexture(c)
    field.cloud = Array.from({ length: 15 }, (_, i) => {
      const s = new Sprite(new SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0, color: i % 3 ? '#ffffff' : '#c9d6de' }))
      const a = rnd() * 6.28, d = rnd() ** 0.6 * 3.1; s.position.set(Math.cos(a) * d, 4.5 + rnd() * 0.55, Math.sin(a) * d * 0.8)
      const k = 2.1 + rnd() * 1.8; s.scale.set(k, k * 0.62, 1); s.userData = { x: s.position.x, p: rnd() * 6 }; s.renderOrder = 5; world.add(s); return s
    })
  }

  function addShadow(ring) {
    const c = document.createElement('canvas'); c.width = c.height = 128
    const g = c.getContext('2d'), grad = g.createRadialGradient(64, 64, 14, 64, 64, 64)
    grad.addColorStop(0, 'rgba(34,46,56,.55)'); grad.addColorStop(0.55, 'rgba(34,46,56,.2)'); grad.addColorStop(1, 'rgba(34,46,56,0)')
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128)
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1])
    const m = new Mesh(new PlaneGeometry((Math.max(...xs) - Math.min(...xs)) * 1.75, (Math.max(...ys) - Math.min(...ys)) * 1.75), new MeshBasicMaterial({ map: new CanvasTexture(c), transparent: true, depthWrite: false }))
    m.rotation.x = -Math.PI / 2; m.position.y = -DEPTH - 0.02; m.renderOrder = -1; world.add(m); field.shadow = m
  }

  /* ---------- camera ---------- */

  function frameField() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, aspect = w / h
    const xs = field.ring.map((p) => p[0]), ys = field.ring.map((p) => p[1])
    const wide = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    const half = Math.tan((camera.fov * Math.PI) / 360)
    const dist = Math.max((wide * 0.56) / (half * aspect), (wide * 0.32 + 2.6) / half) * 1.06
    controls.target.set(0, 0.15, 0); controls.minDistance = dist * 0.4; controls.maxDistance = dist * 1.6
    const dir = new Vector3(0.62, 0.62, 1).normalize()
    camera.position.copy(dir.multiplyScalar(dist)).add(controls.target); controls.update()
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix()
    if (field) frameField()
  }

  /* ---------- day ---------- */

  function setDay(d, gridA, gridB, t, flooded) {
    if (!field) return
    const { grid, aim } = field, mean = Number.isFinite(d.ndvi) ? d.ndvi : 0.15
    for (let i = 0; i < aim.length; i++) {
      const a = gridA ? gridA[i] : mean, b = gridB ? gridB[i] : mean, v = a + (b - a) * t
      aim[i] = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : mean
    }
    now.uWind = Math.min(7, d.wind || 1); now.uTop = d.topSoil; now.uRoot = d.rootZone
    now.uWater = flooded ? 0.9 : d.irrigated ? 0.62 : 0
    now.uRain = d.rain > 0.5 ? Math.min(1, 0.18 + d.rain / 28) : 0
    now.uCrop = Math.min(1, (d.crop || 0) / 6); now.uSoilEt = Math.min(1, (d.soil || 0) / 5)
    shift = 1
    if (still) { Object.keys(now).forEach((k) => { U[k].value = now[k] }); field.cur.set(aim); paint(); U.uGrow.value = 1; render() }
  }
  function paint() {
    const { cur, live, cells, tex } = field, px = tex.image.data
    for (let i = 0; i < cells.length; i++) live.array[i] = cur[cells[i]]
    live.needsUpdate = true
    for (let i = 0; i < cur.length; i++) { px[i * 4] = cur[i] * 255; px[i * 4 + 3] = 255 }
    tex.needsUpdate = true
  }

  /* ---------- loop ---------- */

  const render = () => renderer.render(scene, camera)
  let onFrame = null
  function tick(t) {
    frame = requestAnimationFrame(tick)
    const dt = Math.min(0.05, (t - last) / 1000 || 0.016); last = t
    U.uTime.value += dt
    const k = 1 - Math.exp(-dt * 6)
    for (const n in now) U[n].value += (now[n] - U[n].value) * k
    if (field) {
      if (growing) { grown = Math.min(1, grown + dt / 1.7); if (grown === 1) growing = false }
      U.uGrow.value = ease(grown); field.shadow.material.opacity = U.uGrow.value
      field.shadow.position.y = -DEPTH * U.uGrow.value - 0.02
      if (shift > 0.002) {
        shift *= 1 - k
        for (let i = 0; i < field.cur.length; i++) field.cur[i] += (field.aim[i] - field.cur[i]) * k
        if (shift <= 0.002) field.cur.set(field.aim)
        paint()
      }
      const cloud = U.uRain.value > 0.02 ? Math.min(0.9, 0.35 + U.uRain.value) * Math.min(1, U.uRain.value * 12) : 0
      for (const s of field.cloud) { s.visible = cloud > 0; s.material.opacity = cloud; s.position.x = s.userData.x + Math.sin(U.uTime.value * 0.18 + s.userData.p) * 0.35 }
      adapt(dt)
    }
    controls.update(); render(); onFrame?.()
  }
  // If the device cannot keep up, lower the resolution first, then thin the plants
  function adapt(dt) {
    if (++measured < 100 || dt >= 0.05) return
    slow = slow * 0.95 + dt * 0.05
    if (measured % 45 || slow < 0.0235) return
    if (ratio > 1.05) { ratio = Math.max(1, ratio * 0.75); try { localStorage.setItem('neeru.ratio', ratio) } catch { /* private window */ } renderer.setPixelRatio(ratio); U.uPx.value = ratio; const c = camera.position.clone(); resizeOnly(); camera.position.copy(c) }
    else if (field.plants.instanceCount > field.full * 0.35) field.plants.instanceCount = Math.floor(field.plants.instanceCount * 0.75)
    slow = 0.016
  }
  const resizeOnly = () => renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)

  function setActive(on) {
    if (on === active) return
    active = on
    if (on && !still) { last = performance.now(); frame = requestAnimationFrame(tick) } else cancelAnimationFrame(frame)
    if (on && still) { controls.addEventListener('change', stillChange); render() } else controls.removeEventListener('change', stillChange)
  }
  const stillChange = () => { render(); onFrame?.() }
  document.addEventListener('visibilitychange', () => { if (!active || still) return; cancelAnimationFrame(frame); if (!document.hidden) { last = performance.now(); frame = requestAnimationFrame(tick) } })

  /* ---------- reading positions ---------- */

  const v = new Vector3(), ray = new Raycaster(), flat = new Plane(new Vector3(0, 1, 0), 0)
  // Screen position of the block corner furthest right, at a share of the depth
  function cornerAt(depth) {
    if (!field) return null
    let best = null
    for (const p of field.ring) {
      v.set(p[0], -depth * DEPTH * U.uGrow.value, -p[1]).project(camera)
      const x = (v.x * 0.5 + 0.5) * canvas.clientWidth, y = (-v.y * 0.5 + 0.5) * canvas.clientHeight
      if (!best || x > best[0]) best = [x, y]
    }
    return best
  }
  function pixelAt(x, y) {
    if (!field) return null
    ray.setFromCamera(new Vector2((x / canvas.clientWidth) * 2 - 1, 1 - (y / canvas.clientHeight) * 2), camera)
    if (!ray.ray.intersectPlane(flat, v) || !inside([v.x, -v.z], field.ring)) return null
    const i = field.cellOf(v.x, -v.z)
    return field.cur[i]
  }

  return {
    ready: () => renderer.compileAsync(scene, camera), // shaders are built before the field is shown
    setField, setDay, setActive, resize, cornerAt, pixelAt,
    regrow() { if (!still) { grown = 0; growing = true } },
    set onFrame(f) { onFrame = f },
    picture(w, h) { // drawn once at its own size, then the screen size comes back
      const at = camera.position.clone(), old = renderer.getPixelRatio()
      renderer.setPixelRatio(1); renderer.setSize(w, h, false); U.uPx.value = h / Math.max(1, canvas.clientHeight)
      camera.aspect = w / h; camera.updateProjectionMatrix(); render(); const url = canvas.toDataURL('image/png')
      renderer.setPixelRatio(old); U.uPx.value = old; renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
      camera.aspect = canvas.clientWidth / canvas.clientHeight; camera.updateProjectionMatrix(); camera.position.copy(at); render(); return url
    },
    stats: () => ({ ratio, plants: field?.plants.instanceCount, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles })
  }
}
export { TOP_BAND }
