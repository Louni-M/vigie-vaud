# Fusions 2027 : journal de préparation (#198)

Contrôles du 30 décembre 2026, heure suisse. **Aperçu non publiable** : le fichier officiel des mutations prend
effet le 1er janvier ; la requête avec cette date renvoie encore HTTP 400. L'année de référence, les données
Préparées de production et les déclarations des sources restent donc à 2026 dans ce brouillon.

## Contrôles déjà effectués

- [x] Le catalogue STAC contient [swissboundaries3d_2027-01](https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo.swissboundaries3d/items/swissboundaries3d_2027-01),
  créé le 16 décembre 2026. Le GPKG téléchargé et lu par `communes.py` comporte 294 communes vaudoises.
- [x] Les quatre mutations approuvées sont publiées par l'OFS :
  [4006](https://www.agvchapp.bfs.admin.ch/fr/mutations/4006) Lucens (5675),
  [4007](https://www.agvchapp.bfs.admin.ch/fr/mutations/4007) La Vallée de Joux (5940),
  [4008](https://www.agvchapp.bfs.admin.ch/fr/mutations/4008) Gimel (5428),
  [4009](https://www.agvchapp.bfs.admin.ch/fr/mutations/4009) Mathod-Suscévaz (5941).
- [x] Les quatre fiches, les huit anciennes communes (dont les huit n° retirés), les 294 entrées de Couverture
  et les positions des hôtels de ville sont vérifiés dans l'aperçu construit. Le code de préparation de
  l'historique est aussi testé avec les n° d'historisation des quatre fiches OFS.
- [x] La liste de contrôle couvre maintenant les Gares : dix entrées Didok doivent abandonner leur ancien n° OFS.

## Hôtels de ville et sites des conseils

| Commune | Siège annoncé (position LV95 existante en 2026) | Source |
|---|---|---|
| La Vallée de Joux | Grand-Rue 31, 1347 Le Sentier (2 507 449, 1 162 530) | [Annonce du siège](https://fusion.valleedejoux.ch/2026/12/une-commune-a-votre-service-des-le-11-janvier-2027/) et [adresse du Chenit](https://www.communeduchenit.ch/contacts/) |
| Mathod-Suscévaz | Rue de la Forge 22, 1438 Mathod (2 533 235, 1 179 799) | [Annonce de Mathod](https://www.mathod.ch/2026/11/30/informations-importantes/) |

Les deux positions reprises du CSV 2026 passent le contrôle de terre ferme sur les limites 2027. À la bascule,
les reprendre en lignes `manuel` si les nouvelles lignes sont encore absentes du registre des adresses, avec
leurs sources ; ne pas attribuer à ce registre une lecture qu'il n'a pas faite. Gimel garde sa ligne manuelle.

Le [communiqué de fusion de La Vallée de Joux](https://fusion.valleedejoux.ch/2026/12/une-commune-a-votre-service-des-le-11-janvier-2027/)
annonce `www.lavalleedejoux.ch` pour les publications du Conseil communal, et [Mathod](https://www.mathod.ch/2026/11/30/informations-importantes/)
annonce `www.mathod-suscevaz.ch` à partir du 1er janvier. Lucens publie ses [préavis](https://www.lucens.ch/N2658/preavis.html)
sur son site actuel. Les nouveaux sites et leurs variantes ne seront mesurés et déclarés qu'après la fusion ;
aucune nouvelle couverture scrapée n'est déclarée d'avance.

## Aperçu reproductible

Depuis `pipeline/`, `uv run --group geo python apercu_fusions_2027.py` produit les quatre fichiers JSON et
un CSV des hôtels de ville dans `data/apercu-fusions-2027/`, ignoré par Git. Ni le code de production ni les
données Préparées publiées ne sont changés. Les limites proviennent du produit officiel 2027 ; les fusions
annoncées sont projetées sur l'historique 2026, les positions des deux nouveaux hôtels de ville sont reprises
comme indiqué ci-dessus, et les Gares sont projetées vers les nouveaux n° OFS pour cet aperçu seul.

Pour construire le site de test, sauvegarder les trois fichiers `web/static/{communes,communes-limites,gares}.json`
et `web/src/lib/millesimes.json`, les remplacer temporairement par les fichiers de l'aperçu, lancer
`cd web && pnpm build`, puis restaurer les originaux. Lancer
`pnpm exec playwright test fusions-2027.e2e.ts --project bureau` sur la construction. Les services externes
sont factices (comme dans les autres tests du site) : les captures ne montrent pas les dossiers réels,
la couverture observée en direct, ni le fond de carte swisstopo. Les données de référence 2027 ne sont pas
présentées comme effectives ; les autres millésimes restent ceux de 2026 dans l'aperçu.

## Captures des tests de bout en bout

- Fiches : [La Vallée de Joux](captures/fusions-2027/la-vallee-de-joux.png),
  [Mathod-Suscévaz](captures/fusions-2027/mathod-suscevaz.png),
  [Lucens](captures/fusions-2027/lucens.png), [Gimel](captures/fusions-2027/gimel.png).
- [Ancienne adresse Le Lieu](captures/fusions-2027/ancienne-adresse.png) (404 avec lien vers la nouvelle fiche).
- [Recherche de Curtilles](captures/fusions-2027/recherche-curtilles.png).
- [Couverture : Mathod-Suscévaz](captures/fusions-2027/couverture.png).

## À faire après l'entrée en vigueur

- [ ] Confirmer les mutations dans l'API effective avec `uv run python fusions_2027.py`. Aucun passage
  avant que les deux sources officielles concordent.
- [ ] Passer `reference.ANNEE` à 2027 (sans toucher aux lacs), régénérer les communes et les hôtels de ville,
  vérifier les nouvelles positions et l'index avec le contrôle `--index`.
- [ ] Mesurer La Vallée de Joux et Lucens et mettre à jour les déclarations et les tests de Couverture ;
  retirer l'exclusion temporaire dans le script de préparation.
- [ ] Relire Didok ; vérifier chaque Gare et ne pas publier un fichier contenant des n° OFS disparus.
- [ ] Relancer les tests Python, Vitest, la construction et les tests de bout en bout sur les données effectives,
  puis faire relire la PR. Ne pas fusionner automatiquement.
- [ ] Après fusion de la PR par la personne qui maintient le dépôt : rattrapage du dépôt de données, puis
  vérification des fiches et sources en production ; ce rattrapage n'est pas lancé depuis ce brouillon.
