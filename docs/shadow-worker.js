/* Ensoleillement du relief (tâche de fond) : ombres portées et exposition des versants.
   Deux grilles d'altitude : NEAR (domaine, ~27 m) et FAR (jusqu'à ~35 km, ~107 m) pour que
   les massifs lointains (Mont-Blanc, Beaufortain…) cachent aussi le soleil. */
const TILE = 256;
const ZN = 12, ZF = 10, RATIO = 2 ** (ZN - ZF);
const FAR_START = 1000; // m : en deçà, le relief proche est déjà traité finement
const CURV = 0.87 / (2 * 6371000); // courbure terrestre, réfraction comprise
const BIAS = 2; // m
let N = null, F = null; // { z, w, h, elev, pxM, maxZ, x0, y0, corners }
let pts = null; // points des pistes : { gx, gy, fid }

const lon2px = (lon, z) => ((lon + 180) / 360) * 2 ** z * TILE;
const lat2px = (lat, z) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z * TILE;
};
const x2lon = (x, z) => (x / 2 ** z) * 360 - 180;
const y2lat = (y, z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

async function loadGrid(z, [west, south, east, north], tiles) {
  const tx0 = Math.floor(lon2px(west, z) / TILE), tx1 = Math.floor(lon2px(east, z) / TILE);
  const ty0 = Math.floor(lat2px(north, z) / TILE), ty1 = Math.floor(lat2px(south, z) / TILE);
  const w = (tx1 - tx0 + 1) * TILE, h = (ty1 - ty0 + 1) * TILE;
  const elev = new Float32Array(w * h);
  const jobs = [];
  for (let ty = ty0; ty <= ty1; ty++)
    for (let tx = tx0; tx <= tx1; tx++)
      jobs.push((async () => {
        const r = await fetch(tiles.replace('{z}', z).replace('{x}', tx).replace('{y}', ty));
        if (!r.ok) throw new Error('relief indisponible (' + r.status + ')');
        const bmp = await createImageBitmap(await r.blob());
        const c = new OffscreenCanvas(TILE, TILE).getContext('2d', { willReadFrequently: true });
        c.drawImage(bmp, 0, 0);
        const d = c.getImageData(0, 0, TILE, TILE).data;
        const ox = (tx - tx0) * TILE, oy = (ty - ty0) * TILE;
        for (let j = 0; j < TILE; j++)
          for (let i = 0; i < TILE; i++) {
            const k = (j * TILE + i) * 4;
            elev[(oy + j) * w + ox + i] = d[k] * 256 + d[k + 1] + d[k + 2] / 256 - 32768;
          }
      })());
  await Promise.all(jobs);
  let maxZ = -1e9;
  for (const e of elev) if (e > maxZ) maxZ = e;
  const cos = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const W = x2lon(tx0, z), E = x2lon(tx1 + 1, z), T = y2lat(ty0, z), B = y2lat(ty1 + 1, z);
  return {
    z, w, h, elev, maxZ, x0: tx0 * TILE, y0: ty0 * TILE,
    pxM: (40075016.686 * cos) / (TILE * 2 ** z),
    corners: [[W, T], [E, T], [E, B], [W, B]],
  };
}

async function init({ bbox, tiles, pistes }) {
  const grow = (dx, dy) => [bbox[0] - dx, bbox[1] - dy, bbox[2] + dx, bbox[3] + dy];
  [N, F] = await Promise.all([loadGrid(ZN, grow(0.06, 0.05), tiles), loadGrid(ZF, grow(0.4, 0.28), tiles)]);

  // pente et orientation de chaque maille (gradient lissé)
  for (const G of [N, F]) {
    const { w, h, elev, pxM } = G;
    G.gx = new Float32Array(w * h);
    G.gy = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const yu = Math.max(0, y - 1) * w, yd = Math.min(h - 1, y + 1) * w, yy = y * w;
      for (let x = 0; x < w; x++) {
        const l = Math.max(0, x - 1), r = Math.min(w - 1, x + 1);
        G.gx[yy + x] = (elev[yu + r] + 2 * elev[yy + r] + elev[yd + r] - elev[yu + l] - 2 * elev[yy + l] - elev[yd + l]) / (8 * pxM);
        G.gy[yy + x] = (elev[yd + l] + 2 * elev[yd + x] + elev[yd + r] - elev[yu + l] - 2 * elev[yu + x] - elev[yu + r]) / (8 * pxM);
      }
    }
  }

  // points des pistes, un tous les ~30 m
  pts = [];
  for (const p of pistes) {
    let prev = null;
    p.coords.forEach((c, i) => {
      const q = { gx: lon2px(c[0], ZN) - N.x0 - 0.5, gy: lat2px(c[1], ZN) - N.y0 - 0.5, fid: p.id };
      if (prev && i < p.coords.length - 1 && Math.hypot(q.gx - prev.gx, q.gy - prev.gy) * N.pxM < 30) return;
      pts.push((prev = q));
    });
  }
  return { near: N.corners, far: F.corners };
}

