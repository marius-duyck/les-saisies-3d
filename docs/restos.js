/* Restaurants sur les pistes ou à leur pied : repères, liste, horaires du jour */
import { ico, $, esc, fmtAlt, norm } from './util.js';

const DAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function now() {
  const p = Object.fromEntries(parts.formatToParts(new Date()).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  return { day, dow: new Date(day + 'T12:00Z').getUTCDay(), min: +p.hour * 60 + +p.minute };
}
const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
const h = (t) => (t === '23:59' || t === '00:00' ? 'minuit' : `${+t.slice(0, 2)}h${t.slice(3) === '00' ? '' : t.slice(3)}`);
const longDay = (iso) => new Date(iso + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }).replace(/^1 /, '1er ');

// créneaux d'une journée, fusionnés s'ils se chevauchent ; la fin peut dépasser minuit
function slots(list) {
  const out = [];
  for (const [a, b] of list) {
    const s = toMin(a), e = toMin(b) <= s ? toMin(b) + 1440 : toMin(b);
    const last = out[out.length - 1];
    if (last && s <= last.e) {
      if (e > last.e) Object.assign(last, { e, b });
    } else out.push({ s, e, a, b });
  }
  return out;
}
const slotsText = (l) => slots(l).map((x) => `${h(x.a)} à ${h(x.b)}`).join(', ');

/** État à l'instant présent. open : true, false, ou null si on ne sait pas. */
export function status(r) {
  const t = now();
  const p = r.periods.find((x) => x.s <= t.day && t.day <= x.e);
  if (!p) {
    const next = r.periods.find((x) => x.s > t.day);
    return next ? { open: false, txt: `Fermé, ouvre le ${longDay(next.s)}` } : { open: null, txt: 'Horaires non communiqués' };
  }
  const today = p.d[t.dow];
  if (!today) return { open: null, txt: Object.keys(p.d).length || !p.n ? 'Ouvert en saison, horaires à vérifier' : p.n.length < 60 ? p.n : 'Ouvert en saison, voir la fiche', p };
  if (!today.length) return { open: false, txt: "Fermé aujourd'hui", p };
  const s = slots(today);
  const on = s.find((x) => x.s <= t.min && t.min < x.e);
  if (on) return { open: true, txt: `Ouvert jusqu'à ${h(on.b)}`, soon: on.e - t.min <= 30, p };
  const later = s.find((x) => x.s > t.min);
  return later ? { open: false, txt: `Fermé, ouvre à ${h(later.a)}`, p } : { open: false, txt: "Fermé pour aujourd'hui", p };
}

