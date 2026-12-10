// Moteur de rapprochement clients <-> promos.
// Module pur (aucun accès DOM) : utilisé par l'appli et par les tests Node.

export const CHALEUR = { chaud: 1, tiede: 0.75, froid: 0.5 };
export const SEUIL_DEFAUT = 10; // % de remise minimum si le client n'a rien précisé

const MOTS_VIDES = new Set([
  'pour', 'avec', 'sans', 'les', 'des', 'une', 'aux', 'par', 'sur', 'dans',
  'camping', 'car', 'cars', 'fourgon', 'van', 'kit', 'set', 'lot',
]);

export function normaliser(txt) {
  return String(txt || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

export function normRef(ref) {
  return String(ref || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function motsCles(txt) {
  return normaliser(txt)
    .split(/[^a-z0-9]+/)
    .filter((m) => m.length >= 3 && !MOTS_VIDES.has(m));
}

export function idPromo(p) {
  return normRef(p.ref) || p.url || normaliser(p.name);
}

export function remise(p) {
  if (typeof p.discount_pct === 'number' && p.discount_pct > 0) return p.discount_pct;
  if (p.old_price && p.price && p.old_price > p.price) {
    return Math.round((1 - p.price / p.old_price) * 100);
  }
  return 0;
}

// Force du lien entre un intérêt client et une promo (0 = aucun lien).
export function forceLien(interet, promo) {
  const ri = normRef(interet.ref);
  const rp = normRef(promo.ref);
  if (ri && rp && ri === rp) return { force: 1, type: 'référence' };
  // Réf. précise connue des deux côtés mais différente : autre produit (ex. glacière CFF 45 ≠ CFF 35).
  if (ri && rp) return { force: 0, type: null };

  const mi = interet.mots ? motsCles(interet.mots) : motsCles(interet.produit);
  if (!mi.length) return { force: 0, type: null };
  const mp = new Set(motsCles(`${promo.name} ${promo.category || ''} ${promo.brand || ''}`));
  const trouves = mi.filter((m) => mp.has(m) || [...mp].some((x) => x.length > 4 && m.length > 4 && (x.startsWith(m) || m.startsWith(x))));
  const ratio = trouves.length / mi.length;
  if (ratio === 1) return { force: 0.8, type: 'mots-clés' };
  if (ratio >= 0.6 && trouves.length >= 2) return { force: 0.5, type: 'mots-clés (partiel)' };
  return { force: 0, type: null };
}

export function facteurAnciennete(dateDevis, maintenant = new Date()) {
  if (!dateDevis) return 0.8;
  const jours = (maintenant - new Date(dateDevis)) / 86400000;
  if (jours < 90) return 1;
  if (jours < 180) return 0.8;
  if (jours < 365) return 0.6;
  return 0.4;
}

// Pourquoi la promo est-elle (ou non) "la bonne promo" pour ce client ?
export function promoSuffisante(interet, promo) {
  const pct = remise(promo);
  const seuil = interet.seuil != null && interet.seuil !== '' ? Number(interet.seuil) : SEUIL_DEFAUT;
  const prixCible = interet.prixCible ? Number(interet.prixCible) : null;
  const okPrix = prixCible != null && promo.price != null && promo.price <= prixCible;
  const okRemise = pct >= seuil;
  return { ok: okPrix || okRemise, pct, seuil, okPrix, okRemise };
}

/**
 * Calcule la liste des clients à rappeler.
 * @param {Array} clients  [{numero, nom, tel, dateDevis, chaleur, statut, interets:[...], contacts:[...]}]
 * @param {Array} promos   [{ref, name, url, price, old_price, discount_pct, ends}]
 * @returns {Array} [{client, interet, promo, score, raisons:[], lien}] trié par score décroissant
 */
export function aRappeler(clients, promos, maintenant = new Date()) {
  const res = [];
  for (const c of clients) {
    if (c.statut === 'vendu' || c.statut === 'perdu') continue;
    const dejaFaits = new Set((c.contacts || []).map((x) => x.promoId).filter(Boolean));
    for (const it of c.interets || []) {
      if (it.achete) continue;
      let meilleur = null;
      for (const p of promos) {
        if (p.ends && new Date(p.ends) < maintenant) continue;
        const lien = forceLien(it, p);
        if (!lien.force) continue;
        const pid = idPromo(p);
        if (dejaFaits.has(pid)) continue;
        const s = promoSuffisante(it, p);
        if (!s.ok) continue;
        const chaleur = CHALEUR[it.chaleur || c.chaleur] ?? 0.75;
        const age = facteurAnciennete(c.dateDevis, maintenant);
        const intensite = Math.min(1, 0.5 + s.pct / 40) + (s.okPrix ? 0.15 : 0);
        const score = Math.round(100 * lien.force * chaleur * age * Math.min(1, intensite));
        const raisons = [`Lien par ${lien.type}`];
        if (s.pct) raisons.push(`-${s.pct}% (seuil client ${s.seuil}%)`);
        if (s.okPrix) raisons.push(`prix ${p.price}€ ≤ cible ${it.prixCible}€`);
        if (p.ends) raisons.push(`jusqu'au ${new Date(p.ends).toLocaleDateString('fr-FR')}`);
        const cand = { client: c, interet: it, promo: p, promoId: pid, score, raisons, lien: lien.type };
        if (!meilleur || cand.score > meilleur.score) meilleur = cand;
      }
      if (meilleur) res.push(meilleur);
    }
  }
  return res.sort((a, b) => b.score - a.score);
}

// Extrait des références candidates d'un texte OCR de devis.
export function refsDepuisTexte(texte, promos = []) {
  const connues = new Map(promos.filter((p) => p.ref).map((p) => [normRef(p.ref), p]));
  const vues = new Set();
  const out = [];
  for (const brut of String(texte).match(/\b[A-Z0-9][A-Z0-9.\-/]{3,14}\b/gi) || []) {
    const r = normRef(brut);
    if (r.length < 4 || !/\d/.test(r) || vues.has(r)) continue;
    if (/^\d{1,4}$/.test(r) || /^(19|20)\d{2}$/.test(r)) continue;
    vues.add(r);
    out.push({ ref: r, promo: connues.get(r) || null });
  }
  return out.sort((a, b) => (b.promo ? 1 : 0) - (a.promo ? 1 : 0));
}

// Import manuel : une promo par ligne "REF ; Nom ; prix ; ancien prix ; % ; fin (AAAA-MM-JJ)"
export function parserPromosTexte(texte) {
  const num = (v) => {
    if (v == null || v === '') return null;
    const n = parseFloat(String(v).replace(/[^\d,.-]/g, '').replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };
  return String(texte)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^ref\b/i.test(l))
    .map((l) => {
      const c = l.split(/[;\t|]/).map((x) => x.trim());
      const p = {
        ref: c[0] || '', name: c[1] || c[0], price: num(c[2]), old_price: num(c[3]),
        discount_pct: num(c[4]), ends: c[5] || null, source: 'manuel',
      };
      if (!p.discount_pct) p.discount_pct = remise(p) || null;
      return p;
    })
    .filter((p) => p.name);
}

// Réponse de Claude pour un catalogue : une promo par ligne
// "REF | Nom | prix | ancien prix | remise % | fin AAAA-MM-JJ", éventuellement précédée de "FIN: AAAA-MM-JJ".
// Tolère une réponse coupée : on garde toutes les lignes complètes.
export function lignesPromosClaude(texte, annee = new Date().getFullYear()) {
  const num = (v) => {
    const t = String(v ?? '').replace(/\s/g, '').replace(/[^\d,.-]/g, '').replace(',', '.');
    const n = parseFloat(t);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const date = (v) => {
    const t = String(v ?? '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    const m = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
    if (!m) return null;
    const a = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : String(annee);
    return `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  };
  let finGlobale = null;
  const out = [];
  for (const brut of String(texte).split(/\r?\n/)) {
    const l = brut.trim().replace(/^[-*•]\s*/, '');
    const f = l.match(/^FIN\s*:\s*(\S+)/i);
    if (f) { finGlobale = date(f[1]); continue; }
    if (!l.includes('|')) continue;
    const c = l.split('|').map((x) => x.trim());
    if (c.length < 3 || /^r[ée]f(\.|[ée]rence)?$/i.test(c[0]) || /^-+$/.test(c[0])) continue;
    const ref = /^(null|-|—|)$/i.test(c[0]) ? '' : c[0];
    const nom = c[1];
    const prix = num(c[2]);
    if (!nom || prix == null) continue; // ligne incomplète (réponse coupée)
    const p = { ref, name: nom, price: prix, old_price: num(c[3]), discount_pct: num(c[4]), ends: date(c[5]) };
    if (p.old_price && p.old_price <= p.price) p.old_price = null;
    if (!p.discount_pct) p.discount_pct = remise(p) || null;
    out.push(p);
  }
  return out.map((p) => ({ ...p, ends: p.ends || finGlobale }));
}
