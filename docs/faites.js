/* Pistes cochées : à la main, avec le GPS, ou à partir d'une trace */
import { ico, $, DIFF, hav, lineCoords } from './util.js';

const KEY = 'faites-v1';
const NEAR = 38; // m : on est « sur » la piste
const NEED = 0.7; // part de la piste à parcourir

export function initFaites({ map, pistes, groups, setDim }) {
  let done = {};
  try { done = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch {}
  const named = [...groups].filter(([, f]) => f[0].properties.name && f[0].properties.difficulty !== 'freeride' && f.some((x) => !x.properties.area)).map(([g, f]) => ({ g, p: f[0].properties, f: f.filter((x) => !x.properties.area) }));

  // jalons tous les ~80 m le long de chaque piste, rangés par case pour aller vite
  const C = 0.001, cells = new Map(), total = new Map();
  for (const { g, f } of named) {
    let n = 0;
    for (const s of f.flatMap(lineCoords)) {
      let acc = 80;
      for (let i = 0; i < s.length; i++) {
        if (i) acc += hav(s[i - 1], s[i]);
        if (acc < 80) continue;
        acc = 0;
        const k = Math.floor(s[i][0] / C) + ':' + Math.floor(s[i][1] / C);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push([s[i][0], s[i][1], g, n++]);
      }
    }
    total.set(g, n);
  }
  let seen = new Map(); // jalons déjà passés aujourd'hui

  /** Un point GPS ; renvoie les pistes terminées avec ce point. */
  function pass(lng, lat, into = seen) {
    const cx = Math.floor(lng / C), cy = Math.floor(lat / C), out = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const [x, y, g, i] of cells.get(cx + dx + ':' + (cy + dy)) || []) {
          if (hav([lng, lat], [x, y]) > NEAR) continue;
          if (!into.has(g)) into.set(g, new Set());
          const s = into.get(g), before = s.size;
          s.add(i);
          if (s.size > before && s.size >= Math.max(2, total.get(g) * NEED) && !done[g]) out.push(g);
        }
    return [...new Set(out)];
  }
  function mark(gs, on = true, how = '') {
    const day = new Date().toLocaleDateString('sv-SE');
    for (const g of gs) on ? (done[g] ||= day) : delete done[g];
    if (!gs.length) return;
    localStorage.setItem(KEY, JSON.stringify(done));
    render();
    if (on && how) toast(`${gs.length === 1 ? groups.get(gs[0])[0].properties.name : gs.length + ' pistes'} ${gs.length === 1 ? 'cochée' : 'cochées'}`);
  }
  function toast(t) {
    const b = $('#toast');
    b.textContent = t;
    b.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => (b.hidden = true), 3500);
  }
  // le GPS ne coche que ce qui est descendu, pas les pistes survolées en télésiège
  let lastZ = null, trend = 0;
  function onGps({ lng, lat, z, onLift }) {
    if (z != null && lastZ != null) trend = trend * 0.7 + (z - lastZ) * 0.3;
    lastZ = z ?? lastZ;
    if (onLift || trend > 0.4) return;
    mark(pass(lng, lat), true, 'gps');
  }
  /** Trace importée : uniquement les portions de descente. */
  function fromTrack(A) {
    const s = new Map(), got = new Set();
    for (const r of A.runs) for (let k = r.start; k <= r.end; k++) for (const g of pass(A.pts[k].lon, A.pts[k].lat, s)) got.add(g);
    mark([...got], true, 'gpx');
    return got.size;
  }

  let only = false;
  function render() {
    const has = named.filter((x) => done[x.g]);
    const km = has.reduce((a, x) => a + x.f.reduce((b, y) => b + y.properties.length, 0), 0) / 1000;
    $('#doneBig').innerHTML = `${has.length}<small> sur ${named.length}</small>`;
    $('#doneBars').innerHTML = ['verte', 'bleue', 'rouge', 'noire'].map((d) => {
      const all = named.filter((x) => x.p.difficulty === d).length, n = has.filter((x) => x.p.difficulty === d).length;
      return `<div style="--c:${DIFF[d].css}"><span class="dot"></span><i style="--w:${all ? (n / all) * 100 : 0}%"></i><small>${n}/${all}</small></div>`;
    }).join('');
    $('#doneHint').textContent = has.length ? `Environ ${Math.round(km)} km de pistes différentes. Avec le GPS allumé, les pistes se cochent toutes seules.` : 'Coche une piste avec le bouton de sa fiche. Avec le GPS allumé, ou en important une trace, elles se cochent toutes seules.';
    for (const { g, f } of named) for (const x of f) map.setFeatureState({ source: 'pistes', id: x.properties.id }, { done: !!done[g] });
    document.querySelectorAll('[data-done]').forEach(button);
  }
  function button(b) {
    const on = !!done[b.dataset.id];
    b.classList.toggle('on', on);
    b.title = on ? 'Piste faite : décocher' : 'Marquer comme faite';
    b.setAttribute('aria-pressed', on);
  }
  $('#info').addEventListener('click', (e) => {
    const b = e.target.closest('[data-done]');
    if (b) mark([b.dataset.id], !done[b.dataset.id]);
  });
  new MutationObserver(() => document.querySelectorAll('#info [data-done]').forEach(button)).observe($('#infoBody'), { childList: true });
  $('#doneOnly').onchange = (e) => {
    only = e.target.checked;
    setDim('done', only);
  };
  render();
  return { onGps, fromTrack, mark, isDone: (g) => !!done[g], get count() { return Object.keys(done).length; }, toast };
}
