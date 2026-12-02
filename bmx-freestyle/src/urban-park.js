// URBAN LOW-POLY PLAZA — "Barrio BMX"
// Golden-hour street plaza: closed street, raised plaza with stairs, euro gap, DIY spot under a
// highway overpass, concrete bank wall, loading-dock quarter pipe, ledges, rails and a city skyline.
// Every rideable/solid piece gets an invisible box collider (main.js SDF system); all visual
// geometry is flat-shaded, vertex-coloured and merged per material to keep draw calls low.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/addons/utils/BufferGeometryUtils.js';

const C = {
  asphalt: 0x383c44, asphaltDark: 0x2a2d33, concrete: 0xaaa295, concreteB: 0x968f83, concreteDark: 0x78726a,
  plazaWarm: 0xbfa98a, granite: 0x565d68, terracotta: 0xc0583f, mustard: 0xd9a63a, cobalt: 0x3f6fc0, sage: 0x6f9a86, curb: 0xd9d3c7, white: 0xf2eee5, yellow: 0xf5c02e,
  red: 0xe0483a, orange: 0xff7a1f, teal: 0x2fa6a0, blue: 0x3d6fd1, purple: 0x7a4fc9,
  steel: 0xb7bfc7, steelDark: 0x424850, wood: 0xb5773d, woodDark: 0x7a4c27,
  trunk: 0x6b4a33, leafA: 0x5aa34a, leafB: 0x3f8a43, leafC: 0x86c454, grass: 0x5f9c46, soil: 0x4a3a2c,
  glassDark: 0x2a3a50, windowWarm: 0xffd59a, windowCool: 0xc4e4ff, rubber: 0x1d1f23,
};
const BUILDING_COLORS = [0xb5654a, 0xc98b5e, 0xdcc9a8, 0x8c9aa3, 0x6f8f8a, 0xa45a52, 0xe3d4ba, 0x7d6b8f, 0x5f7f9c, 0xc7a46b, 0x9c4f43];
const CAR_COLORS = [0xd94436, 0x2f9c95, 0xf2c12e, 0xeeeeee, 0x3b62c4, 0x2b2d31];

let seed = 20261025;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const rr = (a, b) => a + (b - a) * rnd();
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const shade = (hex, f) => new THREE.Color(hex).multiplyScalar(f).getHex();

const _col = new THREE.Color();
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

// ---------- geometry helpers ----------
function xf(geo, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) {
  _e.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_e);
  return geo.applyMatrix4(_m4.compose(_v.set(x, y, z), _q, _one));
}
const bx = (w, h, d, x = 0, y0 = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y0 + h / 2, z);
const cyl = (rt, rb, h, seg, x = 0, y0 = 0, z = 0) => new THREE.CylinderGeometry(rt, rb, h, seg, 1).translate(x, y0 + h / 2, z);
const flat = (w, d, x, y, z, ry = 0) => xf(new THREE.PlaneGeometry(w, d), x, y, z, ry, -Math.PI / 2);

function beam(a, b, r, seg = 6) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const geo = new THREE.CylinderGeometry(r, r, dir.length(), seg, 1);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  return geo.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}

// Profile polygon in local XY, extruded along Z (centred)
function prism(pts, width) {
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, -width / 2);
}

