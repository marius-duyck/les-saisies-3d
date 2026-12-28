/* Les Saisies 3D — carte du domaine Espace Diamant (MapLibre GL JS) */
const maplibregl = window.maplibregl;

import { DIFF, DRAG_TYPES, $, norm, fmtLen, fmtAlt, esc, hav, lineCoords, bboxOf, liftSeconds, makeSearch } from './util.js';
import { initItineraire } from './itineraire.js';
import { initWebcams } from './webcams.js';
import { initMeteo } from './meteo.js';
import { initSun } from './sun.js';
import { initGpx } from './gpx.js';
import { initJournee } from './journee.js';
import { initGps } from './gps.js';
import { initOffline } from './offline.js';

let cams = null;
let route = null;
let journee = null;
let sun = null;

const IGN = (layer, fmt) =>
  `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}` +
  `&STYLE=normal&TILEMATRIXSET=PM&FORMAT=${fmt}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const isPhone = () => matchMedia('(max-width: 760px)').matches;
const ATTR = {
  ign: '<a href="https://geoservices.ign.fr/" target="_blank">© IGN</a> – Géoplateforme',
  osm: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">contributeurs OpenStreetMap</a>',
  ski: 'Pistes : <a href="https://openskimap.org" target="_blank">OpenSkiMap</a>, © <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> (ODbL)',
  dem: 'Relief : <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank">Mapzen Terrain Tiles</a>',
};

/* ---------- Données ---------- */
const [pistes, lifts, meta] = await Promise.all([
  fetch('data/pistes.geojson').then((r) => r.json()),
  fetch('data/remontees.geojson').then((r) => r.json()),
  fetch('data/domaine.json').then((r) => r.json()),
]);

const stations = {
  type: 'FeatureCollection',
  features: lifts.features.flatMap((f) => {
    const c = f.geometry.coordinates;
    return [c[0], c[c.length - 1]].map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: { id: f.properties.id } }));
  }),
};

// Regroupement des tronçons d'une même piste
const groups = new Map();
for (const f of pistes.features) {
  const g = f.properties.group;
  if (!groups.has(g)) groups.set(g, []);
  groups.get(g).push(f);
}

/* ---------- Carte ---------- */
const DOMAIN_BOUNDS = [[meta.bbox[0], meta.bbox[1]], [meta.bbox[2], meta.bbox[3]]];
const OVERVIEW = { bearing: 20, pitch: 58 };

const style = {
  version: 8,
  glyphs: 'vendor/fonts/{fontstack}/{range}.pbf',
  sources: {
    ortho: { type: 'raster', tiles: [IGN('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg')], tileSize: 256, maxzoom: 19, attribution: ATTR.ign },
    planign: { type: 'raster', tiles: [IGN('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png')], tileSize: 256, maxzoom: 18, attribution: ATTR.ign },
    osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: ATTR.osm },
    terrain: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 14, attribution: ATTR.dem },
    shade: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 14 },
    pistes: { type: 'geojson', data: pistes, attribution: ATTR.ski, promoteId: 'id' },
    lifts: { type: 'geojson', data: lifts },
    stations: { type: 'geojson', data: stations },
  },
  sky: {
    'sky-color': '#5d9ee0',
    'horizon-color': '#dcebf7',
    'fog-color': '#eef4fa',
    'sky-horizon-blend': 0.55,
    'horizon-fog-blend': 0.6,
    'fog-ground-blend': 0.75,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 12, 0],
  },
  terrain: { source: 'terrain', exaggeration: Number($('#exag').value) },
  layers: [],
};

const diffColor = ['match', ['get', 'difficulty'], ...Object.entries(DIFF).flatMap(([k, v]) => [k, v.color]), '#7a7a7a'];
const W = (a, b, c) => ['interpolate', ['exponential', 1.6], ['zoom'], 11, a, 14, b, 17, c];
const isLine = ['!', ['get', 'area']];
const isDrag = ['in', ['get', 'liftType'], ['literal', DRAG_TYPES]];

style.layers = [
  { id: 'base-ortho', type: 'raster', source: 'ortho', paint: { 'raster-saturation': -0.1, 'raster-contrast': 0.05 } },
  { id: 'base-planign', type: 'raster', source: 'planign', layout: { visibility: 'none' } },
  { id: 'base-osm', type: 'raster', source: 'osm', layout: { visibility: 'none' } },
  {
    id: 'hillshade', type: 'hillshade', source: 'shade',
    paint: { 'hillshade-exaggeration': 0.25, 'hillshade-shadow-color': '#28394a', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#28394a' },
  },
  { id: 'piste-area', type: 'fill', source: 'pistes', filter: ['get', 'area'], paint: { 'fill-color': diffColor, 'fill-opacity': 0.25 } },
  {
    id: 'piste-casing', type: 'line', source: 'pistes', filter: isLine,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#ffffff', 'line-opacity': 0.85, 'line-width': W(2.6, 5.5, 12) },
  },
  {
    id: 'piste-line', type: 'line', source: 'pistes', filter: ['all', isLine, ['!=', ['get', 'difficulty'], 'freeride']],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': diffColor, 'line-width': W(1.4, 3.2, 8) },
  },
  {
    id: 'piste-freeride', type: 'line', source: 'pistes', filter: ['all', isLine, ['==', ['get', 'difficulty'], 'freeride']],
    paint: { 'line-color': DIFF.freeride.color, 'line-width': W(1.4, 3, 7), 'line-dasharray': [2, 1.2] },
  },
  {
    // couleur selon l'ensoleillement (simulation du soleil)
    id: 'piste-sun', type: 'line', source: 'pistes', filter: isLine, layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ['interpolate', ['linear'], ['coalesce', ['feature-state', 'sun'], 0.5], 0, '#3730a3', 0.5, '#a78bfa', 1, '#ffc400'],
      'line-width': W(1.6, 3.4, 8.5),
    },
  },
  {
    id: 'lift-casing', type: 'line', source: 'lifts',
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': W(2.4, 4.5, 8) },
  },
  {
    id: 'lift-line', type: 'line', source: 'lifts', filter: ['!', isDrag],
    paint: { 'line-color': '#1b1b1b', 'line-width': W(1.2, 2.4, 4) },
  },
  {
    id: 'lift-drag', type: 'line', source: 'lifts', filter: isDrag,
    paint: { 'line-color': '#1b1b1b', 'line-width': W(1, 2, 3.5), 'line-dasharray': [2.5, 1.5] },
  },
  {
    id: 'lift-stations', type: 'circle', source: 'stations', minzoom: 12,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 16, 6],
      'circle-color': '#ffffff', 'circle-stroke-color': '#1b1b1b', 'circle-stroke-width': 1.6,
      'circle-pitch-alignment': 'map',
    },
  },
  {
    id: 'sel-glow', type: 'line', source: 'pistes', filter: ['==', ['get', 'group'], ''],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#ffe14d', 'line-width': W(8, 14, 26), 'line-opacity': 0.75, 'line-blur': 3 },
  },
  {
    id: 'sel-glow-lift', type: 'line', source: 'lifts', filter: ['==', ['get', 'id'], ''],
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#ffe14d', 'line-width': W(8, 14, 22), 'line-opacity': 0.8, 'line-blur': 3 },
  },
  {
    id: 'sel-line', type: 'line', source: 'pistes', filter: ['all', isLine, ['==', ['get', 'group'], '']],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': diffColor, 'line-width': W(2.5, 4.5, 10) },
  },
  {
    id: 'sel-lift', type: 'line', source: 'lifts', filter: ['==', ['get', 'id'], ''],
    paint: { 'line-color': '#1b1b1b', 'line-width': W(2, 3.5, 6) },
  },
  {
    id: 'piste-labels', type: 'symbol', source: 'pistes', minzoom: 12.5, filter: ['all', isLine, ['!=', ['get', 'name'], '']],
    layout: {
      'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 11, 16, 14], 'symbol-spacing': 350,
      'text-max-angle': 35, 'text-padding': 4, 'text-pitch-alignment': 'viewport',
    },
    paint: { 'text-color': diffColor, 'text-halo-color': '#ffffff', 'text-halo-width': 1.8 },
  },
  {
    id: 'lift-labels', type: 'symbol', source: 'lifts', minzoom: 12, filter: ['!=', ['get', 'name'], ''],
    layout: {
      'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 12, 11, 16, 14], 'symbol-spacing': 400,
      'text-pitch-alignment': 'viewport', 'text-padding': 4,
    },
    paint: { 'text-color': '#1b1b1b', 'text-halo-color': '#fff6c2', 'text-halo-width': 2 },
  },
];

const hadHash = location.hash.length > 1;
const map = new maplibregl.Map({
  container: 'map',
  style,
  bounds: DOMAIN_BOUNDS,
  fitBoundsOptions: { padding: 40 },
  maxPitch: 85,
  minZoom: 8,
  hash: true,
  attributionControl: false,
  canvasContextAttributes: { antialias: !isPhone() },
  pixelRatio: Math.min(devicePixelRatio, 2),
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true, showZoom: true }), 'top-right');
map.addControl(new maplibregl.FullscreenControl(), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
map.addControl(new maplibregl.AttributionControl({ compact: isPhone() }), 'bottom-right');

const exag = $('#exag');

function panelPadding() {
  if (isPhone()) {
    // on cadre dans la partie de la carte que rien ne recouvre
    const tops = ['#panel', '#info', '#sunBar'].map((s) => $(s)).filter((e) => !e.hidden).map((e) => e.getBoundingClientRect().top);
    const bottom = Math.min(innerHeight * 0.7, innerHeight - Math.min(innerHeight, ...tops) + 50);
    return { top: 70, bottom, left: 24, right: 24 };
  }
  const left = $('#panel').classList.contains('collapsed') ? 60 : 340;
  const right = $('#info').hidden ? 60 : 390;
  return { top: 60, bottom: sun?.isOn() ? 190 : 50, left, right };
}

function flyToBounds(bounds, opts = {}) {
  let padding = panelPadding(), offset = [0, 0];
  if (isPhone()) {
    // en vue inclinée, on décale à l'écran plutôt qu'au sol pour rester au-dessus du volet
    const { top, bottom, left, right } = padding;
    offset = [0, (top - bottom) / 2];
    const v = Math.max(0, (innerHeight - (innerHeight - top - bottom) / 0.65) / 2); // l'inclinaison tasse la hauteur
    padding = { top: v, bottom: v, left, right };
  }
  const cam = map.cameraForBounds(bounds, { padding, bearing: opts.bearing ?? map.getBearing() });
  if (!cam) return;
  const pitch = opts.pitch ?? Math.max(map.getPitch(), 50);
  const zoom = Math.min(opts.maxZoom ?? 16, cam.zoom + (isPhone() ? Math.max(0, opts.zoomOffset ?? 0) : opts.zoomOffset ?? 0));
  // altitude du point visé, pour que la cible soit bien au centre de l'écran en 3D
  const elevation = opts.elev != null ? opts.elev * Number(exag.value) : undefined;
  map.flyTo({ center: cam.center, offset, zoom, bearing: cam.bearing, pitch, elevation, duration: opts.duration ?? 1800, essential: true });
}

function overview() {
  flyToBounds(DOMAIN_BOUNDS, { ...OVERVIEW, zoomOffset: 0.5, elev: 1500, duration: 2200 });
}

map.once('load', () => {
  if (!hadHash) overview();
});
let loaded = false;
map.on('idle', () => {
  if (!loaded) {
    loaded = true;
    $('#loading').classList.add('done');
  }
});
map.on('error', (e) => console.warn('Carte :', e.error?.message || e));

/* ---------- Commandes du panneau ---------- */
$('#overview').onclick = overview;
$('#collapse').onclick = () => $('#panel').classList.toggle('collapsed');
if (isPhone()) $('#panel').classList.add('collapsed');

$('#basemap').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-base]');
  if (!b) return;
  for (const btn of $('#basemap').children) btn.classList.toggle('on', btn === b);
  for (const id of ['ortho', 'planign', 'osm']) map.setLayoutProperty('base-' + id, 'visibility', id === b.dataset.base ? 'visible' : 'none');
  map.setPaintProperty('hillshade', 'hillshade-exaggeration', b.dataset.base === 'ortho' ? 0.25 : 0.45);
});

const showExag = () => ($('#exagVal').textContent = '×' + Number(exag.value).toFixed(1).replace('.', ','));
exag.addEventListener('input', () => {
  showExag();
  map.setTerrain({ source: 'terrain', exaggeration: Number(exag.value) });
});
showExag();

const toggle = (sel, layers) =>
  $(sel).addEventListener('change', (e) => {
    for (const l of layers) map.setLayoutProperty(l, 'visibility', e.target.checked ? 'visible' : 'none');
  });
toggle('#showPistes', ['piste-area', 'piste-casing', 'piste-line', 'piste-freeride', 'piste-labels']);
toggle('#showLifts', ['lift-casing', 'lift-line', 'lift-drag', 'lift-stations', 'lift-labels']);
$('#showLabels').addEventListener('change', (e) => {
  const v = e.target.checked ? 'visible' : 'none';
  if ($('#showPistes').checked || v === 'none') map.setLayoutProperty('piste-labels', 'visibility', v);
  if ($('#showLifts').checked || v === 'none') map.setLayoutProperty('lift-labels', 'visibility', v);
});

// Légende : nombre de pistes et masquage par couleur
const hidden = new Set();
const counts = {};
for (const [, feats] of groups) {
  const p = feats[0].properties;
  if (p.name) counts[p.difficulty] = (counts[p.difficulty] || 0) + 1;
}
for (const li of document.querySelectorAll('#legend li[data-diff]')) {
  li.querySelector('small').textContent = counts[li.dataset.diff] || '';
  li.onclick = () => {
    const d = li.dataset.diff;
    hidden.has(d) ? hidden.delete(d) : hidden.add(d);
    li.classList.toggle('off', hidden.has(d));
    applyDiffFilter();
  };
}
function applyDiffFilter() {
  const notHidden = ['!', ['in', ['get', 'difficulty'], ['literal', [...hidden]]]];
  map.setFilter('piste-area', ['all', ['get', 'area'], notHidden]);
  map.setFilter('piste-casing', ['all', isLine, notHidden]);
  map.setFilter('piste-line', ['all', isLine, ['!=', ['get', 'difficulty'], 'freeride'], notHidden]);
  map.setFilter('piste-freeride', ['all', isLine, ['==', ['get', 'difficulty'], 'freeride'], notHidden]);
  map.setFilter('piste-labels', ['all', isLine, ['!=', ['get', 'name'], ''], notHidden]);
}

$('#dataInfo').textContent = `Données : ${meta.counts.pistes} tronçons de piste, ${meta.counts.remontees} remontées · mises à jour le ${new Date(meta.updated).toLocaleDateString('fr-FR')}`;

/* ---------- Sélection et fiche ---------- */
const INTERACTIVE = ['lift-line', 'lift-drag', 'piste-line', 'piste-freeride', 'piste-area'];

// Profil : tronçons du plus haut au plus bas, mis bout à bout
function profileOf(features, descending) {
  // chaque tronçon est orienté dans le sens de la pente (descente) ou de la montée
  const segs = features
    .flatMap(lineCoords)
    .filter((s) => s.length > 1 && s[0].length > 2)
    .map((s) => ((s[0][2] < s[s.length - 1][2]) === descending ? [...s].reverse() : s));
  segs.sort((a, b) => (descending ? b[0][2] - a[0][2] : a[0][2] - b[0][2]));
  const pts = [];
  let d = 0;
  for (const s of segs) {
    s.forEach((c, i) => {
      if (i) d += hav(s[i - 1], c);
      pts.push([d, c[2]]);
    });
  }
  return pts;
}

function maxSlope(features) {
  let best = 0;
  for (const s of features.flatMap(lineCoords)) {
    let j = 0, dist = 0;
    const cum = [0];
    for (let i = 1; i < s.length; i++) cum.push((dist += hav(s[i - 1], s[i])));
    for (let i = 0; i < s.length; i++) {
      while (j < s.length && cum[j] - cum[i] < 80) j++;
      if (j >= s.length) break;
      const run = cum[j] - cum[i];
      if (s[i].length > 2 && run > 0) best = Math.max(best, Math.abs(s[i][2] - s[j][2]) / run);
    }
  }
  return Math.round(best * 100);
}

function profileSvg(pts, color) {
  if (pts.length < 2) return '';
  const W = 284, H = 80, P = 4;
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const x0 = 0, x1 = Math.max(...xs) || 1, z0 = Math.min(...zs), z1 = Math.max(...zs);
  const sx = (x) => P + ((x - x0) / (x1 - x0)) * (W - 2 * P);
  const sy = (z) => H - P - ((z - z0) / (z1 - z0 || 1)) * (H - 2 * P - 10);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + sx(p[0]).toFixed(1) + ' ' + sy(p[1]).toFixed(1)).join('');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <defs><linearGradient id="pg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity=".03"/></linearGradient></defs>
    <path d="${line}L${sx(x1)} ${H}L${sx(0)} ${H}Z" fill="url(#pg)"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>
    <text x="${W - P}" y="11" text-anchor="end" font-size="10" fill="#5b6b7a">${fmtAlt(z1)}</text>
    <text x="${W - P}" y="${H - 6}" text-anchor="end" font-size="10" fill="#5b6b7a">${fmtAlt(z0)}</text></svg>`;
}

