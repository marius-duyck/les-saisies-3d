/* Installation sur le téléphone et cartes hors connexion */
import { $ } from './util.js';

export const TILE_CACHE = 'cartes-domaine';
// marge (en degrés) autour du domaine pour chaque niveau de zoom
const PAD = { 8: [0.6, 0.45], 9: [0.6, 0.45], 10: [0.4, 0.28], 11: [0.25, 0.18], 12: [0.12, 0.09], 13: [0.05, 0.035], 14: [0.02, 0.015], 15: [0.006, 0.004], 16: [0.002, 0.001] };
const PARALLEL = 8;
const KEY = 'hors-connexion';

function tilesFor(url, [w, s, e, n], maxZ) {
  const out = [];
  for (const [zs, [dx, dy]] of Object.entries(PAD)) {
    const z = +zs;
    if (z > maxZ) continue;
    const X = (lon) => Math.floor(((lon + 180) / 360) * 2 ** z);
    const Y = (lat) => {
      const r = (lat * Math.PI) / 180;
      return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
    };
    for (let x = X(w - dx); x <= X(e + dx); x++)
      for (let y = Y(n + dy); y <= Y(s - dy); y++) out.push(url.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  }
  return out;
}

export function initOffline({ meta, ortho, dem }) {
  const box = $('#offline');
  // sur l'ordinateur en local, l'app est toujours servie par le lanceur
  const local = ['localhost', '127.0.0.1'].includes(location.hostname) && !new URLSearchParams(location.search).has('tel');
  if (!('serviceWorker' in navigator) || !window.isSecureContext || local) return void (box.hidden = true);

  const reg = navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(() => navigator.serviceWorker.ready);

  /* Mises à jour : immédiates si l'app vient d'être ouverte, sinon proposées pour ne rien interrompre */
  let shownAt = performance.now(), touched = false, waiting = false;
  addEventListener('pointerdown', () => (touched = true), { capture: true });
  const reload = () => location.reload();
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type !== 'nouvelle-version') return;
    e.ports[0]?.postMessage('ok');
    if (document.hidden || (!touched && performance.now() - shownAt < 30000)) return reload();
    waiting = true;
    $('#updateBtn').hidden = false;
  });
  $('#updateBtn').onclick = reload;
  // une app installée reste souvent en mémoire : on vérifie aussi à chaque retour dessus
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return void (waiting && reload());
    shownAt = performance.now();
    touched = false;
    reg.then((r) => r.update()).catch(() => {});
  });
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const iOS = /iPhone|iPad/.test(navigator.userAgent);
  const urls = [...tilesFor(ortho, meta.bbox, 16), ...tilesFor(dem, meta.bbox, 14)];
  const status = (t, cls = '') => { $('#offTxt').textContent = t; $('#offTxt').className = 'hint ' + cls; };
  let running = false;

  let prompt = null;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e;
    $('#installBtn').hidden = false;
  });
  $('#installBtn').onclick = async () => {
    await prompt?.prompt();
    prompt = null;
    $('#installBtn').hidden = true;
  };
  $('#installHelp').hidden = standalone || !iOS;

  async function missing() {
    const have = new Set((await (await caches.open(TILE_CACHE)).keys()).map((r) => r.url));
    return urls.filter((u) => !have.has(new URL(u).href));
  }

  async function refresh() {
    const m = await missing();
    const done = m.length === 0;
    $('#offBtn').hidden = done;
    $('#offDel').hidden = m.length === urls.length;
    $('#offBtn').textContent = m.length < urls.length ? 'Reprendre le téléchargement' : 'Télécharger le domaine (≈ 40 Mo)';
    if (done) status(`Domaine prêt hors connexion${localStorage.getItem(KEY) ? ' (téléchargé le ' + new Date(localStorage.getItem(KEY)).toLocaleDateString('fr-FR') + ')' : ''}. Carte, relief, itinéraires, soleil et GPS marchent sans réseau.`, 'ok');
    else if (iOS && !standalone) status("Installe d'abord l'app sur l'écran d'accueil, puis ouvre-la de là pour lancer le téléchargement.");
    else status('À faire en Wi-Fi avant de partir : sur les pistes, le réseau passe mal.');
  }

  $('#offBtn').onclick = async () => {
    if (running) return void (running = false);
    running = true;
    $('#offBtn').textContent = 'Mettre en pause';
    navigator.storage?.persist?.().catch(() => {});
    try {
      await reg;
      const cache = await caches.open(TILE_CACHE);
      const todo = await missing();
      let done = urls.length - todo.length, failed = 0;
      const bar = $('#offBar');
      bar.hidden = false;
      const next = async () => {
        while (running && todo.length) {
          const u = todo.pop();
          try {
            const r = await fetch(u);
            if (!r.ok && r.status !== 404) throw new Error(r.status); // 404 : hors de France, rien à garder
            await cache.put(u, r);
            done++;
          } catch (e) {
            if (e.name === 'QuotaExceededError') throw e;
            if (++failed > 40) throw new Error('réseau');
          }
          bar.firstElementChild.style.width = (done / urls.length) * 100 + '%';
          status(`${Math.round((done / urls.length) * 100)} % téléchargé…`);
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, next));
      const finished = done === urls.length;
      if (finished) localStorage.setItem(KEY, new Date().toISOString());
      const paused = !running;
      running = false;
      await refresh();
      if (!finished) status(paused ? 'En pause.' : 'Quelques cartes manquent : appuie sur « Reprendre ».', paused ? '' : 'err');
    } catch (e) {
      running = false;
      await refresh();
      status(e.name === 'QuotaExceededError' ? 'Pas assez de place sur le téléphone.' : 'Connexion interrompue. Appuie sur « Reprendre » quand le réseau revient.', 'err');
    }
    $('#offBar').hidden = true;
  };
  $('#offDel').onclick = async () => {
    running = false;
    await caches.delete(TILE_CACHE);
    localStorage.removeItem(KEY);
    refresh();
  };
  refresh();
}
