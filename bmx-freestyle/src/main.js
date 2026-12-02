import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../vendor/addons/libs/meshopt_decoder.module.js';
import { buildUrbanPark } from './urban-park.js';

// ---------- renderer / scene ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.xr.enabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xaebfcc);
scene.fog = new THREE.Fog(0xb9c7d2, 50, 170);

// WebXR camera rig: follows the bike in immersive-vr / immersive-ar sessions
const xrRig = new THREE.Group();
scene.add(xrRig);

// Procedural studio/sky environment map so metallic bike parts look crisp and skin has soft ambient bounce
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
envScene.background = new THREE.Color(0x9cc8ee);
envScene.add(new THREE.HemisphereLight(0xddeeff, 0x22262c, 2.2));
const envBounce = new THREE.DirectionalLight(0xfff0dd, 3.0);
envBounce.position.set(5, 10, 7);
envScene.add(envBounce);
scene.environment = pmrem.fromScene(envScene, 0.04).texture;
pmrem.dispose();

// Portrait 9:16 (Snapchat): wider vertical FOV so the rider and the line ahead both fit
const portraitFov = () => (innerHeight > innerWidth ? 62 : 46);
const camera = new THREE.PerspectiveCamera(portraitFov(), innerWidth / innerHeight, 0.05, 320);

scene.add(new THREE.HemisphereLight(0xc9dbe8, 0x4a4238, 0.85));

const sun = new THREE.DirectionalLight(0xffe2b8, 2.8);
sun.position.set(12, 16, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1.0;
sun.shadow.camera.far = 48;
const sc = 16.0;
sun.shadow.camera.left = -sc;
sun.shadow.camera.right = sc;
sun.shadow.camera.top = sc;
sun.shadow.camera.bottom = -sc;
sun.shadow.bias = -0.0005;
scene.add(sun);
scene.add(sun.target);

const rim = new THREE.DirectionalLight(0xbcd0ff, 0.35);
rim.position.set(-12, 8.5, -10.5);
scene.add(rim);

// ---------- 3D BMX PRO SKATEPARK + 8K TEXTURE ATLAS SYSTEM ----------
const world = new THREE.Group();
scene.add(world);
// ?park=urban -> urban low-poly plaza (urban-park.js); default -> original pro park
const PARK_ID = new URLSearchParams(location.search).get('park') === 'urban' ? 'urban' : 'pro';

// mesh-collider storage (populated by makeCollider at obstacle creation,
// and by buildBikeProbes once the GLB loads)
const bikeProbes = [];    // {node, p:Vector3 local, r}
const colliders = [];     // {obj, kind, parts:[Mesh w/ userData.sdf], box:Box3}
const _pw = new THREE.Vector3();
const _pl = new THREE.Vector3();
const _g = new THREE.Vector3();
const _n = new THREE.Vector3();
const _velG = new THREE.Vector3();

// ============================================================================
// RETRO LOW-POLY ART DIRECTION (PS1 / N64 era, but clean and colorful)
// - Tiny hand-painted pixel textures (16-128 px) with nearest-neighbour magnification,
//   tiled in real-world metres so every primitive gets the same texel density
// - Flat-shaded Lambert/Phong materials with a sunny, saturated palette
// - PS1-style vertex snapping + low internal resolution (add ?retro=0 to disable)
// ============================================================================
const RETRO = new URLSearchParams(location.search).get('retro') === '1'; // Snap build: clean full-res render by default
const RETRO_SNAP = new THREE.Vector2(640, 360);

function applyRetroResolution() {
  const native = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(RETRO ? Math.min(native, 520 / innerHeight) : native);
  canvas.style.imageRendering = RETRO ? 'pixelated' : 'auto';
}
applyRetroResolution();

function retroize(mat) {
  if (!RETRO) return mat;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnap = { value: RETRO_SNAP };
    shader.vertexShader = 'uniform vec2 uSnap;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n' +
      '  if (gl_Position.w > 0.0 && gl_Position.w < 30.0) {\n' +
      '    vec2 hs = uSnap * 0.5;\n' +
      '    gl_Position.xy = floor(gl_Position.xy / gl_Position.w * hs + 0.5) / hs * gl_Position.w;\n' +
      '  }');
  };
  mat.customProgramCacheKey = () => 'retro-snap';
  return mat;
}

let _retroSeed = 90210;
const rr = () => ((_retroSeed = (_retroSeed * 16807) % 2147483647) - 1) / 2147483646;

function pixelTex(w, h, paint) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;
  paint(c, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
function px(c, color, x, y, w = 1, h = 1) { c.fillStyle = color; c.fillRect(x, y, w, h); }
function speckle(c, w, h, colors, n) {
  for (let i = 0; i < n; i++) px(c, colors[(rr() * colors.length) | 0], (rr() * w) | 0, (rr() * h) | 0);
}
function planks(c, w, h, shades, seam, nail) {
  const rows = 4, ph = h / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * ph;
    px(c, shades[r % shades.length], 0, y0, w, ph);
    for (let i = 0; i < w * 0.9; i++) {
      px(c, shades[(r + 1 + (i & 1)) % shades.length], (rr() * w) | 0, y0 + 1 + ((rr() * (ph - 2)) | 0), 2 + ((rr() * 3) | 0), 1);
    }
    px(c, seam, 0, y0, w, 1);
    px(c, seam, ((r & 1) ? w * 0.75 : w * 0.25) | 0, y0, 1, ph);   // staggered butt joints
    px(c, nail, 2, y0 + ph / 2); px(c, nail, w - 3, y0 + ph / 2);
  }
}

// m = metres covered by one texture repeat [u, v]; o = uv offset; metal = Phong highlight; glow = emissive
const RETRO_LOOK = {
  CONCRETE_FLOOR: { m: [4, 4], tex: () => pixelTex(32, 32, (c, w, h) => {
    px(c, '#9a9790', 0, 0, w, h);
    speckle(c, w, h, ['#8f8c85', '#a5a29b', '#878480', '#adaaa3'], 260);
    px(c, '#76736d', 0, 0, w, 1); px(c, '#76736d', 0, 0, 1, h);
    px(c, '#aaa7a0', 0, 1, w, 1); px(c, '#aaa7a0', 1, 0, 1, h);
  }) },
  ASPHALT_RUNWAY: { m: [3, 3], tex: () => pixelTex(32, 32, (c, w, h) => {
    px(c, '#3b3e44', 0, 0, w, h);
    speckle(c, w, h, ['#35383e', '#42454b', '#303338', '#484b51'], 300);
  }) },
  BIRCH_RAMP: { m: [2, 2], tex: () => pixelTex(32, 32, (c, w, h) =>
    planks(c, w, h, ['#c98a3e', '#bf7f35', '#d39549', '#b5762f'], '#7a4a1c', '#4f3010')) },
  PRO_KICKER_WOOD: { m: [2, 2], tex: () => pixelTex(32, 32, (c, w, h) =>
    planks(c, w, h, ['#a8682c', '#9e6027', '#b37233', '#945a22'], '#5e3814', '#3d2410')) },
  MEGA_WOOD: { m: [2, 2], tex: () => pixelTex(32, 32, (c, w, h) =>
    planks(c, w, h, ['#d9a056', '#cf964c', '#e2aa60', '#c48b42'], '#8a5a24', '#5a3a16')) },
  DECK_GRIP: { m: [1, 1], tex: () => pixelTex(16, 16, (c, w, h) => {
    px(c, '#2b2d31', 0, 0, w, h);
    for (let y = 1; y < h; y += 4) {
      for (let x = ((y >> 2) & 1) * 2 + 1; x < w; x += 4) { px(c, '#36393e', x, y); px(c, '#222428', x + 1, y + 1); }
    }
  }) },
  BANK_CONCRETE: { m: [3, 3], tex: () => pixelTex(32, 32, (c, w, h) => {
    px(c, '#85827c', 0, 0, w, h);
    speckle(c, w, h, ['#7c7973', '#8e8b85', '#75726c', '#96938d'], 240);
  }) },
  BRICK_WALL: { m: [2, 2], tex: () => pixelTex(32, 32, (c, w, h) => {
    px(c, '#b7ab99', 0, 0, w, h);
    const bricks = ['#8e4a3a', '#83443a', '#97543f', '#7a3f33'];
    for (let r = 0; r < 8; r++) {
      for (let b = -1; b < 4; b++) {
        const x = b * 8 + ((r & 1) ? 4 : 0);
        px(c, bricks[(r * 3 + b + 8) % 4], x + 1, r * 4 + 1, 7, 3);
        px(c, '#9c5a47', x + 1, r * 4 + 1, 7, 1);
      }
    }
  }) },
  GRAFFITI_MURAL: { m: [7, 3.2], o: [0, 0.5], tex: () => pixelTex(128, 64, (c, w, h) => {
    ['#23262e', '#2a2e38', '#323744', '#3a4050'].forEach((col, i) => px(c, col, 0, i * 16, w, 16));
    for (const [x, y, r, col] of [[22, 34, 18, '#b5473a'], [64, 26, 22, '#c99a3c'], [104, 38, 17, '#3f8580']]) {
      c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    }
    c.font = 'bold 30px monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 4; c.strokeStyle = '#141428'; c.strokeText('BMX', 64, 34);
    c.fillStyle = '#e8e4da'; c.fillText('BMX', 64, 34);
    px(c, '#141428', 0, 58, w, 6);
    for (let x = 0; x < w; x += 8) px(c, ['#b5473a', '#c99a3c', '#3f8580'][(x >> 3) % 3], x, 59, 6, 4);
  }) },
  YELLOW_LIP: { m: [0.6, 0.6], tex: () => pixelTex(16, 16, (c, w, h) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px(c, ((x + y) >> 2) & 1 ? '#1e1f22' : '#d9a520', x, y);
  }) },
  STEEL_COPING: { m: [1, 0.25], metal: true, tex: () => pixelTex(16, 8, (c, w, h) => {
    px(c, '#c8d2de', 0, 0, w, h);
    speckle(c, w, h, ['#b6c1cf', '#dde5ee'], 18);
    px(c, '#ffffff', 0, 2, w, 1); px(c, '#eef3f8', 0, 3, w, 1); px(c, '#8e9aaa', 0, h - 1, w, 1);
  }) },
  GOLD_RAIL: { m: [1, 0.25], metal: true, tex: () => pixelTex(16, 8, (c, w, h) => {
    px(c, '#c9a227', 0, 0, w, h);
    speckle(c, w, h, ['#b8931f', '#d4ad38'], 18);
    px(c, '#e6c75a', 0, 2, w, 1); px(c, '#d8b744', 0, 3, w, 1); px(c, '#8f7012', 0, h - 1, w, 1);
  }) },
  DARK_STEEL: { m: [1, 1], metal: true, tex: () => pixelTex(16, 16, (c, w, h) => {
    px(c, '#2e3238', 0, 0, w, h);
    speckle(c, w, h, ['#363a41', '#282b30'], 40);
    px(c, '#454a52', 0, 0, 1, h);
  }) },
  JERSEY_BARRIER: { m: [1, 0.55], tex: () => pixelTex(16, 16, (c, w, h) => {
    px(c, '#b9b6ae', 0, 0, w, h);
    speckle(c, w, h, ['#aeaba3', '#c3c0b8'], 40);
    px(c, '#b8322c', 0, 0, w, 3); px(c, '#b8322c', 0, h - 3, w, 3);
    for (let x = 0; x < w; x += 8) { px(c, '#dedad2', x, 0, 4, 3); px(c, '#dedad2', x, h - 3, 4, 3); }
  }) },
  BOOST_PAD: { m: [1.15, 2.6], o: [0, 0.5], glow: true, decal: true, tex: () => pixelTex(16, 32, (c, w, h) => {
    px(c, '#12324a', 0, 0, w, h);
    for (let y = 0; y < h; y++) {
      const x = (1 + 6.2 - Math.abs(y - h / 2 + 0.5) * 0.4) | 0;   // ">" chevron pointing +X
      px(c, '#3fc6d9', x, y, 5, 1);
      px(c, '#e0b63e', x + 5, y, 2, 1);
    }
  }) },
  CONE_ORANGE: { m: [0.3, 0.3], tex: () => pixelTex(16, 16, (c, w, h) => {
    px(c, '#e8621c', 0, 0, w, h);
    px(c, '#e6e2d8', 0, 6, w, 4);
  }) },
  GRASS: { m: [2.5, 2.5], tex: () => pixelTex(32, 32, (c, w, h) => {
    px(c, '#5d7a3e', 0, 0, w, h);
    speckle(c, w, h, ['#56723a', '#647f44', '#4e6934', '#6b8749'], 420);
  }) },
  WINDOWS: { m: [4, 4], tex: () => pixelTex(16, 16, (c, w, h) => {
    px(c, '#d8d2c6', 0, 0, w, h);
    for (const [x, y] of [[2, 2], [10, 2], [2, 10], [10, 10]]) {
      px(c, '#2c3a4d', x, y, 4, 4);
      px(c, '#6f8aa8', x, y, 2, 1);
    }
  }) },
};

const _retroMats = new Map();
function retroMat(key, color = 0xffffff) {
  const id = key + ':' + color;
  if (_retroMats.has(id)) return _retroMats.get(id);
  const look = RETRO_LOOK[key] || RETRO_LOOK.CONCRETE_FLOOR;
  if (!look.map) look.map = look.tex();
  const opts = { map: look.map, color, flatShading: true };
  if (look.glow) Object.assign(opts, { emissive: 0xffffff, emissiveMap: look.map, emissiveIntensity: 0.45 });
  if (look.decal) Object.assign(opts, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mat = look.metal
    ? new THREE.MeshPhongMaterial({ ...opts, shininess: 70, specular: 0x666666 })
    : new THREE.MeshLambertMaterial(opts);
  retroize(mat);
  _retroMats.set(id, mat);
  return mat;
}

// World-metre box projection: each face picks its dominant axis, so a 7 m ramp and a 0.4 m
// ledge share the same pixel density and nothing gets stretched
function mapGeoRetro(geo, [mu, mv], [ou, ov] = [0, 0]) {
  const pos = geo.attributes.position, norm = geo.attributes.normal;
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = norm ? Math.abs(norm.getX(i)) : 0;
    const ay = norm ? Math.abs(norm.getY(i)) : 1;
    const az = norm ? Math.abs(norm.getZ(i)) : 0;
    let s, t;
    if (geo.type === 'PlaneGeometry') { s = x; t = y; }
    else if (ay >= ax && ay >= az) { s = x; t = z; }
    else if (ax >= az) { s = z; t = y; }
    else { s = x; t = y; }
    uv.setXY(i, s / mu + ou, t / mv + ov);
  }
  geo.setAttribute('uv', uv);
  return geo;
}

function makeRetroMesh(geo, key, color = 0xffffff) {
  const look = RETRO_LOOK[key] || RETRO_LOOK.CONCRETE_FLOOR;
  mapGeoRetro(geo, look.m, look.o);
  const m = new THREE.Mesh(geo, retroMat(key, color));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// Tiled Skatepark Concrete Floor (8x5 grid of 16m x 16m slabs mapped to CONCRETE_FLOOR & ASPHALT_RUNWAY)
if (PARK_ID === 'pro') {
const ground = new THREE.Group();
for (let gx = -2; gx <= 3; gx++) {
  for (let gz = -2; gz <= 2; gz++) {
    const tileKey = gz === 0 ? 'ASPHALT_RUNWAY' : 'CONCRETE_FLOOR';
    const slab = makeRetroMesh(new THREE.PlaneGeometry(16, 16, 4, 4), tileKey);
    slab.rotation.x = -Math.PI / 2;
    slab.position.set(gx * 16 + 4, 0, gz * 16);
    slab.castShadow = false;
    ground.add(slab);
  }
}
world.add(ground);
}
const stripes = [];

const ramps = [];
const kickers = [];
const barriers = [];
const cones = [];
const boostPads = []; // { x, z, hx, hz, dirX, dirZ }
const grindRails = []; // { x0, z0, x1, z1, y, radius, label }

function registerGrindRail(x0, z0, x1, z1, y, radius = 0.045, label = 'DOUBLE PEG GRIND!') {
  grindRails.push({ x0, z0, x1, z1, y, radius, label });
}

function makeBoostPad(x, z, lenX, widthZ, rotY = 0) {
  const g = new THREE.Group();
  const base = makeRetroMesh(new THREE.PlaneGeometry(lenX, widthZ), 'BOOST_PAD');
  base.rotation.x = -Math.PI / 2;
  base.position.y = 0.008;
  base.castShadow = false;
  g.add(base);
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  world.add(g);
  boostPads.push({
    x, z,
    hx: lenX * 0.5 + 0.4,
    hz: widthZ * 0.5 + 0.4,
    dirX: Math.cos(rotY),
    dirZ: -Math.sin(rotY),
  });
}

if (PARK_ID === 'pro') {
// Speed Boost Strips leading into the Central Funbox, Big Air Gap, and North Spine Line!
makeBoostPad(4.8,   0.0,   3.4, 2.6, 0);
makeBoostPad(21.5,  0.0,   3.6, 2.8, 0);
makeBoostPad(-1.5, -11.5,  3.2, 2.4, 0);
makeBoostPad(18.0,  11.5,  3.2, 2.4, Math.PI);

// Helper: build a launch/landing wedge ramp (climbs along local +X) using the 8K Atlas
function makeWedgeRamp(length, height, width, tileKey = 'BIRCH_RAMP', addLip = true) {
  const g = new THREE.Group();
  const hyp = Math.hypot(length, height);
  const slope = Math.atan2(height, length);
  const thickness = 0.36;
  const slab = makeRetroMesh(new THREE.BoxGeometry(hyp, thickness, width), tileKey);
  slab.rotation.z = slope;
  const nx = -Math.sin(slope), ny = Math.cos(slope);
  slab.position.set(-nx * (thickness * 0.5), height * 0.5 - ny * (thickness * 0.5), 0);
  g.add(slab);
  if (addLip) {
    const lip = makeRetroMesh(new THREE.BoxGeometry(0.14, 0.065, width), 'YELLOW_LIP');
    lip.position.set(length * 0.5 - 0.04, height - 0.02, 0);
    g.add(lip);
  }
  return g;
}

// Helper: build an elevated flat deck box with steel coping along its edges using the 8K Atlas
function makeDeckBox(lenX, height, widthZ, tileKey = 'DECK_GRIP', copingZ = true) {
  const g = new THREE.Group();
  const box = makeRetroMesh(new THREE.BoxGeometry(lenX, height, widthZ), tileKey);
  box.position.y = height * 0.5;
  g.add(box);
  if (copingZ) {
    for (const s of [-1, 1]) {
      const cop = makeRetroMesh(new THREE.BoxGeometry(lenX, 0.06, 0.06), 'STEEL_COPING');
      cop.position.set(0, height, s * (widthZ * 0.5 - 0.02));
      g.add(cop);
    }
  }
  return g;
}

// 1. CENTRAL PRO FUNBOX / PYRAMID TABLE (x = +14, z = 0) + DOUBLE GRIND RAILS
{
  const fb = new THREE.Group();
  const h = 0.78, w = 5.8, deckLen = 4.6, rampLen = 2.8;
  const deck = makeDeckBox(deckLen, h, w, 'DECK_GRIP', true);
  fb.add(deck);

  const upRamp = makeWedgeRamp(rampLen, h, w, 'PRO_KICKER_WOOD', true);
  upRamp.position.set(-(deckLen * 0.5 + rampLen * 0.5 - 0.05), 0, 0);
  fb.add(upRamp);

  const dnRamp = makeWedgeRamp(rampLen, h, w, 'PRO_KICKER_WOOD', true);
  dnRamp.rotation.y = Math.PI;
  dnRamp.position.set(+(deckLen * 0.5 + rampLen * 0.5 - 0.05), 0, 0);
  fb.add(dnRamp);

  for (const s of [-1, 1]) {
    const hip = makeWedgeRamp(2.4, h, deckLen, 'BIRCH_RAMP', true);
    hip.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    hip.position.set(0, 0, s * (w * 0.5 + 1.15));
    fb.add(hip);
  }

  fb.position.set(14.0, 0, 0);
  world.add(fb);
  kickers.push(fb);
  makeCollider(fb, 'kicker');
  // Funbox elevated steel coping ledges (North & South edges at y = 0.78m)
  registerGrindRail(14.0 - deckLen * 0.5, -(w * 0.5 - 0.02), 14.0 + deckLen * 0.5, -(w * 0.5 - 0.02), h, 0.055, 'DOUBLE PEG LEDGE!');
  registerGrindRail(14.0 - deckLen * 0.5, +(w * 0.5 - 0.02), 14.0 + deckLen * 0.5, +(w * 0.5 - 0.02), h, 0.055, 'DOUBLE PEG LEDGE!');

  // Flatbar Grind Rail right along the Funbox North Hip (x = 10.5..17.5, z = -4.6, y = 0.44m)
  const fbRail = new THREE.Group();
  const fbBar = makeRetroMesh(new THREE.BoxGeometry(7.0, 0.075, 0.075), 'GOLD_RAIL');
  fbBar.position.y = 0.44;
  for (const rx of [-3.1, 0.0, 3.1]) {
    const post = makeRetroMesh(new THREE.BoxGeometry(0.07, 0.44, 0.07), 'DARK_STEEL');
    post.position.set(rx, 0.22, 0);
    fbRail.add(post);
  }
  fbRail.add(fbBar);
  fbRail.position.set(14.0, 0, -4.6);
  world.add(fbRail);
  makeCollider(fbRail, 'rail');
  registerGrindRail(10.5, -4.6, 17.5, -4.6, 0.44, 0.055, 'DOUBLE PEG GRIND!');
}

// 2. X-GAMES BIG AIR STEP-UP / MEGA GAP TABLE (x = +29m, z = 0) + SIDE GRIND LEDGES
{
  const bigAir = new THREE.Group();
  const launch = makeWedgeRamp(3.4, 1.18, 6.2, 'PRO_KICKER_WOOD', true);
  launch.position.set(-3.8, 0, 0);
  const table = makeDeckBox(4.8, 1.22, 6.2, 'MEGA_WOOD', true);
  table.position.set(1.8, 0, 0);
  const landRamp = makeWedgeRamp(3.8, 1.22, 6.2, 'BIRCH_RAMP', true);
  landRamp.rotation.y = Math.PI;
  landRamp.position.set(6.05, 0, 0);
  bigAir.add(launch, table, landRamp);
  bigAir.position.set(29.0, 0, 0);
  world.add(bigAir);
  kickers.push(bigAir);
  makeCollider(bigAir, 'kicker');
}

// 3. EAST GIANT QUARTER PIPE WALL (x = +46m) & WEST MEGA ROLL-IN TOWER (x = -26m) WITH GRAFFITI BACKWALLS
{
  const qpE = new THREE.Group();
  const qw = 22.0, qh = 2.15;
  const r1 = makeWedgeRamp(4.6, qh, qw, 'MEGA_WOOD', true);
  r1.position.set(-2.3, 0, 0);
  const topDeck = makeDeckBox(3.2, qh, qw, 'DECK_GRIP', false);
  topDeck.position.set(1.55, 0, 0);
  const cop = makeRetroMesh(new THREE.BoxGeometry(0.09, 0.09, qw), 'STEEL_COPING');
  cop.position.set(-0.02, qh + 0.01, 0);
  const backWall = makeRetroMesh(new THREE.BoxGeometry(0.32, 3.2, qw), 'GRAFFITI_MURAL');
  backWall.position.set(3.05, 1.6, 0);
  qpE.add(r1, topDeck, cop, backWall);
  qpE.position.set(46.0, 0, 0);
  world.add(qpE);
  ramps.push(qpE);
  makeCollider(qpE, 'kicker');

  const qpW = new THREE.Group();
  const rW = makeWedgeRamp(4.8, 1.85, qw, 'MEGA_WOOD', true);
  rW.position.set(-2.4, 0, 0);
  const deckW = makeDeckBox(3.4, 1.85, qw, 'DECK_GRIP', false);
  deckW.position.set(1.65, 0, 0);
  const copW = makeRetroMesh(new THREE.BoxGeometry(0.09, 0.09, qw), 'STEEL_COPING');
  copW.position.set(-0.02, 1.86, 0);
  const wallW = makeRetroMesh(new THREE.BoxGeometry(0.32, 2.9, qw), 'GRAFFITI_MURAL');
  wallW.position.set(3.25, 1.45, 0);
  qpW.add(rW, deckW, copW, wallW);
  qpW.position.set(-26.0, 0, 0);
  qpW.rotation.y = Math.PI;
  world.add(qpW);
  ramps.push(qpW);
  makeCollider(qpW, 'kicker');
}

// 4. NORTH RHYTHM & SPINE TRANSFER LINE (z = -11.5m) — 4 consecutive wood/concrete spines
for (const [sx, sh, tKey] of [
  [-10.0, 0.72, 'BIRCH_RAMP'],
  [4.0,   0.85, 'PRO_KICKER_WOOD'],
  [18.0,  0.96, 'BIRCH_RAMP'],
  [33.0,  1.05, 'PRO_KICKER_WOOD'],
]) {
  const sp = new THREE.Group();
  const rA = makeWedgeRamp(2.5, sh, 4.2, tKey, true);
  rA.position.set(-1.30, 0, 0);
  const rB = makeWedgeRamp(2.5, sh, 4.2, tKey, true);
  rB.rotation.y = Math.PI;
  rB.position.set(1.30, 0, 0);
  const cop = makeRetroMesh(new THREE.BoxGeometry(0.16, sh + 0.02, 4.2), 'STEEL_COPING');
  cop.position.set(0, sh * 0.5, 0);
  sp.add(rA, rB, cop);
  sp.position.set(sx, 0, -11.5);
  world.add(sp);
  kickers.push(sp);
  makeCollider(sp, 'kicker');
}

// 5. SOUTH STREET PLAZA: MANUAL PAD + BANK-TO-BANK GAP + FLATBAR RAILS + WAXED LEDGES (z = +11.5m)
{
  const mp = new THREE.Group();
  const pad = makeDeckBox(6.4, 0.42, 3.4, 'DECK_GRIP', true);
  const kIn = makeWedgeRamp(1.8, 0.42, 3.4, 'BANK_CONCRETE', true);
  kIn.position.set(-4.05, 0, 0);
  const kOut = makeWedgeRamp(1.8, 0.42, 3.4, 'BANK_CONCRETE', true);
  kOut.rotation.y = Math.PI;
  kOut.position.set(4.05, 0, 0);
  mp.add(pad, kIn, kOut);
  mp.position.set(6.0, 0, 11.5);
  world.add(mp);
  kickers.push(mp);
  makeCollider(mp, 'kicker');
  registerGrindRail(6.0 - 3.2, 11.5 - 1.68, 6.0 + 3.2, 11.5 - 1.68, 0.42, 0.055, 'DOUBLE PEG LEDGE!');
  registerGrindRail(6.0 - 3.2, 11.5 + 1.68, 6.0 + 3.2, 11.5 + 1.68, 0.42, 0.055, 'DOUBLE PEG LEDGE!');

  const b2b = new THREE.Group();
  const bUp = makeWedgeRamp(2.5, 0.78, 3.8, 'BANK_CONCRETE', true);
  bUp.position.set(-2.5, 0, 0);
  const bDn = makeWedgeRamp(2.5, 0.78, 3.8, 'BANK_CONCRETE', true);
  bDn.rotation.y = Math.PI;
  bDn.position.set(2.5, 0, 0);
  b2b.add(bUp, bDn);
  b2b.position.set(24.0, 0, 11.5);
  world.add(b2b);
  kickers.push(b2b);
  makeCollider(b2b, 'kicker');

  const railGrp = new THREE.Group();
  const bar = makeRetroMesh(new THREE.BoxGeometry(6.4, 0.08, 0.08), 'GOLD_RAIL');
  bar.position.y = 0.42;
  const p1 = makeRetroMesh(new THREE.BoxGeometry(0.08, 0.42, 0.08), 'DARK_STEEL');
  p1.position.set(-2.8, 0.21, 0);
  const p2 = makeRetroMesh(new THREE.BoxGeometry(0.08, 0.42, 0.08), 'DARK_STEEL');
  p2.position.set(2.8, 0.21, 0);
  railGrp.add(bar, p1, p2);
  railGrp.position.set(-6.0, 0, 9.5);
  world.add(railGrp);
  makeCollider(railGrp, 'rail');
  registerGrindRail(-9.2, 9.5, -2.8, 9.5, 0.42, 0.055, 'DOUBLE PEG GRIND!');

  // Street Grind Ledge / Waxed Curb along the main runway (x = 1.5..7.5, z = 2.6, y = 0.36m)
  const ledgeGrp = new THREE.Group();
  const ledgeBox = makeDeckBox(6.0, 0.36, 0.75, 'BANK_CONCRETE', true);
  ledgeGrp.add(ledgeBox);
  ledgeGrp.position.set(4.5, 0, 2.6);
  world.add(ledgeGrp);
  makeCollider(ledgeGrp, 'rail');
  registerGrindRail(1.5, 2.6 - 0.36, 7.5, 2.6 - 0.36, 0.36, 0.055, 'DOUBLE PEG LEDGE!');
  registerGrindRail(1.5, 2.6 + 0.36, 7.5, 2.6 + 0.36, 0.36, 0.055, 'DOUBLE PEG LEDGE!');
}

// 6. JERSEY BARRIERS & BRICK PERIMETER WALLS (all mapped to the 8K Atlas)
for (const [bx, bz, byaw] of [
  [24.0, 11.5, 0],
  [-11.0, -4.5, 0.3],
  [2.5, -5.8, -0.2],
  [36.0, -6.2, 0.15],
  [-3.5, 4.8, 0],
]) {
  const b = new THREE.Group();
  const block = makeRetroMesh(new THREE.BoxGeometry(0.42, 0.55, 1.85), 'JERSEY_BARRIER');
  block.position.y = 0.275;
  b.add(block);
  b.position.set(bx, 0, bz);
  b.rotation.y = byaw;
  world.add(b); barriers.push(b);
  makeCollider(b, 'block');
}

for (const [wx, wz, lx, lz] of [
  [10.0, -22.0, 84.0, 0.6],
  [10.0,  22.0, 84.0, 0.6],
  [-31.0, 0.0,  0.6, 44.0],
  [51.0,  0.0,  0.6, 44.0],
]) {
  const wGeo = new THREE.BoxGeometry(lx, 0.95, lz);
  wGeo.translate(0, 0.475, 0);
  const wMesh = makeRetroMesh(wGeo, 'BRICK_WALL');
  wMesh.position.set(wx, 0, wz);
  world.add(wMesh);
  makeCollider(wMesh, 'block');
}

// 7. KNOCKABLE CONES scattered around the skatepark lines (+5 pts each, mapped to CONE_ORANGE in 8K Atlas)
const coneCoords = [
  [5.0, 2.2], [5.0, -2.2], [8.5, 2.5], [8.5, -2.5],
  [14.0, 4.2], [14.0, -4.2], [22.0, 2.4], [22.0, -2.4],
  [0.0, 8.5], [12.0, 8.5], [0.0, -8.5], [14.0, -8.5],
  [-12.0, 2.5], [-12.0, -2.5], [-16.0, 0.0], [26.0, 0.0],
];
for (const [cx, cz] of coneCoords) {
  const cGeo = new THREE.ConeGeometry(0.09, 0.28, 12);
  cGeo.translate(0, 0.14, 0);
  const c = makeRetroMesh(cGeo, 'CONE_ORANGE');
  c.position.set(cx, 0, cz);
  c.userData.homeX = cx;
  c.userData.homeZ = cz;
  world.add(c); cones.push(c);
  makeCollider(c, 'cone');
}

// 8. SKATEPARK FLOODLIGHT TOWERS (poles mapped to DARK_STEEL in the 8K Atlas)
const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff6dd });
for (const [lx, lz] of [[-24, -19], [42, -19], [-24, 19], [42, 19]]) {
  const tower = new THREE.Group();
  const pole = makeRetroMesh(new THREE.CylinderGeometry(0.12, 0.18, 9.5, 8), 'DARK_STEEL');
  pole.position.y = 4.75;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.35, 1.4), lampMat);
  head.position.set(0, 9.5, 0);
  head.lookAt(10, 0, 0);
  tower.add(pole, head);
  tower.position.set(lx, 0, lz);
  world.add(tower);
}

}

