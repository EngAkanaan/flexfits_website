import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { oakCanvas, plasterCanvas, slatCanvas, fabricCanvas, fadeCanvas, scallopCanvas, grassCanvas, leafCanvas } from './look.js';
/* FLEX 3D store scene. Framework-free: the page passes in three.js, a canvas, the store's products and callbacks.
   Layout (Boss, Dec 29): one long 12 m room; shoes first along both walls, then clothes, accessories, socks;
   counter at the back; shoes start on the right wall by the door with size 36 and run right to left up to 48. */
export function createStore3D(opts) {
const { THREE, canvas, products, logoUrl } = opts;
const on = opts.on || {};
const OR = 0xF14625;

/* ---------- layout (metres; x to the right, -z into the store) ---------- */
// One long room like the real store: 12 m deep, 6 m wide, door at the front.
// Parts from the door to the back: shoes, clothes, accessories, socks, then the counter.
const H = 3.4;                       // ceiling height
const ROOM = { x0: -3, x1: 3, zf: 6, zb: -6 };
const XL = ROOM.x0 + 0.1, XR = ROOM.x1 - 0.1;   // inner faces of the side walls
const PARTS = {
  shoes:   { z0: 5.6,  z1: -0.5 },
  clothes: { z0: -0.75, z1: -3.3 },
  acc:     { z0: -3.5, z1: -4.45 },
  socks:   { z0: -4.6, z1: -5.85 }
};
const ROW_Y = [0.3, 0.65, 1.0, 1.35, 1.7, 2.05, 2.4];   // shelf heights on the shoe walls
const FILL = [3, 2, 4, 1, 5, 0, 6];                     // eye level first
// Clothes are off for now (Boss, Dec 31): no tops, pants or middle rail until their photos are ready.
// Set this back to true to bring the clothes part back exactly as it was.
const SHOW_CLOTHES = false;
const COL_W = 0.36, GROUP_GAP = 0.1, SHOE_W = 0.31;

const COLORS = {
  'black': '#1d1d1f', 'white': '#f1f1ee', 'navy blue': '#202b4e', 'grey': '#8b8e93', 'blue': '#2f5fb3',
  'beige': '#d8c6a6', 'baby blue': '#9ccbe8', 'red': '#c8302b', 'pink': '#ef90b1', 'brown': '#6b4a33',
  'green': '#2f8a4a', 'army green': '#5b6436', 'orange': '#ef7a2a', 'dark grey': '#4a4c51', 'purple': '#6b4aa0',
  'yellow': '#f0c732', 'burgundy': '#6e1f2c', 'turquoise': '#2fb5b0', 'olive green': '#6b6b2f', 'light grey': '#c9cbce'
};
const col = (d, i) => COLORS[(d.col && d.col[i] || '').toLowerCase()] || null;
const sizeNum = s => { const m = String(s).match(/\d+(\.\d+)?/); return m ? parseFloat(m[0]) : 999; };
const money = n => '$' + (Math.round(n * 100) / 100).toLocaleString('en-US');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- renderer ---------- */
// Phones have little memory for WebGL, iPhones above all: keep the drawing buffer small there.
const PHONE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
// Phones get the same look with cheaper materials: no reflections and no per-pixel lights, the
// painted light and shadow do the work there. Computers get the full materials.
function stdMat(o) {
  if (!PHONE) return new THREE.MeshStandardMaterial(o);
  const { roughness, metalness, envMapIntensity, flatShading, ...rest } = o || {};
  return new THREE.MeshLambertMaterial(rest);
}
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !PHONE, powerPreference: PHONE ? 'low-power' : 'default' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PHONE ? 1.5 : 2));
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); on.lost && on.lost(); });
renderer.outputEncoding = THREE.sRGBEncoding;
// filmic tone mapping and a soft studio reflection make surfaces read as real materials
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.82;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b1e24);
const camera = new THREE.PerspectiveCamera(64, 1, 0.05, 90);
const pmrem = new THREE.PMREMGenerator(renderer);
const ENV = PHONE ? null : pmrem.fromScene(new RoomEnvironment(), 0.04).texture; pmrem.dispose();
scene.environment = ENV;
scene.add(new THREE.HemisphereLight(0xfff0e0, 0x4a4a40, PHONE ? 0.95 : 0.42));
const sun = new THREE.DirectionalLight(0xfff1e0, 0.25); sun.position.set(3, 8, 5); scene.add(sun);
// warm ceiling lights down the middle of the room (fewer on phones)
for (const z of (PHONE ? [] : [4.5, 2, -0.5, -3, -5.2])) {
  const l = new THREE.PointLight(0xffcf9a, PHONE ? 1.0 : 0.7, 7.5, 2); l.position.set(0, H - 0.35, z); scene.add(l);
}
const ANISO = Math.min(PHONE ? 2 : 8, renderer.capabilities.getMaxAnisotropy());

/* ---------- textures ---------- */
function cnv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function tex(c, rep) {
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = ANISO;
  if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); }
  return t;
}
function terrazzo() {
  const [c, g] = cnv(512, 512);
  g.fillStyle = '#ebe8e2'; g.fillRect(0, 0, 512, 512);
  const chips = ['#262626', '#3b3b3a', '#6b5a4a', '#8d8172', '#b3a998', '#cfc6b6', '#5a4a3c'];
  for (let i = 0; i < 2600; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, r = 0.8 + Math.random() ** 2 * 4.2;
    g.fillStyle = chips[(Math.random() * chips.length) | 0];
    g.beginPath();
    const n = 5 + (Math.random() * 3 | 0), a0 = Math.random() * 6.3;
    for (let k = 0; k < n; k++) { const a = a0 + k / n * 6.283, rr = r * (0.6 + Math.random() * 0.6); g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    g.fill();
  }
  return tex(c, [16, 30]);
}
function gridTex() {
  const [c, g] = cnv(128, 128);
  g.strokeStyle = '#111'; g.lineWidth = 3;
  for (let i = 0; i <= 128; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = ANISO; return t;
}
function glowTex() {
  const [c, g] = cnv(128, 128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
}
const plates = [];
function drawPlate(c, lines, bg, radius) {
  const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
  if (bg) { g.fillStyle = bg; rr(g, 0, 0, c.width, c.height, radius || 0); g.fill(); }
  for (const L of lines) {
    g.font = L.f + ', sans-serif'; g.fillStyle = L.c || '#141414'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(L.t, c.width / 2, L.y, c.width - 16);
  }
}
function textTex(lines, w, h, bg, radius) { const [c] = cnv(w, h); drawPlate(c, lines, bg, radius); const t = tex(c); plates.push([c, lines, bg, radius, t]); return t; }
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
Promise.race([
  Promise.all(['800 italic 64px Inter', '800 64px Inter', '700 40px Inter', '600 30px Inter'].map(f => document.fonts.load(f))),
  new Promise(r => setTimeout(r, 4000))
]).then(() => { plates.forEach(([c, l, bg, r, t]) => { drawPlate(c, l, bg, r); t.needsUpdate = true; }); redrawShoes(); }).catch(() => {});

/* side view of a shoe, toe to the right, for pairs without a cut-out photo */
const drawn = [];
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = n >> 8 & 255, b = n & 255;
  const f = v => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}
function drawShoe(c, d) {
  const g = c.getContext('2d'), W = c.width, Hh = c.height; g.clearRect(0, 0, W, Hh);
  g.save(); g.scale(W / 256, Hh / 128);
  const t = (d.t || '').toLowerCase();
  const up = col(d, 0) || '#8b8e93';
  const dark = ['#1d1d1f', '#202b4e', '#4a4c51', '#6e1f2c', '#5b6436', '#6b4a33'].includes(up);
  const soleC = col(d, 1) || (t.includes('boot') || t.includes('hiking') || t.includes('safety') ? '#2b2b2b' : (up === '#f1f1ee' ? '#e2dfd8' : '#f4f3ef'));
  const boot = /boot|hiking|safety/.test(t), slip = /slipper|sandal|clog/.test(t), run = /running/.test(t);
  const soleTop = slip ? 98 : run ? 84 : 90, soleBot = 112;
  // upper
  g.beginPath();
  if (boot) {
    g.moveTo(22, soleTop); g.lineTo(20, 22); g.quadraticCurveTo(22, 10, 40, 10); g.lineTo(96, 12);
    g.quadraticCurveTo(104, 34, 120, 46); g.quadraticCurveTo(196, 58, 230, 72); g.quadraticCurveTo(246, 80, 244, soleTop);
  } else if (slip) {
    g.moveTo(24, soleTop); g.quadraticCurveTo(26, 84, 70, 78); g.quadraticCurveTo(140, 60, 206, 66); g.quadraticCurveTo(244, 74, 244, soleTop);
  } else {
    g.moveTo(20, soleTop); g.lineTo(16, 56); g.quadraticCurveTo(18, 38, 40, 36); g.lineTo(80, 44);
    g.quadraticCurveTo(100, 46, 118, 36); g.lineTo(150, 46); g.quadraticCurveTo(204, 58, 232, 72); g.quadraticCurveTo(247, 80, 244, soleTop);
  }
  g.closePath();
  const gr = g.createLinearGradient(0, 10, 0, soleTop);
  gr.addColorStop(0, shade(up, 0.18)); gr.addColorStop(0.6, up); gr.addColorStop(1, shade(up, -0.18));
  g.fillStyle = gr; g.fill();
  g.lineWidth = 2; g.strokeStyle = shade(up, -0.35); g.stroke();
  // laces and stitching
  if (!slip) {
    g.strokeStyle = dark ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.35)'; g.lineWidth = 3;
    const pts = boot ? [[104, 24], [112, 34], [122, 44], [134, 50]] : [[124, 40], [136, 44], [148, 48], [160, 51]];
    for (const [x, y] of pts) { g.beginPath(); g.moveTo(x - 7, y - 3); g.lineTo(x + 7, y + 3); g.stroke(); }
    g.lineWidth = 1.5; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(40, soleTop - 10); g.quadraticCurveTo(140, soleTop - 22, 236, soleTop - 8); g.stroke(); g.setLineDash([]);
  }
  // sole
  g.fillStyle = soleC; rr(g, 12, soleTop, 236, soleBot - soleTop, 9); g.fill();
  g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(16, soleBot - 5, 228, 4);
  // brand on the side
  g.font = '800 italic 20px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = dark ? 'rgba(255,255,255,.85)' : 'rgba(20,20,20,.72)';
  g.fillText((d.b || '').toUpperCase(), boot ? 150 : 120, boot ? 68 : (slip ? 84 : 66), 120);
  g.restore();
}
function redrawShoes() { for (const [c, d, t] of drawn) { drawShoe(c, d); t.needsUpdate = true; } }

/* a pack card for socks, underwear and accessories */
function drawPack(c, d, photo) {
  const g = c.getContext('2d'), W = c.width, Hh = c.height; g.clearRect(0, 0, W, Hh);
  const c1 = col(d, 0) || '#8b8e93';
  g.fillStyle = '#fafaf8'; rr(g, 0, 0, W, Hh, 12); g.fill();
  g.fillStyle = '#141414'; g.beginPath(); g.arc(W / 2, 14, 6, 0, 7); g.fill();           // hang hole
  g.fillStyle = '#fafaf8'; g.beginPath(); g.arc(W / 2, 14, 3, 0, 7); g.fill();
  if (photo && photo.width) {           // the product's own photo, cut out, on the card
    const bw = W - 20, bh = Hh - 96, k = Math.min(bw / photo.width, bh / photo.height);
    const pw = photo.width * k, ph = photo.height * k;
    g.drawImage(photo, (W - pw) / 2, 44 + (bh - ph) / 2, pw, ph);
    g.font = '800 italic 22px Inter, sans-serif'; g.fillStyle = '#141414'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText((d.b || '').toUpperCase(), W / 2, 32, W - 16);
    g.font = '700 16px Inter, sans-serif'; g.fillText(d.s.length > 1 ? d.s.length + ' sizes' : String(d.s[0]), W / 2, Hh - 38, W - 16);
    g.fillStyle = '#F14625'; g.font = '800 18px Inter, sans-serif'; g.fillText(money(d.p), W / 2, Hh - 16);
    return;
  }
  g.fillStyle = c1; rr(g, 12, 44, W - 24, Hh - 100, 8); g.fill();
  g.font = '800 italic 22px Inter, sans-serif'; g.fillStyle = '#141414'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText((d.b || '').toUpperCase(), W / 2, 32, W - 16);
  const light = ['#f1f1ee', '#d8c6a6', '#9ccbe8', '#c9cbce', '#f0c732', '#ef90b1'].includes(c1);
  g.font = '700 17px Inter, sans-serif'; g.fillStyle = light ? '#141414' : '#fff';
  g.fillText(d.t, W / 2, 44 + (Hh - 100) / 2, W - 30);
  g.font = '700 16px Inter, sans-serif'; g.fillStyle = '#141414';
  g.fillText(d.s.length > 1 ? d.s.length + ' sizes' : String(d.s[0]), W / 2, Hh - 38, W - 16);
  g.fillStyle = '#F14625'; g.font = '800 18px Inter, sans-serif'; g.fillText(money(d.p), W / 2, Hh - 16);
}

/* ---------- materials and helpers ---------- */
const GRID = gridTex(), GLOW = glowTex();
const TEX = PHONE ? 512 : 1024;
const OAK = tex(oakCanvas(TEX), [1, 1]);
const mFloor = stdMat({ map: tex(grassCanvas(TEX), [1, 1]), roughness: 1, metalness: 0, envMapIntensity: 0.4 });
const mWall = stdMat({ map: tex(plasterCanvas(512), [3, 1.5]), color: 0xd6d6d3, roughness: 0.95, envMapIntensity: 0.5 });
const mCeil = stdMat({ color: 0xbdbcb8, roughness: 1, envMapIntensity: 0.4 });
const mBlack = stdMat({ color: 0x1c1c1e, roughness: 0.38, metalness: 0.65 });
const mChrome = stdMat({ color: 0xdfe2e6, roughness: 0.18, metalness: 1 });
const mWhite = stdMat({ color: 0xf6f5f1, roughness: 0.45, metalness: 0 });
const mTaupe = stdMat({ color: 0x8e8574, roughness: 0.55 });
const OAK_SMALL = tex(oakCanvas(PHONE ? 256 : 512), [0.6, 0.6]);
const mWood = stdMat({ map: OAK_SMALL, color: 0xb89676, roughness: 0.5 });
const mShelf = stdMat({ color: 0x141415, roughness: 0.3, metalness: 0.5 });
const mSlat = stdMat({ map: tex(slatCanvas(512, true), [1, 1]), roughness: 0.55, envMapIntensity: 0.6 });
const mBench = stdMat({ color: 0x1f2023, roughness: 0.95, envMapIntensity: 0.3 });
const mKraft = stdMat({ color: 0xb08a5c, roughness: 0.85 });
const mOr = stdMat({ color: OR, roughness: 0.4 });
const mGlass = stdMat({ color: 0xcfdde6, transparent: true, opacity: 0.22, roughness: 0.04, metalness: 0.9, depthWrite: false, side: THREE.DoubleSide });
const mMirror = stdMat({ color: 0xe4e8eb, roughness: 0.04, metalness: 1 });
const mLed = new THREE.MeshBasicMaterial({ color: 0xfff0d8, toneMapped: false });
const FADE = new THREE.CanvasTexture(fadeCanvas()), SCALLOP = new THREE.CanvasTexture(scallopCanvas());
const FABRIC = tex(fabricCanvas(128, 256));
const clickable = [];
const solids = [];                  // collision boxes {x0,x1,z0,z1}

function box(w, h, d, m, x, y, z, solid) {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); scene.add(o);
  if (solid) solids.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });
  return o;
}
function plane(w, h, m, x, y, z, ry) { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); o.position.set(x, y, z); o.rotation.y = ry || 0; scene.add(o); return o; }
function sign(text, w, h, x, y, z, ry, sub) {
  const lines = [{ t: text, f: '800 italic 120px Inter', y: sub ? 100 : 128, c: '#141414' }];
  if (sub) lines.push({ t: sub, f: '600 46px Inter', y: 196, c: '#5d5d5b' });
  const m = new THREE.MeshBasicMaterial({ map: textTex(lines, 1024, 256), transparent: true });
  const p = plane(w, h, m, x, y, z, ry);
  return p;
}
function glow(color, size, x, y, z, ry, op) {
  const add = color !== OR;
  const m = new THREE.MeshBasicMaterial({ map: GLOW, color, transparent: true, opacity: add ? op : op * 0.75, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: false });
  return plane(size, size, m, x, y, z, ry);
}
// a wall along z at x, or along x at z, from a to b, between heights y0 and y1
const T = 0.2;
function wallX(x, a, b, y0 = 0, y1 = H, solid = true) { return box(T, y1 - y0, Math.abs(b - a), mWall, x, (y0 + y1) / 2, (a + b) / 2, solid && y0 < 1); }
function wallZ(z, a, b, y0 = 0, y1 = H, solid = true) { return box(Math.abs(b - a), y1 - y0, T, mWall, (a + b) / 2, (y0 + y1) / 2, z, solid && y0 < 1); }

