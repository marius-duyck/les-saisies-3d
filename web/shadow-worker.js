/* Calcul des ombres portées du relief (tâche de fond) */
const ZOOM = 12;
const TILE = 256;
let G = null; // { w, h, elev, pxM, maxZ, x0, y0 }
let pts = null; // points des pistes : { gx, gy, fid }

const lon2x = (lon) => ((lon + 180) / 360) * 2 ** ZOOM;
const lat2y = (lat) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** ZOOM;
const x2lon = (x) => (x / 2 ** ZOOM) * 360 - 180;
const y2lat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** ZOOM))) * 180) / Math.PI;

async function init({ bbox, margin, tiles, pistes }) {
  const tx0 = Math.floor(lon2x(bbox[0] - margin)), tx1 = Math.floor(lon2x(bbox[2] + margin));
  const ty0 = Math.floor(lat2y(bbox[3] + margin)), ty1 = Math.floor(lat2y(bbox[1] - margin));
  const nx = tx1 - tx0 + 1, ny = ty1 - ty0 + 1;
  const w = nx * TILE, h = ny * TILE;
  const elev = new Float32Array(w * h);
  const jobs = [];
  for (let ty = ty0; ty <= ty1; ty++)
    for (let tx = tx0; tx <= tx1; tx++)
      jobs.push(
        fetch(tiles.replace('{z}', ZOOM).replace('{x}', tx).replace('{y}', ty))
          .then((r) => r.blob())
          .then(createImageBitmap)
          .then((bmp) => {
            const c = new OffscreenCanvas(TILE, TILE).getContext('2d', { willReadFrequently: true });
            c.drawImage(bmp, 0, 0);
            const d = c.getImageData(0, 0, TILE, TILE).data;
            const ox = (tx - tx0) * TILE, oy = (ty - ty0) * TILE;
            for (let j = 0; j < TILE; j++)
              for (let i = 0; i < TILE; i++) {
                const k = (j * TILE + i) * 4;
                elev[(oy + j) * w + ox + i] = d[k] * 256 + d[k + 1] + d[k + 2] / 256 - 32768;
              }
          })
      );
  await Promise.all(jobs);
  let maxZ = -1e9;
  for (const z of elev) if (z > maxZ) maxZ = z;
  const latC = (bbox[1] + bbox[3]) / 2;
  const pxM = (40075016.686 * Math.cos((latC * Math.PI) / 180)) / (TILE * 2 ** ZOOM);
  G = { w, h, elev, pxM, maxZ, x0: tx0 * TILE, y0: ty0 * TILE };

  // Points des pistes, un tous les ~30 m
  pts = [];
  for (const p of pistes) {
    for (let i = 0; i < p.coords.length; i++) {
      const c = p.coords[i];
      const gx = lon2x(c[0]) * TILE - G.x0, gy = lat2y(c[1]) * TILE - G.y0;
      if (i > 0) {
        const prev = pts[pts.length - 1];
        if (prev && prev.fid === p.id && Math.hypot(gx - prev.gx, gy - prev.gy) * pxM < 30 && i < p.coords.length - 1) continue;
      }
      pts.push({ gx, gy, fid: p.id });
    }
  }
  return {
    corners: [
      [x2lon(tx0), y2lat(ty0)],
      [x2lon(tx1 + 1), y2lat(ty0)],
      [x2lon(tx1 + 1), y2lat(ty1 + 1)],
      [x2lon(tx0), y2lat(ty1 + 1)],
    ],
    w, h,
  };
}

function sample(x, y) {
  const { w, h, elev } = G;
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return null;
  const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy;
  const k = iy * w + ix;
  return (elev[k] * (1 - fx) + elev[k + 1] * fx) * (1 - fy) + (elev[k + w] * (1 - fx) + elev[k + w + 1] * fx) * fy;
}

// true si le point (x, y) est à l'ombre pour le soleil donné
function inShadow(x, y, dx, dy, rise) {
  const z0 = sample(x, y);
  if (z0 == null) return false;
  let z = z0 + 2;
  for (let k = 1; k < 4000; k++) {
    x += dx; y += dy; z += rise;
    if (z > G.maxZ) return false;
    const t = sample(x, y);
    if (t == null) return false;
    if (t > z) return true;
  }
  return false;
}

function sunVec(az, alt) {
  const a = (az * Math.PI) / 180;
  return { dx: Math.sin(a), dy: -Math.cos(a), rise: G.pxM * Math.tan((alt * Math.PI) / 180) };
}

// Masque d'ombre calculé un pixel sur deux (image deux fois plus petite que la grille)
function shade({ az, alt }) {
  const S = 2;
  const w = Math.floor(G.w / S), h = Math.floor(G.h / S);
  const rgba = new Uint8ClampedArray(w * h * 4);
  if (alt <= 0) {
    for (let i = 0; i < w * h; i++) { rgba[i * 4] = 10; rgba[i * 4 + 1] = 16; rgba[i * 4 + 2] = 40; rgba[i * 4 + 3] = 150; }
  } else {
    const { dx, dy, rise } = sunVec(az, alt);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (inShadow(x * S + 0.5, y * S + 0.5, dx, dy, rise)) {
          const k = (y * w + x) * 4;
          rgba[k] = 12; rgba[k + 1] = 22; rgba[k + 2] = 60; rgba[k + 3] = 125;
        }
  }
  return { rgba, w, h, pistes: pisteSun(az, alt) };
}

// Part de chaque tronçon de piste au soleil (0 à 1)
function pisteSun(az, alt, only) {
  const acc = new Map();
  const v = alt > 0 ? sunVec(az, alt) : null;
  for (const p of pts) {
    if (only && !only.has(p.fid)) continue;
    let a = acc.get(p.fid);
    if (!a) acc.set(p.fid, (a = [0, 0]));
    a[1]++;
    if (v && !inShadow(p.gx, p.gy, v.dx, v.dy, v.rise)) a[0]++;
  }
  const out = {};
  for (const [k, [s, n]] of acc) out[k] = s / n;
  return out;
}

// Ensoleillement d'un ensemble de tronçons au fil de la journée
function day({ ids, suns }) {
  const only = new Set(ids);
  return suns.map(({ az, alt }) => {
    const r = pisteSun(az, alt, only);
    const vals = Object.values(r);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  });
}

self.onmessage = async (e) => {
  const { id, type, payload } = e.data;
  try {
    let result, transfer = [];
    if (type === 'init') result = await init(payload);
    else if (type === 'shade') {
      result = shade(payload);
      transfer = [result.rgba.buffer];
    } else if (type === 'day') result = day(payload);
    self.postMessage({ id, result }, transfer);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
