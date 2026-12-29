/* Où skier maintenant : classe les pistes selon l'ouverture, le soleil, le vent, le damage et la distance */
import { $, esc, DIFF, fmtDur } from './util.js';
import { shortestPath, groupEnds, nearestNode } from './routing.js';
import { parisNow } from './live.js';

const LEVELS = { all: null, nonoire: ['verte', 'bleue', 'rouge'], vb: ['verte', 'bleue'], v: ['verte'] };
const DIRS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];

export function initConseils({ pistes, groups, live, sun, meteo, gps, route, retour, faites, select }) {
  const G = route.graph;
  const all = [...groups].filter(([, f]) => f[0].properties.name && f[0].properties.difficulty !== 'freeride').map(([g, f]) => {
    const l = f.filter((x) => !x.properties.area);
    // orientation générale de la descente
    let dx = 0, dy = 0;
    for (const x of l) { const c = x.geometry.coordinates; dx += (c.at(-1)[0] - c[0][0]) * 0.7; dy += c.at(-1)[1] - c[0][1]; }
    return { g, p: f[0].properties, l, len: l.reduce((a, x) => a + x.properties.length, 0), top: Math.max(...l.map((x) => x.properties.zmax ?? 0)), aspect: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 };
  }).filter((x) => x.len > 500);
  let level = 'all', skipDone = false, last = null;

  async function run() {
    const box = $('#infoBody');
    const pos = gps.last() || retour.home();
    const fromMe = !!gps.last();
    const now = parisNow(), open = now.min > 8 * 60 + 30 && now.min < 16 * 60 + 45;
    const min = open ? now.min : 10 * 60 + 30; // hors ouverture : on conseille pour la prochaine matinée
    const wx = await meteo.at(open ? 0 : 1, min).catch(() => null);
    const [s0, s1] = await sun.pistesAt([min, Math.min(min + 60, 16 * 60 + 30)], open ? 0 : 1);
    const avoid = live.usable() ? live.shut() : null;
    const from = nearestNode(G, [pos.lng, pos.lat], 900);
    const cloudy = wx && wx.cloud > 75;
    const rows = [];
    for (const x of all) {
      if (LEVELS[level] && !LEVELS[level].includes(x.p.difficulty)) continue;
      if (skipDone && faites.isDone(x.g)) continue;
      const st = live.usable() ? live.of('piste', x.g) : null;
      if (st && live.isShut(st)) continue;
      const mean = (o) => x.l.reduce((a, y) => a + (o[y.properties.id] ?? 0) * y.properties.length, 0) / x.len;
      const a = mean(s0), b = mean(s1);
      let score = 0;
      const why = [];
      if (!cloudy) {
        score += a * 28 + b * 14;
        if (a > 0.7) why.push(b > 0.6 ? 'au soleil' : 'au soleil, plus pour longtemps');
        else if (b > 0.7) why.push('au soleil dans l\'heure');
        else if (a < 0.2) why.push('à l\'ombre');
      }
      if (wx && wx.wind >= 25) {
        // le vent vient de wx.dir ; un versant tourné à l'opposé est abrité
        const off = Math.abs(((x.aspect - wx.dir + 540) % 360) - 180);
        score += off > 110 ? 18 : off < 60 ? -18 : 0;
        if (off > 110) why.push('abritée du vent');
        else if (off < 60 && wx.wind > 35) why.push('exposée au vent');
      }
      if (wx && wx.temp > 2 && x.top > 1800) { score += 8; why.push('neige plus froide en altitude'); }
      if (st?.d) {
        const good = st.d.startsWith('damée');
        score += st.d === 'damée ce matin' ? 14 : good && st.d !== 'damée en partie' ? 10 : st.d === 'non damée' ? -10 : 0;
        why.push(st.d);
      }
      if (st?.e === 'o') score += 8;
      score += Math.min(12, x.len / 200);
      if (!faites.isDone(x.g) && faites.count) score += 4;
      rows.push({ ...x, score, why, st });
    }
    rows.sort((a, b) => b.score - a.score);
    // trajet jusqu'aux mieux placées, puis on tient compte du temps
    const best = [];
    for (const r of rows.slice(0, 40)) {
      const { top } = groupEnds(G, pistes, r.g);
      const p = from >= 0 && top >= 0 ? shortestPath(G, from, top, { avoid }) : null;
      if (!p) continue;
      r.time = p.reduce((a, e) => a + e.cost, 0);
      r.score -= r.time / 60 * 0.75;
      best.push(r);
    }
    best.sort((a, b) => b.score - a.score);
    // on évite de proposer cinq voisines du même versant
    const pick = [];
    for (const r of best) {
      const c = r.l[0].geometry.coordinates[0];
      if (pick.filter((q) => Math.hypot((q.c[0] - c[0]) * 77.6, (q.c[1] - c[1]) * 111.3) < 0.7).length >= 2) continue;
      pick.push({ ...r, c });
      if (pick.length === 7) break;
    }
    last = pick;
    const sky = wx ? `${wx.label}, ${Math.round(wx.temp)}° au sommet, vent ${Math.round(wx.wind)} km/h ${wx.wind >= 25 ? 'de ' + DIRS[Math.round(wx.dir / 45) % 8] : ''}` : 'Météo indisponible, classement selon le soleil et la distance';
    box.innerHTML = `
      <header class="i-head"><div><h3>${open ? 'Où skier maintenant' : 'Où skier demain matin'}</h3><p class="where">${esc(sky)}</p></div></header>
      <div class="seg adv" id="advLevel">${[['all', 'Tous'], ['nonoire', 'Sans noires'], ['vb', 'Vertes et bleues'], ['v', 'Vertes']].map(([k, t]) => `<button data-l="${k}" class="${k === level ? 'on' : ''}">${t}</button>`).join('')}</div>
      <label class="row-switch">Seulement les pistes pas encore faites<input type="checkbox" role="switch" id="advDone" ${skipDone ? 'checked' : ''} /></label>
      <ol class="advice">${pick.map((r) => `<li data-g="${r.g}" tabindex="0"><span class="dot" style="--c:${DIFF[r.p.difficulty].css}"></span><span class="grow"><b>${esc(r.p.name)}</b><small>${esc(cap(r.why.slice(0, 3).join(', ') || 'bien placée'))}</small></span><small>${r.time < 90 ? 'tout près' : fmtDur(r.time)}</small></li>`).join('') || '<li class="empty-hint">Aucune piste ouverte et accessible ne correspond.</li>'}</ol>
      <p class="extra">Temps ${fromMe ? 'depuis ta position' : 'depuis ' + esc(retour.home().name)}. ${live.usable() ? 'Seules les pistes accessibles et non fermées sont proposées.' : 'Ouverture des pistes inconnue pour le moment : vérifie sur place.'}</p>`;
    $('#advLevel').onclick = (e) => { const b = e.target.closest('[data-l]'); if (b) { level = b.dataset.l; run(); } };
    $('#advDone').onchange = (e) => { skipDone = e.target.checked; run(); };
    box.querySelector('.advice').onclick = (e) => { const li = e.target.closest('[data-g]'); if (li) select('piste', li.dataset.g, { fly: true }); };
  }
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  return { run, get last() { return last; } };
}
