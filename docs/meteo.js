/* Prévisions Open-Meteo au sommet et en bas du domaine */
import { ico, $, esc } from './util.js';

const SITES = [
  { key: 'top', label: 'Sommet', alt: 2000, lat: 45.7474, lon: 6.5072 }, // Mont Bisanne
  { key: 'low', label: 'Bas', alt: 1150, lat: 45.7505, lon: 6.585 }, // Hauteluce
];
const CACHE_KEY = 'meteo-v1';
const CACHE_MS = 30 * 60 * 1000;

// Codes météo OMM → icône et libellé
const WMO = {
  0: ['sun', 'Grand soleil'], 1: ['sun', 'Plutôt ensoleillé'], 2: ['cloud-sun', 'Éclaircies'], 3: ['cloud', 'Couvert'],
  45: ['cloud-fog', 'Brouillard'], 48: ['cloud-fog', 'Brouillard givrant'],
  51: ['cloud-drizzle', 'Bruine'], 53: ['cloud-drizzle', 'Bruine'], 55: ['cloud-drizzle', 'Bruine forte'], 56: ['cloud-drizzle', 'Bruine verglaçante'], 57: ['cloud-drizzle', 'Bruine verglaçante'],
  61: ['cloud-rain', 'Pluie faible'], 63: ['cloud-rain', 'Pluie'], 65: ['cloud-rain', 'Forte pluie'], 66: ['cloud-rain', 'Pluie verglaçante'], 67: ['cloud-rain', 'Pluie verglaçante'],
  71: ['cloud-snow', 'Neige faible'], 73: ['cloud-snow', 'Neige'], 75: ['snowflake', 'Forte neige'], 77: ['cloud-snow', 'Grains de neige'],
  80: ['cloud-drizzle', 'Averses'], 81: ['cloud-rain', 'Averses'], 82: ['cloud-rain', 'Fortes averses'], 85: ['cloud-snow', 'Averses de neige'], 86: ['snowflake', 'Fortes averses de neige'],
  95: ['cloud-lightning', 'Orage'], 96: ['cloud-lightning', 'Orage et grêle'], 99: ['cloud-lightning', 'Orage et grêle'],
};

const round = (x) => Math.round(x);
const day = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' });

// Prévisions fraîches si possible ; sinon les dernières reçues (utile sans réseau)
async function load() {
  let old = null;
  try {
    const c = old = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (c && Date.now() - c.t < CACHE_MS) return c;
  } catch {}
  const q = new URLSearchParams({
    latitude: SITES.map((s) => s.lat).join(','),
    longitude: SITES.map((s) => s.lon).join(','),
    elevation: SITES.map((s) => s.alt).join(','),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,sunshine_duration',
    hourly: 'freezing_level_height',
    timezone: 'Europe/Paris',
    forecast_days: '7',
  });
  let data;
  try {
    const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q);
    if (!r.ok) throw new Error('Open-Meteo ' + r.status);
    data = await r.json();
  } catch (e) {
    if (old?.data[0].daily.time.at(-1) >= todayIso()) return { ...old, stale: true };
    throw e;
  }
  const c = { t: Date.now(), data };
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch {}
  return c;
}

const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });

