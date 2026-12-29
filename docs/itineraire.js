/* Panneau « Itinéraire » : départ / arrivée, calcul, tracé 3D, étapes et survol */
import { DIFF, ico, $, fmtLen, fmtAlt, fmtDur, esc, hav, bboxOfCoords, makeSearch } from './util.js';
import { buildGraph, shortestPath, nearestNode, groupEnds, LIFT_WAIT } from './routing.js';

const LEVELS = {
  all: null,
  nonoire: new Set(['verte', 'bleue', 'rouge', 'freeride']),
  vb: new Set(['verte', 'bleue']),
  v: new Set(['verte']),
};
const FLY = `${ico('play')}Survoler en 3D`;
const LEVEL_TEXT = { all: '', nonoire: 'sans pistes noires', vb: 'uniquement sur des vertes et des bleues', v: 'uniquement sur des vertes' };
const ROUTE_GLOW = '#14171b';
const LIFT_COLOR = '#5b6470';

export function initItineraire({ map, pistes, lifts, groups, index, flyToBounds, clearSelection, live, setDim }) {
  const G = buildGraph(pistes, lifts);
  const liftById = new Map(lifts.features.map((f, i) => [f.properties.id, i]));

  const state = { from: null, to: null, level: 'all', noDrag: false, pick: null, steps: [], coords: [], onlyOpen: true, fixed: false };
  const markers = {
    from: new maplibregl.Marker({ element: pinEl('A', 'a'), anchor: 'bottom' }),
    to: new maplibregl.Marker({ element: pinEl('B', 'b'), anchor: 'bottom' }),
  };

  /* ----- Couches de la carte ----- */
  const empty = { type: 'FeatureCollection', features: [] };
  const addLayers = () => {
    map.addSource('route', { type: 'geojson', data: empty, lineMetrics: true });
    const before = 'piste-labels';
    const W = (a, b, c) => ['interpolate', ['exponential', 1.6], ['zoom'], 11, a, 14, b, 17, c];
    map.addLayer({ id: 'route-glow', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ROUTE_GLOW, 'line-width': W(9, 15, 26) } }, before);
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': W(6, 10, 18) } }, before);
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': W(3.5, 6.5, 12) } }, before);
    map.addLayer({ id: 'route-arrows', type: 'symbol', source: 'route', minzoom: 12,
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'text-field': '›', 'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 12, 16, 16, 26], 'text-keep-upright': false, 'text-allow-overlap': true,
        'text-rotation-alignment': 'map', 'text-pitch-alignment': 'viewport', 'text-offset': [0, -0.1] },
      paint: { 'text-color': '#ffffff', 'text-halo-color': ['get', 'color'], 'text-halo-width': 1 } });
  };
  map.isStyleLoaded() ? addLayers() : map.once('load', addLayers);

  /* ----- Choix du départ et de l'arrivée ----- */
  const inputs = { from: $('#rFrom'), to: $('#rTo') };
  makeSearch(inputs.from, $('#rFromResults'), index, (it) => setEndpoint('from', { kind: it.kind, id: it.id }));
  makeSearch(inputs.to, $('#rToResults'), index, (it) => setEndpoint('to', { kind: it.kind, id: it.id }));

  function describe(ep) {
    if (ep.kind === 'piste') {
      const p = groups.get(ep.id)?.[0]?.properties;
      return p ? (p.name || 'Liaison sans nom') : '?';
    }
    if (ep.kind === 'lift') {
      const p = lifts.features[liftById.get(ep.id)]?.properties;
      return p ? `${p.liftLabel} ${p.name}`.trim() : '?';
    }
    return `${ep.label || 'Point sur la carte'} · ${fmtAlt(G.nodes[ep.node][2])}`;
  }

  // Position du repère : haut d'une piste au départ, bas à l'arrivée ; gare aval / amont pour une remontée
  function anchorOf(which, ep) {
    if (ep.kind === 'piste') {
      const { top, bottom } = groupEnds(G, pistes, ep.id);
      const n = which === 'from' ? top : bottom >= 0 ? bottom : top;
      return n >= 0 ? G.nodes[n] : groups.get(ep.id)[0].geometry.coordinates[0];
    }
    if (ep.kind === 'lift') {
      const [a, b] = G.liftNodes[liftById.get(ep.id)];
      return G.nodes[which === 'from' ? a : b];
    }
    return G.nodes[ep.node];
  }

  function setEndpoint(which, ep) {
    state.fixed = false;
    if (state.program) {
      const other = which === 'from' ? 'to' : 'from';
      state.program = null;
      state[other] = null;
      markers[other].remove();
      inputs[other].value = '';
    }
    state[which] = ep;
    inputs[which].value = describe(ep);
    const c = anchorOf(which, ep);
    markers[which].setLngLat([c[0], c[1]]).addTo(map);
    compute(true);
  }

  $('#rSwap').onclick = () => {
    if (state.program) return;
    const { from, to } = state;
    state.from = state.to = null;
    for (const w of ['from', 'to']) {
      markers[w].remove();
      inputs[w].value = '';
    }
    if (to) setEndpoint('from', to);
    if (from) setEndpoint('to', from);
  };

  for (const b of document.querySelectorAll('#tab-route .pick')) {
    b.onclick = () => {
      state.pick = state.pick === b.dataset.pick ? null : b.dataset.pick;
      document.querySelectorAll('#tab-route .pick').forEach((x) => x.classList.toggle('on', x.dataset.pick === state.pick));
      const banner = $('#pickBanner');
      banner.hidden = !state.pick;
      banner.textContent = state.pick === 'from' ? 'Touche la carte pour choisir le départ' : "Touche la carte pour choisir l'arrivée";
    };
  }
  const stopPick = () => {
    state.pick = null;
    $('#pickBanner').hidden = true;
    document.querySelectorAll('#tab-route .pick').forEach((x) => x.classList.remove('on'));
  };
  document.addEventListener('keydown', (e) => e.key === 'Escape' && stopPick());

  function handleMapClick(e, f) {
    if (!state.pick) return false;
    const which = state.pick;
    stopPick();
    if (f && f.source === 'lifts') setEndpoint(which, { kind: 'lift', id: f.properties.id });
    else if (f && f.source === 'pistes' && f.properties.name) setEndpoint(which, { kind: 'piste', id: f.properties.group });
    else {
      const n = nearestNode(G, [e.lngLat.lng, e.lngLat.lat], 500);
      if (n < 0) {
        showMessage('Aucune piste ni remontée à moins de 500 m de ce point.');
        return true;
      }
      setEndpoint(which, { kind: 'node', node: n });
    }
    return true;
  }

  $('#rLevel').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-level]');
    if (!b) return;
    state.level = b.dataset.level;
    for (const x of $('#rLevel').children) x.classList.toggle('on', x === b);
    compute(false);
  });
  $('#rNoDrag').addEventListener('change', (e) => {
    state.noDrag = e.target.checked;
    compute(false);
  });

  /* ----- Calcul ----- */
  const liftEdge = (li) => {
    const [a] = G.liftNodes[li];
    const e = G.adj[a].find((x) => x.kind === 'lift' && x.li === li);
    return { from: a, ...e };
  };

  // pistes et remontées fermées à éviter, si le direct est disponible
  const closed = () => (state.onlyOpen && live.usable() ? live.shut() : null);
  $('#rOpen').addEventListener('change', (e) => {
    state.onlyOpen = e.target.checked;
    compute(false);
  });
  live.onUpdate(() => {
    $('#rOpenRow').hidden = !live.usable();
    if (state.steps.length && !flying && !state.fixed) compute(false);
  });

  function compute(fly) {
    stopFlyover();
    if (state.program) return computeProgram(fly);
    if (!state.from || !state.to) return render(null);
    const opts = { allowed: LEVELS[state.level], noDrag: state.noDrag, avoid: closed() };
    const head = [];
    let start, target;
    const tail = [];
    const warn = [];

    const f = state.from;
    if (f.kind === 'lift') {
      const li = liftById.get(f.id);
      head.push(liftEdge(li));
      start = G.liftNodes[li][1];
    } else if (f.kind === 'piste') start = groupEnds(G, pistes, f.id).top;
    else start = f.node;

    const t = state.to;
    if (t.kind === 'lift') {
      const li = liftById.get(t.id);
      target = G.liftNodes[li][0];
      tail.push(liftEdge(li));
    } else if (t.kind === 'piste') {
      const { top, bottom } = groupEnds(G, pistes, t.id);
      target = top;
      const d = groups.get(t.id)[0].properties.difficulty;
      if (LEVELS[state.level] && !LEVELS[state.level].has(d)) warn.push(`La piste d'arrivée est ${DIFF[d]?.label.toLowerCase()}, hors de ton filtre de niveau.`);
      const down = shortestPath(G, top, bottom, { onlyGroup: t.id });
      if (down) tail.push(...down);
    } else target = t.node;

    if (start == null || start < 0 || target == null || target < 0) return render({ error: "Ce point n'est relié à aucune piste." });
    for (const [e, w] of [[f, 'de départ'], [t, "d'arrivée"]]) {
      const s = opts.avoid && e.id && live.of(e.kind, e.id);
      if (s && live.isShut(s)) warn.push(`${e.kind === 'lift' ? 'La remontée' : 'La piste'} ${w} n'est pas ouverte en ce moment.`);
    }
    const main = shortestPath(G, start, target, opts);
    if (!main && opts.avoid && shortestPath(G, start, target, { ...opts, avoid: null })) return render({ error: "Pas de trajet possible avec ce qui est ouvert en ce moment.", blocked: true });
    if (!main) {
      const lvl = LEVEL_TEXT[state.level];
      return render({
        error: lvl || state.noDrag
          ? `Pas d'itinéraire possible ${lvl}${state.noDrag ? (lvl ? ' et ' : '') + 'sans téléski' : ''}. Essaie un niveau plus large.`
          : "Pas d'itinéraire trouvé entre ces deux points (secteurs non reliés dans les données).",
      });
    }
    render({ path: [...head, ...main, ...tail], warn }, fly);
  }

  /* ----- Programme de la journée : enchaîner des pistes et remontées dans l'ordre ----- */
  function showProgram(items) {
    if (!items.length) return;
    state.program = items.map((x) => ({ ...x }));
    state.from = items[0];
    state.to = items[items.length - 1];
    inputs.from.value = describe(items[0]);
    inputs.to.value = describe(items[items.length - 1]);
    const a = anchorOf('from', items[0]), b = anchorOf('to', items[items.length - 1]);
    markers.from.setLngLat([a[0], a[1]]).addTo(map);
    markers.to.setLngLat([b[0], b[1]]).addTo(map);
    computeProgram(true);
  }

  function computeProgram(fly) {
    const opts = { allowed: LEVELS[state.level], noDrag: state.noDrag, avoid: closed() };
    const path = [];
    const warn = [];
    let cur = null;
    for (const it of state.program) {
      let start, end, doing;
      if (it.kind === 'lift') {
        const li = liftById.get(it.id);
        if (li == null) continue;
        [start, end] = G.liftNodes[li];
        doing = [liftEdge(li)];
      } else {
        const { top, bottom } = groupEnds(G, pistes, it.id);
        if (top < 0) continue;
        start = top;
        doing = shortestPath(G, top, bottom, { onlyGroup: it.id }) || [];
        end = doing.length ? bottom : top;
      }
      if (cur != null && cur !== start) {
        const leg = shortestPath(G, cur, start, opts);
        if (!leg && opts.avoid && shortestPath(G, cur, start, { ...opts, avoid: null })) return render({ error: `« ${describe(it)} » n'est pas accessible avec ce qui est ouvert en ce moment.`, blocked: true });
        if (!leg) return render({ error: `Pas de liaison possible vers « ${describe(it)} » avec ce niveau. Change l'ordre ou élargis le niveau.` });
        path.push(...leg);
      }
      path.push(...doing);
      cur = end;
    }
    const note = `Programme de la journée : ${state.program.length} étape${state.program.length > 1 ? 's' : ''}, liaisons comprises.`;
    render({ path, warn, note }, fly);
  }

  /* ----- Étapes ----- */
  function edgeCoords(e) {
    if (e.kind === 'lift') return lifts.features[e.li].geometry.coordinates;
    return [G.nodes[e.from], G.nodes[e.to]];
  }

  function buildSteps(path) {
    let steps = [];
    for (const e of path) {
      const pp = e.kind === 'piste' ? pistes.features[e.fi].properties : null;
      const key = e.kind === 'lift' ? 'l' + e.li : e.kind === 'piste' ? (pp.name ? 'g' + e.group : 'u' + e.diff) : 'link';
      let s = steps[steps.length - 1];
      if (!s || s.key !== key) {
        s = { key, kind: e.kind === 'piste' && !pp.name ? 'liaison' : e.kind, edges: [], dist: 0, time: 0, coords: [] };
        if (e.kind === 'lift') s.lift = lifts.features[e.li].properties;
        if (e.kind === 'piste') Object.assign(s, { name: pp.name, diff: e.diff, group: e.group });
        steps.push(s);
      }
      s.edges.push(e);
      s.dist += e.dist;
      s.time += e.cost;
      const c = edgeCoords(e);
      s.coords.push(...(s.coords.length ? c.slice(1) : c));
    }
    // les petites liaisons sont rattachées à l'étape voisine
    const small = (s) => (s.kind !== 'lift' && s.dist < 60) || (s.kind === 'link' && s.dist < 120) || (s.kind === 'liaison' && s.dist < 150);
    const merged = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const host = merged[merged.length - 1];
      if (small(s) && (host || steps[i + 1])) {
        if (host) {
          host.dist += s.dist; host.time += s.time; host.coords.push(...s.coords.slice(1)); host.extra = (host.extra || 0) + s.time;
        } else {
          const nx = steps[i + 1];
          nx.dist += s.dist; nx.time += s.time; nx.coords = [...s.coords, ...nx.coords.slice(1)];
        }
        continue;
      }
      if (host && host.key === s.key) {
        host.dist += s.dist; host.time += s.time; host.coords.push(...s.coords.slice(1));
        continue;
      }
      merged.push(s);
    }
    steps = merged;
    for (const s of steps) {
      s.zStart = s.coords[0][2];
      s.zEnd = s.coords[s.coords.length - 1][2];
      s.color = s.kind === 'lift' ? LIFT_COLOR : s.kind === 'link' ? '#6b7280' : DIFF[s.diff]?.color || '#7a7a7a';
    }
    return steps;
  }

  function stepHtml(s, i) {
    const dz = Math.round(s.zEnd - s.zStart);
    const dzTxt = dz >= 0 ? `↑ +${dz} m` : `↓ ${-dz} m`;
    let icon, title;
    if (s.kind === 'lift') {
      icon = `<span class="sicon lift">${ico('cable-car')}</span>`;
      title = `Prendre le ${esc(s.lift.liftLabel.toLowerCase())} <b>${esc(s.lift.name || 'sans nom')}</b>`;
    } else if (s.kind === 'piste') {
      const d = DIFF[s.diff] || DIFF.inconnue;
      icon = `<span class="sicon" style="--c:${d.css}">${ico('arrow-down-right')}</span>`;
      title = `Descendre la ${d.label.toLowerCase()} <b>${esc(s.name)}</b>`;
    } else if (s.kind === 'liaison') {
      const d = DIFF[s.diff] || DIFF.inconnue;
      icon = `<span class="sicon thin" style="--c:${d.css}">${ico('arrow-down-right')}</span>`;
      title = `Suivre la liaison ${d.label.toLowerCase()}`;
    } else {
      icon = `<span class="sicon walk">${ico('footprints')}</span>`;
      title = 'Rejoindre à pied / en poussant';
    }
    return `<li data-step="${i}">${icon}<div><div class="stitle">${title}</div>
      <div class="smeta">${fmtLen(s.dist)} · ${dzTxt} · ${fmtDur(s.time)}${s.kind === 'lift' ? ' (attente comprise)' : ''}</div></div></li>`;
  }

  // atténue les autres pistes pour faire ressortir l'itinéraire
  const dim = (on) => setDim('route', on);

  function showMessage(msg) {
    $('#rOut').innerHTML = `<p class="route-msg">${esc(msg)}</p>`;
  }

  function render(res, fly) {
    const src = map.getSource('route');
    if (!res || res.error) {
      state.steps = [];
      state.coords = [];
      src?.setData(empty);
      dim(false);
      if (res?.error) {
        showMessage(res.error);
        if (res.blocked) {
          $('#rOut').insertAdjacentHTML('beforeend', '<div class="btns"><button class="btn ghost" id="rIgnore">Voir le trajet quand même</button></div>');
          $('#rIgnore').onclick = () => $('#rOpen').click();
        }
      }
      else $('#rOut').innerHTML = '';
      return;
    }
    const steps = buildSteps(res.path);
    state.steps = steps;
    state.coords = steps.flatMap((s, i) => (i ? s.coords.slice(1) : s.coords));
    src?.setData({
      type: 'FeatureCollection',
      features: steps.map((s, i) => ({ type: 'Feature', properties: { color: s.color, step: i }, geometry: { type: 'LineString', coordinates: s.coords } })),
    });
    clearSelection();
    dim(true);

    const time = steps.reduce((a, s) => a + s.time, 0);
    const dist = steps.reduce((a, s) => a + s.dist, 0);
    let up = 0, down = 0;
    for (const s of steps) {
      const dz = s.zEnd - s.zStart;
      if (s.kind === 'lift') up += Math.max(0, dz);
      else down += Math.max(0, -dz);
    }
    const nLifts = steps.filter((s) => s.kind === 'lift').length;
    const nPistes = steps.filter((s) => s.kind === 'piste').length;
    const end = state.coords[state.coords.length - 1];

    $('#rOut').innerHTML = `
      <div class="route-sum">
        <div class="big">${steps.length ? fmtDur(time) : '0 min'}<span>temps estimé</span></div>
        <div class="stats">
          <div class="stat"><b>${fmtLen(dist)}</b><span>Distance</span></div>
          <div class="stat"><b>${nLifts}</b><span>Remontée${nLifts > 1 ? 's' : ''}</span></div>
          <div class="stat"><b>${fmtAlt(up)}</b><span>Montée</span></div>
          <div class="stat"><b>${fmtAlt(down)}</b><span>Descente à ski</span></div>
        </div>
      </div>
      ${res.note ? `<p class="route-msg">${esc(res.note)}</p>` : ''}
      ${res.warn.map((w) => `<p class="route-msg warn">${esc(w)}</p>`).join('')}
      <div class="btns">
        <button id="rFly" class="btn primary" ${steps.length ? '' : 'disabled'}>${FLY}</button>
        <button id="rClear" class="btn ghost">Effacer</button>
      </div>
      <h2 class="steps-h">Étapes</h2>
      <ol class="steps">
        <li class="endpoint"><span class="pin a">A</span><div><div class="stitle">${esc(inputs.from.value)}</div><div class="smeta">${fmtAlt(steps[0]?.zStart ?? anchorOf('from', state.from)[2])}</div></div></li>
        ${steps.map(stepHtml).join('')}
        <li class="endpoint"><span class="pin b">B</span><div><div class="stitle">${esc(inputs.to.value)}</div><div class="smeta">${fmtAlt(end?.[2] ?? anchorOf('to', state.to)[2])}</div></div></li>
      </ol>
      <p class="hint">Temps estimé pour un skieur moyen, pauses courtes et attente aux remontées (~${Math.round(LIFT_WAIT / 60)} min) comprises.</p>`;
    $('#rFly').onclick = () => (flying ? stopFlyover() : startFlyover());
    $('#rClear').onclick = clear;
    for (const li of document.querySelectorAll('.steps li[data-step]')) {
      li.onclick = () => {
        const s = steps[Number(li.dataset.step)];
        flyToBounds(bboxOfCoords(s.coords), { maxZoom: 15.5, elev: (s.zStart + s.zEnd) / 2 });
      };
    }
    if (fly && matchMedia('(max-width: 760px)').matches) $('#rOut').scrollIntoView({ block: 'start' });
    if (fly && state.coords.length > 1) {
      const zs = state.coords.map((c) => c[2]);
      flyToBounds(bboxOfCoords(state.coords), { maxZoom: 15, zoomOffset: -0.4, elev: (Math.min(...zs) + Math.max(...zs)) / 2 });
    }
  }

  function clear() {
    stopFlyover();
    state.fixed = false;
    state.program = null;
    state.from = state.to = null;
    for (const w of ['from', 'to']) {
      markers[w].remove();
      inputs[w].value = '';
    }
    render(null);
  }

  /* ----- Survol caméra ----- */
  let flying = false;
  let raf = 0;
  function startFlyover() {
    const pts = state.coords;
    if (pts.length < 2) return;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hav(pts[i - 1], pts[i]));
    const total = cum[cum.length - 1];
    // étape correspondant à chaque distance
    const stepStarts = [];
    let acc = 0;
    for (const s of state.steps) {
      stepStarts.push(acc);
      for (let i = 1; i < s.coords.length; i++) acc += hav(s.coords[i - 1], s.coords[i]);
    }
    const at = (d) => {
      d = Math.max(0, Math.min(total, d));
      let lo = 0, hi = cum.length - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        cum[m] <= d ? (lo = m) : (hi = m);
      }
      const t = (d - cum[lo]) / (cum[hi] - cum[lo] || 1);
      const a = pts[lo], b = pts[hi];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    };
    const bearingOf = (a, b) => {
      const toR = Math.PI / 180;
      const y = Math.sin((b[0] - a[0]) * toR) * Math.cos(b[1] * toR);
      const x = Math.cos(a[1] * toR) * Math.sin(b[1] * toR) - Math.sin(a[1] * toR) * Math.cos(b[1] * toR) * Math.cos((b[0] - a[0]) * toR);
      return Math.atan2(y, x) / toR;
    };
    // vitesse simulée : ~25 à 120 s selon la longueur
    const duration = Math.min(120000, Math.max(25000, (total / 90) * 1000));
    const exag = () => Number($('#exag').value);
    const smoothZ = (d) => (at(d - 60)[2] + at(d)[2] + at(d + 60)[2]) / 3;

    flying = true;
    $('#rFly').innerHTML = `${ico('square')}Arrêter le survol`;
    $('#flyBar').hidden = false;
    $('#info').hidden = true;
    const p0 = at(0);
    let bearing = bearingOf(p0, at(300));
    map.flyTo({ center: [p0[0], p0[1]], zoom: 15.3, pitch: 64, bearing, elevation: smoothZ(0) * exag(), duration: 2000 });
    map.once('moveend', () => {
      if (!flying) return;
      const t0 = performance.now();
      let lastStep = -1;
      const frame = (now) => {
        if (!flying) return;
        const k = Math.min(1, (now - t0) / duration);
        const d = total * k;
        const p = at(d);
        const target = bearingOf(p, at(d + 350));
        let diff = ((target - bearing + 540) % 360) - 180;
        bearing += diff * 0.06;
        map.jumpTo({ center: [p[0], p[1]], bearing, pitch: 64, zoom: 15.3, elevation: smoothZ(d) * exag() });
        $('#flyProg').style.width = (k * 100).toFixed(1) + '%';
        let si = 0;
        while (si + 1 < stepStarts.length && stepStarts[si + 1] <= d) si++;
        if (si !== lastStep) {
          lastStep = si;
          const li = document.querySelector(`.steps li[data-step="${si}"]`);
          document.querySelectorAll('.steps li.now').forEach((x) => x.classList.remove('now'));
          li?.classList.add('now');
          li?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          $('#flyStep').innerHTML = li?.querySelector('.stitle')?.innerHTML || '';
        }
        if (k < 1) raf = requestAnimationFrame(frame);
        else stopFlyover();
      };
      raf = requestAnimationFrame(frame);
    });
  }
  function stopFlyover() {
    if (!flying) return;
    flying = false;
    cancelAnimationFrame(raf);
    $('#flyBar').hidden = true;
    document.querySelectorAll('.steps li.now').forEach((x) => x.classList.remove('now'));
    const b = $('#rFly');
    if (b) b.innerHTML = FLY;
  }
  $('#flyStop').onclick = stopFlyover;
  // l'utilisateur reprend la main : on arrête le survol
  for (const ev of ['mousedown', 'wheel', 'touchstart']) map.getCanvasContainer().addEventListener(ev, stopFlyover);

  // départ depuis ma position GPS
  function setFromPosition(lng, lat) {
    const n = nearestNode(G, [lng, lat], 500);
    if (n < 0) {
      showMessage('Tu es à plus de 500 m des pistes et remontées.');
      return false;
    }
    setEndpoint('from', { kind: 'node', node: n, label: 'Ma position' });
    return true;
  }

  /** Affiche un trajet déjà calculé ailleurs (retour au point de départ). */
  function showPath({ path, from, to, fromLabel, toLabel, note, warn = [] }) {
    stopFlyover();
    state.program = null;
    state.from = { kind: 'node', node: from, label: fromLabel };
    state.to = { kind: 'node', node: to, label: toLabel };
    for (const w of ['from', 'to']) {
      inputs[w].value = describe(state[w]);
      const c = anchorOf(w, state[w]);
      markers[w].setLngLat([c[0], c[1]]).addTo(map);
    }
    state.fixed = true;
    render({ path, warn, note }, true);
  }

  function setPoint(which, lng, lat, label) {
    const n = nearestNode(G, [lng, lat], 500);
    if (n < 0) return showMessage(`${label} est trop loin des pistes pour calculer un itinéraire.`);
    setEndpoint(which, { kind: 'node', node: n, label });
  }

  return {
    message: showMessage,
    showPath,
    setPoint,
    setFromPosition,
    showProgram,
    handleMapClick,
    picking: () => !!state.pick,
    setEndpoint: (which, { kind, id }) => setEndpoint(which, { kind, id }),
    graph: G,
    state,
    compute,
  };
}

function pinEl(text, cls) {
  const el = document.createElement('div');
  el.className = 'map-pin ' + cls;
  el.innerHTML = `<span>${text}</span>`;
  return el;
}
