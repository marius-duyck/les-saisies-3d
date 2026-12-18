/* Les Saisies 3D — carte du domaine Espace Diamant (MapLibre GL JS) */
const maplibregl = window.maplibregl;

const DIFF = {
  verte: { label: 'Verte', color: '#1fa34a' },
  bleue: { label: 'Bleue', color: '#1e6fe0' },
  rouge: { label: 'Rouge', color: '#e02424' },
  noire: { label: 'Noire', color: '#111111' },
  freeride: { label: 'Itinéraire / freeride', color: '#f08c00' },
  inconnue: { label: 'Non classée', color: '#7a7a7a' },
};
const DRAG_TYPES = ['platter', 't-bar', 'j-bar', 'drag_lift', 'rope_tow', 'magic_carpet'];

const IGN = (layer, fmt) =>
  `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}` +
  `&STYLE=normal&TILEMATRIXSET=PM&FORMAT=${fmt}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const ATTR = {
  ign: '<a href="https://geoservices.ign.fr/" target="_blank">© IGN</a> – Géoplateforme',
  osm: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">contributeurs OpenStreetMap</a>',
  ski: 'Pistes : <a href="https://openskimap.org" target="_blank">OpenSkiMap</a>, © <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> (ODbL)',
  dem: 'Relief : <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank">Mapzen Terrain Tiles</a>',
};

const $ = (s) => document.querySelector(s);
const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const fmtLen = (m) => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', ',') + ' km' : Math.round(m) + ' m');
const fmtAlt = (m) => (m == null ? '–' : Math.round(m).toLocaleString('fr-FR') + ' m');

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
    terrain: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: ATTR.dem },
    shade: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 15 },
    pistes: { type: 'geojson', data: pistes, attribution: ATTR.ski },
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
  canvasContextAttributes: { antialias: true },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true, showZoom: true }), 'top-right');
map.addControl(new maplibregl.FullscreenControl(), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-right');

const exag = $('#exag');

function panelPadding() {
  const left = $('#panel').classList.contains('collapsed') ? 60 : 340;
  const right = $('#info').hidden ? 60 : 390;
  return { top: 60, bottom: 50, left, right };
}

function flyToBounds(bounds, opts = {}) {
  const cam = map.cameraForBounds(bounds, { padding: panelPadding(), bearing: opts.bearing ?? map.getBearing() });
  if (!cam) return;
  const pitch = opts.pitch ?? Math.max(map.getPitch(), 50);
  const zoom = Math.min(opts.maxZoom ?? 16, cam.zoom + (opts.zoomOffset ?? 0));
  // altitude du point visé, pour que la cible soit bien au centre de l'écran en 3D
  const elevation = opts.elev != null ? opts.elev * Number(exag.value) : undefined;
  map.flyTo({ center: cam.center, zoom, bearing: cam.bearing, pitch, elevation, duration: opts.duration ?? 1800, essential: true });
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

function bboxOf(features) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c) => {
    if (typeof c[0] === 'number') {
      b = [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])];
    } else c.forEach(walk);
  };
  features.forEach((f) => walk(f.geometry.coordinates));
  return [[b[0], b[1]], [b[2], b[3]]];
}

function hav(a, b) {
  const r = 6371008.8, toR = Math.PI / 180;
  const dLa = (b[1] - a[1]) * toR, dLo = (b[0] - a[0]) * toR;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLo / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

function lineCoords(f) {
  const g = f.geometry;
  if (g.type === 'LineString') return [g.coordinates];
  if (g.type === 'MultiLineString') return g.coordinates;
  if (g.type === 'Polygon') return [g.coordinates[0]];
  return [];
}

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

const stat = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;

function select(kind, id, { fly = false } = {}) {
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
      <h3>${name}</h3>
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
        .filter(Boolean).join(' · ')}</p>`;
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
    const speed = { gondola: 5, cable_car: 8, mixed_lift: 5, chair_lift: p.detachable ? 5 : 2.3, magic_carpet: 0.8, rope_tow: 2 }[p.liftType] ?? 3;
    const dur = p.duration ? Math.round(p.duration / 60) : Math.max(1, Math.round(p.length / speed / 60));
    const feats = [
      p.occupancy ? `${p.occupancy} places` : '',
      p.capacity ? `${p.capacity.toLocaleString('fr-FR')} pers./h` : '',
      p.detachable ? 'Débrayable' : '',
      p.bubble ? 'Bulle' : '',
      p.heating ? 'Sièges chauffants' : '',
    ].filter(Boolean);
    $('#infoBody').innerHTML = `
      <span class="badge noire" style="--c:#1b1b1b"><span class="dot lift"></span>${p.liftLabel}</span>
      <h3>${p.name || p.liftLabel + ' sans nom'}</h3>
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
      <p class="extra">${feats.join(' · ')}</p>`;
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
  map.setFilter('sel-glow', ['==', ['get', 'group'], '']);
  map.setFilter('sel-line', ['==', ['get', 'group'], '']);
  map.setFilter('sel-glow-lift', ['==', ['get', 'id'], '']);
  map.setFilter('sel-lift', ['==', ['get', 'id'], '']);
}
$('#infoClose').onclick = clearSelection;

function featureAt(point) {
  const r = 7;
  const layers = INTERACTIVE.filter((l) => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none');
  return map.queryRenderedFeatures([[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers })[0];
}

map.on('click', (e) => {
  const f = featureAt(e.point);
  if (!f) return clearSelection();
  if (f.source === 'lifts') select('lift', f.properties.id);
  else select('piste', f.properties.group);
});

const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'tip' });
map.on('mousemove', (e) => {
  const f = featureAt(e.point);
  map.getCanvas().style.cursor = f ? 'pointer' : '';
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

const input = $('#search');
const results = $('#results');
let active = -1;
let shown = [];

function renderResults() {
  const q = norm(input.value);
  if (!q) {
    results.hidden = true;
    return;
  }
  shown = index
    .filter((it) => it.n.includes(q) || norm(it.label).includes(q))
    .sort((a, b) => (b.n.startsWith(q) ? 1 : 0) - (a.n.startsWith(q) ? 1 : 0))
    .slice(0, 40);
  active = shown.length ? 0 : -1;
  results.innerHTML = shown.length
    ? shown
        .map((it, i) =>
          it.kind === 'piste'
            ? `<li data-i="${i}" class="${i === active ? 'active' : ''}"><span class="dot" style="--c:${DIFF[it.diff]?.color}"></span>${it.name}<small>${it.where}</small></li>`
            : `<li data-i="${i}" class="${i === active ? 'active' : ''}"><span class="dot lift"></span>${it.label} ${it.name}<small>${it.where}</small></li>`
        )
        .join('')
    : '<li class="empty">Aucun résultat</li>';
  results.hidden = false;
}
function pick(i) {
  const it = shown[i];
  if (!it) return;
  results.hidden = true;
  input.value = it.kind === 'piste' ? it.name : `${it.label} ${it.name}`;
  input.blur();
  select(it.kind, it.id, { fly: true });
}
input.addEventListener('input', renderResults);
input.addEventListener('focus', renderResults);
input.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
    [...results.children].forEach((li, i) => li.classList.toggle('active', i === active));
    results.children[active]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') pick(active);
  else if (e.key === 'Escape') {
    results.hidden = true;
    input.blur();
  }
});
results.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li[data-i]');
  if (li) pick(Number(li.dataset.i));
});
input.addEventListener('blur', () => setTimeout(() => (results.hidden = true), 150));

// Accès console pour le débogage
window.__app = { map, select, overview };