const routeButtons = (kind, id) =>
  `<div class="info-actions"><button data-route="from" data-kind="${kind}" data-id="${id}">Partir d'ici</button><button data-route="to" data-kind="${kind}" data-id="${id}">Y aller</button></div>
  <div class="info-actions sub"><button data-fav data-kind="${kind}" data-id="${id}">☆ Favori</button><button data-prog data-kind="${kind}" data-id="${id}">＋ Programme</button></div>`;
const stat = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;

function select(kind, id, { fly = false } = {}) {
  cams?.close();
  if (isPhone()) $('#panel').classList.add('collapsed');
  if (kind === 'piste') {
    const feats = groups.get(id) || [];
    if (!feats.length) return;
    const p = feats[0].properties;
    const d = DIFF[p.difficulty] || DIFF.inconnue;
    // les zones (polygones) ne comptent pas dans la longueur : on mesure les tracés
    const lines = feats.filter((f) => !f.properties.area);
    const measured = lines.length ? lines : feats;
    const len = measured.reduce((s, f) => s + f.properties.length * (f.properties.area ? 0.5 : 1), 0);
    const zmax = Math.max(...measured.map((f) => f.properties.zmax ?? -1e9));
    const zmin = Math.min(...measured.map((f) => f.properties.zmin ?? 1e9));
    const drop = zmax - zmin;
    const name = p.name || 'Liaison sans nom';
    const places = [...new Set(feats.map((f) => f.properties.locality).filter(Boolean))].join(', ');
    $('#infoBody').innerHTML = `
      <span class="badge ${p.difficulty}" style="--c:${d.color}"><span class="dot" style="--c:${d.color}"></span>Piste ${d.label.toLowerCase()}${p.ref ? ' · n° ' + p.ref : ''}</span>
      <h3>${esc(name)}</h3>
      <p class="where">${places || 'Espace Diamant'}${feats.length > 1 ? ` · ${feats.length} tronçons` : ''}</p>
      <div class="stats">
        ${stat(fmtLen(len), 'Longueur')}
        ${stat(fmtAlt(drop), 'Dénivelé')}
        ${stat(fmtAlt(zmax), 'Altitude haut')}
        ${stat(fmtAlt(zmin), 'Altitude bas')}
        ${stat(len ? Math.round((drop / len) * 100) + ' %' : '–', 'Pente moyenne')}
        ${stat(maxSlope(measured) + ' %', 'Pente max')}
      </div>
      <div class="profile">${profileSvg(profileOf(measured, true), d.color)}</div>
      <p class="extra">${[p.grooming === 'backcountry' ? 'Non damée' : p.grooming ? 'Damée' : '', p.lit ? 'Éclairée' : '', p.snowmaking ? 'Neige de culture' : '']
        .filter(Boolean).join(' · ')}</p>
      <div class="sunday" id="pisteSun"></div>
      ${routeButtons('piste', id)}`;
    sun?.renderPisteSun($('#pisteSun'), lines.map((f) => f.properties.id));
    map.setFilter('sel-glow', ['==', ['get', 'group'], id]);
    map.setFilter('sel-line', ['all', isLine, ['==', ['get', 'group'], id]]);
    map.setFilter('sel-glow-lift', ['==', ['get', 'id'], '']);
    map.setFilter('sel-lift', ['==', ['get', 'id'], '']);
    $('#info').hidden = false;
    if (fly) flyToBounds(bboxOf(feats), { maxZoom: 15.5, elev: (zmax + zmin) / 2 });
  } else {
    const f = lifts.features.find((x) => x.properties.id === id);
    if (!f) return;
    const p = f.properties;
    const dur = Math.max(1, Math.round(liftSeconds(p) / 60));
    const feats = [
      p.occupancy ? `${p.occupancy} places` : '',
      p.capacity ? `${p.capacity.toLocaleString('fr-FR')} pers./h` : '',
      p.detachable ? 'Débrayable' : '',
      p.bubble ? 'Bulle' : '',
      p.heating ? 'Sièges chauffants' : '',
    ].filter(Boolean);
    $('#infoBody').innerHTML = `
      <span class="badge noire" style="--c:#1b1b1b"><span class="dot lift"></span>${p.liftLabel}</span>
      <h3>${esc(p.name || p.liftLabel + ' sans nom')}</h3>
      <p class="where">${p.locality || 'Espace Diamant'}</p>
      <div class="stats">
        ${stat(fmtLen(p.length), 'Longueur')}
        ${stat(p.rise != null ? (p.rise >= 0 ? '+' : '') + fmtAlt(p.rise) : '–', 'Dénivelé')}
        ${stat(fmtAlt(p.zend), 'Arrivée')}
        ${stat(fmtAlt(p.zstart), 'Départ')}
        ${stat((p.duration ? '' : '≈ ') + dur + ' min', 'Durée' + (p.duration ? '' : ' estimée'))}
        ${stat(p.length ? Math.round((Math.abs(p.rise) / p.length) * 100) + ' %' : '–', 'Pente moyenne')}
      </div>
      <div class="profile">${profileSvg(profileOf([f], false), '#1b1b1b')}</div>
      <p class="extra">${feats.join(' · ')}</p>
      ${routeButtons('lift', id)}`;
    map.setFilter('sel-glow-lift', ['==', ['get', 'id'], id]);
    map.setFilter('sel-lift', ['==', ['get', 'id'], id]);
    map.setFilter('sel-glow', ['==', ['get', 'group'], '']);
    map.setFilter('sel-line', ['==', ['get', 'group'], '']);
    $('#info').hidden = false;
    if (fly) flyToBounds(bboxOf([f]), { maxZoom: 15.5, elev: (p.zstart + p.zend) / 2 });
  }
}

