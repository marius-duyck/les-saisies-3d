/* Graphe du domaine et calcul d'itinéraires (pistes en descente, remontées en montée) */
import { hav, DRAG_TYPES, liftSeconds } from './util.js';

// Vitesses moyennes de descente, pauses courtes comprises (m/s, distance horizontale)
const SKI_SPEED = { verte: 4.2, bleue: 5, rouge: 5.5, noire: 5, freeride: 3.3, inconnue: 4.2 };
export const LIFT_WAIT = 150; // attente moyenne au départ d'une remontée (s)
const WALK_SPEED = 1.1; // déplacement à pied / en poussant (m/s)
const STEP = 25; // densification des pistes (m)
const LINK_PISTE = 40; // rayon de raccordement entre pistes (m)
const LINK_LIFT = 80; // rayon de raccordement autour des gares (m)
const MAX_CLIMB = 8; // dénivelé positif toléré à pied (m)

class Heap {
  constructor() { this.a = []; }
  push(x) {
    const a = this.a; a.push(x);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
  get size() { return this.a.length; }
}

function densify(coords) {
  const out = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1], b = coords[i];
    const n = Math.ceil(hav(a, b) / STEP);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * t]);
    }
  }
  return out;
}

export function buildGraph(pistes, lifts) {
  const nodes = []; // [lng, lat, z]
  const keyIdx = new Map();
  const adj = [];
  const nodeFeat = []; // pour chaque nœud : ensemble des éléments qui passent par lui
  const grid = new Map();
  const CELL = 0.0012;
  const cellKey = (x, y) => Math.floor(x / CELL) + ':' + Math.floor(y / CELL);

  function node(c, feat) {
    const k = c[0].toFixed(6) + ',' + c[1].toFixed(6);
    let i = keyIdx.get(k);
    if (i === undefined) {
      i = nodes.length;
      nodes.push([c[0], c[1], c[2] ?? 0]);
      adj.push([]);
      nodeFeat.push(new Set());
      keyIdx.set(k, i);
      const ck = cellKey(c[0], c[1]);
      if (!grid.has(ck)) grid.set(ck, []);
      grid.get(ck).push(i);
    }
    nodeFeat[i].add(feat);
    return i;
  }
  const addEdge = (from, to, e) => adj[from].push({ to, ...e });

  const pisteInfo = []; // par piste : liste de nœuds (ordre de descente)
  const endpoints = []; // [nœud, rayon]

  pistes.features.forEach((f, fi) => {
    const p = f.properties;
    if (p.area || f.geometry.type !== 'LineString') return;
    const pts = densify(f.geometry.coordinates);
    const fid = 'p' + fi;
    const ids = pts.map((c) => node(c, fid));
    const speed = SKI_SPEED[p.difficulty] ?? 4.2;
    const z0 = pts[0][2], z1 = pts[pts.length - 1][2];
    const flat = Math.abs(z0 - z1) < 12 && Math.max(...pts.map((c) => c[2])) - Math.max(z0, z1) < 10;
    for (let i = 1; i < ids.length; i++) {
      if (ids[i] === ids[i - 1]) continue;
      const d = hav(pts[i - 1], pts[i]);
      const e = { kind: 'piste', fi, group: p.group, diff: p.difficulty, dist: d, cost: d / speed };
      addEdge(ids[i - 1], ids[i], e);
      if (flat) addEdge(ids[i], ids[i - 1], { ...e, reverse: true });
    }
    pisteInfo[fi] = ids;
    endpoints.push([ids[0], LINK_PISTE], [ids[ids.length - 1], LINK_PISTE]);
  });

  const liftNodes = [];
  lifts.features.forEach((f, li) => {
    const p = f.properties;
    const c = f.geometry.coordinates;
    const fid = 'l' + li;
    const a = node(c[0], fid), b = node(c[c.length - 1], fid);
    addEdge(a, b, { kind: 'lift', li, drag: DRAG_TYPES.includes(p.liftType), dist: p.length, cost: liftSeconds(p) + LIFT_WAIT });
    liftNodes[li] = [a, b];
    endpoints.push([a, LINK_LIFT], [b, LINK_LIFT]);
  });

  // Raccordements à pied entre éléments proches (gares ↔ pistes, bouts de pistes ↔ pistes)
  const near = (i, r) => {
    const [x, y] = nodes[i];
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    const out = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(cx + dx + ':' + (cy + dy)) || []) {
          if (j === i) continue;
          const d = hav(nodes[i], nodes[j]);
          if (d <= r) out.push([j, d]);
        }
    return out;
  };
  const linked = new Set();
  for (const [e, r] of endpoints) {
    // par élément voisin, on ne garde que le nœud le plus proche
    const best = new Map();
    for (const [j, d] of near(e, r)) {
      for (const f of nodeFeat[j]) {
        if (nodeFeat[e].has(f)) continue;
        if (!best.has(f) || best.get(f)[1] > d) best.set(f, [j, d]);
      }
    }
    for (const [j, d] of best.values()) {
      const link = (a, b) => {
        const k = a + '>' + b;
        if (linked.has(k) || nodes[b][2] > nodes[a][2] + MAX_CLIMB) return;
        linked.add(k);
        addEdge(a, b, { kind: 'link', dist: d, cost: d / WALK_SPEED });
      };
      link(e, j);
      link(j, e);
    }
  }

  return { nodes, adj, grid, CELL, pisteInfo, liftNodes, nodeFeat };
}

