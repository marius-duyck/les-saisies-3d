/* Mode Soleil : quel versant est éclairé, à quelle date et à quelle heure */
import { ico, $ } from './util.js';

const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const LAT = 45.77, LON = 6.55;

/* ----- Position du soleil (formules de SunCalc / Astronomical Algorithms) ----- */
const rad = Math.PI / 180;
export function sunPosition(date, lat = LAT, lon = LON) {
  const d = date.valueOf() / 864e5 - 0.5 + 2440588 - 2451545;
  const e = rad * 23.4397;
  const M = rad * (357.5291 + 0.98560028 * d);
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L));
  const H = rad * (280.16 + 360.9856235 * d) + rad * lon - ra;
  const phi = rad * lat;
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  return { az: (az / rad + 180 + 360) % 360, alt: alt / rad }; // azimut compté depuis le nord
}

const COMPASS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
const compass = (az) => COMPASS[Math.round(az / 45) % 8];
const hm = (min) => `${Math.floor(min / 60)}h${String(Math.round(min % 60)).padStart(2, '0')}`;
const pad = (n) => String(n).padStart(2, '0');

/* ----- Heure des Saisies, quel que soit le fuseau de l'ordinateur ----- */
const parisFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
function parisNow(date = new Date()) {
  const p = Object.fromEntries(parisFmt.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}
const midnights = new Map();
function dateAt(day, minutes) {
  if (!midnights.has(day)) {
    const noon = Date.parse(day + 'T12:00:00Z');
    midnights.set(day, noon - parisNow(new Date(noon)).min * 60000);
  }
  return new Date(midnights.get(day) + minutes * 60000);
}
const sunAt = (day, min) => sunPosition(dateAt(day, min));

const riseSets = new Map();
function riseSet(day) {
  if (!riseSets.has(day)) {
    let rise = null, set = null;
    for (let m = 240; m <= 1380; m++) {
      const up = sunAt(day, m).alt > 0;
      if (up && rise == null) rise = m;
      if (up) set = m;
    }
    riseSets.set(day, { rise, set });
  }
  return riseSets.get(day);
}

// Regroupe les instants ensoleillés en plages « de … à … »
function ranges(times, on, step) {
  const out = [];
  times.forEach((t, i) => {
    if (!on[i]) return;
    const last = out[out.length - 1];
    if (last && t - last[1] <= step + 1) last[1] = t;
    else out.push([t, t]);
  });
  return out.filter(([a, b]) => b > a);
}
const rangesText = (rs) => rs.map(([a, b]) => `${hm(a)} → ${hm(b)}`).join(' puis ');

function bar(times, vals, label) {
  const t0 = times[0], span = times[times.length - 1] - t0;
  const at = (m) => (((m - t0) / span) * 100).toFixed(1);
  const ticks = [];
  for (let h = Math.ceil(t0 / 60); h * 60 <= t0 + span; h++) if (h % 2 === 0) ticks.push(`<span style="left:${at(h * 60)}%">${h}h</span>`);
  return `<div class="sunbar" data-t0="${t0}" data-span="${span}">${vals.map((v, i) => `<i title="${hm(times[i])} : ${label(v)}" style="--v:${v.toFixed(2)}"></i>`).join('')}<b class="sunbar-now"></b></div>
    <div class="sunbar-axis">${ticks.join('')}</div>`;
}

/* ----- Module ----- */
export function initSun({ map, pistes, meta }) {
  let worker = null, ready = null, seq = 0;
  const waiting = new Map();
  let enabled = false, busy = false, queued = null, playing = false, fineTimer = 0;
  let spot = null; // versant cliqué
  let card = null; // fiche piste affichée

  function call(type, payload) {
    return new Promise((res, rej) => {
      const id = ++seq;
      waiting.set(id, { res, rej });
      worker.postMessage({ id, type, payload });
    });
  }
  function start() {
    if (ready) return ready;
    worker = new Worker('shadow-worker.js');
    worker.onmessage = (e) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      e.data.error ? w.rej(new Error(e.data.error)) : w.res(e.data.result);
    };
    const lines = pistes.features
      .filter((f) => f.geometry.type === 'LineString')
      .map((f) => ({ id: f.properties.id, coords: f.geometry.coordinates }));
    ready = call('init', { bbox: meta.bbox, tiles: TERRARIUM, pistes: lines });
    ready.catch(() => { worker.terminate(); ready = null; }); // on pourra réessayer
    return ready;
  }

  /* ----- Date et heure ----- */
  const dateEl = $('#sunDate'), timeEl = $('#sunTime');
  const now = parisNow();
  dateEl.value = now.day;
  const current = () => ({ day: dateEl.value || parisNow().day, min: Number(timeEl.value) });

  function setRange(min) {
    const { rise, set } = riseSet(current().day);
    const lo = Math.floor((rise - 15) / 5) * 5, hi = Math.ceil((set + 15) / 5) * 5;
    timeEl.min = lo;
    timeEl.max = hi;
    timeEl.value = Math.min(hi, Math.max(lo, min));
    const at = (m) => ((m - lo) / (hi - lo)) * 100;
    timeEl.style.setProperty('--rise', at(rise) + '%');
    timeEl.style.setProperty('--set', at(set) + '%');
    const every = hi - lo > 720 ? 2 : 1;
    let ticks = '';
    for (let h = Math.ceil(lo / 60); h * 60 <= hi; h++) if (h % every === 0) ticks += `<span style="left:${at(h * 60)}%">${h}h</span>`;
    $('#sunTicks').innerHTML = ticks;
  }
  // le soir ou la nuit, « maintenant » ne montrerait que du noir : on part de midi
  const { rise: r0, set: s0 } = riseSet(now.day);
  setRange(now.min > r0 && now.min < s0 ? Math.round(now.min / 5) * 5 : 720);

  /* ----- Boussole : direction et hauteur du soleil, orientée comme la carte ----- */
  function drawDial() {
    if (!enabled) return;
    const { day, min } = current();
    const { rise, set } = riseSet(day);
    const b = map.getBearing();
    const pos = (az, alt) => {
      const r = 34 * (1 - Math.max(0, alt) / 90), a = (az - b) * rad;
      return [50 + r * Math.sin(a), 50 - r * Math.cos(a)];
    };
    const path = [];
    for (let m = rise; m <= set; m += 10) {
      const p = sunAt(day, m);
      path.push(pos(p.az, p.alt).map((v) => v.toFixed(1)).join(' '));
    }
    const p = sunAt(day, min), [x, y] = pos(p.az, p.alt);
    const letters = [['N', 0], ['E', 90], ['S', 180], ['O', 270]]
      .map(([l, az]) => { const a = (az - b) * rad; return `<text x="${50 + 44 * Math.sin(a)}" y="${50 - 44 * Math.cos(a) + 3.6}">${l}</text>`; }).join('');
    $('#sunDial').innerHTML = `<svg viewBox="0 0 100 100" role="img" aria-label="Soleil au ${compass(p.az)}">
      <circle class="ring" cx="50" cy="50" r="34"/>${letters}
      <path class="arc" d="M${path.join('L')}"/>
      ${p.alt > 0 ? `<line class="ray" x1="${x}" y1="${y}" x2="50" y2="50"/><circle class="sun" cx="${x}" cy="${y}" r="8"/>` : ''}
      <circle class="me" cx="50" cy="50" r="2.5"/></svg>`;
  }
  map.on('rotate', drawDial);

  function updateInfo() {
    const { day, min } = current();
    const p = sunAt(day, min);
    $('#sunTimeVal').textContent = hm(min);
    $('#sunInfo').textContent = p.alt > 0 ? `Soleil au ${compass(p.az)}, ${Math.max(1, Math.round(p.alt))}° de haut` : 'Soleil sous l\'horizon';
    const d = new Date(day + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#sunDayTxt').textContent = d;
    drawDial();
    renderSpot();
    markBars();
    return p;
  }

  /* ----- Calcul et affichage sur le relief ----- */
  function setImage(id, blob, coordinates) {
    const url = URL.createObjectURL(blob);
    const src = map.getSource(id);
    if (src) {
      const loaded = new Promise((res) => {
        const done = (e) => { if (e.sourceId === id) { map.off('sourcedata', done); res(); } };
        map.on('sourcedata', done);
        setTimeout(() => { map.off('sourcedata', done); res(); }, 1500);
      });
      src.updateImage({ url, coordinates });
      return loaded.then(() => setTimeout(() => URL.revokeObjectURL(url), 3000));
    }
    map.addSource(id, { type: 'image', url, coordinates });
    map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, 'piste-area');
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function render(fine = false) {
    clearTimeout(fineTimer);
    const sun = updateInfo();
    if (!enabled) return;
    if (busy) return void (queued = { fine });
    busy = true;
    if (!ready) $('#sunStatus').textContent = 'Chargement du relief…';
    try {
      const geo = await start();
      const res = await call('shade', { sun, fine });
      if (!enabled) return;
      map.setPaintProperty('hillshade', 'hillshade-illumination-direction', Math.round(sun.az) % 360);
      await Promise.all([setImage('sun-far', res.far, geo.far), setImage('sun-near', res.near, geo.near)]);
      if (!enabled) return;
      for (const [id, v] of Object.entries(res.pistes)) map.setFeatureState({ source: 'pistes', id }, { sun: v });
      $('#sunStatus').textContent = sun.alt > 0 ? `${Math.round(res.share * 100)} % des pistes au soleil` : '';
    } catch (e) {
      $('#sunStatus').textContent = 'Simulation indisponible : ' + e.message;
      queued = null;
      stopPlay();
      return;
    } finally {
      busy = false;
      if (!enabled) queued = null;
    }
    if (queued) {
      const q = queued;
      queued = null;
      render(q.fine);
    } else if (!fine && !playing) fineTimer = setTimeout(() => render(true), 160); // image nette une fois à l'arrêt
  }

  // la carte réserve la place de la barre (sur téléphone, sa hauteur varie)
  new ResizeObserver(() => document.body.style.setProperty('--sun-h', $('#sunBar').offsetHeight + 'px')).observe($('#sunBar'));

  let shadeBefore = null;
  function setEnabled(on) {
    if (on === enabled) return;
    enabled = on;
    $('#sunBar').hidden = !on;
    $('#sunToggle').classList.toggle('on', on);
    $('#sunToggle').setAttribute('aria-pressed', on);
    document.body.classList.toggle('sun-on', on);
    if (on) {
      shadeBefore = map.getPaintProperty('hillshade', 'hillshade-exaggeration');
      map.setPaintProperty('hillshade', 'hillshade-illumination-anchor', 'map');
      map.setPaintProperty('hillshade', 'hillshade-exaggeration', 0.35);
      return void render(true);
    }
    stopPlay();
    clearTimeout(fineTimer);
    closeSpot();
    for (const id of ['sun-near', 'sun-far']) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
    map.setPaintProperty('hillshade', 'hillshade-illumination-anchor', 'viewport');
    map.setPaintProperty('hillshade', 'hillshade-illumination-direction', 335);
    map.setPaintProperty('hillshade', 'hillshade-exaggeration', shadeBefore ?? 0.25);
    $('#sunPistes').checked = false;
    map.setLayoutProperty('piste-sun', 'visibility', 'none');
  }

  /* ----- Commandes ----- */
  $('#sunToggle').onclick = () => setEnabled(!enabled);
  $('#sunOpen').onclick = () => setEnabled(true);
  $('#sunClose').onclick = () => setEnabled(false);
  timeEl.addEventListener('input', () => { stopPlay(); render(); });
  function dayChanged(min = current().min) {
    setRange(min);
    loadSpot();
    if (card?.el.isConnected) renderPisteSun(card.el, card.ids);
    render();
  }
  dateEl.addEventListener('change', () => { if (!dateEl.value) dateEl.value = parisNow().day; dayChanged(); });
  const shift = (n) => {
    const d = new Date(current().day + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    dateEl.value = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    dayChanged();
  };
  $('#sunPrev').onclick = () => shift(-1);
  $('#sunNext').onclick = () => shift(1);
  $('#sunNow').onclick = () => {
    const n = parisNow();
    stopPlay();
    dateEl.value = n.day;
    dayChanged(Math.round(n.min / 5) * 5);
  };
  $('#sunPistes').addEventListener('change', (e) => map.setLayoutProperty('piste-sun', 'visibility', e.target.checked ? 'visible' : 'none'));

  function stopPlay() {
    playing = false;
    $('#sunPlay').innerHTML = ico('play');
    $('#sunPlay').title = 'Faire défiler la journée';
  }
  async function play() {
    playing = true;
    $('#sunPlay').innerHTML = ico('pause');
    $('#sunPlay').title = 'Pause';
    if (+timeEl.value >= +timeEl.max) timeEl.value = timeEl.min;
    while (playing && enabled) {
      const t0 = performance.now();
      if (!busy) {
        if (+timeEl.value >= +timeEl.max) break;
        timeEl.value = +timeEl.value + 10;
        await render();
      }
      await new Promise((r) => setTimeout(r, Math.max(30, 220 - (performance.now() - t0))));
    }
    if (playing) { stopPlay(); render(true); }
  }
  $('#sunPlay').onclick = () => {
    if (!playing) return play();
    stopPlay();
    render(true);
  };

  /* ----- Clic sur un versant : orientation et heures de soleil ----- */
  const popup = new maplibregl.Popup({ closeOnClick: false, maxWidth: '290px', className: 'spot-popup', offset: 6 });
  popup.on('close', () => (spot = null));
  function closeSpot() {
    spot = null;
    popup.remove();
  }
  const daySteps = (day, step) => {
    const { rise, set } = riseSet(day);
    const t = [];
    for (let m = Math.ceil(rise / step) * step; m <= set; m += step) t.push(m);
    return t;
  };
  async function loadSpot() {
    if (!spot) return;
    const me = spot;
    const { day } = current();
    const times = daySteps(day, 5);
    try {
      await start();
      const r = await call('point', { lng: me.lng, lat: me.lat, suns: times.map((m) => sunAt(day, m)) });
      if (spot !== me || current().day !== day) return;
      if (!r) return closeSpot();
      Object.assign(me, { r, times, day });
      renderSpot();
    } catch {
      if (spot === me) closeSpot();
    }
  }
  function renderSpot() {
    if (!spot?.r) return;
    const { r, times } = spot;
    const { min } = current();
    const i = times.findIndex((t) => t >= min);
    const inc = min < times[0] || i < 0 ? 0 : r.inc[i];
    const rs = ranges(times, r.inc.map((v) => v > 0), 5);
    const total = rs.reduce((a, [x, y]) => a + y - x, 0);
    const state = inc <= 0 ? ['ombre', "À l'ombre"] : inc < 0.25 ? ['rasant', 'Soleil rasant'] : ['soleil', 'Au soleil'];
    // une case par quart d'heure
    const q = times.map((t, k) => k).filter((k) => k % 3 === 0);
    popup.setHTML(`<div class="spot">
      <b>${r.slope < 5 ? 'Terrain presque plat' : 'Versant ' + compass(r.aspect)}</b>
      <small>${Math.round(r.z).toLocaleString('fr-FR')} m · pente ${Math.round(r.slope)}°</small>
      <p class="spot-now ${state[0]}">${state[1]} à ${hm(min)}</p>
      <p>${rs.length ? `Soleil : <b>${rangesText(rs)}</b> (${hm(total)} en tout)` : "À l'ombre toute la journée"}</p>
      ${bar(q.map((k) => times[k]), q.map((k) => Math.min(1, r.inc[k] / 0.5)), (v) => (v > 0 ? 'soleil' : 'ombre'))}
    </div>`);
    markBars();
  }
  function handleMapClick(e) {
    if (!enabled) return false;
    popup.remove();
    spot = { lng: e.lngLat.lng, lat: e.lngLat.lat };
    popup.setLngLat(e.lngLat).setHTML('<div class="spot"><small>Calcul du soleil…</small></div>').addTo(map);
    loadSpot();
    return true;
  }

  // repère de l'heure choisie sur les frises
  function markBars() {
    const { min } = current();
    for (const b of document.querySelectorAll('.sunbar')) {
      const f = (min - b.dataset.t0) / b.dataset.span;
      const m = b.querySelector('.sunbar-now');
      m.hidden = !enabled || f < 0 || f > 1;
      m.style.left = f * 100 + '%';
    }
  }

  /* ----- Ensoleillement d'une piste au fil de la journée ----- */
  async function renderPisteSun(container, ids) {
    if (!container || !ids.length) return;
    card = { el: container, ids };
    const { day } = current();
    if (!container.firstChild) container.innerHTML = '<div class="sunbar-title">Soleil <small>calcul…</small></div>';
    try {
      await start();
      const times = daySteps(day, 15);
      const vals = await call('day', { ids, suns: times.map((m) => sunAt(day, m)) });
      if (!container.isConnected || current().day !== day) return;
      const rs = ranges(times, vals.map((v) => v >= 0.5), 15);
      const d = new Date(day + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
      container.innerHTML = `<div class="sunbar-title">Soleil le ${d} <small>${rs.length ? rangesText(rs) : "surtout à l'ombre"}</small></div>
        ${bar(times, vals, (v) => Math.round(v * 100) + ' % au soleil')}`;
      markBars();
    } catch {
      container.innerHTML = '';
    }
  }

  const later = (n) => {
    const d = new Date(parisNow().day + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  /** Part au soleil de chaque tronçon, à plusieurs heures du jour (0 = aujourd'hui, 1 = demain). */
  async function pistesAt(mins, plus = 0) {
    await start();
    return call('times', { suns: mins.map((m) => sunAt(later(plus), m)) });
  }
  const horizon = async (lng, lat, peaks) => (await start(), call('horizon', { lng, lat, peaks }));

  return { pistesAt, horizon, now: () => sunAt(parisNow().day, parisNow().min), renderPisteSun, handleMapClick, setEnabled, render, isOn: () => enabled };
}