function clearSelection() {
  $('#info').hidden = true;
  $('#infoBody').innerHTML = '';
  cams?.close();
  map.setFilter('sel-glow', ['==', ['get', 'group'], '']);
  map.setFilter('sel-line', ['==', ['get', 'group'], '']);
  map.setFilter('sel-glow-lift', ['==', ['get', 'id'], '']);
  map.setFilter('sel-lift', ['==', ['get', 'id'], '']);
}
$('#infoClose').onclick = clearSelection;

function featureAt(point) {
  const r = matchMedia('(pointer: coarse)').matches ? 14 : 7;
  const layers = INTERACTIVE.filter((l) => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none');
  return map.queryRenderedFeatures([[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers })[0];
}

map.on('click', (e) => {
  const f = featureAt(e.point);
  if (isPhone()) $('#panel').classList.add('collapsed');
  // après un choix sur la carte, on rouvre le volet correspondant sur téléphone
  if (journee?.handleMapClick(e)) return void (isPhone() && showTab('journee'));
  if (route?.handleMapClick(e, f)) {
    if (isPhone()) {
      showTab('route');
      route.compute(true); // recadre l'itinéraire au-dessus du volet
    }
    return;
  }
  if (!f) {
    clearSelection();
    sun?.handleMapClick(e);
    return;
  }
  if (f.source === 'lifts') select('lift', f.properties.id);
  else select('piste', f.properties.group);
});

const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'tip' });
if (matchMedia('(hover: hover)').matches) map.on('mousemove', (e) => {
  const f = featureAt(e.point);
  map.getCanvas().style.cursor = route?.picking() || journee?.picking() ? 'crosshair' : f ? 'pointer' : '';
  if (!f) return tip.remove();
  const p = f.properties;
  const label = f.source === 'lifts' ? `${p.liftLabel} ${p.name}` : p.name ? `${p.name} (${(DIFF[p.difficulty] || DIFF.inconnue).label.toLowerCase()})` : 'Liaison';
  tip.setLngLat(e.lngLat).setText(label).addTo(map);
});
map.getCanvas().addEventListener('mouseleave', () => tip.remove());

