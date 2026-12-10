import {
  aRappeler, idPromo, remise, refsDepuisTexte, parserPromosTexte, normaliser, normRef,
} from './match.js';
import { ouvrirStore } from './store.js';
import { estPdf, ouvrirPdf } from './pdf.js';

// ---------- Utilitaires ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lienSur = (u) => (/^https:\/\//.test(u || '') ? u : '');
const euro = (n) => (n == null || n === '' ? '' : `${Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €`);
const dateFr = (d) => (d ? new Date(d).toLocaleDateString('fr-FR') : '');
const aujourdhui = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nouvelId = (p) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
function toast(msg) {
  $('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

// Boîte de choix intégrée (alert/confirm/prompt sont bloqués dans claude.ai).
function choisir(titre, options) {
  const d = $('#d-choix');
  $('#choix-titre', d).textContent = titre;
  $('#choix-options', d).innerHTML = options.map((o, i) => `<button class="${o.cls || 'secondaire'}" data-i="${i}">${esc(o.label)}</button>`).join('')
    + '<button class="lien gris" data-i="-1">Annuler</button>';
  return new Promise((ok) => {
    $$('#choix-options button', d).forEach((b) => b.addEventListener('click', () => {
      d.close(); ok(b.dataset.i === '-1' ? null : options[+b.dataset.i].value);
    }));
    d.showModal();
  });
}
const confirmer = async (msg) => (await choisir(msg, [{ label: 'Oui, confirmer', value: true, cls: 'danger' }])) === true;

// ---------- État ----------
let S; // stockage
let PROMOS = [];
let MAJ_PROMOS = null;
let CLIENTS = [];
let photosEnAttente = []; // {blob, url}

async function chargerPromos() {
  const [{ promos: auto, maj }, manuelles] = await Promise.all([S.promosAuto(), S.promosManuelles()]);
  MAJ_PROMOS = maj;
  const parId = new Map();
  for (const p of [...auto, ...manuelles]) parId.set(idPromo(p), p);
  PROMOS = [...parId.values()];
  $('#etat-promos').textContent = `${PROMOS.length} promos`
    + (maj ? ` · site lu le ${dateFr(maj)}` : '')
    + (manuelles.length ? ` · ${manuelles.length} saisies à la main` : '')
    + (S.mode === 'cloud' ? ' · ☁️ synchronisé' : '');
  $('#catalogue').innerHTML = PROMOS.slice(0, 600)
    .map((p) => `<option value="${esc(p.name)}">${esc(p.ref || '')}</option>`).join('');
}
async function chargerClients() { CLIENTS = await S.listerClients(); }

// ---------- Navigation ----------
function afficher(vue) {
  $$('.vue').forEach((v) => v.classList.toggle('active', v.id === vue));
  $$('.onglets button').forEach((b) => b.classList.toggle('active', b.dataset.vue === vue));
  if (vue === 'v-rappels') rendreRappels();
  if (vue === 'v-clients') rendreClients();
  if (vue === 'v-promos') rendrePromos();
  window.scrollTo(0, 0);
}
$$('.onglets button').forEach((b) => b.addEventListener('click', () => afficher(b.dataset.vue)));

// ---------- Vue : À rappeler ----------
function messageSms(r) {
  const p = r.promo; const pct = remise(p);
  return `Bonjour, c'est Narbonne Accessoires. Le produit qui vous intéressait (${p.name}) est en promo`
    + (pct ? ` à -${pct}%` : '') + (p.price ? `, ${euro(p.price)}` : '')
    + (p.ends ? ` jusqu'au ${dateFr(p.ends)}` : '') + '. On vous le met de côté ?';
}

function rendreRappels() {
  const liste = aRappeler(CLIENTS, PROMOS);
  $('#nb-rappels').textContent = liste.length;
  const el = $('#liste-rappels');
  if (!liste.length) {
    el.innerHTML = `<div class="vide">Aucun client à rappeler pour l'instant.<br>
      ${CLIENTS.length ? 'Les promos actuelles ne correspondent à aucun intérêt client.' : 'Ajoute ton premier devis avec l’onglet ➕.'}</div>`;
    return;
  }
  el.innerHTML = liste.map((r, i) => {
    const c = r.client; const p = r.promo;
    const cls = r.score >= 70 ? '' : r.score >= 45 ? 'moyen' : 'faible';
    const tel = c.tel ? c.tel.replace(/[^\d+]/g, '') : '';
    const url = lienSur(p.url);
    return `<div class="carte">
      <div class="tete">
        <div><span class="num">N° ${esc(c.numero)}</span> ${esc(c.nom || '')}
          <div class="sous">Voulait : ${esc(r.interet.produit || r.interet.ref)}${r.interet.prix ? ` · devis ${euro(r.interet.prix)}` : ''} · ${dateFr(c.dateDevis)}</div></div>
        <span class="score ${cls}">${r.score}</span>
      </div>
      <div class="promo-ligne">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(p.name)}</a>` : esc(p.name)}
        ${p.ref ? `<span class="sous">· réf. ${esc(p.ref)}</span>` : ''}<br>
        <span class="prix">${euro(p.price)}</span>${p.old_price ? `<span class="barre">${euro(p.old_price)}</span>` : ''}
        ${remise(p) ? ` <strong>-${remise(p)}%</strong>` : ''}</div>
      <div class="raisons">${r.raisons.map(esc).join(' · ')}</div>
      ${tel ? `<div class="tel">📞 <span>${esc(c.tel)}</span> <button class="lien" data-copier="${i}">copier le SMS</button></div>` : ''}
      <div class="actions">
        ${tel ? `<a href="tel:${esc(tel)}">Appeler</a><a href="sms:${esc(tel)}?&body=${encodeURIComponent(messageSms(r))}">SMS</a>` : ''}
        <button data-fiche="${esc(c.numero)}">Fiche</button>
        <button class="ok" data-traiter="${i}">✅ Fait</button>
      </div>
    </div>`;
  }).join('');
  $$('[data-traiter]', el).forEach((b) => b.addEventListener('click', () => traiterRappel(liste[+b.dataset.traiter])));
  $$('[data-fiche]', el).forEach((b) => b.addEventListener('click', () => ouvrirFiche(b.dataset.fiche)));
  $$('[data-copier]', el).forEach((b) => b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(messageSms(liste[+b.dataset.copier])); toast('SMS copié'); } catch { toast('Copie refusée'); }
  }));
}

async function traiterRappel(r) {
  const resultat = await choisir(`N° ${r.client.numero} – résultat de l'appel ?`, [
    { label: '👍 Intéressé / RDV', value: 'intéressé' },
    { label: '✅ Vendu', value: 'vendu', cls: 'ok' },
    { label: '🙅 Pas intéressé par cette promo', value: 'pas intéressé (promo)' },
    { label: '📵 Injoignable (on retentera)', value: 'injoignable' },
    { label: '❌ Plus du tout intéressé', value: 'perdu' },
  ]);
  if (!resultat) return;
  const c = await S.lireClient(r.client.numero);
  c.contacts ??= [];
  c.contacts.push({
    date: new Date().toISOString(), resultat, produit: r.interet.produit,
    promoId: resultat === 'injoignable' ? null : r.promoId, promo: r.promo.name, prix: r.promo.price ?? null,
  });
  if (resultat === 'vendu') {
    const it = c.interets.find((x) => x.id === r.interet.id);
    if (it) it.achete = true;
    if (c.interets.every((x) => x.achete)) c.statut = 'vendu';
  }
  if (resultat === 'perdu') c.statut = 'perdu';
  await S.ecrireClient(c);
  await chargerClients();
  rendreRappels();
  toast('Noté 👍');
}

// ---------- Vue : Nouveau devis ----------
function ajouterLigneInteret(v = {}, conteneur = $('#interets')) {
  const n = $('#t-interet').content.firstElementChild.cloneNode(true);
  $('.i-produit', n).value = v.produit || '';
  $('.i-ref', n).value = v.ref || '';
  $('.i-prix', n).value = v.prix ?? '';
  $('.i-seuil', n).value = v.seuil ?? '';
  $('.i-cible', n).value = v.prixCible ?? '';
  if (v.id) n.dataset.id = v.id;
  if (v.achete) n.dataset.achete = '1';
  $('.suppr', n).addEventListener('click', () => n.remove());
  $('.i-produit', n).addEventListener('change', (e) => {
    const p = PROMOS.find((x) => x.name === e.target.value);
    if (p && !$('.i-ref', n).value) $('.i-ref', n).value = p.ref || '';
  });
  conteneur.append(n);
  return n;
}
$('#b-add-interet').addEventListener('click', () => ajouterLigneInteret().querySelector('.i-produit').focus());

async function compresser(fichier, max = 1600) {
  const img = await createImageBitmap(fichier);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.8));
}

