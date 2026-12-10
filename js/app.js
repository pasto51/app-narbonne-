import './compat.js?v=21';
import {
  aRappeler, idPromo, remise, refsDepuisTexte, parserPromosTexte, normaliser, normRef,
} from './match.js?v=21';
import { ouvrirStore } from './store.js?v=21';
import { estPdf, ouvrirPdf } from './pdf.js?v=21';
import { analyserTableau, lignesDepuisCsv } from './tableau.js?v=21';
import { lireDevisLocal } from './devis.js?v=21';

const VERSION = '21 · 10/12 15:52';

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
  const [{ promos: auto, maj }, manuelles, pdf, infoPdf] = await Promise.all([S.promosAuto(), S.promosManuelles(), S.promosPdf(), S.infoPromosPdf()]);
  MAJ_PROMOS = maj;
  const parId = new Map();
  for (const p of [...auto, ...pdf, ...manuelles]) parId.set(idPromo(p), p);
  PROMOS = [...parId.values()];
  $('#etat-promos').textContent = `${PROMOS.length} promos`
    + (infoPdf?.date ? ` · PDF du ${dateFr(infoPdf.date)}` : '')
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
        ${remise(p) ? ` <strong>-${remise(p)}%</strong>` : ''}${p.fin_serie ? ' · <strong>fin de série</strong>' : ''}</div>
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

// Aperçu image d'un PDF : jamais bloquant (le rendu peut échouer ou traîner sur un vieux navigateur).
function apercuPdf(p) {
  Promise.race([p.pdf.image(1, 300), new Promise((_, ko) => setTimeout(() => ko(new Error('aperçu trop long')), 10000))])
    .then((blob) => { if (blob) { p.url = URL.createObjectURL(blob); afficherApercus(); } })
    .catch((err) => console.warn('aperçu PDF', err));
}
function afficherApercus() {
  $('#apercu-photos').innerHTML = photosEnAttente.map((p) => (p.url
    ? `<img src="${p.url}" alt="devis" title="${esc(p.nom || '')}">`
    : `<span class="fichier-pdf">📄<br>${esc((p.nom || 'devis.pdf').slice(0, 24))}</span>`)).join('');
}
const etatDevis = (t) => { $('#devis-etat').textContent = t; };

async function ajouterFichiersDevis(fichiers) {
  for (const f of fichiers) {
    if (estPdf(f)) {
      etatDevis(`⏳ Ouverture de ${f.name || 'du PDF'}…`);
      let pdf = null;
      try { await verifierLisible(f); } catch (err) { etatDevis(`⚠️ ${err.message}`); continue; }
      try { pdf = await ouvrirPdf(f, 10); } catch (err) {
        console.error(err);
        etatDevis(`⚠️ Lecture auto impossible (${String(err?.message || err).slice(0, 100)}). Le PDF est gardé : saisis les produits à la main.`);
      }
      const p = { blob: f, type: 'pdf', nom: f.name, pdf, url: '' };
      photosEnAttente.push(p);
      if (pdf) apercuPdf(p);
    } else if (f.type.startsWith('image/')) {
      const blob = await compresser(f);
      photosEnAttente.push({ blob, type: 'image', url: URL.createObjectURL(blob) });
    } else {
      etatDevis(`⚠️ ${f.name || 'Ce fichier'} n'est ni un PDF ni une photo.`);
    }
  }
  afficherApercus();
  const lisibles = photosEnAttente.filter((p) => p.type === 'image' || p.pdf);
  $('#b-ocr').hidden = !lisibles.length;
  if (lisibles.length && (S.lecteurDevis || lisibles.some((p) => p.type === 'pdf'))) lireDevis();
}
$('#in-photo').addEventListener('change', async (e) => {
  const f = [...e.target.files]; e.target.value = '';
  if (!f.length) { toast(AUCUN_FICHIER); return; }
  toast(`Reçu : ${f.map(descr).join(', ')}`);
  await ajouterFichiersDevis(f);
});

