/* Rentrer : trajet jusqu'au point de départ et heure limite pour y arriver avant les fermetures */
import { ico, $, esc, fmtDur } from './util.js';
import { latestDeparture, shortestPath, nearestNode } from './routing.js';
import { parisNow, hhmm } from './live.js';

const KEY = 'retour-v1';
const DEFAULT = { lng: 6.54623, lat: 45.75351, name: 'Bas de Franck Piccard (Skimium)' };
const MARGIN = 15; // min de sécurité avant la vraie limite

export function initRetour({ map, lifts, groups, live, route, gps, showTab }) {
  const G = route.graph;
  const names = new Map([...groups].map(([g, f]) => [g, f[0].properties.name]));
  let home = DEFAULT, alertOn = true, warned = 0;
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s) ({ home = DEFAULT, alertOn = true } = s);
    if (home.name === 'Télésiège de la Légette' && home.lng === 6.54457) home = DEFAULT; // ancien point par défaut
  } catch {}
  const save = () => localStorage.setItem(KEY, JSON.stringify({ home: home === DEFAULT ? undefined : home, alertOn }));

  const el = document.createElement('div');
  el.className = 'home-pin';
  el.innerHTML = ico('car');
  const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([home.lng, home.lat]).addTo(map);
  const homeNode = () => nearestNode(G, [home.lng, home.lat], 600);

  /** Calcule le retour depuis un point : trajet maintenant, et dernier départ possible. */
  function plan(pos) {
    const from = nearestNode(G, [pos.lng, pos.lat], 600), to = homeNode();
    if (from < 0 || to < 0) return { error: from < 0 ? 'Tu es à plus de 600 m des pistes.' : 'Le point de retour est trop loin des pistes.' };
    const closing = live.closing(), now = parisNow().min * 60;
    const avoid = live.usable() ? live.shut() : null;
    if (from === to) return { from, to, here: true };
    const day = now > 8 * 3600 && now < closing.end; // hors des heures d'ouverture, on raisonne sur une journée type
    const t0 = day ? now : 9.5 * 3600;
    const last = latestDeparture(G, from, to, t0, { closing, avoid });
    const path = shortestPath(G, from, to, { avoid, ...(day ? { closing, t0 } : {}) });
    if (!last || !path) {
      const open = shortestPath(G, from, to, { avoid }), usual = open || shortestPath(G, from, to);
      const shut = open || !usual ? [] : [...new Set(usual.filter((e) => (e.kind === 'lift' ? avoid.lifts.has(e.li) : e.kind === 'piste' && avoid.groups.has(e.group)))
        .map((e) => (e.kind === 'lift' ? lifts.features[e.li].properties.name : names.get(e.group))).filter(Boolean).flatMap((n) => n.split(', ')))];
      return { from, to, late: day && !!open, blocked: !open && !!usual, shut, path: usual };
    }
    // la remontée qui fixe la limite : celle où il reste le moins de marge au dernier départ
    let t = last.at, tight = null;
    for (const e of last.path) {
      if (e.kind === 'lift') {
        const slack = closing.lifts.get(e.li) - t;
        if (!tight || slack < tight.slack) tight = { slack, li: e.li, close: closing.lifts.get(e.li) };
      }
      t += e.cost;
    }
    return { from, to, path, last: last.at / 60, tight, day, today: closing.today };
  }

  function text(p) {
    if (p.error) return p.error;
    if (p.here) return 'Tu es arrivé à ton point de retour.';
    if (p.late) return "D'après les horaires, il est trop tard pour rentrer à skis par les remontées. Renseigne-toi auprès des pisteurs ou prends une navette.";
    if (p.blocked) return `En ce moment, impossible de rentrer à skis avec ce qui est ouvert${p.shut.length ? `. Fermé sur le trajet habituel : ${p.shut.slice(0, 4).join(', ')}` : ''}. Demande aux pisteurs ou prends une navette.`;
    if (!p.last) return 'Aucun trajet à skis entre ici et ton point de retour.';
    const lift = p.tight && lifts.features[p.tight.li].properties;
    return `Pars au plus tard à ${hhmm(p.last - MARGIN)}${lift ? `, le ${lift.liftLabel.toLowerCase()} ${lift.name} ferme à ${hhmm(p.tight.close / 60)}` : ', aucune remontée à prendre'}.${p.today ? '' : ' Calculé avec des horaires habituels, à vérifier sur place.'}`;
  }

  async function go() {
    const pos = await gps.locate();
    if (!pos) return;
    const p = plan(pos);
    showTab('route');
    if (!p.path) return route.message(text(p));
    route.showPath({ path: p.path, from: p.from, to: p.to, fromLabel: 'Ma position', toLabel: home.name, note: p.last ? text(p) : '', warn: p.last ? [] : [text(p)] });
  }
  $('#homeBtn').onclick = go;
  $('#homeGo').onclick = go;

  /* ----- Alerte ----- */
  function check() {
    const pos = gps.last();
    const bar = $('#lateBar');
    if (!alertOn || !pos) return void (bar.hidden = true);
    const p = plan(pos);
    const stuck = p.blocked && parisNow().min >= 13 * 60 && parisNow().min < 18 * 60;
    if (!p.day && !p.late && !stuck) return void (bar.hidden = true);
    const left = p.late || stuck ? -1 : p.last - MARGIN - parisNow().min;
    if (p.here || p.error || left > 45) return void (bar.hidden = true);
    $('#lateTxt').innerHTML = stuck ? '<b>Retour bloqué</b><small>Pistes ou remontées fermées sur le trajet</small>' : p.late ? '<b>Retour compromis</b><small>Les remontées nécessaires sont fermées</small>'
      : `<b>${left > 0 ? `Rentre avant ${hhmm(p.last - MARGIN)}` : 'Rentre maintenant'}</b><small>${p.path ? `Trajet : ${fmtDur(p.path.reduce((a, e) => a + e.cost, 0))}` : left > 0 ? `il reste ${Math.round(left)} min` : 'dernier moment'}</small>`;
    bar.hidden = false;
    bar.classList.toggle('urgent', left <= 15);
    const level = left <= 0 ? 3 : left <= 15 ? 2 : 1;
    if (level > warned) {
      warned = level;
      navigator.vibrate?.(level > 1 ? [300, 150, 300, 150, 300] : 300);
      if (window.Notification?.permission === 'granted') navigator.serviceWorker?.getRegistration().then((r) => r?.showNotification('Pense à rentrer', { body: text(p), tag: 'retour', icon: 'icons/icon-192.png' })).catch(() => {});
    }
  }
  $('#lateGo').onclick = go;
  $('#lateClose').onclick = () => {
    $('#lateBar').hidden = true;
    alertOn = false; // jusqu'au prochain lancement
  };
  setInterval(check, 30000);
  live.onUpdate(check);

  /* ----- Réglages ----- */
  function renderHome() {
    $('#homeName').textContent = home.name;
    $('#homeAlert').checked = alertOn;
    marker.setLngLat([home.lng, home.lat]);
    // aperçu : limite depuis les principaux sommets, utile le matin pour s'organiser
    const tops = ['Bellasta', 'Bisanne', 'Mont Rond', 'Crêt du Midi', 'Lachat', 'Covetan'].map((n) => lifts.features.find((f) => f.properties.name === n)).filter(Boolean);
    $('#homeTable').innerHTML = tops.map((f) => {
      const c = f.geometry.coordinates.at(-1), p = plan({ lng: c[0], lat: c[1] });
      return `<div><dt>Du sommet ${esc(f.properties.name)}</dt><dd>${p.last ? hhmm(p.last - MARGIN) : p.here ? 'sur place' : p.late ? 'trop tard' : 'fermé'}</dd></div>`;
    }).join('');
  }
  $('#homeAlert').onchange = (e) => {
    alertOn = e.target.checked;
    save();
    if (alertOn && window.Notification?.permission === 'default') Notification.requestPermission().catch(() => {});
    check();
  };
  let picking = false;
  $('#homePick').onclick = () => {
    picking = true;
    $('#pickBanner').hidden = false;
    $('#pickBanner').textContent = 'Touche la carte à ton point de retour';
  };
  function handleMapClick(e) {
    if (!picking) return false;
    picking = false;
    $('#pickBanner').hidden = true;
    if (nearestNode(G, [e.lngLat.lng, e.lngLat.lat], 600) < 0) {
      $('#homeName').textContent = 'Trop loin des pistes, choisis un point plus proche';
      return true;
    }
    let best = null;
    for (const f of lifts.features) {
      const c = f.geometry.coordinates[0], d = Math.hypot((c[0] - e.lngLat.lng) * 77600, (c[1] - e.lngLat.lat) * 111320);
      if (f.properties.name && d < 250 && (!best || d < best.d)) best = { d, n: `${f.properties.liftLabel} ${f.properties.name}` };
    }
    home = { lng: e.lngLat.lng, lat: e.lngLat.lat, name: best ? best.n : 'Point choisi sur la carte' };
    save();
    renderHome();
    return true;
  }
  live.onUpdate(renderHome);
  renderHome();
  return { plan, text, go, check, handleMapClick, picking: () => picking, home: () => home };
}