async function ajouterFichiersDevis(fichiers) {
  for (const f of fichiers) {
    if (estPdf(f)) {
      try {
        const pdf = await ouvrirPdf(f, 10);
        const apercu = await pdf.image(1, 300);
        photosEnAttente.push({ blob: f, type: 'pdf', nom: f.name, pdf, url: URL.createObjectURL(apercu) });
      } catch (err) { console.error(err); toast(`PDF illisible : ${f.name}`); }
    } else if (f.type.startsWith('image/')) {
      const blob = await compresser(f);
      photosEnAttente.push({ blob, type: 'image', url: URL.createObjectURL(blob) });
    }
  }
  $('#apercu-photos').innerHTML = photosEnAttente.map((p) => `<img src="${p.url}" alt="devis" title="${esc(p.nom || '')}">`).join('');
  $('#b-ocr').hidden = !photosEnAttente.length;
  if (photosEnAttente.length && (S.lecteurDevis || photosEnAttente.some((p) => p.type === 'pdf'))) lireDevis();
}
$('#in-photo').addEventListener('change', async (e) => { await ajouterFichiersDevis([...e.target.files]); e.target.value = ''; });

// Glisser-déposer (PC)
function zoneDepot(el, action) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('survol'); });
  el.addEventListener('dragleave', () => el.classList.remove('survol'));
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('survol'); action([...e.dataTransfer.files]); });
}
zoneDepot($('#depot-devis'), ajouterFichiersDevis);

