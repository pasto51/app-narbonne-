# Suivi clients · promos Narbonne Accessoires

Un petit CRM pour téléphone qui recontacte un client au bon moment, quand le produit qu'il voulait passe en promo.

## Comment ça marche

1. **➕ Devis** : saisir le n° client, prendre le devis en photo, choisir les produits qui l'intéressent
   (avec la réf. si possible), et pour chaque produit la **remise mini** (10 % par défaut) ou un **prix cible**.
   Le bouton « Lire les références » lit la photo et propose les réf. trouvées.
2. **Promos** : le 1er et le 15 de chaque mois, GitHub Actions récupère les promos du site
   (`scraper/scrape.py` → `data/promos.json`). On peut aussi en coller à la main dans l'onglet Promos
   (une par ligne : `REF ; Nom ; prix ; ancien prix ; % ; fin AAAA-MM-JJ`), par exemple depuis le catalogue papier.
3. **📞 À rappeler** : l'appli croise les promos avec les intérêts des clients et affiche qui appeler, avec un score :
   - lien par **référence** (fort) ou par **mots-clés** du produit ;
   - la promo doit atteindre la remise mini du client **ou** son prix cible ;
   - le score est pondéré par l'intérêt (chaud / tiède / froid) et l'âge du devis ;
   - les promos expirées, les clients vendus ou perdus, et une promo pour laquelle le client a déjà été appelé sont écartés.
   Boutons Appeler / SMS pré-rédigé / ✅ Fait (intéressé, pas intéressé, vendu, injoignable, perdu).

## Données clients

Les clients et les photos restent **sur le téléphone** (IndexedDB) : rien n'est envoyé sur GitHub.
Pense à faire **Promos › Sauvegarde › Exporter** de temps en temps.

## Mise en ligne

**Lien principal (claude.ai)** : https://claude.ai/artifact/Aq4SpQzJYA1HMr12UdLobN
Dans ce mode, les clients sont synchronisés entre téléphone et ordi, et c'est Claude qui lit la photo du devis.
Les promos du site y sont injectées depuis `data/promos.json`.

Autres options :

L'appli est un site statique : `index.html` + `js/` + `data/promos.json`.
- GitHub Pages : Settings › Pages › Deploy from branch. Les promos sont mises à jour par l'action.
  Sur le téléphone : ouvrir l'URL puis « Ajouter à l'écran d'accueil ».
- En local : `npm start`, puis http://localhost:8080

## Régler le scraper

Tout se règle dans `scraper/config.json` : les URL des pages promos (`start_urls`), la pagination et les sélecteurs CSS
(Magento, PrestaShop et un jeu générique sont déjà prévus, en plus de la lecture des données JSON-LD).
Pour lancer à la main : onglet **Actions › Récupération mensuelle des promos › Run workflow**.
Si aucune promo n'est trouvée, l'action échoue sans écraser le fichier précédent.

## Tests

`npm test` lance les tests du moteur de rapprochement (Node) et ceux du scraper sur des pages d'exemple (Python).

## Publier une mise à jour

`python3 tools/version.py` avant chaque publication : le numéro de version augmente (affiché en bas de l’appli) et le navigateur est obligé de recharger le code.
