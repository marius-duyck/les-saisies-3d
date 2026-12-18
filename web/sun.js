/* Simulation du soleil : position, ombres portées du relief, ensoleillement des pistes */
import { $ } from './util.js';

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
const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`;

function dateAt(dayStr, minutes) {
  const [y, m, d] = dayStr.split('-').map(Number);
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
}

function riseSet(dayStr) {
  let rise = null, set = null, prev = null;
  for (let m = 240; m <= 1260; m += 2) {
    const up = sunPosition(dateAt(dayStr, m)).alt > 0;
    if (prev === false && up) rise = m;
    if (prev === true && !up) set = m;
    prev = up;
  }
  return { rise, set };
}

/* ----- Module ----- */
export function initSun({ map, pistes, meta }) {
  let worker = null, ready = null, seq = 0;
  const waiting = new Map();
  let enabled = false, busy = false, pending = false, playing = 0;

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
    ready = call('init', { bbox: meta.bbox, margin: 0.06, tiles: TERRARIUM, pistes: lines });
    return ready;
  }

  /* ----- Contrôles ----- */
  const dateEl = $('#sunDate'), timeEl = $('#sunTime');
  const today = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  dateEl.value = iso(today);
  const nowMin = today.getHours() * 60 + today.getMinutes();
  timeEl.value = Math.min(1140, Math.max(420, Math.round(nowMin / 5) * 5));

  const canvas = document.createElement('canvas');
  const canvasCtx = canvas.getContext('2d');

  function current() {
    return { day: dateEl.value || iso(today), min: Number(timeEl.value) };
  }

  function updateInfo() {
    const { day, min } = current();
    const p = sunPosition(dateAt(day, min));
    const { rise, set } = riseSet(day);
    $('#sunTimeVal').textContent = hm(min);
    $('#sunInfo').innerHTML =
      (p.alt > 0
        ? `Soleil à <b>${Math.round(p.alt)}°</b> au-dessus de l'horizon, plein <b>${compass(p.az)}</b>`
        : 'Soleil couché') +
      (rise != null ? `<br>Lever ${hm(rise)} · coucher ${hm(set)} (horizon plat)` : '');
    return p;
  }

  async function render() {
    const p = updateInfo();
    if (!enabled) return;
    // éclairage du relief dans la direction du soleil
    try {
      map.setPaintProperty('hillshade', 'hillshade-illumination-anchor', 'map');
      map.setPaintProperty('hillshade', 'hillshade-illumination-direction', Math.round(p.az) % 360);
      map.setPaintProperty('hillshade', 'hillshade-exaggeration', 0.5);
    } catch {}
    if (busy) return (pending = true);
    busy = true;
    $('#sunStatus').textContent = 'Calcul des ombres…';
    try {
      const geo = await start();
      const res = await call('shade', { az: p.az, alt: p.alt });
      if (!enabled) return;
      canvas.width = res.w;
      canvas.height = res.h;
      canvasCtx.putImageData(new ImageData(new Uint8ClampedArray(res.rgba), res.w, res.h), 0, 0);
      const url = canvas.toDataURL();
      const src = map.getSource('sunshade');
      if (src) src.updateImage({ url, coordinates: geo.corners });
      else {
        map.addSource('sunshade', { type: 'image', url, coordinates: geo.corners });
        map.addLayer({ id: 'sunshade', type: 'raster', source: 'sunshade', paint: { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, 'piste-area');
      }
      for (const [id, v] of Object.entries(res.pistes)) map.setFeatureState({ source: 'pistes', id }, { sun: v });
      $('#sunStatus').textContent = '';
    } catch (e) {
      $('#sunStatus').textContent = 'Ombres indisponibles : ' + e.message;
    } finally {
      busy = false;
      if (pending) {
        pending = false;
        render();
      }
    }
  }

  function setEnabled(on) {
    enabled = on;
    $('#sunCtrls').classList.toggle('off', !on);
    if (on) return render();
    stopPlay();
    if (map.getLayer('sunshade')) map.removeLayer('sunshade');
    if (map.getSource('sunshade')) map.removeSource('sunshade');
    try {
      map.setPaintProperty('hillshade', 'hillshade-illumination-anchor', 'viewport');
      map.setPaintProperty('hillshade', 'hillshade-illumination-direction', 335);
      map.setPaintProperty('hillshade', 'hillshade-exaggeration', 0.25);
    } catch {}
    $('#sunPistes').checked = false;
    map.setLayoutProperty('piste-sun', 'visibility', 'none');
  }

  $('#sunOn').addEventListener('change', (e) => setEnabled(e.target.checked));
  timeEl.addEventListener('input', render);
  dateEl.addEventListener('change', render);
  $('#sunNow').onclick = () => {
    const n = new Date();
    dateEl.value = iso(n);
    timeEl.value = Math.min(1140, Math.max(420, Math.round((n.getHours() * 60 + n.getMinutes()) / 5) * 5));
    if (!$('#sunOn').checked) {
      $('#sunOn').checked = true;
      setEnabled(true);
    } else render();
  };
  $('#sunPistes').addEventListener('change', (e) => {
    if (e.target.checked && !enabled) {
      $('#sunOn').checked = true;
      setEnabled(true);
    }
    map.setLayoutProperty('piste-sun', 'visibility', e.target.checked ? 'visible' : 'none');
  });

  function stopPlay() {
    clearInterval(playing);
    playing = 0;
    $('#sunPlay').textContent = '▶';
  }
  $('#sunPlay').onclick = () => {
    if (playing) return stopPlay();
    if (!enabled) {
      $('#sunOn').checked = true;
      setEnabled(true);
    }
    $('#sunPlay').textContent = '❚❚';
    playing = setInterval(() => {
      if (busy) return;
      let v = Number(timeEl.value) + 15;
      if (v > 1140) v = 420;
      timeEl.value = v;
      render();
    }, 350);
  };
  updateInfo();

  /* ----- Ensoleillement d'une piste au fil de la journée ----- */
  async function pisteDay(ids) {
    await start();
    const { day } = current();
    const times = [];
    for (let m = 480; m <= 1020; m += 30) times.push(m);
    const suns = times.map((m) => sunPosition(dateAt(day, m)));
    const vals = await call('day', { ids, suns });
    return { times, vals, day };
  }

  async function renderPisteSun(container, ids) {
    if (!container || !ids.length) return;
    container.innerHTML = '<div class="sunbar-title">Ensoleillement <small>calcul…</small></div>';
    try {
      const { times, vals, day } = await pisteDay(ids);
      if (!container.isConnected) return;
      const sunny = times.filter((t, i) => vals[i] >= 0.5);
      const label = sunny.length
        ? `au soleil environ de ${hm(sunny[0])} à ${hm(Math.min(sunny[sunny.length - 1] + 30, riseSet(day).set ?? 1440))}`
        : "à l'ombre toute la journée";
      const d = new Date(day + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
      container.innerHTML = `<div class="sunbar-title">Ensoleillement le ${d} <small>${label}</small></div>
        <div class="sunbar">${vals.map((v, i) => `<i title="${hm(times[i])} : ${Math.round(v * 100)} % au soleil" style="--v:${v.toFixed(2)}"></i>`).join('')}</div>
        <div class="sunbar-axis">${[8, 10, 12, 14, 16].map((h) => `<span style="left:${(((h * 60 - 480) / 570) * 100).toFixed(1)}%">${h}h</span>`).join('')}</div>`;
    } catch (e) {
      container.innerHTML = '';
    }
  }

  return { renderPisteSun };
}
