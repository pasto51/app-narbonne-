import {
  aRappeler, idPromo, remise, refsDepuisTexte, parserPromosTexte, normaliser,
} from './match.js';

// ---------- Stockage local (IndexedDB) ----------
const DB_NOM = 'narbonne-crm';
let dbP;
function db() {
  dbP ??= new Promise((ok, ko) => {
    const r = indexedDB.open(DB_NOM, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('clients', { keyPath: 'numero' });
      d.createObjectStore('photos', { keyPath: 'id' });
      d.createObjectStore('meta');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
  return dbP;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((ok, ko) => {
    const t = d.transaction(store, mode);
    const res = fn(t.objectStore(store));
    t.oncomplete = () => ok(res instanceof IDBRequest ? res.result : res);
    t.onerror = () => ko(t.error);
  });
}
const getAll = (s) => tx(s, 'readonly', (o) => o.getAll());
const get = (s, k) => tx(s, 'readonly', (o) => o.get(k));
const put = (s, v, k) => tx(s, 'readwrite', (o) => (k === undefined ? o.put(v) : o.put(v, k)));
const del = (s, k) => tx(s, 'readwrite', (o) => o.delete(k));

// ---------- Utilitaires ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euro = (n) => (n == null ? '' : `${Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`);
const dateFr = (d) => (d ? new Date(d).toLocaleDateString('fr-FR') : '');
const aujourdhui = () => new Date().toISOString().slice(0, 10);
function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), 2200);
}

// ---------- État ----------
let PROMOS = [];
let META_PROMOS = {};
let CLIENTS = [];
let photosEnAttente = []; // {id, dataUrl}

async function chargerPromos() {
  let auto = [];
  try {
    const r = await fetch(`data/promos.json?v=${Date.now()}`, { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      auto = j.promos || [];
      META_PROMOS = { maj: j.updated_at, source: j.source, nb: auto.length };
    }
  } catch { /* hors ligne : on garde le cache */ }
  if (auto.length) await put('meta', { auto, META_PROMOS }, 'cachePromos');
  else {
    const c = await get('meta', 'cachePromos');
    if (c) { auto = c.auto; META_PROMOS = c.META_PROMOS; }
  }
  const manuelles = (await get('meta', 'promosManuelles')) || [];
  const parId = new Map();
  for (const p of [...auto, ...manuelles]) parId.set(idPromo(p), p);
  PROMOS = [...parId.values()];
  const nbMan = manuelles.length;
  $('#etat-promos').textContent = `${PROMOS.length} promos`
    + (META_PROMOS.maj ? ` · site mis à jour le ${dateFr(META_PROMOS.maj)}` : ' · aucune récupération auto encore')
    + (nbMan ? ` · ${nbMan} saisies à la main` : '');
  $('#catalogue').innerHTML = PROMOS.slice(0, 500)
    .map((p) => `<option value="${esc(p.name)}">${esc(p.ref || '')}</option>`).join('');
}

async function chargerClients() { CLIENTS = await getAll('clients'); }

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
  const p = r.promo;
  const pct = remise(p);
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
    return `<div class="carte">
      <div class="tete">
        <div><span class="num">N° ${esc(c.numero)}</span> ${esc(c.nom || '')}
          <div class="sous">Voulait : ${esc(r.interet.produit)}${r.interet.prix ? ` · devis ${euro(r.interet.prix)}` : ''} · ${dateFr(c.dateDevis)}</div></div>
        <span class="score ${cls}">${r.score}</span>
      </div>
      <div class="promo-ligne">🏷️ ${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.name)}</a>` : esc(p.name)}
        ${p.ref ? `<span class="sous">· réf. ${esc(p.ref)}</span>` : ''}<br>
        <span class="prix">${euro(p.price)}</span>${p.old_price ? `<span class="barre">${euro(p.old_price)}</span>` : ''}
        ${remise(p) ? ` <strong>-${remise(p)}%</strong>` : ''}</div>
      <div class="raisons">${r.raisons.map(esc).join(' · ')}</div>
      <div class="actions">
        ${tel ? `<a href="tel:${tel}">📞 Appeler</a><a href="sms:${tel}?&body=${encodeURIComponent(messageSms(r))}">💬 SMS</a>` : `<button data-fiche="${esc(c.numero)}">👤 Fiche</button>`}
        <button class="ok" data-traiter="${i}">✅ Fait</button>
      </div>
    </div>`;
  }).join('');
  $$('[data-traiter]', el).forEach((b) => b.addEventListener('click', () => traiterRappel(liste[+b.dataset.traiter])));
  $$('[data-fiche]', el).forEach((b) => b.addEventListener('click', () => ouvrirFiche(b.dataset.fiche)));
}

async function traiterRappel(r) {
  const choix = prompt(
    `N° ${r.client.numero} – résultat de l'appel ?\n1 = Intéressé / RDV\n2 = Pas intéressé par cette promo\n3 = Vendu ✅\n4 = Injoignable (on retentera)\n5 = Plus du tout intéressé (perdu)`,
    '1',
  );
  if (!choix) return;
  const libelles = { 1: 'intéressé', 2: 'pas intéressé (promo)', 3: 'vendu', 4: 'injoignable', 5: 'perdu' };
  const resultat = libelles[choix.trim()];
  if (!resultat) return;
  const c = await get('clients', r.client.numero);
  c.contacts ??= [];
  c.contacts.push({
    date: new Date().toISOString(), resultat, produit: r.interet.produit,
    promoId: resultat === 'injoignable' ? null : r.promoId, promo: r.promo.name, prix: r.promo.price,
  });
  if (resultat === 'vendu') {
    const it = c.interets.find((x) => x.id === r.interet.id);
    if (it) it.achete = true;
    if (c.interets.every((x) => x.achete)) c.statut = 'vendu';
  }
  if (resultat === 'perdu') c.statut = 'perdu';
  await put('clients', c);
  await chargerClients();
  rendreRappels();
  toast('Noté 👍');
}

