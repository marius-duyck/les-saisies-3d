/* Ouverture des pistes et remontées en direct (bulletin officiel de l'Espace Diamant).
   Le bulletin est relu toutes les 10 à 20 minutes par GitHub et déposé sur la branche « live ». */
import { $, esc } from './util.js';

const URL_LIVE = 'https://raw.githubusercontent.com/marius-duyck/les-saisies-3d/live/live.json';
const KEY = 'direct-v1';
const MAX_AGE = 100; // min : au-delà, on ne se fie plus au direct
export const STATE = { o: 'Ouverte', p: 'Ouverture prévue', r: 'Ouverture retardée', a: 'À l\'arrêt', f: 'Fermée', h: 'Fermée pour la saison' };
const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
export function parisNow(date = new Date()) {
  const p = Object.fromEntries(parts.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}
export const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
export const hhmm = (m) => `${Math.floor(m / 60)}h${String(Math.round(m) % 60).padStart(2, '0')}`;

export function initLive({ map, pistes, lifts, names, usual }) {
  const liftIndex = new Map(lifts.features.map((f, i) => [f.properties.id, i]));
  const segs = new Map(); // piste → tronçons
  for (const f of pistes.features) segs.set(f.properties.group, [...(segs.get(f.properties.group) || []), f.properties.id]);
  const byLift = new Map(), byPiste = new Map();
  const listeners = [];
  let data = null, shown = true;

  function digest() {
    byLift.clear();
    byPiste.clear();
    for (const x of data?.items || []) {
      const c = names[`${x.s}|${x.n}`];
      for (const id of c?.l || []) byLift.set(id, merge(byLift.get(id), x));
      for (const id of c?.p || []) byPiste.set(id, merge(byPiste.get(id), x));
    }
  }
  // une piste de l'app peut correspondre à deux lignes du bulletin (partie haute et partie basse)
  function merge(a, x) {
    const v = { e: x.e, h: x.h, d: x.d, m: x.m };
    if (!a) return v;
    if (a.e === v.e) return { ...a, m: a.m || v.m };
    const order = 'orpafh';
    const [best, worst] = order.indexOf(a.e) < order.indexOf(v.e) ? [a, v] : [v, a];
    return { ...worst, partly: best.e === 'o', m: a.m || v.m };
  }

  const age = () => {
    if (!data) return Infinity;
    const n = parisNow();
    return data.maj.slice(0, 10) === n.day ? n.min - toMin(data.maj.slice(11)) : Infinity;
  };
  /** Le direct est récent et le domaine tourne : on peut s'y fier pour colorer et calculer. */
  const running = () => data?.items.some((x) => x.t.includes('LIFT') && 'opra'.includes(x.e));
  const usable = () => shown && age() < MAX_AGE && running();
  const isShut = (s) => !!s && 'frah'.includes(s.e);
  const of = (kind, id) => (kind === 'lift' ? byLift : byPiste).get(id);

  function shut() {
    const out = { lifts: new Set(), groups: new Set() };
    for (const [id, s] of byLift) if (isShut(s)) out.lifts.add(liftIndex.get(id));
    for (const [g, s] of byPiste) if (isShut(s)) out.groups.add(g);
    return out;
  }

  /** Heures de fermeture en secondes : celles du jour, sinon les plus récentes connues. */
  function closing() {
    const lift = new Map(), group = new Map();
    const today = data && data.maj.slice(0, 10) === parisNow().day;
    for (const [id, h] of Object.entries(usual.l)) lift.set(liftIndex.get(id), toMin(h[1]) * 60);
    for (const [g, h] of Object.entries(usual.p)) group.set(g, (toMin(h[1]) + 15) * 60);
    if (data) {
      for (const [id, s] of byLift) if (s.h) lift.set(liftIndex.get(id), toMin(s.h[1]) * 60);
      for (const [g, s] of byPiste) if (s.h) group.set(g, (toMin(s.h[1]) + 15) * 60);
    }
    // remontées sans horaire connu : prudence, 16 h
    lifts.features.forEach((f, i) => lift.has(i) || lift.set(i, 16 * 3600));
    return { lifts: lift, groups: group, end: 16.75 * 3600, today: !!today };
  }

  /* ----- Carte et résumé ----- */
  function paint() {
    const on = usable();
    lifts.features.forEach((f) => map.setFeatureState({ source: 'lifts', id: f.properties.id }, { closed: on && isShut(byLift.get(f.properties.id)) }));
    for (const [g, ids] of segs) {
      const closed = on && isShut(byPiste.get(g));
      for (const id of ids) map.setFeatureState({ source: 'pistes', id }, { closed });
    }
  }
  function summary() {
    const box = $('#liveBox');
    if (!data) return void (box.innerHTML = '<p class="hint">Ouverture des pistes : pas encore reçue. Il faut du réseau au moins une fois.</p>');
    const n = (t) => data.items.filter((x) => t(x.t));
    const pist = n((t) => /^(DOWNHILL|BUMP)/.test(t)), lift = n((t) => /LIFT|GONDOLA|ROPE_TOW|MAGIC/.test(t));
    const open = (l) => l.filter((x) => x.e === 'o').length;
    const a = age(), when = data.maj.slice(11).replace(':', 'h');
    const old = a === Infinity ? `le ${new Date(data.maj).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} à ${when}` : `à ${when}`;
    box.innerHTML = `
      <div class="live-nums"><div><b>${open(pist)}<small>/${pist.length}</small></b><span>pistes ouvertes</span></div><div><b>${open(lift)}<small>/${lift.length}</small></b><span>remontées</span></div>${data.avalanche ? `<div><b>${data.avalanche}<small>/5</small></b><span>avalanche</span></div>` : ''}</div>
      <p class="hint ${a >= MAX_AGE ? 'err' : ''}">${!running() && a !== Infinity ? 'Domaine fermé à cette heure-ci. ' : ''}Bulletin officiel ${old}${a >= MAX_AGE ? ', trop ancien pour filtrer la carte' : ''}.</p>
      ${usable() ? '<button class="btn ghost small" id="liveList">Voir ce qui est fermé</button><div id="liveClosed" hidden></div>' : ''}`;
    const b = $('#liveList');
    if (b) b.onclick = () => {
      const l = $('#liveClosed');
      l.hidden = !l.hidden;
      b.textContent = l.hidden ? 'Voir ce qui est fermé' : 'Masquer la liste';
      if (l.innerHTML) return;
      const rows = [...lift, ...pist].filter(isShut);
      const by = {};
      for (const x of rows) (by[x.s === 'Domaine Alpin' || x.s === 'Remontées Mécaniques' ? 'Les Saisies' : x.s] ||= []).push(x);
      l.innerHTML = Object.entries(by).map(([s, xs]) => `<h3 class="mini-h">${esc(s)}</h3><p class="closed-list">${xs.map((x) => `<span title="${esc(x.m || STATE[x.e])}">${esc(tidy(x.n))}${x.e === 'r' ? ' (retard)' : ''}</span>`).join(', ')}</p>`).join('');
    };
  }
  const tidy = (n) => (n === n.toUpperCase() ? n.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/^(Ts[df]?|Tk|Tc) /, (m) => m.toUpperCase()) : n);

  /** Ligne d'état pour les fiches. */
  function line(kind, id) {
    const s = of(kind, id);
    if (!s || age() === Infinity) return '';
    const n = parisNow().min;
    const cls = s.e === 'o' ? 'open' : s.e === 'p' ? 'soon' : 'closed';
    let t = kind === 'lift' || s.e !== 'o' ? STATE[s.e] : 'Ouverte';
    if (s.partly) t = 'Ouverte en partie';
    if (s.h && s.e === 'o' && n < toMin(s.h[1])) t += ` jusqu'à ${hhmm(toMin(s.h[1]))}`;
    else if (s.h && s.e === 'p') t += ` à ${hhmm(toMin(s.h[0]))}`;
    const more = [s.d && kind === 'piste' ? s.d[0].toUpperCase() + s.d.slice(1) : '', s.m ? s.m[0] + s.m.slice(1).toLowerCase() : ''].filter(Boolean).join('. ');
    return `<p class="resto-state ${cls}">${esc(t)}</p>${more ? `<p class="extra">${esc(more)}</p>` : ''}`;
  }

  function apply(d, save) {
    data = d;
    digest();
    if (save) try { localStorage.setItem(KEY, JSON.stringify(d)); } catch {}
    refresh();
  }
  function refresh() {
    paint();
    summary();
    for (const f of listeners) f();
  }
  async function load() {
    try {
      const r = await fetch(URL_LIVE + '?t=' + Math.floor(Date.now() / 240000), { cache: 'no-store' });
      if (!r.ok) throw 0;
      const d = await r.json();
      if (!data || d.maj > data.maj) return apply(d, true);
    } catch {}
    refresh(); // l'âge des données a changé
  }
  $('#showLive').addEventListener('change', (e) => {
    shown = e.target.checked;
    refresh();
  });
  const start = () => {
    try {
      const old = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (old) apply(old);
      else summary();
    } catch { summary(); }
    load();
    setInterval(() => document.hidden || load(), 4 * 60000);
    document.addEventListener('visibilitychange', () => document.hidden || load());
  };

  return { start, usable, of, isShut, shut, closing, line, age, refresh, onUpdate: (f) => listeners.push(f), get data() { return data; }, apply };
}