/* ---------- building ---------- */
function buildShell() {
  const L = ROOM.zf - ROOM.zb, W = ROOM.x1 - ROOM.x0;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, L), mFloor);
  floor.rotation.x = -Math.PI / 2; floor.userData.floor = true; scene.add(floor); clickable.push(floor);
  mFloor.map.repeat.set(W / 0.9, L / 0.9);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, L), mCeil); ceil.rotation.x = Math.PI / 2; ceil.position.y = H; scene.add(ceil);
  // street outside
  const street = new THREE.Mesh(new THREE.PlaneGeometry(40, 14), stdMat({ color: 0x3a3c40 }));
  street.rotation.x = -Math.PI / 2; street.position.set(0, -0.01, ROOM.zf + 7); street.userData.floor = true; scene.add(street); clickable.push(street);
  const walk = new THREE.Mesh(new THREE.PlaneGeometry(40, 2.6), stdMat({ color: 0x77777a }));
  walk.rotation.x = -Math.PI / 2; walk.position.set(0, 0.004, ROOM.zf + 1.3); scene.add(walk);
  // side walls and back wall
  wallX(ROOM.x0, ROOM.zb, ROOM.zf); wallX(ROOM.x1, ROOM.zb, ROOM.zf); wallZ(ROOM.zb, ROOM.x0 - 0.1, ROOM.x1 + 0.1);
  // the neighbours' walls either side of the shop front, so the facade reads as a street
  box(8, H + 1.6, 0.3, stdMat({ color: 0xcfcac0 }), -7.1, (H + 1.6) / 2, ROOM.zf + 0.05);
  box(8, H + 1.6, 0.3, stdMat({ color: 0xcfcac0 }), 7.1, (H + 1.6) / 2, ROOM.zf + 0.05);
  // front wall: a window each side of the door
  const FZ = ROOM.zf;
  wallZ(FZ, -3.1, -2.6); wallZ(FZ, 2.6, 3.1);
  for (const [a, b] of [[-2.6, -1.0], [1.0, 2.6]]) {
    wallZ(FZ, a, b, 0, 0.5); wallZ(FZ, a, b, 2.5, H, false);
    solids.push({ x0: a, x1: b, z0: FZ - 0.1, z1: FZ + 0.1 });
    plane(b - a, 2.0, mGlass, (a + b) / 2, 1.5, FZ, 0);
    box(0.08, 2.0, 0.1, mBlack, b === -1.0 ? -1.0 : 1.0, 1.5, FZ);
  }
  wallZ(FZ, -1.0, 1.0, 2.6, H, false);
  box(6.4, 1.6, 0.3, stdMat({ color: 0x2a2b2e }), 0, H + 0.8, FZ + 0.05);
  // lit sign over the door (no phone number or handle)
  box(4.4, 1.3, 0.22, new THREE.MeshBasicMaterial({ color: 0xffffff }), 0, H + 0.8, FZ + 0.25);
  const logoT = new THREE.TextureLoader().load(logoUrl); logoT.encoding = THREE.sRGBEncoding;
  const mLogo = new THREE.MeshBasicMaterial({ map: logoT, transparent: true, alphaTest: 0.02 });
  plane(2.45, 1.18, mLogo, 0, H + 0.8, FZ + 0.365, 0);
  glow(0xffffff, 5, 0, H + 0.8, FZ + 0.37, 0, 0.25);
  // black folding outer doors folded open, glass inner doors swung in
  box(0.06, 2.6, 0.6, mBlack, -1.03, 1.3, FZ + 0.4); box(0.06, 2.6, 0.6, mBlack, 1.03, 1.3, FZ + 0.4);
  for (const s of [-1, 1]) {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 2.5), mGlass);
    g.position.set(s * 0.95, 1.27, FZ - 0.48); g.rotation.y = s * Math.PI / 2.3; scene.add(g);
  }
  const mat = plane(1.8, 0.75, stdMat({ map: textTex([{ t: 'WELCOME TO FLEX', f: '800 italic 70px Inter', y: 128, c: '#ececea' }], 768, 256, '#262626') }), 0, 0.006, FZ - 0.6, 0);
  mat.rotation.x = -Math.PI / 2;
  // big logo on the back wall with orange glows, above the counter
  // Boss's "Built for your next move" poster from the real shop, big across the top of the back wall
  const PW = 3.7, PH = PW * 731 / 1280, PY = H - 0.06 - PH / 2;
  box(PW + 0.1, PH + 0.1, 0.05, mBlack, 0, PY, ROOM.zb + 0.125);
  const pt = new THREE.TextureLoader().load(opts.posterUrl || logoUrl); pt.encoding = THREE.sRGBEncoding; pt.anisotropy = ANISO;
  plane(PW, PH, new THREE.MeshBasicMaterial({ map: pt, toneMapped: false }), 0, PY, ROOM.zb + 0.152, 0);
  glow(0xffd2a0, 5.2, 0, PY, ROOM.zb + 0.1, 0, 0.3);
  // ceiling spot tracks like the real store
  for (const tz of [4, 1, -2, -5]) {
    box(1.4, 0.05, 0.06, mBlack, 0, H - 0.03, tz);
    for (const o of [-0.5, 0, 0.5]) box(0.09, 0.16, 0.09, mBlack, o, H - 0.13, tz);
  }
}


