// Lecture locale (sans Claude, donc sans crédit) d'un tableau de promos :
// colonnes « Prix de vente de base » et « Prix promotion », + référence et désignation.
// Entrée : lignes = [[{x, w, str}, ...], ...] (cellules d'une ligne, de gauche à droite), toutes pages confondues.

const RE_PRIX = /^-?\d{1,3}(?:[   .]\d{3})*(?:[,.]\d{1,2})?\s*€?$|^-?\d+(?:[,.]\d{1,2})?\s*€?$/;
const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function lirePrix(t) {
  let s = String(t ?? '').replace(/[€\s  ]/g, '').replace(/eur$/i, '');
  if (!s || !/\d/.test(s)) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\.(?=\d{3}(\.|$))/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
const estPrix = (t) => RE_PRIX.test(String(t || '').trim()) && /[,.]\d{2}\s*€?$|€/.test(String(t)) ;

// Rôle d'un intitulé de colonne
export function roleColonne(titre) {
  const t = norm(titre);
  if (/promo/.test(t) && /prix|pv|tarif|€|ttc|ht/.test(t)) return 'promo';
  if (/promo/.test(t) && !/debut|fin|date|%|remise|taux/.test(t)) return 'promo';
  if (/(prix|pv|tarif).*(base|vente|public|normal|initial|catalogue)|(base|vente|public|normal|initial).*(prix|pv|tarif)|^pv ?(ttc|ht)?$|^prix ?(de )?base/.test(t)) return 'base';
  if (/remise|%|taux|reduc/.test(t)) return 'remise';
  if (/fin|jusqu|au$|date ?fin|validite/.test(t)) return 'fin';
  if (/designation|libelle|description|produit|intitule|nom/.test(t)) return 'nom';
  if (/\b(ref|reference|code|sku|ean|cip)\b|^art(icle)?\.?$|n° ?art/.test(t)) return 'ref';
  if (/marque|fournisseur/.test(t)) return 'marque';
  return null;
}

// Cherche l'en-tête (sur 1 ou 2 lignes) : doit contenir un prix de base ET un prix promo.
function entetePossible(bloc) {
  const texte = norm(bloc.map((c) => c.str).join(' '));
  if (!/promo/.test(texte) || !/(base|vente|public|normal|initial)/.test(texte)) return null;
  // Colonnes : cellules de l'en-tête regroupées par position horizontale
  const cellules = [...bloc].sort((a, b) => a.x - b.x);
  const groupes = [];
  for (const c of cellules) {
    const g = groupes.find((x) => Math.abs(x.centre - (c.x + c.w / 2)) < Math.max(12, (x.w + c.w) / 4) || (c.x < x.x + x.w - 2 && c.x + c.w > x.x + 2));
    if (g) { g.str += ` ${c.str}`; const fin = Math.max(g.x + g.w, c.x + c.w); g.x = Math.min(g.x, c.x); g.w = fin - g.x; g.centre = g.x + g.w / 2; }
    else groupes.push({ str: c.str, x: c.x, w: c.w, centre: c.x + c.w / 2 });
  }
  const colonnes = groupes.map((g) => ({ ...g, role: roleColonne(g.str) }));
  return colonnes.some((c) => c.role === 'base') && colonnes.some((c) => c.role === 'promo') ? colonnes : null;
}

// Cherche l'en-tête : une ligne d'au moins 3 cellules, éventuellement complétée par 1-2 lignes
// courtes juste au-dessus / en dessous (intitulés sur deux lignes, mal alignés dans le PDF).
function trouverEntete(lignes, depuis) {
  const pleine = (k) => lignes[k] ? lignes[k].filter((c) => c.str && c.str.trim()) : [];
  const fragment = (k) => { const l = pleine(k); return l.length > 0 && l.length <= 3 && !l.some((c) => estPrix(c.str)); };
  for (let i = depuis; i < lignes.length; i++) {
    if (pleine(i).length < 3) continue; // un titre n'est pas un en-tête de tableau
    let haut = i; let bas = i;
    const essais = [[i, i]];
    while (haut - 1 >= depuis && haut > i - 2 && fragment(haut - 1)) { haut -= 1; essais.push([haut, i]); }
    while (bas + 1 < lignes.length && bas < i + 2 && fragment(bas + 1)) { bas += 1; essais.push([i, bas], [haut, bas]); }
    for (const [a, b] of essais) {
      const colonnes = entetePossible(lignes.slice(a, b + 1).flat());
      if (colonnes) return { index: a, fin: b + 1, colonnes };
    }
  }
  return null;
}

function colonneDe(cellule, colonnes) {
  const centre = cellule.x + cellule.w / 2;
  let best = null; let dist = Infinity;
  for (const c of colonnes) {
    const recouvre = cellule.x < c.x + c.w && cellule.x + cellule.w > c.x;
    const d = recouvre ? 0 : Math.min(Math.abs(centre - c.centre), Math.abs(cellule.x - c.x), Math.abs(cellule.x + cellule.w - (c.x + c.w)));
    if (d < dist) { dist = d; best = c; }
  }
  return best;
}

function dateIso(t, annee) {
  const m = String(t || '').match(/(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?/);
  if (!m) return null;
  const a = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : String(annee);
  return `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

// Repli sans en-tête : une ligne avec au moins 2 prix -> le plus haut = base, le plus bas = promo.
function ligneLibre(cellules) {
  const textes = cellules.map((c) => c.str.trim()).filter(Boolean);
  const prix = textes.filter(estPrix).map(lirePrix).filter((n) => n != null && n > 0);
  if (prix.length < 2) return null;
  const [a, b] = prix.slice(-2);
  const date = textes.find((t) => /^\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?$/.test(t));
  const autres = textes.filter((t) => !estPrix(t) && !/^\d{1,3}\s*%$/.test(t) && t !== date);
  const iRef = autres.findIndex((t) => /^[A-Z0-9][A-Z0-9\-./]{2,}$/i.test(t) && /\d/.test(t));
  const ref = iRef >= 0 ? autres[iRef] : '';
  const nom = autres.filter((_, i) => i !== iRef).join(' ').trim();
  return { ref, nom, base: Math.max(a, b), promo: Math.min(a, b), fin: date };
}

/**
 * @returns {{promos: Array, lignes: number, sansPromo: number, colonnes: string[]|null, mode: 'colonnes'|'libre'}}
 */
export function analyserTableau(lignes, { annee = new Date().getFullYear() } = {}) {
  const promos = [];
  let lues = 0; let sansPromo = 0; let entete = null; let modeLibre = true; let colonnesVues = null;
  let i = 0;
  let precedente = null;
  while (i < lignes.length) {
    const h = trouverEntete(lignes, i);
    // Les lignes avant l'en-tête suivant sont lues avec l'en-tête courant (il peut se répéter à chaque page).
    const finBloc = h ? h.index : lignes.length;
    for (let k = i; k < finBloc; k++) {
      const cells = lignes[k].filter((c) => c.str && c.str.trim());
      if (!cells.length) continue;
      let r;
      if (entete) {
        r = {};
        for (const c of cells) {
          const col = colonneDe(c, entete.colonnes);
          if (!col?.role) continue;
          r[col.role] = r[col.role] ? `${r[col.role]} ${c.str.trim()}` : c.str.trim();
        }
        const base = lirePrix(r.base); const promo = lirePrix(r.promo);
        if (base == null && promo == null) {
          // Désignation sur plusieurs lignes : on la rattache à la ligne précédente.
          if (precedente && r.nom && !r.ref && Object.keys(r).length === 1) precedente.name = `${precedente.name} ${r.nom}`.trim();
          continue;
        }
        r = { ref: r.ref || '', nom: [r.marque, r.nom].filter(Boolean).join(' '), base, promo, fin: r.fin, remise: r.remise };
      } else {
        r = ligneLibre(cells);
        if (!r) continue;
      }
      lues += 1;
      if (!(r.base > 0 && r.promo > 0 && r.promo < r.base)) { sansPromo += 1; precedente = null; continue; }
      const p = {
        ref: (r.ref || '').replace(/\s+/g, ''),
        name: r.nom || r.ref || '',
        price: r.promo,
        old_price: r.base,
        discount_pct: Math.round((1 - r.promo / r.base) * 100),
        ends: r.fin ? dateIso(r.fin, annee) : null,
      };
      if (!p.name) { precedente = null; continue; }
      promos.push(p);
      precedente = p;
    }
    if (!h) break;
    entete = h; modeLibre = false; colonnesVues = h.colonnes.filter((c) => c.role).map((c) => `${c.str.trim()} → ${c.role}`);
    i = h.fin;
    precedente = null;
  }
  return { promos, lignes: lues, sansPromo, colonnes: colonnesVues, mode: modeLibre ? 'libre' : 'colonnes' };
}

// CSV / texte tabulé -> même format de lignes (x = numéro de colonne)
export function lignesDepuisCsv(texte) {
  const sep = (texte.match(/;/g) || []).length > (texte.match(/,/g) || []).length / 2 ? ';' : texte.includes('\t') ? '\t' : ',';
  return texte.split(/\r?\n/).map((l) => l.split(sep).map((str, k) => ({ x: k * 100, w: 90, str: str.replace(/^"|"$/g, '').trim() })));
}
