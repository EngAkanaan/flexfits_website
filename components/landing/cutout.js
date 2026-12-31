// Cut a product out of its photo's background (canvas only, runs in the browser).
// Same steps as the 3D store's cut-out (components/store3d/scene.js), with the working
// and output sizes as options so the landing page can ask for larger, sharper images.
function cnv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }

/**
 * @param {HTMLImageElement} img  a loaded image (crossOrigin anonymous)
 * @param {{id?:string,type?:string,kind?:'shoe'|'pack',work?:number,max?:number,notes?:Array}} opt
 * @returns {{c:HTMLCanvasElement,a:number,cut?:boolean}|{drop:true}|null}
 */
export function cutOutImage(img, opt = {}) {
  const id = opt.id || '', type = opt.type || '', kind = opt.kind || 'shoe';
  const work = opt.work || 360, max = opt.max || 320, notes = opt.notes || [];
  const isShoe = kind !== 'pack';
  const iw = img.naturalWidth || 1, ih = img.naturalHeight || 1, k = Math.min(1, work / Math.max(iw, ih));
  const W = Math.max(8, Math.round(iw * k)), H = Math.max(8, Math.round(ih * k));
  const [c, g] = cnv(W, H); g.drawImage(img, 0, 0, W, H);
  let data;
  try { data = g.getImageData(0, 0, W, H); } catch (e) { notes.push([id, 'photo could not be read, drawn shoe shown']); c.width = c.height = 0; return { drop: true }; }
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
    notes.push([id, 'photo has a scene behind the shoe, drawn shoe shown']); c.width = c.height = 0; return { drop: true };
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
  if (!L || areas[best] < N * 0.02) { notes.push([id, 'no shoe found, drawn shoe shown']); c.width = c.height = 0; return { drop: true }; }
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
    notes.push([id, 'two overlapping shoes or an angled view, drawn shoe shown']); c.width = c.height = 0; return { drop: true };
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
  if (deg > 30) { notes.push([id, 'shoe is tipped at a steep angle, shown as it is']); angle = 0; }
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
      notes.push([id, 'two shoes overlapping, drawn shoe shown']); c.width = c.height = 0; return { drop: true };
    }
  }
  // 5. crop (and rotate) into the final small texture
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  const rw = bw * cos + bh * sin, rh = bw * sin + bh * cos;
  const s = Math.min(1, max / Math.max(rw, rh));
  const [o, og] = cnv(Math.max(2, Math.round(rw * s) + 4), Math.max(2, Math.round(rh * s) + 4));
  og.translate(o.width / 2, o.height / 2); og.rotate(-angle); og.scale(s, s);
  og.drawImage(c, x0, y0, bw, bh, -bw / 2, -bh / 2, bw, bh);
  c.width = c.height = 0;
  // after levelling, a single side-on shoe is long and low; a squarer shape is usually a pair or a front view
  const ratio = rw / rh;
  if (split) notes.push([id, 'photo had two shoes, kept one']);
  return { c: o, a: o.width / o.height, cut: true };
}