// Flat per-face vertex colours with a little jitter = classic faceted low-poly look
function paint(geo, hex, jitter = 0.04, per = 6) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  const base = new THREE.Color(hex);
  for (let i = 0; i < n; i += per) {
    _col.copy(base).multiplyScalar(1 + (rnd() * 2 - 1) * jitter);
    for (let k = i; k < Math.min(n, i + per); k++) _col.toArray(arr, k * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

class Batch {
  constructor() { this.buckets = new Map(); }
  add(geo, mat, cast) {
    const key = mat.uuid + (cast ? '|c' : '|n');
    if (!this.buckets.has(key)) this.buckets.set(key, { mat, cast, geos: [] });
    this.buckets.get(key).geos.push(geo);
  }
  flush(parent) {
    for (const b of this.buckets.values()) {
      const mesh = new THREE.Mesh(mergeGeometries(b.geos, false), b.mat);
      b.geos.forEach((g) => g.dispose());
      mesh.castShadow = b.cast;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
    }
    this.buckets.clear();
  }
}

// ---------- canvas textures ----------
function graffitiTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1024;
  const c = cv.getContext('2d');
  const pieces = [
    { text: 'BMX', fill: ['#ffe14a', '#ff7a1f'], out: '#1b1b2f', back: '#3dd6c6' },
    { text: 'BARRIO', fill: ['#ff6fb0', '#a23cff'], out: '#141414', back: '#ffd23f' },
    { text: 'RIDE', fill: ['#7cf08a', '#1fa2ff'], out: '#101820', back: '#ff4f3a' },
    { text: 'CALLE 21', fill: ['#ffffff', '#9fd8ff'], out: '#1d1d1d', back: '#8a5cff' },
  ];
  pieces.forEach((p, i) => {
    c.save();
    c.translate(0, i * 256);
    c.beginPath();
    c.rect(0, 0, 1024, 256);
    c.clip();
    // faceted shard backdrop
    c.fillStyle = p.back;
    c.beginPath();
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      c.lineTo(512 + Math.cos(a) * rr(400, 490), 128 + Math.sin(a) * rr(78, 118));
    }
    c.closePath();
    c.fill();
    c.fillStyle = 'rgba(0,0,0,0.16)';
    c.beginPath();
    c.moveTo(80, 200); c.lineTo(980, 150); c.lineTo(900, 230); c.lineTo(160, 238);
    c.fill();
    let size = 190;
    c.font = `900 ${size}px "Arial Black", Impact, "Helvetica Neue", sans-serif`;
    size *= Math.min(1, 860 / c.measureText(p.text).width);
    c.font = `900 ${size}px "Arial Black", Impact, "Helvetica Neue", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let d = 16; d > 0; d -= 2) { c.fillStyle = p.out; c.fillText(p.text, 512 + d, 132 + d); }
    c.lineJoin = 'round';
    c.lineWidth = 20;
    c.strokeStyle = p.out;
    c.strokeText(p.text, 512, 132);
    const grad = c.createLinearGradient(0, 132 - size * 0.4, 0, 132 + size * 0.4);
    grad.addColorStop(0, p.fill[0]);
    grad.addColorStop(1, p.fill[1]);
    c.fillStyle = grad;
    c.fillText(p.text, 512, 132);
    c.fillStyle = p.fill[1];
    for (let k = 0; k < 9; k++) {
      const x = rr(260, 760), len = rr(14, 46);
      c.fillRect(x, 170, 7, len);
      c.beginPath(); c.arc(x + 3.5, 170 + len, 5, 0, Math.PI * 2); c.fill();
    }
    c.fillStyle = '#ffffff';
    for (let k = 0; k < 6; k++) {
      const x = rr(120, 900), y = rr(40, 210), s = rr(6, 14);
      c.beginPath();
      c.moveTo(x, y - s * 2); c.lineTo(x + s * 0.5, y); c.lineTo(x, y + s * 2); c.lineTo(x - s * 0.5, y);
      c.closePath(); c.fill();
      c.beginPath();
      c.moveTo(x - s * 2, y); c.lineTo(x, y + s * 0.5); c.lineTo(x + s * 2, y); c.lineTo(x, y - s * 0.5);
      c.closePath(); c.fill();
    }
    c.restore();
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function billboardTexture() {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 448;
  const c = cv.getContext('2d');
  const g = c.createLinearGradient(0, 0, 1024, 448);
  g.addColorStop(0, '#1c2347'); g.addColorStop(1, '#3a1f4f');
  c.fillStyle = g; c.fillRect(0, 0, 1024, 448);
  c.fillStyle = '#ff7a1f';
  c.beginPath(); c.moveTo(640, 0); c.lineTo(1024, 0); c.lineTo(1024, 448); c.lineTo(500, 448); c.fill();
  c.fillStyle = '#ffd23f';
  c.beginPath(); c.moveTo(760, 0); c.lineTo(1024, 0); c.lineTo(1024, 448); c.lineTo(660, 448); c.fill();
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.fillStyle = '#ffffff';
  c.font = '900 210px "Arial Black", Impact, sans-serif';
  c.fillText('BMX', 56, 250);
  c.fillStyle = '#ffd23f';
  c.font = '900 92px "Arial Black", Impact, sans-serif';
  c.fillText('CITY', 64, 350);
  c.fillStyle = 'rgba(255,255,255,0.85)';
  c.font = '700 34px "Helvetica Neue", Arial, sans-serif';
  c.fillText('PLAZA · CALLE · BARRIO', 66, 404);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function chainLinkTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.fillStyle = '#000'; c.fillRect(0, 0, 64, 64);
  c.strokeStyle = '#fff'; c.lineWidth = 4;
  c.beginPath();
  c.moveTo(0, 0); c.lineTo(64, 64);
  c.moveTo(64, 0); c.lineTo(0, 64);
  c.stroke();
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// ---------- sky dome + low-poly clouds (follows the camera, never fogged) ----------
function buildSky(scene) {
  const stops = [[-1, '#c98c78'], [0, '#ffc28c'], [0.1, '#f6ab98'], [0.28, '#b89ec6'], [0.55, '#7189c2'], [1, '#2e4c86']]
    .map(([t, hex]) => [t, new THREE.Color(hex)]);
  const sky = new THREE.SphereGeometry(100, 28, 16).toNonIndexed();
  sky.deleteAttribute('uv');
  const pos = sky.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / 100;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [t0, c0] = stops[k], [t1, c1] = stops[k + 1];
    _col.lerpColors(c0, c1, THREE.MathUtils.clamp((t - t0) / (t1 - t0), 0, 1)).toArray(col, i * 3);
  }
  sky.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const geos = [sky];
  const top = new THREE.Color('#fff3ea'), mid = new THREE.Color('#ffd2bd'), bot = new THREE.Color('#e69588');
  for (let k = 0; k < 11; k++) {
    const a = (k / 11) * Math.PI * 2 + rr(-0.2, 0.2);
    const cx = Math.cos(a) * 84, cz = Math.sin(a) * 84, cy = rr(16, 34);
    for (let p = 0; p < 4; p++) {
      const r = rr(4, 8);
      const g = new THREE.IcosahedronGeometry(r, 0);
      g.scale(1.25, 0.5, 0.8);
      g.rotateY(-a + Math.PI / 2);
      const off = (p - 1.5) * r * 1.1;
      g.translate(cx - Math.sin(a) * off, cy + rr(-1, 1.5), cz + Math.cos(a) * off);
      g.deleteAttribute('uv');
      const n = g.attributes.normal, gc = new Float32Array(n.count * 3);
      for (let i = 0; i < n.count; i += 3) {
        const ny = (n.getY(i) + n.getY(i + 1) + n.getY(i + 2)) / 3;
        _col.copy(ny > 0.3 ? top : ny > -0.3 ? mid : bot);
        for (let j = 0; j < 3; j++) _col.toArray(gc, (i + j) * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(gc, 3));
      geos.push(g);
    }
  }
  const mesh = new THREE.Mesh(mergeGeometries(geos, false),
    new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide, depthWrite: false }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.onBeforeRender = (r, s, cam) => {
    mesh.position.setFromMatrixPosition(cam.matrixWorld);
    mesh.updateMatrixWorld();
  };
  scene.add(mesh);
}

// ============================================================================
export function buildUrbanPark({ renderer, scene, world, sun, makeCollider, registerGrindRail, boostPads, cones, kickers, barriers }) {
  seed = 20261025;
  const batch = new Batch();
  const M = {
    lp: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.88, metalness: 0.02 }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.36, metalness: 0.75 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
  };
  const colMat = new THREE.MeshBasicMaterial();
  const graffitiMat = new THREE.MeshStandardMaterial({
    map: graffitiTexture(), alphaTest: 0.5, roughness: 0.92,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });

  // --- atmosphere: golden hour (punchier contrast than the global AgX look) ---
  buildSky(scene);
  if (renderer) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
  }
  scene.environmentIntensity = 0.45;
  scene.background = new THREE.Color('#f2b28c');
  scene.fog = new THREE.FogExp2(0xe9ac8a, 0.0105);
  const hemi = scene.children.find((o) => o.isHemisphereLight);
  if (hemi) { hemi.color.set(0xbcd2ff); hemi.groundColor.set(0x6a5040); hemi.intensity = 0.8; }
  sun.color.set(0xffc58e);
  sun.intensity = 3.6;

  // --- visual helpers ---
  function vis(g, geo, hex, { mat = M.lp, cast = true, jitter = 0.04, per = 6 } = {}) {
    const pg = paint(geo, hex, jitter, per);
    if (g) { g.updateMatrix(); pg.applyMatrix4(g.matrix); }
    batch.add(pg, mat, cast);
  }
  const glow = (g, geo, hex) => vis(g, geo, hex, { mat: M.glow, cast: false, jitter: 0.06 });
  const metal = (g, geo, hex = C.steel, cast = true) => vis(g, geo, hex, { mat: M.metal, cast, jitter: 0.03 });

  // strip 0..3 of the graffiti atlas on a plane facing +Z rotated by ry
  function graffiti(x, y, z, ry, w, h, strip, roll = 0) {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (strip + 1) / 4 + uv.getY(i) / 4);
    g.rotateZ(roll);
    batch.add(xf(g, x, y, z, ry), graffitiMat, false);
  }

  // --- collider helpers (invisible boxes; visuals are batched separately) ---
  function group(x, z, ry = 0) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    g.updateMatrixWorld(true);
    return g;
  }
  function colBox(g, w, h, d, x, y0, z, ry = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), colMat);
    m.position.set(x, y0 + h / 2, z);
    m.rotation.y = ry;
    m.visible = false;
    g.add(m);
    return m;
  }
  // Rideable slab whose top surface runs from (x0,y0) to (x1,y1) along local X (x0 < x1).
  // Thick on purpose: sampleTerrainSurfaceAt probes in coarse vertical steps and must land inside.
  // ext0/ext1 prolong the slab along its own slope (used under the joints of concave curves).
  function colSlab(g, x0, y0, x1, y1, width, { z = 0, ry = 0, thick = 0.9, ext0 = 0, ext1 = 0 } = {}) {
    const a = Math.atan2(y1 - y0, x1 - x0), ca = Math.cos(a), sa = Math.sin(a);
    x0 -= ext0 * ca; y0 -= ext0 * sa; x1 += ext1 * ca; y1 += ext1 * sa;
    const dx = x1 - x0, dy = y1 - y0;
    const m = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(dx, dy) + 0.02, thick, width), colMat);
    m.rotation.z = a;
    m.position.set((x0 + x1) / 2 + Math.sin(a) * thick / 2, (y0 + y1) / 2 - Math.cos(a) * thick / 2, 0);
    m.visible = false;
    const holder = new THREE.Group();
    holder.position.z = z;
    holder.rotation.y = ry;
    holder.add(m);
    g.add(holder);
    return m;
  }
  function commit(g, kind, list) {
    world.add(g);
    g.updateMatrixWorld(true);
    makeCollider(g, kind);
    if (list) list.push(g);
    return g;
  }
  function rail(g, lx0, lz0, lx1, lz1, y, label) {
    g.updateMatrixWorld(true);
    const a = g.localToWorld(new THREE.Vector3(lx0, 0, lz0));
    const b = g.localToWorld(new THREE.Vector3(lx1, 0, lz1));
    registerGrindRail(a.x, a.z, b.x, b.z, y, 0.055, label);
  }
  const solid = (x, z, w, h, d, ry = 0, y0 = 0) => {
    const g = group(x, z, ry);
    colBox(g, w, h, d, 0, y0, 0);
    return commit(g, 'block', barriers);
  };

  // ======================= GROUND =======================
  vis(null, flat(240, 200, 10, 0, 0), C.asphalt, { cast: false, jitter: 0.0 });

  // Plaza: 4m poured-concrete tiles with dark joints (instanced, per-tile tint)
  {
    const nx = 20, nz = 6, tx = 4.08, tz = 4.0, x0 = -30.8, z0 = -12;
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const tiles = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0 }), nx * nz);
    const base = new THREE.Color(C.concrete), warm = new THREE.Color(C.plazaWarm);
    let n = 0;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const x = x0 + tx * (i + 0.5), z = z0 + tz * (j + 0.5);
        _m4.compose(_v.set(x, 0.012, z), _q.identity(), new THREE.Vector3(tx - 0.07, 1, tz - 0.07));
        tiles.setMatrixAt(n, _m4);
        _col.copy((j === 2 || j === 3) && i % 3 === 1 ? warm : base).multiplyScalar(rr(0.92, 1.06));
        if (x > -17.5 && x < -6.5) _col.multiplyScalar(0.84);
        tiles.setColorAt(n++, _col);
      }
    }
    tiles.receiveShadow = true;
    world.add(tiles);
  }
  // Red/white painted curb edges where the plaza meets the street
  for (const z of [-12.1, 12.1]) {
    for (let i = 0, x = -30.8; x < 50.8; x += 1.2, i++) {
      vis(null, flat(1.2, 0.26, x + 0.6, 0.02, z), i % 2 ? C.red : C.white, { cast: false, jitter: 0.03 });
    }
  }
  // North closed street: edge lines, dashed centre line, zebra crossing
  for (const z of [-12.7, -20.7]) vis(null, flat(82, 0.14, 10, 0.016, z), C.white, { cast: false, jitter: 0 });
  for (let x = -30; x < 50; x += 5) vis(null, flat(2.6, 0.16, x + 1.3, 0.016, -16.7), C.yellow, { cast: false, jitter: 0.02 });
  for (let z = -13.3; z > -20.4; z -= 0.95) vis(null, flat(3.2, 0.5, 5.5, 0.018, z), C.white, { cast: false, jitter: 0.03 });
  // South street: parking bays
  vis(null, flat(82, 0.14, 10, 0.016, 13.0), C.white, { cast: false, jitter: 0 });
  for (const [a, b] of [[-28, -3], [17, 41]]) {
    for (let x = a; x <= b; x += 2.8) vis(null, flat(0.12, 5.0, x, 0.016, 15.5), C.white, { cast: false, jitter: 0 });
  }
  // Manhole covers & oil stains
  for (const [x, z] of [[-2, -16.7], [22, -16.7], [12, 17.5], [-18, 3], [34, -2]]) {
    vis(null, xf(new THREE.CircleGeometry(0.42, 8).rotateX(-Math.PI / 2), x, 0.022, z), C.steelDark, { cast: false, per: 3, jitter: 0.08 });
  }
  for (const [x, z, r] of [[-12, -3, 1.2], [-10.5, 5, 0.8], [24, 15, 1.0], [-1, 14.6, 0.9], [40, -17, 1.1]]) {
    vis(null, xf(new THREE.CircleGeometry(r, 7).rotateX(-Math.PI / 2), x, 0.019, z, rr(0, 3)), shade(C.asphaltDark, 0.85), { cast: false, per: 3, jitter: 0.1 });
  }
  // Raised sidewalks outside the fence
  for (const z of [-24.6, 24.6]) {
    vis(null, bx(170, 0.14, 5.0, 10, 0, z), C.curb, { cast: false, jitter: 0.02 });
  }
  vis(null, bx(5.0, 0.14, 44, 53.6, 0, 0), C.curb, { cast: false, jitter: 0.02 });

  // ======================= BOOST STRIPS (painted neon chevrons) =======================
  function boost(x, z, ry) {
    const g = group(x, z, ry);
    vis(g, flat(2.8, 2.1, 0, 0.02, 0), C.asphaltDark, { cast: false, jitter: 0 });
    for (const off of [-0.8, 0, 0.8]) {
      const sh = new THREE.Shape([[-0.3, 0.75], [0.12, 0.75], [0.6, 0], [0.12, -0.75], [-0.3, -0.75], [0.18, 0]]
        .map(([a, b]) => new THREE.Vector2(a, b)));
      glow(g, new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2).translate(off, 0.026, 0), C.yellow);
    }
    boostPads.push({ x, z, hx: 1.8, hz: 1.45, dirX: Math.cos(ry), dirZ: -Math.sin(ry) });
  }
  boost(4.6, 0, 0);
  boost(39.6, -4.5, Math.PI);
  boost(-17.6, 0, Math.PI);
  boost(-6, -16.7, 0);

  // ======================= MAIN LINE (z = 0) =======================
  // 1. Euro gap: concrete launch bank -> grass gap -> landing bank
  {
    const w = 3.6, h = 0.9;
    const g = group(9.6, 0);
    colSlab(g, 0, 0, 3.2, h, w);
    colSlab(g, 5.6, h, 9.0, 0, w);
    commit(g, 'kicker', kickers);
    const back = group(9.6, 0);
    colBox(back, 0.1, 0.55, w, 3.15, 0, 0);
    colBox(back, 0.1, 0.55, w, 5.65, 0, 0);
    commit(back, 'block', barriers);
    vis(g, prism([[0, 0], [3.2, h], [3.2, 0]], w), C.terracotta);
    vis(g, prism([[5.6, 0], [5.6, h], [9.0, 0]], w), C.terracotta);
    vis(g, bx(0.12, 0.05, w, 3.14, h - 0.04, 0), C.yellow);
    metal(g, bx(0.1, 0.06, w + 0.02, 5.65, h - 0.05, 0));
    vis(g, flat(2.4, w, 4.4, 0.03, 0), C.grass, { cast: false, jitter: 0.1, per: 3 });
    for (let k = 0; k < 7; k++) {
      const geo = new THREE.IcosahedronGeometry(rr(0.14, 0.24), 0).scale(1, 0.6, 1).translate(rr(3.5, 5.3), 0.05, rr(-1.5, 1.5));
      vis(g, geo, pick([C.leafA, C.leafC, 0xf0a0c0, 0xffd34d]), { per: 3, jitter: 0.12 });
    }
  }

  // 2. Raised granite plaza: bank up -> deck with grindable edges -> 5-step stair set down
  {
    const w = 8, h = 0.95;
    const g = group(24.6, 0);
    colSlab(g, 0, 0, 2.6, h, w);
    colBox(g, 4.8, h, w, 5.0, 0, 0);
    colSlab(g, 7.4, h, 10.0, 0, w);
    commit(g, 'kicker', kickers);
    const sides = group(24.6, 0);
    for (const s of [-1, 1]) colBox(sides, 4.8, h, 0.1, 5.0, 0, s * 4.05);
    commit(sides, 'block', barriers);
    for (const s of [-1, 1]) rail(g, 2.6, s * 3.92, 7.4, s * 3.92, h, 'LEDGE GRIND!');

    vis(g, prism([[0, 0], [2.6, h], [2.6, 0]], w), C.concreteB);
    vis(g, bx(4.8, h, w - 0.7, 5.0, 0, 0), C.plazaWarm);
    for (const s of [-1, 1]) {
      vis(g, bx(4.8, h, 0.35, 5.0, 0, s * (w / 2 - 0.175)), C.granite);
      metal(g, bx(4.8, 0.04, 0.05, 5.0, h - 0.035, s * (w / 2 - 0.02)));
    }
    for (let i = 0; i < 4; i++) {
      const top = h - 0.19 * (i + 1);
      vis(g, bx(0.52, top, w, 7.66 + 0.52 * i, 0, 0), i % 2 ? C.granite : shade(C.granite, 1.18));
    }
    for (const s of [-1, 1]) {
      const z = s * 3.6;
      const a = new THREE.Vector3(7.25, h + 0.85, z), b = new THREE.Vector3(10.1, 0.85, z);
      metal(g, beam(a, b, 0.035));
      metal(g, beam(new THREE.Vector3(7.25, h, z), a, 0.03));
      metal(g, beam(new THREE.Vector3(10.1, 0, z), b, 0.03));
    }
  }

  // 3. Loading-dock quarter pipe (curved low-poly transition) + dock deck + coping
  {
    // deck runs to x=51.2: past the bike's reach at the x<=50.2 play clamp, so airs off the lip land safely
    const w = 16, R = 4.2, maxA = THREE.MathUtils.degToRad(46), seg = 5, deckEnd = 7.2;
    const pts = [];
    for (let i = 0; i <= seg; i++) {
      const a = (maxA * i) / seg;
      pts.push([R * Math.sin(a), R * (1 - Math.cos(a))]);
    }
    const [lipX, h] = pts[seg];
    const g = group(44, 0);
    for (let i = 0; i < seg; i++) {
      colSlab(g, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], w, { ext0: i > 0 ? 0.35 : 0, ext1: i < seg - 1 ? 0.35 : 0 });
    }
    colBox(g, deckEnd - lipX, h, w, (lipX + deckEnd) / 2, 0, 0);
    commit(g, 'kicker', kickers);
    const sides = group(44, 0);
    for (const s of [-1, 1]) colBox(sides, deckEnd - lipX, h, 0.1, (lipX + deckEnd) / 2, 0, s * (w / 2 + 0.05));
    colBox(sides, 1.2, 0.55, 1.0, 6.2, h, -6.9);
    colBox(sides, 1.2, 0.85, 1.0, 6.2, h, 6.9);
    commit(sides, 'block', barriers);
    rail(g, lipX, -w / 2, lipX, w / 2, h, 'COPING GRIND!');

    vis(g, prism([...pts, [deckEnd, h], [deckEnd, 0]], w), C.concrete);
    metal(g, xf(new THREE.CylinderGeometry(0.06, 0.06, w, 8).rotateX(Math.PI / 2), lipX, h, 0));
    vis(g, flat(0.14, w, lipX + 0.3, h + 0.012, 0), C.yellow, { cast: false });
    for (const s of [-1, 1]) vis(g, bx(deckEnd - lipX, h + 0.02, 0.25, (lipX + deckEnd) / 2, 0, s * (w / 2 - 0.12)), C.concreteDark);
    // pallets & crates on the dock
    for (const [z, tall] of [[-6.9, false], [6.9, true]]) {
      for (let k = 0; k < 3; k++) vis(g, bx(1.2, 0.05, 1.0, 6.2, h + 0.05 + k * 0.14, z), C.woodDark);
      for (let k = 0; k < 3; k++) vis(g, bx(1.2, 0.05, 0.12, 6.2, h + k * 0.14, z + (k - 1) * 0.44), C.wood);
      vis(g, bx(0.9, tall ? 0.42 : 0.12, 0.8, 6.2, h + 0.43, z), tall ? 0x9a6a3a : C.woodDark);
    }
  }

  // ======================= NORTH SIDE =======================
  // Long granite ledge with steel edges
  {
    const g = group(0, -6.5);
    colBox(g, 8, 0.45, 0.7, 0, 0, 0);
    commit(g, 'rail');
    for (const s of [-1, 1]) {
      rail(g, -4, s * 0.33, 4, s * 0.33, 0.45, 'LEDGE GRIND!');
      metal(g, bx(8, 0.04, 0.05, 0, 0.415, s * 0.33));
    }
    vis(g, bx(8, 0.45, 0.66, 0, 0, 0), C.granite);
    vis(g, bx(8.1, 0.06, 0.8, 0, 0, 0), C.concreteDark, { cast: false });
  }
  // Red flatbar
  {
    const g = group(11.5, -7);
    colBox(g, 7, 0.07, 0.07, 0, 0.38, 0);
    for (const x of [-3.1, 0, 3.1]) colBox(g, 0.07, 0.38, 0.07, x, 0, 0);
    commit(g, 'rail');
    rail(g, -3.5, 0, 3.5, 0, 0.42, 'RAIL GRIND!');
    vis(g, bx(7, 0.07, 0.07, 0, 0.38, 0), C.red, { jitter: 0.02 });
    for (const x of [-3.1, 0, 3.1]) {
      vis(g, bx(0.07, 0.38, 0.07, x, 0, 0), C.red, { jitter: 0.02 });
      metal(g, bx(0.26, 0.02, 0.26, x, 0, 0), C.steelDark);
    }
  }
  // Concrete hip pyramid
  {
    const top = 1.2, run = 1.8, h = 0.7;
    const g = group(21, -8.2);
    colBox(g, top * 2, h, top * 2, 0, 0, 0);
    for (let k = 0; k < 4; k++) colSlab(g, top, h, top + run, 0, top * 2 + 0.5, { ry: (k * Math.PI) / 2 });
    commit(g, 'kicker', kickers);
    vis(g, xf(new THREE.CylinderGeometry(top * Math.SQRT2, (top + run) * Math.SQRT2, h, 4, 1, false), 0, h / 2, 0, Math.PI / 4), C.mustard, { per: 3 });
    metal(g, bx(top * 2, 0.04, 0.05, 0, h - 0.03, top));
    metal(g, bx(top * 2, 0.04, 0.05, 0, h - 0.03, -top));
  }
  // Wooden bench (grindable)
  {
    const g = group(35.2, -8.6);
    colBox(g, 3.4, 0.5, 0.5, 0, 0, 0);
    commit(g, 'rail');
    rail(g, -1.7, 0, 1.7, 0, 0.5, 'BENCH GRIND!');
    for (let k = 0; k < 4; k++) vis(g, bx(3.4, 0.06, 0.11, 0, 0.44, -0.18 + k * 0.12), k % 2 ? C.wood : shade(C.wood, 0.9));
    for (const x of [-1.4, 1.4]) vis(g, bx(0.3, 0.44, 0.48, x, 0, 0), C.concreteDark);
  }

  // ======================= SOUTH SIDE =======================
  // Concrete spine with coping
  {
    const w = 4, h = 0.8, run = 2.2;
    const g = group(6, 8);
    colSlab(g, -run, 0, 0, h, w);
    colSlab(g, 0, h, run, 0, w);
    commit(g, 'kicker', kickers);
    vis(g, prism([[-run, 0], [0, h], [run, 0]], w), C.cobalt);
    metal(g, xf(new THREE.CylinderGeometry(0.055, 0.055, w, 8).rotateX(Math.PI / 2), 0, h, 0));
  }
  // Granite manual pad with kick wedges
  {
    const w = 2.2, h = 0.32;
    const g = group(17, 8.5);
    colBox(g, 6, h, w, 0, 0, 0);
    colSlab(g, -4, 0, -3, h, w);
    colSlab(g, 3, h, 4, 0, w);
    commit(g, 'kicker', kickers);
    for (const s of [-1, 1]) {
      rail(g, -3, s * 1.06, 3, s * 1.06, h, 'LEDGE GRIND!');
      metal(g, bx(6, 0.035, 0.05, 0, h - 0.03, s * 1.08));
    }
    vis(g, bx(6, h, w, 0, 0, 0), C.granite);
    vis(g, prism([[-4, 0], [-3, h], [-3, 0]], w), C.sage);
    vis(g, prism([[3, 0], [3, h], [4, 0]], w), C.sage);
  }
  // Jersey barriers
  for (const [x, z, ry, hex] of [[25.5, 9.2, 0.25, C.concreteB], [28.6, 6.8, -0.2, C.orange], [-19.5, -4.2, 1.45, C.concreteB], [-4.5, 4.6, 0, C.white]]) {
    solid(x, z, 0.6, 0.8, 2.0, ry);
    const g = group(x, z, ry);
    const prof = [[-0.3, 0], [0.3, 0], [0.26, 0.08], [0.1, 0.28], [0.08, 0.8], [-0.08, 0.8], [-0.1, 0.28], [-0.26, 0.08]];
    vis(g, prism(prof, 2.0), hex, { per: 3 });
    if (hex === C.orange) vis(g, bx(0.2, 0.12, 2.02, 0, 0.55, 0), C.white);
  }

  // ======================= PLANTERS, TREES, PROPS =======================
  function tree(x, z, y0 = 0, s = 1) {
    vis(null, cyl(0.09 * s, 0.15 * s, 1.8 * s, 5, x, y0, z), C.trunk, { per: 3 });
    const leaf = pick([C.leafA, C.leafB, C.leafC]);
    const f1 = new THREE.IcosahedronGeometry(1.15 * s, 0).scale(1, 0.9, 1).rotateY(rr(0, 3)).translate(x, y0 + 2.2 * s, z);
    vis(null, f1, leaf, { per: 3, jitter: 0.12 });
    const f2 = new THREE.IcosahedronGeometry(0.72 * s, 0).rotateY(rr(0, 3)).translate(x + 0.35 * s, y0 + 2.95 * s, z - 0.2 * s);
    vis(null, f2, shade(leaf, 1.15), { per: 3, jitter: 0.12 });
  }
  for (const [x, z] of [[-21, -9], [-21, 9], [30, -5.8], [30, 6.0], [39.5, -9.6], [39.5, 9.6], [-2.5, 9.2]]) {
    solid(x, z, 1.6, 0.55, 1.6);
    vis(null, bx(1.6, 0.55, 1.6, x, 0, z), C.concreteB);
    vis(null, bx(1.36, 0.02, 1.36, x, 0.53, z), C.soil, { cast: false });
    tree(x, z, 0.55, 0.9);
  }
  // Trees along the outer sidewalks
  for (const z of [-23.6, 23.6]) {
    for (let x = -60; x < 90; x += rr(8, 11)) {
      if ((x > -20 && x < -4) || (z > 0 && Math.abs(x - 8) < 3.5)) continue;
      tree(x, z, 0.14, rr(0.9, 1.2));
    }
  }

  function car(x, z, ry, color, y0 = 0, collide = true) {
    const g = group(x, z, ry);
    g.position.y = y0;
    vis(g, bx(4.2, 0.62, 1.8, 0, 0.28, 0), color);
    vis(g, prism([[-1.35, 0.9], [1.0, 0.9], [0.55, 1.45], [-1.05, 1.45]], 1.62), C.glassDark, { per: 3, jitter: 0.06 });
    vis(g, bx(1.5, 0.06, 1.5, -0.25, 1.44, 0), color);
    for (const sx of [-1.35, 1.35]) {
      for (const sz of [-0.82, 0.82]) {
        vis(g, xf(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 8).rotateX(Math.PI / 2), sx, 0.34, sz), C.rubber, { per: 3 });
      }
    }
    vis(g, bx(0.12, 0.2, 1.82, 2.12, 0.3, 0), C.steelDark);
    vis(g, bx(0.12, 0.2, 1.82, -2.12, 0.3, 0), C.steelDark);
    for (const sz of [-0.62, 0.62]) {
      glow(g, bx(0.04, 0.12, 0.34, 2.11, 0.66, sz), 0xfff1cc);
      glow(g, bx(0.04, 0.12, 0.34, -2.11, 0.66, sz), 0xff3b2f);
    }
    if (collide) {
      const cg = group(x, z, ry);
      colBox(cg, 4.3, 1.5, 1.86, 0, 0, 0);
      commit(cg, 'block', barriers);
    }
  }
  car(24.4, 15.6, Math.PI / 2, CAR_COLORS[0]);
  car(30.0, 15.8, -Math.PI / 2, CAR_COLORS[2]);
  car(-24.2, 15.6, Math.PI / 2, CAR_COLORS[1]);
  car(-9.0, 18.9, 0.04, CAR_COLORS[3]);
  car(36.5, -13.9, Math.PI, CAR_COLORS[4]);
  car(-25.5, -19.6, 0, CAR_COLORS[5]);

  // Dumpster, hydrant, trash can
  solid(10.5, 19.7, 1.9, 1.3, 1.15);
  vis(null, bx(1.9, 1.15, 1.15, 10.5, 0.1, 19.7), 0x2f7a4f);
  vis(null, xf(bx(2.0, 0.08, 1.25, 0, 0, 0), 10.5, 1.28, 19.65, 0, -0.12), shade(0x2f7a4f, 0.7));
  for (const sx of [-0.8, 0.8]) vis(null, cyl(0.08, 0.08, 0.1, 6, 10.5 + sx, 0, 19.3), C.rubber);
  solid(2.6, 12.8, 0.35, 0.75, 0.35);
  vis(null, cyl(0.12, 0.14, 0.6, 6, 2.6, 0, 12.8), C.red, { per: 3 });
  vis(null, xf(new THREE.SphereGeometry(0.13, 6, 3), 2.6, 0.62, 12.8), C.red, { per: 3 });
  vis(null, xf(new THREE.CylinderGeometry(0.05, 0.05, 0.36, 6).rotateZ(Math.PI / 2), 2.6, 0.42, 12.8), C.red, { per: 3 });
  solid(37.6, -8.6, 0.55, 0.9, 0.55);
  vis(null, cyl(0.26, 0.24, 0.9, 7, 37.6, 0, -8.6), 0x2d6fb0, { per: 3 });

  // Knockable traffic cones
  for (const [x, z] of [[3.2, 1.7], [3.2, -1.7], [7.2, 2.3], [7.2, -2.3], [21.6, 3], [21.6, -3], [-6.5, 1.8],
    [-6.5, -1.8], [41, 3.2], [41, -3.2], [-16, 2.4], [14.5, -11], [0, -14], [12, -18]]) {
    const geo = new THREE.ConeGeometry(0.17, 0.46, 8, 3).translate(0, 0.23, 0).toNonIndexed();
    geo.deleteAttribute('uv');
    const p = geo.attributes.position, colA = new Float32Array(p.count * 3);
    const or = new THREE.Color(C.orange), wh = new THREE.Color(C.white);
    for (let i = 0; i < p.count; i += 3) {
      const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const c = cy > 0.17 && cy < 0.3 ? wh : or;
      for (let j = 0; j < 3; j++) c.toArray(colA, (i + j) * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    const cone = new THREE.Mesh(geo, M.lp);
    cone.castShadow = true;
    cone.position.set(x, 0, z);
    cone.userData.homeX = x;
    cone.userData.homeZ = z;
    world.add(cone);
    cones.push(cone);
    makeCollider(cone, 'cone');
  }

  // ======================= UNDER THE OVERPASS (DIY spot) =======================
  {
    const x0 = -16.5, x1 = -7.5, cx = (x0 + x1) / 2, yDeck = 6.4;
    vis(null, bx(x1 - x0, 1.0, 190, cx, yDeck, 0), C.concreteB, { cast: true, jitter: 0.02 });
    for (const x of [x0 + 0.18, x1 - 0.18]) vis(null, bx(0.36, 0.9, 190, x, yDeck + 1.0, 0), C.concrete, { jitter: 0.02 });
    for (const x of [-15, -12, -9]) vis(null, bx(0.6, 0.9, 190, x, yDeck - 0.9, 0), C.concreteDark, { jitter: 0.02 });
    for (const z of [-60, -34, -8, 8, 34, 60]) {
      vis(null, bx(10, 0.7, 1.5, cx, yDeck - 1.6, z), C.concreteDark);
      for (const x of [-14.5, -9.5]) vis(null, xf(new THREE.CylinderGeometry(0.6, 0.66, yDeck - 1.6, 8, 1), x, (yDeck - 1.6) / 2, z), C.concrete, { per: 6 });
      if (Math.abs(z) < 20) {
        for (const x of [-14.5, -9.5]) solid(x, z, 1.2, yDeck - 1.6, 1.2);
        graffiti(cx, yDeck - 1.25, z + Math.sign(z) * -0.77, z > 0 ? Math.PI : 0, 2.8, 0.7, 3);
        for (const [x, s] of [[-14.5, 0], [-9.5, 2]]) {
          graffiti(x + 0.67, 2.0, z, Math.PI / 2, 2.4, 0.6, s, Math.PI / 2);
          graffiti(x - 0.67, 1.9, z, -Math.PI / 2, 2.2, 0.55, (s + 1) % 4, -Math.PI / 2);
        }
      }
    }
    for (const z of [-50, -20, 20, 50]) {
      metal(null, cyl(0.06, 0.08, 3.2, 6, x0 + 0.2, yDeck + 1.9, z), C.steelDark, false);
      glow(null, bx(0.9, 0.12, 0.3, x0 + 0.6, yDeck + 5.0, z), 0xffe3b0);
    }
    car(-14, -26, Math.PI / 2, CAR_COLORS[0], yDeck + 1.0, false);
    car(-10, 31, -Math.PI / 2, CAR_COLORS[3], yDeck + 1.0, false);

    // DIY pump spine between the pillars
    const g = group(-12, 0);
    colSlab(g, -2, 0, 0, 0.6, 5);
    colSlab(g, 0, 0.6, 2, 0, 5);
    commit(g, 'kicker', kickers);
    vis(g, prism([[-2, 0], [0, 0.6], [2, 0]], 5), shade(C.concreteB, 0.92));
    metal(g, xf(new THREE.CylinderGeometry(0.05, 0.05, 5, 8).rotateX(Math.PI / 2), 0, 0.6, 0));
  }

  // ======================= WEST: BANK WALL + GRAFFITI WALL =======================
  {
    const w = 20, h = 1.5, run = 3.4, deck = 4.2;
    const g = group(-23.8, 0, Math.PI);
    colSlab(g, 0, 0, run, h, w);
    colBox(g, deck, h, w, run + deck / 2, 0, 0);
    commit(g, 'kicker', kickers);
    rail(g, run, -w / 2, run, w / 2, h, 'COPING GRIND!');
    const sides = group(-23.8, 0, Math.PI);
    for (const s of [-1, 1]) colBox(sides, deck, h, 0.1, run + deck / 2, 0, s * (w / 2 + 0.05));
    commit(sides, 'block', barriers);
    vis(g, prism([[0, 0], [run, h], [run + deck, h], [run + deck, 0]], w), C.concrete);
    metal(g, xf(new THREE.CylinderGeometry(0.06, 0.06, w, 8).rotateX(Math.PI / 2), run, h, 0));

    solid(-31.65, 0, 0.5, 3.2, 45);
    vis(null, bx(0.5, 3.2, 45, -31.65, 0, 0), C.concreteB, { jitter: 0.03 });
    vis(null, bx(0.62, 0.18, 45.1, -31.65, 3.2, 0), C.concreteDark);
    graffiti(-31.38, 2.35, -5, Math.PI / 2, 6, 1.5, 1);
    graffiti(-31.38, 2.35, 5, Math.PI / 2, 6, 1.5, 0);
    graffiti(-31.38, 1.35, -16, Math.PI / 2, 8, 2, 2);
    graffiti(-31.38, 1.35, 16, Math.PI / 2, 8, 2, 3);
  }

  // ======================= PERIMETER FENCES =======================
  {
    const linkTex = chainLinkTexture();
    const fenceMat = new THREE.MeshStandardMaterial({
      color: 0xa9b1b8, alphaMap: linkTex, alphaTest: 0.5, side: THREE.DoubleSide, metalness: 0.55, roughness: 0.45,
    });
    const fence = (xa, za, xb, zb) => {
      const L = Math.hypot(xb - xa, zb - za), ry = -Math.atan2(zb - za, xb - xa);
      const cx = (xa + xb) / 2, cz = (za + zb) / 2, H = 2.3;
      const geo = new THREE.PlaneGeometry(L, H - 0.15);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * L / 0.42, uv.getY(i) * H / 0.42);
      const mesh = new THREE.Mesh(xf(geo, cx, 0.1 + (H - 0.15) / 2, cz, ry), fenceMat);
      mesh.castShadow = true;
      world.add(mesh);
      const dx = (xb - xa) / L, dz = (zb - za) / L;
      for (let s = 0; s <= L + 0.01; s += 3) metal(null, cyl(0.045, 0.045, H, 6, xa + dx * s, 0, za + dz * s), C.steelDark);
      metal(null, beam(new THREE.Vector3(xa, H - 0.05, za), new THREE.Vector3(xb, H - 0.05, zb), 0.035), C.steelDark);
      const g = group(cx, cz, ry);
      colBox(g, L, H, 0.12, 0, 0, 0);
      commit(g, 'block', barriers);
    };
    // kept ~1 m beyond the play clamp (|z|<=21.2, x<=50.2) so the bike's nose never reaches them
    fence(-31.4, -22.2, 51.2, -22.2);
    fence(-31.4, 22.2, 51.2, 22.2);
    fence(51.2, -22.2, 51.2, -13.2);
    fence(51.2, 13.2, 51.2, 22.2);
  }

  // ======================= STREET FURNITURE =======================
  function streetLamp(x, z, ry) {
    const dx = Math.cos(ry), dz = -Math.sin(ry);
    metal(null, cyl(0.2, 0.24, 0.4, 6, x, 0, z), C.steelDark);
    metal(null, cyl(0.07, 0.1, 5.4, 6, x, 0.3, z), C.steelDark);
    metal(null, beam(new THREE.Vector3(x, 5.5, z), new THREE.Vector3(x + dx * 1.4, 5.75, z + dz * 1.4), 0.05), C.steelDark);
    vis(null, xf(bx(0.75, 0.18, 0.34, 0, 0, 0), x + dx * 1.55, 5.65, z + dz * 1.55, ry), C.steelDark);
    glow(null, xf(bx(0.6, 0.03, 0.26, 0, 0, 0), x + dx * 1.55, 5.62, z + dz * 1.55, ry), 0xfff0c8);
  }
  for (let x = -26; x <= 46; x += 14) {
    if (x > -18 && x < -5) continue;
    streetLamp(x, -22.4, -Math.PI / 2);
    streetLamp(x + 7, 22.4, Math.PI / 2);
  }
  // Traffic light at the zebra crossing
  {
    solid(3.2, -12.5, 0.3, 3.6, 0.3);
    metal(null, cyl(0.07, 0.09, 3.6, 6, 3.2, 0, -12.5), C.steelDark);
    vis(null, bx(0.36, 1.0, 0.3, 3.2, 3.4, -12.5), C.rubber);
    glow(null, bx(0.2, 0.2, 0.04, 3.2, 4.12, -12.33), 0x3a1612);
    glow(null, bx(0.2, 0.2, 0.04, 3.2, 3.82, -12.33), 0x3a3010);
    glow(null, bx(0.2, 0.2, 0.04, 3.2, 3.52, -12.33), 0x4dff8a);
  }
  // Bus shelter outside the south fence
  {
    const x = 8, z = 23.8;
    vis(null, bx(4.4, 0.12, 1.7, x, 2.45, z), C.steelDark);
    for (const sx of [-2.1, 2.1]) metal(null, bx(0.08, 2.45, 0.08, x + sx, 0.14, z + 0.75), C.steelDark);
    vis(null, bx(4.2, 2.0, 0.05, x, 0.4, z + 0.8), 0x7fa3b8, { mat: M.metal });
    vis(null, bx(2.6, 0.08, 0.4, x - 0.6, 0.6, z + 0.5), C.wood);
    glow(null, bx(1.1, 1.8, 0.1, x + 1.7, 0.45, z + 0.78), 0xffc76b);
  }
  // Billboard on a tall pole beyond the north fence
  {
    const x = 18, z = -25.5;
    metal(null, cyl(0.22, 0.28, 7.2, 8, x, 0.14, z), C.steelDark);
    vis(null, bx(8.4, 3.8, 0.3, x, 7.0, z), C.rubber);
    metal(null, bx(8.4, 0.1, 0.9, x, 6.88, z + 0.5), C.steelDark);
    const mat = new THREE.MeshBasicMaterial({ map: billboardTexture() });
    batch.add(xf(new THREE.PlaneGeometry(8.0, 3.5), x, 8.9, z + 0.16), mat, false);
  }

  // ======================= CITY BLOCKS =======================
  function building(cx, cz, w, d, h, fx, fz) {
    const color = pick(BUILDING_COLORS);
    vis(null, bx(w, h, d, cx, 0, cz), color, { cast: false, jitter: 0.025 });
    vis(null, bx(w + 0.14, 0.3, d + 0.14, cx, 3.5, cz), shade(color, 0.78), { cast: false });
    vis(null, bx(w + 0.3, 0.5, d + 0.3, cx, h, cz), shade(color, 0.7), { cast: false });
    const sides = [
      { nx: 0, nz: 1, L: w, off: d / 2, ry: 0 },
      { nx: 0, nz: -1, L: w, off: d / 2, ry: Math.PI },
      { nx: 1, nz: 0, L: d, off: w / 2, ry: Math.PI / 2 },
      { nx: -1, nz: 0, L: d, off: w / 2, ry: -Math.PI / 2 },
    ];
    for (const s of sides) {
      const facing = s.nx * fx + s.nz * fz;
      if (facing < -0.5) continue;
      const tx = s.nz, tz = -s.nx;
      const cols = Math.max(1, Math.floor((s.L - 1.0) / 2.3)), rows = Math.floor((h - 4.4) / 3.0);
      const sp = s.L / cols;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const u = -s.L / 2 + sp * (c + 0.5), y = 5.4 + r * 3.0;
          const x = cx + s.nx * (s.off + 0.03) + tx * u, z = cz + s.nz * (s.off + 0.03) + tz * u;
          const geo = xf(new THREE.PlaneGeometry(1.1, 1.5), x, y, z, s.ry);
          if (rnd() < 0.36) glow(null, geo, rnd() < 0.75 ? C.windowWarm : C.windowCool);
          else vis(null, geo, C.glassDark, { cast: false, jitter: 0.1 });
        }
      }
      if (facing > 0.5) {
        const ox = cx + s.nx * (s.off + 0.03), oz = cz + s.nz * (s.off + 0.03);
        const shop = xf(new THREE.PlaneGeometry(s.L * 0.8, 2.2), ox, 1.5, oz, s.ry);
        if (rnd() < 0.6) glow(null, shop, pick([0xd9b98a, 0xb5d6e6, 0xe8a36f]));
        else vis(null, shop, C.glassDark, { cast: false });
        const aw = new THREE.BoxGeometry(s.L * 0.7, 0.08, 1.3).rotateX(0.32).translate(0, 3.0, 0.62);
        vis(null, xf(aw, ox, 0, oz, s.ry), pick([C.red, C.teal, C.yellow, C.blue, C.purple]), { cast: false });
      }
    }
    if (rnd() < 0.5) {
      const tx = cx + rr(-w / 4, w / 4), tz = cz + rr(-d / 4, d / 4), y0 = h + 0.5;
      for (const [lx, lz] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
        vis(null, bx(0.12, 1.2, 0.12, tx + lx, y0, tz + lz), C.steelDark, { cast: false });
      }
      vis(null, cyl(1.05, 1.05, 1.9, 8, tx, y0 + 1.2, tz), C.woodDark, { cast: false });
      vis(null, xf(new THREE.ConeGeometry(1.15, 0.7, 8), tx, y0 + 3.45, tz), shade(C.woodDark, 0.8), { cast: false, per: 3 });
    }
    for (let k = Math.floor(rr(0, 3)); k > 0; k--) {
      vis(null, bx(1.2, 0.8, 0.9, cx + rr(-w / 3, w / 3), h + 0.5, cz + rr(-d / 3, d / 3)), 0x9aa0a6, { cast: false });
    }
    if (rnd() < 0.25) metal(null, cyl(0.04, 0.06, rr(3, 6), 5, cx + rr(-w / 3, w / 3), h + 0.5, cz + rr(-d / 3, d / 3)), C.steelDark, false);
  }
  function row(from, to, place, skip) {
    for (let t = from; t < to;) {
      const w = rr(7, 13);
      if (skip && t + w > skip[0] && t < skip[1]) { t = skip[1] + 0.5; continue; }
      const d = rr(9, 15), h = rnd() < 0.12 ? rr(28, 38) : rr(7, 24);
      place(t + w / 2, w, d, h);
      t += w + rr(0.3, 1.6);
    }
  }
  row(-78, 96, (t, w, d, h) => building(t, -27.4 - d / 2, w, d, h, 0, 1), [-19, -4.5]);
  row(-78, 96, (t, w, d, h) => building(t, 27.4 + d / 2, w, d, h, 0, -1), [-19, -4.5]);
  row(-27.2, 27.2, (t, w, d, h) => building(-34 - d / 2, t, d, w, h, 1, 0));
  row(-27.2, -13.6, (t, w, d, h) => building(56 + d / 2, t, d, w, h, -1, 0));
  row(13.6, 27.2, (t, w, d, h) => building(56 + d / 2, t, d, w, h, -1, 0));

  // Dock warehouse: brick facade behind the quarter pipe with roll-up doors + big piece
  {
    const x0 = 51.2, w = 13, d = 26, h = 9.5, brick = 0xa4553f, cx = x0 + w / 2;
    solid(x0 + 0.4, 0, 0.8, 4.5, d);
    vis(null, bx(w, h, d, cx, 0, 0), brick, { cast: false, jitter: 0.03 });
    vis(null, bx(w + 0.3, 0.5, d + 0.3, cx, h, 0), shade(brick, 0.7), { cast: false });
    vis(null, bx(0.2, 0.3, d + 0.1, x0 - 0.05, 4.8, 0), shade(brick, 0.75), { cast: false });
    const dockH = 1.28;
    for (const z of [-4.6, 0, 4.6]) {
      metal(null, bx(0.12, 3.5, 3.9, x0 - 0.04, dockH, z), C.steelDark, false);
      const open = z === 0;
      if (open) glow(null, xf(new THREE.PlaneGeometry(3.5, 1.5), x0 - 0.11, dockH + 0.75, z, -Math.PI / 2), 0x5a4630);
      for (let k = open ? 5 : 0; k < 10; k++) {
        metal(null, bx(0.06, 0.32, 3.5, x0 - 0.13, dockH + 0.02 + k * 0.33, z), k % 2 ? 0xc9ced3 : 0xaeb4ba, false);
      }
    }
    graffiti(x0 - 0.12, 6.9, 0, -Math.PI / 2, 12, 3, 1);
    graffiti(x0 - 0.12, 1.4, -10.4, -Math.PI / 2, 4.4, 1.1, 2);
    for (let r = 0; r < 2; r++) {
      for (const z of [-11, -8.5, 8.5, 11]) {
        const y = 5.6 + r * 2.4;
        if (r === 0 && Math.abs(z) < 9) continue;
        glow(null, xf(new THREE.PlaneGeometry(1.2, 1.6), x0 - 0.03, y, z, -Math.PI / 2), rnd() < 0.5 ? C.windowWarm : C.glassDark);
      }
    }
    for (const z of [-11.5, 11.5]) {
      glow(null, bx(0.3, 0.3, 0.6, x0 - 0.2, 4.4, z), 0xfff0c8);
      vis(null, bx(0.35, 0.12, 0.7, x0 - 0.2, 4.7, z), C.steelDark);
    }
  }

  batch.flush(world);
  return { name: 'urban', spawn: { x: 0, z: 0, heading: 0 } };
}
