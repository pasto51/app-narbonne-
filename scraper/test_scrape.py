"""Tests hors-ligne du scraper : python -m pytest scraper  (ou python scraper/test_scrape.py)"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import scrape  # noqa: E402

ICI = Path(__file__).parent
CFG = json.loads((ICI / "config.json").read_text(encoding="utf-8"))
fx = lambda n: (ICI / "fixtures" / n).read_text(encoding="utf-8")  # noqa: E731


def test_prix():
    assert scrape.prix("1 249,90 €") == 1249.9
    assert scrape.prix("749,00\xa0€") == 749.0
    assert scrape.prix("1.249,90") == 1249.9
    assert scrape.prix("389.00") == 389.0
    assert scrape.prix("Prix : 12 €") == 12.0
    assert scrape.prix("") is None


def test_magento():
    ps = [scrape.completer(p) for p in scrape.extraire_listing(fx("magento_listing.html"), "https://www.narbonneaccessoires.fr/promotions", CFG["selector_sets"])]
    assert len(ps) == 2
    auvent = next(p for p in ps if "Fiamma" in p["name"])
    assert auvent["ref"] == "412563"
    assert auvent["price"] == 749 and auvent["old_price"] == 899 and auvent["discount_pct"] == 17
    assert auvent["url"] == "https://www.narbonneaccessoires.fr/auvent-fiamma-f45s-300.html"
    solaire = next(p for p in ps if "solaire" in p["name"])
    assert solaire["price"] == 1249.9 and solaire["discount_pct"] == 11


def test_presta_et_jsonld_fusionnes():
    ps = scrape.extraire_listing(fx("presta_listing.html"), "https://ex.fr/promos", CFG["selector_sets"])
    assert len(ps) == 1
    p = scrape.completer(ps[0])
    assert p["ref"] == "TH-302" and p["old_price"] == 459 and p["price"] == 389
    assert p["ends"] == "2026-12-31" and p["discount_pct"] == 15


def test_ref_fiche():
    assert scrape.ref_fiche_produit(fx("fiche_produit.html"))[0] == "SOL-150W-K"


def test_pagination():
    assert scrape.avec_page("https://a.fr/promos?cat=3", "p", 2) == "https://a.fr/promos?cat=3&p=2"


def test_decouverte():
    html = '<a href="/promotions">Nos promos</a><a href="https://autre.fr/promo">x</a><a href="/contact">c</a>'
    assert scrape.liens_promos_accueil(html, "https://www.narbonneaccessoires.fr", CFG["discover_keywords"]) == ["https://www.narbonneaccessoires.fr/promotions"]


if __name__ == "__main__":
    for nom, f in list(globals().items()):
        if nom.startswith("test_"):
            f()
            print("ok", nom)
