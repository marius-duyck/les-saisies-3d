/* Film 3D d'une journée : la caméra suit la trace, avec vitesse, altitude et nom des pistes ; export vidéo */
import { ico, $, fmtLen, hav } from './util.js';

const INTRO = 2.6, OUTRO = 4.5; // s
const YELLOW = '#ffb800';

export function initFilm({ map, gpx }) {
  let run = null;
  const hud = $('#filmHud'), cx = hud.getContext('2d');

  map.on('load', addTrail);
  if (map.isStyleLoaded()) addTrail();
  function addTrail() {
    if (map.getSource('film')) return;
    map.addSource('film', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const w = (a, b) => ['interpolate', ['linear'], ['zoom'], 11, a, 16, b];
    const layout = { 'line-join': 'round', 'line-cap': 'round' };
    map.addLayer({ id: 'film-case', type: 'line', source: 'film', layout, paint: { 'line-color': '#14171b', 'line-width': w(6, 14) } });
    map.addLayer({ id: 'film-line', type: 'line', source: 'film', layout, paint: { 'line-color': YELLOW, 'line-width': w(3, 8) } });
  }

  // Le temps du film : les descentes durent, les remontées et les pauses défilent
  function timeline(A) {
    const n = A.n, w = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const d = hav([A.pts[i - 1].lon, A.pts[i - 1].lat], [A.pts[i].lon, A.pts[i].lat]);
      const dt = A.timed ? Math.min(60, (A.pts[i].t - A.pts[i - 1].t) / 1000) : d / 8;
      const still = A.timed && d / Math.max(dt, 0.5) < 0.7;
      w[i] = w[i - 1] + dt * (still ? 0.03 : A.inRide[i] ? 0.3 : 1);
    }
    const len = Math.max(25, Math.min(100, 12 + A.runs.length * 8));
    for (let i = 0; i < n; i++) w[i] = (w[i] / (w[n - 1] || 1)) * len;
    return { w, len };
  }
  function chapters(A) {
    return [
      ...A.rides.map((r) => ({ s: r.start, e: r.end, a: r.known ? r.label : 'Remontée', b: r.name || '' })),
      ...A.runs.map((r, i) => ({ s: r.start, e: r.end, a: `Descente ${i + 1}`, b: r.pistes.map((p) => p.name).slice(0, 2).join(', '), run: true })),
    ].sort((a, b) => a.s - b.s);
  }

  function start(record) {
    const A = gpx.get();
    if (!A || run) return;
    const { w, len } = timeline(A), ch = chapters(A);
    const P = A.pts.map((p) => [p.lon, p.lat]);
    // altitude lissée et cap lissé sur la trace
    const at = (t) => {
      let lo = 0, hi = A.n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; w[m] <= t ? (lo = m) : (hi = m); }
      const k = Math.max(0, Math.min(1, (t - w[lo]) / (w[hi] - w[lo] || 1)));
      return { i: lo, x: P[lo][0] + (P[hi][0] - P[lo][0]) * k, y: P[lo][1] + (P[hi][1] - P[lo][1]) * k, z: A.zs[lo] + (A.zs[hi] - A.zs[lo]) * k };
    };
    const cap = (a, b) => (Math.atan2((b.x - a.x) * 0.697, b.y - a.y) * 180) / Math.PI;
    const exag = Number($('#exag').value);
    const first = at(0);
    let bearing = cap(first, at(3)), last = performance.now(), t = -INTRO, raf = 0, lastTrail = 0, speed = 0, zoom = 14.6;
    document.body.classList.add('filming');
    document.activeElement?.blur();
    $('#film').hidden = false;
    $('#filmDone').hidden = true;
    $('#filmPause').innerHTML = ico('pause');
    for (const l of ['gpx-casing', 'gpx-ski', 'gpx-lift']) map.getLayer(l) && map.setLayoutProperty(l, 'visibility', 'none');
    map.stop();

    let rec = null;
    run = { paused: false, stop };
    const size = () => {
      const c = map.getCanvas();
      hud.width = c.width;
      hud.height = c.height;
    };
    size();
    map.on('resize', size);

    const frame = (now) => {
      if (!run) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!run.paused) t += dt;
      const p = at(Math.max(0, Math.min(len, t)));
      const ahead = at(Math.min(len, Math.max(0, t) + 1.6));
      const lift = A.inRide[p.i];
      if (Math.hypot(ahead.x - p.x, ahead.y - p.y) > 0.0002) bearing += ((((cap(p, ahead) - bearing) % 360) + 540) % 360 - 180) * Math.min(1, dt * 1.1);
      zoom += ((lift ? 14.3 : 15) - zoom) * Math.min(1, dt * 0.9);
      speed += ((A.timed ? A.speeds[p.i] : 0) - speed) * Math.min(1, dt * 4);
      map.jumpTo({ center: [p.x, p.y], elevation: p.z * exag, bearing, pitch: 64, zoom });
      if (now - lastTrail > 120) {
        lastTrail = now;
        const coords = P.slice(0, p.i + 1).filter((_, k) => k % 2 === 0 || k === p.i);
        coords.push([p.x, p.y]);
        map.getSource('film').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords.length > 1 ? coords : [[p.x, p.y], [p.x, p.y]] } });
      }
      const c = ch.find((q) => q.s <= p.i && p.i <= q.e);
      draw(A, { t, len, p, c, speed, lift });
      $('#filmProg').style.width = Math.max(0, Math.min(1, t / len)) * 100 + '%';
      if (t < len + OUTRO) raf = requestAnimationFrame(frame);
      else finish();
    };

    function finish() {
      if (rec) rec.stop();
      else stop();
    }
    function stop() {
      cancelAnimationFrame(raf);
      if (!run) return;
      run = null;
      rec?.cancel();
      map.off('resize', size);
      map.getSource('film').setData({ type: 'FeatureCollection', features: [] });
      for (const l of ['gpx-casing', 'gpx-ski', 'gpx-lift']) map.getLayer(l) && map.setLayoutProperty(l, 'visibility', 'visible');
      document.body.classList.remove('filming');
      if ($('#filmDone').hidden) $('#film').hidden = true;
      cx.clearRect(0, 0, hud.width, hud.height);
    }
    map.jumpTo({ center: [first.x, first.y], elevation: first.z * exag, bearing, pitch: 64, zoom });
    $('#filmProg').style.width = 0;
    Promise.race([new Promise((ok) => map.once('idle', ok)), new Promise((ok) => setTimeout(ok, 7000))]).then(() => {
      if (!run) return;
      last = performance.now();
      if (record) rec = recorder();
      raf = requestAnimationFrame(frame);
    });
  }

  /* ----- Titres et compteurs ----- */
  function draw(A, { t, len, p, c, speed }) {
    const W = hud.width, H = hud.height, u = Math.min(W, H * 0.62) / 390;
    cx.clearRect(0, 0, W, H);
    const font = (px, w = 700, s = 'expanded') => { cx.font = `${w} ${px * u}px Archivo, sans-serif`; cx.fontStretch = s; };
    const text = (s, x, y, color = '#fff') => { cx.fillStyle = color; cx.fillText(s, x, y); };
    const shade = (y0, y1, a0, a1) => {
      const g = cx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, `rgba(10,16,26,${a0})`);
      g.addColorStop(1, `rgba(10,16,26,${a1})`);
      cx.fillStyle = g;
      cx.fillRect(0, Math.min(y0, y1), W, Math.abs(y1 - y0));
    };
    const M = 24 * u;
    cx.textBaseline = 'alphabetic';
    cx.textAlign = 'left';
    const total = A.total;

    if (t < 0 || t > len) {
      const out = t > len, a = out ? Math.min(1, (t - len) / 0.8) : Math.min(1, -t / 0.8);
      cx.globalAlpha = a;
      cx.fillStyle = 'rgba(10,16,26,.55)';
      cx.fillRect(0, 0, W, H);
      if (!out) {
        font(42, 780);
        wrap(A.name || 'Ma journée', M, H * 0.44, W - 2 * M, 46 * u);
        font(17, 500, 'normal');
        text(A.timed ? new Date(A.pts[0].t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Espace Diamant', M, H * 0.44 - 56 * u, YELLOW);
      } else {
        const rows = [[A.runs.length, 'descentes'], [Math.round(total.down).toLocaleString('fr-FR') + ' m', 'de dénivelé'], [fmtLen(total.skiDist), 'à ski'], ...(A.timed ? [[Math.round(total.vmax) + ' km/h', 'vitesse max']] : [])];
        rows.forEach(([v, l], i) => {
          const y = H * 0.34 + i * 78 * u;
          font(40, 780);
          text(String(v), M, y);
          font(16, 500, 'normal');
          text(l, M, y + 23 * u, YELLOW);
        });
      }
      cx.globalAlpha = 1;
    } else {
      shade(H, H - 210 * u, 0.72, 0);
      const q = map.project([p.x, p.y]), r = W / map.getContainer().clientWidth;
      cx.beginPath();
      cx.arc(q.x * r, q.y * r, 9 * u, 0, 7);
      cx.fillStyle = YELLOW;
      cx.fill();
      cx.lineWidth = 3.5 * u;
      cx.strokeStyle = '#fff';
      cx.stroke();
      const y = H - 74 * u;
      if (c) {
        font(15, 560, 'normal');
        text(c.a, M, y - 62 * u, YELLOW);
        if (c.b) { font(25, 740); text(fit(c.b, W - 2 * M), M, y - 34 * u); }
      }
      if (A.timed) {
        font(44, 780);
        const v = String(Math.round(speed));
        text(v, M, y + 14 * u);
        const x = M + cx.measureText(v).width;
        font(15, 560, 'normal');
        text(' km/h', x, y + 14 * u);
      }
      cx.textAlign = 'right';
      font(20, 680);
      text(Math.round(p.z).toLocaleString('fr-FR') + ' m', W - M, y - 2 * u);
      font(14, 500, 'normal');
      if (A.timed) text(new Date(A.pts[p.i].t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), W - M, y + 17 * u);
      cx.textAlign = 'left';
    }
    font(9.5, 450, 'normal');
    text('© IGN, OpenStreetMap, OpenSkiMap · Les Saisies 3D', M, H - 14 * u, 'rgba(255,255,255,.75)');
  }
  const fit = (s, w) => { while (cx.measureText(s).width > w && s.length > 4) s = s.slice(0, -2).trimEnd() + '…'; return s; };
  function wrap(s, x, y, w, lh) {
    let l = '';
    for (const word of s.split(' ')) {
      if (cx.measureText(l + word).width > w && l) { cx.fillStyle = '#fff'; cx.fillText(l, x, y); y += lh; l = ''; }
      l += word + ' ';
    }
    cx.fillStyle = '#fff';
    cx.fillText(l, x, y);
  }

  /* ----- Enregistrement : carte et titres réunis sur une même image ----- */
  const type = () => ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => window.MediaRecorder?.isTypeSupported(m));
  const canRecord = () => !!type() && !!HTMLCanvasElement.prototype.captureStream;
  function recorder() {
    const src = map.getCanvas(), k = Math.min(1, 1920 / Math.max(src.width, src.height));
    const out = document.createElement('canvas');
    out.width = Math.round((src.width * k) / 2) * 2;
    out.height = Math.round((src.height * k) / 2) * 2;
    const ox = out.getContext('2d');
    const paint = () => {
      ox.drawImage(src, 0, 0, out.width, out.height);
      ox.drawImage(hud, 0, 0, out.width, out.height);
    };
    map.on('render', paint); // l'image 3D n'est lisible qu'à cet instant
    const m = new MediaRecorder(out.captureStream(30), { mimeType: type(), videoBitsPerSecond: 9e6 });
    const chunks = [];
    let keep = true;
    m.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    m.onstop = () => {
      map.off('render', paint);
      if (keep && chunks.length) deliver(new Blob(chunks, { type: m.mimeType }));
    };
    m.start(1000);
    return { stop() { m.stop(); setTimeout(() => run?.stop(), 50); }, cancel() { if (m.state !== 'inactive') { keep = false; m.stop(); } } };
  }
  function deliver(blob) {
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const file = new File([blob], `ma-journee-aux-saisies.${ext}`, { type: blob.type.split(';')[0] });
    const url = URL.createObjectURL(blob);
    $('#film').hidden = false;
    $('#filmDone').hidden = false;
    $('#filmVideo').src = url;
    $('#filmSize').textContent = `${(blob.size / 1e6).toFixed(0)} Mo, format ${ext}`;
    $('#filmSave').onclick = async () => {
      if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: 'Ma journée aux Saisies' }).catch(() => {});
      Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
    };
    film.lastBlob = blob;
  }
  $('#filmStop').onclick = () => run?.stop();
  $('#filmPause').onclick = () => {
    if (!run) return;
    run.paused = !run.paused;
    $('#filmPause').innerHTML = ico(run.paused ? 'play' : 'pause');
  };
  $('#filmClose').onclick = () => {
    $('#film').hidden = true;
    $('#filmDone').hidden = true;
    $('#filmVideo').removeAttribute('src');
  };
  const film = { start, canRecord, running: () => !!run };
  return film;
}
