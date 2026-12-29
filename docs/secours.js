/* Secours : appel, position exacte à lire ou envoyer, postes de secours */
import { ico, $, esc, hav, fmtLen } from './util.js';

const dms = (v, pos, neg) => {
  const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60), s = ((a - d) * 60 - m) * 60;
  return `${d}° ${String(m).padStart(2, '0')}′ ${s.toFixed(1).padStart(4, '0').replace('.', ',')}″ ${v >= 0 ? pos : neg}`;
};

export async function initSecours({ map, gps }) {
  const data = await fetch('data/secours.json').then((r) => r.json());
  const tel = data.numero.replace(/\s/g, '');

  for (const p of data.postes) {
    const el = document.createElement('div');
    el.className = 'aid-pin';
    el.title = `Poste de secours ${p.n}`;
    el.innerHTML = '<span></span>';
    new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(p.at).addTo(map);
  }

  let timer = 0;
  function where() {
    const p = gps.last(true);
    if (!p) return null;
    const n = gps.nearest(p.lng, p.lat);
    const place = n.p.kind === 'remontee' ? `${n.p.liftLabel} ${n.p.name}` : `piste ${n.p.name || (n.named ? 'proche de ' + n.named.name : 'sans nom')}`;
    const post = data.postes.map((x) => ({ ...x, d: hav([p.lng, p.lat], x.at) })).sort((a, b) => a.d - b.d)[0];
    return { ...p, place: n.d < 80 ? `sur ${n.p.kind === 'remontee' ? 'le ' + place[0].toLowerCase() + place.slice(1) : 'la ' + place}` : n.d < 3000 ? `à ${fmtLen(n.d)} de ${place}` : 'hors du domaine', post, on: n.d < 3000 };
  }
  const message = (w) => `Besoin de secours aux Saisies, ${w.place}${w.z ? `, altitude ${Math.round(w.z)} m` : ''}. Position GPS : ${w.lat.toFixed(5)}, ${w.lng.toFixed(5)} (précision ${Math.round(w.acc || 0)} m). https://maps.google.com/?q=${w.lat.toFixed(5)},${w.lng.toFixed(5)}`;

  function render() {
    const w = where();
    $('#sosPos').innerHTML = w
      ? `<p class="sos-place">${esc(w.place[0].toUpperCase() + w.place.slice(1))}${w.z ? `, ${Math.round(w.z)} m` : ''}</p>
         <p class="sos-coord">${w.lat.toFixed(5)}, ${w.lng.toFixed(5)}</p>
         <p class="hint">${dms(w.lat, 'N', 'S')}, ${dms(w.lng, 'E', 'O')}<br>Précision ${Math.round(w.acc || 0)} m, relevé il y a ${Math.max(0, Math.round((Date.now() - w.t) / 1000))} s${w.on ? `<br>Poste de secours le plus proche : ${esc(w.post.n)}, à ${fmtLen(w.post.d)} à vol d'oiseau` : ''}</p>
         <div class="btns"><a class="btn ghost" id="sosSms" href="sms:?&body=${encodeURIComponent(message(w))}">${ico('message-square')}SMS</a><button class="btn ghost" id="sosCopy">${ico('copy')}Copier</button></div>`
      : `<p class="hint">${esc(gps.problem() || 'Recherche de ta position…')} En attendant, donne le nom de la piste et le numéro de la balise la plus proche.</p>`;
    const c = $('#sosCopy');
    if (c) c.onclick = async () => {
      await navigator.clipboard.writeText(message(w));
      c.textContent = 'Copié';
    };
  }
  function open() {
    $('#sos').hidden = false;
    gps.locate({ quiet: true }).then(render);
    render();
    clearInterval(timer);
    timer = setInterval(render, 4000);
    $('#sos112').focus();
  }
  const close = () => {
    $('#sos').hidden = true;
    clearInterval(timer);
  };
  $('#sosBtn').onclick = open;
  $('#sosClose').onclick = close;
  $('#sos').addEventListener('click', (e) => e.target.id === 'sos' && close());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !$('#sos').hidden && close());
  $('#sosPiste').href = 'tel:' + tel;
  $('#sosPiste small').textContent = data.numero;
  $('#sosDocs').innerHTML = data.medecins.map((m) => `<li><span>${esc(m.n)}</span><a href="tel:${m.tel.replace(/\s/g, '')}">${esc(m.tel)}</a></li>`).join('');
  return { open };
}