// Texte des PDF + images (photos, ou pages de PDF scannés) à faire lire.
async function contenuALire(max = 4) {
  let texte = '';
  const images = [];
  for (const p of photosEnAttente) {
    if (p.type === 'pdf') {
      if (p.pdf.texteUtile) texte += `\n${p.pdf.textes.join('\n')}`;
      else for (let i = 1; i <= Math.min(p.pdf.nb, 3); i++) images.push(await p.pdf.image(i));
    } else images.push(p.blob);
  }
  return { texte: texte.trim(), images: images.slice(0, max) };
}

// Lecture locale (hors claude.ai) : OCR Tesseract, on ne récupère que des références.
async function lecteurTesseract({ images, texte = '' }) {
  if (images.length) {
    const { default: Tesseract } = await import('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js');
    for (const b of images) texte += `\n${(await Tesseract.recognize(b, 'fra')).data.text}`;
  }
  return { lignes: refsDepuisTexte(texte, PROMOS).slice(0, 25).map((r) => ({ ref: r.ref, designation: r.promo?.name || '' })) };
}

async function lireDevis() {
  const b = $('#b-ocr');
  b.disabled = true; b.textContent = '⏳ Lecture du devis…';
  try {
    const lire = S.lecteurDevis || lecteurTesseract;
    const res = await lire(await contenuALire(await S.maxImages() || 4));
    const f = $('#f-devis');
    if (res.numero && !f.numero.value) f.numero.value = res.numero;
    if (res.nom && !f.nom.value) f.nom.value = res.nom;
    if (res.tel && !f.tel.value) f.tel.value = res.tel;
    if (res.date && /^\d{4}-\d{2}-\d{2}$/.test(res.date)) f.dateDevis.value = res.date;
    const connues = new Map(PROMOS.filter((p) => p.ref).map((p) => [normRef(p.ref), p]));
    const lignes = res.lignes.map((l) => ({ ...l, promo: connues.get(normRef(l.ref)) }));
    $('#ocr-res').innerHTML = lignes.length
      ? `<p class="aide">Touche les produits qui l'intéressent :</p>${lignes.map((l, i) => `<button type="button" class="chip ${l.promo ? 'promo' : ''}" data-i="${i}">+ ${esc((l.designation || l.ref || '').slice(0, 40))}${l.ref ? ` · ${esc(l.ref)}` : ''}${l.prix ? ` · ${euro(l.prix)}` : ''}${l.promo ? ' 🏷️' : ''}</button>`).join('')}`
      : '<span class="aide">Rien de lisible. Saisis les produits à la main.</span>';
    $$('#ocr-res .chip').forEach((c) => c.addEventListener('click', () => {
      const l = lignes[+c.dataset.i];
      const vide = $$('#interets .interet').find((n) => !$('.i-produit', n).value && !$('.i-ref', n).value);
      vide?.remove();
      ajouterLigneInteret({ produit: l.designation || l.promo?.name || l.ref, ref: l.ref || '', prix: typeof l.prix === 'number' ? l.prix : null });
      c.remove();
    }));
  } catch (err) {
    console.error(err);
    toast('Lecture impossible – saisis les produits à la main');
  }
  b.disabled = false; b.textContent = '🔎 Relire le devis';
}
$('#b-ocr').addEventListener('click', lireDevis);