/* ---------- light and shadow ---------- */
// Real light is too heavy for phones, so most of it is painted: pools of light under the ceiling
// spots, washes down the walls, a glow under each shelf, and soft shadow where walls meet the floor.
function overlay(w, h, map, color, op, add, x, y, z, rx, ry) {
  const m = new THREE.MeshBasicMaterial({ map, color, transparent: true, opacity: op, depthWrite: false,
    blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, polygonOffset: true, polygonOffsetFactor: -2 });
  const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); o.position.set(x, y, z); o.rotation.set(rx || 0, ry || 0, 0, 'YXZ'); scene.add(o); return o;
}
function buildLight() {
  const WARM = 0xffd2a0, L = ROOM.zf - ROOM.zb, W = ROOM.x1 - ROOM.x0, zc = (ROOM.zf + ROOM.zb) / 2;
  // lit lenses on the ceiling spots, and the pool of light each one throws on the floor
  const lens = new THREE.MeshBasicMaterial({ color: 0xfff4e2, toneMapped: false });
  for (const tz of [4, 1, -2, -5]) {
    for (const o of [-0.5, 0, 0.5]) { const d = new THREE.Mesh(new THREE.CircleGeometry(0.034, 16), lens); d.rotation.x = Math.PI / 2; d.position.set(o, H - 0.215, tz); scene.add(d); }
    overlay(3.2, 2.4, GLOW, WARM, 0.16, true, 0, 0.006, tz, -Math.PI / 2);
  }
  // washes of light down both side walls from above
  if (!PHONE) for (const [x, ry, out] of [[XR, -Math.PI / 2, -1], [XL, Math.PI / 2, 1]]) {
    for (let z = ROOM.zf - 0.8; z > ROOM.zb + 0.4; z -= 1.15) {
      const onPanel = z < PARTS.shoes.z0 && z > PARTS.shoes.z1 ? 0.035 : 0.012;
      overlay(1.25, 2.6, SCALLOP, WARM, onPanel > 0.02 ? 0.1 : 0.16, true, x + out * onPanel, H - 1.3, z, 0, ry);
    }
  }
  // a warm glow on the slats under every shoe shelf
  for (const pn of shoePanels) for (const y of ROW_Y) {
    const o = overlay(pn.len, 0.24, FADE, 0xffc98a, 0.55, true, pn.c.x, y - 0.13, pn.c.z, 0, pn.ry);
    o.position.addScaledVector(pn.n, 0.012);
  }
  // living wall: greenery along the top of both side walls, on a black ledge with an LED line under it
  const leafT = tex(leafCanvas(PHONE ? 256 : 512), [L / 0.8, 0.5]);
  const mLeaf = stdMat({ map: leafT, roughness: 0.9, envMapIntensity: 0.4 });
  for (const [x, ry, out] of [[XR, -Math.PI / 2, -1], [XL, Math.PI / 2, 1]]) {
    plane(L - 0.3, 0.42, mLeaf, x + out * 0.03, H - 0.22, zc, ry);
    box(0.14, 0.05, L - 0.3, mBlack, x + out * 0.07, H - 0.45, zc);
    box(0.012, 0.008, L - 0.3, mLed, x + out * 0.135, H - 0.478, zc);
    overlay(L - 0.3, 0.6, FADE, 0xffc98a, 0.28, true, x + out * 0.04, H - 0.78, zc, 0, ry);
  }
  // soft shadow where the walls meet the floor and the ceiling
  const dark = 0x1a120c;
  for (const [x, ry, out] of [[XR, -Math.PI / 2, -1], [XL, Math.PI / 2, 1]]) {
    overlay(L, 0.5, FADE, dark, 0.32, false, x + out * 0.25, 0.005, zc).rotation.set(-Math.PI / 2, 0, out < 0 ? -Math.PI / 2 : Math.PI / 2, 'XYZ');
    overlay(L, 0.45, FADE, dark, 0.22, false, x + out * 0.004, 0.225, zc).rotation.set(0, ry, Math.PI, 'YXZ');
  }
  overlay(W, 0.5, FADE, dark, 0.3, false, 0, 0.005, ROOM.zb + 0.35, -Math.PI / 2, 0);
  // contact shadows under the furniture
  const blob = (w, d, x, z, op) => overlay(w, d, GLOW, 0x000000, op, false, x, 0.004, z, -Math.PI / 2);
  blob(0.9, 2.2, 0, 2.2, 0.35);                                   // try-on bench
  blob(2.3, 1.4, -0.2, ROOM.zb + 1.15, 0.4);                      // counter
  if (SHOW_CLOTHES) blob(1.6, 2.6, 0, (PARTS.clothes.z0 + PARTS.clothes.z1) / 2, 0.3); // middle rail
  for (const [x, h] of [[-2.15, 0.35], [-1.45, 0.7], [-2.15, 1.05], [-1.45, 1.4]]) blob(0.95, 0.8, x, ROOM.zf - 0.4, 0.3);
}

