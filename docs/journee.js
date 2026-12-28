/* Onglet « Ma journée » : favoris, programme et point de rendez-vous */
import { ico, $, esc, fmtAlt, hav, DIFF } from './util.js';

const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
const keyOf = (it) => it.kind + ':' + it.id;

export function initJournee({ map, pistes, lifts, groups, select, route, showTab }) {
  let favs = store.get('favoris', []);
  let prog = store.get('programme', []);

  /* ----- Description d'un élément ----- */
  const liftById = new Map(lifts.features.map((f) => [f.properties.id, f.properties]));
  function info(it) {
    if (it.kind === 'piste') {
      const p = groups.get(it.id)?.[0]?.properties;
      if (!p) return null;
      const d = DIFF[p.difficulty] || DIFF.inconnue;
      return { label: p.name || 'Liaison sans nom', sub: `Piste ${d.label.toLowerCase()}`, dot: `<span class="dot" style="--c:${d.css}"></span>` };
    }
    const p = liftById.get(it.id);
    if (!p) return null;
    return { label: p.name || 'Sans nom', sub: p.liftLabel, dot: '<span class="dot lift"></span>' };
  }

  /* ----- Favoris ----- */
  const isFav = (it) => favs.some((f) => keyOf(f) === keyOf(it));
  function toggleFav(it) {
    favs = isFav(it) ? favs.filter((f) => keyOf(f) !== keyOf(it)) : [...favs, it];
    store.set('favoris', favs);
    renderFavs();
    refreshInfoButtons();
  }
  function renderFavs() {
    const items = favs.map((f) => ({ f, i: info(f) })).filter((x) => x.i);
    $('#favList').innerHTML = items.length
      ? items
          .map(({ f, i }) => `<li data-k="${keyOf(f)}">${i.dot}<span class="grow"><b>${esc(i.label)}</b><small>${esc(i.sub)}</small></span>
            <button class="mini" data-act="prog" title="Ajouter au programme">${ico('plus')}</button><button class="mini" data-act="unfav" title="Retirer des favoris">${ico('star')}</button></li>`)
          .join('')
      : '<li class="empty-hint">Aucun favori pour l\'instant. Ajoute une piste avec l\'étoile de sa fiche.</li>';
  }
  $('#favList').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-k]');
    if (!li) return;
    const it = favs.find((f) => keyOf(f) === li.dataset.k);
    const act = e.target.closest('button')?.dataset.act;
    if (act === 'unfav') toggleFav(it);
    else if (act === 'prog') addProg(it);
    else select(it.kind, it.id, { fly: true });
  });

  /* ----- Programme ----- */
  function addProg(it) {
    prog = [...prog, { ...it }];
    store.set('programme', prog);
    renderProg();
    flash('#progList');
  }
  function renderProg() {
    const items = prog.map((p, idx) => ({ p, idx, i: info(p) })).filter((x) => x.i);
    $('#progList').innerHTML = items.length
      ? items
          .map(({ idx, i }) => `<li data-i="${idx}"><span class="num">${idx + 1}</span>${i.dot}<span class="grow"><b>${esc(i.label)}</b><small>${esc(i.sub)}</small></span>
            <button class="mini" data-act="up" title="Monter" ${idx === 0 ? 'disabled' : ''}>${ico('arrow-up')}</button><button class="mini" data-act="down" title="Descendre" ${idx === prog.length - 1 ? 'disabled' : ''}>${ico('arrow-down')}</button><button class="mini" data-act="del" title="Retirer">${ico('x')}</button></li>`)
          .join('')
      : '<li class="empty-hint">Ouvre une piste ou une remontée et ajoute-la ici, dans l\'ordre de ta journée.</li>';
    $('#progBtns').hidden = prog.length === 0;
    $('#progGo').disabled = prog.length < 1;
  }
  $('#progList').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    const i = +li.dataset.i;
    const act = e.target.closest('button')?.dataset.act;
    if (act === 'del') prog.splice(i, 1);
    else if (act === 'up' && i > 0) [prog[i - 1], prog[i]] = [prog[i], prog[i - 1]];
    else if (act === 'down' && i < prog.length - 1) [prog[i + 1], prog[i]] = [prog[i], prog[i + 1]];
    else if (!act) return select(prog[i].kind, prog[i].id, { fly: true });
    store.set('programme', prog);
    renderProg();
  });
  $('#progGo').onclick = () => {
    showTab('route');
    route.showProgram(prog);
  };
  $('#progClear').onclick = () => {
    prog = [];
    store.set('programme', prog);
    renderProg();
  };

  /* ----- Boutons dans la fiche piste / remontée ----- */
  function refreshInfoButtons() {
    const b = document.querySelector('#info [data-fav]');
    if (!b) return;
    const on = isFav({ kind: b.dataset.kind, id: b.dataset.id });
    b.title = on ? 'Retirer des favoris' : 'Ajouter aux favoris';
    b.classList.toggle('on', on);
  }
  $('#info').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-fav], button[data-prog]');
    if (!b) return;
    const it = { kind: b.dataset.kind, id: b.dataset.id };
    if (b.dataset.fav != null) toggleFav(it);
    else {
      addProg(it);
      b.innerHTML = ico('check');
      setTimeout(() => (b.innerHTML = ico('list-plus')), 1200);
    }
  });
  new MutationObserver(refreshInfoButtons).observe($('#infoBody'), { childList: true });

  function flash(sel) {
    const el = $(sel);
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  /* ----- Point de rendez-vous ----- */
  let rdv = store.get('rdv', null);
  let picking = false;
  const el = document.createElement('div');
  el.className = 'rdv-pin';
  el.innerHTML = '<span>RDV</span>';
  const marker = new maplibregl.Marker({ element: el, anchor: 'bottom', draggable: true });
  marker.on('dragend', () => {
    const ll = marker.getLngLat();
    setRdv({ ...rdv, lng: ll.lng, lat: ll.lat });
  });

  // lien reçu d'un ami : ?rdv=lat,lng&h=12:30&m=message
  const q = new URLSearchParams(location.search);
  if (q.get('rdv')) {
    const [lat, lng] = q.get('rdv').split(',').map(Number);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      rdv = { lat, lng, h: q.get('h') || '', m: q.get('m') || '' };
      history.replaceState(null, '', location.pathname + location.hash);
      setTimeout(() => {
        showTab('journee');
        map.flyTo({ center: [lng, lat], zoom: 15, pitch: 60, duration: 2000 });
      }, 800);
    }
  }

  function landmark(lng, lat) {
    let best = null;
    for (const f of lifts.features) {
      const c = f.geometry.coordinates;
      const p = f.properties;
      if (!p.name) continue;
      for (const [pt, where] of [[c[0], 'au départ'], [c[c.length - 1], "à l'arrivée"]]) {
        const d = hav([lng, lat], pt);
        if (d < 200 && (!best || d < best.d)) best = { d, txt: `${where} du ${p.liftLabel.toLowerCase()} ${p.name}`, z: pt[2] };
      }
    }
    if (best) return best;
    for (const f of pistes.features) {
      const p = f.properties;
      if (!p.name || f.geometry.type !== 'LineString') continue;
      for (const pt of f.geometry.coordinates) {
        const d = hav([lng, lat], pt);
        if (d < 120 && (!best || d < best.d)) best = { d, txt: `sur la piste ${p.name}`, z: pt[2] };
      }
    }
    return best;
  }

  function setRdv(v) {
    rdv = v;
    store.set('rdv', rdv);
    renderRdv();
  }

  // l'adresse locale de l'ordinateur ne sert à rien aux amis
  const online = !['localhost', '127.0.0.1'].includes(location.hostname);

  function shareText() {
    const lm = landmark(rdv.lng, rdv.lat);
    const osm = `https://www.openstreetmap.org/?mlat=${rdv.lat.toFixed(5)}&mlon=${rdv.lng.toFixed(5)}#map=16/${rdv.lat.toFixed(5)}/${rdv.lng.toFixed(5)}`;
    return [
      `⛷ Rendez-vous aux Saisies${rdv.h ? ' à ' + rdv.h : ''}${lm ? ', ' + lm.txt : ''}${rdv.m ? ' – ' + rdv.m : ''}.`,
      `📍 ${osm}`,
      ...(online ? [`🏔 En 3D : ${appLink()}`] : []),
    ].join('\n');
  }
  function appLink() {
    const u = new URL(location.origin + location.pathname);
    u.searchParams.set('rdv', `${rdv.lat.toFixed(5)},${rdv.lng.toFixed(5)}`);
    if (rdv.h) u.searchParams.set('h', rdv.h);
    if (rdv.m) u.searchParams.set('m', rdv.m);
    return u.toString();
  }

  function renderRdv() {
    const out = $('#rdvOut');
    if (!rdv) {
      marker.remove();
      out.innerHTML = '';
      $('#rdvPlace span').textContent = 'Placer sur la carte';
      return;
    }
    marker.setLngLat([rdv.lng, rdv.lat]).addTo(map);
    $('#rdvPlace span').textContent = 'Déplacer sur la carte';
    const lm = landmark(rdv.lng, rdv.lat);
    const ex = Number($('#exag').value) || 1;
    const z = lm?.z ?? (map.queryTerrainElevation([rdv.lng, rdv.lat]) ?? 0) / ex;
    out.innerHTML = `
      <p class="rdv-where">${lm ? esc(lm.txt.charAt(0).toUpperCase() + lm.txt.slice(1)) : 'Point sur la carte'} · ${fmtAlt(z)}</p>
      <div class="sun-row"><input type="time" id="rdvH" value="${esc(rdv.h)}" /><input type="text" id="rdvM" placeholder="Message (ex. terrasse du restaurant)" value="${esc(rdv.m)}" /></div>
      <div class="btns">
        <button id="rdvCopy" class="btn primary">Copier le message</button>
        ${navigator.share ? `<button id="rdvShare" class="btn ghost">${ico('share-2')}Partager</button>` : ''}
      </div>
      <div class="btns"><button id="rdvLink" class="btn ghost">Copier le lien</button><button id="rdvDel" class="btn ghost">Supprimer</button></div>
      <p class="hint" id="rdvMsg">Le message contient un lien OpenStreetMap qui s'ouvre sur n'importe quel téléphone. Tu peux aussi faire glisser le repère.</p>`;
    $('#rdvH').onchange = (e) => setRdv({ ...rdv, h: e.target.value });
    $('#rdvM').onchange = (e) => setRdv({ ...rdv, m: e.target.value });
    const copied = (txt) => {
      $('#rdvMsg').textContent = txt;
      $('#rdvMsg').classList.add('ok');
    };
    $('#rdvCopy').onclick = async () => {
      rdv.h = $('#rdvH').value; rdv.m = $('#rdvM').value; store.set('rdv', rdv);
      await navigator.clipboard.writeText(shareText());
      copied('Message copié : colle-le dans WhatsApp ou un SMS.');
    };
    $('#rdvLink').onclick = async () => {
      await navigator.clipboard.writeText(appLink());
      copied(online ? 'Lien copié : il ouvre la carte 3D sur ce point.' : "Lien copié (il s'ouvre dans l'app chez un ami qui l'a aussi lancée)");
    };
    $('#rdvShare')?.addEventListener('click', () => navigator.share({ title: 'Rendez-vous aux Saisies', text: shareText() }).catch(() => {}));
    $('#rdvDel').onclick = () => setRdv(null);
  }

  $('#rdvPlace').onclick = () => {
    picking = !picking;
    $('#rdvPlace').classList.toggle('on', picking);
    $('#pickBanner').hidden = !picking;
    $('#pickBanner').textContent = 'Touche la carte pour placer le point de rendez-vous';
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && picking) {
      picking = false;
      $('#rdvPlace').classList.remove('on');
      $('#pickBanner').hidden = true;
    }
  });

  function handleMapClick(e) {
    if (!picking) return false;
    picking = false;
    $('#rdvPlace').classList.remove('on');
    $('#pickBanner').hidden = true;
    setRdv({ lat: e.lngLat.lat, lng: e.lngLat.lng, h: rdv?.h || '', m: rdv?.m || '' });
    return true;
  }

  renderFavs();
  renderProg();
  renderRdv();

  return { handleMapClick, picking: () => picking, isFav };
}