function lireInterets(conteneur) {
  return $$('.interet', conteneur).map((n) => ({
    id: n.dataset.id || nouvelId('it'),
    produit: $('.i-produit', n).value.trim(),
    ref: $('.i-ref', n).value.trim(),
    prix: $('.i-prix', n).value ? Number($('.i-prix', n).value) : null,
    seuil: $('.i-seuil', n).value ? Number($('.i-seuil', n).value) : null,
    prixCible: $('.i-cible', n).value ? Number($('.i-cible', n).value) : null,
    achete: n.dataset.achete === '1',
  })).filter((x) => x.produit || x.ref);
}

function reinitDevis() {
  $('#f-devis').reset();
  $('#f-devis').dateDevis.value = aujourdhui();
  $('#interets').innerHTML = '';
  $('#apercu-photos').innerHTML = '';
  $('#ocr-res').innerHTML = '';
  $('#b-ocr').hidden = true;
  $('#b-ocr').textContent = '🔎 Lire le devis';
  photosEnAttente.forEach((p) => URL.revokeObjectURL(p.url));
  photosEnAttente = [];
  ajouterLigneInteret();
}

$('#f-devis').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const numero = f.numero.value.trim();
  const interets = lireInterets($('#interets'));
  if (!interets.length) { toast('Ajoute au moins un produit'); return; }
  const btn = $('button[type=submit]', f); btn.disabled = true;
  try {
    const existant = await S.lireClient(numero);
    const photos = [];
    for (const p of photosEnAttente) {
      try { photos.push({ id: await S.ajouterPhoto(p.blob), type: p.type, nom: p.nom || '' }); } catch { toast('Fichier non enregistré'); }
    }
    const devis = { date: f.dateDevis.value || aujourdhui(), photos, note: f.note.value.trim() };
    const c = existant || { numero, creeLe: new Date().toISOString(), interets: [], contacts: [], devis: [], statut: 'en cours' };
    c.nom = f.nom.value.trim() || c.nom || '';
    c.tel = f.tel.value.trim() || c.tel || '';
    c.chaleur = f.chaleur.value;
    c.dateDevis = devis.date;
    c.devis = [...(c.devis || []), devis];
    c.interets = [...(c.interets || []), ...interets.map((i) => ({ ...i, dateDevis: devis.date }))];
    if (c.statut === 'perdu' || c.statut === 'vendu') c.statut = 'en cours';
    await S.ecrireClient(c);
    await chargerClients();
    reinitDevis();
    const n = aRappeler([c], PROMOS).length;
    if (n) { toast(`🔥 Déjà ${n} promo(s) pour ce client !`); afficher('v-rappels'); }
    else toast(existant ? `Client ${numero} complété` : `Client ${numero} enregistré`);
  } catch (err) {
    console.error(err);
    toast(err?.code === 'quota_exceeded' ? 'Base pleine : supprime d’anciens clients' : 'Enregistrement impossible, réessaie');
  } finally { btn.disabled = false; }
});