function sample(G, x, y) {
  const { w, h, elev } = G;
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return NaN;
  const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, k = iy * w + ix;
  return (elev[k] * (1 - fx) + elev[k + 1] * fx) * (1 - fy) + (elev[k + w] * (1 - fx) + elev[k + w + 1] * fx) * fy;
}

function sunVec({ az, alt }) {
  const a = (az * Math.PI) / 180, e = (alt * Math.PI) / 180;
  return { dx: Math.sin(a), dy: -Math.cos(a), tan: Math.tan(e), ce: Math.cos(e), se: Math.sin(e) };
}

// Le rayon vers le soleil est-il coupé par le relief de la grille G ?
function blocked(G, x, y, z0, s, startM) {
  const { pxM, maxZ } = G, rise = pxM * s.tan;
  let k = Math.max(1, Math.ceil(startM / pxM));
  for (; k < 2000; k++) {
    const d = k * pxM;
    const z = z0 + k * rise + d * d * CURV;
    if (z > maxZ) return false;
    const t = sample(G, x + s.dx * k, y + s.dy * k);
    if (t !== t) return false; // sorti de la grille
    if (t > z) return true;
  }
  return false;
}

// position d'une maille NEAR dans la grille FAR
const farX = (x) => (x + 0.5 + N.x0) / RATIO - F.x0 - 0.5;
const farY = (y) => (y + 0.5 + N.y0) / RATIO - F.y0 - 0.5;

function lit(x, y, s) {
  const z = sample(N, x, y);
  if (z !== z) return true;
  return !blocked(N, x, y, z + BIAS, s, 0) && !blocked(F, farX(x), farY(y), z + BIAS, s, FAR_START);
}

// Force du soleil sur la pente : 0 = rasant ou dos au soleil, 1 = de face
function incidence(gx, gy, s) {
  return (s.se - s.ce * (gx * s.dx + gy * s.dy)) / Math.sqrt(1 + gx * gx + gy * gy);
}

// Altitude au-dessous de laquelle un point est à l'ombre d'un massif lointain
function farHeights(s) {
  const w = N.w / RATIO, h = N.h / RATIO, out = new Float32Array(w * h);
  const ox = N.x0 / RATIO - F.x0, oy = N.y0 / RATIO - F.y0;
  const rise = F.pxM * s.tan, k0 = Math.ceil(FAR_START / F.pxM);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let best = -1e9;
      for (let k = k0; k < 2000; k++) {
        const d = k * F.pxM, drop = k * rise + d * d * CURV;
        if (F.maxZ - drop < best) break;
        const t = sample(F, x + ox + s.dx * k, y + oy + s.dy * k);
        if (t !== t) break;
        if (t - drop > best) best = t - drop;
      }
      out[y * w + x] = best;
    }
  return { w, h, elev: out };
}

// Couleur : bleu nuit à l'ombre, puis de l'orangé (rasant) au jaune vif (de face)
function paint(rgba, k, isLit, inc) {
  if (!isLit || inc <= 0) {
    rgba[k] = 14; rgba[k + 1] = 24; rgba[k + 2] = 78; rgba[k + 3] = 145;
    return;
  }
  const t = Math.min(1, inc / 0.8);
  rgba[k] = 255;
  rgba[k + 1] = 130 + 90 * t;
  rgba[k + 2] = 30 + 40 * t;
  rgba[k + 3] = 40 + 105 * t;
}

const blobOf = async (rgba, w, h) => {
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
  return c.convertToBlob({ type: 'image/png' });
};

// Images à poser sur le relief ; fine = false pendant que l'on fait glisser l'heure
async function shade({ sun, fine }) {
  const night = sun.alt <= 0, s = sunVec(sun);
  const SN = fine ? 1 : 2, SF = fine ? 2 : 4;

  const w = N.w / SN, h = N.h / SN, near = new Uint8ClampedArray(w * h * 4);
  const H = night ? null : farHeights(s);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const gx = Math.min(N.w - 2, x * SN + (SN - 1) / 2), gy = Math.min(N.h - 2, y * SN + (SN - 1) / 2);
      const k = Math.round(gy) * N.w + Math.round(gx);
      let ok = !night, inc = 0;
      if (ok) {
        inc = incidence(N.gx[k], N.gy[k], s);
        if (inc > 0) {
          const z = sample(N, gx, gy) + BIAS;
          const hx = Math.min(H.w - 1.001, Math.max(0, (gx + 0.5) / RATIO - 0.5));
          const hy = Math.min(H.h - 1.001, Math.max(0, (gy + 0.5) / RATIO - 0.5));
          ok = z > sample(H, hx, hy) && !blocked(N, gx, gy, z, s, 0);
        }
      }
      paint(near, (y * w + x) * 4, ok, inc);
    }

  const fw = F.w / SF, fh = F.h / SF, far = new Uint8ClampedArray(fw * fh * 4);
  const hx0 = N.x0 / RATIO - F.x0, hy0 = N.y0 / RATIO - F.y0;
  const hx1 = hx0 + N.w / RATIO, hy1 = hy0 + N.h / RATIO;
  for (let y = 0; y < fh; y++)
    for (let x = 0; x < fw; x++) {
      const gx = x * SF, gy = y * SF;
      if (gx >= hx0 && gx < hx1 && gy >= hy0 && gy < hy1) continue; // zone déjà couverte par l'image fine
      const k = gy * F.w + gx;
      const inc = night ? 0 : incidence(F.gx[k], F.gy[k], s);
      paint(far, (y * fw + x) * 4, inc > 0 && !blocked(F, gx, gy, F.elev[k] + BIAS, s, 0), inc);
    }

  const [nearBlob, farBlob] = await Promise.all([blobOf(near, w, h), blobOf(far, fw, fh)]);
  const pistes = pisteSun(sun);
  return { near: nearBlob, far: farBlob, pistes: pistes.parts, share: pistes.share };
}