// 9. RETRO WORLD DRESSING — gradient sky, sun, hills, trees, town, clouds, bunting & floor paint
const retroSky = (() => {
  const geo = new THREE.SphereGeometry(100, 18, 12);
  const stops = [[-1, '#b9c7d2'], [0, '#e2d2bc'], [0.08, '#b9cbd8'], [0.35, '#8fb0cc'], [1, '#5f88b0']];
  const ca = new THREE.Color(), cb = new THREE.Color(), cols = [];
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 100;
    let k = 1;
    while (k < stops.length - 1 && y > stops[k][0]) k++;
    const [y0, c0] = stops[k - 1], [y1, c1] = stops[k];
    ca.set(c0).lerp(cb.set(c1), THREE.MathUtils.clamp((y - y0) / (y1 - y0), 0, 1));
    cols.push(ca.r, ca.g, ca.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  const sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -10;
  const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(7, 10),
    new THREE.MeshBasicMaterial({ color: 0xfff0d6, fog: false, depthWrite: false }));
  sunDisc.position.set(8, 14, 9).normalize().multiplyScalar(92);
  sunDisc.lookAt(0, 0, 0);
  sunDisc.renderOrder = -9;
  sky.add(sunDisc);
  scene.add(sky);
  return sky;
})();

if (PARK_ID === 'pro') {
  const grass = makeRetroMesh(new THREE.PlaneGeometry(420, 420, 42, 42), 'GRASS');
  grass.rotation.x = -Math.PI / 2;
  grass.position.set(10, -0.03, 0);
  grass.castShadow = false;
  world.add(grass);

  const hillMats = ['#5b7247', '#506640', '#647a4f', '#7f93a3', '#91a2b0'].map((c) =>
    retroize(new THREE.MeshLambertMaterial({ color: c, flatShading: true, fog: false })));
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + rr() * 0.2;
    const far = i % 2 === 0;
    const r = far ? 150 : 115;
    const hill = new THREE.Mesh(
      new THREE.ConeGeometry(far ? 40 + rr() * 18 : 24 + rr() * 12, far ? 34 + rr() * 16 : 16 + rr() * 10, 6, 1),
      hillMats[far ? 3 + ((i >> 1) % 2) : (i >> 1) % 3]);
    hill.position.set(10 + Math.cos(a) * r, -1, Math.sin(a) * r);
    hill.rotation.y = rr() * Math.PI;
    world.add(hill);
  }

  // Painted floor graphics: runway lanes, start checker and colored plaza zones
  const paint = (w, d, x, z, color) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), retroize(new THREE.MeshLambertMaterial({
      color, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.004, z);
    m.receiveShadow = true;
    world.add(m);
  };
  paint(70, 0.18, 8, -1.75, 0xb8a04a);
  paint(70, 0.18, 8, 1.75, 0xb8a04a);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) {
    paint(0.44, 0.44, -20 + j * 0.44, -1.54 + i * 0.44, (i + j) % 2 ? 0xd8d4ca : 0x1e1f22);
  }
}

const retroClouds = [];
{
  const cloudMat = retroize(new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x6a737c, flatShading: true, fog: false }));
  const puff = new THREE.IcosahedronGeometry(1, 0);
  for (let i = 0; i < 16; i++) {
    const cl = new THREE.Group();
    const n = 3 + ((rr() * 3) | 0);
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(puff, cloudMat);
      const s = 2.2 + rr() * 2.4;
      m.scale.set(s * 1.3, s * 0.8, s);
      m.position.set((k - n / 2) * 2.6 + rr(), rr() * 1.2, rr() * 2 - 1);
      cl.add(m);
    }
    cl.position.set(-80 + rr() * 180, 32 + rr() * 16, -80 + rr() * 160);
    cl.userData.speed = 0.6 + rr() * 0.9;
    scene.add(cl);
    retroClouds.push(cl);
  }
}

function updateRetroScenery(dt) {
  retroSky.position.copy(camera.position);
  for (const cl of retroClouds) {
    cl.position.x += cl.userData.speed * dt;
    if (cl.position.x > 110) cl.position.x = -90;
  }
}

// 10. URBAN LOW-POLY PLAZA (default park) — brings its own sky, lighting, colliders & grind rails
if (PARK_ID === 'urban') {
  retroSky.visible = false;
  for (const cl of retroClouds) cl.visible = false;
  buildUrbanPark({ renderer, scene, world, sun, makeCollider, registerGrindRail, boostPads, cones, kickers, barriers });
}

// ---------- model ----------
const bike = new THREE.Group();
scene.add(bike);