/* ---------- items ---------- */
const items = [];                     // every clickable product placement
const runs = {};                      // part -> ordered items
const sizeGroups = [];                // shoe size groups in wall order
// Shop photos: fetched a few at a time, nearest the door first, and shrunk to a small
// texture before they reach the GPU. A full-size photo per shoe is what used to crash iPhones.
const PHOTO_MAX = PHONE ? 160 : 320;
// Turn a shop photo into a clean side-on cut-out: remove a plain background, keep one shoe
// when the photo shows a pair, and level it so the sole runs flat. Photos it can't clean are
// kept as they are and listed in photoNotes, which /3d?photos shows.
const photoNotes = [];
function cutOut(img, id, type, kind) {
  const isShoe = kind !== 'pack';
  const iw = img.naturalWidth || 1, ih = img.naturalHeight || 1, k = Math.min(1, 360 / Math.max(iw, ih));
  const W = Math.max(8, Math.round(iw * k)), H = Math.max(8, Math.round(ih * k));
  const [c, g] = cnv(W, H); g.drawImage(img, 0, 0, W, H);
  let data;
  try { data = g.getImageData(0, 0, W, H); } catch (e) { photoNotes.push([id, 'photo could not be read, drawn shoe shown']); c.width = c.height = 0; return { drop: true }; }
  const px = data.data, N = W * H;
  const cd = (i, j) => Math.abs(px[i * 4] - px[j * 4]) + Math.abs(px[i * 4 + 1] - px[j * 4 + 1]) + Math.abs(px[i * 4 + 2] - px[j * 4 + 2]);
  // 1. background colour: the most common colour around the edge (a shoe may touch an edge)
  const border = [];
  for (let x = 0; x < W; x++) border.push(x, (H - 1) * W + x);
  for (let y = 1; y < H - 1; y++) border.push(y * W, y * W + W - 1);
  const med = ch => { const v = border.map(i => px[i * 4 + ch]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const br = med(0), bgc = med(1), bb = med(2);
  const dm = i => Math.abs(px[i * 4] - br) + Math.abs(px[i * 4 + 1] - bgc) + Math.abs(px[i * 4 + 2] - bb);
  const alreadyCut = px[3] < 250 && px[(N - 1) * 4 + 3] < 250;     // photo already has a see-through background
  let near = 0; for (const i of border) if (dm(i) < 60) near++;
  if (!alreadyCut && near / border.length < 0.55) {
    // an advert or room photo: a drawn shoe looks cleaner than the photo with its scene behind it
    photoNotes.push([id, 'photo has a scene behind the shoe, drawn shoe shown']); c.width = c.height = 0; return { drop: true };
  }
  // 2. grow the background in from the edges: small steps between neighbours, so soft
  //    gradients and light shadows go too, but the shoe's outline stops it
  const bg = new Uint8Array(N), q = new Int32Array(N); let qh = 0, qt = 0;
  // a clean white studio background: only near-white counts as background, so a white sole stays
  const tight = !alreadyCut && br > 240 && bgc > 240 && bb > 240 && near / border.length > 0.9;
  const lum = i => (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3, bgLum = (br + bgc + bb) / 3;
  const isBgSeed = i => alreadyCut ? px[i * 4 + 3] < 30 : dm(i) < (tight ? 34 : 60);
  for (const i of border) if (!bg[i] && isBgSeed(i)) { bg[i] = 1; q[qt++] = i; }
  while (qh < qt) {
    const i = q[qh++], x = i % W, y = (i / W) | 0;
    const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
    for (const j of nb) {
      if (j < 0 || bg[j]) continue;
      // a part clearly brighter than the background (a white sole on a grey backdrop) is shoe, not background
      const ok = alreadyCut ? px[j * 4 + 3] < 30 : (cd(i, j) < 16 && dm(j) < (tight ? 34 : 150) && lum(j) - bgLum < 14);
      if (ok) { bg[j] = 1; q[qt++] = j; }
    }
  }
  // 3. pieces: keep the biggest, drop specks and a second shoe that stands apart
  const lab = new Int32Array(N); let L = 0; const areas = [0];
  for (let s = 0; s < N; s++) {
    if (bg[s] || lab[s]) continue;
    L++; let a = 0; qh = qt = 0; q[qt++] = s; lab[s] = L;
    while (qh < qt) {
      const i = q[qh++], x = i % W, y = (i / W) | 0; a++;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const j of nb) if (j >= 0 && !bg[j] && !lab[j]) { lab[j] = L; q[qt++] = j; }
    }
    areas.push(a);
  }
  let best = 1; for (let l = 2; l <= L; l++) if (areas[l] > areas[best]) best = l;
  if (!L || areas[best] < N * 0.02) { photoNotes.push([id, 'no shoe found, drawn shoe shown']); c.width = c.height = 0; return { drop: true }; }
  const keep = new Uint8Array(N); for (let i = 0; i < N; i++) keep[i] = lab[i] === best ? 1 : 0;
  // a sole as pale as the backdrop can be eaten away, leaving the outsole as a loose strip under the shoe:
  // take back pieces that sit right under or over the shoe, then fill the gap between them column by column
  {
    const bx = new Int32Array((L + 1) * 4); for (let l = 1; l <= L; l++) { bx[l * 4] = W; bx[l * 4 + 1] = -1; bx[l * 4 + 2] = H; bx[l * 4 + 3] = -1; }
    for (let i = 0; i < N; i++) { const l = lab[i]; if (!l) continue; const x = i % W, y = (i / W) | 0, o = l * 4; if (x < bx[o]) bx[o] = x; if (x > bx[o + 1]) bx[o + 1] = x; if (y < bx[o + 2]) bx[o + 2] = y; if (y > bx[o + 3]) bx[o + 3] = y; }
    const m = best * 4, mh = bx[m + 3] - bx[m + 2] + 1, mw = bx[m + 1] - bx[m] + 1;
    const join = new Uint8Array(L + 1); join[best] = 1;
    for (let l = 1; l <= L; l++) {
      if (l === best || areas[l] < N * 0.003) continue;
      const o = l * 4, w = bx[o + 1] - bx[o] + 1;
      const overlap = Math.min(bx[o + 1], bx[m + 1]) - Math.max(bx[o], bx[m]) + 1;
      const gap = Math.max(bx[o + 2] - bx[m + 3], bx[m + 2] - bx[o + 3]);
      if (!(overlap > 0.6 * w && w < 1.2 * mw && gap < 0.22 * mh && bx[o + 2] >= bx[m + 2])) continue;
      // a soft grey cast shadow under the shoe looks the same, so leave out pieces that are a little darker than the backdrop and colourless
      if (!alreadyCut) {
        let sl = 0, ss = 0, n = 0;
        for (let i = 0; i < N; i += 3) if (lab[i] === l) { const r = px[i * 4], g2 = px[i * 4 + 1], b2 = px[i * 4 + 2]; sl += (r + g2 + b2) / 3; ss += Math.max(r, g2, b2) - Math.min(r, g2, b2); n++; }
        if (n && ss / n < 18 && sl / n < bgLum - 4 && sl / n > bgLum - 95) continue;
      }
      join[l] = 1; areas[l] = 0;
    }
    for (let i = 0; i < N; i++) if (join[lab[i]] && lab[i]) keep[i] = 1;
    let fy0 = H, fy1 = -1; for (let i = 0; i < N; i++) if (keep[i]) { const y = (i / W) | 0; if (y < fy0) fy0 = y; if (y > fy1) fy1 = y; }
    const maxRun = 0.45 * (fy1 - fy0 + 1);
    for (let x = 0; x < W; x++) {
      let last = -1;
      for (let y = 0; y < H; y++) {
        if (!keep[y * W + x]) continue;
        if (last >= 0 && y - last > 1 && y - last - 1 < maxRun) for (let k = last + 1; k < y; k++) {
          const i = k * W + x;
          // fill only what isn't plain backdrop, so no pale wedge appears between the shoe and its shadow
          if (alreadyCut ? px[i * 4 + 3] >= 30 : (dm(i) >= 24 || lum(i) - bgLum >= 6)) keep[i] = 1;
        }
        last = y;
      }
    }
  }
  const box = () => { let x0 = W, x1 = -1, y0 = H, y1 = -1; for (let i = 0; i < N; i++) if (keep[i]) { const x = i % W, y = (i / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, x1, y0, y1]; };
  let [x0, x1, y0, y1] = box();
  let split = false;
  // two shoes that touch side by side: cut at the narrowest column between them
  const tryCols = () => {
    const w = x1 - x0 + 1; if (w < 40) return false;
    const colN = new Float32Array(w);
    for (let i = 0; i < N; i++) if (keep[i]) colN[(i % W) - x0]++;
    const sm = colN.map((_, x) => { let s = 0, n = 0; for (let d = -3; d <= 3; d++) { const v = colN[x + d]; if (v !== undefined) { s += v; n++; } } return s / n; });
    let mi = -1, mv = Infinity;
    for (let x = Math.floor(w * 0.3); x < Math.ceil(w * 0.7); x++) if (sm[x] < mv) { mv = sm[x]; mi = x; }
    let pl = 0, pr = 0; for (let x = 0; x < mi; x++) pl = Math.max(pl, sm[x]); for (let x = mi; x < w; x++) pr = Math.max(pr, sm[x]);
    if (mi < 0 || mv > 0.5 * Math.min(pl, pr)) return false;
    const cut = x0 + mi; let al = 0, ar = 0;
    for (let i = 0; i < N; i++) if (keep[i]) { if (i % W < cut) al++; else ar++; }
    for (let i = 0; i < N; i++) if (keep[i] && ((i % W < cut) !== (al >= ar))) keep[i] = 0;
    return true;
  };
  const sorted = areas.slice(1).sort((a, b) => b - a);
  if (isShoe && sorted.length > 1 && sorted[1] > sorted[0] * 0.3) split = true;    // the second shoe stood apart and is gone
  if (isShoe && tryCols()) { split = true; [x0, x1, y0, y1] = box(); }
  // a single shoe seen from the side is long and low; a squarer shape is two shoes overlapping or a front view
  const boot = /boot|hiking|safety/i.test(type || '');
  const ratio0 = (x1 - x0 + 1) / (y1 - y0 + 1);
  if (isShoe && ratio0 < (boot ? 1.0 : 1.45)) {
    photoNotes.push([id, 'two overlapping shoes or an angled view, drawn shoe shown']); c.width = c.height = 0; return { drop: true };
  }
  for (let i = 0; i < N; i++) {
    if (!keep[i]) { px[i * 4 + 3] = 0; continue; }
    const x = i % W, y = (i / W) | 0;
    if ((x > 0 && !keep[i - 1]) || (x < W - 1 && !keep[i + 1]) || (y > 0 && !keep[i - W]) || (y < H - 1 && !keep[i + W])) px[i * 4 + 3] = Math.min(px[i * 4 + 3], 170);
  }
  g.putImageData(data, 0, 0);
  // 4. level it: the sole's ground line is the longest edge of the lower outline
  const bottom = [];
  for (let x = x0; x <= x1; x++) { for (let y = y1; y >= y0; y--) { if (keep[y * W + x]) { bottom.push([x, y]); break; } } }
  let angle = 0;
  if (isShoe && bottom.length > 10) {
    const hull = [];                        // lower convex hull, left to right (y grows downward)
    for (const p of bottom) {
      while (hull.length >= 2) {
        const [ax, ay] = hull[hull.length - 2], [bx, by] = hull[hull.length - 1];
        if ((bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax) <= 0) hull.pop(); else break;
      }
      hull.push(p);
    }
    let bestLen = 0;
    for (let i = 1; i < hull.length; i++) {
      const dx = hull[i][0] - hull[i - 1][0], dy = hull[i][1] - hull[i - 1][1], len = Math.hypot(dx, dy);
      if (len > bestLen) { bestLen = len; angle = Math.atan2(dy, dx); }
    }
    if (bestLen < (x1 - x0) * 0.35) angle = 0;           // no clear ground line
  }
  const deg = Math.abs(angle * 180 / Math.PI);
  if (deg > 30) { photoNotes.push([id, 'shoe is tipped at a steep angle, shown as it is']); angle = 0; }
  else if (deg < 2) angle = 0;
  // two shoes, one behind the other: the bottom outline steps up where the back shoe shows
  {
    const w = x1 - x0 + 1, h = y1 - y0 + 1, lows = [];
    for (let x = x0 + Math.floor(w * 0.12); x <= x1 - Math.floor(w * 0.12); x++) {
      for (let y = y1; y >= y0; y--) if (keep[y * W + x]) { lows.push(y - (x - x0) * Math.tan(angle)); break; }
    }
    // a rocker sole curves smoothly; a second shoe behind makes a sudden step in the outline
    let jump = 0; for (let i = 3; i < lows.length; i++) jump = Math.max(jump, Math.abs(lows[i] - lows[i - 3]));
    lows.sort((a, b) => a - b);
    const spread = lows.length > 10 ? (lows[Math.floor(lows.length * 0.95)] - lows[Math.floor(lows.length * 0.05)]) / h : 0;
    if (isShoe && ((spread > 0.28 && jump > 0.2 * h) || ratio0 > 3.3)) {
      photoNotes.push([id, 'two shoes overlapping, drawn shoe shown']); c.width = c.height = 0; return { drop: true };
    }
  }
  // 5. crop (and rotate) into the final small texture
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  const rw = bw * cos + bh * sin, rh = bw * sin + bh * cos;
  const s = Math.min(1, PHOTO_MAX / Math.max(rw, rh));
  const [o, og] = cnv(Math.max(2, Math.round(rw * s) + 4), Math.max(2, Math.round(rh * s) + 4));
  og.translate(o.width / 2, o.height / 2); og.rotate(-angle); og.scale(s, s);
  og.drawImage(c, x0, y0, bw, bh, -bw / 2, -bh / 2, bw, bh);
  c.width = c.height = 0;
  // after levelling, a single side-on shoe is long and low; a squarer shape is usually a pair or a front view
  const ratio = rw / rh;
  if (split) photoNotes.push([id, 'photo had two shoes, kept one']);
  return { c: o, a: o.width / o.height, cut: true };
}
const turners = [];                   // shoes that turn a little toward you as you pass
const photoCache = new Map();         // url -> Promise<{ t, a }>
const photoQueue = []; let photoBusy = 0;
function pumpPhotos() {
  while (photoBusy < 3 && photoQueue.length && !disposed) {
    const job = photoQueue.shift(); photoBusy++;
    const img = new Image(); img.crossOrigin = 'anonymous'; img.decoding = 'async';
    const done = (res) => { photoBusy--; img.onload = img.onerror = null; img.src = ''; job.resolve(res); pumpPhotos(); };
    img.onload = () => {
      if (disposed) return done(null);
      let r;
      try { r = cutOut(img, job.id, job.type, job.kind); } catch (e) { r = null; }
      if (job.kind === 'pack' && (!r || r.drop)) {
        // packs sit on a card, so a photo that could not be cut out (white socks on white) is shown whole
        const last = photoNotes[photoNotes.length - 1];
        if (last && last[0] === job.id) photoNotes.pop();
        r = { c: cnv(2, 2)[0] };
      }
      if (!r || r.drop) return done(null);   // keeps the drawn shoe
      if (!r.cut) {                    // not cleaned: still shrink it before it reaches the GPU
        const iw = img.naturalWidth || 1, ih = img.naturalHeight || 1, k = Math.min(1, PHOTO_MAX / Math.max(iw, ih));
        const [c2, g2] = cnv(Math.max(2, Math.round(iw * k)), Math.max(2, Math.round(ih * k))); g2.drawImage(img, 0, 0, c2.width, c2.height);
        r.c.width = r.c.height = 0; r = { c: c2, a: iw / ih };
      }
      const t = new THREE.CanvasTexture(r.c); t.encoding = THREE.sRGBEncoding; t.anisotropy = ANISO;
      done({ t, a: r.a, c: r.c });
    };
    img.onerror = () => done(null);
    img.src = job.url;
  }
}
function loadPhoto(url, z, id, type, kind) {
  if (!photoCache.has(url)) photoCache.set(url, new Promise(resolve => { photoQueue.push({ url, z, id, type, kind, resolve }); }));
  return photoCache.get(url);
}
function startPhotos() { photoQueue.sort((a, b) => b.z - a.z); pumpPhotos(); }
let loading = 0, loaded = 0;
const bracketM = [];                  // matrices for the instanced shelf brackets

function addItem(d, mesh, pos, normal, seq, opts) {
  const it = { d, mesh, pos: pos.clone(), n: normal.clone(), seq, idx: seq.length, area: opts.area };
  seq.push(it); items.push(it);
  if (mesh) { mesh.userData.item = it; clickable.push(mesh); }
  return it;
}
function shoeMesh(d) {
  const w = SHOE_W;
  // start with a drawn side view, then swap in the shop photo once it arrives
  const [c] = cnv(PHONE ? 160 : 256, PHONE ? 80 : 128); drawShoe(c, d); const t = tex(c); const entry = [c, d, t]; drawn.push(entry);
  const mat = new THREE.MeshBasicMaterial({ map: t, transparent: true, alphaTest: 0.05, side: THREE.DoubleSide });
  const h = w / 2;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.userData.h = h;
  // a darker copy just behind gives the cut-out some thickness, like a real shoe's edge
  const backMat = new THREE.MeshBasicMaterial({ map: t, color: 0x5b5b5b, transparent: true, alphaTest: 0.05, side: THREE.DoubleSide });
  const back = new THREE.Mesh(m.geometry, backMat); back.position.z = -0.022; back.scale.set(1.015, 1.015, 1); m.add(back);
  m.userData.back = back;
  turners.push(m);
  if (d.img) {
    loading++;
    // the queue is sorted once everything is placed; the position is set by then
    Promise.resolve().then(() => loadPhoto(d.img, m.position.z, d.id, d.t)).then(r => {
      loaded++; on.progress && on.progress(loaded, loading);
      if (!r || disposed) return;
      const a = Math.max(0.8, Math.min(4, r.a));
      m.geometry.dispose(); m.geometry = new THREE.PlaneGeometry(w, w / a); back.geometry = m.geometry;
      m.position.y += (w / a - m.userData.h) / 2; m.userData.h = w / a;
      if (m.userData.item) m.userData.item.pos.y = m.position.y;
      mat.map = r.t; mat.needsUpdate = true;      // keeps alphaTest, so cut-out photos stay see-through
      backMat.map = r.t; backMat.needsUpdate = true;
      t.dispose(); c.width = c.height = 0;          // free the drawn placeholder
      const i = drawn.indexOf(entry); if (i >= 0) drawn.splice(i, 1);
    });
  }
  return m;
}
function sizeLabel(text, sub, w, pos, n) {
  const m = new THREE.MeshBasicMaterial({ map: textTex([{ t: text, f: '800 112px Inter', y: 92 }, { t: sub, f: '700 38px Inter', y: 168, c: '#F14625' }], 384, 208, '#ffffff', 22), transparent: true });
  const p = plane(Math.max(0.32, Math.min(w - 0.04, 0.62)), 0.18, m, pos.x, 2.78, pos.z, Math.atan2(n.x, n.z));
  p.position.addScaledVector(n, 0.03);
}
// Shoes: one shared run. It starts on the right wall at the door end with size 36, goes back to
// the end of the shoe part, crosses to the left wall and comes back toward the door: right to left.
function buildShoes(stock) {
  const P = PARTS.shoes, len = P.z0 - P.z1;
  const segs = [
    { a: new THREE.Vector3(XR, 0, P.z0), dir: new THREE.Vector3(0, 0, -1), len, n: new THREE.Vector3(-1, 0, 0) },
    { a: new THREE.Vector3(XL, 0, P.z1), dir: new THREE.Vector3(0, 0, 1), len, n: new THREE.Vector3(1, 0, 0) }
  ];
  const list = stock.filter(d => d.c === 'Shoes').sort((a, b) => sizeNum(a.s[0]) - sizeNum(b.s[0]) || a.g.localeCompare(b.g) || a.b.localeCompare(b.b) || a.id.localeCompare(b.id));
  const groups = [];
  for (let s = 36; s <= 48; s++) groups.push({ k: String(s), sub: 'EU SIZE', list: list.filter(d => d.g !== 'Unisex' && Math.floor(sizeNum(d.s[0])) === s) });
  const kids = list.filter(d => d.g === 'Unisex' || sizeNum(d.s[0]) < 36);
  if (kids.length) groups.push({ k: 'KIDS', sub: 'SIZES ' + kids[0].s[0] + '–' + kids[kids.length - 1].s[0], list: kids });
  const used = segs.map(() => [Infinity, -Infinity]);
  const seq = runs.shoes = [];
  let si = 0, cur = 0;
  for (const g of groups) {
    const cols = Math.max(1, Math.ceil(g.list.length / ROW_Y.length));
    const parts = [];
    for (let ci = 0; ci < cols; ci++) {
      if (cur + COL_W > segs[si].len && si < segs.length - 1) { si++; cur = 0; }
      const sg = segs[si], base = sg.a.clone().addScaledVector(sg.dir, cur + COL_W / 2);
      const span = parts[parts.length - 1];
      if (span && span[0] === si) span[2] = cur + COL_W; else parts.push([si, cur, cur + COL_W]);
      used[si][0] = Math.min(used[si][0], cur); used[si][1] = Math.max(used[si][1], cur + COL_W);
      g.list.slice(ci * ROW_Y.length, (ci + 1) * ROW_Y.length).forEach((d, k) => {
        const y = ROW_Y[FILL[k]], m = shoeMesh(d);
        const p = base.clone().addScaledVector(sg.n, 0.11); p.y = y + m.userData.h / 2 + 0.008;
        m.position.copy(p); m.rotation.y = Math.atan2(sg.n.x, sg.n.z); scene.add(m);
        bracketM.push(new THREE.Matrix4().compose(base.clone().addScaledVector(sg.n, 0.065).setY(y - 0.004),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(sg.n.x, sg.n.z)), new THREE.Vector3(0.3, 0.018, 0.13)));
        const it = addItem(d, m, p, sg.n, seq, { area: 'Shoes' }); it.size = g.k;
      });
      cur += COL_W;
    }
    for (const [psi, a, b] of parts) sizeLabel(g.k, g.sub, b - a, segs[psi].a.clone().addScaledVector(segs[psi].dir, (a + b) / 2), segs[psi].n);
    const first = seq.find(it => it.size === g.k);
    const [psi, a, b] = parts[0], at = segs[psi].a.clone().addScaledVector(segs[psi].dir, (a + b) / 2).setY(1.4);
    sizeGroups.push({ k: g.k, n: g.list.length, it: first, at, nrm: segs[psi].n });
    cur += GROUP_GAP;
  }
  segs.forEach((sg, i) => {
    const [a, b] = used[i]; if (!(b > a)) return;
    gridPanel(sg, a - 0.05, b + 0.05, 0.12, 2.68, 'shoes');
    solids.push(sg.n.x < 0 ? { x0: XR - 0.25, x1: XR + 0.1, z0: P.z1, z1: P.z0 } : { x0: XL - 0.1, x1: XL + 0.25, z0: P.z1, z1: P.z0 });
  });
  partSign('SHOES', 4.3);
  // wooden try-on bench in the middle of the shoe part
  box(0.5, 0.12, 1.6, mBench, 0, 0.44, 2.2, true);
  for (const dz of [-0.7, 0.7]) for (const dx of [-0.2, 0.2]) box(0.035, 0.38, 0.035, mBlack, dx, 0.19, 2.2 + dz);
}
const shoePanels = [];
function gridPanel(sg, a, b, y0, y1, kind) {
  const len = b - a, c = sg.a.clone().addScaledVector(sg.dir, (a + b) / 2).addScaledVector(sg.n, 0.02), ry = Math.atan2(sg.n.x, sg.n.z);
  if (kind === 'shoes') {
    // walnut slat wall with a black frame, the shelves sit on it
    const m = mSlat.clone(); m.map = mSlat.map.clone(); m.map.needsUpdate = true; m.map.repeat.set(len / 0.9, (y1 - y0) / 0.9);
    const p = plane(len, y1 - y0, m, c.x, (y0 + y1) / 2, c.z, ry);
    for (const y of [y0 - 0.02, y1 + 0.02]) box(0.03, 0.04, len + 0.04, mBlack, c.x, y, c.z);
    shoePanels.push({ c, len, ry, n: sg.n.clone(), y0, y1 });
    return p;
  }
  const m = mSlat.clone(); m.map = mSlat.map.clone(); m.map.needsUpdate = true; m.map.repeat.set(len / 0.9, (y1 - y0) / 0.9);
  plane(len, y1 - y0, m, c.x, (y0 + y1) / 2, c.z, ry);
  const t = GRID.clone(); t.needsUpdate = true; t.repeat.set(len / 0.1, (y1 - y0) / 0.1);
  const g = plane(len, y1 - y0, new THREE.MeshBasicMaterial({ map: t, color: 0x3a3a3c, transparent: true, opacity: 0.5, alphaTest: 0.3 }), c.x, (y0 + y1) / 2, c.z, ry);
  g.position.addScaledVector(sg.n, 0.008);
}
// a sign hanging across the room marks where each part starts
function partSign(text, z) {
  const m = new THREE.MeshBasicMaterial({ map: textTex([{ t: text, f: '800 italic 120px Inter', y: 128, c: '#141414' }], 1024, 256, '#ffffff', 28), side: THREE.DoubleSide });
  plane(1.9, 0.46, m, 0, 2.95, z, 0);
  box(1.9, 0.03, 0.03, mOr, 0, 2.7, z);
  for (const x of [-0.8, 0.8]) box(0.01, 0.22, 0.01, mBlack, x, H - 0.11, z);
}

// clothes: instanced boxes on rails, one colour each
const BOXGEO = new THREE.BoxGeometry(1, 1, 1);
function instanced(list, place, area, hang) {
  const mesh = new THREE.InstancedMesh(BOXGEO, stdMat({ color: 0xffffff }), list.length);
  const seq = [], c = new THREE.Color(), q = new THREE.Quaternion(), m4 = new THREE.Matrix4();
  list.forEach((d, i) => {
    const { p, s, n, rail } = place(d, i);
    if (hang && rail) HANG.push({ x: p.x, z: p.z, top: p.y + s.y / 2, rail, w: s.x, kind: hang });
    m4.compose(p, q, s); mesh.setMatrixAt(i, m4);
    c.set(col(d, 0) || '#9a9a9a'); mesh.setColorAt(i, c);
    addItem(d, null, p, n, seq, { area });
  });
  mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.userData.seq = seq; scene.add(mesh); clickable.push(mesh);
  return seq;
}
function garmentSize(d) {
  const t = d.t.toLowerCase();
  if (t.includes('set')) return 0.82; if (t.includes('jacket') || t.includes('gillet') || t.includes('hoodie')) return 0.72; return 0.64;
}
// every top and every pair of pants hangs on its own hanger (Boss, Dec 30):
// tops on a shoulder hanger, pants on a straight hanger with two clips, each with a hook over the rail
const HANG = [];
const HANG_GAP = 0.11;                // rail to the top of the garment
function buildHangers() {
  if (!HANG.length) return;
  const parts = [];
  const C_TOP = new THREE.Color(0x9a7650), C_PANTS = new THREE.Color(0x2a2a2a), C_HOOK = new THREE.Color(0xb8bcc2);
  const zAxis = new THREE.Vector3(0, 0, 1);
  const add = (x, y, z, sx, sy, sz, rot, color) => parts.push({ x, y, z, sx, sy, sz, rot, color });
  for (const h of HANG) {
    const apex = h.top + 0.04;
    add(h.x, (h.rail + apex) / 2, h.z, 0.007, h.rail - apex + 0.01, 0.007, 0, C_HOOK);      // hook
    add(h.x, h.rail + 0.012, h.z, 0.022, 0.007, 0.007, 0, C_HOOK);                           // its curl over the rail
    if (h.kind === 'pants') {
      const w = h.w * 0.92;
      add(h.x, h.top + 0.03, h.z, w, 0.014, 0.014, 0, C_PANTS);
      for (const k of [-0.4, 0.4]) add(h.x + k * h.w, h.top + 0.005, h.z, 0.022, 0.045, 0.02, 0, C_PANTS);
    } else {
      const dx = h.w * 0.47, dy = apex - h.top, len = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      add(h.x - dx / 2, h.top + dy / 2, h.z, len, 0.014, 0.016, a, C_TOP);      // left shoulder
      add(h.x + dx / 2, h.top + dy / 2, h.z, len, 0.014, 0.016, -a, C_TOP);     // right shoulder
    }
  }
  const mesh = new THREE.InstancedMesh(BOXGEO, stdMat({ color: 0xffffff }), parts.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  parts.forEach((b, i) => {
    q.setFromAxisAngle(zAxis, b.rot); m4.compose(v.set(b.x, b.y, b.z), q, sc.set(b.sx, b.sy, b.sz));
    mesh.setMatrixAt(i, m4); mesh.setColorAt(i, b.color);
  });
  mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
}
// a wall rail along z at x (out from the wall by `out`), garments hanging edge-on
function wallRails(list, x, nx, z0, z1, h, depth, area, hang) {
  const half = Math.ceil(list.length / 2), rails = [2.65, 1.5];
  for (const y of rails) {
    box(0.03, 0.03, Math.abs(z1 - z0) + 0.2, mBlack, x + nx * 0.3, y, (z0 + z1) / 2);
    for (const z of [z0, z1]) box(0.3, 0.03, 0.03, mBlack, x + nx * 0.15, y, z + (z0 > z1 ? (z === z0 ? 0.1 : -0.1) : 0));
  }
  solids.push({ x0: Math.min(x, x + nx * 0.62), x1: Math.max(x, x + nx * 0.62), z0: Math.min(z0, z1) - 0.1, z1: Math.max(z0, z1) + 0.1 });
  return instanced(list, (d, i) => {
    const up = i < half, k = up ? i : i - half, n = up ? half : list.length - half;
    const rail = rails[up ? 0 : 1], z = z0 + (k + 0.5) * (z1 - z0) / n, gh = h(d), y = rail - HANG_GAP - gh / 2;
    return { p: new THREE.Vector3(x + nx * 0.3, y, z), s: new THREE.Vector3(depth, gh, 0.05), n: new THREE.Vector3(nx, 0, 0), rail };
  }, area, hang);
}
function buildClothes(stock) {
  const P = PARTS.clothes;
  const typeOrder = ['Jacket', 'Gillet', 'Hoodie', 'T-shirt', 'Pyjama Top', 'Pyjama Set'];
  const tops = stock.filter(d => d.c === 'Tops').sort((a, b) => (typeOrder.indexOf(a.t) - typeOrder.indexOf(b.t)) || a.b.localeCompare(b.b));
  const pants = stock.filter(d => d.c === 'Pants').sort((a, b) => a.b.localeCompare(b.b) || a.id.localeCompare(b.id));
  const day = tops.filter(d => !/pyjama/i.test(d.t)), pj = tops.filter(d => /pyjama/i.test(d.t));
  partSign('CLOTHES', P.z0 - 0.05);
  // right wall: jackets, gilets, hoodies and t-shirts; left wall: pants
  runs.clothes = [];
  const a = wallRails(day, XR, -1, P.z0 - 0.1, P.z1 + 0.1, garmentSize, 0.5, 'Clothes', 'top');
  const b = wallRails(pants, XL, 1, P.z1 + 0.1, P.z0 - 0.1, () => 0.94, 0.38, 'Clothes', 'pants');
  // pyjamas on a free-standing double rail in the middle
  const zc0 = P.z0 - 0.4, zc1 = P.z1 + 0.4, half = Math.ceil(pj.length / 2);
  for (const z of [zc0 + 0.1, zc1 - 0.1]) { box(0.8, 0.03, 0.03, mBlack, 0, 1.55, z); box(0.03, 1.55, 0.03, mBlack, 0, 0.78, z); box(0.8, 0.03, 0.4, mBlack, 0, 0.015, z); }
  for (const x of [-0.3, 0.3]) box(0.03, 0.03, zc0 - zc1, mBlack, x, 1.55, (zc0 + zc1) / 2);
  solids.push({ x0: -0.65, x1: 0.65, z0: zc1, z1: zc0 });
  instanced(pj, (d, i) => {
    const side = i < half ? 1 : -1, k = i < half ? i : i - half, n = i < half ? half : pj.length - half;
    const z = zc0 - (k + 0.5) * (zc0 - zc1) / n, gh = garmentSize(d);
    return { p: new THREE.Vector3(side * 0.3, 1.55 - HANG_GAP - gh / 2, z), s: new THREE.Vector3(0.42, gh, 0.05), n: new THREE.Vector3(side, 0, 0), rail: 1.55 };
  }, 'Clothes', 'top');
  buildHangers();
  sign('TOPS', 1.0, 0.25, XR - 0.09, 2.8, (P.z0 + P.z1) / 2, -Math.PI / 2);
  sign('PANTS', 1.0, 0.25, XL + 0.09, 2.8, (P.z0 + P.z1) / 2, Math.PI / 2);
}
// socks, underwear and accessories: cards on wire grid on both walls
function packWalls(list, P, title, area) {
  const rows = 6, half = Math.ceil(list.length / 2);
  partSign(title, P.z0 - 0.05);
  const seq = [];
  [[XR, -1, list.slice(0, half)], [XL, 1, list.slice(half)]].forEach(([x, nx, part]) => {
    const cols = Math.ceil(part.length / rows), dz = (P.z0 - P.z1) / Math.max(1, cols);
    const sg = { a: new THREE.Vector3(x, 0, P.z0), dir: new THREE.Vector3(0, 0, -1), n: new THREE.Vector3(nx, 0, 0) };
    gridPanel(sg, 0, P.z0 - P.z1, 0.25, 2.6);
    part.forEach((d, i) => {
      const ci = Math.floor(i / rows), ri = i % rows;
      const z = P.z0 - (ci + 0.5) * dz, y = 2.32 - ri * 0.38;
      const [c] = cnv(160, 208); drawPack(c, d);
      const pt = tex(c);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.31), new THREE.MeshBasicMaterial({ map: pt, transparent: true }));
      if (d.img) {
        Promise.resolve().then(() => loadPhoto(d.img, z, d.id, d.t, 'pack')).then(r => {
          if (!r || disposed) return;
          drawPack(c, d, r.c); pt.needsUpdate = true;
        });
      }
      m.position.set(x + nx * 0.08, y, z); m.rotation.y = nx > 0 ? Math.PI / 2 : -Math.PI / 2; scene.add(m);
      box(0.08, 0.012, 0.012, mBlack, x + nx * 0.05, y + 0.145, z);
      addItem(d, m, m.position, new THREE.Vector3(nx, 0, 0), seq, { area });
    });
    solids.push({ x0: Math.min(x, x + nx * 0.3), x1: Math.max(x, x + nx * 0.3), z0: P.z1, z1: P.z0 });
  });
  return seq;
}
function buildPacks(stock) {
  const acc = stock.filter(d => d.c === 'Underwear' || d.c === 'Accessories').sort((a, b) => a.c.localeCompare(b.c) || a.t.localeCompare(b.t));
  const socks = stock.filter(d => d.c === 'Socks').sort((a, b) => a.t.localeCompare(b.t) || a.b.localeCompare(b.b));
  packWalls(acc, PARTS.acc, 'ACCESSORIES', 'Accessories and underwear');
  packWalls(socks, PARTS.socks, 'SOCKS', 'Socks');
}
// window displays behind the glass: boots on white cubes, a jacket and ski pants
function buildWindows(stock) {
  const FZ = ROOM.zf, boots = stock.filter(d => d.c === 'Shoes' && /boot/i.test(d.t) && d.g !== 'Unisex').slice(0, 4);
  const seq = [];
  [[-2.15, 0.35], [-1.45, 0.7], [-2.15, 1.05], [-1.45, 1.4]].forEach(([x, h], i) => {
    box(0.6, h, 0.5, mWhite, x, h / 2, FZ - 0.4, true);
    const d = boots[i]; if (!d) return;
    const m = shoeMesh(d); m.position.set(x, h + m.userData.h / 2 + 0.01, FZ - 0.4); scene.add(m);
    addItem(d, m, m.position, new THREE.Vector3(0, 0, -1), seq, { area: 'Window' });
  });
  if (!SHOW_CLOTHES) return;
  const jacket = stock.find(d => d.t === 'Jacket'), skiP = stock.find(d => d.c === 'Pants');
  box(1.4, 0.03, 0.03, mBlack, 1.8, 2.35, FZ - 0.35);
  instanced([jacket, skiP].filter(Boolean), (d, i) => ({
    p: new THREE.Vector3(1.45 + i * 0.75, i ? 1.75 : 1.95, FZ - 0.35), s: i ? new THREE.Vector3(0.36, 0.95, 0.06) : new THREE.Vector3(0.56, 0.72, 0.12),
    n: new THREE.Vector3(0, 0, -1)
  }), 'Window');
  solids.push({ x0: 1.0, x1: 2.6, z0: FZ - 0.6, z1: FZ });
}
const LEAVES = [0x24561f, 0x2f6a27, 0x1b4419, 0x3a7a30].map(c => stdMat({ color: c, roughness: 0.85, flatShading: true, envMapIntensity: 0.25 }));
const LEAFGEO = new THREE.IcosahedronGeometry(1, 1);
function plant(x, y, z, k = 1) {
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.2 * k, 0.15 * k, 0.4 * k, 20), mBlack); pot.position.set(x, y + 0.2 * k, z); scene.add(pot);
  const soil = new THREE.Mesh(new THREE.CircleGeometry(0.19 * k, 16), stdMat({ color: 0x2a1e14, roughness: 1 })); soil.rotation.x = -Math.PI / 2; soil.position.set(x, y + 0.39 * k, z); scene.add(soil);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.02 * k, 0.03 * k, 1.1 * k, 8), stdMat({ color: 0x5a4030, roughness: 0.9 }));
  trunk.position.set(x, y + 0.95 * k, z); scene.add(trunk);
  let seed = Math.abs(Math.round(x * 97 + z * 31)) + 1; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 11; i++) {
    const a = r() * 6.28, rad = (0.1 + r() * 0.26) * k, s = (0.14 + r() * 0.12) * k;
    const m = new THREE.Mesh(LEAFGEO, LEAVES[i % LEAVES.length]); m.scale.set(s, s * 0.85, s);
    m.position.set(x + Math.cos(a) * rad, y + (1.35 + r() * 0.55) * k, z + Math.sin(a) * rad); m.rotation.set(r() * 3, r() * 3, 0); scene.add(m);
  }
  overlay(0.8 * k, 0.8 * k, GLOW, 0x000000, 0.35, false, x, 0.004, z, -Math.PI / 2);
}
// taupe counter with a rounded end, in front of the back wall (no stairs)
let counterMesh = null;
function buildCounter() {
  const cx = -0.2, cz = ROOM.zb + 1.15;
  counterMesh = box(1.5, 0.92, 0.66, mTaupe, cx, 0.46, cz, true);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.05, 32, 1, false, 0, Math.PI), mTaupe);
  top.position.set(cx + 0.75, 0.94, cz); scene.add(top);
  box(1.56, 0.05, 0.84, mTaupe, cx, 0.94, cz);
  counterMesh.userData.counter = true; clickable.push(counterMesh); top.userData.counter = true; clickable.push(top);
  solids.push({ x0: cx + 0.7, x1: cx + 1.2, z0: cz - 0.42, z1: cz + 0.42 });
  box(0.24, 0.26, 0.24, mWhite, cx + 0.45, 1.1, cz - 0.12);
  const fl = stdMat({ color: 0xf8f6ef });
  for (let i = 0; i < 9; i++) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), fl); s.position.set(cx + 0.45 + Math.cos(i * 2.1) * 0.12, 1.3 + Math.random() * 0.12, cz - 0.12 + Math.sin(i * 2.1) * 0.12); scene.add(s); }
  for (const dx of [-0.5, -0.25]) box(0.22, 0.3, 0.12, mKraft, cx + dx, 1.12, cz - 0.12);
  plane(0.14, 0.08, new THREE.MeshBasicMaterial({ map: textTex([{ t: 'FLEX', f: '800 italic 90px Inter', y: 64 }], 256, 128, '#ffffff') }), cx - 0.5, 1.14, cz - 0.055, 0);
  // black office chair behind the counter
  box(0.5, 0.08, 0.5, mBlack, cx - 0.2, 0.5, cz - 0.7); box(0.5, 0.6, 0.08, mBlack, cx - 0.2, 0.85, cz - 0.95);
  box(0.06, 0.45, 0.06, mBlack, cx - 0.2, 0.25, cz - 0.7);
  solids.push({ x0: cx - 0.5, x1: cx + 0.1, z0: ROOM.zb, z1: cz });
  plane(1.3, 0.32, new THREE.MeshBasicMaterial({ map: textTex([{ t: 'PAY HERE', f: '800 italic 90px Inter', y: 70 }, { t: 'tap to see your bag', f: '600 34px Inter', y: 150, c: '#5d5d5b' }], 640, 200), transparent: true }), cx, 0.62, cz + 0.335, 0);
}