export async function initRestos({ map, flyToBounds, route, clearSelection, setOnClose }) {
  const { restaurants, updated } = await fetch('data/restaurants.json').then((r) => r.json());
  const markers = new Map();

  for (const r of restaurants) {
    const el = document.createElement('button');
    el.className = `resto-marker ${r.zone}`;
    el.title = r.name;
    el.setAttribute('aria-label', 'Restaurant ' + r.name);
    el.innerHTML = `<span>${ico('utensils')}</span>`;
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      open(r.id);
    });
    markers.set(r.id, new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(r.lngLat).addTo(map));
  }
  // au pied des pistes, les repères se chevauchent : ils n'apparaissent que de près
  const box = map.getContainer();
  const byZoom = () => {
    box.classList.toggle('near', map.getZoom() > 13.6);
    box.classList.toggle('far', map.getZoom() < 12.8);
  };
  map.on('zoom', byZoom);
  byZoom();
  $('#showRestos').addEventListener('change', (e) => box.classList.toggle('no-restos', !e.target.checked));

  /* ----- Liste ----- */
  let filter = 'pistes';
  function renderList() {
    const all = restaurants.map((r) => ({ r, s: status(r) }));
    // ouverts, puis fermés pour l'instant, puis horaires inconnus
    const rank = (s) => (s.open === true ? 0 : s.open === false ? 1 : 2);
    const rows = all.filter(({ r, s }) => (filter === 'ouvert' ? s.open === true : r.zone === filter)).sort((a, b) => rank(a.s) - rank(b.s));
    $('#restoCount').textContent = restaurants.length;
    $('#restoList').innerHTML = rows.length
      ? rows.map(({ r, s }) => `<li data-r="${r.id}" tabindex="0"><span class="grow"><b>${esc(r.name)}</b><small class="${cls(s)}">${esc(s.txt)}</small></span><small>${fmtAlt(r.alt)}</small></li>`).join('')
      : '<li class="empty-hint">Aucun restaurant ouvert à cette heure-ci, d\'après les horaires connus.</li>';
    const unknown = all.filter(({ s }) => s.open === null).length;
    $('#restoHint').textContent = filter === 'ouvert' && unknown ? `${unknown} restaurants n'indiquent pas d'horaires précis : ils ne sont pas comptés ici.` : 'Les horaires dépendent de la météo et de la neige : appelle avant de compter dessus.';
  }
  const cls = (s) => (s.open === true ? (s.soon ? 'soon' : 'open') : s.open === false ? 'closed' : 'unknown');
  $('#restoFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-f]');
    if (!b) return;
    filter = b.dataset.f;
    for (const x of $('#restoFilter').children) x.classList.toggle('on', x === b);
    renderList();
  });
  $('#restoList').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-r]');
    if (li) open(li.dataset.r, { fly: true });
  });
  renderList();
  setInterval(renderList, 60000); // « ouvert » doit rester vrai

  /* ----- Fiche ----- */
  function week(p) {
    if (!p || !Object.keys(p.d).length) return '';
    // jours consécutifs aux mêmes horaires regroupés
    const order = [1, 2, 3, 4, 5, 6, 0], today = now().dow, g = [];
    for (const d of order) {
      const v = p.d[d] == null ? 'non précisé' : p.d[d].length ? slotsText(p.d[d]) : 'fermé';
      const last = g[g.length - 1];
      if (last && last.v === v) last.to = d;
      else g.push({ from: d, to: d, v });
      if (d === today) g[g.length - 1].now = true;
    }
    if (g.length === 1) return `<dl class="hours"><div class="now"><dt>Tous les jours</dt><dd>${g[0].v}</dd></div></dl>`;
    return `<dl class="hours">${g.map((x) => `<div class="${x.now ? 'now' : ''}"><dt>${DAYS[x.from]}${x.to === x.from ? '' : ((x.to - x.from + 7) % 7 === 1 ? ' et ' : ' au ') + DAYS[x.to].toLowerCase()}</dt><dd>${x.v}</dd></div>`).join('')}</dl>`;
  }

  function open(id, { fly = false } = {}) {
    const r = restaurants.find((x) => x.id === id);
    if (!r) return;
    clearSelection();
    markers.get(id).getElement().classList.add('on');
    const s = status(r);
    const p = s.p || r.periods.find((x) => x.s > now().day);
    const site = r.web && (/^https?:/.test(r.web) ? r.web : 'https://' + r.web);
    const season = p && p.e < '2099' ? `Du ${longDay(p.s)} au ${longDay(p.e)}` : '';
    $('#infoBody').innerHTML = `
      <header class="i-head"><span class="mark cam">${ico('utensils')}</span><div><h3>${esc(r.name)}</h3>
        <p class="where">${r.zone === 'pistes' ? 'Sur les pistes' : 'Au pied des pistes'}${r.near ? ', près de ' + esc(r.near) : ''}, ${fmtAlt(r.alt)}</p></div></header>
      <p class="resto-state ${cls(s)}">${esc(s.txt)}</p>
      ${week(p)}
      ${season || p?.n ? `<p class="extra">${esc([season, p?.n].filter(Boolean).join('. '))}</p>` : ''}
      ${r.access ? `<p class="extra"><b>Accès</b> ${esc(r.access)}</p>` : ''}
      <div class="info-actions">
        <button class="btn primary" id="restoGo">Y aller</button>
        ${r.tel.length ? `<a class="btn ghost" href="tel:${r.tel[0].replace(/\s/g, '')}">${ico('phone')}${esc(r.tel[0])}</a>` : ''}
      </div>
      ${r.page || site ? `<div class="btns">${r.page ? `<a class="btn ghost small" href="${esc(r.page)}" target="_blank" rel="noopener">Fiche officielle</a>` : ''}${site ? `<a class="btn ghost small" href="${esc(site)}" target="_blank" rel="noopener">Site web</a>` : ''}</div>` : ''}
      <p class="extra">Source : ${esc(r.source)}${r.updated ? `, fiche du ${esc(r.updated.replace(/^0/, ''))}` : ''}. À confirmer par téléphone.</p>`;
    $('#info').hidden = false;
    $('#restoGo').onclick = () => {
      window.dispatchEvent(new CustomEvent('show-tab', { detail: 'route' }));
      route().setPoint('to', r.lngLat[0], r.lngLat[1], r.name);
    };
    setOnClose(() => markers.get(id).getElement().classList.remove('on'));
    if (fly) {
      const [x, y] = r.lngLat, d = 0.004;
      flyToBounds([[x - d, y - d], [x + d, y + d]], { maxZoom: 15.2, elev: r.alt });
    }
  }

  return {
    open,
    items: restaurants.map((r) => ({ kind: 'resto', id: r.id, name: r.name, n: norm(r.name + ' restaurant'), label: '', where: fmtAlt(r.alt) })),
    updated,
  };
}