const shadowTex = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,.45)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(cv);
})();
const blob = new THREE.Mesh(
  new THREE.PlaneGeometry(1.85, 0.95),
  new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
blob.rotation.x = -Math.PI / 2;
blob.position.y = 0.003;
blob.visible = false;   // contact shadow disabled
blob.layers.disable(0); // stays hidden even when gameplay code toggles .visible

let mixer, actions = {}, steerNode, barSpinNode, rootNode, crankNode, pedalLNode, pedalRNode;
let clipList = [];
let ready = false;

const restTransforms = new Map();

function saveRestTransforms(root) {
  root.traverse((obj) => {
    if (obj.isBone || (obj.name && (obj.name.startsWith('CTRL_') || obj.name.startsWith('BMX_') || obj.name === 'Rider'))) {
      restTransforms.set(obj.name || obj.uuid, {
        obj,
        pos: obj.position.clone(),
        quat: obj.quaternion.clone(),
        scale: obj.scale.clone(),
      });
    }
  });
}

function restoreRestTransforms() {
  for (const { obj, pos, quat, scale } of restTransforms.values()) {
    obj.position.copy(pos);
    obj.quaternion.copy(quat);
    obj.scale.copy(scale);
  }
}

function smoothstep01(x) {
  const t = THREE.MathUtils.clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

// ============================================================================
// LIGHTWEIGHT PHYSICS ENGINE
// - RigidBody: linear/angular integration + ground-plane contact impulses
//   (restitution + Coulomb-ish friction + angular impulse r x J)
// - Bicycle roll dynamics: real inverted-pendulum + centripetal righting.
//   Equilibrium cornering:  tan(phi_eq) = a_lat / g
//   Roll acceleration:      phi_ddot = (g/H) sin(phi) - (a_lat/H) cos(phi) + control
//   The bike turns where it leans:  yawRate = a_lat / v
// ============================================================================
const GRAV = 9.81;
const H_COM = 0.95;        // combined bike+rider centre-of-mass height (m)
const MAX_LAT_ACC = 5.4;   // tyre lateral grip limit (m/s^2) ~0.55g
const GRIP_LEAN = 0.82;    // ~47deg: past this the tyres wash out

class RigidBody {
  constructor(obj, o = {}) {
    this.obj = obj;
    this.vel = new THREE.Vector3();       // ground-frame linear velocity
    this.angVel = new THREE.Vector3();    // world-frame angular velocity
    this.mass = o.mass ?? 1;
    this.invMass = 1 / this.mass;
    this.restitution = o.restitution ?? 0.22;
    this.friction = o.friction ?? 0.82;
    this.linDamp = o.linDamp ?? 0.05;
    this.angDamp = o.angDamp ?? 0.9;
    this.groundY = o.groundY ?? 0;
    this.contacts = [];                   // spheres {p: local, r: world-units}
    this.sleeping = false;
    this.sleepTime = 0;
    this.airborne = true;
    this._w = new THREE.Vector3();
    this._r = new THREE.Vector3();
    this._vp = new THREE.Vector3();
    this._q = new THREE.Quaternion();
  }
  addContact(localPoint, radius, label = '') {
    this.contacts.push({ p: localPoint.clone(), r: radius, label });
  }
  step(dt, scrollSpeed, useObstacles = false) {
    if (this.sleeping) return;
    this.vel.y -= GRAV * dt;
    this.vel.multiplyScalar(Math.max(0, 1 - this.linDamp * dt));
    this.obj.position.addScaledVector(this.vel, dt);
    this.obj.position.x -= scrollSpeed * dt; // world keeps scrolling under free bodies

    const wlen = this.angVel.length();
    if (wlen > 1e-4) {
      this._q.setFromAxisAngle(this._w.copy(this.angVel).divideScalar(wlen), wlen * dt);
      this.obj.quaternion.premultiply(this._q);
      this.angVel.multiplyScalar(Math.max(0, 1 - this.angDamp * dt));
    }

    this.obj.updateMatrixWorld(true);
    let touching = false;
    for (const c of this.contacts) {
      const pw = this._w.copy(c.p).applyMatrix4(this.obj.matrixWorld);
      const pen = this.groundY + c.r - pw.y;
      if (pen <= 0) continue;
      touching = true;
      this.obj.position.y += pen * 0.8;
      const r = this._r.copy(pw).sub(this.obj.position);
      const vp = this._vp.copy(this.angVel).cross(r).add(this.vel);
      if (vp.y >= 0) continue;
      const rL2 = Math.max(r.lengthSq(), 0.02);
      const iEff = this.mass * rL2 * 0.55;
      const kn = this.invMass + rL2 / iEff;
      const j = -(1 + this.restitution) * vp.y / kn;
      this.vel.y += j * this.invMass;
      this.angVel.x += -r.z * j * this.invMass * 1.6; // r x (0, j, 0)
      this.angVel.z += r.x * j * this.invMass * 1.6;
      vp.y = 0;
      const f = Math.min(0.9, this.friction * (0.35 + 4 * dt));
      this.vel.x -= vp.x * f * 0.6;
      this.vel.z -= vp.z * f * 0.6;
      this.angVel.multiplyScalar(1 - f * 0.3);
    }

    // rigid bodies also cannot pass through obstacle primitives:
    // contact spheres vs the same exact mesh SDFs
    if (useObstacles) {
      for (const ob of colliders) {
        if (ob.kind === 'cone' || ob.obj.userData.flying) continue;
        if (ob.box) {
          const p = this.obj.position;
          if (p.x < ob.box.min.x - 1.5 || p.x > ob.box.max.x + 1.5 ||
              p.z < ob.box.min.z - 1.5 || p.z > ob.box.max.z + 1.5) continue;
        }
        ob.obj.updateMatrixWorld(true);
        for (const c of this.contacts) {
          const pw = this._w.copy(c.p).applyMatrix4(this.obj.matrixWorld);
          for (const m of ob.parts) {
            _pl.copy(pw);
            m.worldToLocal(_pl);
            const pen = c.r - m.userData.sdf(_pl);
            if (pen <= 0) continue;
            touching = true;
            sdfNormal(m, _pl, _n);
            this.obj.position.addScaledVector(_n, pen * 0.8);
            const r = this._r.copy(pw).sub(this.obj.position);
            const vp = this._vp.copy(this.angVel).cross(r).add(this.vel);
            const vn = vp.dot(_n);
            if (vn < 0) {
              const j = -(1 + this.restitution) * vn / (this.invMass * 2.2);
              this.vel.addScaledVector(_n, j * this.invMass);
              this.vel.multiplyScalar(1 - this.friction * 0.12);
              this.angVel.multiplyScalar(0.88);
            }
          }
        }
      }
    }

    this.airborne = !touching;
    const quiet = touching && this.vel.lengthSq() < 0.15 && this.angVel.lengthSq() < 1.6;
    this.sleepTime = quiet ? this.sleepTime + dt : Math.max(0, this.sleepTime - dt);
    if (this.sleepTime > 0.5) this.sleeping = true;
  }
}

// Crash/bail runtime: rider detaches from the bike graph and both become
// free rigid bodies until they sleep, then we snap back to riding.
const bail = {
  type: null, t: 0, resetDone: false,
  fade: 'none', fadeT: 0,
  bikeBody: null, riderBody: null,
  riderNode: null, riderParent: null,
  riderSaved: { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scale: new THREE.Vector3() },
  coneBodies: [],
};
const fadeEl = document.getElementById('fade');
let gltfScene = null;
const flailBones = [];

// ---------- foot-down stand pose (stopped bike, feet planted beside it) ----------
// Upper body (hips/spine/head): world-space deltas from the attack stance.
// Legs: analytic two-bone IK — ankle target beside the bike on the ground,
// knee aimed at a forward pole. Feet keep a counter-roll delta to stay flat.
const stopPose = [];
const legIK = [];
const armIK = [];
function buildStopPose(root) {
  stopPose.length = 0;
  legIK.length = 0;
  armIK.length = 0;
  // capture the Pedal_Loop t=0 attack stance as the reference frame
  root.updateMatrixWorld(true);
  const _d = new THREE.Quaternion(), _wq = new THREE.Quaternion();
  for (const [bn, ax, ay, az, ang] of [
    ['mixamorigHips',       0, 0, 1, 0.06],
    ['mixamorigSpine',      0, 0, 1, 0.16],
    ['mixamorigSpine1',     0, 0, 1, 0.14],
    ['mixamorigSpine2',     0, 0, 1, 0.14],
    ['mixamorigHead',       0, 0, 1, 0.10],
    ['mixamorigLeftFoot',   1, 0, 0, 0.55],  // counter-roll: sole flat on ground
    ['mixamorigRightFoot',  1, 0, 0, -0.55],
  ]) {
    const b = root.getObjectByName(bn);
    if (!b) continue;
    b.getWorldQuaternion(_wq);
    _d.setFromAxisAngle(new THREE.Vector3(ax, ay, az).normalize(), ang);
    const entry = { bone: b, qWorld: _d.multiply(_wq).clone() };
    if (bn === 'mixamorigHips') {
      // store base local pos + a WORLD-space delta, resolved per-frame into
      // parent space — absolute world anchors would detach rider from bike
      entry.posLocal = b.position.clone();
      entry.posDeltaWorld = new THREE.Vector3(0, -0.15, 0);
    }
    stopPose.push(entry);
  }

  const arm = root.getObjectByName('Rider');
  if (arm) {
    const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
    for (const [side, sgn] of [['Left', 1], ['Right', -1]]) {
      const up = root.getObjectByName('mixamorig' + side + 'UpLeg');
      const lg = root.getObjectByName('mixamorig' + side + 'Leg');
      const ft = root.getObjectByName('mixamorig' + side + 'Foot');
      if (!up || !lg || !ft) continue;
      const aLen = up.getWorldPosition(_a).distanceTo(lg.getWorldPosition(_b));
      const bLen = lg.getWorldPosition(_b).distanceTo(ft.getWorldPosition(_c));
      const pedalNode = side === 'Left' ? pedalLNode : pedalRNode;
      const ankleInPedal = pedalNode ? pedalNode.worldToLocal(_c.clone()) : new THREE.Vector3();
      // ankle target: ~0.42 further out from the current stance, on the ground,
      // stored in armature space so it follows the bike's transform
      _c.x += 0.02; _c.y = 0.055; _c.z += sgn * 0.42;
      const ankleLocal = arm.worldToLocal(_c.clone());
      const poleLocal = new THREE.Vector3(1, -0.25, sgn * 0.4).normalize();
      legIK.push({ up, lg, ft, aLen, bLen, ankleLocal, ankleInPedal, pedalNode, poleLocal, arm });
    }
    if (steerNode) {
      steerNode.updateWorldMatrix(true, false);
      const stInvQ = steerNode.getWorldQuaternion(new THREE.Quaternion()).invert();
      for (const [side, sgn] of [['Left', 1], ['Right', -1]]) {
        const up = root.getObjectByName('mixamorig' + side + 'Arm');
        const fa = root.getObjectByName('mixamorig' + side + 'ForeArm');
        const hd = root.getObjectByName('mixamorig' + side + 'Hand');
        if (!up || !fa || !hd) continue;
        const aLen = up.getWorldPosition(_a).distanceTo(fa.getWorldPosition(_b));
        const bLen = fa.getWorldPosition(_b).distanceTo(hd.getWorldPosition(_c));
        const wristInSteer = steerNode.worldToLocal(_c.clone());
        const handQuatInSteer = stInvQ.clone().multiply(hd.getWorldQuaternion(new THREE.Quaternion()));
        const poleDirW = _b.clone().sub(_a).add(new THREE.Vector3(-0.12, -0.10, -sgn * 0.22)).normalize();
        const poleLocal = poleDirW.transformDirection(arm.matrixWorld.clone().invert());
        armIK.push({ up, fa, hd, aLen, bLen, wristInSteer, handQuatInSteer, poleLocal, arm });
      }
    }
  }
}

const _sq = new THREE.Quaternion(), _sp = new THREE.Quaternion();
const _sv = new THREE.Vector3(), _sv2 = new THREE.Vector3();
const _ih = new THREE.Vector3(), _it = new THREE.Vector3(), _ik = new THREE.Vector3();
const _id = new THREE.Vector3(), _ip = new THREE.Vector3(), _is = new THREE.Vector3();
const _iq = new THREE.Quaternion(), _ipq = new THREE.Quaternion(), _iw = new THREE.Vector3();

function _aimBone(bone, targetW, w) {
  // rotate bone's world quat so its +Y axis points at targetW (minimal arc)
  bone.getWorldQuaternion(_iq);
  bone.getWorldPosition(_iw);
  _is.set(0, 1, 0).applyQuaternion(_iq);
  _id.copy(targetW).sub(_iw).normalize();
  _ipq.setFromUnitVectors(_is, _id);
  _sq.copy(_ipq).multiply(_iq);                    // new world quat
  bone.parent.getWorldQuaternion(_ipq).invert();
  _sp.copy(_ipq).multiply(_sq);                    // -> local
  bone.quaternion.slerp(_sp, w);
}

function applyLegIK(w) {
  for (const l of legIK) {
    l.arm.updateWorldMatrix(true, false);
    _it.copy(l.ankleLocal);
    l.arm.localToWorld(_it);                          // ankle target, world
    l.up.getWorldPosition(_ih);
    const D = Math.min(_it.distanceTo(_ih), l.aLen + l.bLen - 0.001);
    _id.copy(_it).sub(_ih).normalize();
    _ip.copy(l.poleLocal).transformDirection(l.arm.matrixWorld);
    const cosA = THREE.MathUtils.clamp(
      (l.aLen * l.aLen + D * D - l.bLen * l.bLen) / (2 * l.aLen * D), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    _is.copy(_ip).addScaledVector(_id, -_ip.dot(_id)).normalize();
    _ik.copy(_ih).addScaledVector(_id, l.aLen * cosA).addScaledVector(_is, l.aLen * sinA);
    _aimBone(l.up, _ik, w);
    _aimBone(l.lg, _it, w);
  }
}

function applyPedalLegIK(w) {
  if (!crankNode || w <= 0.001) return;
  crankNode.updateWorldMatrix(true, true);
  for (const l of legIK) {
    if (!l.pedalNode) continue;
    l.arm.updateWorldMatrix(true, false);
    l.up.parent.updateWorldMatrix(true, false);
    _it.copy(l.ankleInPedal);
    l.pedalNode.localToWorld(_it);                    // live pedal ankle target in world space
    l.up.getWorldPosition(_ih);
    const D = Math.min(_it.distanceTo(_ih), l.aLen + l.bLen - 0.001);
    _id.copy(_it).sub(_ih).normalize();
    _ip.copy(l.poleLocal).transformDirection(l.arm.matrixWorld).normalize();
    const cosA = THREE.MathUtils.clamp(
      (l.aLen * l.aLen + D * D - l.bLen * l.bLen) / (2 * l.aLen * D), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    _is.copy(_ip).addScaledVector(_id, -_ip.dot(_id)).normalize();
    _ik.copy(_ih).addScaledVector(_id, l.aLen * cosA).addScaledVector(_is, l.aLen * sinA);
    _aimBone(l.up, _ik, w);
    l.up.updateWorldMatrix(false, true);
    _aimBone(l.lg, _it, w);
    l.lg.updateWorldMatrix(false, true);
  }
}

const _stQ = new THREE.Quaternion(), _stAxis = new THREE.Vector3(0, 1, 0);
function applySteerAndArmIK(steerRad, w = 1.0, keepCurrentSteer = false) {
  if (!steerNode || !armIK.length) return;
  if (!keepCurrentSteer) {
    // In glTF Y-up space, CTRL_Steer's local +Y axis is the head-tube steerer axis (+Y = turn left, -Y = turn right)
    _stQ.setFromAxisAngle(_stAxis, steerRad);
    steerNode.quaternion.copy(_stQ);
  }
  steerNode.updateWorldMatrix(true, true);

  for (let idx = 0; idx < armIK.length; idx++) {
    const a = armIK[idx];
    a.arm.updateWorldMatrix(true, false);
    a.up.parent.updateWorldMatrix(true, false);
    _it.copy(a.wristInSteer);
    steerNode.localToWorld(_it);                      // wrist anchor on handlebar in world space
    a.up.getWorldPosition(_ih);                       // shoulder joint in world space
    const D = Math.min(_it.distanceTo(_ih), a.aLen + a.bLen - 0.0005);
    _id.copy(_it).sub(_ih).normalize();
    _ip.copy(a.poleLocal).transformDirection(a.arm.matrixWorld).normalize();
    const cosA = THREE.MathUtils.clamp(
      (a.aLen * a.aLen + D * D - a.bLen * a.bLen) / (2 * a.aLen * D), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    _is.copy(_ip).addScaledVector(_id, -_ip.dot(_id)).normalize();
    _ik.copy(_ih).addScaledVector(_id, a.aLen * cosA).addScaledVector(_is, a.aLen * sinA);
    _aimBone(a.up, _ik, w);
    a.up.updateWorldMatrix(false, true);
    _aimBone(a.fa, _it, w);
    a.fa.updateWorldMatrix(false, true);

    // Lock hand orientation onto the rotated handlebar grip frame
    steerNode.getWorldQuaternion(_sq).multiply(a.handQuatInSteer);
    a.hd.parent.getWorldQuaternion(_ipq).invert();
    _sp.copy(_ipq).multiply(_sq);
    a.hd.quaternion.slerp(_sp, w);
  }
}

function applyStopPose(w) {
  // bones processed in hierarchy order: parents are already posed when
  // children resolve their world target into local space
  for (const p of stopPose) {
    p.bone.parent.getWorldQuaternion(_sq).invert();
    _sp.copy(_sq).multiply(p.qWorld);           // desired world -> local
    p.bone.quaternion.slerp(_sp, w);
    if (p.posDeltaWorld) {
      // world-space delta -> parent-local delta (unrotate + unscale)
      _sv.copy(p.posDeltaWorld).applyQuaternion(_sq);
      p.bone.parent.getWorldScale(_sv2);
      _sv.divide(_sv2).add(p.posLocal);
      p.bone.position.lerp(_sv, w);
    }
  }
  applyLegIK(w);
}

// ============================================================================
// FALL ENGINE — dynamic crash analysis + procedural full-body IK
// Every airborne frame it integrates the ballistic trajectory AND the tumble
// quaternion to find WHICH body part reaches the terrain first, plus when /
// where / how hard. Then it solves two-bone IK + world-space bone aims so the
// rider reaches out with the arms to brace, plants the first wrist that hits
// and folds over it, jackknifes the spine into the momentum, tucks the chin,
// and drags the limbs along the ground while sliding out. Nothing is keyed
// per crash type — the fall direction, speed, spin and predicted impact part
// decide the pose every frame.
// ============================================================================
const _fA = new THREE.Vector3(), _fB = new THREE.Vector3(), _fC = new THREE.Vector3();
const _fD = new THREE.Vector3(), _fE = new THREE.Vector3(), _fP = new THREE.Vector3();
const _fQ1 = new THREE.Quaternion(), _fQ2 = new THREE.Quaternion(), _fQ3 = new THREE.Quaternion();
const _UP = new THREE.Vector3(0, 1, 0);

function solveTwoBoneIK(ch, targetW, poleW, w) {
  if (w <= 0.001) return;
  ch.up.getWorldPosition(_ih);
  _it.copy(targetW);
  const D = Math.min(_it.distanceTo(_ih), ch.aLen + ch.bLen - 0.001);
  _id.copy(_it).sub(_ih).normalize();
  _ip.copy(poleW).normalize();
  const cosA = THREE.MathUtils.clamp(
    (ch.aLen * ch.aLen + D * D - ch.bLen * ch.bLen) / (2 * ch.aLen * D), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  _is.copy(_ip).addScaledVector(_id, -_ip.dot(_id));
  if (_is.lengthSq() < 1e-6) _is.crossVectors(_id, _UP);
  _is.normalize();
  _ik.copy(_ih).addScaledVector(_id, ch.aLen * cosA).addScaledVector(_is, ch.aLen * sinA);
  _aimBone(ch.up, _ik, w);
  ch.up.updateWorldMatrix(false, true);
  _aimBone(ch.mid, _it, w);
  ch.mid.updateWorldMatrix(false, true);
}

const fallEngine = {
  active: false, t: 0,
  phase: 'air', phaseT: 0,              // air -> brace -> impact -> slide -> settle
  body: null, node: null,
  scale: new THREE.Vector3(1, 1, 1),
  arms: [], legs: [], spine: [], head: null, hipsB: null,
  pred: { t: Infinity, point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0),
          vel: new THREE.Vector3(), part: 'body', quat: new THREE.Quaternion() },
  braceW: 0, tuckW: 0, masterW: 0, curl: 0, curlVel: 0,
  squash: 0, squashVel: 0, hitStop: 0, prevAir: true, airVy: 0,
  impactDone: false, impactSpeed: 0,
  dirs: { fwd: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), side: new THREE.Vector3(0, 0, 1) },
  velN: new THREE.Vector3(1, 0, 0), velH: new THREE.Vector3(1, 0, 0),

  begin(body, node) {
    const mk = (a, b, c, side) => {
      const A = node.getObjectByName(a), B = node.getObjectByName(b), C = node.getObjectByName(c);
      if (!A || !B || !C) return null;
      const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
      A.getWorldPosition(va); B.getWorldPosition(vb); C.getWorldPosition(vc);
      return { up: A, mid: B, end: C, side,
               aLen: va.distanceTo(vb), bLen: vb.distanceTo(vc),
               planted: false, plantPoint: new THREE.Vector3(), give: 0, giveVel: 0 };
    };
    this.arms.length = this.legs.length = this.spine.length = 0;
    for (const [s, sgn] of [['Left', 1], ['Right', -1]]) {
      const arm = mk(`mixamorig${s}Arm`, `mixamorig${s}ForeArm`, `mixamorig${s}Hand`, sgn);
      if (arm) this.arms.push(arm);
      const leg = mk(`mixamorig${s}UpLeg`, `mixamorig${s}Leg`, `mixamorig${s}Foot`, sgn);
      if (leg) this.legs.push(leg);
    }
    for (const bn of ['mixamorigSpine', 'mixamorigSpine1', 'mixamorigSpine2']) {
      const b = node.getObjectByName(bn); if (b) this.spine.push(b);
    }
    this.head = node.getObjectByName('mixamorigHead');
    this.hipsB = node.getObjectByName('mixamorigHips');
    this.body = body; this.node = node;
    node.getWorldScale(this.scale);
    this.t = 0; this.phase = 'air'; this.phaseT = 0;
    this.braceW = this.tuckW = this.curl = this.curlVel = 0; this.masterW = 0;
    this.squash = this.squashVel = this.hitStop = 0;
    this.prevAir = true; this.airVy = 0;
    this.impactDone = false; this.impactSpeed = 0;
    this.pred.t = Infinity; this.pred.part = 'body';
    this._bodyDirs();
    this.analyze();
    this.active = this.arms.length + this.legs.length > 0;
  },

  end() {
    if (this.node) this.node.scale.copy(this.scale);
    this.active = false;
    this.body = this.node = null;
    this.arms.length = this.legs.length = this.spine.length = 0;
    this.head = this.hipsB = null;
  },

  _bodyDirs() {
    this.node.getWorldQuaternion(_fQ1);
    this.dirs.fwd.set(1, 0, 0).applyQuaternion(_fQ1);
    this.dirs.up.set(0, 1, 0).applyQuaternion(_fQ1);
    this.dirs.side.set(0, 0, 1).applyQuaternion(_fQ1);
  },

  _classOf(label) {
    if (/Hand|ForeArm/.test(label)) return 'hands';
    if (/Foot|Leg|Toes/.test(label)) return 'feet';
    if (/Head|Neck/.test(label)) return 'head';
    return 'body';
  },

  // Ballistic + tumble forecast: march the rigid body forward at 1/45s steps,
  // integrate the tumble quaternion like RigidBody does, test every labeled
  // contact sphere against the terrain SDFs and keep the first hit.
  analyze() {
    const rb = this.body;
    const px = rb.obj.position, vx = rb.vel, wx = rb.angVel;
    const wlen = wx.length();
    _fQ2.copy(rb.obj.quaternion);
    const h = 1 / 45;
    let hit = false;
    for (let k = 1; k <= 27 && !hit; k++) {
      const t = k * h;
      if (wlen > 1e-3) {
        _fQ3.setFromAxisAngle(_fE.copy(wx).divideScalar(wlen), wlen * h);
        _fQ2.premultiply(_fQ3);
      }
      _fA.set(px.x + vx.x * t, px.y + vx.y * t - 4.905 * t * t, px.z + vx.z * t);
      for (const c of rb.contacts) {
        _fB.copy(c.p).multiply(this.scale).applyQuaternion(_fQ2).add(_fA);
        const surf = sampleTerrainSurfaceAt(_fB.x, _fB.z, _fB.y + 0.05, _fC);
        if (_fB.y - c.r <= surf.y + 0.002) {
          this.pred.t = t;
          this.pred.point.set(_fB.x, surf.y, _fB.z);
          this.pred.normal.copy(_fC);
          this.pred.vel.set(vx.x, vx.y - 9.81 * t, vx.z);
          this.pred.part = this._classOf(c.label);
          this.pred.quat.copy(_fQ2);
          hit = true;
          break;
        }
      }
    }
    if (!hit) this.pred.t = Infinity; // impact beyond the ~0.6s reaction window
  },

  update(dt) {
    if (!this.active) return;
    this.t += dt; this.phaseT += dt;
    const rb = this.body;
    const speed = rb.vel.length();
    const hspeed = Math.hypot(rb.vel.x, rb.vel.z);
    if (speed > 0.05) {
      this.velN.copy(rb.vel).divideScalar(speed);
      if (hspeed > 0.1) this.velH.set(rb.vel.x, 0, rb.vel.z).normalize();
    }
    this._bodyDirs();
    const grounded = !rb.airborne;

    // ---- RUBBER CORE: squash & stretch spring on the whole rider node ----
    // impulse on every ground touch (first hit + each bounce), decaying spring
    // makes the body compress Y / bulge XZ like a rubber ball, then rebound.
    if (grounded && this.prevAir && this.impactDone && this.airVy < -1.6) {
      this.squashVel += Math.min(0.5, -this.airVy * 0.055);
    }
    this.prevAir = rb.airborne;
    if (!grounded) this.airVy = rb.vel.y;
    const sqAcc = -240 * this.squash - 15 * this.squashVel;
    this.squashVel += sqAcc * dt;
    this.squash = THREE.MathUtils.clamp(this.squash + this.squashVel * dt, -0.4, 1.0);
    const sy = this.scale.y * Math.max(0.55, 1 - this.squash * 0.5);
    const sxz = 1 + this.squash * 0.30;
    this.node.scale.set(this.scale.x * sxz, sy, this.scale.z * sxz);

    if (!grounded) {
      this.analyze();
      // Brace when the predicted hit enters the reaction window; tuck instead
      // when the fall is head/body-first, too fast to reach, or spinning hard.
      const wantBrace = this.pred.t < 0.5 && this.t > 0.10;
      this.braceW += ((wantBrace ? 1 : 0) - this.braceW) * Math.min(1, dt * 6.5);
      const wantTuck = this.pred.part === 'head' || this.pred.part === 'body' ||
                       this.pred.t < 0.16 || rb.angVel.length() > 7.5 || speed > 9.5;
      this.tuckW += ((wantTuck ? 1 : 0) - this.tuckW) * Math.min(1, dt * 4.5);
      this.phase = this.braceW > 0.4 ? 'brace' : 'air';
      this.masterW = Math.min(1, this.masterW + dt * 5);
      this.curl += (0.05 - this.curl) * Math.min(1, dt * 4);
      // Windmill flail while flying free — fades out as the brace takes over
      const flailW = (1 - this.braceW) * Math.min(1, this.t * 2.5);
      if (flailW > 0.02) {
        for (const f of flailBones) {
          f.bone.updateWorldMatrix(true, false);
          f.bone.getWorldQuaternion(tmpQ1);
          tmpQ2.setFromAxisAngle(f.axis, f.rate * dt * flailW);
          tmpQ2.multiply(tmpQ1);
          f.bone.parent.getWorldQuaternion(tmpQ3).invert();
          f.bone.quaternion.copy(tmpQ3.multiply(tmpQ2));
        }
      }
    } else {
      if (!this.impactDone) {
        this.impactDone = true;
        this.impactSpeed = Number.isFinite(this.pred.t)
          ? this.pred.vel.length() : Math.max(speed, -rb.vel.y);
        this.phase = 'impact'; this.phaseT = 0;
        this.braceW = Math.max(this.braceW, 0.85);
        this.masterW = Math.min(1, this.masterW + 0.3);
        // Convert remaining momentum into a roll along the fall direction
        if (hspeed > 0.6) {
          _fB.set(rb.vel.z, 0, -rb.vel.x).normalize();
          rb.angVel.addScaledVector(_fB, THREE.MathUtils.clamp(hspeed * 0.62, 1.0, 5.2));
        }
        // Rubber: full-body squash pulse + a short hit-stop frame for punch
        this.squashVel = Math.min(0.95, this.impactSpeed * 0.10);
        this.hitStop = 0.06;
        S.shake = Math.min(1.4, S.shake + this.impactSpeed * 0.05);
        if (Number.isFinite(this.pred.t)) spawnPuff(this.pred.point, this.impactSpeed * 0.4);
        if (this.impactSpeed > 7.5) showWipe('SLAM!');
        else if (this.impactSpeed > 4.5) showWipe('THUD!');
      } else if (this.phase === 'air' || this.phase === 'brace') {
        // re-contacted after a bounce
        this.phase = speed > 0.85 ? 'slide' : 'settle'; this.phaseT = 0;
      } else if (this.phase === 'impact' && this.phaseT > 0.3) {
        this.phase = speed > 0.85 ? 'slide' : 'settle'; this.phaseT = 0;
      } else if (this.phase === 'slide' && speed < 0.7) {
        this.phase = 'settle'; this.phaseT = 0;
      }
      if (this.phase === 'settle') {
        this.masterW = Math.max(0, this.masterW - dt * 2.0);
        this.braceW *= Math.max(0, 1 - dt * 2.2);
        this.tuckW *= Math.max(0, 1 - dt * 2.2);
      } else {
        this.masterW = Math.min(1, this.masterW + dt * 4);
      }
      // Jackknife fold: spine springs into the travel direction with overshoot
      const wantCurl = this.phase === 'impact'
        ? THREE.MathUtils.clamp(this.impactSpeed * 0.085 + hspeed * 0.05, 0.25, 0.85)
        : THREE.MathUtils.clamp(hspeed * 0.10, 0.06, 0.5);
      this.curlVel += ((wantCurl - this.curl) * 130 - this.curlVel * 13) * dt;
      this.curl += this.curlVel * dt;
    }

    this._pose(dt, speed, hspeed);
  },

  _pose(dt, speed, hspeed) {
    const w = this.masterW;
    if (w <= 0.001) return;
    const rb = this.body, P = this.pred.point, N = this.pred.normal;
    const grounded = !rb.airborne;
    const hipsW = this.hipsB ? this.hipsB.getWorldPosition(_fP) : _fP.copy(rb.obj.position);

    // Horizontal reach direction toward the predicted contact + perpendicular spread
    _fA.set(P.x - hipsW.x, 0, P.z - hipsW.z);
    if (_fA.lengthSq() < 0.02) _fA.copy(this.velH);
    _fA.y = 0; _fA.normalize();
    _fB.crossVectors(_UP, _fA); // right of the reach
    const reachK = THREE.MathUtils.clamp(1.12 - speed * 0.035, 0.55, 1.0);
    const feetFirst = this.pred.part === 'feet' && !grounded;

    // ---------- SPINE: fold into the momentum on impact, stretch out on slide ----------
    const curlDir = _fD.copy(this.dirs.up).multiplyScalar(1 - this.curl)
      .addScaledVector(this.velN, this.curl * 0.85)
      .addScaledVector(_UP, -this.curl * 0.30)
      .normalize();
    const spineW = w * THREE.MathUtils.clamp(0.15 + this.curl + this.braceW * 0.35, 0, 1);
    for (let i = 0; i < this.spine.length; i++) {
      const b = this.spine[i];
      b.getWorldPosition(_fE);
      _fE.addScaledVector(curlDir, 0.3 + i * 0.12);
      _aimBone(b, _fE, spineW * (0.4 + 0.2 * i));
    }

    // ---------- HEAD: eyes on the landing until the hit, then chin in ----------
    if (this.head) {
      this.head.getWorldPosition(_fE);
      if (this.impactDone || this.tuckW > 0.4) {
        _fD.copy(this.dirs.up).multiplyScalar(0.55).addScaledVector(this.velN, 0.5).normalize();
      } else if (Number.isFinite(this.pred.t)) {
        _fD.subVectors(P, _fE).normalize().multiplyScalar(0.55)
           .addScaledVector(this.dirs.up, 0.45).normalize();
      } else {
        _fD.copy(this.dirs.up).multiplyScalar(0.7).addScaledVector(this.velN, 0.3).normalize();
      }
      _fE.addScaledVector(_fD, 0.34);
      _aimBone(this.head, _fE, w * 0.65);
    }

    // ---------- ARMS: reach for the impact, plant on contact, drag on slide ----------
    for (const a of this.arms) {
      a.up.getWorldPosition(_fD);
      const stretch = a.aLen + a.bLen;
      // The first wrist that reaches the terrain becomes a fixed pivot —
      // the body then folds over the planted arm and absorbs the hit.
      if (grounded && !a.planted && this.phase !== 'settle') {
        a.end.getWorldPosition(_fE);
        const s = sampleTerrainSurfaceAt(_fE.x, _fE.z, _fE.y + 0.06, _fC);
        if (_fE.y - 0.05 <= s.y) {
          a.planted = true;
          a.plantPoint.set(_fE.x, s.y + 0.02, _fE.z);
          // elastic give: the wrist overshoots forward along the motion then springs back
          a.give = 0;
          a.giveVel = Math.min(0.45, speed * 0.055);
          this.squashVel += 0.10;
          spawnPuff(a.plantPoint, speed * 0.4);
        }
      }
      if (a.planted) {
        a.giveVel += (-150 * a.give - 12 * a.giveVel) * dt;
        a.give += a.giveVel * dt;
        _fE.copy(a.plantPoint).addScaledVector(this.velH, a.give);
        if (_fE.distanceTo(_fD) > stretch * 0.99) a.planted = false;
      } else if (grounded) {
        // Slide drag: hand trails along the ground slightly behind the motion
        a.end.getWorldPosition(_fE);
        const s = sampleTerrainSurfaceAt(_fE.x, _fE.z, _fE.y + 0.06, _fC);
        _fE.y = s.y + 0.035;
        _fE.addScaledVector(this.velH, -0.13);
      } else {
        // Brace: both hands toward the predicted contact, spread sideways.
        // Higher fall speed -> shorter reach so the elbows stay bent to absorb.
        _fE.copy(P).addScaledVector(_fB, a.side * 0.17).addScaledVector(N, 0.025);
        _fE.sub(_fD).multiplyScalar(reachK).add(_fD);
        // Tuck: pull the hands in to cover the head/face instead of reaching
        if (this.tuckW > 0.01) {
          if (this.head) this.head.getWorldPosition(_fC); else _fC.copy(hipsW).addScaledVector(this.dirs.up, 0.5);
          _fC.addScaledVector(this.dirs.side, a.side * 0.10).addScaledVector(this.dirs.up, -0.04);
          _fE.lerp(_fC, this.tuckW * 0.85);
        }
      }
      // Pole: elbows out + slightly up, away from the reach line
      _fC.copy(this.dirs.side).multiplyScalar(a.side * 0.75)
         .addScaledVector(_UP, 0.35).addScaledVector(_fA, -0.18).normalize();
      solveTwoBoneIK(a, _fE, _fC, grounded ? w : w * this.braceW);
    }

    // ---------- LEGS: plant feet-first, pull in on tuck, trail or drag ----------
    for (const l of this.legs) {
      if (grounded) {
        l.end.getWorldPosition(_fE);
        const s = sampleTerrainSurfaceAt(_fE.x, _fE.z, _fE.y + 0.06, _fC);
        _fE.y = s.y + 0.05;
        _fE.addScaledVector(this.velH, -0.10);
        _fC.copy(this.velH).addScaledVector(_UP, 0.25).normalize();
        solveTwoBoneIK(l, _fE, _fC, w * 0.9);
      } else if (feetFirst) {
        _fE.copy(P).addScaledVector(_fB, l.side * 0.13).addScaledVector(N, 0.04);
        _fC.copy(_fA).multiplyScalar(0.8).addScaledVector(_UP, 0.2).normalize();
        solveTwoBoneIK(l, _fE, _fC, w * this.braceW);
      } else if (this.tuckW > 0.35) {
        _fE.copy(hipsW).addScaledVector(this.dirs.fwd, 0.13).addScaledVector(this.dirs.up, -0.15);
        _fC.copy(this.dirs.fwd).addScaledVector(this.dirs.up, 0.15).normalize();
        solveTwoBoneIK(l, _fE, _fC, w * this.tuckW);
      } else {
        // Trail: feet dangle under/behind the body with soft knees
        _fE.copy(hipsW)
           .addScaledVector(this.dirs.up, -(l.aLen + l.bLen) * 0.60)
           .addScaledVector(this.velH, -0.15)
           .addScaledVector(_UP, -0.10);
        _fC.copy(this.dirs.fwd).addScaledVector(_UP, 0.1).normalize();
        solveTwoBoneIK(l, _fE, _fC, w * 0.55 * Math.min(1, this.braceW + 0.35));
      }
    }
  },
};

// THPS-style HUD: trick name + "points X multiplier", Special meter and red 2:00 timer
function showTrick(name, pts, mult = 1) {
  const t = document.getElementById('trick');
  if (!t) return;
  document.getElementById('trick-name').textContent = name.toUpperCase();
  document.getElementById('trick-pts').textContent = mult > 1 ? `${pts} X${mult}` : `${pts}`;
  t.classList.remove('pop');
  void t.offsetWidth;
  t.classList.add('pop');
  t.style.opacity = 1;
  clearTimeout(t._h);
  t._h = setTimeout(() => t.style.opacity = 0, 1600);
}

function updateHud(dt) {
  if (!ready) return;
  S.special = Math.max(0, S.special - dt * 0.012);
  const sp = document.getElementById('special');
  sp.firstElementChild.style.width = (S.special * 100).toFixed(1) + '%';
  sp.classList.toggle('full', S.special >= 0.999);
  if (session.state === 'run' && !document.hidden) {
    S.sessionTime -= dt;
    if (S.sessionTime <= 0) { S.sessionTime = 0; endRun(); }
  }
  const secs = Math.ceil(S.sessionTime);
  const tm = document.getElementById('timer');
  tm.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  tm.classList.toggle('low', secs <= 10);
}

function showWipe(text) {
  const w = document.getElementById('wipe');
  if (!w) return;
  w.textContent = text;
  w.style.opacity = 1;
  clearTimeout(w._h);
  w._h = setTimeout(() => w.style.opacity = 0, 1600);
}

// ============================================================================
// MESH COLLIDER + 2 FLAT CYLINDER WHEEL COLLIDERS + CoG / INCLINATION ENGINE
// - Wheels: 2 flat cylinder colliders (front & rear tyre discs, radius R, half-width W/2)
//   attached to CTRL_FrontWheel / CTRL_RearWheel so the front cylinder turns with steering
//   and both support terrain height (yF, yR), longitudinal pitch atan2(yF - yR, wheelbase),
//   and lateral/frontal wall resolution.
// - Frame/Rider probes: points sampled on the REAL bike meshes & rider skeleton.
// - Obstacles: exact signed-distance functions evaluated in each mesh's local space.
// ============================================================================
const wheelCylinders = []; // { name, node, radius, halfWidth, baseX, hubY }
const bikePegs = [];       // { name, side, isFront, node, midLocal, tipLocal, radius, len }
const WHEEL_BASE_X_FRONT = 0.5408;
const WHEEL_BASE_X_REAR  = -0.3873;
const WHEEL_SPAN_X       = WHEEL_BASE_X_FRONT - WHEEL_BASE_X_REAR; // 0.9281 m wheelbase
const _wcHub = new THREE.Vector3();
const _wcAxle = new THREE.Vector3();
const _wcUp = new THREE.Vector3(0, 1, 0);
const _wcRad1 = new THREE.Vector3();
const _wcRad2 = new THREE.Vector3();
const _wcPt = new THREE.Vector3();
const _wcPl = new THREE.Vector3();
const _wcN = new THREE.Vector3();

function sdBoxLocal(p, hx, hy, hz) {
  const qx = Math.abs(p.x) - hx, qy = Math.abs(p.y) - hy, qz = Math.abs(p.z) - hz;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
  return Math.hypot(ox, oy, oz) + Math.min(Math.max(qx, Math.max(qy, qz)), 0);
}

function sdConeLocal(p, r, h) {
  // cone: base circle y=0 radius r, apex y=h (geometry pre-translated)
  const qx = Math.hypot(p.x, p.z), qy = p.y;
  const ax = r, ay = 0, bx = 0, by = h;
  const d0x = qx - ax, d0y = qy - ay, d1x = bx - ax, d1y = by - ay;
  const k = THREE.MathUtils.clamp((d0x * d1x + d0y * d1y) / (d1x * d1x + d1y * d1y), 0, 1);
  const dd = Math.hypot(d0x - d1x * k, d0y - d1y * k);
  const inside = (qy > 0 && qy < h && qx < r * (1 - qy / h)) || (qy <= 0 && qx < r);
  return inside ? -dd : dd;
}

// build an exact SDF per obstacle mesh, evaluated in its local space
function makeCollider(obj, kind) {
  const parts = [];
  obj.updateMatrixWorld(true);
  obj.traverse((m) => {
    if (!m.isMesh) return;
    m.geometry.computeBoundingBox();
    const bb = m.geometry.boundingBox;
    const c = new THREE.Vector3(), s = new THREE.Vector3();
    bb.getCenter(c); bb.getSize(s);
    m.userData.sdfC = c;
    if (kind === 'cone') {
      const r = s.x / 2, h = s.y;
      m.userData.sdf = (p) => sdConeLocal(p, r, h);
    } else {
      m.userData.sdf = (p) => sdBoxLocal(_g.copy(p).sub(c), s.x / 2, s.y / 2, s.z / 2);
    }
    parts.push(m);
  });
  const box = new THREE.Box3().setFromObject(obj);
  const col = { obj, kind, parts, box, cd: 0 };
  colliders.push(col);
  return col;
}

// world-space surface normal at local point pl on mesh m (numeric gradient)
function sdfNormal(m, pl, out) {
  const e = 0.012;
  const gx = m.userData.sdf(_g.set(pl.x + e, pl.y, pl.z)) - m.userData.sdf(_g.set(pl.x - e, pl.y, pl.z));
  const gy = m.userData.sdf(_g.set(pl.x, pl.y + e, pl.z)) - m.userData.sdf(_g.set(pl.x, pl.y - e, pl.z));
  const gz = m.userData.sdf(_g.set(pl.x, pl.y, pl.z + e)) - m.userData.sdf(_g.set(pl.x, pl.y, pl.z - e));
  out.set(gx, gy, gz).normalize();
  return out.applyQuaternion(m.getWorldQuaternion(tmpQ1));
}

// Query exact terrain height (and surface normal) under world (wx, wz) at or below maxCheckY.
// Uses binary refinement along Y against all ramp/deck SDFs so a wheel cylinder riding up a
// wedge ramp or flat deck gets a smooth, exact surface height without probe-ring bumps.
function sampleTerrainSurfaceAt(wx, wz, maxCheckY, outNormal) {
  let bestY = 0.0;
  let bestOb = null;
  if (outNormal) outNormal.set(0, 1, 0);
  const pad = 0.08;
  for (const ob of colliders) {
    if (ob.kind === 'cone' || ob.obj.userData.flying) continue;
    if (ob.box) {
      if (wx < ob.box.min.x - pad || wx > ob.box.max.x + pad ||
          wz < ob.box.min.z - pad || wz > ob.box.max.z + pad) continue;
    }
    for (const m of ob.parts) {
      // Binary search for the top surface y in [0, topY] where sdf(wx, y, wz) == 0
      const topY = Math.min(ob.box ? ob.box.max.y + 0.08 : 2.0, maxCheckY);
      // Sample 5 vertical heights first to locate inside/near-surface interval
      let foundIn = false, yIn = 0, yOut = topY + 0.12;
      for (let k = 5; k >= 0; k--) {
        const yTest = (topY * k) / 5;
        _wcPl.set(wx, yTest, wz);
        m.worldToLocal(_wcPl);
        const sd = m.userData.sdf(_wcPl);
        if (sd <= 0.015) {
          yIn = yTest;
          yOut = k < 5 ? (topY * (k + 1)) / 5 : topY + 0.12;
          foundIn = true;
          break;
        }
      }
      if (!foundIn) continue;
      let lo = yIn, hi = yOut;
      for (let it = 0; it < 7; it++) {
        const mid = 0.5 * (lo + hi);
        _wcPl.set(wx, mid, wz);
        m.worldToLocal(_wcPl);
        if (m.userData.sdf(_wcPl) <= 0) lo = mid;
        else hi = mid;
      }
      const surfY = 0.5 * (lo + hi);
      _wcPl.set(wx, surfY, wz);
      m.worldToLocal(_wcPl);
      sdfNormal(m, _wcPl, _wcN);
      // Only treat walkable/rideable ramp & deck tops (normal pointing upward) as terrain support
      if (_wcN.y > 0.45 && surfY >= bestY) {
        bestY = surfY;
        bestOb = ob;
        if (outNormal) outNormal.copy(_wcN);
      }
    }
  }
  return { y: bestY, ob: bestOb };
}

// Evaluate a flat cylinder wheel collider (radius R, halfWidth W/2) at its world hub + axle:
// 1. Samples the cylinder's bottom rim across its width (-halfWidth, 0, +halfWidth) and
//    rolling contact arc (-0.28..+0.28 rad) to find exact terrain support height & normal.
// 2. Samples the cylinder's perimeter rims against non-walkable walls/rails/cones for 2D pushout.
function collideWheelCylinder(wc, bikePitch, fwdX, fwdZ, rightX, rightZ) {
  wc.node.updateWorldMatrix(true, false);
  wc.node.getWorldPosition(_wcHub);
  // Wheel axle in world space (local Z of wheel node is the axle; falls back to bike right vector)
  _wcAxle.set(0, 0, 1).transformDirection(wc.node.matrixWorld).normalize();
  // Radial directions in the wheel disc plane: forward-tangent and downward in world space
  _wcRad1.crossVectors(_wcUp, _wcAxle).normalize(); // wheel rolling forward vector
  _wcRad2.crossVectors(_wcAxle, _wcRad1).normalize(); // wheel in-plane up vector (>=0 Y)
  if (_wcRad2.y < 0) _wcRad2.negate();

  const maxCheckY = Math.max(0.65, S.airY + 0.65);
  let supportY = 0.0;
  let supportOb = null;
  const supportN = new THREE.Vector3(0, 1, 0);
  const tmpN = new THREE.Vector3();

  // Sample 3 puntos a lo largo del arco inferior del cilindro chato y sus 2 bordes laterales (-hw, +hw)
  for (const ang of [-0.22, 0.0, 0.22]) {
    const sinA = Math.sin(ang), cosA = Math.cos(ang);
    for (const lat of [-wc.halfWidth, wc.halfWidth]) {
      const px = _wcHub.x + _wcRad1.x * (wc.radius * sinA) - _wcRad2.x * (wc.radius * cosA) + _wcAxle.x * lat;
      const pz = _wcHub.z + _wcRad1.z * (wc.radius * sinA) - _wcRad2.z * (wc.radius * cosA) + _wcAxle.z * lat;
      // Height compensation for arc point above bottom-most point of tilted wheel disc
      const arcLift = wc.radius * (1 - cosA) * _wcRad2.y + Math.max(0, -_wcAxle.y * lat);
      const hit = sampleTerrainSurfaceAt(px, pz, maxCheckY + arcLift, tmpN);
      const reqBaseY = Math.max(0, hit.y - arcLift);
      if (reqBaseY > supportY || (hit.ob && !supportOb && reqBaseY >= supportY - 0.005)) {
        supportY = reqBaseY;
        supportOb = hit.ob;
        supportN.copy(tmpN);
      }
    }
  }
  return { supportY, supportOb, supportN, hub: _wcHub.clone(), axle: _wcAxle.clone() };
}

function addProbe(node, x, y, z, r) {
  bikeProbes.push({ node, p: new THREE.Vector3(x, y, z), r });
}

// Build the 2 flat-cylinder wheel colliders + 4 BMX Axle Pegs (for Double Peg Grinds) + upper-body probes
function buildBikeProbes() {
  bikeProbes.length = 0;
  wheelCylinders.length = 0;
  bikePegs.length = 0;
  const w1 = new THREE.Vector3(), w2 = new THREE.Vector3();

  // Create & attach the 4 BMX Street Pegs (Front/Rear x Left/Right) on the axle mounts
  // matching the reference photo (anodized black inner collar + glossy chromoly steel cylinder + hollow bore)
  const pegBodyMat = new THREE.MeshStandardMaterial({ color: 0x262b32, roughness: 0.24, metalness: 0.92 });
  const pegWearMat = new THREE.MeshStandardMaterial({ color: 0xd0d8e2, roughness: 0.18, metalness: 0.96 });
  const pegCollarMat = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.35, metalness: 0.85 });
  const pegBoreMat = new THREE.MeshBasicMaterial({ color: 0x080a0d });
  const pegLen = 0.112, pegRad = 0.019;

  for (const [axleName, isFront] of [['GAME_Mount_FrontAxle', true], ['GAME_Mount_RearAxle', false]]) {
    const axleNode = gltfScene.getObjectByName(axleName) ||
                     gltfScene.getObjectByName(isFront ? 'GAME_BM_WheelFront' : 'GAME_BM_WheelRear');
    if (!axleNode) continue;
    // Remove any previously added peg meshes if re-initializing
    for (let i = axleNode.children.length - 1; i >= 0; i--) {
      if (axleNode.children[i].name && axleNode.children[i].name.startsWith('BMX_Peg_')) {
        axleNode.remove(axleNode.children[i]);
      }
    }
    for (const [sideName, sgn] of [['Left', -1], ['Right', 1]]) {
      const pegGrp = new THREE.Group();
      pegGrp.name = `BMX_Peg_${isFront ? 'F' : 'R'}_${sideName}`;
      const zInner = sgn * 0.056;
      const zMid   = zInner + sgn * (pegLen * 0.5);
      const zTip   = zInner + sgn * pegLen;

      // Knurled base flange/collar against the fork/frame dropout
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(pegRad * 1.32, pegRad * 1.32, 0.014, 16), pegCollarMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(0, 0, zInner + sgn * 0.007);
      pegGrp.add(collar);

      // Main chromoly steel peg cylinder
      const body = new THREE.Mesh(new THREE.CylinderGeometry(pegRad, pegRad, pegLen, 20), pegBodyMat);
      body.rotation.x = Math.PI / 2;
      body.position.set(0, 0, zMid);
      body.castShadow = false;
      body.receiveShadow = true;
      pegGrp.add(body);

      // Polished chrome grind sleeve / lip ring near the outer end (like the worn chrome edge in the photo)
      const tipRing = new THREE.Mesh(new THREE.CylinderGeometry(pegRad * 1.015, pegRad * 1.015, 0.022, 20), pegWearMat);
      tipRing.rotation.x = Math.PI / 2;
      tipRing.position.set(0, 0, zTip - sgn * 0.014);
      pegGrp.add(tipRing);

      // Dark hollow axle bore at the outer tip
      const bore = new THREE.Mesh(new THREE.CircleGeometry(pegRad * 0.68, 16), pegBoreMat);
      bore.rotation.y = sgn > 0 ? 0 : Math.PI;
      bore.position.set(0, 0, zTip + sgn * 0.001);
      pegGrp.add(bore);

      axleNode.add(pegGrp);
      bikePegs.push({
        name: pegGrp.name,
        side: sgn,
        isFront,
        node: axleNode,
        midLocal: new THREE.Vector3(0, 0, zMid),
        tipLocal: new THREE.Vector3(0, 0, zTip),
        radius: pegRad,
        len: pegLen,
      });
    }
  }

  for (const [name, baseX, r, hw] of [
    ['GAME_BM_WheelFront', WHEEL_BASE_X_FRONT, 0.262, 0.048],
    ['GAME_BM_WheelRear',  WHEEL_BASE_X_REAR,  0.263, 0.048],
  ]) {
    const n = gltfScene.getObjectByName(name);
    if (!n) continue;
    n.updateWorldMatrix(true, false);
    n.getWorldPosition(w1);
    wheelCylinders.push({
      name,
      node: n,
      radius: r,
      halfWidth: hw,
      baseX,
      hubY: w1.y,
    });
    // Rim & sidewall probes on the flat cylinder for horizontal wall/barrier/cone impacts
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      for (const s of [-hw, hw]) {
        w2.set(w1.x + Math.cos(a) * (r - 0.025), w1.y + Math.sin(a) * (r - 0.025), w1.z + s);
        n.worldToLocal(w2);
        addProbe(n, w2.x, w2.y, w2.z, 0.028);
      }
    }
  }
  // bars: grip ends + bar corners (follows CTRL_Steer / CTRL_BarSpin)
  const bars = gltfScene.getObjectByName('GAME_BM_Rasp_Bars');
  if (bars) {
    bars.updateWorldMatrix(true, false);
    bars.getWorldPosition(w1);
    for (const dz of [-0.31, -0.20, 0, 0.20, 0.31]) {
      w2.set(w1.x, w1.y, w1.z + dz);
      bars.worldToLocal(w2);
      addProbe(bars, w2.x, w2.y, w2.z, 0.06);
    }
  }
  // frame / fork / crankset: sparse box corners
  for (const [name, r] of [['GAME_BM_SM_CKV3_Fork', 0.06], ['GAME_BM_SM_CitizenLP_FrameBody', 0.07], ['GAME_Crankset', 0.07]]) {
    const n = gltfScene.getObjectByName(name);
    if (!n) continue;
    const box = new THREE.Box3().setFromObject(n);
    n.updateWorldMatrix(true, false);
    for (const cx of [box.min.x, box.max.x]) {
      for (const cy of [box.min.y, box.max.y]) {
        w2.set(cx, cy, 0); n.worldToLocal(w2);
        addProbe(n, w2.x, w2.y, w2.z, r);
      }
    }
  }
  // pedals follow the crank
  for (const name of ['CTRL_PedalL', 'CTRL_PedalR']) {
    const n = gltfScene.getObjectByName(name);
    if (n) addProbe(n, 0, 0, 0, 0.08);
  }
  // rider body: bone-origin probes follow the skeleton
  const rn = bail.riderNode;
  if (rn) {
    for (const [bn, r] of [['mixamorigHips', 0.15], ['mixamorigHead', 0.13],
                           ['mixamorigLeftHand', 0.08], ['mixamorigRightHand', 0.08],
                           ['mixamorigLeftFoot', 0.10], ['mixamorigRightFoot', 0.10],
                           ['mixamorigLeftLeg', 0.10], ['mixamorigRightLeg', 0.10]]) {
      const b = rn.getObjectByName(bn);
      if (b) addProbe(b, 0, 0, 0, r);
    }
  }
}

// ALL contacts between probes and obstacle meshes (ball-vs-SDF resolution)
// SKIN: near-contact hysteresis so a held contact stays registered instead
// of flickering at pen≈0 — this is what truly freezes forward advance.
const CONTACT_SKIN = 0.04;
const _contacts = [];
function meshCollideAll() {
  _contacts.length = 0;
  const fwdX = Math.cos(S.heading), fwdZ = -Math.sin(S.heading);
  _velG.set(fwdX * S.speed, 0, fwdZ * S.speed);
  for (const pr of bikeProbes) {
    _pw.copy(pr.p).applyMatrix4(pr.node.matrixWorld);
    const rPad = pr.r + CONTACT_SKIN;
    for (const ob of colliders) {
      if (ob.obj.userData.flying) continue;
      if (ob.kind === 'cone') {
        if (Math.abs(ob.obj.position.x - _pw.x) > 0.6 || Math.abs(ob.obj.position.z - _pw.z) > 0.6) continue;
      } else if (ob.box) {
        if (_pw.x < ob.box.min.x - rPad || _pw.x > ob.box.max.x + rPad ||
            _pw.z < ob.box.min.z - rPad || _pw.z > ob.box.max.z + rPad ||
            _pw.y > ob.box.max.y + rPad) continue;
      }
      for (const m of ob.parts) {
        _pl.copy(_pw);
        m.worldToLocal(_pl);
        const sd = m.userData.sdf(_pl);
        if (sd >= rPad) continue;
        const pen = pr.r - sd; // negative inside the skin band
        sdfNormal(m, _pl, _n);
        const vN = -_velG.dot(_n);
        _contacts.push({
          ob, mesh: m, pen,
          point: _pw.clone(),
          normal: _n.clone(),
          vN,
        });
        if (_contacts.length >= 16) return _contacts;
      }
    }
  }
  return _contacts;
}

// impact spark/puff at the real contact point
const puffs = [];
function spawnPuff(pw, strength) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: shadowTex, color: 0xffd9a0, transparent: true,
    opacity: 0.9, depthWrite: false,
  }));
  s.position.copy(pw);
  s.scale.setScalar(0.15);
  scene.add(s);
  puffs.push({ s, t: 0, k: 0.5 + strength * 0.08 });
}

