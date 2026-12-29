/* Sommets : noms sur la carte et vue de l'horizon, à la boussole, au doigt ou à travers la caméra */
import { $, esc, fmtLen } from './util.js';

const DECL = 3.2; // déclinaison magnétique aux Saisies (° est)
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const wrap = (a) => ((a % 360) + 540) % 360 - 180;

export async function initSommets({ map, sun, gps }) {
  const { s: peaks } = await fetch('data/sommets.json').then((r) => r.json());
  const add = () => {
    map.addSource('peaks', { type: 'geojson', data: { type: 'FeatureCollection', features: peaks.map(([n, x, y, z]) => ({ type: 'Feature', properties: { n: `${n.split(' / ')[0]}\n${z.toLocaleString('fr-FR')} m`, z }, geometry: { type: 'Point', coordinates: [x, y] } })) } });
    map.addLayer({ id: 'peaks', type: 'symbol', source: 'peaks', minzoom: 10.5,
      layout: { 'text-field': ['concat', '▲\n', ['get', 'n']], 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 10.5, 10, 15, 13], 'text-anchor': 'bottom', 'text-line-height': 1.1, 'symbol-sort-key': ['-', 0, ['get', 'z']], 'text-padding': 8 },
      paint: { 'text-color': '#22405f', 'text-halo-color': 'rgba(255,255,255,.9)', 'text-halo-width': 1.8 } }, 'piste-labels');
  };
  map.isStyleLoaded() ? add() : map.once('load', add);
  $('#showPeaks').onchange = (e) => map.setLayoutProperty('peaks', 'visibility', e.target.checked ? 'visible' : 'none');

  const box = $('#peaks'), cv = $('#peaksView'), cx = cv.getContext('2d'), video = $('#peaksCam');
  let view = null, head = 90, tilt = 4, offset = 0, live = false, stream = null, raf = 0, fromMap = false, compass = false, smooth = null;

  async function open() {
    box.hidden = false;
    $('#peaksMsg').textContent = 'Calcul de l\'horizon…';
    askCompass();
    size();
    let p = gps.last(true);
    if (!p || p.far) p = await Promise.race([gps.locate({ quiet: true }), new Promise((r) => setTimeout(r, 6000))]);
    fromMap = !p || p.far;
    const c = map.getCenter();
    if (fromMap) { p = { lng: c.lng, lat: c.lat }; if (!compass) head = (map.getBearing() + 360) % 360; }
    try {
      view = await sun.horizon(p.lng, p.lat, peaks);
    } catch { view = null; }
    if (box.hidden) return;
    $('#peaksMsg').textContent = !view ? 'Horizon indisponible ici : place la carte sur le domaine.' : fromMap ? `Vue depuis le centre de la carte, ${Math.round(view.z)} m` : `Vue depuis ta position, ${Math.round(view.z)} m`;
    cancelAnimationFrame(raf);
    loop();
  }
  function close() {
    box.hidden = true;
    cancelAnimationFrame(raf);
    stopCam();
    removeEventListener('deviceorientation', onTurn);
    removeEventListener('deviceorientationabsolute', onTurn);
    compass = false;
  }
  /* ----- Boussole ----- */
  function askCompass() {
    const D = window.DeviceOrientationEvent;
    try {
      if (D?.requestPermission) D.requestPermission().then((r) => r === 'granted' && addEventListener('deviceorientation', onTurn)).catch(() => {});
      else addEventListener('deviceorientationabsolute', onTurn);
    } catch {}
  }
  function onTurn(e) {
    let h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null);
    if (h == null) return;
    // téléphone tenu debout : la boussole donne le haut de l'écran, qui bascule vers l'arrière au-delà de la verticale
    if (e.webkitCompassHeading == null && e.beta > 90) h += 180;
    compass = true;
    const up = Math.max(-40, Math.min(60, (e.beta ?? 90) - 90));
    h += DECL;
    smooth = smooth == null ? h : smooth + wrap(h - smooth) * 0.18;
    head = smooth;
    tilt += (up - tilt) * 0.18;
  }
  /* ----- Caméra ----- */
  async function cam() {
    if (stream) return stopCam();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = stream;
      await video.play();
      box.classList.add('cam');
      $('#peaksMsg').textContent = 'Fais glisser l\'écran si les noms sont décalés';
    } catch {
      $('#peaksMsg').textContent = 'Caméra refusée ou absente : la vue dessinée reste disponible.';
    }
  }
  function stopCam() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
    box.classList.remove('cam');
  }
  /* ----- Doigt : tourner la vue, ou la recaler quand la boussole est active ----- */
  let drag = null;
  cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const k = fov().h / cv.clientWidth, dx = (drag.x - e.clientX) * k, dy = (e.clientY - drag.y) * k;
    compass ? (offset += dx) : ((head = (head + dx + 360) % 360), (tilt = Math.max(-15, Math.min(30, tilt + dy))));
    drag = { x: e.clientX, y: e.clientY };
  });
  cv.addEventListener('pointerup', () => (drag = null));
  addEventListener('keydown', (e) => {
    if (box.hidden) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowLeft') head -= 5;
    if (e.key === 'ArrowRight') head += 5;
  });

  const fov = () => {
    const r = cv.clientWidth / cv.clientHeight;
    if (!stream) return { h: r > 1 ? 75 : 52 };
    const long = 66; // champ d'une caméra principale de téléphone, sur le grand côté
    const v = r > 1 ? (2 * Math.atan(Math.tan((long * Math.PI) / 360) / Math.max(r, 1.33)) * 180) / Math.PI : long;
    return { h: (2 * Math.atan(Math.tan((v * Math.PI) / 360) * r) * 180) / Math.PI };
  };
  function size() {
    const d = Math.min(devicePixelRatio, 2);
    cv.width = innerWidth * d;
    cv.height = innerHeight * d;
  }
  addEventListener('resize', () => box.hidden || size());

  function loop() {
    raf = requestAnimationFrame(loop);
    const W = cv.width, H = cv.height, d = W / cv.clientWidth, h = fov().h, k = W / h; // px par degré
    const mid = head + offset, y0 = H * 0.56 + tilt * k;
    const X = (az) => W / 2 + wrap(az - mid) * k, Y = (a) => y0 - a * k;
    cx.clearRect(0, 0, W, H);
    if (!view) return;
    const ridge = (arr, fill, stroke) => {
      cx.beginPath();
      const a0 = Math.floor((mid - h / 2 - 1) * 2), a1 = Math.ceil((mid + h / 2 + 1) * 2);
      for (let i = a0; i <= a1; i++) {
        const x = W / 2 + (i / 2 - mid) * k, y = Y(arr[((i % 720) + 720) % 720]);
        i === a0 ? cx.moveTo(x, y) : cx.lineTo(x, y);
      }
      if (fill) { cx.lineTo(W + 50, H); cx.lineTo(-50, H); cx.closePath(); cx.fillStyle = fill; cx.fill(); }
      if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = 2 * d; cx.stroke(); }
    };
    if (stream) ridge(view.line, null, 'rgba(255,255,255,.85)');
    else {
      const g = cx.createLinearGradient(0, Y(22), 0, Y(-8));
      g.addColorStop(0, '#f4f8fd');
      g.addColorStop(1, '#a9bdd3');
      ridge(view.line, g);
      ridge(view.near, 'rgba(62,84,104,.92)');
    }
    // étiquettes : les sommets les plus marquants d'abord, sans chevauchement
    const seen = view.peaks.map((p) => ({ ...p, x: X(p.az), y: Y(p.alt), w: p.z / 1000 + p.alt * 0.5 - p.d / 30000 })).filter((p) => p.x > -10 && p.x < W + 10).sort((a, b) => b.w - a.w);
    const cols = [];
    cx.textBaseline = 'middle';
    for (const p of seen) {
      if (cols.some((c) => Math.abs(c - p.x) < 31 * d) || cols.length > 14) continue;
      cols.push(p.x);
      const top = Math.max(H * 0.17, Math.min(p.y - 40 * d, H * 0.36));
      cx.strokeStyle = stream ? 'rgba(255,255,255,.9)' : 'rgba(20,23,27,.55)';
      cx.lineWidth = 1.2 * d;
      cx.beginPath();
      cx.moveTo(p.x, top);
      cx.lineTo(p.x, p.y);
      cx.stroke();
      cx.beginPath();
      cx.arc(p.x, p.y, 3.2 * d, 0, 7);
      cx.fillStyle = '#ffb800';
      cx.fill();
      cx.save();
      cx.translate(p.x, top - 4 * d);
      cx.rotate(-Math.PI / 3.2);
      const put = (t, y, f, a) => {
        cx.font = f;
        if (stream) { cx.lineWidth = 4 * d; cx.strokeStyle = 'rgba(10,16,26,.75)'; cx.lineJoin = 'round'; cx.strokeText(t, 0, y); }
        cx.fillStyle = stream ? '#fff' : `rgba(20,23,27,${a})`;
        cx.fillText(t, 0, y);
      };
      put(p.name.split(' / ')[0], -7 * d, `680 ${14.5 * d}px Archivo, sans-serif`, 1);
      put(`${p.z.toLocaleString('fr-FR')} m, à ${fmtLen(p.d)}`, 9 * d, `450 ${11.5 * d}px Archivo, sans-serif`, 0.75);
      cx.restore();
    }
    // rose des vents
    cx.textAlign = 'center';
    cx.font = `650 ${14 * d}px Archivo, sans-serif`;
    CARD.forEach((c, i) => {
      const x = X(i * 45);
      if (x < 0 || x > W) return;
      cx.fillStyle = stream ? '#fff' : '#fff';
      cx.fillText(c, x, H - 112 * d);
    });
    cx.textAlign = 'left';
    $('#peaksHead').textContent = `${Math.round((mid + 720) % 360)}° ${CARD[Math.round(((mid + 720) % 360) / 45) % 8]}`;
  }
  $('#peaksBtn').onclick = open;
  $('#peaksClose').onclick = close;
  $('#peaksCamBtn').onclick = cam;
  if (!navigator.mediaDevices?.getUserMedia) $('#peaksCamBtn').hidden = true;
  return { open, close, get view() { return view; }, look: (h, t = 4) => { head = h; tilt = t; } };
}
