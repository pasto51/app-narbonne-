import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyserTableau, lirePrix, roleColonne, lignesDepuisCsv } from '../js/tableau.js';

const cell = (x, str, w = 40) => ({ x, w, str });

test('prix au format français', () => {
  assert.equal(lirePrix('1 649,00 €'), 1649);
  assert.equal(lirePrix('749,00'), 749);
  assert.equal(lirePrix('1.249,90'), 1249.9);
  assert.equal(lirePrix('19.90'), 19.9);
  assert.equal(lirePrix(''), null);
});

test('rôle des colonnes', () => {
  assert.equal(roleColonne('Prix de vente de base'), 'base');
  assert.equal(roleColonne('Prix promotion'), 'promo');
  assert.equal(roleColonne('Code article'), 'ref');
  assert.equal(roleColonne('Désignation'), 'nom');
  assert.equal(roleColonne('Fin promo'), 'fin');
  assert.equal(roleColonne('PV TTC'), 'base');
});

test('tableau avec en-tête sur deux lignes, filtre des lignes sans remise', () => {
  const lignes = [
    [cell(40, 'Promotions du mois', 200)],
    [cell(40, 'Code article'), cell(110, 'Désignation'), cell(330, 'Prix de vente'), cell(420, 'Prix promotion'), cell(500, 'Fin')],
    [cell(330, 'de base')],
    [cell(40, '412563'), cell(110, 'Auvent Fiamma F45s', 120), cell(350, '899,00 €'), cell(440, '749,00 €'), cell(500, '31/12/2026')],
    [cell(40, 'TH-302'), cell(110, 'Porte-vélos Thule', 120), cell(350, '409,00 €'), cell(440, '409,00 €')],
    [cell(40, 'SOL150'), cell(110, 'Kit solaire 150 W', 120), cell(350, '249,00 €'), cell(440, '199,00 €')],
    [cell(110, 'avec régulateur', 120)],
  ];
  const r = analyserTableau(lignes, { annee: 2026 });
  assert.equal(r.mode, 'colonnes');
  assert.equal(r.lignes, 3);
  assert.equal(r.sansPromo, 1);
  assert.deepEqual(r.promos.map((p) => p.ref), ['412563', 'SOL150']);
  assert.equal(r.promos[0].old_price, 899);
  assert.equal(r.promos[0].price, 749);
  assert.equal(r.promos[0].discount_pct, 17);
  assert.equal(r.promos[0].ends, '2026-12-31');
  assert.equal(r.promos[1].name, 'Kit solaire 150 W avec régulateur');
});

test('sans en-tête : 2 prix par ligne, le plus haut = prix de base', () => {
  const r = analyserTableau([[cell(0, 'ABC123'), cell(60, 'Store Thule'), cell(200, '199,00 €'), cell(260, '249,00 €')]]);
  assert.equal(r.mode, 'libre');
  assert.equal(r.promos[0].old_price, 249);
  assert.equal(r.promos[0].price, 199);
});

test('CSV', () => {
  const r = analyserTableau(lignesDepuisCsv('Référence;Désignation;Prix de vente de base;Prix promotion\n412563;Auvent;899,00;749,00\nX1;Cale;10,00;10,00'));
  assert.equal(r.promos.length, 1);
  assert.equal(r.sansPromo, 1);
});