// debug: wireframe flat cylinders on the 2 wheels + small probe dots on the body
let probeViz = null;
function vizProbes(on) {
  if (on && !probeViz) {
    probeViz = [];
    const cylMat = new THREE.MeshBasicMaterial({ color: 0x33ddff, wireframe: true, transparent: true, opacity: 0.45, depthTest: false });
    for (const wc of wheelCylinders) {
      const cylGeo = new THREE.CylinderGeometry(wc.radius, wc.radius, wc.halfWidth * 2, 20, 1, false);
      cylGeo.rotateX(Math.PI / 2); // cylinder axis along wheel axle (local Z)
      const cm = new THREE.Mesh(cylGeo, cylMat);
      cm.renderOrder = 98;
      wc.node.add(cm);
      probeViz.push(cm);
    }
    const pegVizMat = new THREE.MeshBasicMaterial({ color: 0xffd54a, wireframe: true, transparent: true, opacity: 0.65, depthTest: false });
    for (const pg of bikePegs) {
      const pGeo = new THREE.CylinderGeometry(pg.radius * 1.08, pg.radius * 1.08, pg.len, 12, 1, false);
      pGeo.rotateX(Math.PI / 2);
      const pm = new THREE.Mesh(pGeo, pegVizMat);
      pm.position.copy(pg.midLocal);
      pm.renderOrder = 99;
      pg.node.add(pm);
      probeViz.push(pm);
    }
    const geo = new THREE.SphereGeometry(0.018, 6, 5);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff3355, transparent: true, opacity: 0.55, depthTest: false });
    for (const pr of bikeProbes) {
      const d = new THREE.Mesh(geo, mat);
      d.position.copy(pr.p);
      d.renderOrder = 99;
      // counter-scale so the dot stays 0.018 world-size on scaled nodes (rider = 0.01)
      const ws = pr.node.getWorldScale(_g);
      d.scale.setScalar(1 / Math.max(ws.x, 1e-4));
      pr.node.add(d);
      probeViz.push(d);
    }
  } else if (!on && probeViz) {
    for (const d of probeViz) if (d.parent) d.parent.remove(d);
    probeViz = null;
  }
}