/** Nœud le plus proche d'un point (dans un rayon max en mètres). */
export function nearestNode(G, lngLat, maxDist = 400) {
  let best = -1, bd = Infinity;
  const cx = Math.floor(lngLat[0] / G.CELL), cy = Math.floor(lngLat[1] / G.CELL);
  const R = Math.ceil(maxDist / 90);
  for (let dx = -R; dx <= R; dx++)
    for (let dy = -R; dy <= R; dy++)
      for (const j of G.grid.get(cx + dx + ':' + (cy + dy)) || []) {
        const d = hav(lngLat, G.nodes[j]);
        if (d < bd) { bd = d; best = j; }
      }
  return bd <= maxDist ? best : -1;
}

/**
 * Plus court chemin (en temps). opts.allowed : difficultés autorisées,
 * opts.noDrag : éviter les téléskis, opts.onlyGroup : rester sur une piste donnée,
 * opts.avoid : { lifts, groups } fermés, opts.t0 et opts.closing : heure de départ (s) et
 * heures de fermeture, pour ne garder que les trajets encore faisables.
 */
export function shortestPath(G, from, to, opts = {}) {
  if (from === to) return [];
  const n = G.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Array(n);
  const heap = new Heap();
  dist[from] = 0;
  heap.push([0, from]);
  while (heap.size) {
    const [d, u] = heap.pop();
    if (d > dist[u]) continue;
    if (u === to) break;
    for (const e of G.adj[u]) {
      if (e.kind === 'piste') {
        if (opts.onlyGroup && e.group !== opts.onlyGroup) continue;
        if (!opts.onlyGroup && opts.allowed && !opts.allowed.has(e.diff) && e.diff !== 'inconnue') continue;
        if (!opts.onlyGroup && opts.avoid?.groups.has(e.group)) continue;
        if (opts.closing && opts.t0 + d > (opts.closing.groups.get(e.group) ?? opts.closing.end)) continue;
      } else if (e.kind === 'lift') {
        if (opts.onlyGroup) continue;
        if (opts.noDrag && e.drag) continue;
        if (opts.avoid?.lifts.has(e.li)) continue;
        if (opts.closing && opts.t0 + d > (opts.closing.lifts.get(e.li) ?? opts.closing.end)) continue;
      }
      const nd = d + e.cost;
      if (nd < dist[e.to]) {
        dist[e.to] = nd;
        prev[e.to] = [u, e];
        heap.push([nd, e.to]);
      }
    }
  }
  if (dist[to] === Infinity) return null;
  const path = [];
  for (let v = to; v !== from; v = prev[v][0]) path.push({ from: prev[v][0], to: v, ...prev[v][1] });
  return path.reverse();
}

/** Nœuds de haut et de bas d'une piste (groupe de tronçons). */
export function groupEnds(G, pistes, group) {
  let top = -1, bottom = -1;
  pistes.features.forEach((f, fi) => {
    if (f.properties.group !== group || !G.pisteInfo[fi]) return;
    const ids = G.pisteInfo[fi];
    const a = ids[0], b = ids[ids.length - 1];
    if (top < 0 || G.nodes[a][2] > G.nodes[top][2]) top = a;
    if (bottom < 0 || G.nodes[b][2] < G.nodes[bottom][2]) bottom = b;
  });
  return { top, bottom };
}

/** Dernière heure de départ (s) qui permet encore d'arriver, et le trajet correspondant. */
export function latestDeparture(G, from, to, now, opts) {
  const at = (t0) => shortestPath(G, from, to, { ...opts, t0 });
  let best = at(now);
  if (!best) return null;
  let lo = now, hi = Math.max(now, opts.closing.end);
  while (hi - lo > 60) {
    const mid = (lo + hi) / 2, p = at(mid);
    if (p) { lo = mid; best = p; } else hi = mid;
  }
  return { at: lo, path: best };
}