// ---------- Vue : Clients ----------
function rendreClients() {
  const q = normaliser($('#recherche-client').value);
  const liste = CLIENTS
    .filter((c) => !q || normaliser(`${c.numero} ${c.nom} ${(c.interets || []).map((i) => `${i.produit} ${i.ref}`).join(' ')}`).includes(q))
    .sort((a, b) => (b.dateDevis || '').localeCompare(a.dateDevis || ''));
  $('#liste-clients').innerHTML = liste.length ? liste.map((c) => `
    <button class="carte cliquable" data-fiche="${esc(c.numero)}">
      <div class="tete"><div><span class="num">N° ${esc(c.numero)}</span> ${esc(c.nom || '')}
        <span class="badge ${esc(c.chaleur)}">${esc(c.chaleur)}</span>
        ${c.statut !== 'en cours' ? `<span class="badge ${esc(c.statut)}">${esc(c.statut)}</span>` : ''}</div>
        <span class="sous">${dateFr(c.dateDevis)}</span></div>
      <div class="sous">${(c.interets || []).map((i) => `${i.achete ? '✅ ' : ''}${esc(i.produit || i.ref)}`).join(' · ')}</div>
    </button>`).join('') : '<div class="vide">Aucun client.</div>';
  $$('#liste-clients [data-fiche]').forEach((n) => n.addEventListener('click', () => ouvrirFiche(n.dataset.fiche)));
}
$('#recherche-client').addEventListener('input', rendreClients);

async function ouvrirFiche(numero) {
  const c = await S.lireClient(numero);
  if (!c) return;
  const fichiers = (c.devis || []).flatMap((d) => d.photos || []).map((f) => (typeof f === 'string' ? { id: f, type: 'image' } : f));
  const ids = fichiers.map((f) => f.id);
  for (const f of fichiers) f.url = await S.urlPhoto(f.id);
  const el = $('#fiche');
  el.innerHTML = `
    <button class="fermer" aria-label="Fermer">✕</button>
    <h2>N° ${esc(c.numero)}</h2>
    <div class="rang"><label>Nom<input id="fc-nom" value="${esc(c.nom)}"></label>
      <label>Téléphone<input id="fc-tel" type="tel" value="${esc(c.tel)}"></label></div>
    <div class="rang"><label>Intérêt<select id="fc-chaleur">
        ${[['chaud', '🔥 Chaud'], ['tiede', '🙂 Tiède'], ['froid', '🧊 Froid']].map(([v, l]) => `<option ${v === c.chaleur ? 'selected' : ''} value="${v}">${l}</option>`).join('')}</select></label>
      <label>Statut<select id="fc-statut">
        ${['en cours', 'vendu', 'perdu'].map((v) => `<option ${v === c.statut ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
    ${fichiers.some((f) => f.url) ? `<h2>Devis</h2><div class="photos">${fichiers.filter((f) => f.url).map((f) => (f.type === 'pdf'
    ? `<a class="fichier-pdf" href="${esc(f.url)}" target="_blank" rel="noopener" download="${esc(f.nom || 'devis.pdf')}">📄<br>${esc((f.nom || 'devis.pdf').slice(0, 24))}</a>`
    : `<img src="${esc(f.url)}" alt="devis">`)).join('')}</div>` : ''}
    ${(c.devis || []).filter((d) => d.note).map((d) => `<div class="histo">${dateFr(d.date)} – ${esc(d.note)}</div>`).join('')}
    <h2>Produits suivis</h2><div id="fc-interets"></div>
    <button type="button" id="fc-add" class="secondaire">+ Ajouter un produit</button>
    <h2>Historique des appels</h2>
    ${(c.contacts || []).length ? c.contacts.slice().reverse().map((h) => `<div class="histo"><strong>${dateFr(h.date)}</strong> – ${esc(h.resultat)}<br><span class="sous">${esc(h.promo || '')} ${h.prix ? `à ${euro(h.prix)}` : ''}</span></div>`).join('') : '<p class="aide">Aucun appel pour l’instant.</p>'}
    <button id="fc-save" class="principal">Enregistrer</button>
    <button id="fc-del" class="lien">Supprimer ce client</button>`;
  const cont = $('#fc-interets', el);
  for (const it of c.interets || []) ajouterLigneInteret(it, cont);
  $('#fc-add', el).addEventListener('click', () => ajouterLigneInteret({}, cont));
  $$('.photos img', el).forEach((img) => img.addEventListener('click', () => {
    $('#zoom img').src = img.src; $('#zoom').showModal();
  }));
  $('.fermer', el).addEventListener('click', () => $('#d-fiche').close());
  $('#fc-save', el).addEventListener('click', async () => {
    const anciens = new Map((c.interets || []).map((i) => [i.id, i]));
    c.nom = $('#fc-nom', el).value.trim();
    c.tel = $('#fc-tel', el).value.trim();
    c.chaleur = $('#fc-chaleur', el).value;
    c.statut = $('#fc-statut', el).value;
    c.interets = lireInterets(cont).map((i) => ({ ...anciens.get(i.id), ...i }));
    await S.ecrireClient(c);
    await chargerClients();
    $('#d-fiche').close();
    rendreClients(); rendreRappels();
    toast('Fiche enregistrée');
  });
  $('#fc-del', el).addEventListener('click', async () => {
    $('#d-fiche').close();
    if (!(await confirmer(`Supprimer définitivement le client ${c.numero} ?`))) { $('#d-fiche').showModal(); return; }
    for (const id of ids) await S.supprimerPhoto(id);
    await S.supprimerClient(c.numero);
    await chargerClients();
    rendreClients(); rendreRappels();
    toast('Client supprimé');
  });
  $('#d-fiche').showModal();
}
$('#zoom').addEventListener('click', () => $('#zoom').close());

// ---------- Vue : Promos ----------
function rendrePromos() {
  const q = normaliser($('#recherche-promo').value);
  const liste = PROMOS.filter((p) => !q || normaliser(`${p.ref} ${p.name} ${p.category || ''}`).includes(q))
    .sort((a, b) => remise(b) - remise(a)).slice(0, 200);
  $('#liste-promos').innerHTML = liste.length ? liste.map((p) => {
    const url = lienSur(p.url);
    return `<div class="carte"><div class="tete"><div>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(p.name)}</a>` : esc(p.name)}
      <div class="sous">${p.ref ? `réf. ${esc(p.ref)}` : 'réf. inconnue'}${p.ends ? ` · fin ${dateFr(p.ends)}` : ''}${p.source === 'manuel' ? ' · saisie manuelle' : p.source === 'pdf' ? ' · catalogue PDF' : ''}</div></div>
      ${remise(p) ? `<span class="score">-${remise(p)}%</span>` : ''}</div>
      <span class="prix">${euro(p.price)}</span>${p.old_price ? `<span class="barre">${euro(p.old_price)}</span>` : ''}
    </div>`;
  }).join('') : '<div class="vide">Aucune promo chargée pour l’instant.<br>Ajoute-les à la main ci-dessous en attendant la récupération automatique.</div>';
}
$('#recherche-promo').addEventListener('input', rendrePromos);