/* ---------- movement and camera ---------- */
const pos = new THREE.Vector3(0, 1.6, 11.5);
let yaw = 0, pitch = -0.02;
let mode = 'start', walkTo = null;
const keys = {}; let joyV = { x: 0, y: 0 };
const fwd = new THREE.Vector3(), tmp = new THREE.Vector3(), curLook = new THREE.Vector3();
const R = 0.32;
function dirFrom(y, p) { return new THREE.Vector3(-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)); }
function collide(v) {
  v.z = Math.max(ROOM.zb + 0.3, Math.min(16, v.z));
  if (v.z < ROOM.zf + 0.3) v.x = Math.max(ROOM.x0 + 0.1 + R, Math.min(ROOM.x1 - 0.1 - R, v.x)); else v.x = Math.max(-12, Math.min(12, v.x));
  for (let pass = 0; pass < 2; pass++) for (const b of solids) {
    const x0 = b.x0 - R, x1 = b.x1 + R, z0 = b.z0 - R, z1 = b.z1 + R;
    if (v.x > x0 && v.x < x1 && v.z > z0 && v.z < z1) {
      const dl = v.x - x0, dr = x1 - v.x, db = v.z - z0, df = z1 - v.z, m = Math.min(dl, dr, db, df);
      if (m === dl) v.x = x0; else if (m === dr) v.x = x1; else if (m === db) v.z = z0; else v.z = z1;
    }
  }
}
function whereAmI(p) {
  if (p.z > ROOM.zf) return 'Outside the store';
  if (p.z > PARTS.shoes.z1 - 0.1) return 'Shoes';
  if (SHOW_CLOTHES && p.z > PARTS.clothes.z1 - 0.1) return 'Clothes';
  if (p.z > PARTS.acc.z1 - 0.07) return 'Accessories';
  return p.z > ROOM.zb + 2.0 ? 'Socks' : 'Socks and counter';
}
let tw = null;
const ease = t => t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
function tweenTo(toPos, toLook, dur, done) {
  const fromLook = mode === 'focus' || mode === 'tween' ? curLook.clone() : pos.clone().add(dirFrom(yaw, pitch));
  tw = { a: camera.position.clone(), b: toPos.clone(), la: fromLook, lb: toLook.clone(), t: 0, dur, done }; mode = 'tween';
}
function settle(p, look) {
  const d = look.clone().sub(p).normalize();
  yaw = Math.atan2(-d.x, -d.z); pitch = Math.asin(Math.max(-0.9, Math.min(0.9, d.y))); pos.copy(p); mode = 'walk';
}
function travelTo(p, look) {
  if (cur) { cur = null; on.select && on.select(null); }
  const path = p.clone(); path.y = 1.6; collide(path);
  const dist = camera.position.distanceTo(path);
  tweenTo(path, look, Math.min(2.2, 0.6 + dist * 0.09), () => settle(path, look));
}

