// Lecture des PDF (devis, catalogues promo) avec pdf.js, embarqué dans js/vendor.
let libP;

// Lance le worker pdf.js avec les rustines de compatibilité chargées avant lui.
function workerAvecCompat(base, v) {
  try {
    // Les imports s'exécutent dans l'ordre : d'abord les rustines, ensuite pdf.js.
    const compat = new URL(`js/compat.js${v}`, document.baseURI).href;
    const src = `import ${JSON.stringify(compat)};\nimport ${JSON.stringify(`${base}pdf.worker.min.js${v}`)};\n`;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    return new Worker(url, { type: 'module' });
  } catch { return null; }
}
function pdfjs() {
  // Fichiers en .js (et non .mjs) : servis comme du JavaScript partout, claude.ai compris.
  const base = new URL('js/vendor/', document.baseURI).href;
  const v = '?v=16';
  libP ??= import(`${base}pdf.min.js${v}`).then((m) => {
    m.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.js${v}`;
    const w = workerAvecCompat(base, v);
    if (w) m.GlobalWorkerOptions.workerPort = w;
    return m;
  }).catch((e) => { libP = null; throw new Error(`lecteur PDF non chargé : ${e?.message || e}`); });
  return libP;
}

export const estPdf = (f) => f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''));

/** Ouvre un PDF et renvoie { nb, textes[], image(n) } — textes[i] = texte de la page i+1, lignes reconstituées. */
export async function ouvrirPdf(blob, maxPages = 60) {
  const lib = await pdfjs();
  const tache = lib.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    isEvalSupported: false,
    useSystemFonts: true,
  });
  let minuterie;
  const doc = await Promise.race([
    tache.promise,
    new Promise((_, ko) => { minuterie = setTimeout(() => ko(new Error('le lecteur PDF ne répond pas (30 s)')), 30000); }),
  ]).finally(() => clearTimeout(minuterie));
  const nb = Math.min(doc.numPages, maxPages);
  const textes = [];
  const cellules = []; // lignes de cellules {x, w, str}, toutes pages, pour la lecture des tableaux
  for (let i = 1; i <= nb; i++) {
    const page = await doc.getPage(i);
    const { items } = await page.getTextContent();
    // Regroupe les morceaux par ligne (même ordonnée), puis de gauche à droite.
    const lignes = new Map();
    for (const it of items) {
      if (!it.str?.trim()) continue;
      const y = Math.round(it.transform[5] / 3);
      if (!lignes.has(y)) lignes.set(y, []);
      lignes.get(y).push(it);
    }
    const triees = [...lignes.entries()].sort((a, b) => b[0] - a[0])
      .map(([, l]) => l.sort((a, b) => a.transform[4] - b.transform[4]));
    textes.push(triees.map((l) => l.map((x) => x.str.trim()).join('  ')).join('\n'));
    for (const l of triees) {
      const row = [];
      for (const it of l) {
        const x = it.transform[4]; const w = it.width || it.str.length * 4;
        const h = Math.abs(it.transform[3]) || 8;
        const der = row[row.length - 1];
        if (der && x - (der.x + der.w) < h * 0.35) { der.str += (x - (der.x + der.w) > h * 0.15 ? ' ' : '') + it.str; der.w = x + w - der.x; }
        else row.push({ x, w, str: it.str });
      }
      cellules.push(row.map((c) => ({ ...c, str: c.str.trim() })));
    }
  }
  return {
    nb,
    cellules,
    total: doc.numPages,
    textes,
    texteUtile: textes.join('').replace(/\s/g, '').length > 60, // sinon : PDF scanné, on passera par l'image
    async image(n, largeur = 1400) {
      const page = await doc.getPage(n);
      const v1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: largeur / v1.width });
      const cv = document.createElement('canvas');
      cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: ctx, viewport: vp, canvas: cv }).promise;
      return new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.82));
    },
  };
}