// ============================================================================
// BMX Animation State Machine (FSM) with Crank-Phase Alignment, Air Combos,
// C1 Phase-Matched Landing Crossfade, and Inertial Landing Spring Damper
// ============================================================================
const TRICK_SCORE = { BunnyHop: 10, Barspin: 50, XUp: 30, NoHander: 40, Tabletop: 35, SnapFront: 40, DoubleSnap: 60 };
const TRICK_LABEL = { BunnyHop: 'BUNNY HOP', Barspin: 'BARSPIN', XUp: 'X-UP', NoHander: 'NO-HANDER', Tabletop: 'TABLETOP', SnapFront: 'FRONT PEG', DoubleSnap: 'DOUBLE SNAP' };
const TRICK_SPEED = { BunnyHop: 1.55, Barspin: 1.65, XUp: 1.45, NoHander: 1.45, Tabletop: 1.45, SnapFront: 1.5, DoubleSnap: 1.5 };
// Effective clip end time (s) so compact jumps (BunnyHop/Barspin land at f=34, settle by f=44 -> 1.46s)
// return immediately to pedaling without dead frames on the ground
const TRICK_END_TIME = { BunnyHop: 1.46, Barspin: 1.42 };

class BMXAnimStateMachine {
  constructor() {
    this.state = 'PEDAL';          // 'PEDAL' | 'BLEND_IN' | 'AIR' | 'COMBO_BLEND' | 'BLEND_OUT'
    this.currentTrick = null;      // active trick clip name
    this.prevTrick = null;         // previous trick during air-to-air combo crossfade
    this.timer = 0;                // time inside current transition state
    this.blendInDur = 0.14;        // 140ms snappy windup blend from Pedal_Loop -> Trick
    this.comboDur = 0.14;          // 140ms air-to-air combo crossfade (e.g. BunnyHop -> Barspin)
    this.blendOutWindow = 0.18;    // 180ms phase-matched landing crossfade before clip end
    this.inputBuffer = null;       // { name, expiresAt }
    this.comboChain = [];          // tricks performed in current airtime

    // Captured bike control transforms at the start of BLEND_IN for smooth slerp to rest
    this.capturedCrankQ = new THREE.Quaternion();
    this.capturedPedalLQ = new THREE.Quaternion();
    this.capturedPedalRQ = new THREE.Quaternion();
    this.capturedSteerQ = new THREE.Quaternion();
    this.capturedBarSpinQ = new THREE.Quaternion();

    // Multi-source starting weights captured at BLEND_IN entry so jumping from
    // Pedal_Loop, SkateStart, or WalkBack never pops on frame 1
    this.startPedalW = 1.0;
    this.startSkateW = 0.0;
    this.startWalkW = 0.0;

    // Spring-damper for landing compression feel
    this.springPos = 0;
    this.springVel = 0;
  }

  _syncPedalPhaseToZero(dt, pullRate = 14.0) {
    const pedalAct = actions.Pedal_Loop;
    if (!pedalAct) return;
    // Pedal_Loop has 30-frame (1.0s) crank revolutions; t = k*1.0s is horizontal (0 deg)
    const dur = pedalAct.getClip().duration || 9.0;
    const phase = ((pedalAct.time % 1.0) + 1.0) % 1.0;
    const delta = phase <= 0.5 ? -phase : (1.0 - phase);
    pedalAct.time = ((pedalAct.time + delta * Math.min(1.0, dt * pullRate)) % dur + dur) % dur;
  }

  requestTrick(name) {
    if (!ready || !actions[name]) return;
    const now = performance.now();

    // If currently locked in a Double Peg Grind, hopping or doing a trick pops cleanly out of the grind!
    if (S.grinding) {
      S.grinding = false;
      S.grindRail = null;
      S.snapPhase = 'none';
      S.grindCooldown = 0.28;
      S.vy = Math.max(S.vy, 2.65);
      S.air = true;
      S.airTime = 0;
      this._beginBlendIn(name);
      return;
    }

    // 1. From ground pedaling / stopped -> start smooth multi-source BLEND_IN
    if (this.state === 'PEDAL') {
      this._beginBlendIn(name);
      return;
    }

    // 2. Air-to-Air Combo! Allow chaining from BunnyHop (or any early-air trick) into another trick
    if ((this.state === 'AIR' || this.state === 'BLEND_IN') &&
        this.currentTrick !== name && name !== 'BunnyHop') {
      const curAct = actions[this.currentTrick];
      if (curAct && curAct.time < 1.15 && this.comboChain.length < 3) {
        this._beginAirCombo(name);
        return;
      }
    }

    // 3. Otherwise queue in input buffer (triggers automatically on touchdown)
    this.inputBuffer = { name, expiresAt: now + 260 };
  }

  _captureBikeControls() {
    if (crankNode) this.capturedCrankQ.copy(crankNode.quaternion);
    if (pedalLNode) this.capturedPedalLQ.copy(pedalLNode.quaternion);
    if (pedalRNode) this.capturedPedalRQ.copy(pedalRNode.quaternion);
    if (steerNode) this.capturedSteerQ.copy(steerNode.quaternion);
    if (barSpinNode) this.capturedBarSpinQ.copy(barSpinNode.quaternion);
  }

  _slerpBikeControlsToRest(alpha) {
    const idQ = new THREE.Quaternion(0, 0, 0, 1);
    if (crankNode) crankNode.quaternion.copy(this.capturedCrankQ).slerp(idQ, alpha);
    if (pedalLNode) pedalLNode.quaternion.copy(this.capturedPedalLQ).slerp(idQ, alpha);
    if (pedalRNode) pedalRNode.quaternion.copy(this.capturedPedalRQ).slerp(idQ, alpha);
    if (steerNode && this.currentTrick !== 'XUp' && this.currentTrick !== 'Tabletop') {
      steerNode.quaternion.copy(this.capturedSteerQ).slerp(idQ, alpha);
    }
    if (barSpinNode && this.currentTrick !== 'Barspin') {
      barSpinNode.quaternion.copy(this.capturedBarSpinQ).slerp(idQ, alpha);
    }
  }

  _beginBlendIn(name) {
    this._captureBikeControls();
    const trickAct = actions[name];
    const pedalAct = actions.Pedal_Loop;
    const skateAct = actions.SkateStart;
    const wbAct = actions.WalkBack;

    // Preserve whatever ground blend weights are currently active so there is zero 1-frame pop
    this.startPedalW = pedalAct ? pedalAct.getEffectiveWeight() : (1.0 - S.stopW);
    this.startSkateW = skateAct ? skateAct.getEffectiveWeight() : (S.stopW * (1.0 - S.walkBackW));
    this.startWalkW = wbAct ? wbAct.getEffectiveWeight() : (S.stopW * S.walkBackW);
    const sumW = this.startPedalW + this.startSkateW + this.startWalkW;
    if (sumW < 0.01) this.startPedalW = 1.0;

    trickAct.reset();
    trickAct.setLoop(THREE.LoopOnce, 1);
    trickAct.clampWhenFinished = true;
    trickAct.enabled = true;
    trickAct.setEffectiveTimeScale(TRICK_SPEED[name] || 1.32);
    trickAct.setEffectiveWeight(0.0);
    trickAct.play();

    if (pedalAct) pedalAct.enabled = true;

    this.state = 'BLEND_IN';
    this.currentTrick = name;
    this.prevTrick = null;
    this.timer = 0;
    this.comboChain = [name];
    S.trick = name;
    S.air = true;
  }

  _beginAirCombo(name) {
    this._captureBikeControls();
    const prevAct = actions[this.currentTrick];
    const nextAct = actions[name];
    const syncTime = prevAct ? THREE.MathUtils.clamp(prevAct.time, 0.25, 0.55) : 0.35;

    nextAct.reset();
    nextAct.setLoop(THREE.LoopOnce, 1);
    nextAct.clampWhenFinished = true;
    nextAct.enabled = true;
    // SnapFront -> DoubleSnap re-enters at the rear-slam beat (front peg was already down)
    nextAct.time = name === 'DoubleSnap' && this.currentTrick === 'SnapFront' ? 0.66 : syncTime;
    nextAct.setEffectiveTimeScale(TRICK_SPEED[name] || 1.32);
    nextAct.setEffectiveWeight(0.0);
    nextAct.play();

    this.state = 'COMBO_BLEND';
    this.prevTrick = this.currentTrick;
    this.currentTrick = name;
    this.timer = 0;
    this.comboChain.push(name);
    S.trick = name;
  }

  _beginBlendOut() {
    const pedalAct = actions.Pedal_Loop;
    if (pedalAct) {
      // Phase-match Pedal_Loop to t=0.0 (where crank & feet are horizontal at 0 deg, matching trick end!)
      pedalAct.reset();
      pedalAct.time = 0.0;
      pedalAct.enabled = true;
      pedalAct.setEffectiveWeight(0.0);
      pedalAct.play();
    }
    this.state = 'BLEND_OUT';
    this.timer = 0;
    // Trigger subtle landing compression impulse
    this.springVel = -0.38;
  }

  _finishLanding() {
    const trickAct = actions[this.currentTrick];
    if (trickAct) {
      trickAct.setEffectiveWeight(0.0);
      trickAct.stop();
    }
    if (this.prevTrick && actions[this.prevTrick]) {
      actions[this.prevTrick].setEffectiveWeight(0.0);
      actions[this.prevTrick].stop();
    }
    restoreRestTransforms();

    const pedalAct = actions.Pedal_Loop;
    if (pedalAct) {
      pedalAct.enabled = true;
      if (pedalAct.timeScale <= 0.001) pedalAct.timeScale = 0.01;
      pedalAct.setEffectiveWeight(1.0 - S.stopW);
      if (!pedalAct.isRunning()) pedalAct.play();
    }
    if (actions.SkateStart) {
      actions.SkateStart.enabled = true;
      actions.SkateStart.setEffectiveWeight(S.stopW * (1.0 - S.walkBackW));
      if (!actions.SkateStart.isRunning()) actions.SkateStart.play();
    }
    if (actions.WalkBack) {
      actions.WalkBack.enabled = true;
      actions.WalkBack.setEffectiveWeight(S.stopW * S.walkBackW);
      if (!actions.WalkBack.isRunning()) actions.WalkBack.play();
    }
    mixer.update(0);

    // Award score & combo multiplier
    const mult = this.comboChain.length;
    const basePts = this.comboChain.reduce((acc, n) => acc + (TRICK_SCORE[n] || 10), 0);
    const pts = basePts * mult;
    S.score += pts;
    document.getElementById('score').textContent = S.score;
    const label = this.comboChain.map((n) => TRICK_LABEL[n] || n).join(' + ');
    showTrick(label, pts, mult);
    S.special = Math.min(1, S.special + pts / 450);

    this.state = 'PEDAL';
    this.currentTrick = null;
    this.prevTrick = null;
    this.comboChain = [];
    S.trick = null;
    // Do NOT force S.air = false if the bike is still above the terrain after jumping off a ramp
    if (S.airY <= S.supportY + 0.05) S.air = false;

    // Check input buffer for queued trick
    if (this.inputBuffer && performance.now() <= this.inputBuffer.expiresAt) {
      const next = this.inputBuffer.name;
      this.inputBuffer = null;
      this._beginBlendIn(next);
    } else {
      this.inputBuffer = null;
    }
  }

  // ------------------------------------------------------------------
  // CRASH / BAIL: rider un-anchors from the bike, both go rigid-body
  // ------------------------------------------------------------------
  beginBail(type, dir = 1) {
    if (!ready || this.state === 'BAIL' || this.state === 'RECOVER') return;
    this.state = 'BAIL';
    bail.type = type;
    bail.t = 0;
    bail.resetDone = false;
    bail.fade = 'out'; bail.fadeT = 0;   // blackout dissolves in the moment the fall starts
    fadeEl.style.transition = 'none';
    fadeEl.style.opacity = 0;
    this.currentTrick = null;
    this.prevTrick = null;
    this.comboChain = [];
    this.inputBuffer = null;
    S.trick = null;
    S.air = false;
    S.grinding = false; S.grindRail = null; S.snapPhase = 'none';
    mixer.stopAllAction();       // freeze the clean pose on rider + bike
    restoreRestTransforms();     // wheels/bars/crank straight before the tumble

    // --- detach the rider armature into free world space ---
    const rn = bail.riderNode;
    scene.attach(rn);
    const rb = bail.riderBody = new RigidBody(rn, {
      mass: 1, restitution: 0.42, friction: 0.80, angDamp: 0.75, linDamp: 0.02,
    });
    const bb = bail.bikeBody = new RigidBody(bike, {
      mass: 1.4, restitution: 0.30, friction: 0.68, angDamp: 0.45, linDamp: 0.02,
    });

    // Rider contact spheres: captured live from bone world positions so they
    // track the armature scale automatically (Rider node is 0.01 scale)
    rn.updateMatrixWorld(true);
    const R_BONE = { Hips: 0.17, Head: 0.14, Spine2: 0.15, Hand: 0.09, Foot: 0.10, Leg: 0.11, ForeArm: 0.09 };
    for (const bn of ['mixamorigHips', 'mixamorigHead', 'mixamorigSpine2',
                      'mixamorigLeftHand', 'mixamorigRightHand',
                      'mixamorigLeftFoot', 'mixamorigRightFoot',
                      'mixamorigLeftLeg', 'mixamorigRightLeg',
                      'mixamorigLeftForeArm', 'mixamorigRightForeArm']) {
      const b = rn.getObjectByName(bn);  // search inside rider node: it was just detached
      if (!b) continue;
      b.getWorldPosition(tmpVec);
      rn.worldToLocal(tmpVec);
      let r = 0.12;
      for (const k in R_BONE) if (bn.includes(k)) { r = R_BONE[k]; break; }
      rb.addContact(tmpVec, r, bn);
    }

    // Bike contact spheres from real node positions -> bike-local space
    for (const [nn, r, zOff] of [
      ['GAME_BM_WheelFront', 0.26, 0], ['GAME_BM_WheelRear', 0.27, 0],
      ['GAME_BM_Rasp_Bars', 0.07, 0.30], ['GAME_BM_Rasp_Bars', 0.07, -0.30],
      ['GAME_Crankset', 0.09, 0], ['GAME_BM_Haro_Saddle', 0.07, 0],
    ]) {
      const n = gltfScene.getObjectByName(nn);
      if (!n) continue;
      n.getWorldPosition(tmpVec);
      tmpVec.z += zOff;
      bike.worldToLocal(tmpVec);
      bb.addContact(tmpVec, r);
    }

    // --- ejection velocities: real momentum transfer per crash type along bike heading ---
    const v = Math.max(Math.abs(S.speed), 1.2);
    const fx = Math.cos(S.heading), fz = -Math.sin(S.heading);
    const rx = Math.sin(S.heading), rz = Math.cos(S.heading);
    if (type === 'front') {
      // OTB/endo: bike stops dead, rider keeps momentum and pitches over the bars
      rb.vel.set(fx * (v * 0.92 + 0.6), 2.1 + v * 0.16, fz * (v * 0.92 + 0.6));
      rb.angVel.set(rz * (2.4 + v * 0.34), (Math.random() - 0.5) * 2, -fx * (2.4 + v * 0.34));
      bb.vel.set(fx * (v * 0.30), 0.8, fz * (v * 0.30));
      bb.angVel.set(dir * 1.6, (Math.random() - 0.5) * 3, -fx * (3.0 + v * 0.38));
    } else if (type === 'lowside') {
      const s = Math.sign(S.lean) || dir;
      rb.vel.set(fx * v * 0.60 + rx * s * 2.0, 1.15, fz * v * 0.60 + rz * s * 2.0);
      rb.angVel.set(s * 4.6, 0, -s * 1.6);
      bb.vel.set(fx * v * 0.74 + rx * s * 2.6, 0.35, fz * v * 0.74 + rz * s * 2.6);
      bb.angVel.set(s * 5.6, (Math.random() - 0.5) * 2, 0);
    } else {
      const s = Math.sign(S.lean) || dir;
      rb.vel.set(fx * v * 0.3 + rx * s * 1.5, 0.9, fz * v * 0.3 + rz * s * 1.5);
      rb.angVel.set(s * 3.4, 0, 0);
      bb.vel.set(fx * v * 0.35 + rx * s * 1.9, 0.2, fz * v * 0.35 + rz * s * 1.9);
      bb.angVel.set(s * 4.2, 0, 0);
    }

    // Fall Engine takes over the rider skeleton from here: it reads the live
    // rigid-body state each frame and solves the brace/impact/slide pose.
    fallEngine.begin(rb, rn);

    blob.visible = false;
    S.shake = 1.0;
    showWipe(type === 'front' ? 'OVER THE BARS!' : type === 'lowside' ? 'WASHOUT!' : 'TIP OVER!');
    const pen = Math.min(S.score, 25);
    S.score -= pen;
    S.special = 0;
    document.getElementById('score').textContent = S.score;
  }

  _flail(dt) {
    // arms thrown up/out while the rider is airborne (procedural, post-mixer)
    if (bail.t > 0.9 || !bail.riderBody || !bail.riderBody.airborne) return;
    for (const f of flailBones) {
      f.bone.updateWorldMatrix(true, false);
      f.bone.getWorldQuaternion(tmpQ1);
      tmpQ2.setFromAxisAngle(f.axis, f.rate * dt);
      tmpQ2.multiply(tmpQ1);                       // desired world rotation
      f.bone.parent.getWorldQuaternion(tmpQ3).invert();
      f.bone.quaternion.copy(tmpQ3.multiply(tmpQ2));
    }
  }

  _updateBail(dt) {
    if (!bail.riderBody || !bail.bikeBody) {
      this.state = 'PEDAL';
      return;
    }
    bail.t += dt;
    // Hit-stop: freeze both bodies for ~60ms at first impact so the hit lands
    // with punch before the rubbery tumble continues
    if (fallEngine.hitStop > 0) {
      fallEngine.hitStop -= dt;
    } else {
      bail.riderBody.step(dt, 0, true);
      bail.bikeBody.step(dt, 0, true);
    }
    if (fallEngine.active) fallEngine.update(dt); else this._flail(dt);

    // Knockout blackout: the dissolve starts the instant the bail triggers, so
    // the launch is glimpsed through the darkening frame before the reset
    if (bail.fade === 'out') {
      bail.fadeT += dt;
      fadeEl.style.opacity = smoothstep01(bail.fadeT / 0.6);
      if (bail.fadeT >= 0.6) {
        this.state = 'RECOVER';
        bail.t = 0;
        fadeEl.style.opacity = 1;
      }
    }
  }

  _updateRecover(dt) {
    bail.t += dt;
    if (bail.t > 0.30 && !bail.resetDone) {
      bail.resetDone = true;
      this._resetAfterBail();
    }
    if (bail.resetDone) {
      bail.fade = 'in';
      fadeEl.style.opacity = 1 - smoothstep01((bail.t - 0.30) / 0.5);
      if (bail.t > 0.85) {
        fadeEl.style.opacity = 0;
        this.state = 'PEDAL';
      }
    }
  }

  _resetAfterBail() {
    fallEngine.end();
    // rider back into the rig hierarchy
    bail.riderParent.add(bail.riderNode);
    bail.riderNode.position.copy(bail.riderSaved.pos);
    bail.riderNode.quaternion.copy(bail.riderSaved.quat);
    bail.riderNode.scale.copy(bail.riderSaved.scale);

    // step bike slightly back from the crash point in the skatepark, upright
    S.x -= Math.cos(S.heading) * 1.8;
    S.z += Math.sin(S.heading) * 1.8;
    bike.position.set(S.x, 0, S.z);
    bike.rotation.order = 'YZX';
    bike.rotation.set(0, S.heading, 0);
    restoreRestTransforms();
    mixer.stopAllAction();
    restoreRestTransforms();

    const pedalAct = actions.Pedal_Loop;
    if (pedalAct) {
      pedalAct.reset();
      pedalAct.setLoop(THREE.LoopRepeat, Infinity);
      pedalAct.timeScale = 0.01;
      pedalAct.setEffectiveWeight(0.0);
      pedalAct.play();
    }
    if (actions.SkateStart) {
      actions.SkateStart.reset();
      actions.SkateStart.setLoop(THREE.LoopRepeat, Infinity);
      actions.SkateStart.timeScale = 1.0;
      actions.SkateStart.setEffectiveWeight(1.0);
      actions.SkateStart.play();
    }
    if (actions.WalkBack) {
      actions.WalkBack.reset();
      actions.WalkBack.setLoop(THREE.LoopRepeat, Infinity);
      actions.WalkBack.timeScale = 0.01;
      actions.WalkBack.setEffectiveWeight(0.0);
      actions.WalkBack.play();
    }
    mixer.update(0);
    applySteerAndArmIK(0, 1.0);

    S.speed = 0;
    S.pedalStrokes = 0;
    S.stopW = 1.0; S.walkBackW = 0;
    S.lean = 0; S.leanRate = 0; S.zVel = 0;
    S.pushX = 0; S.blocked = false;
    S.airY = 0; S.vy = 0; S.supportY = 0; S.pitch = 0; S.supMiss = 0;
    S.air = false;
    S.grinding = false; S.grindRail = null; S.grindCooldown = 0; S.snapPhase = 'none';
    blob.visible = true;
    bail.bikeBody = bail.riderBody = null;
    if (this.state === 'BAIL') this.state = 'PEDAL';
  }

