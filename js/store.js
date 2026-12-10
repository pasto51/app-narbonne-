// Couche de stockage : même appli, deux modes.
// - "cloud"  : ouverte depuis claude.ai -> base partagée entre téléphone et ordi (db + assets),
//              lecture du devis par Claude (sample).
// - "local"  : ouverte ailleurs (GitHub Pages, fichier) -> IndexedDB du navigateur.

const LOT = 150; // promos par document dans la base cloud

const sur = (id) => String(id).trim().replace(/[^A-Za-z0-9_\-~:@+]/g, '_').slice(0, 120) || '_';

// ---------------------------------------------------------------- local
function storeLocal() {
  let dbP;
  const ouvrir = () => (dbP ??= new Promise((ok, ko) => {
    const r = indexedDB.open('narbonne-crm', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('clients', { keyPath: 'numero' });
      d.createObjectStore('photos', { keyPath: 'id' });
      d.createObjectStore('meta');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  }));
  const tx = async (s, mode, fn) => {
    const d = await ouvrir();
    return new Promise((ok, ko) => {
      const t = d.transaction(s, mode);
      const res = fn(t.objectStore(s));
      t.oncomplete = () => ok(res instanceof IDBRequest ? res.result : res);
      t.onerror = () => ko(t.error);
    });
  };
  const get = (s, k) => tx(s, 'readonly', (o) => o.get(k));
  const put = (s, v, k) => tx(s, 'readwrite', (o) => (k === undefined ? o.put(v) : o.put(v, k)));
  const del = (s, k) => tx(s, 'readwrite', (o) => o.delete(k));
  const urls = new Map();

  return {
    mode: 'local',
    listerClients: () => tx('clients', 'readonly', (o) => o.getAll()),
    lireClient: (n) => get('clients', n),
    ecrireClient: (c) => put('clients', c),
    supprimerClient: (n) => del('clients', n),
    async promosAuto() {
      try {
        const r = await fetch(`data/promos.json?v=${Date.now()}`, { cache: 'no-store' });
        if (r.ok) {
          const j = await r.json();
          if (j.promos?.length) await put('meta', j, 'cachePromos');
          return { promos: j.promos || [], maj: j.updated_at };
        }
      } catch { /* hors ligne */ }
      const c = await get('meta', 'cachePromos');
      return { promos: c?.promos || [], maj: c?.updated_at };
    },
    promosManuelles: async () => (await get('meta', 'promosManuelles')) || [],
    ecrirePromosManuelles: (l) => put('meta', l, 'promosManuelles'),
    async ajouterPhoto(blob) {
      const dataUrl = await new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(blob); });
      const id = `ph-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      await put('photos', { id, dataUrl });
      return id;
    },
    async urlPhoto(id) {
      if (!urls.has(id)) urls.set(id, (await get('photos', id))?.dataUrl || '');
      return urls.get(id);
    },
    supprimerPhoto: (id) => del('photos', id),
    async exporter() {
      return {
        version: 1, exporte_le: new Date().toISOString(),
        clients: await tx('clients', 'readonly', (o) => o.getAll()),
        photos: await tx('photos', 'readonly', (o) => o.getAll()),
        promosManuelles: (await get('meta', 'promosManuelles')) || [],
      };
    },
    async importer(s) {
      for (const c of s.clients || []) await put('clients', c);
      for (const p of s.photos || []) await put('photos', p);
      if (s.promosManuelles) await put('meta', s.promosManuelles, 'promosManuelles');
    },
    lecteurDevis: null,
    lecteurPromos: null,
    maxImages: async () => 0,
  };
}

// ---------------------------------------------------------------- cloud
function storeCloud(db, assets, sample) {
  const urls = new Map();
  return {
    mode: 'cloud',
    async listerClients() {
      const s = await db.collection('clients').get();
      return s.docs.map((d) => structuredClone(d.data()));
    },
    async lireClient(n) {
      const s = await db.doc(`clients/${sur(n)}`).get();
      return s.exists ? structuredClone(s.data()) : null;
    },
    ecrireClient: (c) => db.doc(`clients/${sur(c.numero)}`).set(JSON.parse(JSON.stringify(c))),
    supprimerClient: (n) => db.doc(`clients/${sur(n)}`).delete(),
    async promosAuto() {
      const m = await db.doc('meta/promos').get();
      if (m.exists) {
        const meta = m.data();
        const lots = await db.collection('promos').get();
        const promos = lots.docs.filter((d) => d.id.startsWith('lot-')).flatMap((d) => d.data().items || []);
        return { promos: structuredClone(promos), maj: meta.updated_at };
      }
      try { // repli : fichier publié avec la page
        const r = await fetch('data/promos.json');
        if (r.ok) { const j = await r.json(); return { promos: j.promos || [], maj: j.updated_at }; }
      } catch { /* rien */ }
      return { promos: [], maj: null };
    },
    async promosManuelles() {
      const s = await db.doc('meta/manuelles').get();
      return s.exists ? structuredClone(s.data().items || []) : [];
    },
    ecrirePromosManuelles: (items) => db.doc('meta/manuelles').set({ items }),
    async ajouterPhoto(blob) {
      if (!assets) throw new Error('photos indisponibles');
      const a = await assets.upload(blob);
      urls.set(a.id, a.url);
      return a.id;
    },
    async urlPhoto(id) { return urls.get(id) || `/_blob/${id}`; },
    async supprimerPhoto(id) { try { await assets?.delete(id); } catch { /* déjà supprimée */ } },
    exporter: null,
    importer: null,
    lecteurDevis: sample ? lecteurClaude(sample) : null,
    lecteurPromos: sample ? lecteurPromosClaude(sample) : null,
    maxImages: sample ? () => maxImages(sample) : async () => 0,
  };
}

async function maxImages(sample) {
  const lim = await sample.limits?.().catch(() => null);
  if (lim && !lim.images) return 0;
  return typeof lim?.maxImages === 'number' ? lim.maxImages : 4;
}

function lecteurClaude(sample) {
  return async ({ images = [], texte = '' }) => {
    const max = images.length ? await maxImages(sample) : 0;
    if (images.length && !max && !texte) throw new Error('lecture d’image indisponible');
    const consigne = `Voici un devis du magasin Narbonne Accessoires (accessoires de camping-car)${texte ? ', dont voici le texte extrait du PDF' : ' en image'}.
Réponds UNIQUEMENT en JSON, sans texte autour, au format :
{"numero_client": "string ou null", "nom_client": "string ou null", "telephone": "string ou null", "date": "AAAA-MM-JJ ou null",
 "lignes": [{"ref": "référence article telle qu'écrite", "designation": "libellé produit", "prix": nombre TTC unitaire ou null}]}
Ne garde que les lignes produit (pas les totaux, remises globales, frais de port, TVA, acomptes). Si une info est absente ou illisible, mets null.
${texte ? `\nTEXTE DU DEVIS :\n${texte.slice(0, 30000)}` : ''}`;
    const r = await sample.json(consigne, images.length && max ? { images: images.slice(0, max), modelTier: 'default' } : { modelTier: 'default' });
    return {
      numero: r?.numero_client || null,
      nom: r?.nom_client || null,
      tel: r?.telephone || null,
      date: r?.date || null,
      lignes: (r?.lignes || []).filter((l) => l && (l.ref || l.designation)),
    };
  };
}

// Lit un morceau de catalogue / liste de promos et renvoie les articles en promo.
function lecteurPromosClaude(sample) {
  return async ({ images = [], texte = '', annee }) => {
    const max = images.length ? await maxImages(sample) : 0;
    const consigne = `Voici ${texte ? 'le texte extrait d’' : ''}une partie du document des promotions du mois du magasin Narbonne Accessoires (accessoires de camping-car).
Liste TOUS les articles en promotion. Réponds UNIQUEMENT en JSON, sans texte autour :
{"fin_validite": "AAAA-MM-JJ ou null (date de fin de l'opération si indiquée)",
 "promos": [{"ref": "référence article ou null", "nom": "désignation complète avec la marque", "prix": nombre (prix promo TTC), "ancien_prix": nombre ou null, "remise_pct": nombre ou null, "fin": "AAAA-MM-JJ ou null"}]}
Si l'année n'est pas écrite, prends ${annee}. N'invente aucun prix ni aucune référence : mets null si absent.
${texte ? `\nTEXTE :\n${texte.slice(0, 40000)}` : ''}`;
    const r = await sample.json(consigne, images.length && max ? { images: images.slice(0, max), modelTier: 'default' } : { modelTier: 'default' });
    const fin = r?.fin_validite || null;
    return (r?.promos || []).filter((p) => p && p.nom).map((p) => ({
      ref: p.ref || '', name: p.nom, price: typeof p.prix === 'number' ? p.prix : null,
      old_price: typeof p.ancien_prix === 'number' ? p.ancien_prix : null,
      discount_pct: typeof p.remise_pct === 'number' ? Math.abs(p.remise_pct) : null,
      ends: p.fin || fin,
    }));
  };
}

// ---------------------------------------------------------------- choix du mode
export async function ouvrirStore() {
  const c = window.claude;
  if (!c?.use) return storeLocal();
  const avant = (p, ms) => Promise.race([p, new Promise((ok) => setTimeout(() => ok(null), ms))]);
  const db = await avant(c.use('db').catch(() => null), 20000);
  if (!db) return { ...storeLocal(), avertissement: 'Synchronisation indisponible : données gardées sur cet appareil seulement.' };
  const [assets, sample] = await Promise.all([
    avant(c.use('assets').catch(() => null), 8000),
    avant(c.use('sample').catch(() => null), 8000),
  ]);
  return storeCloud(db, assets, sample);
}

export { LOT, sur };