// Glisser-déposer (PC)
const AUCUN_FICHIER = 'Aucun fichier reçu. Si tu glisses depuis un mail : enregistre d’abord le PDF (sur le bureau), puis glisse-le ici ou clique pour le choisir.';
function zoneDepot(el, action, etat) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('survol'); });
  el.addEventListener('dragleave', () => el.classList.remove('survol'));
  el.addEventListener('drop', (e) => {
    e.preventDefault(); el.classList.remove('survol');
    const f = [...(e.dataTransfer?.files || [])];
    if (!f.length) { etat ? (etat().textContent = AUCUN_FICHIER) : toast(AUCUN_FICHIER); return; }
    action(f);
  });
}
// Fichier illisible par le navigateur (OneDrive « dans le nuage », pièce jointe glissée depuis le mail…)
const CONSEIL_FICHIER = 'Le fichier n’est pas vraiment sur le PC (fichier OneDrive/SharePoint resté en ligne, ou glissé directement depuis un mail). '
  + 'Ouvre-le, fais « Enregistrer sous » sur le Bureau, puis glisse ce fichier-là ici (ou clique sur la zone pour le choisir).';
async function verifierLisible(f) {
  try { await f.slice(0, 8).arrayBuffer(); } catch (err) {
    throw new Error(`${f.name || 'fichier'} illisible. ${CONSEIL_FICHIER}`);
  }
  if (f.size < 2000 && estPdf(f)) throw new Error(`${f.name || 'fichier'} ne fait que ${f.size} octets : ce n’est qu’un raccourci. ${CONSEIL_FICHIER}`);
}
const descr = (f) => `${f.name || 'fichier'} (${Math.max(1, Math.round((f.size || 0) / 1024))} Ko)`;
zoneDepot($('#depot-devis'), async (f) => { toast(`Reçu : ${f.map(descr).join(', ')}`); await ajouterFichiersDevis(f); });