  update(dt) {
    if (!ready || !mixer) return;
    if (this.state === 'BAIL') { this._updateBail(dt); return; }
    if (this.state === 'RECOVER') { this._updateRecover(dt); return; }

    const pedalAct = actions.Pedal_Loop;

    if (this.state === 'BLEND_IN') {
      this.timer += dt;
      const w = smoothstep01(this.timer / this.blendInDur);
      const trickAct = actions[this.currentTrick];
      const skateAct = actions.SkateStart;
      const wbAct = actions.WalkBack;

      if (pedalAct) {
        pedalAct.timeScale = (1.0 - w) * 0.5;
        pedalAct.setEffectiveWeight(this.startPedalW * (1.0 - w));
      }
      if (skateAct) skateAct.setEffectiveWeight(this.startSkateW * (1.0 - w));
      if (wbAct) wbAct.setEffectiveWeight(this.startWalkW * (1.0 - w));
      if (actions.WalkBack_Left) actions.WalkBack_Left.setEffectiveWeight(0.0);
      if (actions.WalkBack_Right) actions.WalkBack_Right.setEffectiveWeight(0.0);
      if (trickAct) trickAct.setEffectiveWeight(w);

      mixer.update(dt);
      // Smoothly slerp crank & pedals from their pedaling angle into the trick's horizontal lock
      this._slerpBikeControlsToRest(w);
      // Keep rider's feet riding the circular pedal arc during BLEND_IN so knees never cut through the frame
      if (this.startPedalW > 0.25) {
        applyPedalLegIK(this.startPedalW * (1.0 - w));
      }
      // Lock hands onto the handlebar grips throughout BLEND_IN so linear bone blending never drifts the wrists!
      if (this.currentTrick !== 'Barspin') {
        const steerTarget = (this.currentTrick === 'XUp' || this.currentTrick === 'Tabletop')
          ? steerNode.quaternion
          : null;
        if (!steerTarget) {
          applySteerAndArmIK(-S.delta * 0.24 * (1.0 - w), 1.0);
        } else {
          applySteerAndArmIK(0, 1.0, true);
        }
      }

      if (this.timer >= this.blendInDur) {
        if (pedalAct) pedalAct.setEffectiveWeight(0.0);
        if (skateAct) skateAct.setEffectiveWeight(0.0);
        if (wbAct) wbAct.setEffectiveWeight(0.0);
        S.stopW = 0; S.walkBackW = 0;
        if (trickAct) trickAct.setEffectiveWeight(1.0);
        const idQ = _stQ.set(0, 0, 0, 1);
        if (crankNode) crankNode.quaternion.copy(idQ);
        if (pedalLNode) pedalLNode.quaternion.copy(idQ);
        if (pedalRNode) pedalRNode.quaternion.copy(idQ);
        if (steerNode && this.currentTrick !== 'XUp' && this.currentTrick !== 'Tabletop') steerNode.quaternion.copy(idQ);
        if (barSpinNode && this.currentTrick !== 'Barspin') barSpinNode.quaternion.copy(idQ);
        mixer.update(0);
        if (this.currentTrick !== 'Barspin' && this.currentTrick !== 'NoHander') {
          applySteerAndArmIK(0, 1.0, true);
        }
        this.state = 'AIR';
      }
    } else if (this.state === 'COMBO_BLEND') {
      this.timer += dt;
      const w = smoothstep01(this.timer / this.comboDur);
      const prevAct = actions[this.prevTrick];
      const nextAct = actions[this.currentTrick];
      if (prevAct) prevAct.setEffectiveWeight(1.0 - w);
      if (nextAct) nextAct.setEffectiveWeight(w);

      mixer.update(dt);
      this._slerpBikeControlsToRest(w);
      if (this.currentTrick !== 'Barspin' && this.currentTrick !== 'NoHander' &&
          this.prevTrick !== 'Barspin' && this.prevTrick !== 'NoHander') {
        applySteerAndArmIK(0, 1.0, true);
      }

      if (this.timer >= this.comboDur) {
        if (prevAct) {
          prevAct.setEffectiveWeight(0.0);
          prevAct.stop();
        }
        if (nextAct) nextAct.setEffectiveWeight(1.0);
        this.prevTrick = null;
        this.state = 'AIR';
      }
    } else if (this.state === 'AIR') {
      mixer.update(dt);
      // Keep hands 100% locked onto the handlebar grips for all gripped air tricks (BunnyHop, XUp, Tabletop)
      if (this.currentTrick !== 'Barspin' && this.currentTrick !== 'NoHander') {
        applySteerAndArmIK(0, 1.0, true);
      }
      const trickAct = actions[this.currentTrick];
      if (trickAct) {
        // Snap clips: freeze on the grind stance (hold frame ~f44) while the pegs
        // are biting the rail; on rail exit the clip resumes and plays its pop-off.
        const isSnapClip = this.currentTrick === 'SnapFront' || this.currentTrick === 'DoubleSnap';
        if (isSnapClip && S.grinding) {
          if (trickAct.time >= 1.48) trickAct.timeScale = 0;
        } else {
          const dur = TRICK_END_TIME[this.currentTrick] || trickAct.getClip().duration;
          if (trickAct.time >= dur - this.blendOutWindow) {
            this._beginBlendOut();
          }
        }
      }
    } else if (this.state === 'BLEND_OUT') {
      this.timer += dt;
      const w = smoothstep01(this.timer / this.blendOutWindow);
      const trickAct = actions[this.currentTrick];
      if (trickAct) trickAct.setEffectiveWeight(1.0 - w);
      if (pedalAct) pedalAct.setEffectiveWeight(w);

      mixer.update(dt);

      // Blend any residual BarSpin/Steer rotation smoothly back to identity, and keep hands locked on grips!
      const idQ = new THREE.Quaternion(0, 0, 0, 1);
      if (barSpinNode) barSpinNode.quaternion.slerp(idQ, w);
      if (steerNode) steerNode.quaternion.slerp(idQ, w);
      applySteerAndArmIK(-S.delta * 0.24 * w, 1.0);

      if (this.timer >= this.blendOutWindow) {
        this._finishLanding();
      }
    } else {
      // 'PEDAL' state: cross-fade between standing Pedal_Loop, SkateStart (stopped),
      // and WalkBack (walking backward), with crank phase alignment so feet never pop
      const wantStop = !S.air && S.speed < 0.9;
      const wantWalkBack = !S.air && S.speed < -0.06;
      S.stopW += ((wantStop ? 1 : 0) - S.stopW) * Math.min(1, dt * 6);
      S.walkBackW += ((wantWalkBack ? 1 : 0) - S.walkBackW) * Math.min(1, dt * 8);

      const skateAct = actions.SkateStart;
      const wbAct = actions.WalkBack;

      if (skateAct && wbAct) {
        if (pedalAct) pedalAct.setEffectiveWeight(1.0 - S.stopW);
        skateAct.setEffectiveWeight(S.stopW * (1.0 - S.walkBackW));
        const wbRate = S.walkBackW > 0.05 ? THREE.MathUtils.clamp(Math.abs(S.speed) / 1.35, 0.55, 1.65) : 0.01;
        wbAct.timeScale = wbRate;
        wbAct.setEffectiveWeight(S.stopW * S.walkBackW);
        if (actions.WalkBack_Left) actions.WalkBack_Left.setEffectiveWeight(0.0);
        if (actions.WalkBack_Right) actions.WalkBack_Right.setEffectiveWeight(0.0);
        mixer.update(dt);
      } else if (skateAct) {
        if (pedalAct) pedalAct.setEffectiveWeight(1.0 - S.stopW);
        skateAct.setEffectiveWeight(S.stopW);
        mixer.update(dt);
      } else {
        mixer.update(dt);
        if (S.stopW > 0.001) applyStopPose(S.stopW);
      }
      // Keep crank & pedals locked to horizontal 0-deg rest when stopped in SkateStart, WalkBack, or Double Peg Grind!
      const lockCrankW = S.grinding ? 1.0 : S.stopW;
      if (lockCrankW > 0.001) {
        const idQ = _stQ.set(0, 0, 0, 1);
        if (crankNode) crankNode.quaternion.slerp(idQ, lockCrankW);
        if (pedalLNode) pedalLNode.quaternion.slerp(idQ, lockCrankW);
        if (pedalRNode) pedalRNode.quaternion.slerp(idQ, lockCrankW);
        if (S.grinding && S.stopW < 0.25) {
          applyPedalLegIK(1.0);
        }
      }
      // Turn the handlebar visually with steering and keep hands/arms anchored cleanly via 2-bone IK
      const maxSteerRad = S.stopW > 0.5 ? 0.36 : 0.24;
      applySteerAndArmIK(-S.delta * maxSteerRad, 1.0);
    }

    // Update landing spring-damper (stiffness=180, damping=18)
    const k = 180, d = 18;
    const acc = -k * this.springPos - d * this.springVel;
    this.springVel += acc * dt;
    this.springPos += this.springVel * dt;
    if (Math.abs(this.springPos) < 1e-4 && Math.abs(this.springVel) < 1e-4) {
      this.springPos = 0;
      this.springVel = 0;
    }
    bike.position.y = Math.max(-0.04, this.springPos) + S.airY;
  }
}

const fsm = new BMXAnimStateMachine();

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const barEl = document.querySelector('#bar i');
// bmx_game.min.glb = bmx_game.glb compressed (meshopt geometry/animation + WebP texture): 8.2 MB -> 1.9 MB
loader.load('./assets/bmx_game.min.glb',
  (gltf) => {
    gltf.scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;   // no projected sun shadow from bike + rider
        o.receiveShadow = true;
        o.frustumCulled = false;
        if (o.name === 'RiderMesh' || o.isSkinnedMesh) {
          o.geometry.computeVertexNormals();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (!m) continue;
            m.metalness = 0.0;
            m.roughness = 0.78;
            m.envMapIntensity = 0.45;
            m.transparent = false;
            m.depthWrite = true;
            m.alphaTest = 0.0;
            m.normalMap = null;
            m.side = THREE.FrontSide;
            m.needsUpdate = true;
          }
        }
      }
    });

    bike.add(gltf.scene);
    gltfScene = gltf.scene;
    steerNode = gltf.scene.getObjectByName('CTRL_Steer');
    barSpinNode = gltf.scene.getObjectByName('CTRL_BarSpin');
    rootNode = gltf.scene.getObjectByName('BMX_GameRoot');
    crankNode = gltf.scene.getObjectByName('CTRL_Crank');
    pedalLNode = gltf.scene.getObjectByName('CTRL_PedalL');
    pedalRNode = gltf.scene.getObjectByName('CTRL_PedalR');

    gltf.scene.position.set(0, 0, 0);

    // Rider armature node (contains mixamorigHips + RiderMesh) — saved so we
    // can detach it into world space during a crash and re-attach on recover
    bail.riderNode = gltf.scene.getObjectByName('Rider');
    if (!bail.riderNode) {
      const skin = gltf.scene.getObjectByName('RiderMesh');
      if (skin) bail.riderNode = skin.parent;
    }
    if (bail.riderNode) {
      bail.riderParent = bail.riderNode.parent;
      bail.riderSaved.pos.copy(bail.riderNode.position);
      bail.riderSaved.quat.copy(bail.riderNode.quaternion);
      bail.riderSaved.scale.copy(bail.riderNode.scale);
    }
    buildBikeProbes();
    vizProbes(false); // keep debug wireframes/dots off by default so the real 3D pegs & tyres look clean!
    // Procedural bail-flail: arms + head rotate in world space while airborne
    for (const [bn, ax, ay, az, rate] of [
      ['mixamorigLeftArm', 0, 0, 1, 2.4], ['mixamorigRightArm', 0, 0, 1, 2.4],
      ['mixamorigLeftForeArm', 0, 0, 1, 1.6], ['mixamorigRightForeArm', 0, 0, 1, 1.6],
      ['mixamorigHead', 0, 0, 1, 1.0],
    ]) {
      const b = gltf.scene.getObjectByName(bn);
      if (b) flailBones.push({ bone: b, axis: new THREE.Vector3(ax, ay, az).normalize(), rate });
    }

    mixer = new THREE.AnimationMixer(gltf.scene);
    for (const clip of gltf.animations) {
      const act = mixer.clipAction(clip);
      actions[clip.name] = act;
      clipList.push(clip.name);
    }

    if (actions.Pedal_Loop) {
      actions.Pedal_Loop.setLoop(THREE.LoopRepeat, Infinity);
      actions.Pedal_Loop.timeScale = 1.15;
      actions.Pedal_Loop.play();
    }
    for (const loopClip of ['SkateStart', 'WalkBack', 'WalkBack_Left', 'WalkBack_Right']) {
      if (actions[loopClip]) {
        actions[loopClip].setLoop(THREE.LoopRepeat, Infinity);
        actions[loopClip].setEffectiveWeight(0.0);
        actions[loopClip].play();
      }
    }
    mixer.update(0);               // evaluate t=0 attack stance first
    saveRestTransforms(gltf.scene);// save BMX attack stance as the clean reference pose!
    buildStopPose(gltf.scene);     // capture reference world rotations

    // Start static on the bike (SkateStart stance: foot planted, hands on grips, ready to pedal)
    if (actions.Pedal_Loop) {
      actions.Pedal_Loop.timeScale = 0.01;
      actions.Pedal_Loop.setEffectiveWeight(0.0);
    }
    if (actions.SkateStart) {
      actions.SkateStart.setEffectiveWeight(1.0);
    }
    mixer.update(0);
    applySteerAndArmIK(0, 1.0);

    for (const n of ['BunnyHop', 'Barspin', 'XUp', 'NoHander', 'Tabletop', 'SnapFront', 'DoubleSnap']) {
      if (actions[n]) {
        actions[n].setLoop(THREE.LoopOnce, 1);
        actions[n].clampWhenFinished = true;
      }
    }

    window.__dbg = {
      gltf, bike, mixer, actions, fsm, bail, fallEngine, S, kickers, cones, world, barriers,
      bikeProbes, wheelCylinders, bikePegs, grindRails, colliders, vizProbes, meshCollideAll, sampleTerrainSurfaceAt,
      RETRO, RETRO_LOOK, retroSky, retroClouds,
      playTrick: (n) => fsm.requestTrick(n),
      crash: (t, d) => fsm.beginBail(t || 'front', d || 1),
      restoreRestTransforms,
    };
    console.log('clips:', clipList);
    ready = true;
    const ld = document.getElementById('loading');
    if (ld) {
      ld.style.opacity = 0;
      setTimeout(() => ld.remove(), 450);
    }
  },
  (e) => { if (e.total && barEl) barEl.style.width = (e.loaded / e.total * 100) + '%'; },
  (e) => console.error('glTF load failed:', e));

// ---------- gameplay state ----------
const S = {
  x: 0, z: 0, zVel: 0,
  speed: 0,
  pedalEffort: 0,
  pedalStrokes: 0,       // cumulative pedal half-strokes from standstill (strokes 1-2 heavy, 3-4+ explosive!)
  coastImpulse: 0,       // stored momentum/intention timer when coasting
  grinding: false,       // true while locked in a Double Peg Grind on a rail or ledge
  grindRail: null,       // active grindRail object
  grindSide: 1,          // -1 = left pegs, +1 = right pegs
  grindTime: 0,
  grindTickScore: 0,
  grindBalance: 0,       // lateral balance over the 2 pegs
  grindCooldown: 0,
  snapPhase: 'none',   // 'none' | 'magnet' | 'front' | 'rearSnap' | 'grind'
  snapT: 0,
  steer: 0, delta: 0,
  heading: 0,
  lean: 0, leanRate: 0,
  pitch: 0, pitchRate: 0,
  wheelFrontY: 0, wheelRearY: 0,
  cogWorld: new THREE.Vector3(0, 0.85, 0),
  air: false,
  trick: null,
  score: 0, combo: 0,
  special: 0,            // THPS-style Special meter (0..1), filled by tricks/grinds, emptied on bail
  sessionTime: 120,      // 2:00 run timer
  shake: 0, pushX: 0, blocked: false, stopW: 1.0, walkBackW: 0,
  airY: 0, vy: 0, supportY: 0, airTime: 0, supMiss: 0,
  camYaw: -0.18,
  camPitch: 0.26,
  camDist: 3.45,
};
const BASE_SPEED = 0.0, MAX_SPEED = 11.2;
// Metres travelled per crank revolution: 20" wheel (~1.60 m circumference) x 25/9 gearing
const GEAR_DEVELOPMENT = 4.4;

function playTrick(name) {
  fsm.requestTrick(name);
}

// ---------- Left D-Pad Quadrant (▲ Arriba, ▼ Abajo, ◀ Izquierda, ▶ Derecha) ----------
const joy = { x: 0, y: 0 };
const dpadState = { up: false, down: false, left: false, right: false };
const dpadEl = document.getElementById('dpad');
const dpadBtns = {
  up:    document.getElementById('dp-up'),
  down:  document.getElementById('dp-down'),
  left:  document.getElementById('dp-left'),
  right: document.getElementById('dp-right'),
};

function syncDpadToJoy() {
  joy.x = (dpadState.right ? 1 : 0) - (dpadState.left ? 1 : 0);
  joy.y = (dpadState.up ? 1 : 0) - (dpadState.down ? 1 : 0);
  for (const k of ['up', 'down', 'left', 'right']) {
    if (dpadBtns[k]) dpadBtns[k].classList.toggle('active', !!dpadState[k]);
  }
}

const dpadPointers = new Map();
function updateDpadFromPoint(clientX, clientY) {
  if (!dpadEl) return { up: false, down: false, left: false, right: false };
  const r = dpadEl.getBoundingClientRect();
  const dx = (clientX - (r.left + r.width / 2)) / (r.width / 2);
  const dy = (clientY - (r.top + r.height / 2)) / (r.height / 2);
  const dist = Math.hypot(dx, dy);
  if (dist < 0.16) return { up: false, down: false, left: false, right: false };
  return {
    up:    dy < -0.28,
    down:  dy >  0.28,
    left:  dx < -0.28,
    right: dx >  0.28,
  };
}

function recomputeAllDpadPointers() {
  dpadState.up = dpadState.down = dpadState.left = dpadState.right = false;
  for (const st of dpadPointers.values()) {
    if (st.up) dpadState.up = true;
    if (st.down) dpadState.down = true;
    if (st.left) dpadState.left = true;
    if (st.right) dpadState.right = true;
  }
  syncDpadToJoy();
}

if (dpadEl) {
  dpadEl.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    try { dpadEl.setPointerCapture(e.pointerId); } catch (_) {}
    dpadPointers.set(e.pointerId, updateDpadFromPoint(e.clientX, e.clientY));
    recomputeAllDpadPointers();
  });
  dpadEl.addEventListener('pointermove', (e) => {
    if (!dpadPointers.has(e.pointerId)) return;
    dpadPointers.set(e.pointerId, updateDpadFromPoint(e.clientX, e.clientY));
    recomputeAllDpadPointers();
  });
  const endDpad = (e) => {
    if (!dpadPointers.has(e.pointerId)) return;
    dpadPointers.delete(e.pointerId);
    recomputeAllDpadPointers();
  };
  dpadEl.addEventListener('pointerup', endDpad);
  dpadEl.addEventListener('pointercancel', endDpad);
}

// ---------- ONE-THUMB TOUCH SCHEME (Snapchat Web Lens, portrait) ----------
// Hold = pedal · drag left/right = steer · drag down = brake / walk back
// Tap = Bunny Hop (tap again while front-peg grinding = Double Snap)
// Flick in the air: ← Barspin · → Tabletop · ↑ X-Up · ↓ No-Hander
// Airborne near a rail the front pegs auto-seek it (grind assist).
const thumb = { id: null, x0: 0, y0: 0, t0: 0, trail: [] };
const session = { state: 'title', best: 0 };   // title -> run -> over
function thumbStart(e) {
  if (session.state !== 'run' || thumb.id !== null) return;
  e.preventDefault();
  thumb.id = e.pointerId; thumb.x0 = e.clientX; thumb.y0 = e.clientY; thumb.t0 = performance.now();
  thumb.trail = [{ x: e.clientX, y: e.clientY, t: thumb.t0 }];
  joy.y = 1; joy.x = 0;
}
function thumbMove(e) {
  if (e.pointerId !== thumb.id) return;
  const now = performance.now();
  thumb.trail.push({ x: e.clientX, y: e.clientY, t: now });
  while (thumb.trail.length > 2 && now - thumb.trail[0].t > 160) thumb.trail.shift();
  const W = Math.max(320, innerWidth);
  const dx = (e.clientX - thumb.x0) / (W * 0.2);
  const dy = (e.clientY - thumb.y0) / (W * 0.2);
  joy.x = Math.abs(dx) < 0.12 ? 0 : THREE.MathUtils.clamp(dx, -1, 1);
  joy.y = dy > 0.75 ? -1 : 1;
}
function thumbEnd(e) {
  if (e.pointerId !== thumb.id) return;
  const now = performance.now();
  const dist = Math.hypot(e.clientX - thumb.x0, e.clientY - thumb.y0);
  const first = thumb.trail[0] || { x: thumb.x0, y: thumb.y0, t: thumb.t0 };
  const fx = e.clientX - first.x, fy = e.clientY - first.y;
  const flick = Math.hypot(fx, fy) > innerWidth * 0.11 && now - first.t < 170;
  if (now - thumb.t0 < 230 && dist < innerWidth * 0.04) {
    if (S.grinding && S.snapPhase === 'front') { snapIn.b = true; setTimeout(() => { snapIn.b = false; }, 200); }
    else playTrick('BunnyHop');
  } else if (flick) {
    const clip = Math.abs(fx) > Math.abs(fy) ? (fx < 0 ? 'Barspin' : 'Tabletop') : (fy < 0 ? 'XUp' : 'NoHander');
    if (!S.air && !S.trick) playTrick('BunnyHop');
    playTrick(clip);
  }
  thumb.id = null; joy.x = 0; joy.y = 0;
}
canvas.addEventListener('pointerdown', thumbStart, { passive: false });
addEventListener('pointermove', thumbMove);
addEventListener('pointerup', thumbEnd);
addEventListener('pointercancel', thumbEnd);
addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- Virtual joystick (bottom-left): ↑ pedal · ↓ brake / walk back · ←/→ steer ----------
const stickEl = document.getElementById('stick'), knobEl = document.getElementById('knob');
let stickId = null;
function stickAt(e) {
  const r = stickEl.getBoundingClientRect(), R = r.width / 2;
  let dx = (e.clientX - r.left - R) / R, dy = (e.clientY - r.top - R) / R;
  const m = Math.hypot(dx, dy);
  if (m > 1) { dx /= m; dy /= m; }
  knobEl.style.transform = `translate(${dx * 30}px, ${dy * 30}px)`;
  joy.x = Math.abs(dx) < 0.15 ? 0 : dx;
  joy.y = Math.abs(dy) < 0.2 ? 0 : THREE.MathUtils.clamp(-dy * 1.3, -1, 1);
}
function stickEnd(e) {
  if (e && e.pointerId !== stickId) return;
  stickId = null; joy.x = 0; joy.y = 0; knobEl.style.transform = '';
}
stickEl.addEventListener('pointerdown', (e) => {
  if (session.state !== 'run' || stickId !== null) return;
  e.preventDefault(); e.stopPropagation();
  stickId = e.pointerId;
  try { stickEl.setPointerCapture(e.pointerId); } catch (_) {}
  stickAt(e);
});
stickEl.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) stickAt(e); });
stickEl.addEventListener('pointerup', stickEnd);
stickEl.addEventListener('pointercancel', stickEnd);

// ---------- Trick pad (bottom-right): JUMP + radial TRICK menu ----------
// Hold TRICK -> trick circles fan out around it; slide onto one and release to throw it.
// Quick tap (release on the button) = Barspin. JUMP while front-peg grinding = Double Snap;
// airborne near a rail the pegs auto-seek it.
function flash(el) { el.classList.add('active'); setTimeout(() => el.classList.remove('active'), 140); }
const jumpEl = document.getElementById('jump'), trickEl = document.getElementById('b-trick');
const trickWrap = document.getElementById('trickwrap');
const sats = [...trickWrap.querySelectorAll('.sat')];
const satPos = sats.map((el) => [parseFloat(el.style.getPropertyValue('--x')), parseFloat(el.style.getPropertyValue('--y'))]);
const trickMenu = { id: null, sel: -1 };
jumpEl.addEventListener('pointerdown', (e) => {
  e.preventDefault(); e.stopPropagation(); flash(jumpEl);
  if (S.grinding && S.snapPhase === 'front') { snapIn.b = true; setTimeout(() => { snapIn.b = false; }, 200); }
  else playTrick('BunnyHop');
});
function trickPick(e) {
  const r = trickEl.getBoundingClientRect(), k = r.width / 64;
  const dx = (e.clientX - r.left - r.width / 2) / k, dy = (e.clientY - r.top - r.height / 2) / k;
  let best = -1, bestD = Infinity;
  if (Math.hypot(dx, dy) > 28) {
    satPos.forEach(([x, y], i) => { const d = Math.hypot(dx - x, dy - y); if (d < bestD) { bestD = d; best = i; } });
  }
  trickMenu.sel = best;
  sats.forEach((el, i) => el.classList.toggle('sel', i === best));
}
function closeTrickMenu() {
  trickMenu.id = null; trickMenu.sel = -1;
  trickWrap.classList.remove('open'); trickEl.classList.remove('active');
  for (const el of sats) el.classList.remove('sel');
}
trickEl.addEventListener('pointerdown', (e) => {
  if (session.state !== 'run' || trickMenu.id !== null) return;
  e.preventDefault(); e.stopPropagation();
  trickMenu.id = e.pointerId; trickMenu.sel = -1;
  try { trickEl.setPointerCapture(e.pointerId); } catch (_) {}
  trickWrap.classList.add('open'); trickEl.classList.add('active');
});
trickEl.addEventListener('pointermove', (e) => { if (e.pointerId === trickMenu.id) trickPick(e); });
function trickRelease(e) {
  if (e.pointerId !== trickMenu.id) return;
  trickPick(e);
  const clip = trickMenu.sel >= 0 ? sats[trickMenu.sel].dataset.trick : 'Barspin';
  closeTrickMenu();
  if (e.type === 'pointerup' && session.state === 'run') playTrick(clip);
}
trickEl.addEventListener('pointerup', trickRelease);
trickEl.addEventListener('pointercancel', trickRelease);