// ---------- Vue : Nouveau devis ----------
function ajouterLigneInteret(v = {}) {
  const n = $('#t-interet').content.firstElementChild.cloneNode(true);
  $('.i-produit', n).value = v.produit || '';
  $('.i-ref', n).value = v.ref || '';
  $('.i-prix', n).value = v.prix ?? '';
  $('.i-seuil', n).value = v.seuil ?? '';
  $('.i-cible', n).value = v.prixCible ?? '';
  if (v.id) n.dataset.id = v.id;
  $('.suppr', n).addEventListener('click', () => n.remove());
  // Choisir un produit du catalogue promo remplit la référence.
  $('.i-produit', n).addEventListener('change', (e) => {
    const p = PROMOS.find((x) => x.name === e.target.value);
    if (p && !$('.i-ref', n).value) $('.i-ref', n).value = p.ref || '';
  });
  $('#interets').append(n);
  return n;
}
$('#b-add-interet').addEventListener('click', () => ajouterLigneInteret().querySelector('.i-produit').focus());

async function compresser(fichier, max = 1400) {
  const img = await createImageBitmap(fichier);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.75);
}

$('#in-photo').addEventListener('change', async (e) => {
  for (const f of e.target.files) {
    photosEnAttente.push({ id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, dataUrl: await compresser(f) });
  }
  e.target.value = '';
  $('#apercu-photos').innerHTML = photosEnAttente.map((p) => `<img src="${p.dataUrl}" alt="devis">`).join('');
  $('#b-ocr').hidden = !photosEnAttente.length;
});