function render({ t, data, stale }) {
  const today = todayIso();
  const [top, low] = data;
  const d = top.daily;
  const fl = top.hourly.freezing_level_height;
  const hours = top.hourly.time;
  const rows = d.time.map((iso, i) => {
    if (iso < today) return '';
    // isotherme 0 °C entre 8 h et 17 h
    const iso0 = hours.map((h, k) => (h.startsWith(iso) && +h.slice(11, 13) >= 8 && +h.slice(11, 13) <= 17 ? fl[k] : null)).filter((x) => x != null);
    const code = top.daily.weather_code[i];
    const [ico0, txt] = WMO[code] || ['cloud', ''];
    const site = (loc, s) => {
      const dd = loc.daily;
      const snow = dd.snowfall_sum[i];
      return `<tr><th scope="row">${s.label} <small>${s.alt.toLocaleString('fr-FR')} m</small></th>
        <td><span class="lo">${round(dd.temperature_2m_min[i])}°</span> ${round(dd.temperature_2m_max[i])}°</td>
        <td title="Vent moyen maximal, rafales entre parenthèses">${round(dd.wind_speed_10m_max[i])} <small>(${round(dd.wind_gusts_10m_max[i])})</small></td>
        <td class="${snow >= 1 ? 'snow' : 'none'}">${snow >= 0.5 ? round(snow) + ' cm' : '0'}</td></tr>`;
    };
    const sun = Math.round((d.sunshine_duration[i] || 0) / 3600);
    const isoTxt = iso0.length ? `0 °C vers ${(Math.round((Math.min(...iso0) + Math.max(...iso0)) / 200) * 100).toLocaleString('fr-FR')} m` : '';
    return `<article class="wx-day ${iso === today ? 'today' : ''}">
      <header>${ico(ico0)}<div><b>${iso === today ? "Aujourd'hui" : day(iso)}</b><span>${esc(txt)}</span></div><p>${sun} h de soleil<br>${isoTxt}</p></header>
      <table><thead><tr><th></th><th>Min, max</th><th>Vent km/h</th><th>Neige</th></tr></thead><tbody>${site(top, SITES[0])}${site(low, SITES[1])}</tbody></table>
    </article>`;
  });
  $('#wxBody').innerHTML = `
    ${stale ? `<p class="route-msg warn">Pas de réseau : prévisions reçues le ${new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.</p>` : ''}
    ${rows.join('')}
    <p class="hint">Sommet : Mont Bisanne · Bas : Hauteluce. Données <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0), mises à jour à ${new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.</p>`;
}

/* ----- Conditions heure par heure au sommet, et temps actuel ----- */
const NOW_KEY = 'meteo-heures-v1';
let hoursJob = null;
function hours() {
  hoursJob ||= (async () => {
    let old = null;
    try { old = JSON.parse(localStorage.getItem(NOW_KEY) || 'null'); } catch {}
    if (old && Date.now() - old.t < 20 * 60000) return old;
    try {
      const q = new URLSearchParams({ latitude: SITES[0].lat, longitude: SITES[0].lon, elevation: SITES[0].alt, timezone: 'Europe/Paris', forecast_days: '3',
        current: 'temperature_2m,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,precipitation,snowfall', hourly: 'temperature_2m,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,visibility' });
      const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q);
      if (!r.ok) throw 0;
      const c = { t: Date.now(), d: await r.json() };
      localStorage.setItem(NOW_KEY, JSON.stringify(c));
      return c;
    } catch {
      if (old && Date.now() - old.t < 36 * 3600000) return old;
      throw new Error('météo indisponible');
    }
  })().finally(() => setTimeout(() => (hoursJob = null), 1000));
  return hoursJob;
}
const pack = (temp, code, cloud, wind, dir, vis) => ({ temp, code, cloud, wind, dir, vis, label: (WMO[code] || ['', 'Temps variable'])[1], icon: (WMO[code] || ['cloud'])[0] });

export function initMeteo() {
  let done = false;
  return {
    /** Prévision au sommet, à une heure donnée (jour : 0 aujourd'hui, 1 demain). */
    async at(plus, min) {
      const h = (await hours()).d.hourly, i = h.time.findIndex((t) => t.startsWith(todayIso())) + plus * 24 + Math.round(min / 60);
      if (h.time[i] == null) throw new Error('hors prévision');
      return pack(h.temperature_2m[i], h.weather_code[i], h.cloud_cover[i], h.wind_speed_10m[i], h.wind_direction_10m[i], h.visibility?.[i]);
    },
    /** Temps qu'il fait maintenant ; l'observation si elle est fraîche, sinon la prévision. */
    async now() {
      const c = await hours(), x = c.d.current;
      if (Date.now() - c.t < 45 * 60000) return pack(x.temperature_2m, x.weather_code, x.cloud_cover, x.wind_speed_10m, x.wind_direction_10m, null);
      const n = new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
      return this.at(0, +n.slice(0, 2) * 60 + +n.slice(3));
    },
    async show() {
      if (done) return;
      done = true;
      try {
        const w = await load();
        render(w);
        if (w.stale) done = false; // on retentera à la prochaine ouverture
      } catch (e) {
        done = false;
        $('#wxBody').innerHTML = `<p class="route-msg warn">Prévisions indisponibles (${esc(e.message)}). Vérifie la connexion internet.</p>`;
      }
    },
  };
}
