/* Import d'une trace GPX : tracé 3D, descentes, remontées détectées, statistiques */
import { ico, $, esc, fmtLen, fmtAlt, fmtDur, hav, bboxOfCoords, DIFF } from './util.js';

const LIFT_NEAR = 40; // m : distance max à un câble pour considérer qu'on est dessus
const MIN_RUN_DROP = 40; // m : dénivelé minimal pour compter une descente
const SPEED_COLORS = ['interpolate', ['linear'], ['get', 'kmh'], 0, '#3b82f6', 20, '#10b981', 40, '#facc15', 60, '#f97316', 80, '#dc2626'];

/* ----- Lecture du fichier ----- */
export function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error("Ce fichier n'est pas un GPX lisible.");
  let nodes = [...doc.getElementsByTagName('trkpt')];
  if (!nodes.length) nodes = [...doc.getElementsByTagName('rtept')];
  if (!nodes.length) throw new Error('Aucun point de trace dans ce fichier.');
  const name = doc.querySelector('trk > name, metadata > name')?.textContent?.trim() || '';
  const pts = nodes
    .map((n) => {
      const ele = n.getElementsByTagName('ele')[0]?.textContent;
      const time = n.getElementsByTagName('time')[0]?.textContent;
      return { lon: +n.getAttribute('lon'), lat: +n.getAttribute('lat'), z: ele != null ? +ele : null, t: time ? Date.parse(time) : null };
    })
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  const timed = pts.every((p) => p.t != null);
  if (timed) pts.sort((a, b) => a.t - b.t);
  return { name, pts, timed };
}

/* ----- Analyse ----- */
function smooth(pts, key, halfWindowS, timed) {
  return pts.map((p, i) => {
    let s = 0, n = 0;
    for (let j = i; j >= 0 && (timed ? p.t - pts[j].t <= halfWindowS * 1000 : i - j <= 3); j--) { s += pts[j][key]; n++; }
    for (let j = i + 1; j < pts.length && (timed ? pts[j].t - p.t <= halfWindowS * 1000 : j - i <= 3); j++) { s += pts[j][key]; n++; }
    return s / n;
  });
}

function prepareLifts(lifts) {
  return lifts.features.map((f, li) => {
    const c = f.geometry.coordinates;
    // points tous les ~10 m le long du câble, avec leur avancement (0 = départ, 1 = arrivée)
    const dense = [];
    let total = 0;
    const seg = [];
    for (let i = 1; i < c.length; i++) seg.push((total += hav(c[i - 1], c[i])));
    let acc = 0;
    for (let i = 1; i < c.length; i++) {
      const d = hav(c[i - 1], c[i]);
      const n = Math.max(1, Math.ceil(d / 10));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        dense.push([c[i - 1][0] + (c[i][0] - c[i - 1][0]) * t, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t, (acc + d * t) / (total || 1)]);
      }
      acc += d;
    }
    dense.push([c[c.length - 1][0], c[c.length - 1][1], 1]);
    const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
    const pad = 0.0008;
    return { li, p: f.properties, dense, box: [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad] };
  });
}

function nearestLift(prep, lon, lat) {
  let best = null;
  for (const L of prep) {
    if (lon < L.box[0] || lon > L.box[2] || lat < L.box[1] || lat > L.box[3]) continue;
    for (const q of L.dense) {
      const d = hav([lon, lat], q);
      if (d < LIFT_NEAR && (!best || d < best.d)) best = { li: L.li, d, prog: q[2] };
    }
  }
  return best;
}