/* focus on one item */
let cur = null, orbit = 0, elev = 0, lastSeen = null, lastSeenAt = 0;
function focusPos(it) {
  const n = it.n.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), orbit);
  const dist = it.d.c === 'Shoes' ? 0.85 : 1.15;
  const p = it.pos.clone().addScaledVector(n, dist); p.y = Math.max(0.9, Math.min(2.0, it.pos.y + 0.06 + elev));
  // the details sheet covers the lower part of the screen, so aim a little below the item to lift it into view
  const look = it.pos.clone(); look.y -= innerWidth < innerHeight ? dist * 0.34 : dist * 0.16;
  return [p, look];
}
function focus(it) {
  cur = it; orbit = 0; elev = 0; lastSeen = it; lastSeenAt = performance.now();
  const [p, c] = focusPos(it);
  tweenTo(p, c, 0.8, () => { mode = 'focus'; }); on.select && on.select(it); hideHint();
}
function unfocus() {
  if (!cur) return;
  const it = cur, p = it.pos.clone().addScaledVector(it.n, 2.0); p.y = 1.6; collide(p);
  const look = it.pos.clone(); look.y = 1.35;
  tweenTo(p, look, 0.6, () => settle(p, look));
  cur = null; on.select && on.select(null);
}
function step(k) { if (!cur) return; const s = cur.seq; focus(s[(cur.idx + k + s.length) % s.length]); }