async function importerPromosFichiers(fichiers) {
  const etat = $('#import-promos-etat');
  if (!S.lecteurPromos) {
    // Hors claude.ai : on extrait le texte pour le compléter à la main.
    let t = '';
    for (const f of fichiers.filter(estPdf)) t += (await ouvrirPdf(f)).textes.join('\n');
    $('#promos-texte').value = t;
    $('#promos-texte').closest('details').open = true;
    toast('Texte extrait : mets-le au format REF ; Nom ; prix ; ancien prix');
    return;
  }
  const annee = new Date().getFullYear();
  const trouvees = [];
  const lots = []; // morceaux à faire lire : {texte} ou {images}
  const maxImg = Math.max(1, Math.min(await S.maxImages(), 3));
  try {
    etat.textContent = '⏳ Ouverture du fichier…';
    for (const f of fichiers) {
      if (estPdf(f)) {
        const pdf = await ouvrirPdf(f, 80);
        if (pdf.texteUtile) {
          for (let i = 0; i < pdf.nb; i += 4) lots.push({ texte: pdf.textes.slice(i, i + 4).join('\n\n') });
        } else {
          for (let i = 1; i <= pdf.nb; i += maxImg) {
            lots.push({ pages: Array.from({ length: Math.min(maxImg, pdf.nb - i + 1) }, (_, k) => i + k), pdf });
          }
        }
      } else if (f.type.startsWith('image/')) lots.push({ images: [await compresser(f, 2000)] });
    }
    for (let i = 0; i < lots.length; i++) {
      etat.textContent = `⏳ Claude lit les promos… ${i + 1}/${lots.length} (${trouvees.length} trouvées)`;
      const l = lots[i];
      const images = l.images || (l.pages ? await Promise.all(l.pages.map((n) => l.pdf.image(n, 1800))) : []);
      try { trouvees.push(...await S.lecteurPromos({ texte: l.texte || '', images, annee })); } catch (err) {
        console.error(err);
        if (err?.code === 'not_granted') throw err;
      }
    }
  } catch (err) {
    console.error(err);
    etat.textContent = 'Lecture impossible. Réessaie, ou colle les promos à la main.';
    return;
  }
  const parId = new Map();
  for (const p of trouvees) parId.set(idPromo(p), { ...p, discount_pct: p.discount_pct || remise(p) || null, source: 'pdf', fichier: fichiers[0]?.name || '' });
  const nouvelles = [...parId.values()];
  if (!nouvelles.length) { etat.textContent = 'Aucune promo trouvée dans ce fichier.'; return; }
  const actuelles = await S.promosManuelles();
  const choix = actuelles.some((p) => p.source === 'pdf')
    ? await choisir(`${nouvelles.length} promos lues. Les promos du PDF précédent :`, [
      { label: 'Remplacer (nouveau mois)', value: 'remplacer', cls: 'ok' },
      { label: 'Garder et ajouter', value: 'ajouter' },
    ])
    : 'ajouter';
  if (!choix) { etat.textContent = 'Import annulé.'; return; }
  const base = choix === 'remplacer' ? actuelles.filter((p) => p.source !== 'pdf') : actuelles;
  await S.ecrirePromosManuelles([...base, ...nouvelles]);
  await chargerPromos(); rendrePromos();
  etat.textContent = `✅ ${nouvelles.length} promos importées (${nouvelles.filter((p) => p.ref).length} avec référence). Vérifie-les ci-dessous.`;
  const n = aRappeler(CLIENTS, PROMOS).length;
  if (n) toast(`🔥 ${n} client(s) à rappeler !`);
}
$('#in-promos-pdf').addEventListener('change', async (e) => { const f = [...e.target.files]; e.target.value = ''; await importerPromosFichiers(f); });
zoneDepot($('#depot-promos'), importerPromosFichiers);