// ---------- Peg snap inputs: A = front peg bites, B = rear peg slams ----------
const snapIn = { a: false, b: false, xrA: false, xrB: false };
for (const [id, k] of [['b-snapA', 'a'], ['b-snapB', 'b']]) {
  const el = document.getElementById(id);
  if (!el) continue;
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); snapIn[k] = true; el.classList.add('active'); });
  const off = () => { snapIn[k] = false; el.classList.remove('active'); };
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('pointerleave', off);
}

const keys = {};
addEventListener('keydown', (e) => {
  if (session.state !== 'run') { if (e.code === 'Space' || e.code === 'Enter') startRun(); return; }
  keys[e.code] = true;
  if (e.code === 'Space') playTrick('BunnyHop');
  if (e.code === 'KeyQ') playTrick('Barspin');
  if (e.code === 'KeyE') playTrick('XUp');
  if (e.code === 'KeyR') playTrick('NoHander');
  if (e.code === 'KeyT') playTrick('Tabletop');
  if (e.code === 'KeyZ') snapIn.a = true;   // A = front peg snap
  if (e.code === 'KeyX') snapIn.b = true;   // B = rear peg slam (Double Snap)
});
addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'KeyZ') snapIn.a = false;
  if (e.code === 'KeyX') snapIn.b = false;
});

// ---------- loop ----------
const timer = new THREE.Timer();
const camTgt = new THREE.Vector3();
const tmpVec = new THREE.Vector3();
const tmpQ1 = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpQ3 = new THREE.Quaternion();

function launchCone(c, dz) {
  c.userData.flying = true;
  const b = new RigidBody(c, { mass: 0.4, restitution: 0.45, friction: 0.6, angDamp: 0.5 });
  const side = dz !== 0 ? -Math.sign(dz) : (Math.random() < 0.5 ? -1 : 1);
  const fx = Math.cos(S.heading), fz = -Math.sin(S.heading);
  const rx = Math.sin(S.heading), rz = Math.cos(S.heading);
  const sp = Math.abs(S.speed) * 0.45 + 0.8, lat = side * (1.1 + Math.random() * 0.9);
  b.vel.set(fx * sp + rx * lat, 2.0 + Math.random() * 0.9, fz * sp + rz * lat);
  b.angVel.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 14);
  b.addContact(new THREE.Vector3(0, 0.14, 0), 0.10);
  b.addContact(new THREE.Vector3(0, 0.26, 0), 0.05);
  bail.coneBodies.push(b);
}

// ---------- WebXR (VR / AR) session & controller input ----------
const xrInput = { x: 0, y: 0, prevBtns: new Map() };
const xrBtn = document.getElementById('xr-btn');
let activeXRSession = null;

async function setupXRButton() {
  if (!xrBtn) return;
  let mode = null;
  if (navigator.xr) {
    try {
      if (await navigator.xr.isSessionSupported('immersive-vr')) mode = 'immersive-vr';
      else if (await navigator.xr.isSessionSupported('immersive-ar')) mode = 'immersive-ar';
    } catch (_) {}
  }
  xrBtn.textContent = mode === 'immersive-ar' ? 'ENTER AR (WebXR)' : 'ENTER VR (WebXR)';
  xrBtn.addEventListener('click', async () => {
    if (activeXRSession) { activeXRSession.end(); return; }
    if (!navigator.xr || !mode) {
      showWipe('WEBXR READY');
      return;
    }
    try {
      const session = await navigator.xr.requestSession(mode, {
        optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
      });
      activeXRSession = session;
      xrRig.add(camera);
      await renderer.xr.setSession(session);
      xrBtn.textContent = 'EXIT XR';
      session.addEventListener('end', () => {
        activeXRSession = null;
        scene.add(camera);
        xrBtn.textContent = mode === 'immersive-ar' ? 'ENTER AR (WebXR)' : 'ENTER VR (WebXR)';
      });
    } catch (err) {
      console.warn('WebXR session failed:', err);
    }
  });
}
setupXRButton();

function pollXRInput() {
  xrInput.x = 0;
  xrInput.y = 0;
  snapIn.xrA = false;
  snapIn.xrB = false;
  const session = renderer.xr.getSession();
  if (!session) return;
  for (const src of session.inputSources) {
    const gp = src.gamepad;
    if (!gp) continue;
    const axX = gp.axes[2] !== undefined ? gp.axes[2] : (gp.axes[0] || 0);
    const axY = gp.axes[3] !== undefined ? gp.axes[3] : (gp.axes[1] || 0);
    if (Math.abs(axX) > Math.abs(xrInput.x)) xrInput.x = axX;
    if (Math.abs(axY) > Math.abs(xrInput.y)) xrInput.y = -axY;
    const key = src.handedness || 'default';
    const prev = xrInput.prevBtns.get(key) || [];
    const cur = gp.buttons.map((b) => !!b.pressed);
    // Trigger (0) or A/X (4) = BunnyHop, Squeeze (1) = Barspin, B/Y (5) = NoHander / Tabletop
    if (cur[0] && !prev[0]) playTrick('BunnyHop');
    if (cur[4] && !prev[4]) playTrick(src.handedness === 'left' ? 'XUp' : 'BunnyHop');
    if (cur[1] && !prev[1]) playTrick(src.handedness === 'left' ? 'Tabletop' : 'Barspin');
    if (cur[5] && !prev[5]) playTrick('NoHander');
    // XR A (4) / B (5) double as peg-snap inputs while held in the air
    snapIn.xrA = snapIn.xrA || !!cur[4];
    snapIn.xrB = snapIn.xrB || !!cur[5];
    xrInput.prevBtns.set(key, cur);
  }
}