/* ---------- input ---------- */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let down = null;
canvas.addEventListener('pointerdown', e => {
  if (down) return;
  down = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), drag: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (!down || e.pointerId !== down.id) return;
  const dx = e.clientX - down.lx, dy = e.clientY - down.ly; down.lx = e.clientX; down.ly = e.clientY;
  if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 7) down.drag = true;
  if (!down.drag) return;
  if (mode === 'walk') { yaw += dx * 0.0055; pitch = Math.max(-0.75, Math.min(0.65, pitch + dy * 0.0045)); walkTo = null; hideHint(); }
  else if (mode === 'focus') { orbit = Math.max(-0.9, Math.min(0.9, orbit - dx * 0.005)); elev = Math.max(-0.4, Math.min(0.6, elev + dy * 0.004)); }
});
function endPointer(e) {
  if (!down || e.pointerId !== down.id) return;
  const tap = !down.drag && performance.now() - down.t < 600; down = null;
  if (tap) onTap(e.clientX, e.clientY);
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', e => { if (down && e.pointerId === down.id) down = null; });
function pick(cx, cy) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObjects(clickable, false)[0];
}
function onTap(cx, cy) {
  if (mode !== 'walk' && mode !== 'focus') return;
  { const r = canvas.getBoundingClientRect(); ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera); rig.updateMatrixWorld(true);
    // the basket lives in its own scene that follows the camera, so test it there first
    const b = ray.intersectObjects(hudClick, false)[0]; if (b) { on.counter && on.counter(); return; } }
  const hit = pick(cx, cy); if (!hit) return;
  const o = hit.object, u = o.userData;
  const it = u.item || (u.seq && hit.instanceId != null ? u.seq[hit.instanceId] : null);
  if (it) { focus(it); return; }
  if (mode === 'focus') { unfocus(); return; }
  if (u.counter) { on.counter && on.counter(); return; }
  if (u.floor) { walkTo = new THREE.Vector3(hit.point.x, 1.6, hit.point.z); collide(walkTo); hideHint(); }
}
function onKeyDown(e) {
  if (e.target.closest && e.target.closest('button,input,textarea') ) return;
  keys[e.key.toLowerCase()] = true;
  if (e.key === 'Escape' && mode === 'focus') unfocus();
  if (mode === 'focus' && e.key === 'ArrowRight') step(1);
  if (mode === 'focus' && e.key === 'ArrowLeft') step(-1);
}
function onKeyUp(e) { keys[e.key.toLowerCase()] = false; }
function onBlur() { for (const k in keys) keys[k] = false; }
addEventListener('keydown', onKeyDown); addEventListener('keyup', onKeyUp); addEventListener('blur', onBlur);
let hintOff = false;
function hideHint() { if (!hintOff) { hintOff = true; on.hint && on.hint(); } }

/* ---------- the hand basket you carry ---------- */
// Drawn in its own pass on top of the room, so it never pokes into a wall.
const hud = new THREE.Scene(); hud.environment = ENV;
hud.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 0.9));
const hudSun = new THREE.DirectionalLight(0xffffff, 0.45); hudSun.position.set(1, 2, 1); hud.add(hudSun);
const rig = new THREE.Group(); hud.add(rig);          // follows the camera
const basket = new THREE.Group(); rig.add(basket);
const hudClick = [];
{
  const mB = stdMat({ color: OR, roughness: 0.5, envMapIntensity: 0.25 });
  const mIn = stdMat({ color: 0xc23516, roughness: 0.6, envMapIntensity: 0.25 });
  const W = 0.34, D = 0.24, Hb = 0.16, t = 0.012;
  const add = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); basket.add(o); o.userData.basket = true; hudClick.push(o); return o; };
  add(W, t, D, mIn, 0, 0, 0);                                   // floor
  add(W, Hb, t, mB, 0, Hb / 2, D / 2); add(W, Hb, t, mB, 0, Hb / 2, -D / 2);
  add(t, Hb, D, mB, W / 2, Hb / 2, 0); add(t, Hb, D, mB, -W / 2, Hb / 2, 0);
  // slots in the sides, like a shop basket
  const slot = new THREE.MeshBasicMaterial({ color: 0x8f2510 });
  for (let i = -2; i <= 2; i++) for (const z of [D / 2 + 0.007, -D / 2 - 0.007]) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(0.035, 0.07), slot); s.position.set(i * 0.06, Hb * 0.55, z); if (z < 0) s.rotation.y = Math.PI; basket.add(s);
  }
  // FLEX label on the front
  const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.035), new THREE.MeshBasicMaterial({ map: textTex([{ t: 'FLEX', f: '800 italic 90px Inter', y: 64, c: '#ffffff' }], 256, 128), transparent: true }));
  lab.position.set(0, Hb * 0.85, D / 2 + 0.008); basket.add(lab);
  // two black handles meeting over the middle, and the hand that holds them
  const mH = stdMat({ color: 0x1b1b1b });
  for (const s of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.008, 8, 24, Math.PI), mH);
    h.position.set(0, Hb, s * 0.03); basket.add(h);
  }
  const skin = stdMat({ color: 0xc89474 });
  const fist = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), skin); fist.scale.set(1.25, 0.9, 1); fist.position.set(0, Hb + 0.14, 0); basket.add(fist);
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.12, 14), stdMat({ color: 0x23262b }));
  sleeve.position.set(0.06, Hb + 0.2, 0.0); sleeve.rotation.z = 0.9; basket.add(sleeve);
  basket.rotation.set(0.5, -0.3, 0);   // tipped toward you so you can see inside
  basket.scale.setScalar(0.8);
}
function placeBasket() {
  const portrait = innerWidth < innerHeight;
  basket.position.set(portrait ? 0.2 : 0.4, portrait ? -0.52 : -0.4, -1.0);
}
const inBasket = new Map();          // key -> object inside the basket
const flying = [];                   // items on their way into the basket
function slotFor(i) {                // spread things over the basket floor, stacking up as it fills
  const col = i % 3, row = Math.floor(i / 3) % 2, layer = Math.floor(i / 6);
  return new THREE.Vector3(-0.1 + col * 0.1, 0.03 + layer * 0.035, -0.05 + row * 0.1);
}
function tokenFor(it) {              // a small copy of the item to drop in the basket
  if (it && it.mesh) {
    const m = new THREE.Mesh(it.mesh.geometry, it.mesh.material);
    const s = it.d.c === 'Shoes' ? 0.42 : 0.35; m.scale.set(s, s, s); return m;
  }
  const c = it ? (col(it.d, 0) || '#9a9a9a') : '#9a9a9a';
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.07), stdMat({ color: c }));
  return m;
}
function restInBasket(obj, i) {
  obj.position.copy(slotFor(i)); obj.position.y += 0.04; obj.rotation.set(-0.35, (i % 3 - 1) * 0.5, 0);
  if (obj.geometry && obj.geometry.type === 'BoxGeometry') obj.rotation.set(0, (i % 3 - 1) * 0.4, 0);
  basket.add(obj);
}
// keys are "productId::size"; the page passes the store's bag in, so the basket always matches it
function setBasket(keys) {
  const want = new Set(keys);
  for (const [k, o] of inBasket) if (!want.has(k)) { basket.remove(o); inBasket.delete(k); }
  for (const f of flying.slice()) if (!want.has(f.key)) { scene.remove(f.obj); flying.splice(flying.indexOf(f), 1); }
  for (const k of keys) {
    if (inBasket.has(k) || flying.some(f => f.key === k)) continue;
    const id = k.split('::')[0];
    const recent = lastSeen && lastSeen.d.id === id && performance.now() - lastSeenAt < 8000;
    const it = recent ? lastSeen : items.find(x => x.d.id === id);
    const obj = tokenFor(it);
    if (recent) {                      // just added from here: let it fly into the basket
      const from = it.pos.clone(), s1 = obj.scale.x, s0 = it.mesh ? 1 : 1.8;
      obj.position.copy(from); obj.scale.setScalar(s0);
      if (it.mesh) obj.quaternion.copy(it.mesh.quaternion);
      scene.add(obj); flying.push({ key: k, obj, from, t: 0, s0, s1 });
    } else { inBasket.set(k, obj); restInBasket(obj, inBasket.size - 1); }
  }
}
const tmpV = new THREE.Vector3();
function updateBasket(dt, t) {
  rig.position.copy(camera.position); rig.quaternion.copy(camera.quaternion); rig.updateMatrixWorld(true);
  const walking = mode === 'walk' && (joyV.x || joyV.y || walkTo || keys['w'] || keys['s']);
  basket.position.y += (walking ? Math.sin(t * 9) * 0.004 : 0);
  for (const f of flying.slice()) {
    f.t = Math.min(1, f.t + dt / 0.75);
    const idx = inBasket.size;
    const target = basket.localToWorld(slotFor(idx).clone());       // in the hud's space
    tmpV.copy(target);
    const k = f.t * f.t * (3 - 2 * f.t);
    f.obj.position.lerpVectors(f.from, tmpV, k); f.obj.position.y += Math.sin(f.t * Math.PI) * 0.25;
    f.obj.scale.setScalar(f.s0 + (f.s1 - f.s0) * k);
    if (f.t >= 1) {
      scene.remove(f.obj); flying.splice(flying.indexOf(f), 1);
      f.obj.scale.setScalar(f.s1);
      inBasket.set(f.key, f.obj); restInBasket(f.obj, inBasket.size - 1);
      bounce = 1;
    }
  }
  if (bounce > 0) { bounce = Math.max(0, bounce - dt * 3); basket.position.y -= Math.sin(bounce * Math.PI) * 0.02; }
}
let bounce = 0;

