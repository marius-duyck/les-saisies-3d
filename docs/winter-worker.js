/* Fond « Hiver » : recolore les photos aériennes d'été (prairies → neige, forêts et rochers conservés) */
const cv = new OffscreenCanvas(256, 256);
const cx = cv.getContext('2d', { willReadFrequently: true });
const stops = new Map();

// teinte finale selon la clarté de la photo : forêt profonde → sous-bois → neige
const RAMP = [[0, 38, 52, 62], [46, 62, 80, 90], [78, 138, 157, 170], [104, 214, 224, 234], [140, 242, 246, 251], [255, 255, 255, 255]];
const LUT = new Uint8ClampedArray(256 * 3);
for (let i = 0; i < 256; i++) {
  let k = 1;
  while (i > RAMP[k][0]) k++;
  const a = RAMP[k - 1], b = RAMP[k], t = (i - a[0]) / (b[0] - a[0]);
  for (let c = 0; c < 3; c++) LUT[i * 3 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * t;
}

self.onmessage = async ({ data: { id, url, cancel } }) => {
  if (cancel) return void stops.get(id)?.abort();
  const stop = new AbortController();
  stops.set(id, stop);
  let got = false;
  try {
    const r = await fetch(url, { signal: stop.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const blob = await r.blob();
    got = true;
    const src = await createImageBitmap(blob);
    cx.drawImage(src, 0, 0, 256, 256);
    src.close();
    // les photos de loin sont plus sombres : on les éclaircit pour garder la neige blanche
    const z = +(/TILEMATRIX=(\d+)/.exec(url)?.[1] ?? 14), lift = z <= 11 ? 34 : z === 12 ? 26 : z === 13 ? 12 : 0;
    const img = cx.getImageData(0, 0, 256, 256), d = img.data;
    for (let k = 0; k < d.length; k += 4) {
      // le rouge distingue bien l'herbe (clair) des sapins (sombre)
      const l = Math.min(255, d[k] * 0.62 + d[k + 1] * 0.38 + lift) | 0;
      d[k] = LUT[l * 3]; d[k + 1] = LUT[l * 3 + 1]; d[k + 2] = LUT[l * 3 + 2];
    }
    const out = await createImageBitmap(img);
    self.postMessage({ id, out }, [out]);
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e), broken: got && !stop.signal.aborted });
  }
  stops.delete(id);
};