$('#b-ocr').addEventListener('click', async () => {
  const b = $('#b-ocr');
  b.disabled = true; b.textContent = '⏳ Lecture du devis… (≈20 s)';
  try {
    const { default: Tesseract } = await import('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js');
    let texte = '';
    for (const p of photosEnAttente) {
      const { data } = await Tesseract.recognize(p.dataUrl, 'fra');
      texte += `\n${data.text}`;
    }
    const refs = refsDepuisTexte(texte, PROMOS).slice(0, 25);
    $('#ocr-res').innerHTML = refs.length
      ? refs.map((r, i) => `<button type="button" class="chip ${r.promo ? 'promo' : ''}" data-i="${i}">+ ${esc(r.ref)}${r.promo ? ` · ${esc(r.promo.name.slice(0, 30))}` : ''}</button>`).join('')
      : '<span class="aide">Aucune référence lisible. Saisis les produits à la main.</span>';
    $$('#ocr-res .chip').forEach((c) => c.addEventListener('click', () => {
      const r = refs[+c.dataset.i];
      ajouterLigneInteret({ produit: r.promo?.name || '', ref: r.ref });
      c.remove();
    }));
  } catch (err) {
    toast('Lecture impossible (connexion ?)');
    console.error(err);
  }
  b.disabled = false; b.textContent = '🔎 Lire les références sur la photo';
});