export function analyse(track, { pistes, lifts }) {
  const { pts, timed } = track;
  const n = pts.length;
  const zs = smooth(pts, 'z', 15, timed);
  const prep = prepareLifts(lifts);

  // 1) Remontées reconnues : on suit l'avancement le long d'un câble
  const near = pts.map((p) => nearestLift(prep, p.lon, p.lat));
  const rides = [];
  let i = 0;
  while (i < n) {
    const a = near[i];
    if (!a || a.prog > 0.3) { i++; continue; }
    let j = i, last = i, maxProg = a.prog;
    while (j + 1 < n) {
      const b = near[j + 1];
      const gapOk = !timed || pts[j + 1].t - pts[last].t < 90000;
      if (b && b.li === a.li && b.prog >= maxProg - 0.08) { j++; last = j; maxProg = Math.max(maxProg, b.prog); }
      else if (!b && gapOk && j - last < 15) j++;
      else break;
    }
    const L = prep[a.li];
    const rise = zs[last] - zs[i];
    if (maxProg > 0.75 && last > i && (rise > 0.4 * (L.p.rise || 0) || L.p.rise < 15)) {
      rides.push({ start: i, end: last, li: a.li, name: L.p.name, label: L.p.liftLabel, known: true });
      i = last + 1;
    } else i++;
  }

  // 2) Remontées non reconnues : montée soutenue et régulière
  if (timed) {
    const taken = new Uint8Array(n);
    for (const r of rides) for (let k = r.start; k <= r.end; k++) taken[k] = 1;
    let s = null;
    for (let k = 1; k <= n; k++) {
      const up = k < n && !taken[k] && zs[k] - zs[k - 1] > 0 && (pts[k].t - pts[k - 1].t) < 60000;
      if (up && s == null) s = k - 1;
      if (!up && s != null) {
        const e = k - 1;
        const gain = zs[e] - zs[s], dt = (pts[e].t - pts[s].t) / 1000;
        if (gain > 60 && dt > 0 && gain / dt > 0.35) rides.push({ start: s, end: e, name: '', label: 'Remontée non identifiée', known: false });
        s = null;
      }
    }
    rides.sort((a, b) => a.start - b.start);
  }

  // 3) Descentes : ce qui se passe entre deux remontées
  const pisteIdx = buildPisteIndex(pistes);
  const runs = [];
  const bounds = [-1, ...rides.flatMap((r) => [r.start, r.end]), n];
  for (let k = 0; k < bounds.length; k += 2) {
    const s = bounds[k] + 1, e = bounds[k + 1] - 1;
    if (e - s < 2) continue;
    let hi = s, lo = s;
    for (let q = s; q <= e; q++) if (zs[q] > zs[hi]) hi = q;
    for (let q = hi; q <= e; q++) if (zs[q] < zs[lo] || lo < hi) lo = q;
    for (let q = hi; q <= e; q++) if (zs[q] < zs[lo]) lo = q;
    const drop = zs[hi] - zs[lo];
    if (drop < MIN_RUN_DROP) continue;
    runs.push({ start: hi, end: lo, drop, ...segStats(pts, hi, lo, timed), pistes: pistesAlong(pts, hi, lo, pisteIdx) });
  }

  // 4) Totaux
  let dist = 0, up = 0, down = 0, ref = zs[0];
  for (let k = 1; k < n; k++) {
    dist += hav([pts[k - 1].lon, pts[k - 1].lat], [pts[k].lon, pts[k].lat]);
    const dz = zs[k] - ref;
    if (dz > 4) { up += dz; ref = zs[k]; } else if (dz < -4) { down -= dz; ref = zs[k]; }
  }
  const inRide = new Uint8Array(n);
  for (const r of rides) for (let k = r.start; k <= r.end; k++) inRide[k] = 1;
  const speeds = timed ? speedsOf(pts) : new Float32Array(n);
  let vmax = 0, vmaxAt = -1;
  for (let k = 0; k < n; k++) if (!inRide[k] && speeds[k] > vmax) { vmax = speeds[k]; vmaxAt = k; }
  const skiDist = runs.reduce((a, r) => a + r.dist, 0);
  const liftUp = rides.reduce((a, r) => a + Math.max(0, zs[r.end] - zs[r.start]), 0);

  return {
    n, pts, zs, timed, rides, runs, speeds, inRide,
    total: {
      dist, up, down, skiDist, liftUp, vmax, vmaxAt,
      duration: timed ? (pts[n - 1].t - pts[0].t) / 1000 : null,
      zmax: Math.max(...zs), zmin: Math.min(...zs),
    },
  };
}