// Texte des PDF + images (photos, ou pages de PDF scannés) à faire lire.
async function contenuALire(max = 4) {
  let texte = '';
  const images = [];
  for (const p of photosEnAttente) {
    if (p.type === 'pdf') {
      if (!p.pdf) continue;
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
    etatDevis('⏳ Lecture du devis…');
    // 1) Lecture locale du PDF (gratuite, marche partout) ; 2) sinon Claude (claude.ai) ou OCR.
    let res = null;
    for (const p of photosEnAttente) {
      if (p.type !== 'pdf' || !p.pdf?.texteUtile) continue;
      const r = lireDevisLocal(p.pdf.cellules);
      if (r.lignes.length || r.numero) { res = res ? { ...r, ...res, lignes: [...res.lignes, ...r.lignes] } : r; }
    }
    if (!res || !res.lignes.length) {
      const lire = S.lecteurDevis || lecteurTesseract;
      const autre = await lire(await contenuALire(await S.maxImages() || 4));
      res = res ? { ...autre, ...res, lignes: autre.lignes } : autre;
    }
    const f = $('#f-devis');
    if (res.numero && !f.numero.value) f.numero.value = res.numero;
    if (res.nom && !f.nom.value) f.nom.value = res.nom;
    if (res.tel && !f.tel.value) f.tel.value = res.tel;
    if (res.date && /^\d{4}-\d{2}-\d{2}$/.test(res.date)) f.dateDevis.value = res.date;
    const connues = new Map(PROMOS.filter((p) => p.ref).map((p) => [normRef(p.ref), p]));
    const lignes = res.lignes.map((l) => ({ ...l, promo: connues.get(normRef(l.ref)) }));
    etatDevis(lignes.length || res.numero ? `✅ Devis lu${res.numero ? ` · client ${res.numero}` : ''} · ${lignes.length} article(s). Vérifie puis touche « Enregistrer ».` : '');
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
    etatDevis(`⚠️ Lecture impossible (${String(err?.message || err).slice(0, 100)}) – saisis les produits à la main.`);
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
  etatDevis('');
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
    ? `<span class="fichier-pdf"><a href="${esc(f.url)}" target="_blank" rel="noopener">📄<br>${esc((f.nom || 'devis.pdf').slice(0, 24))}</a>${S.mode === 'local' ? `<br><a href="${esc(f.url)}" download="${esc(f.nom || 'devis.pdf')}">⬇️ télécharger</a>` : ''}</span>`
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
      <div class="sous">${p.ref ? `réf. ${esc(p.ref)}` : 'réf. inconnue'}${p.ends ? ` · fin ${dateFr(p.ends)}` : ''}${p.fin_serie ? ' · fin de série' : ''}${p.source === 'manuel' ? ' · saisie manuelle' : p.source === 'pdf' ? ' · catalogue PDF' : ''}</div></div>
      ${remise(p) ? `<span class="score">-${remise(p)}%</span>` : ''}</div>
      <span class="prix">${euro(p.price)}</span>${p.old_price ? `<span class="barre">${euro(p.old_price)}</span>` : ''}
    </div>`;
  }).join('') : '<div class="vide">Aucune promo chargée pour l’instant.<br>Ajoute-les à la main ci-dessous en attendant la récupération automatique.</div>';
}
$('#recherche-promo').addEventListener('input', rendrePromos);

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Découpe un texte de page trop long en morceaux d'environ `taille` caractères, sur des fins de ligne.
function decouper(texte, taille = 5000) {
  if (texte.length <= taille) return [texte];
  const out = []; let cur = '';
  for (const l of texte.split('\n')) {
    if (cur.length + l.length > taille && cur) { out.push(cur); cur = ''; }
    cur += `${l}\n`;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

// Lecture par Claude (consomme des crédits) : seulement en secours, sur demande.
async function lireAvecClaude(taches, etat, annee) {
  const trouvees = [];
  const echecs = [];
  let faites = 0; let total = taches.length; let stop = null;
  const lire = async (t, essai = 0) => {
    try {
      const images = t.image ? [t.image] : t.page ? [await t.pdf.image(t.page, 1600)] : [];
      const r = await S.lecteurPromos({ texte: t.texte || '', images, annee });
      if (r.coupe && t.texte && t.texte.length > 800 && essai < 3) {
        // Réponse coupée : on relit la page en deux moitiés.
        const lignes = t.texte.split('\n'); const mi = Math.ceil(lignes.length / 2);
        total += 1;
        await lire({ ...t, texte: lignes.slice(0, mi).join('\n') }, essai + 1);
        await lire({ ...t, texte: lignes.slice(mi).join('\n') }, essai + 1);
        return;
      }
      trouvees.push(...(r.coupe ? r.promos.slice(0, -1) : r.promos));
    } catch (err) {
      console.error(err);
      const code = err?.code || '';
      if (code === 'not_granted') { stop = 'Claude n’est pas autorisé : recharge la page et clique « Autoriser ».'; return; }
      if (code === 'rate_limited' && essai < 2) { await pause(15000); return lire(t, essai + 1); }
      if (code === 'no_images') { echecs.push(`${t.nom} (page scannée : lecture d'image indisponible)`); return; }
      echecs.push(`${t.nom}${code ? ` (${code})` : ''}`);
    } finally {
      faites += 1;
      if (!stop) etat.textContent = `⏳ Claude lit les promos… ${Math.min(faites, total)}/${total} morceaux · ${trouvees.length} promos trouvées`;
    }
  };
  // 3 lectures en parallèle
  let k = 0;
  await Promise.all([0, 1, 2].map(async () => { while (k < taches.length && !stop) await lire(taches[k++]); }));
  return { trouvees, echecs, stop };
}

async function importerPromosFichiers(fichiers) {
  const etat = $('#import-promos-etat');
  const recus = fichiers;
  fichiers = fichiers.filter((f) => estPdf(f) || f.type.startsWith('image/') || /\.(txt|csv)$/i.test(f.name));
  if (!fichiers.length) { etat.textContent = `Fichier non pris en charge : ${recus.map(descr).join(', ')}. Choisis un PDF (ou une photo du catalogue).`; return; }
  etat.textContent = `📄 Reçu : ${fichiers.map(descr).join(', ')} – lecture du tableau…`;
  const annee = new Date().getFullYear();
  const taches = []; // pour Claude : { texte } ou { page, pdf } ou { image }
  const cellules = []; // pour la lecture locale du tableau
  let texteBrut = '';
  try {
    for (const f of fichiers) {
      await verifierLisible(f);
      if (estPdf(f)) {
        const pdf = await ouvrirPdf(f, 300);
        cellules.push(...pdf.cellules);
        texteBrut += pdf.textes.join('\n');
        pdf.textes.forEach((t, k) => {
          if (t.replace(/\s/g, '').length > 40) decouper(t).forEach((m) => taches.push({ texte: m, nom: `p.${k + 1}` }));
          else taches.push({ page: k + 1, pdf, nom: `p.${k + 1}` }); // page scannée ou image
        });
        if (pdf.total > pdf.nb) toast(`Seules les ${pdf.nb} premières pages sont lues`);
      } else if (/\.(txt|csv)$/i.test(f.name)) {
        const t = await f.text();
        cellules.push(...lignesDepuisCsv(t));
        texteBrut += t;
        decouper(t).forEach((m) => taches.push({ texte: m, nom: f.name }));
      } else taches.push({ image: await compresser(f, 2000), nom: f.name });
    }
  } catch (err) {
    console.error(err);
    etat.textContent = /illisible|raccourci/.test(err?.message) ? `⚠️ ${err.message}`
      : /could not be found|NotFound|NotReadable/i.test(`${err?.name} ${err?.message}`) ? `⚠️ ${fichiers.map((f) => f.name).join(', ')} illisible. ${CONSEIL_FICHIER}`
      : `Impossible d'ouvrir le fichier ${fichiers.map(descr).join(', ')} : ${err?.message || err}`;
    return;
  }

  // 1) Lecture locale du tableau : gratuite et instantanée.
  const local = analyserTableau(cellules, { annee });
  if (local.promos.length) {
    const detail = `${local.lignes} lignes lues · ${local.promos.length} en promo (prix promo < prix de base) · ${local.sansPromo} sans remise ignorées`
      + (local.colonnes ? ` · colonnes : ${local.colonnes.join(', ')}` : ' · colonnes devinées (2 prix par ligne)');
    await enregistrerPromos(local.promos, fichiers, etat, detail);
    return;
  }

  // 2) Tableau non reconnu : Claude en secours, seulement si on le demande.
  if (!S.lecteurPromos) {
    $('#promos-texte').value = texteBrut;
    $('#promos-texte').closest('details').open = true;
    etat.textContent = 'Tableau non reconnu (il faut une colonne « prix de base » et une colonne « prix promo »). Texte extrait ci-dessous.';
    return;
  }
  etat.innerHTML = `Tableau non reconnu : pas de colonnes « prix de base » / « prix promo » trouvées (${local.lignes} lignes avec des prix).
    <button type="button" class="secondaire" id="b-claude-promos">🤖 Lire avec Claude (utilise des crédits)</button>`;
  $('#b-claude-promos').addEventListener('click', async () => {
    const { trouvees, echecs, stop } = await lireAvecClaude(taches, etat, annee);
    if (stop) { etat.textContent = stop; return; }
    if (!trouvees.length) {
      etat.textContent = echecs.length ? `Échec de lecture (${echecs.slice(0, 5).join(', ')}). Réessaie dans une minute.` : 'Aucune promo trouvée dans ce fichier.';
      return;
    }
    await enregistrerPromos(trouvees, fichiers, etat, echecs.length ? `${echecs.length} morceau(x) illisible(s) : ${echecs.slice(0, 4).join(', ')}` : '');
  });
}

async function enregistrerPromos(trouvees, fichiers, etat, detail) {
  const parId = new Map();
  for (const p of trouvees) parId.set(idPromo(p), { ...p, source: 'pdf' });
  const nouvelles = [...parId.values()];
  if (!nouvelles.length) { etat.textContent = 'Aucune promo trouvée dans ce fichier.'; return; }
  const actuelles = await S.promosPdf();
  const choix = actuelles.length
    ? await choisir(`${nouvelles.length} promos lues. Et les ${actuelles.length} promos du PDF précédent ?`, [
      { label: 'Remplacer (nouveau mois)', value: 'remplacer', cls: 'ok' },
      { label: 'Garder et ajouter', value: 'ajouter' },
    ])
    : 'ajouter';
  if (!choix) { etat.textContent = 'Import annulé.'; return; }
  const fusion = new Map();
  for (const p of [...(choix === 'remplacer' ? [] : actuelles), ...nouvelles]) fusion.set(idPromo(p), p);
  try {
    etat.textContent = '⏳ Enregistrement…';
    await S.ecrirePromosPdf([...fusion.values()], { fichier: fichiers.map((f) => f.name).join(', '), date: new Date().toISOString() });
    // anciennes promos PDF rangées avec les saisies manuelles (versions précédentes de l'appli)
    const man = await S.promosManuelles();
    if (man.some((p) => p.source === 'pdf')) await S.ecrirePromosManuelles(man.filter((p) => p.source !== 'pdf'));
  } catch (err) {
    console.error(err);
    etat.textContent = `Enregistrement impossible (${err?.code || err?.message || 'erreur'}).`;
    return;
  }
  await chargerPromos(); rendrePromos();
  etat.textContent = `✅ ${nouvelles.length} promos importées (${nouvelles.filter((p) => p.ref).length} avec référence)`
    + (detail ? ` · ${detail}` : '') + '. Vérifie-les ci-dessous.';
  const n = aRappeler(CLIENTS, PROMOS).length;
  if (n) toast(`🔥 ${n} client(s) à rappeler !`);
}
$('#in-promos-pdf').addEventListener('change', async (e) => {
  const f = [...e.target.files]; e.target.value = '';
  if (!f.length) { $('#import-promos-etat').textContent = AUCUN_FICHIER; return; }
  await importerPromosFichiers(f);
});
zoneDepot($('#depot-promos'), importerPromosFichiers, () => $('#import-promos-etat'));

// ---------- Transfert de fichiers à Claude ----------
async function transfererFichiers(fichiers) {
  const etat = $('#transfert-etat');
  if (!S.transferer) { etat.textContent = 'Transfert possible seulement depuis le lien claude.ai.'; return; }
  for (const f of fichiers) {
    etat.textContent = `⏳ Envoi de ${descr(f)}…`;
    let extrait = null;
    if (estPdf(f)) {
      try {
        const pdf = await ouvrirPdf(f, 40);
        extrait = { texte: pdf.textes.map((t, k) => `--- page ${k + 1} ---\n${t}`).join('\n'), cellules: pdf.cellules.slice(0, 1500) };
      } catch (err) { extrait = { erreur: String(err?.message || err) }; }
    } else if (/^text\/|\.(csv|txt)$/i.test(f.type || f.name)) {
      try { extrait = { texte: await f.text() }; } catch { /* fichier brut seulement */ }
    }
    try {
      await S.transferer(f, extrait);
      etat.textContent = `✅ ${descr(f)} transféré. Dis à Claude dans la conversation : « c'est transféré ».`;
    } catch (err) {
      console.error(err);
      etat.textContent = `Échec du transfert de ${f.name} : ${err?.code || err?.message || err}`;
      return;
    }
  }
}
$('#in-transfert').addEventListener('change', async (e) => {
  const f = [...e.target.files]; e.target.value = '';
  if (!f.length) { $('#transfert-etat').textContent = AUCUN_FICHIER; return; }
  await transfererFichiers(f);
});
zoneDepot($('#depot-transfert'), transfererFichiers, () => $('#transfert-etat'));

$('#b-import-promos').addEventListener('click', async () => {
  const nouvelles = parserPromosTexte($('#promos-texte').value);
  if (!nouvelles.length) { toast('Rien à importer'); return; }
  await S.ecrirePromosManuelles([...(await S.promosManuelles()), ...nouvelles]);
  $('#promos-texte').value = '';
  await chargerPromos(); rendrePromos();
  toast(`${nouvelles.length} promo(s) ajoutée(s)`);
});
async function effacerPromos() {
  const n = (await S.promosPdf()).length + (await S.promosManuelles()).length;
  if (!n) { toast('Aucune promo importée à effacer'); return; }
  if (!(await confirmer(`Effacer les ${n} promos importées (PDF et saisies à la main) ? Les fiches clients ne sont pas touchées.`))) return;
  await S.ecrirePromosManuelles([]);
  await S.ecrirePromosPdf([], { fichier: '', date: null });
  await chargerPromos(); rendrePromos();
  $('#import-promos-etat').textContent = '';
  toast(`${n} promos effacées`);
}
$('#b-vider-manuelles').addEventListener('click', effacerPromos);
$('#b-effacer-promos').addEventListener('click', effacerPromos);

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

// ---------- Erreurs inattendues : on les affiche pour pouvoir les signaler ----------
window.addEventListener('error', (e) => toast(`Erreur : ${String(e.message || e.error || '').slice(0, 120)}`));
window.addEventListener('unhandledrejection', (e) => toast(`Erreur : ${String(e.reason?.message || e.reason || '').slice(0, 120)}`));

// ---------- Démarrage ----------
reinitDevis();
const nav = (navigator.userAgent.match(/(Edg|OPR|Chrome|Firefox|Version)\/(\d+)/) || []);
const nomNav = { Edg: 'Edge', OPR: 'Opera', Version: /Safari/.test(navigator.userAgent) ? 'Safari' : 'navigateur' }[nav[1]] || nav[1] || 'navigateur';
$('#version').textContent = `Version ${VERSION} · ${nomNav} ${nav[2] || ''}`;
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
