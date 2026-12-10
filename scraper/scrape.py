#!/usr/bin/env python3
"""Récupère les promotions du site Narbonne Accessoires et écrit data/promos.json.

Lancé chaque mois par GitHub Actions (.github/workflows/promos.yml).
Usage local : python scraper/scrape.py [--out data/promos.json]

Stratégie, de la plus fiable à la moins fiable :
1. données structurées JSON-LD (schema.org Product / ItemList) ;
2. sélecteurs CSS configurables (scraper/config.json) pour les tuiles produit ;
3. pour les produits sans référence, visite de la fiche produit (JSON-LD sku/mpn ou « Réf. : »).
Le script respecte robots.txt et espace ses requêtes.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib import robotparser
from urllib.parse import parse_qs, urlencode, urljoin, urlparse, urlunparse

import requests
from bs4 import BeautifulSoup

RACINE = Path(__file__).resolve().parent.parent
UA = "Mozilla/5.0 (compatible; suivi-promos-magasin/1.0)"


# ---------------------------------------------------------------- utilitaires
def prix(txt) -> float | None:
    if txt is None:
        return None
    if isinstance(txt, (int, float)):
        return float(txt)
    s = str(txt).replace("\xa0", " ").replace(" ", " ")
    m = re.search(r"\d[\d .]*(?:[,.]\d{1,2})?", s)
    if not m:
        return None
    n = m.group(0).replace(" ", "")
    if "," in n:
        n = n.replace(".", "").replace(",", ".")
    elif n.count(".") > 1 or re.search(r"\.\d{3}$", n):
        n = n.replace(".", "")
    try:
        return round(float(n), 2)
    except ValueError:
        return None


def pourcentage(txt) -> float | None:
    m = re.search(r"(\d{1,2}(?:[,.]\d)?)\s*%", str(txt or ""))
    return float(m.group(1).replace(",", ".")) if m else None


def propre(txt) -> str:
    return re.sub(r"\s+", " ", str(txt or "")).strip()


def avec_page(url: str, param: str, n: int) -> str:
    u = urlparse(url)
    q = parse_qs(u.query)
    q[param] = [str(n)]
    return urlunparse(u._replace(query=urlencode(q, doseq=True)))


def completer(p: dict) -> dict:
    if p.get("old_price") and p.get("price") and p["old_price"] > p["price"]:
        p["discount_pct"] = round((1 - p["price"] / p["old_price"]) * 100)
    elif not p.get("discount_pct"):
        p["discount_pct"] = None
    if p.get("old_price") and p.get("price") and p["old_price"] <= p["price"]:
        p["old_price"] = None
    return p


# ---------------------------------------------------------------- extraction
def _objets_jsonld(soup: BeautifulSoup):
    for s in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(s.string or s.get_text() or "")
        except (json.JSONDecodeError, TypeError):
            continue
        pile = data if isinstance(data, list) else [data]
        while pile:
            o = pile.pop()
            if isinstance(o, list):
                pile.extend(o)
            elif isinstance(o, dict):
                yield o
                for k in ("@graph", "itemListElement", "item", "hasVariant"):
                    if k in o:
                        pile.append(o[k])


def _types(o) -> set[str]:
    t = o.get("@type", [])
    return set(t if isinstance(t, list) else [t])


def produit_jsonld(o: dict, base: str) -> dict | None:
    if "Product" not in _types(o):
        return None
    offre = o.get("offers") or {}
    if isinstance(offre, list):
        offre = offre[0] if offre else {}
    if "AggregateOffer" in _types(offre):
        price = prix(offre.get("lowPrice"))
        old = prix(offre.get("highPrice"))
    else:
        price = prix(offre.get("price"))
        old = None
        spec = offre.get("priceSpecification")
        for sp in spec if isinstance(spec, list) else [spec] if spec else []:
            if isinstance(sp, dict) and "StrikethroughPrice" in str(sp.get("priceType", "")):
                old = prix(sp.get("price"))
    marque = o.get("brand")
    if isinstance(marque, dict):
        marque = marque.get("name")
    p = {
        "ref": propre(o.get("sku") or o.get("mpn") or o.get("productID") or ""),
        "name": propre(o.get("name")),
        "url": urljoin(base, o.get("url") or offre.get("url") or ""),
        "price": price,
        "old_price": old,
        "brand": propre(marque) or None,
        "ends": (offre.get("priceValidUntil") or None),
    }
    return p if p["name"] else None


def tuiles_css(soup: BeautifulSoup, base: str, sets: list[dict]) -> list[dict]:
    for sel in sets:
        tuiles = soup.select(sel["tile"])
        res = []
        for t in tuiles:
            nom_el = t.select_one(sel["name"])
            lien_el = t.select_one(sel["link"]) or nom_el
            if not nom_el:
                continue
            href = lien_el.get("href") if lien_el and lien_el.name == "a" else (lien_el.find("a") or {}).get("href") if lien_el else None
            prix_el = t.select_one(sel["price"])
            old_el = t.select_one(sel["old_price"])
            ref_el = t.select_one(sel["ref"])
            rem_el = t.select_one(sel["discount"])
            ref = ""
            if ref_el:
                ref = ref_el.get("data-product-sku") or ref_el.get("data-reference") or ref_el.get("data-sku") or ref_el.get_text()
                ref = re.sub(r"(?i)^\s*r[ée]f[ée]?r?e?n?c?e?\.?\s*:?\s*", "", propre(ref))
            ref = ref or t.get("data-product-sku") or t.get("data-sku") or ""
            old_txt = old_el.get("data-price-amount") or old_el.get_text() if old_el else None
            prix_txt = prix_el.get("data-price-amount") or prix_el.get_text() if prix_el else None
            p = {
                "ref": propre(ref),
                "name": propre(nom_el.get_text()),
                "url": urljoin(base, href) if href else None,
                "price": prix(prix_txt),
                "old_price": prix(old_txt),
                "discount_pct": pourcentage(rem_el.get_text()) if rem_el else None,
            }
            if p["name"] and p["price"] is not None:
                res.append(p)
        if res:
            return res
    return []


def extraire_listing(html: str, base: str, sets: list[dict]) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    css = tuiles_css(soup, base, sets)
    ld = [p for o in _objets_jsonld(soup) if (p := produit_jsonld(o, base))]
    # Fusion : le CSS voit le prix barré, le JSON-LD a souvent la référence.
    par_cle: dict[str, dict] = {}
    for p in css + ld:
        cle = p.get("url") or p["name"].lower()
        if cle in par_cle:
            for k, v in p.items():
                if v and not par_cle[cle].get(k):
                    par_cle[cle][k] = v
        else:
            par_cle[cle] = dict(p)
    return list(par_cle.values())


def ref_fiche_produit(html: str) -> tuple[str, str | None]:
    soup = BeautifulSoup(html, "html.parser")
    for o in _objets_jsonld(soup):
        if "Product" in _types(o):
            p = produit_jsonld(o, "")
            if p and p["ref"]:
                return p["ref"], p.get("ends")
    m = re.search(r"R[ée]f(?:[ée]rence)?\.?\s*(?:produit|article)?\s*:?\s*([A-Z0-9][A-Z0-9\-./]{2,20})", soup.get_text(" "), re.I)
    return (m.group(1) if m else ""), None


def liens_promos_accueil(html: str, base: str, mots: list[str]) -> list[str]:
    soup = BeautifulSoup(html, "html.parser")
    hote = urlparse(base).netloc
    out = []
    for a in soup.find_all("a", href=True):
        url = urljoin(base, a["href"]).split("#")[0]
        texte = (a["href"] + " " + a.get_text(" ")).lower()
        if urlparse(url).netloc == hote and any(m in texte for m in mots) and url not in out:
            out.append(url)
    return out[:15]


# ---------------------------------------------------------------- collecte
class Collecteur:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.s = requests.Session()
        self.s.headers.update({"User-Agent": UA, "Accept-Language": "fr-FR,fr;q=0.9"})
        self.robots = robotparser.RobotFileParser(urljoin(cfg["base_url"], "/robots.txt"))
        try:
            self.robots.read()
        except Exception:  # noqa: BLE001 - robots.txt illisible : on reste prudent mais on continue
            self.robots = None
        self.dernier = 0.0

    def get(self, url: str) -> str | None:
        if self.robots and not self.robots.can_fetch(UA, url):
            print(f"  robots.txt interdit {url}", file=sys.stderr)
            return None
        attente = self.cfg["delay_seconds"] - (time.time() - self.dernier)
        if attente > 0:
            time.sleep(attente)
        self.dernier = time.time()
        try:
            r = self.s.get(url, timeout=30)
        except requests.RequestException as e:
            print(f"  erreur {url}: {e}", file=sys.stderr)
            return None
        if r.status_code != 200:
            print(f"  {r.status_code} {url}", file=sys.stderr)
            return None
        return r.text

    def parcourir(self, depart: str) -> list[dict]:
        html = self.get(depart)
        if not html:
            return []
        produits = extraire_listing(html, depart, self.cfg["selector_sets"])
        if not produits:
            return []
        vus = {p.get("url") or p["name"] for p in produits}
        for param in self.cfg["page_params"]:
            nouveaux_total = 0
            for n in range(2, self.cfg["max_pages"] + 1):
                h = self.get(avec_page(depart, param, n))
                lot = extraire_listing(h, depart, self.cfg["selector_sets"]) if h else []
                nouveaux = [p for p in lot if (p.get("url") or p["name"]) not in vus]
                if not nouveaux:
                    break
                for p in nouveaux:
                    vus.add(p.get("url") or p["name"])
                produits += nouveaux
                nouveaux_total += len(nouveaux)
            if nouveaux_total:
                break  # bon paramètre de pagination trouvé
        print(f"  {len(produits)} produits sur {depart}")
        return produits

    def run(self) -> list[dict]:
        departs = list(self.cfg["start_urls"])
        if self.cfg.get("discover_from_home"):
            h = self.get(self.cfg["base_url"])
            if h:
                for u in liens_promos_accueil(h, self.cfg["base_url"], self.cfg["discover_keywords"]):
                    if u not in departs:
                        departs.append(u)
        tous: dict[str, dict] = {}
        for d in departs:
            for p in self.parcourir(d):
                cle = p.get("url") or p["name"].lower()
                tous.setdefault(cle, p)
        produits = [completer(p) for p in tous.values()]
        # On ne garde que les vraies promos (prix barré ou % affiché).
        promos = [p for p in produits if p.get("discount_pct")] or produits

        if self.cfg.get("fetch_product_pages_for_ref"):
            sans_ref = [p for p in promos if not p.get("ref") and p.get("url")][: self.cfg["max_product_pages"]]
            for i, p in enumerate(sans_ref, 1):
                h = self.get(p["url"])
                if h:
                    ref, fin = ref_fiche_produit(h)
                    p["ref"] = ref or p.get("ref", "")
                    p["ends"] = p.get("ends") or fin
                if i % 25 == 0:
                    print(f"  références : {i}/{len(sans_ref)}")
        return promos


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(RACINE / "scraper" / "config.json"))
    ap.add_argument("--out", default=str(RACINE / "data" / "promos.json"))
    a = ap.parse_args()
    cfg = json.loads(Path(a.config).read_text(encoding="utf-8"))
    promos = Collecteur(cfg).run()
    if not promos:
        print("Aucune promo trouvée : fichier précédent conservé. Vérifie start_urls / selector_sets dans scraper/config.json.", file=sys.stderr)
        return 1
    for p in promos:
        p.setdefault("ends", None)
        p["source"] = "site"
    promos.sort(key=lambda p: -(p.get("discount_pct") or 0))
    sortie = {
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": cfg["base_url"],
        "count": len(promos),
        "promos": promos,
    }
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(sortie, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(promos)} promos écrites dans {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