// Part de chaque tronçon de piste au soleil (0 à 1), et part de l'ensemble
function pisteSun(sun, only) {
  const acc = new Map(), s = sunVec(sun);
  let on = 0, n = 0;
  for (const p of pts) {
    if (only && !only.has(p.fid)) continue;
    let a = acc.get(p.fid);
    if (!a) acc.set(p.fid, (a = [0, 0]));
    a[1]++; n++;
    if (sun.alt > 0 && lit(p.gx, p.gy, s)) { a[0]++; on++; }
  }
  const parts = {};
  for (const [k, [a, b]] of acc) parts[k] = a / b;
  return { parts, share: n ? on / n : 0 };
}

// Ensoleillement d'une piste au fil de la journée
function day({ ids, suns }) {
  const only = new Set(ids);
  return suns.map((sun) => pisteSun(sun, only).share);
}

// Un point du relief : altitude, pente, orientation et soleil au fil de la journée
function point({ lng, lat, suns }) {
  const x = lon2px(lng, ZN) - N.x0 - 0.5, y = lat2px(lat, ZN) - N.y0 - 0.5;
  const z = sample(N, x, y);
  if (z !== z) return null;
  const k = Math.round(y) * N.w + Math.round(x);
  const gx = N.gx[k], gy = N.gy[k];
  return {
    z,
    slope: (Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI,
    aspect: ((Math.atan2(-gx, gy) * 180) / Math.PI + 360) % 360, // direction vers laquelle la pente descend
    inc: suns.map((sun) => {
      if (sun.alt <= 0) return 0;
      const s = sunVec(sun);
      const i = incidence(gx, gy, s);
      return i > 0 && lit(x, y, s) ? i : 0;
    }),
  };
}

// Toutes les pistes à plusieurs heures
const times = ({ suns }) => suns.map((s) => pisteSun(s).parts);

// Altitude la plus fine disponible en un point (mètres est / nord depuis l'observateur)
function ground(ox, oy, e, n) {
  const x = ox + e / N.pxM, y = oy - n / N.pxM;
  const z = sample(N, x, y);
  return z === z ? z : sample(F, farX(x), farY(y));
}

/** Ligne d'horizon vue d'un point (un angle par demi-degré) et sommets visibles. */
function horizon({ lng, lat, peaks }) {
  const ox = lon2px(lng, ZN) - N.x0 - 0.5, oy = lat2px(lat, ZN) - N.y0 - 0.5;
  const z0 = ground(ox, oy, 0, 0);
  if (z0 !== z0) return null;
  const eye = z0 + 2, MAX = 36000;
  const angle = (z, d) => (Math.atan2(z - eye - d * d * CURV, d) * 180) / Math.PI;
  const step = (d) => (d < 1500 ? 25 : d < 6000 ? 45 : 95);
  const line = new Float32Array(720), near = new Float32Array(720);
  for (let i = 0; i < 720; i++) {
    const a = (i / 2) * (Math.PI / 180), s = Math.sin(a), c = Math.cos(a);
    let best = -30, first = -30;
    for (let d = 40; d < MAX; d += step(d)) {
      const z = ground(ox, oy, s * d, c * d);
      if (z !== z) break;
      const g = angle(z, d);
      if (g > best) best = g;
      if (d < 3500 && g > first) first = g;
    }
    line[i] = best;
    near[i] = first;
  }
  const kx = Math.cos((lat * Math.PI) / 180) * 111320, out = [];
  for (const [name, x, y, z] of peaks) {
    const e = (x - lng) * kx, n = (y - lat) * 111320, d = Math.hypot(e, n);
    if (d < 250 || d > MAX) continue;
    const g = angle(z, d);
    let hid = false;
    for (let t = 40; t < d - 250; t += step(t)) {
      const q = ground(ox, oy, (e / d) * t, (n / d) * t);
      if (angle(q, t) > g + 0.25) { hid = true; break; }
    }
    if (!hid) out.push({ name, z, d, az: ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360, alt: g });
  }
  return { z: z0, line, near, peaks: out };
}

const API = { init, shade, day, point, times, horizon };
self.onmessage = async (e) => {
  const { id, type, payload } = e.data;
  try {
    self.postMessage({ id, result: await API[type](payload) });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
