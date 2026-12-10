// Lecture locale (sans Claude, donc sans crédit) d'un devis PDF Narbonne Accessoires.
// Entrée : lignes = [[{x, w, str}, ...], ...] (cellules d'une ligne, de gauche à droite), toutes pages confondues.
import { lirePrix } from './tableau.js?v=19';

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const RE_TEL = /(?:\+33\s?|0)[1-9](?:[\s.-]?\d{2}){4}/;
const RE_PRIX = /^\d{1,3}(?:[  ]\d{3})*,\d{2}$|^\d+,\d{2}$/;

function apres(lignes, re) {
  for (const l of lignes) {
    const i = l.findIndex((c) => re.test(norm(c.str)));
    if (i < 0) continue;
    const c = l[i];
    // valeur dans la même cellule (« Date devis : 10/12/2026 ») ou dans la cellule suivante
    const reste = c.str.replace(/^[^:]*:\s*/, '');
    if (c.str.includes(':') && reste.trim()) return reste.trim();
    if (l[i + 1]) return l[i + 1].str.trim();
  }
  return '';
}

export function lireDevisLocal(lignes) {
  const L = lignes.map((l) => l.filter((c) => c.str && c.str.trim()));
  const res = { lignes: [] };

  const num = apres(L, /^ref\.? ?client|^n° ?client|^code client|^numero client/);
  if (/\d{3,}/.test(num)) res.numero = num.replace(/\s+/g, '');

  const nom = apres(L, /^nom$/); const prenom = apres(L, /^prenom$/);
  if (nom) res.nom = [prenom, nom].filter(Boolean).join(' ');

  const date = apres(L, /^date (du )?devis/).match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (date) res.date = `${date[3].length === 2 ? `20${date[3]}` : date[3]}-${date[2].padStart(2, '0')}-${date[1].padStart(2, '0')}`;

  const noDevis = apres(L, /^n° ?devis/);
  if (noDevis) res.numeroDevis = noDevis;

  // Téléphone du client : pas celui du magasin (précédé de « Tél : » dans le bloc magasin, à gauche)
  const tels = [];
  for (const l of L) {
    const libelleMagasin = l.some((c) => /^t[eé]l\s*:?$/i.test(c.str.trim()) && c.x < 200);
    for (const c of l) {
      const m = c.str.match(RE_TEL);
      if (m && !libelleMagasin) tels.push({ tel: m[0], x: c.x });
    }
  }
  const tel = tels.sort((a, b) => b.x - a.x)[0];
  if (tel) res.tel = tel.tel.replace(/[.\s-]/g, '').replace(/(\d{2})(?=\d)/g, '$1 ').trim();

  // Lignes d'articles : entre l'en-tête « Code Article / Désignation » et les totaux
  const debut = L.findIndex((l) => l.some((c) => /code article|^ref(erence)?$|^article$/.test(norm(c.str))) && l.some((c) => /designation/.test(norm(c.str))));
  if (debut >= 0) {
    for (let k = debut + 1; k < L.length; k++) {
      const l = L[k];
      const texte = norm(l.map((c) => c.str).join(' '));
      if (/montant total|total ht|total ttc|ces prix s.entendent|bon pour accord/.test(texte)) break;
      if (!l.length) continue;
      const premier = l[0].str.trim();
      const prix = l.filter((c) => RE_PRIX.test(c.str.trim())).map((c) => lirePrix(c.str));
      if (!/^[A-Z0-9][A-Z0-9\-./]{2,}$/i.test(premier) || !/\d/.test(premier) || !prix.length) {
        // désignation sur 2 lignes
        const precedente = res.lignes[res.lignes.length - 1];
        if (precedente && !prix.length && l.length && !/^\d+,\d+$/.test(premier) && l[0].x > 80) precedente.designation += ` ${l.map((c) => c.str.trim()).join(' ')}`;
        continue;
      }
      const designation = l.slice(1).filter((c) => !RE_PRIX.test(c.str.trim()) && !/^\d+(,\d+)?$/.test(c.str.trim())).map((c) => c.str.trim()).join(' ');
      res.lignes.push({ ref: premier, designation, prix: prix.length >= 2 ? prix[prix.length - 2] : prix[0] });
    }
  }
  return res;
}