/* ---------- places, sizes and the public API ---------- */
const places = [];
function buildPlaces() {
  const first = runs.shoes[0];
  places.push(
    { key: 'door', t: 'Front door', s: 'Just inside', p: new THREE.Vector3(0, 1.6, 5.0), l: new THREE.Vector3(0, 1.45, -2) },
    { key: 'shoes', t: 'Shoes', s: runs.shoes.length + ' pairs, from size 36', p: new THREE.Vector3(0.6, 1.6, 4.6), l: first ? first.pos.clone().setY(1.3) : new THREE.Vector3(XR, 1.3, 4) },
    { key: 'acc', t: 'Accessories', s: 'Underwear, gloves, bags', p: new THREE.Vector3(0.2, 1.6, -3.0), l: new THREE.Vector3(XR, 1.4, -4.0) },
    { key: 'socks', t: 'Socks', s: 'Near the back', p: new THREE.Vector3(-0.2, 1.6, -3.9), l: new THREE.Vector3(XL, 1.4, -5.2) },
    { key: 'counter', t: 'Counter', s: 'At the back', p: new THREE.Vector3(1.4, 1.6, -2.6), l: new THREE.Vector3(-0.2, 1.0, ROOM.zb + 1.15) }
  );
  if (SHOW_CLOTHES) places.splice(2, 0, { key: 'clothes', t: 'Clothes', s: 'Tops, pants, pyjamas', p: new THREE.Vector3(0, 1.6, 0.6), l: new THREE.Vector3(0, 1.4, -3) });
}
let disposed = false;
const stock = products;
buildShell();
buildShoes(stock); if (SHOW_CLOTHES) buildClothes(stock); buildPacks(stock); buildWindows(stock); buildCounter();
{
  const br = new THREE.InstancedMesh(BOXGEO, mShelf, bracketM.length);
  bracketM.forEach((m, i) => br.setMatrixAt(i, m)); br.instanceMatrix.needsUpdate = true; scene.add(br);
  // a thin LED line under the front edge of every shelf
  const led = new THREE.InstancedMesh(BOXGEO, mLed, bracketM.length), p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), off = new THREE.Vector3();
  bracketM.forEach((m, i) => {
    m.decompose(p, q, sc); off.set(0, -0.011, 0.055).applyQuaternion(q);
    led.setMatrixAt(i, new THREE.Matrix4().compose(p.clone().add(off), q, new THREE.Vector3(0.28, 0.004, 0.008)));
  });
  led.instanceMatrix.needsUpdate = true; scene.add(led);
}
buildLight();
plant(1.7, 0, ROOM.zb + 0.5, 1.1); plant(-1.55, 0, ROOM.zf + 0.8, 1.2); plant(1.55, 0, ROOM.zf + 0.8, 1.2);
buildPlaces();
// photos, signs and labels keep their true colours; only the room gets the filmic look
scene.traverse(o => { const m = o.material; if (m && m.isMeshBasicMaterial && m.blending !== THREE.AdditiveBlending) m.toneMapped = false; });
hud.traverse(o => { if (o.material) o.material.toneMapped = false; });
Promise.resolve().then(() => Promise.resolve()).then(startPhotos);

/* ---------- loop ---------- */
function resize() {
  const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 74 : 62; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();
const clock = new THREE.Clock();
camera.position.copy(pos);
let lastWhere = '', raf = 0;
function frame() {
  if (disposed) return;
  const dt = Math.min(clock.getDelta(), 0.05);
  if (mode === 'walk') {
    const speed = 2.6 * dt; let f = 0, s = 0;
    if (keys['w'] || keys['arrowup']) f += 1; if (keys['s'] || keys['arrowdown']) f -= 1;
    if (keys['a']) s -= 1; if (keys['d']) s += 1;
    if (keys['arrowleft']) yaw += 1.8 * dt; if (keys['arrowright']) yaw -= 1.8 * dt;
    f -= joyV.y; s += joyV.x;
    if (f || s) {
      walkTo = null; fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw)); tmp.set(Math.cos(yaw), 0, -Math.sin(yaw));
      pos.addScaledVector(fwd, f * speed).addScaledVector(tmp, s * speed);
    } else if (walkTo) {
      tmp.subVectors(walkTo, pos); tmp.y = 0; const d = tmp.length();
      if (d < 0.05) walkTo = null; else pos.addScaledVector(tmp.normalize(), Math.min(d, speed * 1.2));
    }
    collide(pos); camera.position.copy(pos); camera.lookAt(tmp.copy(pos).add(dirFrom(yaw, pitch)));
  } else if (mode === 'tween' && tw) {
    tw.t = Math.min(1, tw.t + dt / tw.dur); const k = ease(tw.t);
    camera.position.lerpVectors(tw.a, tw.b, k); curLook.lerpVectors(tw.la, tw.lb, k); camera.lookAt(curLook);
    if (tw.t >= 1) { const d = tw.done; tw = null; d && d(); }
  } else if (mode === 'focus' && cur) {
    const [p, c] = focusPos(cur); camera.position.lerp(p, 0.18); curLook.lerp(c, 0.18); camera.lookAt(curLook);
  } else if (mode === 'start') { camera.position.copy(pos); camera.lookAt(0, 2.4, 0); }
  const w = mode === 'start' ? '' : whereAmI(camera.position);
  if (w !== lastWhere) { lastWhere = w; on.where && on.where(w); }
  placeBasket(); updateBasket(dt, clock.elapsedTime); basket.visible = mode !== 'start';
  // shoes near you turn a little toward you, so the thickness shows and they look solid
  for (const m of turners) {
    if (m.userData.baseRot === undefined) m.userData.baseRot = m.rotation.y;
    const dx = camera.position.x - m.position.x, dz = camera.position.z - m.position.z, d2 = dx * dx + dz * dz;
    let want = 0;
    if (d2 < 36) {
      const toCam = Math.atan2(dx, dz); let diff = toCam - m.userData.baseRot;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      want = Math.max(-0.38, Math.min(0.38, diff * 0.5));
    }
    const cur = m.rotation.y - m.userData.baseRot;
    m.rotation.y = m.userData.baseRot + cur + (want - cur) * Math.min(1, dt * 4);
  }
  renderer.autoClear = true; renderer.render(scene, camera);
  renderer.autoClear = false; renderer.clearDepth(); renderer.render(hud, camera); renderer.autoClear = true;
  raf = requestAnimationFrame(frame);
}
raf = requestAnimationFrame(frame);

return {
  _debug: { runs, items, focusId: id => { const it = items.find(i => i.d.id === id && i.area === 'Shoes'); if (it) focus(it); }, info: () => renderer.info, texSizes: () => { const m = {}; const seen = new Set(); const f = o => { const t = o.material && o.material.map; if (t && !seen.has(t) && t.image) { seen.add(t); const k = t.image.width + 'x' + t.image.height; m[k] = (m[k] || 0) + 1; } }; scene.traverse(f); hud.traverse(f); return m; }, texBytes: () => { let b = 0; const seen = new Set(); const add = t => { if (!t || seen.has(t) || !t.image) return; seen.add(t); const w = t.image.width || 0, h = t.image.height || 0; b += w * h * 4 * (t.generateMipmaps ? 1.33 : 1); }; scene.traverse(o => { if (o.material) add(o.material.map); }); hud.traverse(o => { if (o.material) add(o.material.map); }); return b; } },
  photoNotes: () => photoNotes.slice(),
  places: places.map(p => ({ key: p.key, title: p.t, sub: p.s })),
  sizes: sizeGroups.map(g => ({ label: g.k, count: g.n })),
  enter() { const to = new THREE.Vector3(0, 1.6, 5.0), look = new THREE.Vector3(0, 1.45, -2); tweenTo(to, look, 2.4, () => settle(to, look)); },
  goTo(key) { const p = places.find(x => x.key === key); if (p) travelTo(p.p, p.l); },
  goToSize(i) { const g = sizeGroups[i]; if (!g) return; const p = g.at.clone().addScaledVector(g.nrm, 2.3); p.y = 1.6; travelTo(p, g.at.clone().setY(1.4)); },
  step(k) { step(k); },
  close() { unfocus(); },
  setBasket,
  setJoy(x, y) { joyV = { x, y }; if ((x || y) && mode === 'focus') unfocus(); if (x || y) { walkTo = null; hideHint(); } },
  resize,
  dispose() {
    disposed = true; cancelAnimationFrame(raf);
    removeEventListener('resize', resize); removeEventListener('keydown', onKeyDown); removeEventListener('keyup', onKeyUp); removeEventListener('blur', onBlur);
    scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
    renderer.dispose();
  }
};
}
