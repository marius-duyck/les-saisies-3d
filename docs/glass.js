/* Verre liquide : lentille qui déforme la carte au bord des petits éléments.
   La déformation (filtre SVG appliqué à l'arrière-plan) n'existe que dans les navigateurs Chromium ;
   ailleurs, dont l'iPhone, le verre garde le flou lumineux et les reflets définis dans style.css. */
const NS = 'http://www.w3.org/2000/svg';
const EDGE = 16; // largeur du bord bombé (px)
const PULL = 26; // déformation maximale (px)

// Carte de déplacement d'un rectangle arrondi : rouge = horizontal, vert = vertical
function lensMap(w, h, r) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const cx = c.getContext('2d'), img = cx.createImageData(w, h), d = img.data;
  const edge = Math.min(EDGE, w / 2, h / 2);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // distance signée au bord, et direction vers l'extérieur
      const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy);
      const depth = r - (len + Math.min(Math.max(qx, qy), 0));
      let nx = 0, ny = 0;
      if (len > 0) { nx = (ox / len) * Math.sign(px); ny = (oy / len) * Math.sign(py); }
      else if (qx > qy) nx = Math.sign(px);
      else ny = Math.sign(py);
      const t = Math.max(0, 1 - Math.max(0, depth) / edge);
      const f = t * t; // plus fort tout au bord, comme une goutte
      const k = (y * w + x) * 4;
      d[k] = 128 - nx * f * 127;
      d[k + 1] = 128 - ny * f * 127;
      d[k + 2] = 128;
      d[k + 3] = 255;
    }
  cx.putImageData(img, 0, 0);
  return c.toDataURL();
}

export function initGlass(map) {
  // les reflets tournent avec la carte
  const root = document.documentElement;
  map.on('rotate', () => root.style.setProperty('--light', (map.getBearing() * 0.8).toFixed(0) + 'deg'));

  // appareil trop lent : on garde les reflets mais on retire le flou, le plus coûteux
  let slow = 0;
  map.on('movestart', () => {
    if (root.classList.contains('lite')) return;
    const t0 = performance.now();
    let n = 0;
    const tick = () => {
      n++;
      const dt = performance.now() - t0;
      if (map.isMoving() && dt < 4000) return void requestAnimationFrame(tick);
      if (dt < 700 || document.hidden) return; // trop court pour juger
      slow = (n / dt) * 1000 < 28 ? slow + 1 : 0;
      if (slow >= 4) root.classList.add('lite');
    };
    requestAnimationFrame(tick);
  });

  const chromium = navigator.userAgentData?.brands?.some((b) => b.brand === 'Chromium');
  const calm = matchMedia('(prefers-reduced-transparency: reduce)').matches;
  if (!chromium || calm || !matchMedia('(pointer: fine)').matches) return;

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', 0);
  svg.setAttribute('height', 0);
  svg.style.position = 'absolute';
  document.body.append(svg);
  let n = 0;
  for (const el of document.querySelectorAll('[data-lens]')) {
    const id = 'lens-' + n++;
    svg.insertAdjacentHTML('beforeend', `<filter id="${id}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="0" y="0"><feImage preserveAspectRatio="none" x="0" y="0" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="${PULL * 2}" xChannelSelector="R" yChannelSelector="G"/></filter>`);
    const f = svg.lastElementChild, im = f.firstElementChild;
    let last = '';
    new ResizeObserver(() => {
      const w = el.offsetWidth, h = el.offsetHeight;
      const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
      const key = [w, h, r].join();
      if (!w || !h || key === last) return;
      last = key;
      for (const e of [f, im]) { e.setAttribute('width', w); e.setAttribute('height', h); }
      im.setAttribute('href', lensMap(w, h, r));
      el.style.setProperty('--lens', `url(#${id})`);
    }).observe(el);
  }
}