function speedsOf(pts) {
  // vitesse sur une fenêtre d'au moins 4 s pour lisser le bruit GPS
  const v = new Float32Array(pts.length);
  let j = 0, d = 0;
  const step = [0];
  for (let k = 1; k < pts.length; k++) step.push(hav([pts[k - 1].lon, pts[k - 1].lat], [pts[k].lon, pts[k].lat]));
  for (let k = 0; k < pts.length; k++) {
    if (j < k) { j = k; d = 0; }
    while (j + 1 < pts.length && pts[j].t - pts[k].t < 5000) { j++; d += step[j]; }
    const dt = (pts[j].t - pts[k].t) / 1000;
    const kmh = dt >= 2 ? (d / dt) * 3.6 : 0;
    v[k] = kmh < 140 ? kmh : 0; // au-delà : saut GPS
    d -= step[k + 1] || 0;
  }
  return v;
}

function segStats(pts, s, e, timed) {
  let dist = 0;
  for (let k = s + 1; k <= e; k++) dist += hav([pts[k - 1].lon, pts[k - 1].lat], [pts[k].lon, pts[k].lat]);
  return { dist, time: timed ? (pts[e].t - pts[s].t) / 1000 : null };
}

function buildPisteIndex(pistes) {
  const cells = new Map();
  const C = 0.001;
  for (const f of pistes.features) {
    if (f.properties.area || !f.properties.name || f.geometry.type !== 'LineString') continue;
    for (const c of f.geometry.coordinates) {
      const k = Math.floor(c[0] / C) + ':' + Math.floor(c[1] / C);
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push([c, f.properties]);
    }
  }
  return { cells, C };
}

function pistesAlong(pts, s, e, { cells, C }) {
  const seq = [];
  for (let k = s; k <= e; k += 3) {
    const p = [pts[k].lon, pts[k].lat];
    const cx = Math.floor(p[0] / C), cy = Math.floor(p[1] / C);
    let best = null, bd = 30;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const [c, prop] of cells.get(cx + dx + ':' + (cy + dy)) || []) {
          const d = hav(p, c);
          if (d < bd) { bd = d; best = prop; }
        }
    if (best) seq.push(best);
  }
  // on garde les pistes vues au moins 3 fois, dans l'ordre de passage
  const hits = new Map();
  for (const p of seq) hits.set(p.group, (hits.get(p.group) || 0) + 1);
  const out = [];
  for (const p of seq) if (hits.get(p.group) >= 3 && !out.some((o) => o.group === p.group)) out.push(p);
  return out.slice(0, 4);
}

