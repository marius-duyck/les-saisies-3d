/* Prévisions Open-Meteo au sommet et en bas du domaine */
import { $, esc } from './util.js';

const SITES = [
  { key: 'top', label: 'Sommet', alt: 2000, lat: 45.7474, lon: 6.5072 }, // Mont Bisanne
  { key: 'low', label: 'Bas', alt: 1150, lat: 45.7505, lon: 6.585 }, // Hauteluce
];
const CACHE_KEY = 'meteo-v1';
const CACHE_MS = 30 * 60 * 1000;

// Codes météo OMM → icône et libellé
const WMO = {
  0: ['☀️', 'Grand soleil'], 1: ['🌤', 'Plutôt ensoleillé'], 2: ['⛅', 'Éclaircies'], 3: ['☁️', 'Couvert'],
  45: ['🌫', 'Brouillard'], 48: ['🌫', 'Brouillard givrant'],
  51: ['🌦', 'Bruine'], 53: ['🌦', 'Bruine'], 55: ['🌧', 'Bruine forte'], 56: ['🌧', 'Bruine verglaçante'], 57: ['🌧', 'Bruine verglaçante'],
  61: ['🌧', 'Pluie faible'], 63: ['🌧', 'Pluie'], 65: ['🌧', 'Forte pluie'], 66: ['🌧', 'Pluie verglaçante'], 67: ['🌧', 'Pluie verglaçante'],
  71: ['🌨', 'Neige faible'], 73: ['🌨', 'Neige'], 75: ['❄️', 'Forte neige'], 77: ['🌨', 'Grains de neige'],
  80: ['🌦', 'Averses'], 81: ['🌧', 'Averses'], 82: ['⛈', 'Fortes averses'], 85: ['🌨', 'Averses de neige'], 86: ['❄️', 'Fortes averses de neige'],
  95: ['⛈', 'Orage'], 96: ['⛈', 'Orage et grêle'], 99: ['⛈', 'Orage et grêle'],
};

const round = (x) => Math.round(x);
const day = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });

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
    const [ico, txt] = WMO[code] || ['·', ''];
    const site = (loc, s) => {
      const dd = loc.daily;
      const snow = dd.snowfall_sum[i];
      return `<div class="wx-row"><span class="lbl">${s.label} <small>${s.alt} m</small></span>
        <span class="t">${round(dd.temperature_2m_min[i])}° / <b>${round(dd.temperature_2m_max[i])}°</b></span>
        <span class="w" title="Vent moyen max (rafales)">💨 ${round(dd.wind_speed_10m_max[i])}<small> (${round(dd.wind_gusts_10m_max[i])})</small></span>
        <span class="s ${snow >= 1 ? 'on' : ''}" title="Neige fraîche">${snow >= 0.5 ? '❄ ' + round(snow) + ' cm' : '–'}</span></div>`;
    };
    const sun = Math.round((d.sunshine_duration[i] || 0) / 3600);
    return `<div class="wx-day ${iso === today ? 'today' : ''}">
      <div class="wx-head"><span class="wx-ico">${ico}</span><b>${iso === today ? "Aujourd'hui" : day(iso)}</b><span class="wx-desc">${esc(txt)}</span><span class="wx-sun" title="Ensoleillement au sommet">☀ ${sun} h</span></div>
      ${site(top, SITES[0])}${site(low, SITES[1])}
      <div class="wx-iso">Isotherme 0 °C : ${iso0.length ? `${Math.round(Math.min(...iso0) / 50) * 50} – ${Math.round(Math.max(...iso0) / 50) * 50} m` : '–'}</div>
    </div>`;
  });
  $('#wxBody').innerHTML = `
    ${stale ? `<p class="route-msg warn">Pas de réseau : prévisions reçues le ${new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.</p>` : ''}
    <div class="wx-legend"><span></span><span>Min / max</span><span>Vent km/h</span><span>Neige</span></div>
    ${rows.join('')}
    <p class="hint">Sommet : Mont Bisanne · Bas : Hauteluce. Données <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0), mises à jour à ${new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.</p>`;
}

export function initMeteo() {
  let done = false;
  return {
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
