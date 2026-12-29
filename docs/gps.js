/* Ma position sur les pistes : repère, suivi, piste la plus proche, itinéraire d'ici */
import { $, esc, fmtLen, hav, DIFF } from './util.js';

const FAR = 1500; // m : au-delà, on considère qu'on n'est pas sur le domaine

export function initGps({ map, pistes, lifts, route, showTab, isPhone, onFix }) {
  let watch = null, follow = false, last = null, heading = null, first = false;

  const el = document.createElement('div');
  el.className = 'gps-dot';
  el.innerHTML = '<i></i>';
  const marker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });

  // sommets de tous les tracés, pour retrouver la piste ou la remontée la plus proche
  const segs = [];
  for (const f of pistes.features) {
    if (f.geometry.type !== 'LineString') continue;
    const c = f.geometry.coordinates;
    for (let i = 1; i < c.length; i++) segs.push([c[i - 1], c[i], f.properties]);
  }
  for (const f of lifts.features) {
    const c = f.geometry.coordinates;
    for (let i = 1; i < c.length; i++) segs.push([c[i - 1], c[i], f.properties]);
  }
  function nearest(lng, lat) {
    const kx = Math.cos((lat * Math.PI) / 180);
    let best = null, bd = Infinity, named = null, nd = Infinity;
    for (const [a, b, p] of segs) {
      const ax = (a[0] - lng) * kx, ay = a[1] - lat, dx = (b[0] - a[0]) * kx, dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const x = ax + t * dx, y = ay + t * dy, d = x * x + y * y;
      if (p.name && d < nd) { nd = d; named = p; }
      if (d < bd) {
        bd = d;
        best = { p, pt: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], z: a[2] + ((b[2] ?? a[2]) - a[2]) * t };
      }
    }
    return { ...best, d: hav([lng, lat], best.pt), named: Math.sqrt(nd) * 111320 < 90 ? named : null };
  }

  function chip(html, action = false) {
    $('#gpsChip').hidden = !html;
    if (!html) return;
    $('#gpsTxt').innerHTML = html;
    $('#gpsRoute').hidden = !action;
  }

  function setState() {
    const b = $('#gpsBtn');
    b.classList.toggle('on', watch != null);
    b.classList.toggle('follow', follow);
    b.setAttribute('aria-pressed', watch != null);
  }

  function center() {
    const c = { center: [last.lng, last.lat], duration: 700, essential: true };
    if (first) Object.assign(c, { zoom: Math.max(map.getZoom(), 15), pitch: 55, duration: 1600 });
    first = false;
    map.easeTo(c);
    recheck();
  }

  // le relief se charge parfois après le mouvement et décale le repère : on recentre une fois la carte prête
  let checking = false, tries = 0;
  function recheck() {
    if (checking) return;
    checking = true;
    map.once('idle', () => {
      checking = false;
      if (!follow || !last) return;
      const p = map.project([last.lng, last.lat]), box = map.getContainer();
      const off = Math.hypot(p.x - box.clientWidth / 2, p.y - box.clientHeight / 2);
      if (off < 25 || tries >= 4) return void (tries = 0);
      tries++;
      map.jumpTo({ center: [last.lng, last.lat] }); // reprend l'altitude réelle du relief
      recheck();
    });
  }

  function onPos({ coords }) {
    const lng = coords.longitude, lat = coords.latitude;
    const n = nearest(lng, lat);
    last = { lng, lat, z: n.d < 400 ? n.z : coords.altitude, acc: coords.accuracy, t: Date.now(), far: n.d > FAR };
    problem = '';
    for (const f of waiting.splice(0)) f(last);
    if (!last.far && coords.accuracy < 60) onFix?.({ lng, lat, z: coords.altitude ?? last.z, onLift: n.p.kind === 'remontee' && n.d < 15 });
    marker.setLngLat([lng, lat]).addTo(map);
    if (coords.heading != null && !Number.isNaN(coords.heading) && coords.speed > 1.5) heading = coords.heading;
    el.classList.toggle('dir', heading != null);
    if (heading != null) marker.setRotation(heading);

    if (n.d > FAR) {
      if (follow) { follow = false; setState(); }
      return chip(`Tu es à ${fmtLen(n.d)} du domaine. Le suivi démarrera une fois sur place.`);
    }
    const p = n.p;
    const near = n.d < Math.max(35, Math.min(coords.accuracy || 0, 80));
    const what = p.kind === 'remontee'
      ? `<b>${esc(`${p.liftLabel} ${p.name}`)}</b>`
      : `<span class="dot" style="--c:${(DIFF[p.difficulty] || DIFF.inconnue).css}"></span><b>${esc(p.name || 'Liaison sans nom')}</b>`;
    const extra = [];
    if (!p.name && n.named) extra.push('près de ' + esc(n.named.name));
    if (!near) extra.push('à ' + fmtLen(n.d));
    if (last.z != null) extra.push(Math.round(last.z).toLocaleString('fr-FR') + ' m');
    if (coords.speed > 1) extra.push(Math.round(coords.speed * 3.6) + ' km/h');
    if (coords.accuracy > 60) extra.push(`précision ${Math.round(coords.accuracy)} m`);
    chip(`${what}<small>${extra.join(' · ')}</small>`, true);
    if (follow) center();
  }

  let problem = '';
  const waiting = [];
  function onErr(e) {
    if (e.code === 1) {
      problem = 'Position refusée : autorise la localisation pour ce site.';
      for (const f of waiting.splice(0)) f(null);
      stop();
      chip("Position refusée. Autorise la localisation pour ce site dans les réglages du téléphone, puis réessaie.");
    } else if (!last) chip('Recherche du signal GPS…');
  }

  function onCompass(e) {
    const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null);
    if (h == null) return;
    heading = (h + (screen.orientation?.angle || 0)) % 360;
    el.classList.add('dir');
    marker.setRotation(heading);
  }

  function start(quiet) {
    if (!navigator.geolocation || !window.isSecureContext) return chip("La position n'est pas disponible dans ce navigateur.");
    follow = first = quiet !== true;
    chip('Recherche du signal GPS…');
    watch = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    // boussole : l'iPhone demande une autorisation, à demander au moment du toucher
    try {
      const D = window.DeviceOrientationEvent;
      if (D?.requestPermission) D.requestPermission().then((r) => r === 'granted' && addEventListener('deviceorientation', onCompass)).catch(() => {});
      else addEventListener('deviceorientationabsolute', onCompass);
    } catch {}
    setState();
  }
  function stop() {
    if (watch != null) navigator.geolocation.clearWatch(watch);
    removeEventListener('deviceorientation', onCompass);
    removeEventListener('deviceorientationabsolute', onCompass);
    watch = last = heading = null;
    follow = false;
    marker.remove();
    chip('');
    setState();
  }

  // 1er appui : me suivre ; après avoir bougé la carte : recentrer ; sinon : arrêter
  $('#gpsBtn').onclick = () => {
    if (watch == null) return start();
    if (follow || !last) return stop();
    follow = true;
    setState();
    center();
  };
  map.on('dragstart', () => {
    if (!follow) return;
    follow = false;
    setState();
  });
  $('#gpsClose').onclick = () => (watch != null ? stop() : chip(''));
  $('#gpsRoute').onclick = () => {
    if (!last) return;
    showTab('route');
    if (!route.setFromPosition(last.lng, last.lat)) return;
    if (!route.state.to && !isPhone()) $('#rTo').focus();
  };

  /** Position actuelle ; allume le GPS si besoin. quiet : sans déplacer la carte. */
  function locate({ quiet = false } = {}) {
    if (last && Date.now() - last.t < 60000) return Promise.resolve(last.far && !quiet ? tooFar() : last);
    if (watch == null) start(quiet);
    if (watch == null) return Promise.resolve(null);
    return new Promise((res) => {
      waiting.push((p) => res(p && p.far && !quiet ? tooFar() : p));
      setTimeout(() => res(last), 25000);
    });
  }
  const tooFar = () => null; // le bandeau GPS explique déjà que l'on n'est pas sur le domaine

  return { locate, last: (any) => (last && (any || !last.far) ? last : null), nearest, problem: () => problem };
}