/* ----- Interface ----- */
export function initGpx({ map, pistes, lifts, flyToBounds }) {
  let A = null, onLoad = null;
  const api = { load, clear, get: () => A, onLoad: (f) => (onLoad = f), film: null };
  let vmaxMarker = null;
  const empty = { type: 'FeatureCollection', features: [] };

  const add = () => {
    map.addSource('gpx', { type: 'geojson', data: empty });
    map.addLayer({ id: 'gpx-casing', type: 'line', source: 'gpx', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 4, 16, 9], 'line-opacity': 0.9 } }, 'piste-labels');
    map.addLayer({ id: 'gpx-ski', type: 'line', source: 'gpx', filter: ['==', ['get', 'kind'], 'ski'], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': SPEED_COLORS, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2.5, 16, 6] } }, 'piste-labels');
    map.addLayer({ id: 'gpx-lift', type: 'line', source: 'gpx', filter: ['==', ['get', 'kind'], 'lift'],
      paint: { 'line-color': '#111827', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 16, 4.5], 'line-dasharray': [1.5, 1] } }, 'piste-labels');
  };
  map.isStyleLoaded() ? add() : map.once('load', add);

  const input = $('#gpxFile');
  input.addEventListener('change', () => input.files[0] && readFile(input.files[0]));
  // glisser-déposer sur toute la fenêtre
  window.addEventListener('dragover', (e) => {
    if ([...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) {
      e.preventDefault();
      document.body.classList.add('dropping');
    }
  });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
  window.addEventListener('drop', (e) => {
    document.body.classList.remove('dropping');
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    window.dispatchEvent(new CustomEvent('show-tab', { detail: 'journee' }));
    readFile(f);
  });

  $('#gpxSample').onclick = async (e) => {
    e.preventDefault();
    load(await fetch('data/journee-exemple.gpx').then((r) => r.text()), 'journee-exemple.gpx');
  };

  async function readFile(file) {
    try {
      load(await file.text(), file.name);
    } catch (e) {
      $('#gpxOut').innerHTML = `<p class="route-msg warn">${esc(e.message)}</p>`;
    }
  }

  function load(text, fileName = '') {
    const track = parseGpx(text);
    // altitude manquante : on la prend sur le relief affiché
    if (track.pts.some((p) => p.z == null)) {
      const ex = Number($('#exag').value) || 1;
      for (const p of track.pts) if (p.z == null) p.z = (map.queryTerrainElevation([p.lon, p.lat]) ?? 0) / ex;
    }
    A = analyse(track, { pistes, lifts });
    A.name = track.name || fileName.replace(/\.gpx$/i, '');
    draw();
    renderPanel();
    fit();
    A.sample = fileName === 'journee-exemple.gpx';
    onLoad?.(A);
  }

  function draw() {
    const feats = [];
    const { pts, speeds, inRide, n } = A;
    let k = 0;
    while (k < n - 1) {
      const kind = inRide[k] && inRide[k + 1] ? 'lift' : 'ski';
      // on regroupe les points de même nature et de vitesse proche
      const coords = [[pts[k].lon, pts[k].lat]];
      let s = 0, c = 0;
      let j = k;
      while (j < n - 1 && (inRide[j] && inRide[j + 1] ? 'lift' : 'ski') === kind && coords.length < 6) {
        j++;
        coords.push([pts[j].lon, pts[j].lat]);
        s += speeds[j]; c++;
      }
      feats.push({ type: 'Feature', properties: { kind, kmh: c ? s / c : 0 }, geometry: { type: 'LineString', coordinates: coords } });
      k = j;
    }
    map.getSource('gpx')?.setData({ type: 'FeatureCollection', features: feats });
    vmaxMarker?.remove();
    if (A.timed && A.total.vmaxAt >= 0) {
      const p = pts[A.total.vmaxAt];
      const el = document.createElement('div');
      el.className = 'vmax-pin';
      el.textContent = `${Math.round(A.total.vmax)} km/h max`;
      vmaxMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lon, p.lat]).addTo(map);
    }
  }

  function fit(s = 0, e = A.n - 1) {
    const coords = A.pts.slice(s, e + 1).map((p) => [p.lon, p.lat]);
    const zs = A.zs.slice(s, e + 1);
    flyToBounds(bboxOfCoords(coords), { maxZoom: 15.5, zoomOffset: -0.3, elev: (Math.min(...zs) + Math.max(...zs)) / 2 });
  }

  function clear() {
    A = null;
    map.getSource('gpx')?.setData(empty);
    vmaxMarker?.remove();
    $('#gpxOut').innerHTML = '';
    input.value = '';
  }

  function renderPanel() {
    const T = A.total;
    const time = (ms) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const liftCounts = new Map();
    for (const r of A.rides) {
      const k = r.known ? `${r.label} ${r.name}` : r.label;
      liftCounts.set(k, (liftCounts.get(k) || 0) + 1);
    }
    const stat = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;
    // fil de la journée : remontées et descentes dans l'ordre
    const events = [
      ...A.rides.map((r) => ({ type: 'lift', s: r.start, e: r.end, r })),
      ...A.runs.map((r, i) => ({ type: 'run', s: r.start, e: r.end, r, i })),
    ].sort((a, b) => a.s - b.s);
    $('#gpxOut').innerHTML = `
      <div class="gpx-head"><b>${esc(A.name || 'Ma journée')}</b>${A.timed ? `<small>${new Date(A.pts[0].t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} · ${time(A.pts[0].t)} – ${time(A.pts[A.n - 1].t)}</small>` : ''}</div>
      <div class="stats">
        ${stat(A.runs.length, 'Descentes')}
        ${stat(A.rides.length, 'Remontées')}
        ${stat(A.timed ? Math.round(T.vmax) + ' km/h' : '–', 'Vitesse max')}
        ${stat(fmtLen(T.skiDist), 'À ski')}
        ${stat(fmtAlt(T.down), 'Descente')}
        ${stat(fmtAlt(T.up), 'Montée')}
        ${stat(fmtLen(T.dist), 'Distance totale')}
        ${stat(T.duration ? fmtDur(T.duration) : '–', 'Durée')}
      </div>
      <div class="btns"><button id="filmGo" class="btn primary">${ico('film')}Voir le film</button><button id="filmRec" class="btn ghost" hidden>${ico('video')}Créer la vidéo</button></div>
      <div class="speed-key"><span>Vitesse</span><i></i><small>0</small><small>40</small><small>80 km/h</small></div>
      ${liftCounts.size ? `<h2 class="steps-h">Remontées détectées</h2><ul class="lift-count">${[...liftCounts].sort((a, b) => b[1] - a[1]).map(([k, c]) => `<li><span class="dot lift"></span>${esc(k)}<small>×${c}</small></li>`).join('')}</ul>` : ''}
      <h2 class="steps-h">Fil de la journée</h2>
      <ol class="steps gpx-steps">
        ${events
          .map((ev) => {
            if (ev.type === 'lift') {
              const r = ev.r;
              return `<li data-s="${ev.s}" data-e="${ev.e}"><span class="sicon lift">${ico('cable-car')}</span><div><div class="stitle">${esc(r.known ? `${r.label} ${r.name}` : r.label)}</div><div class="smeta">${A.timed ? time(A.pts[ev.s].t) + ' · ' : ''}↑ ${Math.round(A.zs[ev.e] - A.zs[ev.s])} m</div></div></li>`;
            }
            const r = ev.r;
            const vmax = A.timed ? Math.max(...A.speeds.slice(ev.s, ev.e + 1)) : 0;
            const names = r.pistes.map((p) => `<span class="nm" style="--c:${DIFF[p.difficulty]?.css}">${esc(p.name)}</span>`).join(' ');
            return `<li data-s="${ev.s}" data-e="${ev.e}"><span class="sicon num">${ev.i + 1}</span><div><div class="stitle">${names || 'Descente ' + (ev.i + 1)}</div>
              <div class="smeta">${A.timed ? time(A.pts[ev.s].t) + ' · ' : ''}↓ ${Math.round(r.drop)} m · ${fmtLen(r.dist)}${r.time ? ' · ' + fmtDur(r.time) : ''}${vmax ? ' · max ' + Math.round(vmax) + ' km/h' : ''}</div></div></li>`;
          })
          .join('')}
      </ol>
      <div class="btns"><button id="gpxFit" class="btn ghost">Recentrer</button><button id="gpxClear" class="btn ghost">Retirer la trace</button></div>
      ${A.timed ? '' : '<p class="hint">Ce fichier ne contient pas d\'horaires : vitesses et durées indisponibles.</p>'}`;
    $('#gpxClear').onclick = clear;
    $('#filmGo').onclick = () => api.film.start(false);
    $('#filmRec').onclick = () => api.film.start(true);
    $('#filmRec').hidden = !api.film?.canRecord();
    $('#gpxFit').onclick = () => fit();
    for (const li of document.querySelectorAll('.gpx-steps li')) li.onclick = () => fit(+li.dataset.s, +li.dataset.e);
  }

  return api;
}
