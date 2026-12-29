/* Webcams officielles des Saisies : repères sur la carte et lecteur intégré */
import { ico, $, esc, fmtAlt } from './util.js';

const CAM_SVG = ico('video');

export async function initWebcams({ map, flyToBounds, before }) {
  const { webcams } = await fetch('data/webcams.json').then((r) => r.json());
  const markers = new Map();
  let current = null;

  for (const cam of webcams) {
    const el = document.createElement('button');
    el.className = 'cam-marker';
    el.title = `Webcam ${cam.name}`;
    el.setAttribute('aria-label', el.title);
    el.innerHTML = `<span class="cam-pin">${CAM_SVG}</span>`;
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      open(cam.id);
    });
    const m = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(cam.lngLat).addTo(map);
    markers.set(cam.id, m);
  }

  // Liste dans le panneau
  const list = $('#camList');
  list.innerHTML = webcams
    .map((c) => `<li data-cam="${c.id}" tabindex="0"><span>${esc(c.name)}</span><small>${fmtAlt(c.altitude)}</small></li>`)
    .join('');
  $('#camCount').textContent = webcams.length;
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-cam]');
    if (li) open(li.dataset.cam, { fly: true });
  });

  $('#showCams').addEventListener('change', (e) => {
    for (const m of markers.values()) m.getElement().style.display = e.target.checked ? '' : 'none';
  });

  function open(id, { fly = false } = {}) {
    const cam = webcams.find((c) => c.id === id);
    if (!cam) return;
    before?.();
    current = id;
    for (const [k, m] of markers) m.getElement().classList.toggle('on', k === id);
    const info = $('#info');
    info.classList.add('wide');
    $('#infoBody').innerHTML = `
      <header class="i-head"><span class="mark cam">${CAM_SVG}</span><div><h3>${esc(cam.name)}</h3><p class="where">${esc(cam.place)}</p></div></header>
      <div class="cam-frame">
        <div class="cam-loading">Chargement du direct…</div>
        <iframe src="${esc(cam.embed)}" title="Webcam ${esc(cam.name)}" loading="lazy" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
      </div>
      <div class="info-actions">
        <a class="btn ghost" href="${esc(cam.page)}" target="_blank" rel="noopener">Page officielle</a>
        <a class="btn ghost" href="${esc(cam.embed)}" target="_blank" rel="noopener">Plein écran</a>
      </div>
      <p class="extra">Images : ${esc(cam.provider)} pour la station des Saisies. Si le direct ne s'affiche pas, ouvre la page officielle.</p>`;
    if (!navigator.onLine) $('#infoBody .cam-loading').textContent = 'Pas de réseau : le direct a besoin d\'internet.';
    const iframe = $('#infoBody iframe');
    iframe.addEventListener('load', () => navigator.onLine && $('#infoBody .cam-loading')?.remove());
    info.hidden = false;
    if (fly) {
      const [x, y] = cam.lngLat, d = 0.004;
      flyToBounds([[x - d, y - d], [x + d, y + d]], { maxZoom: 15, elev: cam.altitude });
    }
  }

  return {
    close() {
      current = null;
      for (const m of markers.values()) m.getElement().classList.remove('on');
      $('#info').classList.remove('wide');
    },
    isOpen: () => !!current,
  };
}
