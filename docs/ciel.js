/* Temps réel sur la carte : neige, pluie, brouillard, nuages et nuit */
import { $ } from './util.js';

const SNOW = [71, 73, 75, 77, 85, 86], RAIN = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99];
const FORCE = { 71: 0.35, 73: 0.65, 75: 1, 77: 0.3, 85: 0.6, 86: 1, 51: 0.2, 53: 0.3, 55: 0.45, 56: 0.3, 57: 0.4, 61: 0.35, 63: 0.6, 65: 1, 66: 0.5, 67: 0.8, 80: 0.45, 81: 0.7, 82: 1, 95: 0.9, 96: 1, 99: 1 };

export function initCiel({ map, meteo, sun }) {
  const cv = $('#sky'), cx = cv.getContext('2d'), veil = $('#veil');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let on = localStorage.getItem('ciel') !== '0', mood = null, forced = null, flakes = [], raf = 0, last = 0;
  $('#showSky').checked = on;

  async function read() {
    try {
      const w = await meteo.now(), p = sun.now();
      mood = {
        snow: SNOW.includes(w.code) ? FORCE[w.code] : 0, rain: RAIN.includes(w.code) ? FORCE[w.code] : 0,
        fog: w.code === 45 || w.code === 48 ? 0.8 : 0, cloud: w.cloud / 100, wind: w.wind, dir: w.dir,
        night: Math.max(0, Math.min(1, (2 - p.alt) / 10)), // du coucher à la nuit noire
      };
      $('#skyNow').textContent = `${w.label}, ${Math.round(w.temp)}° au sommet`;
    } catch {
      mood = null;
      $('#skyNow').textContent = 'indisponible sans réseau';
    }
    apply();
  }
  const shown = () => on && !sun.isOn() && !document.body.classList.contains('filming');
  function apply() {
    const m = shown() ? forced || mood : null;
    const fog = m ? Math.max(m.fog, m.snow * 0.35, m.rain * 0.25) : 0, night = m?.night || 0, dull = m ? Math.max(0, m.cloud - 0.6) : 0;
    veil.style.setProperty('--fog', (fog * 0.62).toFixed(2));
    veil.style.setProperty('--night', (night * 0.5).toFixed(2));
    veil.style.setProperty('--dull', (dull * 0.3).toFixed(2));
    veil.hidden = !m;
    const n = m && !calm ? Math.round((m.snow * 420 + m.rain * 230) * Math.min(1.6, (innerWidth * innerHeight) / 5e5)) : 0;
    flakes = Array.from({ length: n }, () => ({ x: Math.random(), y: Math.random(), z: 0.35 + Math.random() * 0.65, s: Math.random() * 6.3 }));
    cancelAnimationFrame(raf);
    cx.clearRect(0, 0, cv.width, cv.height);
    cv.hidden = !n;
    if (n) {
      cv.width = innerWidth;
      cv.height = innerHeight;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (document.hidden || now - last < 30) return; // une trentaine d'images par seconde suffit
    const dt = Math.min(0.08, (now - last) / 1000), m = forced || mood, W = cv.width, H = cv.height;
    last = now;
    cx.clearRect(0, 0, W, H);
    // le vent pousse selon sa direction, vue depuis l'orientation de la carte
    const push = Math.sin(((m.dir + 180 - map.getBearing()) * Math.PI) / 180) * Math.min(60, m.wind || 0) / 60;
    if (m.snow) {
      cx.fillStyle = '#fff';
      cx.strokeStyle = '#5b7796'; // un liseré, sinon le blanc se perd sur la neige
      cx.lineWidth = 0.8;
      for (const f of flakes) {
        f.y += dt * (0.09 + f.z * 0.13);
        f.x += dt * (push * 0.5 * f.z + Math.sin(now / 900 + f.s) * 0.018);
        if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); }
        f.x = (f.x + 1.1) % 1.1;
        cx.globalAlpha = 0.45 + f.z * 0.5;
        cx.beginPath();
        cx.arc(f.x * W, f.y * H, 1 + f.z * 3.2, 0, 7);
        cx.fill();
        cx.globalAlpha *= 0.4;
        cx.stroke();
      }
    } else {
      cx.strokeStyle = '#dbe8f7';
      cx.lineWidth = 1.2;
      for (const f of flakes) {
        f.y += dt * (0.9 + f.z * 0.8);
        f.x += dt * push * 0.6;
        if (f.y > 1.05) { f.y = -0.05; f.x = Math.random(); }
        f.x = (f.x + 1.1) % 1.1;
        cx.globalAlpha = 0.25 + f.z * 0.35;
        cx.beginPath();
        cx.moveTo(f.x * W, f.y * H);
        cx.lineTo(f.x * W - push * 9, f.y * H - 9 - f.z * 12);
        cx.stroke();
      }
    }
    cx.globalAlpha = 1;
  }
  $('#showSky').onchange = (e) => {
    on = e.target.checked;
    localStorage.setItem('ciel', on ? '1' : '0');
    apply();
  };
  addEventListener('resize', () => { cv.width = innerWidth; cv.height = innerHeight; });
  new MutationObserver(apply).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', () => document.hidden || read());
  read();
  setInterval(() => document.hidden || read(), 10 * 60000);
  return { read, force: (m) => { forced = m; apply(); }, get mood() { return mood; } };
}
