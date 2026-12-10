import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aRappeler, forceLien, refsDepuisTexte, parserPromosTexte, remise } from '../js/match.js';

const NOW = new Date('2026-12-10');
const promos = [
  { ref: '412563', name: 'Auvent Fiamma F45s 3,00 m', price: 749, old_price: 899, discount_pct: 17, url: 'u1' },
  { ref: 'TH-302', name: 'Porte-vélos Thule Elite G2', price: 389, old_price: 409, discount_pct: 5, url: 'u2' },
  { ref: 'SOL150', name: 'Kit panneau solaire 150 W', price: 199, old_price: 249, url: 'u3', ends: '2026-11-30' },
];
const client = (o) => ({ numero: '1', chaleur: 'chaud', statut: 'en cours', dateDevis: '2026-11-20', contacts: [], ...o });

test('lien par référence (insensible aux tirets/espaces)', () => {
  assert.equal(forceLien({ ref: 'th 302' }, promos[1]).force, 1);
});

test('lien par mots-clés', () => {
  assert.equal(forceLien({ produit: 'auvent fiamma' }, promos[0]).force, 0.8);
  assert.equal(forceLien({ produit: 'store thule omnistor' }, promos[0]).force, 0);
});

test('remise calculée depuis le prix barré', () => {
  assert.equal(remise({ price: 75, old_price: 100 }), 25);
});

test('client à rappeler quand la remise dépasse son seuil', () => {
  const r = aRappeler([client({ interets: [{ id: 'a', produit: 'Auvent Fiamma F45', ref: '412563', seuil: 15 }] })], promos, NOW);
  assert.equal(r.length, 1);
  assert.equal(r[0].promo.ref, '412563');
  assert.ok(r[0].score >= 70);
});

test('pas de rappel si la remise est sous le seuil', () => {
  const r = aRappeler([client({ interets: [{ id: 'a', produit: 'porte vélo', ref: 'TH302', seuil: 10 }] })], promos, NOW);
  assert.equal(r.length, 0);
});

test('prix cible atteint suffit même avec petite remise', () => {
  const r = aRappeler([client({ interets: [{ id: 'a', produit: 'porte vélo', ref: 'TH302', seuil: 20, prixCible: 400 }] })], promos, NOW);
  assert.equal(r.length, 1);
});

test('promo expirée, client vendu, ou déjà appelé pour cette promo : exclus', () => {
  assert.equal(aRappeler([client({ interets: [{ id: 'a', produit: 'panneau solaire', ref: 'SOL150' }] })], promos, NOW).length, 0);
  assert.equal(aRappeler([client({ statut: 'vendu', interets: [{ id: 'a', ref: '412563', produit: 'x' }] })], promos, NOW).length, 0);
  assert.equal(aRappeler([client({ contacts: [{ promoId: '412563' }], interets: [{ id: 'a', ref: '412563', produit: 'x' }] })], promos, NOW).length, 0);
});

test('tri : client chaud et récent avant client froid et ancien', () => {
  const r = aRappeler([
    client({ numero: 'froid', chaleur: 'froid', dateDevis: '2025-06-01', interets: [{ id: 'a', ref: '412563', produit: 'x' }] }),
    client({ numero: 'chaud', interets: [{ id: 'b', ref: '412563', produit: 'x' }] }),
  ], promos, NOW);
  assert.deepEqual(r.map((x) => x.client.numero), ['chaud', 'froid']);
});

test('OCR : références repérées, connues en premier', () => {
  const r = refsDepuisTexte('DEVIS 2026\nRéf 412563 Auvent 749,00\nABC-9981 cale', promos);
  assert.equal(r[0].ref, '412563');
  assert.ok(r[0].promo);
  assert.ok(r.some((x) => x.ref === 'ABC9981'));
  assert.ok(!r.some((x) => x.ref === '2026'));
});

test('import manuel de promos', () => {
  const p = parserPromosTexte('REF;Nom;prix;ancien\n412563 ; Auvent F45 ; 749 ; 899,00 ; ; 2026-12-31');
  assert.equal(p.length, 1);
  assert.equal(p[0].discount_pct, 17);
  assert.equal(p[0].ends, '2026-12-31');
});

import { lignesPromosClaude } from '../js/match.js';
test('lecture des lignes de promos renvoyées par Claude', () => {
  const p = lignesPromosClaude('FIN: 31/12/2026\nREF | DÉSIGNATION | PRIX\nREF00012 | Auvent | 749,00 | 899,00 | - | -\n- | Cale Level Up | 19,90 | 24,90 | 20 | 15/12\nAUCUNE', 2026);
  assert.equal(p.length, 2);
  assert.equal(p[0].ref, 'REF00012');
  assert.equal(p[0].ends, '2026-12-31');
  assert.equal(p[1].ref, '');
  assert.equal(p[1].ends, '2026-12-15');
});

test('réf. saisie : pas de lien par mots-clés vers un autre produit référencé', () => {
  const it = { produit: 'Glacière CFF 35', ref: '522296' };
  assert.equal(forceLien(it, { ref: '522297', name: 'Dometic GLACIERE CFF 45' }).force, 0);
  assert.equal(forceLien(it, { ref: '522296', name: 'Dometic GLACIERE CFF 35' }).force, 1);
  assert.ok(forceLien(it, { name: 'Glacière CFF 35 Dometic' }).force > 0); // promo sans réf : mots-clés
});