/* ---------- Recherche ---------- */
const index = [];
for (const [gid, feats] of groups) {
  const p = feats[0].properties;
  if (!p.name) continue;
  index.push({ kind: 'piste', id: gid, name: p.name, n: norm(p.name), diff: p.difficulty, where: p.locality || '' });
}
for (const f of lifts.features) {
  const p = f.properties;
  if (!p.name) continue;
  index.push({ kind: 'lift', id: p.id, name: p.name, n: norm(p.name), label: p.liftLabel, where: p.locality || '' });
}
index.sort((a, b) => a.name.localeCompare(b.name, 'fr'));

makeSearch($('#search'), $('#results'), index, (it) => select(it.kind, it.id, { fly: true }));

/* ---------- Webcams ---------- */
cams = await initWebcams({ map, flyToBounds });

/* ---------- Météo et soleil ---------- */
const meteo = initMeteo();
sun = initSun({ map, pistes, meta });

/* ---------- Itinéraires ---------- */
route = initItineraire({ map, pistes, lifts, groups, index, flyToBounds, select, clearSelection });

// Onglets du panneau
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  // sur téléphone, toucher l'onglet déjà ouvert referme le volet
  if (isPhone() && b.classList.contains('on') && !$('#panel').classList.contains('collapsed')) return void $('#panel').classList.add('collapsed');
  showTab(b.dataset.tab);
});
function showTab(t) {
  if ($('#tab-' + t).hidden) $('.panel-body').scrollTop = 0; // on change d'onglet : retour en haut
  for (const b of $('#tabs').children) b.classList.toggle('on', b.dataset.tab === t);
  $('#tab-carte').hidden = t !== 'carte';
  $('#tab-route').hidden = t !== 'route';
  $('#tab-meteo').hidden = t !== 'meteo';
  $('#tab-journee').hidden = t !== 'journee';
  $('#panel').classList.remove('collapsed');
  if (isPhone() && !$('#info').hidden) clearSelection();
  if (t === 'meteo') meteo.show();
}
window.addEventListener('show-tab', (e) => showTab(e.detail));

