/* Fait fonctionner l'app sans réseau : fichiers de l'app + cartes téléchargées */
importScripts('precache.js'); // généré par scripts/build_offline.py
const APP = 'app-' + self.PRECACHE.version;
const SEEN = 'cartes-vues';
const SEEN_MAX = 1200;
const isTile = (u) => u.hostname === 'data.geopf.fr' || (u.hostname === 's3.amazonaws.com' && u.pathname.startsWith('/elevation-tiles-prod/'));

const MANIFEST = '__fichiers';

// Nouvelle version : on reprend de l'ancienne les fichiers inchangés, on télécharge les autres
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const files = self.PRECACHE.files;
    const c = await caches.open(APP);
    const oldName = (await caches.keys()).filter((k) => k.startsWith('app-') && k !== APP).pop();
    const old = oldName && (await caches.open(oldName));
    const known = old ? await (await old.match(MANIFEST))?.json() : null;
    await Promise.all(Object.entries(files).map(async ([f, hash]) => {
      const same = known?.[f] === hash && (await old.match(f, { ignoreVary: true }));
      const r = same || (await fetch(f, { cache: 'reload' }));
      if (!r.ok) throw new Error(f + ' ' + r.status);
      await c.put(f, r);
    }));
    await c.put(MANIFEST, new Response(JSON.stringify(files)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith('app-') && k !== APP);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    if (old.length) refreshPages(); // sans attendre : la page rechargée a besoin que l'activation soit finie
  })());
});

// Les pages ouvertes affichent encore l'ancienne version. Les récentes savent se recharger
// au bon moment ; celles qui ne répondent pas (anciennes versions) sont rechargées d'ici.
async function refreshPages() {
  for (const page of await self.clients.matchAll({ type: 'window' })) {
    const handled = await new Promise((res) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => res(true);
      page.postMessage({ type: 'nouvelle-version' }, [ch.port2]);
      setTimeout(() => res(false), 1500);
    });
    if (!handled) await page.navigate(page.url).catch(() => {});
  }
}

let puts = 0;
async function tile(req) {
  const hit = await caches.match(req.url, { ignoreVary: true });
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) {
    const copy = r.clone();
    caches.open(SEEN).then(async (c) => {
      await c.put(req.url, copy);
      if (++puts % 100 === 0) {
        const keys = await c.keys();
        for (const k of keys.slice(0, Math.max(0, keys.length - SEEN_MAX))) await c.delete(k);
      }
    }).catch(() => {});
  }
  return r;
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (isTile(u)) return e.respondWith(tile(e.request));
  if (u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(APP);
    const hit = await c.match(e.request, { ignoreSearch: true, ignoreVary: true });
    if (hit) return hit;
    // glyphes absents : réponse vide plutôt qu'une erreur
    if (u.pathname.includes('/vendor/fonts/')) return new Response(new ArrayBuffer(0), { headers: { 'Content-Type': 'application/x-protobuf' } });
    if (e.request.mode === 'navigate') return (await c.match('./')) || fetch(e.request);
    return fetch(e.request);
  })());
});