$('#b-import-promos').addEventListener('click', async () => {
  const nouvelles = parserPromosTexte($('#promos-texte').value);
  if (!nouvelles.length) { toast('Rien à importer'); return; }
  await S.ecrirePromosManuelles([...(await S.promosManuelles()), ...nouvelles]);
  $('#promos-texte').value = '';
  await chargerPromos(); rendrePromos();
  toast(`${nouvelles.length} promo(s) ajoutée(s)`);
});
$('#b-vider-manuelles').addEventListener('click', async () => {
  if (!(await confirmer('Effacer toutes les promos saisies à la main ?'))) return;
  await S.ecrirePromosManuelles([]);
  await chargerPromos(); rendrePromos();
});

$('#b-export').addEventListener('click', async () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(await S.exporter())], { type: 'application/json' }));
  a.download = `suivi-clients-${aujourdhui()}.json`;
  a.click();
});
$('#in-import').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const s = JSON.parse(await f.text());
    if (!(await confirmer(`Restaurer ${s.clients?.length || 0} clients ? (même n° = remplacé)`))) return;
    await S.importer(s);
    await chargerClients(); await chargerPromos();
    toast('Sauvegarde restaurée');
  } catch { toast('Fichier invalide'); }
  e.target.value = '';
});

// ---------- Démarrage ----------
reinitDevis();
$('#etat-promos').textContent = 'Connexion…';
(async () => {
  S = await ouvrirStore();
  if (S.mode === 'cloud') $('#bloc-sauvegarde').hidden = true;
  if (S.avertissement) toast(S.avertissement);
  try {
    await Promise.all([chargerPromos(), chargerClients()]);
  } catch (err) {
    console.error(err);
    $('#etat-promos').textContent = 'Données injoignables pour l’instant – réessaie dans un moment';
  }
  afficher('v-rappels');
  if (S.mode === 'local' && navigator.storage?.persist) navigator.storage.persist().catch(() => {});
})();
