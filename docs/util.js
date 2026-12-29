/* Outils partagés */
// color : carte ; css : interface (s'adapte au mode sombre)
export const DIFF = {
  verte: { label: 'Verte', color: '#0fa14b', css: 'var(--verte)' },
  bleue: { label: 'Bleue', color: '#1666f0', css: 'var(--bleue)' },
  rouge: { label: 'Rouge', color: '#ec2338', css: 'var(--rouge)' },
  noire: { label: 'Noire', color: '#14171b', css: 'var(--noire)', line: 'var(--ink)' },
  freeride: { label: 'Freeride', color: '#ff7a00', css: 'var(--freeride)' },
  inconnue: { label: 'Non classée', color: '#7b8490', css: 'var(--muted)' },
};
/** Icône du jeu dessiné dans index.html */
export const ico = (name, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
export const DRAG_TYPES = ['platter', 't-bar', 'j-bar', 'drag_lift', 'rope_tow', 'magic_carpet'];

export const $ = (s) => document.querySelector(s);
export const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const fmtLen = (m) => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', ',') + '\u00a0km' : Math.round(m) + '\u00a0m');
export const fmtAlt = (m) => (m == null ? '–' : Math.round(m).toLocaleString('fr-FR') + '\u00a0m');
export const fmtDur = (s) => {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
};
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function hav(a, b) {
  const r = 6371008.8, toR = Math.PI / 180;
  const dLa = (b[1] - a[1]) * toR, dLo = (b[0] - a[0]) * toR;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLo / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

export function lineCoords(f) {
  const g = f.geometry;
  if (g.type === 'LineString') return [g.coordinates];
  if (g.type === 'MultiLineString') return g.coordinates;
  if (g.type === 'Polygon') return [g.coordinates[0]];
  return [];
}

export function bboxOfCoords(coords) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of coords) b = [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])];
  return [[b[0], b[1]], [b[2], b[3]]];
}

export function bboxOf(features) {
  return bboxOfCoords(features.flatMap(lineCoords).flat());
}

/** Vitesse d'une remontée (m/s) quand la durée officielle manque. */
export function liftSpeed(p) {
  // les télésièges de 4 places et plus (ou à fort débit) sont presque toujours débrayables
  const fast = p.detachable || (p.detachable == null && ((p.occupancy || 0) >= 4 || (p.capacity || 0) >= 2000));
  return { gondola: 5, cable_car: 8, mixed_lift: 5, chair_lift: fast ? 5 : 2.3, magic_carpet: 0.8, rope_tow: 2 }[p.liftType] ?? 3;
}
export function liftSeconds(p) {
  return p.duration ? p.duration : Math.max(60, p.length / liftSpeed(p));
}

/** Liste de suggestions sous un champ de recherche (pistes et remontées). */
export function makeSearch(input, list, index, onPick) {
  let active = -1;
  let shown = [];
  const render = () => {
    const q = norm(input.value);
    if (!q || document.activeElement !== input) return (list.hidden = true);
    shown = index
      .filter((it) => it.n.includes(q) || norm(itemLabel(it)).includes(q))
      .sort((a, b) => (b.n.startsWith(q) ? 1 : 0) - (a.n.startsWith(q) ? 1 : 0))
      .slice(0, 40);
    active = shown.length ? 0 : -1;
    list.innerHTML = shown.length
      ? shown
          .map((it, i) =>
            it.kind === 'piste'
              ? `<li data-i="${i}" class="${i === active ? 'active' : ''}"><span class="dot" style="--c:${DIFF[it.diff]?.css}"></span>${esc(it.name)}<small>${esc(it.where)}</small></li>`
              : it.kind === 'resto'
              ? `<li data-i="${i}" class="${i === active ? 'active' : ''}">${ico('utensils', 'sm')}${esc(it.name)}<small>${esc(it.where)}</small></li>`
              : `<li data-i="${i}" class="${i === active ? 'active' : ''}"><span class="dot lift"></span>${esc(it.label)} ${esc(it.name)}<small>${esc(it.where)}</small></li>`
          )
          .join('')
      : '<li class="empty">Aucun résultat</li>';
    list.hidden = false;
  };
  const pick = (i) => {
    const it = shown[i];
    if (!it) return;
    list.hidden = true;
    input.value = itemLabel(it);
    input.blur();
    onPick(it);
  };
  input.addEventListener('input', render);
  input.addEventListener('focus', () => {
    input.select();
    render();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shown.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      [...list.children].forEach((li, i) => li.classList.toggle('active', i === active));
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') pick(active);
    else if (e.key === 'Escape') {
      list.hidden = true;
      input.blur();
    }
  });
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) pick(Number(li.dataset.i));
  });
  input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 150));
}

export const itemLabel = (it) => (it.kind !== 'lift' ? it.name : `${it.label} ${it.name}`);
