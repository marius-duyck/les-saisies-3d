/* Fait fonctionner l'app sans réseau : fichiers de l'app + cartes téléchargées */
importScripts('precache.js'); // généré par scripts/build_offline.py
const APP = 'app-' + self.PRECACHE.version;
const SEEN = 'cartes-vues';
const SEEN_MAX = 1200;
const isTile = (u) => u.hostname === 'data.geopf.fr' || (u.hostname === 's3.amazonaws.com' && u.pathname.startsWith('/elevation-tiles-prod/'));

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(APP);
    await c.addAll(self.PRECACHE.files.map((f) => new Request(f, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('app-') && k !== APP) await caches.delete(k);
    await self.clients.claim();
  })());
});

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
