import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyserTableau } from '../js/tableau.js';
import { lireDevisLocal } from '../js/devis.js';

const lire = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));

test('tableau promos Narbonne : prix promo + prix FDS, lignes décalées', () => {
  const r = analyserTableau(lire('promos-narbonne.json'));
  const par = Object.fromEntries(r.promos.map((p) => [p.ref, p]));
  assert.equal(r.mode, 'colonnes');
  assert.ok(r.colonnes.some((c) => c.endsWith('→ fds')));
  assert.equal(par['005517'].price, 15.1);
  assert.equal(par['005517'].old_price, 18.9);
  assert.equal(par['522296'].price, 399); // prix FDS (fin de série)
  assert.equal(par['522296'].fin_serie, true);
  assert.match(par['522296'].name, /GLACIERE CFF 35/);
  assert.match(par['084831'].name, /PELUCHE MOUTON/); // réf sur la ligne d'avant
  assert.match(par['084836'].name, /ROULOTTE VELO/); // désignation sur la ligne d'après
  assert.match(par['600135'].name, /ANTIVOL PEDALE/);
  assert.match(par['016569'].name, /PAELLA PAN 40/); // réf + désignation collées
  assert.equal(par['001214'], undefined); // pas de promo (prix négoce ignoré)
});

test('devis Narbonne lu en local', () => {
  const r = lireDevisLocal(lire('devis-narbonne.json'));
  assert.equal(r.numero, '2026000001');
  assert.equal(r.nom, 'JEAN DUPONT');
  assert.equal(r.tel, '06 11 22 33 44');
  assert.equal(r.date, '2026-12-10');
  assert.deepEqual(r.lignes.map((l) => [l.ref, l.prix]), [['730427', 214], ['747324', 859]]);
  assert.equal(r.lignes[1].designation, 'STORE 6300 GRIS 300 ANTHRACITE');
});