function update(dt) {
  pollXRInput();
  const riding = fsm.state !== 'BAIL' && fsm.state !== 'RECOVER' && session.state === 'run';
  const inX = riding ? joy.x + xrInput.x + (keys.ArrowRight || keys.KeyD ? 1 : 0) - (keys.ArrowLeft || keys.KeyA ? 1 : 0) : 0;
  const inY = riding ? joy.y + xrInput.y + (keys.ArrowUp || keys.KeyW ? 1 : 0) - (keys.ArrowDown || keys.KeyS ? 1 : 0) : 0;

  // ===== Progressive Pedaling Physics (Heavy Strokes 1-2 -> Explosive Strokes 3-4+ -> Momentum Coasting) =====
  // - Strokes 1 & 2 from standstill (`pedalStrokes < 2.0`): heavy gear resistance; crank turns slowly
  //   with distinct downstroke torque pulses (`sin^2(pi * crankPhase)`) as you overcome bike+rider inertia.
  // - Strokes 3 & 4+ (`pedalStrokes >= 2.0`): inertia broken! Each pedal push adds strong acceleration
  //   and even when already moving fast, pedaling harder continues to add top-end speed up to MAX_SPEED.
  // - Coasting (`|inY| <= 0.05`): stored impulse/intention (`coastImpulse`) carries the bike smoothly,
  //   growing on downslopes and decaying faster on upslopes according to bike+rider CoG weight.
  const onFeet = !S.air && !S.grinding && (S.stopW > 0.45 || S.walkBackW > 0.05 || S.speed <= 0.30 || S.blocked);
  const pedalAct = actions.Pedal_Loop;
  const crankPhase = pedalAct ? ((pedalAct.time % 1.0) + 1.0) % 1.0 : 0.25;
  // Two power downstrokes per full crank revolution (right foot downstroke + left foot downstroke)
  const strokePulse = 0.55 + 0.75 * Math.pow(Math.sin(crankPhase * Math.PI * 2), 2);
  let curCadence = 0.02;

  if (!riding) {
    S.pedalEffort = 0;
    S.pedalStrokes = 0;
    S.coastImpulse = 0;
    S.speed += (0 - S.speed) * Math.min(1, dt * 5.0);
  } else if (S.grinding) {
    // Sliding on 2 pegs along a rail/ledge: low steel-on-steel friction!
    S.pedalEffort = 0;
    S.speed = Math.max(0, S.speed - 0.38 * dt);
  } else if (inY > 0.05) {
    S.pedalEffort = THREE.MathUtils.clamp(inY, 0, 1);
    if (S.speed < 0 && S.walkBackW > 0.15) {
      // Transitioning from intentional reverse walk to forward pedaling
      S.speed = Math.min(0, S.speed + inY * 8.5 * dt);
      S.pedalStrokes = 0;
    } else if (!S.blocked) {
      if (S.speed < 0) S.speed = 0;
      if (S.speed > 3.2 && S.pedalStrokes < 2.2) S.pedalStrokes = 2.2;

      // S-curve across the first 4 pedal strokes:
      // - Strokes 0..2: heavy initial leverage (cadence 0.52 -> 0.88, torque building against inertia)
      // - Strokes 2..4+: rapid spin-up where the bike surges into high speed!
      const strokeRamp = smoothstep01((S.pedalStrokes - 0.65) / 2.0); // ~0.0 at stroke 0, ~0.40 at stroke 1.5, ~0.92 at stroke 2.5, 1.0 at stroke 3+
      curCadence = Math.min(2.6, Math.max(0, S.speed) / GEAR_DEVELOPMENT);
      // Advance cumulative pedal half-strokes (2 half-strokes per 1.0s of Pedal_Loop)
      S.pedalStrokes = Math.min(8.0, S.pedalStrokes + curCadence * 2.0 * dt);

      // Acceleration: heavy & pulsed on strokes 1-2, then strong additive acceleration on strokes 3-4+
      const baseAcc = THREE.MathUtils.lerp(2.15, 6.8, strokeRamp);
      const headroom = Math.max(0.22, 1.0 - Math.pow(S.speed / MAX_SPEED, 1.35) * 0.78);
      const pulseFactor = S.pedalStrokes < 2.2 ? strokePulse : (0.85 + 0.20 * strokePulse);
      S.speed = Math.min(MAX_SPEED, S.speed + S.pedalEffort * baseAcc * pulseFactor * headroom * dt);

      // Build up stored rider intention / momentum reserve (`coastImpulse`, up to 3.2s of free glide)
      S.coastImpulse = Math.min(3.2, S.coastImpulse + (0.9 + S.pedalEffort * 1.4) * dt);
    }
  } else if (inY < -0.12) {
    S.pedalEffort = 0;
    S.coastImpulse = Math.max(0, S.coastImpulse - 3.5 * dt);
    if (S.speed > 0.25 && !onFeet) {
      // Active braking while rolling forward
      S.speed = Math.max(0, S.speed + Math.max(-1.0, inY) * 6.8 * dt);
      S.pedalStrokes = Math.min(S.pedalStrokes, S.speed * 0.6);
    } else if (onFeet) {
      // Feet on the ground + D-Pad pulled back -> walk backward with the bike
      S.blocked = false;
      S.pedalStrokes = 0;
      const wantRev = Math.max(-1.0, inY) * 2.2;
      S.speed += (wantRev - S.speed) * Math.min(1, dt * 5.5);
    }
  } else {
    // Coasting (not pedaling): impulse time sustains glide, growing on downhills & decaying on uphills!
    S.pedalEffort *= Math.max(0, 1 - dt * 6);
    const slopeSin = Math.sin(THREE.MathUtils.clamp(S.pitch, -0.6, 0.6));
    // Downslope (<0) feeds coastImpulse; upslope (>0) drains it faster
    const impulseDrain = S.air ? 0.15 : THREE.MathUtils.clamp(0.55 + slopeSin * 2.4, -0.8, 2.2);
    S.coastImpulse = THREE.MathUtils.clamp(S.coastImpulse - impulseDrain * dt, 0, 3.5);

    if (S.speed > 0) {
      // While coastImpulse > 0, rolling drag is very low (freewheel momentum); once impulse fades, drag brings bike to SkateStart
      const impulseShield = smoothstep01(S.coastImpulse / 1.4);
      const baseDrag = S.air ? 0.12 : THREE.MathUtils.lerp(0.82 + S.speed * 0.08, 0.18 + S.speed * 0.025, impulseShield);
      S.speed = Math.max(0, S.speed - baseDrag * dt);
      if (!S.air && S.coastImpulse <= 0.05 && S.speed < 0.35) {
        S.speed = Math.max(0, S.speed - 1.25 * dt);
      }
      if (S.speed < 2.2) {
        S.pedalStrokes = Math.min(S.pedalStrokes, (S.speed / 2.2) * 1.8);
      }
    } else if (S.speed < 0) {
      S.speed = Math.min(0, S.speed + 4.5 * dt);
      S.pedalStrokes = 0;
    }
  }
  if (S.blocked && S.speed > 0) {
    S.speed = 0;
    S.pedalStrokes = 0;
    S.coastImpulse = 0;
  }
  S.steer += (THREE.MathUtils.clamp(inX, -1, 1) - S.steer) * Math.min(1, dt * 7);

  if (pedalAct && fsm.state === 'PEDAL') {
    const cadence = S.pedalEffort > 0.04
      ? curCadence
      : THREE.MathUtils.clamp(Math.max(0, S.speed) * 0.06, 0.02, 0.28);
    pedalAct.timeScale = Math.max(0.015, cadence * (1 - S.stopW) * (S.grinding ? 0.02 : 1.0));
  }

  for (let i = bail.coneBodies.length - 1; i >= 0; i--) {
    const b = bail.coneBodies[i];
    b.step(dt, 0);
    if (b.sleeping) {
      const c = b.obj;
      c.userData.flying = false;
      c.quaternion.identity();
      c.position.set(c.userData.homeX ?? c.position.x, 0, c.userData.homeZ ?? c.position.z);
      bail.coneBodies.splice(i, 1);
    }
  }

  if (riding) {
    // ===== 1. Combined Bike + Rider Center of Gravity (CoG) & Inclination Dynamics =====
    // Measure real rider pelvis + torso world CoG and combine with bike frame mass (22% bike, 78% rider)
    if (bail.riderNode) {
      const hips = gltfScene.getObjectByName('mixamorigHips');
      const spine = gltfScene.getObjectByName('mixamorigSpine2');
      if (hips && spine) {
        hips.getWorldPosition(_wcPt);
        spine.getWorldPosition(_wcPl);
        S.cogWorld.set(
          bike.position.x * 0.22 + (_wcPt.x * 0.55 + _wcPl.x * 0.45) * 0.78,
          bike.position.y * 0.22 + (_wcPt.y * 0.55 + _wcPl.y * 0.45) * 0.78,
          bike.position.z * 0.22 + (_wcPt.z * 0.55 + _wcPl.z * 0.45) * 0.78
        );
      }
    }
    const hCom = THREE.MathUtils.clamp(S.cogWorld.y - bike.position.y, 0.58, 1.08);
    const V = Math.max(S.speed, 0);
    const steerCmd = THREE.MathUtils.clamp(inX, -1, 1);
    S.delta += (steerCmd - S.delta) * Math.min(1, dt * 8.5);

    // Kinematic bicycle steering geometry (wheelbase L = 0.9281m):
    // Curvature kappa = tan(delta_eff) / L; centripetal acceleration a_lat = V^2 * kappa
    const maxSteerAngle = S.stopW > 0.5 ? 0.46 : THREE.MathUtils.lerp(0.38, 0.22, smoothstep01(V / MAX_SPEED));
    const effSteer = S.delta * maxSteerAngle;
    const curvature = Math.tan(effSteer) / WHEEL_SPAN_X;
    const aCentripetal = THREE.MathUtils.clamp(V * V * curvature + steerCmd * V * 0.55, -MAX_LAT_ACC, MAX_LAT_ACC);
    const spdF = smoothstep01(V / 1.35);

    // Equilibrium lean angle from CoG balance: tan(phi_eq) = a_lat / g
    const phiEq = Math.atan(aCentripetal / GRAV) * (S.air ? 0.35 : 1.0) * spdF;
    // Inverted-pendulum roll torque around the 2-wheel ground contact line + rider counter-steer torque
    const phiAcc = (GRAV / hCom) * Math.sin(S.lean) * (S.air ? 0.20 : 0.85)
                 + (phiEq - S.lean) * 48.0
                 - S.leanRate * 9.5
                 + steerCmd * 2.2 * (1 - spdF);
    S.leanRate += phiAcc * dt;
    S.lean += S.leanRate * dt;
    if (S.stopW > 0.45) {
      // Foot planted on the ground: rider supports CoG upright
      S.lean += (0 - S.lean) * Math.min(1, dt * 8);
      S.leanRate *= Math.max(0, 1 - dt * 8);
    }

    if (!S.air) {
      if (Math.abs(S.lean) > GRIP_LEAN) { fsm.beginBail('lowside', Math.sign(S.lean) || 1); return; }
      if (V < 1.3 && Math.abs(S.lean) > 0.62 && S.stopW < 0.45) { fsm.beginBail('capsize', Math.sign(S.lean) || 1); return; }
    }

    if (S.speed < -0.05) {
      // Walking backward in 360-deg skatepark: turn heading from handlebar steer
      S.heading += -steerCmd * Math.abs(S.speed) * 0.78 * dt;
      S.zVel = 0;
    } else if (S.stopW > 0.65 && Math.abs(S.speed) <= 0.05) {
      // Standing with foot down: allow pivoting in place to aim at any ramp
      S.heading += -steerCmd * 1.25 * dt;
      S.zVel = 0;
    } else {
      // Forward carving turn rate (rad/s) coupled to both handlebar angle and CoG lean angle
      const turnRate = -(V * curvature * 0.72 + steerCmd * 0.65 * Math.min(1, V / 1.1) + Math.sin(S.lean) * 0.92);
      S.heading += turnRate * Math.min(1.0, V / 0.45) * dt;
      S.zVel = -turnRate * V;
    }

    let fwdX = Math.cos(S.heading), fwdZ = -Math.sin(S.heading);
    let rightX = Math.sin(S.heading), rightZ = Math.cos(S.heading);
    // Horizontal advance scales with cos(pitch) so climbing a steep ramp converts speed into vertical climb naturally
    const cosPitch = Math.cos(THREE.MathUtils.clamp(S.pitch, -0.75, 0.75));
    S.x = THREE.MathUtils.clamp(S.x + fwdX * S.speed * cosPitch * dt, -30.2, 50.2);
    S.z = THREE.MathUtils.clamp(S.z + fwdZ * S.speed * cosPitch * dt, -21.2, 21.2);
    // Speed Boost Pads on the skatepark floor accelerate the bike when rolling over them!
    if (!S.air && S.speed > 0.5) {
      for (const bp of boostPads) {
        if (Math.abs(S.x - bp.x) <= bp.hx && Math.abs(S.z - bp.z) <= bp.hz) {
          const align = fwdX * bp.dirX + fwdZ * bp.dirZ;
          if (align > 0.25) {
            S.speed = Math.min(MAX_SPEED, S.speed + 11.5 * dt);
          }
        }
      }
    }

    bike.position.x = S.x;
    bike.position.z = S.z;
    // IMPORTANT: 'YZX' order = Yaw (heading around world Y) -> Pitch (around bike right axis Z) -> Roll (lean around bike forward axis X)
    bike.rotation.order = 'YZX';
    bike.rotation.set(S.lean, S.heading, S.pitch);
    bike.updateMatrixWorld(true);

    // ===== 2. Two Flat-Cylinder Wheel Colliders (Front & Rear) + Wall Resolution =====
    S.blocked = false;
    for (const ob of colliders) if (ob.cd > 0) ob.cd -= dt;

    // 2a. First evaluate the 2 flat-cylinder wheel colliders (front & rear) against all skatepark ramps/decks
    fwdX = Math.cos(S.heading); fwdZ = -Math.sin(S.heading);
    rightX = Math.sin(S.heading); rightZ = Math.cos(S.heading);
    let frontWheelHit = null, rearWheelHit = null;
    if (wheelCylinders.length >= 2) {
      frontWheelHit = collideWheelCylinder(wheelCylinders[0], S.pitch, fwdX, fwdZ, rightX, rightZ);
      rearWheelHit  = collideWheelCylinder(wheelCylinders[1], S.pitch, fwdX, fwdZ, rightX, rightZ);
    }
    const yF = frontWheelHit ? frontWheelHit.supportY : 0;
    const yR = rearWheelHit  ? rearWheelHit.supportY  : 0;
    const supportOb = (frontWheelHit && frontWheelHit.supportOb) || (rearWheelHit && rearWheelHit.supportOb) || null;
    S.wheelFrontY = yF;
    S.wheelRearY  = yR;

    // Exact bike origin height & longitudinal pitch from the 2 wheel contact patches:
    const wFront = (0 - WHEEL_BASE_X_REAR) / WHEEL_SPAN_X; // 0.4173
    const wRear  = (WHEEL_BASE_X_FRONT - 0) / WHEEL_SPAN_X; // 0.5827
    const targetGroundY = wRear * yR + wFront * yF;
    const targetGroundPitch = Math.atan2(yF - yR, WHEEL_SPAN_X);
    const prevSupportY = S.supportY;
    S.supportY = targetGroundY;

    // 2b. Horizontal wall / rail / barrier / cone collisions from probe spheres
    // (Skip 'kicker' ramp/deck internal box seams so the wheels never snag on the deck-to-ramp joint!)
    const hits = meshCollideAll();
    let worstFront = null, worstSide = null;
    for (const h of hits) {
      const n = h.normal;
      if (h.ob.kind === 'cone') {
        if (!h.ob.obj.userData.flying) {
          launchCone(h.ob.obj, (h.ob.obj.position.z - S.z) * fwdX - (h.ob.obj.position.x - S.x) * fwdZ);
          S.score += 5;
          document.getElementById('score').textContent = S.score;
        }
        continue;
      }
      // Upward-facing surfaces or rideable ramp/deck modules are handled smoothly by the 2 wheel cylinders
      // (unless it's the tall vertical backWall on the quarter pipes, which has box.max.y > 2.4m)
      if (n.y > 0.45) continue;
      if (h.ob.kind === 'rail') continue; // Grind rails & ledges are handled by the 4 BMX Axle Pegs!
      if (h.ob.kind === 'kicker' && (!h.mesh.geometry.boundingBox || h.mesh.geometry.boundingBox.max.y < 1.0)) continue;

      // 2D horizontal wall resolution (barriers, perimeter walls, quarter-pipe backwalls, rails)
      const nDotF = n.x * fwdX + n.z * fwdZ;
      if (h.pen > 0) {
        S.x += n.x * h.pen * 1.05;
        S.z += n.z * h.pen * 1.05;
        bike.position.x = S.x;
        bike.position.z = S.z;
      }
      if (!S.air && nDotF < -0.35 && h.pen > -0.01) S.blocked = true;
      const vnRaw = h.pen > -0.005 ? (S.speed * nDotF) : 0;
      if (vnRaw < 0 && !S.air) {
        if (nDotF < -0.35) {
          S.speed = Math.max(0, S.speed + vnRaw);
        } else {
          const crossY = fwdX * n.z - fwdZ * n.x;
          S.heading += Math.sign(crossY || 1) * Math.min(0.12, h.pen * 2.5);
          S.speed *= 0.92;
        }
      }
      if (h.pen > 0) spawnPuff(h.point, Math.abs(vnRaw));
      if (h.pen > 0 && nDotF < -0.5 && (!worstFront || Math.abs(vnRaw) > Math.abs(worstFront.vN))) {
        worstFront = { vN: vnRaw, ob: h.ob, n };
      } else if (h.pen > 0 && Math.abs(nDotF) <= 0.5 && (!worstSide || Math.abs(vnRaw) > Math.abs(worstSide.vN))) {
        worstSide = { vN: vnRaw, ob: h.ob, n };
      }
    }
    if (worstFront && Math.abs(worstFront.vN) > 4.4 && worstFront.ob.kind !== 'kicker') { // ramps bump, walls bail
      fsm.beginBail('front', 1);
      return;
    }
    if (worstFront && worstFront.ob.cd <= 0) {
      worstFront.ob.cd = 0.6;
      showWipe('BUMP');
    } else if (worstSide && worstSide.ob.cd <= 0 && Math.abs(worstSide.vN) > 1.2) {
      worstSide.ob.cd = 0.5;
      showWipe('CLIP!');
    }

    // ===== 3. DOUBLE SNAP — peg-grind capture field + magnet lerp =====
    // Every grindRail carries an invisible capture zone ("snap field"). While airborne,
    // rolling roughly along the rail and holding A (front pegs) the bike magnet-lerps
    // onto the rail nose-first — first CLICK. Adding B slams the rear peg down —
    // second CLICK = the DOUBLE SNAP, then it slides and drops off the rail end.
    if (S.grindCooldown > 0) S.grindCooldown = Math.max(0, S.grindCooldown - dt);

    const bikeTopY = S.airY + (rootNode ? rootNode.position.y - 0.2654 : 0);
    const pegWorldY = bikeTopY + 0.255; // axle peg height in world space

    if (!S.grinding && S.grindCooldown <= 0 && S.speed > 0.8 && (S.air || S.trick) &&
        (snapIn.a || snapIn.xrA || S.air) && S.vy <= 2.4) { // S.air = one-thumb grind assist
      let best = null, bestScore = 1e9;
      for (const gr of grindRails) {
        const rdx = gr.x1 - gr.x0, rdz = gr.z1 - gr.z0;
        const rLen = Math.hypot(rdx, rdz);
        if (rLen < 0.1) continue;
        const rux = rdx / rLen, ruz = rdz / rLen;
        const proj = (S.x - gr.x0) * rux + (S.z - gr.z0) * ruz;
        if (proj < -0.85 || proj > rLen + 0.50) continue;
        const cpx = gr.x0 + rux * proj, cpz = gr.z0 + ruz * proj;
        const distXZ = Math.hypot(S.x - cpx, S.z - cpz);
        if (distXZ > 1.05) continue;                       // field: ~1m lateral bubble
        const dY = pegWorldY - gr.y;
        if (dY < -0.12 || dY > 0.95) continue;             // field: above/at rail height
        const dotDir = fwdX * rux + fwdZ * ruz;
        if (Math.abs(dotDir) < 0.28) continue;             // must travel along the rail
        const score = distXZ + Math.abs(dY - 0.15) * 0.4;
        if (score < bestScore) { bestScore = score; best = { gr, rux, ruz, rLen, dotDir, cpx, cpz }; }
      }
      if (best) {
        const gr = best.gr;
        const dirSign = best.dotDir >= 0 ? 1 : -1;
        const toRailX = best.cpx - S.x, toRailZ = best.cpz - S.z;
        S.grindSide = (toRailX * rightX + toRailZ * rightZ) >= 0 ? 1 : -1;
        S.grinding = true;
        S.grindRail = gr;
        S.grindDir = dirSign;
        S.grindTime = 0; S.grindTickScore = 0; S.grindBalance = 0;
        S.snapPhase = 'magnet';
        S.snapT = 0;
        S.vy = 0;
        // ride the SnapFront clip: blend-in from the ground, air-combo from a trick
        if (fsm.state === 'AIR' && fsm.currentTrick !== 'SnapFront') fsm._beginAirCombo('SnapFront');
        else if (fsm.state !== 'BLEND_IN' && fsm.state !== 'COMBO_BLEND' && fsm.state !== 'AIR') fsm._beginBlendIn('SnapFront');
        S.trick = 'SnapFront';
      }
    }

    if (S.grinding && S.grindRail) {
      const gr = S.grindRail;
      const rdx = gr.x1 - gr.x0, rdz = gr.z1 - gr.z0;
      const rLen = Math.hypot(rdx, rdz);
      const rux = (rdx / rLen) * S.grindDir, ruz = (rdz / rLen) * S.grindDir;
      // Normal perpendicular to rail in XZ so the pegs on `S.grindSide` sit right on it!
      const rnx = -ruz, rnz = rux; // right-hand vector of the directed rail
      const pegOffset = -S.grindSide * 0.112;
      const relX = S.x - gr.x0, relZ = S.z - gr.z0;
      const proj = relX * (rdx / rLen) + relZ * (rdz / rLen);
      const railHeading = Math.atan2(-ruz, rux);
      const pegAirY = Math.max(0, gr.y - 0.242);

      S.grindTime += dt;

      if (S.snapPhase === 'magnet') {
        // ---- MAGNET: the field pulls the bike onto the rail before the click ----
        S.snapT += dt;
        const pull = Math.min(1, dt * 11.0);
        const tx = gr.x0 + (rdx / rLen) * proj + rnx * pegOffset;
        const tz = gr.z0 + (rdz / rLen) * proj + rnz * pegOffset;
        S.x += (tx - S.x) * pull;
        S.z += (tz - S.z) * pull;
        S.airY += (pegAirY - S.airY) * Math.min(1, dt * 10);
        let dh = railHeading - S.heading;
        while (dh > Math.PI) dh -= Math.PI * 2;
        while (dh < -Math.PI) dh += Math.PI * 2;
        S.heading += dh * Math.min(1, dt * 9);
        S.pitch += (0.10 - S.pitch) * Math.min(1, dt * 7);   // nose dips toward the front pegs
        S.vy = 0;
        const latErr = Math.hypot(S.x - tx, S.z - tz);
        if (latErr < 0.05 && Math.abs(S.airY - pegAirY) < 0.03) {
          // FIRST CLICK — front pegs bite the rail
          S.snapPhase = 'front';
          S.snapT = 0;
          S.air = false; S.airY = pegAirY; S.vy = 0;
          S.heading = railHeading;
          S.x = tx; S.z = tz;
          fsm.springVel = -0.30;
          S.shake = Math.max(S.shake, 0.35);
          S.score += 15;
          document.getElementById('score').textContent = S.score;
          showTrick('SNAP!', 15, 1);
          S.special = Math.min(1, (S.special || 0) + 0.05);
          for (const pg of bikePegs) {
            if (pg.side === S.grindSide && pg.isFront) {
              _wcPt.copy(pg.midLocal).applyMatrix4(pg.node.matrixWorld);
              spawnPuff(_wcPt, 2.2); spawnPuff(_wcPt, 1.2);
            }
          }
        }
        if (S.snapT > 0.45) {   // field lost it — drop back to ballistic flight
          S.grinding = false; S.grindRail = null; S.snapPhase = 'none';
          S.grindCooldown = 0.3; S.air = true; S.vy = Math.min(S.vy, 0.2);
        }
      } else {
        // ---- locked on the pegs: slide along the rail ----
        S.heading = railHeading;
        S.x = gr.x0 + (rdx / rLen) * proj + rnx * pegOffset;
        S.z = gr.z0 + (rdz / rLen) * proj + rnz * pegOffset;
        S.airY = pegAirY;
        S.vy = 0;

        if (S.snapPhase === 'front') {
          // front peg only: nose pressed down, tail held high (video stance)
          S.pitch += (0.24 - S.pitch) * Math.min(1, dt * 8);
          if (snapIn.b) { S.snapPhase = 'rearSnap'; S.snapT = 0; }
        }
        if (S.snapPhase === 'rearSnap') {
          // SECOND CLICK — rear peg slams down
          S.snapT += dt;
          const k = smoothstep01(S.snapT / 0.10);
          S.pitch = THREE.MathUtils.lerp(0.24, 0.0, k);
          if (k >= 1) {
            S.snapPhase = 'grind';
            fsm.springVel = -0.34;
            S.shake = Math.max(S.shake, 0.3);
            S.score += 35;
            document.getElementById('score').textContent = S.score;
            showTrick('DOUBLE SNAP!', 35, 1);
            S.special = Math.min(1, (S.special || 0) + 0.08);
            for (const pg of bikePegs) {
              if (pg.side === S.grindSide && !pg.isFront) {
                _wcPt.copy(pg.midLocal).applyMatrix4(pg.node.matrixWorld);
                spawnPuff(_wcPt, 2.4); spawnPuff(_wcPt, 1.3);
              }
            }
            // swap to the DoubleSnap clip so the hold pose is the level grind stance
            if (fsm.state === 'AIR' && fsm.currentTrick === 'SnapFront') fsm._beginAirCombo('DoubleSnap');
          }
        }
        if (S.snapPhase === 'grind') {
          S.pitch += (0 - S.pitch) * Math.min(1, dt * 12);
          S.speed = Math.max(0, S.speed - 0.30 * dt);  // two pegs = low steel-on-steel drag
        } else {
          S.speed = Math.max(0, S.speed - 0.55 * dt);  // single peg digs & drags harder
        }

        // Subtle bar balance over the pegs (left/right inputs adjust it, lean toward grind side)
        S.grindBalance += (inX * 1.4 - S.grindBalance * 2.5 + (Math.sin(S.grindTime * 5.5) * 0.18)) * dt;
        S.lean = S.grindSide * 0.08 + THREE.MathUtils.clamp(S.grindBalance * 0.18, -0.22, 0.22);

        // Grind sparks under whichever pegs are biting the rail
        if (Math.random() < 0.65 && bikePegs.length) {
          const frontOnly = S.snapPhase !== 'grind';
          for (const pg of bikePegs) {
            if (pg.side === S.grindSide && (!frontOnly || pg.isFront)) {
              _wcPt.copy(pg.midLocal).applyMatrix4(pg.node.matrixWorld);
              spawnPuff(_wcPt, 1.4);
            }
          }
        }

        // Award continuous grind score every 0.25s while sliding
        S.grindTickScore += dt;
        if (S.grindTickScore >= 0.25) {
          S.grindTickScore -= 0.25;
          S.score += 15;
          document.getElementById('score').textContent = S.score;
        }

        // Fall off at the end of the rail/ledge or when the slide dies
        if (proj < -0.10 || proj > rLen + 0.10 || S.speed < 0.5) {
          S.grinding = false;
          S.grindRail = null;
          S.snapPhase = 'none';
          S.grindCooldown = 0.25;
          // Resume the snap clip so it plays its pop-off & return-to-rest ending
          const act = actions[fsm.currentTrick];
          if (act && (fsm.currentTrick === 'SnapFront' || fsm.currentTrick === 'DoubleSnap')) {
            act.timeScale = TRICK_SPEED[fsm.currentTrick] || 1.5;
          }
          if (S.airY > targetGroundY + 0.05) {
            S.air = true;
            S.airTime = 0;
            S.vy = 0.85;
          }
        }
      }
    } else if (!S.air) {
      // Check if bike just rode off a ramp lip or deck drop-off:
      // If the terrain under the wheels drops away faster than gravity can pull the bike down, launch into air!
      const dropDelta = prevSupportY - targetGroundY;
      const lipLaunch = ( prevSupportY > 0.14 && dropDelta > 0.08 && Math.abs(S.speed) > 1.8 ) ||
                        ( S.vy > 0.95 && targetGroundPitch < S.pitch - 0.16 && S.airY > 0.18 && S.speed > 2.4 );
      if (lipLaunch) {
        S.air = true;
        S.airTime = 0;
        S.vy = Math.min(9.0, Math.max(S.vy, Math.sin(Math.max(0, S.pitch)) * Math.abs(S.speed) * 0.92));
      } else {
        // Firmly grounded on the 2 wheel cylinders: NO positive feedback loop!
        const prevY = S.airY;
        S.airY = targetGroundY;
        // Rolling vertical speed is bounded by what the slope allows: a support jump (tyre clipping
        // the side of a ramp/deck) must never turn into a launch impulse (the old 200 m launches)
        const vyCap = Math.abs(S.speed) * Math.sin(Math.min(1.05, Math.abs(targetGroundPitch) + 0.1)) + 0.4;
        S.vy = dt > 1e-4 ? THREE.MathUtils.clamp((S.airY - prevY) / dt, -vyCap - 2.0, vyCap) : 0;
        // Weight & Intention Slope Physics:
        // Rider CoG weight (~78% rider + 22% bike) + forward intention (`pedalEffort` / `coastImpulse`)
        // makes downhills build real speed & impulse, while uphills bleed coasting impulse faster!
        const weightFactor = THREE.MathUtils.clamp(hCom / 0.82, 0.85, 1.25);
        if (targetGroundPitch < -0.02 && S.speed >= 0) {
          const intentionBoost = 1.0 + S.pedalEffort * 0.35 + Math.min(0.35, S.coastImpulse * 0.12);
          const downAcc = -GRAV * Math.sin(targetGroundPitch) * 0.68 * weightFactor * intentionBoost;
          S.speed = THREE.MathUtils.clamp(S.speed + downAcc * dt, 0, MAX_SPEED);
          S.coastImpulse = Math.min(3.5, S.coastImpulse + Math.abs(targetGroundPitch) * 1.6 * dt);
        } else if (targetGroundPitch > 0.02 && S.speed > 0.25) {
          const upDragScale = S.pedalEffort > 0.05 ? 0.18 : (0.55 * weightFactor);
          const upAcc = -GRAV * Math.sin(targetGroundPitch) * upDragScale;
          S.speed = Math.max(S.pedalEffort > 0.05 ? 1.2 : 0.0, S.speed + upAcc * dt);
        }
      }
    } else {
      // Airborne ballistic trajectory (either from ramp launch or BunnyHop/trick)
      S.vy -= GRAV * dt;
      S.airY += S.vy * dt;
      S.airTime += dt;
      // Do not allow the bike base to sink below the ramp/deck surface underneath it during a trick
      if (S.trick && S.airY < targetGroundY) {
        S.airY = targetGroundY;
        if (S.vy < 0) S.vy = 0;
      }
      // Touchdown detection when descending onto ramp, deck, or flat ground
      if (!S.trick && S.airTime > 0.06 && S.airY <= targetGroundY + 0.015 && S.vy <= 0.25) {
        // Fall Engine triggers: sketchy landings become real crashes —
        // huge drops (~2.9m+), nose-casing a downslope, or landing leaned past the grip limit
        const noseCase = S.vy < -3.6 && (targetGroundPitch - S.pitch) > 0.30;
        const hotLean = Math.abs(S.lean) > 0.78 && Math.abs(S.speed) > 2.4;
        if (S.vy < -7.4 || noseCase) { fsm.beginBail('front', 1); return; }
        if (hotLean) { fsm.beginBail('lowside', Math.sign(S.lean) || 1); return; }
        S.air = false;
        fsm.springVel = Math.min(fsm.springVel, S.vy * 0.28);
        S.airY = targetGroundY;
        // Landing on a downslope converts vertical fall velocity into forward roll speed!
        if (targetGroundPitch < -0.06 && S.vy < -0.5) {
          S.speed = Math.min(MAX_SPEED, S.speed + Math.abs(S.vy) * Math.sin(-targetGroundPitch) * 0.45);
        }
        S.vy = 0;
        if (S.airTime > 0.22) {
          const pts = Math.round(S.airTime * 35);
          S.score += pts;
          document.getElementById('score').textContent = S.score;
          showTrick('BIG AIR', pts);
        }
        S.airTime = 0;
      }
    }

    // Pitch dynamics: on ground, match the 2-wheel terrain angle atan2(yF - yR, L);
    // in air, pitch follows the ballistic trajectory tangent (unless a trick animates CTRL_BMX).
    // While peg-grinding, the snap phases (front nose-press / rear slam / level slide)
    // already drive S.pitch directly, so pitch is left untouched here.
    const desiredPitch = S.grinding
      ? S.pitch
      : (!S.air
        ? targetGroundPitch
        : (S.trick ? targetGroundPitch * 0.35 : THREE.MathUtils.clamp(Math.atan2(S.vy, Math.max(Math.abs(S.speed), 1.2)) * 0.75, -0.55, 0.55)));
    S.pitch += (desiredPitch - S.pitch) * Math.min(1, dt * (!S.air ? 16 : 6));
    bike.rotation.order = 'YZX';
    bike.rotation.set(S.lean, S.heading, S.pitch);
    bike.position.y = Math.max(-0.04, fsm.springPos) + S.airY;
    bike.updateMatrixWorld(true);
  }

  for (let i = puffs.length - 1; i >= 0; i--) {
    const p = puffs[i];
    p.t += dt;
    p.s.scale.setScalar(0.15 + p.t * p.k);
    p.s.material.opacity = Math.max(0, 0.9 - p.t * 2.6);
    if (p.t > 0.4) { scene.remove(p.s); puffs.splice(i, 1); }
  }

  if (rootNode) {
    const h = THREE.MathUtils.clamp(rootNode.getWorldPosition(tmpVec).y - (0.2654 + S.airY), 0, 1);
    const s = 1 - h * 0.55;
    blob.scale.set(s, s, s);
    blob.material.opacity = 1 - h * 0.8;
  }

  // Keep directional shadow frustum centered on the bike as it roams the skatepark
  sun.position.set(bike.position.x + 8.0, 14.0, bike.position.z + 9.0);
  sun.target.position.copy(bike.position);
  sun.target.updateMatrixWorld();

  // Camera: smoothly follows behind the bike's 360-deg heading (+ touch orbit offset S.camYaw)
  const focus = (fsm.state === 'BAIL' && bail.riderBody) ? bail.riderBody.obj.position : bike.position;
  if (renderer.xr.isPresenting) {
    const fx = Math.cos(S.heading), fz = -Math.sin(S.heading);
    xrRig.position.set(focus.x - fx * 2.25, focus.y, focus.z - fz * 2.25);
    xrRig.rotation.set(0, S.heading - Math.PI / 2, 0);
  } else {
    const wantDist = fsm.state === 'BAIL' ? 4.3 : (3.45 + Math.max(0, S.speed) * 0.06);
    S.camDist += (wantDist - S.camDist) * Math.min(1, dt * 3);
    const fx = Math.cos(S.heading), fz = -Math.sin(S.heading);
    camTgt.set(focus.x + fx * 0.28, Math.max(0.62, focus.y + 0.56), focus.z + fz * 0.28);
    const viewAng = S.heading + S.camYaw;
    const cx = camTgt.x - Math.cos(viewAng) * Math.cos(S.camPitch) * S.camDist;
    const cy = camTgt.y + Math.sin(S.camPitch) * S.camDist;
    const cz = camTgt.z + Math.sin(viewAng) * Math.cos(S.camPitch) * S.camDist;
    camera.position.lerp(new THREE.Vector3(cx, cy, cz), Math.min(1, dt * 8));
    if (S.shake > 0.001) {
      camera.position.x += (Math.random() - 0.5) * S.shake * 0.09;
      camera.position.y += (Math.random() - 0.5) * S.shake * 0.07;
      camera.position.z += (Math.random() - 0.5) * S.shake * 0.09;
      S.shake *= Math.max(0, 1 - dt * 4.5);
    }
    camera.lookAt(camTgt);
  }

  document.getElementById('speed').textContent = (S.speed < -0.05 ? 'REV ' : '') + Math.round(Math.abs(S.speed) * 3.6) + ' km/h';
}

renderer.setAnimationLoop((t) => {
  timer.update(t);
  const dt = Math.min(timer.getDelta(), 0.05);
  fsm.update(dt);
  update(dt);
  updateHud(dt);
  updateRetroScenery(dt);
  renderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = portraitFov();
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  applyRetroResolution();
});


// ---------- RUN FLOW: title -> 2:00 run -> results (Snapchat storage + leaderboards) ----------
const RANKS = [['SICK', 5000], ['PRO', 2500], ['AMATEUR', 800]];
const snap = window.snapchat;
let snapReady = false;
let lbSubmit = Promise.resolve();   // last in-flight submitScore; show() waits on it so the panel has the new score
const hasLb = () => snapReady && snap.isSupported('leaderboards');

function renderBest() {
  document.getElementById('best').textContent = session.best;
  document.getElementById('title-best').textContent = session.best ? `BEST ${session.best}` : '';
}
function saveBest() {
  if (snapReady && snap.isSupported('storage')) {
    return snap.storage.set('bmx-freestyle', { best: session.best })
      .catch((err) => console.warn('Snap storage save failed:', err && err.message));
  }
}

(async () => {
  try {
    if (!snap) return;
    await snap.init();
    snapReady = true;
    if (snap.isSupported('storage')) {
      const { found, value } = await snap.storage.get('bmx-freestyle');
      if (found && value && Number.isFinite(value.best)) session.best = value.best;
    }
  } catch (err) {
    console.warn('Snap API unavailable:', err && err.message);
  }
  document.body.classList.toggle('has-lb', hasLb());
  renderBest();
})();

function submitLeaderboard(score) {
  if (!hasLb()) return;
  lbSubmit = snap.leaderboards.submitScore({ score })
    .then(({ bestScore }) => {
      // Server-side best is the source of truth (survives reinstalls / other devices)
      if (Number.isInteger(bestScore) && bestScore > session.best) {
        session.best = bestScore;
        renderBest();
        if (session.state === 'over') document.getElementById('over-best').textContent = `BEST ${session.best}`;
        saveBest();
      }
    })
    .catch((err) => console.warn('Leaderboard submit failed:', err && err.message));
}

async function showLeaderboard() {
  if (!hasLb()) return;
  try {
    await lbSubmit;
    await snap.leaderboards.show();
  } catch (err) {
    console.warn('Leaderboard unavailable:', err && err.message);
  }
}

function startRun() {
  if (!ready) return;
  fsm._resetAfterBail();
  fsm.state = 'PEDAL';
  S.x = 0; S.z = 0; S.heading = 0; S.speed = 0; S.lean = 0;
  S.score = 0; S.special = 0; S.sessionTime = 120;
  document.getElementById('score').textContent = 0;
  document.body.dataset.state = session.state = 'run';
}

async function endRun() {
  document.body.dataset.state = session.state = 'over';
  thumb.id = null; stickEnd(); closeTrickMenu();
  const score = Math.max(0, Math.round(S.score));   // leaderboards only accept integers
  const rank = (RANKS.find(([, min]) => score >= min) || ['ROOKIE'])[0];
  const isBest = score > session.best;
  if (isBest) session.best = score;
  document.getElementById('over-score').textContent = score;
  document.getElementById('over-rank').textContent = rank;
  document.getElementById('over-best').textContent = isBest && score > 0 ? 'NEW BEST!' : `BEST ${session.best}`;
  renderBest();
  if (isBest) saveBest();
  submitLeaderboard(score);
}

for (const id of ['title', 'over']) {
  document.getElementById(id).addEventListener('pointerup', (e) => {
    if (e.target.closest('.lb-btn')) return;
    e.preventDefault();
    startRun();
  });
}
for (const btn of document.querySelectorAll('.lb-btn')) {
  btn.addEventListener('pointerup', (e) => { e.stopPropagation(); showLeaderboard(); });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { thumb.id = null; joy.x = 0; joy.y = 0; } });
