/* Canvas textures for the real-looking store (Dec 30): oak floor, plaster, walnut slats,
   fabric folds and soft gradients for light and shadow. Each one is drawn once at load. */
function cnv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
// small seeded random, so the room looks the same on every visit
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

function grain(g, x, y, w, h, r, base, dark, n) {
  for (let i = 0; i < n; i++) {
    const yy = y + r() * h, amp = 0.6 + r() * 2.2, f = 0.004 + r() * 0.02, ph = r() * 6.3;
    g.strokeStyle = `rgba(${dark},${(0.04 + r() * 0.12).toFixed(3)})`; g.lineWidth = 0.5 + r() * 1.4;
    g.beginPath();
    for (let xx = x; xx <= x + w; xx += 6) g.lineTo(xx, yy + Math.sin(xx * f + ph) * amp);
    g.stroke();
  }
}

// light oak planks: planks run along the room, staggered end joints
export function oakCanvas(size) {
  const [c, g] = cnv(size, size), r = rng(7), planks = 8, pw = size / planks;
  for (let p = 0; p < planks; p++) {
    let y = -r() * size;
    while (y < size) {
      const len = size * (0.45 + r() * 0.5);
      const t = r(), base = [196 + t * 26, 160 + t * 22, 118 + t * 18].map(v => v | 0);
      g.fillStyle = `rgb(${base})`; g.fillRect(p * pw, y, pw, len);
      g.save(); g.translate(p * pw + pw, y); g.rotate(Math.PI / 2);
      grain(g, 0, 0, len, pw, r, base, '92,60,32', 26);
      // a knot now and then
      if (r() < 0.25) { const kx = r() * len, ky = r() * pw; const kg = g.createRadialGradient(kx, ky, 0, kx, ky, 5 + r() * 6); kg.addColorStop(0, 'rgba(90,58,30,.55)'); kg.addColorStop(1, 'rgba(90,58,30,0)'); g.fillStyle = kg; g.fillRect(kx - 14, ky - 14, 28, 28); }
      g.restore();
      g.fillStyle = 'rgba(70,46,26,.55)'; g.fillRect(p * pw, y, pw, Math.max(1, size / 512));
      y += len;
    }
    g.fillStyle = 'rgba(70,46,26,.6)'; g.fillRect(p * pw, 0, Math.max(1, size / 400), size);
  }
  return c;
}

// warm off-white plaster with a faint trowel texture
export function plasterCanvas(size) {
  const [c, g] = cnv(size, size), r = rng(3);
  g.fillStyle = '#efebe4'; g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * 3; i++) {
    const x = r() * size, y = r() * size, rad = 4 + r() * 26, dark = r() < 0.5;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, dark ? 'rgba(120,108,92,.035)' : 'rgba(255,255,255,.05)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  return c;
}

// walnut slat wall behind the shoes: vertical slats with dark gaps
export function slatCanvas(size, dark) {
  const [c, g] = cnv(size, size), r = rng(11), slats = 12, sw = size / slats;
  g.fillStyle = dark ? '#060606' : '#1e140d'; g.fillRect(0, 0, size, size);
  for (let i = 0; i < slats; i++) {
    const t = r(), base = (dark ? [30 + t * 8, 30 + t * 8, 32 + t * 8] : [104 + t * 22, 72 + t * 16, 50 + t * 10]).map(v => v | 0), x = i * sw + sw * 0.1, w = sw * 0.8;
    g.fillStyle = `rgb(${base})`; g.fillRect(x, 0, w, size);
    g.save(); g.translate(x + w, 0); g.rotate(Math.PI / 2); grain(g, 0, 0, size, w, r, base, '40,24,14', 16); g.restore();
    const sh = g.createLinearGradient(x, 0, x + w, 0);
    sh.addColorStop(0, 'rgba(255,240,220,.10)'); sh.addColorStop(0.5, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.22)');
    g.fillStyle = sh; g.fillRect(x, 0, w, size);
  }
  return c;
}

// soft folds for the garments; it is near white so each garment's own colour shows through
export function fabricCanvas(w, h) {
  const [c, g] = cnv(w, h), r = rng(5);
  g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9; i++) {
    const x = r() * w, fw = 6 + r() * 22, dark = r() < 0.6;
    const gr = g.createLinearGradient(x - fw, 0, x + fw, 0);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, dark ? 'rgba(0,0,0,.16)' : 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - fw, 0, fw * 2, h);
  }
  const v = g.createLinearGradient(0, 0, 0, h);
  v.addColorStop(0, 'rgba(255,255,255,.18)'); v.addColorStop(0.15, 'rgba(0,0,0,0)'); v.addColorStop(0.85, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.18)');
  g.fillStyle = v; g.fillRect(0, 0, w, h);
  for (let i = 0; i < w * h / 6; i++) { g.fillStyle = `rgba(0,0,0,${(r() * 0.05).toFixed(3)})`; g.fillRect(r() * w, r() * h, 1, 1); }
  return c;
}

// white to clear, top to bottom; used for wall-floor shadows and light washes
export function fadeCanvas() {
  const [c, g] = cnv(8, 128);
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 8, 128);
  return c;
}

// the cone of light a ceiling spot throws on a wall: bright near the top, fading down
export function scallopCanvas() {
  const [c, g] = cnv(128, 256);
  const gr = g.createRadialGradient(64, 20, 4, 64, 60, 150);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 256);
  return c;
}

// artificial grass, like the reference shop floor
export function grassCanvas(size) {
  const [c, g] = cnv(size, size), r = rng(21);
  g.fillStyle = '#3c6e2a'; g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * 40; i++) {
    const x = r() * size, y = r() * size, len = 2 + r() * 5, a = -Math.PI / 2 + (r() - 0.5) * 1.1, t = r();
    g.strokeStyle = `rgb(${(40 + t * 50) | 0},${(92 + t * 70) | 0},${(30 + t * 26) | 0})`; g.lineWidth = 0.8 + r() * 0.8;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
  }
  return c;
}

// dense leaves for the living-wall band along the top of the walls
export function leafCanvas(size) {
  const [c, g] = cnv(size, size), r = rng(31);
  g.fillStyle = '#16301a'; g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * 6; i++) {
    const x = r() * size, y = r() * size, l = 5 + r() * 10, a = r() * 6.3, t = r();
    g.fillStyle = `rgb(${(34 + t * 60) | 0},${(80 + t * 90) | 0},${(32 + t * 34) | 0})`;
    g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.ellipse(0, 0, l, l * 0.42, 0, 0, 6.283); g.fill();
    g.strokeStyle = 'rgba(10,30,10,.35)'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(-l, 0); g.lineTo(l, 0); g.stroke(); g.restore();
  }
  return c;
}