function lireInterets(conteneur) {
  return $$('.interet', conteneur).map((n) => ({
    id: n.dataset.id || `it-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    produit: $('.i-produit', n).value.trim(),
    ref: $('.i-ref', n).value.trim(),
    prix: $('.i-prix', n).value ? Number($('.i-prix', n).value) : null,
    seuil: $('.i-seuil', n).value ? Number($('.i-seuil', n).value) : null,
    prixCible: $('.i-cible', n).value ? Number($('.i-cible', n).value) : null,
  })).filter((x) => x.produit || x.ref);
}

function reinitDevis() {
  $('#f-devis').reset();
  $('#f-devis').dateDevis.value = aujourdhui();
  $('#interets').innerHTML = '';
  $('#apercu-photos').innerHTML = '';
  $('#ocr-res').innerHTML = '';
  $('#b-ocr').hidden = true;
  photosEnAttente = [];
  ajouterLigneInteret();
}

$('#f-devis').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const numero = f.numero.value.trim();
  const interets = lireInterets($('#interets'));
  if (!interets.length) { toast('Ajoute au moins un produit'); return; }
  const existant = await get('clients', numero);
  for (const p of photosEnAttente) await put('photos', { ...p, numero });
  const devis = { date: f.dateDevis.value || aujourdhui(), photos: photosEnAttente.map((p) => p.id), note: f.note.value.trim() };
  const c = existant || { numero, creeLe: new Date().toISOString(), interets: [], contacts: [], devis: [], statut: 'en cours' };
  c.nom = f.nom.value.trim() || c.nom || '';
  c.tel = f.tel.value.trim() || c.tel || '';
  c.chaleur = f.chaleur.value;
  c.dateDevis = devis.date;
  c.devis = [...(c.devis || []), devis];
  c.interets = [...(c.interets || []), ...interets.map((i) => ({ ...i, dateDevis: devis.date }))];
  if (c.statut === 'perdu' || c.statut === 'vendu') c.statut = 'en cours';
  await put('clients', c);
  await chargerClients();
  reinitDevis();
  toast(existant ? `Client ${numero} complété` : `Client ${numero} enregistré`);
  const n = aRappeler([c], PROMOS).length;
  if (n) { toast(`🔥 Déjà ${n} promo(s) pour ce client !`); afficher('v-rappels'); }
});

// ---------- Vue : Clients ----------
function rendreClients() {
  const q = normaliser($('#recherche-client').value);
  const liste = CLIENTS
    .filter((c) => !q || normaliser(`${c.numero} ${c.nom} ${c.interets.map((i) => `${i.produit} ${i.ref}`).join(' ')}`).includes(q))
    .sort((a, b) => (b.dateDevis || '').localeCompare(a.dateDevis || ''));
  $('#liste-clients').innerHTML = liste.length ? liste.map((c) => `
    <div class="carte" data-fiche="${esc(c.numero)}" style="cursor:pointer">
      <div class="tete"><div><span class="num">N° ${esc(c.numero)}</span> ${esc(c.nom || '')}
        <span class="badge ${esc(c.chaleur)}">${esc(c.chaleur)}</span>
        ${c.statut !== 'en cours' ? `<span class="badge ${esc(c.statut)}">${esc(c.statut)}</span>` : ''}</div>
        <span class="sous">${dateFr(c.dateDevis)}</span></div>
      <div class="sous">${c.interets.map((i) => `${i.achete ? '✅ ' : ''}${esc(i.produit || i.ref)}`).join(' · ')}</div>
    </div>`).join('') : '<div class="vide">Aucun client.</div>';
  $$('#liste-clients [data-fiche]').forEach((n) => n.addEventListener('click', () => ouvrirFiche(n.dataset.fiche)));
}
$('#recherche-client').addEventListener('input', rendreClients);

async function ouvrirFiche(numero) {
  const c = await get('clients', numero);
  if (!c) return;
  const photos = [];
  for (const d of c.devis || []) for (const id of d.photos || []) { const p = await get('photos', id); if (p) photos.push(p); }
  const el = $('#fiche');
  el.innerHTML = `
    <button class="fermer" aria-label="Fermer">✕</button>
    <h2>N° ${esc(c.numero)}</h2>
    <div class="rang"><label>Nom<input id="fc-nom" value="${esc(c.nom)}"></label>
      <label>Téléphone<input id="fc-tel" type="tel" value="${esc(c.tel)}"></label></div>
    <div class="rang"><label>Intérêt<select id="fc-chaleur">
        ${['chaud', 'tiede', 'froid'].map((v) => `<option ${v === c.chaleur ? 'selected' : ''} value="${v}">${v}</option>`).join('')}</select></label>
      <label>Statut<select id="fc-statut">
        ${['en cours', 'vendu', 'perdu'].map((v) => `<option ${v === c.statut ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
    ${photos.length ? `<h2>Devis</h2><div class="photos">${photos.map((p) => `<img src="${p.dataUrl}" alt="devis">`).join('')}</div>` : ''}
    ${(c.devis || []).filter((d) => d.note).map((d) => `<div class="histo">${dateFr(d.date)} – ${esc(d.note)}</div>`).join('')}
    <h2>Produits suivis</h2><div id="fc-interets"></div>
    <button type="button" id="fc-add" class="secondaire">+ Ajouter un produit</button>
    <h2>Historique des appels</h2>
    ${(c.contacts || []).length ? c.contacts.slice().reverse().map((h) => `<div class="histo"><strong>${dateFr(h.date)}</strong> – ${esc(h.resultat)}<br><span class="sous">${esc(h.promo || '')} ${h.prix ? `à ${euro(h.prix)}` : ''}</span></div>`).join('') : '<p class="aide">Aucun appel pour l’instant.</p>'}
    <button id="fc-save" class="principal">Enregistrer</button>
    <button id="fc-del" class="lien">Supprimer ce client</button>`;
  // On réutilise le gabarit des lignes produit, dans la fiche.
  const cont = $('#fc-interets', el);
  for (const it of c.interets) {
    const n = ajouterLigneInteret(it);
    if (it.achete) n.dataset.achete = '1';
    cont.append(n);
  }
  $('#fc-add', el).addEventListener('click', () => cont.append(ajouterLigneInteret()));
  $$('.photos img', el).forEach((img) => img.addEventListener('click', () => window.open().document.write(`<img src="${img.src}" style="width:100%">`)));
  $('.fermer', el).addEventListener('click', () => $('#d-fiche').close());
  $('#fc-save', el).addEventListener('click', async () => {
    const achetes = new Set($$('.interet', cont).filter((n) => n.dataset.achete).map((n) => n.dataset.id));
    const anciens = new Map(c.interets.map((i) => [i.id, i]));
    c.nom = $('#fc-nom', el).value.trim();
    c.tel = $('#fc-tel', el).value.trim();
    c.chaleur = $('#fc-chaleur', el).value;
    c.statut = $('#fc-statut', el).value;
    c.interets = lireInterets(cont).map((i) => ({ ...anciens.get(i.id), ...i, achete: achetes.has(i.id) }));
    await put('clients', c);
    await chargerClients();
    $('#d-fiche').close();
    rendreClients(); rendreRappels();
    toast('Fiche enregistrée');
  });
  $('#fc-del', el).addEventListener('click', async () => {
    if (!confirm(`Supprimer définitivement le client ${c.numero} ?`)) return;
    for (const d of c.devis || []) for (const id of d.photos || []) await del('photos', id);
    await del('clients', c.numero);
    await chargerClients();
    $('#d-fiche').close();
    rendreClients(); rendreRappels();
  });
  $('#d-fiche').showModal();
}

// ---------- Vue : Promos ----------
function rendrePromos() {
  const q = normaliser($('#recherche-promo').value);
  const liste = PROMOS.filter((p) => !q || normaliser(`${p.ref} ${p.name} ${p.category || ''}`).includes(q))
    .sort((a, b) => remise(b) - remise(a)).slice(0, 200);
  $('#liste-promos').innerHTML = liste.length ? liste.map((p) => `
    <div class="carte"><div class="tete"><div>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.name)}</a>` : esc(p.name)}
      <div class="sous">${p.ref ? `réf. ${esc(p.ref)}` : 'réf. inconnue'}${p.ends ? ` · fin ${dateFr(p.ends)}` : ''}${p.source === 'manuel' ? ' · saisie manuelle' : ''}</div></div>
      ${remise(p) ? `<span class="score">-${remise(p)}%</span>` : ''}</div>
      <span class="prix">${euro(p.price)}</span>${p.old_price ? `<span class="barre">${euro(p.old_price)}</span>` : ''}
    </div>`).join('') : '<div class="vide">Aucune promo chargée. Elles arrivent automatiquement chaque mois, ou ajoute-les à la main ci-dessous.</div>';
}
$('#recherche-promo').addEventListener('input', rendrePromos);

$('#b-import-promos').addEventListener('click', async () => {
  const nouvelles = parserPromosTexte($('#promos-texte').value);
  if (!nouvelles.length) { toast('Rien à importer'); return; }
  const actuelles = (await get('meta', 'promosManuelles')) || [];
  await put('meta', [...actuelles, ...nouvelles], 'promosManuelles');
  $('#promos-texte').value = '';
  await chargerPromos(); rendrePromos();
  toast(`${nouvelles.length} promo(s) ajoutée(s)`);
});
$('#b-vider-manuelles').addEventListener('click', async () => {
  if (!confirm('Effacer toutes les promos saisies à la main ?')) return;
  await put('meta', [], 'promosManuelles');
  await chargerPromos(); rendrePromos();
});

$('#b-export').addEventListener('click', async () => {
  const sauvegarde = {
    version: 1, exporte_le: new Date().toISOString(),
    clients: await getAll('clients'), photos: await getAll('photos'),
    promosManuelles: (await get('meta', 'promosManuelles')) || [],
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(sauvegarde)], { type: 'application/json' }));
  a.download = `suivi-clients-${aujourdhui()}.json`;
  a.click();
});
$('#in-import').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const s = JSON.parse(await f.text());
    if (!confirm(`Restaurer ${s.clients?.length || 0} clients ? (les clients existants avec le même n° seront remplacés)`)) return;
    for (const c of s.clients || []) await put('clients', c);
    for (const p of s.photos || []) await put('photos', p);
    if (s.promosManuelles) await put('meta', s.promosManuelles, 'promosManuelles');
    await chargerClients(); await chargerPromos();
    toast('Sauvegarde restaurée');
  } catch { toast('Fichier invalide'); }
  e.target.value = '';
});

// ---------- Démarrage ----------
(async () => {
  reinitDevis();
  await Promise.all([chargerPromos(), chargerClients()]);
  afficher('v-rappels');
  if (navigator.storage?.persist) navigator.storage.persist();
})();