/* ---------- Ma journée : GPX, favoris, programme, rendez-vous ---------- */
const gpx = initGpx({ map, pistes, lifts, flyToBounds });
journee = initJournee({ map, pistes, lifts, groups, select, route, showTab });

/* ---------- Téléphone : GPS et hors connexion ---------- */
const gps = initGps({ map, pistes, lifts, route, showTab, isPhone });
initOffline({ meta, ortho: IGN('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg'), dem: TERRARIUM });
// ces actions se regardent sur la carte : on referme le volet
$('#panel').addEventListener('click', (e) => {
  if (isPhone() && e.target.closest('#overview, #sunOpen, .pick, #rdvPlace, #rFly, .steps li, #camList li')) $('#panel').classList.add('collapsed');
});

/* ---------- Thème clair / sombre ---------- */
const themeQuery = matchMedia('(prefers-color-scheme: dark)');
function applyTheme(dark) {
  document.documentElement.classList.toggle('dark', dark);
  $('#theme').textContent = dark ? '☀' : '☾';
  $('#theme').title = dark ? 'Passer en mode clair' : 'Passer en mode sombre';
  const set = () => {
    for (const id of ['base-ortho', 'base-planign', 'base-osm']) {
      map.setPaintProperty(id, 'raster-brightness-max', dark ? 0.72 : 1);
      map.setPaintProperty(id, 'raster-saturation', dark ? -0.35 : id === 'base-ortho' ? -0.1 : 0);
    }
    map.setSky(
      dark
        ? { 'sky-color': '#0b1220', 'horizon-color': '#1e293b', 'fog-color': '#111827', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.8, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 12, 0] }
        : style.sky
    );
  };
  map.isStyleLoaded() ? set() : map.once('load', set);
}
let dark = localStorage.getItem('theme') ? localStorage.getItem('theme') === 'dark' : themeQuery.matches;
applyTheme(dark);
$('#theme').onclick = () => {
  dark = !dark;
  localStorage.setItem('theme', dark ? 'dark' : 'light');
  applyTheme(dark);
};
$('#info').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-route]');
  if (!b) return;
  showTab('route');
  $('#panel').classList.remove('collapsed');
  route?.setEndpoint(b.dataset.route, { kind: b.dataset.kind, id: b.dataset.id });
});

// Accès console pour le débogage
window.__app = { map, select, overview, route, gpx, journee, sun };
