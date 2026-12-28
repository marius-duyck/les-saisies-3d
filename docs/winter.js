/* Branche le fond « Hiver » sur MapLibre : winter://<adresse de la photo IGN> */
/** onFail : appelé une fois si l'appareil ne sait pas recolorer les photos */
export function initWinter(onFail) {
  let w = null, n = 0;
  const jobs = new Map();
  let bad = 0;
  const broken = () => ++bad === 3 && onFail();
  const worker = () => {
    if (w) return w;
    w = new Worker('winter-worker.js');
    w.onmessage = ({ data: { id, out, error, broken: b } }) => {
      if (b) broken();
      const j = jobs.get(id);
      jobs.delete(id);
      if (!j) return void out?.close();
      error ? j.rej(new Error(error)) : j.res({ data: out });
    };
    w.onerror = () => { bad = 2; broken(); };
    return w;
  };
  maplibregl.addProtocol('winter', (req, ctrl) => new Promise((res, rej) => {
    const id = ++n;
    jobs.set(id, { res, rej });
    ctrl.signal.addEventListener('abort', () => {
      worker().postMessage({ id, cancel: true });
      jobs.delete(id);
      rej(new DOMException('annulé', 'AbortError'));
    });
    worker().postMessage({ id, url: req.url.replace('winter://', 'https://') });
  }));
}
export const winterSupported = typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function';
