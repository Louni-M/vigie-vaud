# Vigie Vaud

**Ce qui se passe dans votre commune.**

https://github.com/user-attachments/assets/77631a8a-d1da-437d-a5b3-fae1aa3a75d5

**[→ Ouvrir Vigie Vaud](https://louni-m.github.io/vigie-vaud)**

Un immeuble mis à l'enquête au bout de la rue, une route fermée la semaine prochaine, ce que le conseil communal a
mis à l'ordre du jour : tout cela est public, mais éparpillé entre des dizaines de sites. Vigie Vaud le rassemble sur
une seule carte du canton. On tape le nom de sa commune ou son adresse, et on voit ce qui s'y passe.

**Ce qu'on y trouve**

- **Permis de construire** : chaque enquête publique en cours avec sa date de fin, les dossiers en attente de
  décision, et l'historique depuis 1999.
- **Routes** : fermetures, déviations et feux, en cours et à venir.
- **Conseils communaux** : les séances d'une cinquantaine de communes à ce jour, dont Lausanne et Yverdon-les-Bains, et
  leurs préavis ou leurs textes déposés quand la source les donne.
- **Trains** : les gares de toutes les compagnies et, au clic, leurs prochains départs avec les retards en direct.
- **Météo** : dans la fiche d'une commune, le temps qu'il fait et la prévision des 24 prochaines heures à son hôtel
  de ville, tirés du modèle de MétéoSuisse.
- **Incidents** : les communiqués de la police cantonale des 90 derniers jours, commune par commune, publiés après
  coup.
- **Grand Conseil** : les textes déposés au parlement cantonal, rattachés aux communes qu'ils nomment.

Chacune des 300 communes vaudoises a sa fiche, qui regroupe tout ce qui la concerne.

**Les principes**

- Vigie Vaud informe sans prendre position.
- Les permis et les routes sont lus en direct sur le service du canton, les départs des trains sur
  transport.opendata.ch et la prévision météo sur Open-Meteo, depuis votre navigateur : le site ne les stocke ni ne
  les rediffuse.
- Les noms de particuliers sont masqués ; les entreprises et les collectivités restent nommées.
- Gratuit, sans compte, et le code est ouvert (AGPL-3.0).

Une question, une erreur, une commune à ajouter ? Ouvrez une [issue](https://github.com/Louni-M/vigie-vaud/issues)
ou écrivez à l'adresse indiquée sur la page [À propos](https://louni-m.github.io/vigie-vaud/a-propos).

---

## Aspects techniques

La suite de ce fichier s'adresse à qui veut lire, lancer ou modifier le code. Chantiers Vaud, l'ancien nom du site,
désigne désormais sa couche Permis.

Le vocabulaire (couche, rubrique, sommaire, fiche commune, Objet, Séance, sonde, rattrapage…) est défini dans
[`GLOSSARY.md`](GLOSSARY.md), les décisions dans [`docs/adr/`](docs/adr/) et les sources dans
[`docs/sources.md`](docs/sources.md).

## Le site

Une carte du canton et, posé dessus, un **panneau** qui montre à l'arrivée le **sommaire** : une ligne par
**rubrique** (Permis de construire, Routes, Conseils communaux, Trains, Incidents, Grand Conseil), avec son nombre d'éléments dans la zone
affichée. Une ligne ouvre la liste de sa rubrique, ou la fiche du Grand Conseil ; la carte ne dessine que ce sujet, en
plus des hôtels de ville et du marqueur du Grand Conseil (ADR 0018). Un clic sur l'hôtel de
ville d'une commune ouvre sa **fiche commune**, qui a un onglet par couche (sauf Hôtels de ville) ; la carte dessine
alors l'onglet ouvert, sauf Météo, qui ne dessine rien. Sur téléphone, une seule vue à la fois (Sujets, Carte, Détail), choisie dans la barre du bas.

### Les couches

L'ordre est celui du dessin ([`web/src/lib/registre/couches.ts`](web/src/lib/registre/couches.ts)) ; celui du
sommaire vient du rang que chaque couche donne à ses rubriques. Chaque couche a son dossier dans `web/src/lib/couches/`.

- **Permis** (`web/src/lib/couches/permis/`) : les dossiers de la CAMAC, enquêtes publiques en cours avec leur date
  de fin, procédures en attente de décision et historique depuis 1999, une année à la fois. Voie d'accès Direct :
  le navigateur du visiteur interroge lui-même le service du canton (voir [Permis et Routes : lecture en
  direct](#permis-et-routes--lecture-en-direct)). Filtres par statut et par nature de travaux, vue aérienne.
- **Conseils** (`web/src/lib/couches/conseils/`) : les Objets et les Séances du Grand Conseil et des conseils
  communaux couverts. Voie d'accès Cron : le cron les importe une fois par jour, d'OpenParlData (Grand Conseil,
  Lausanne, Yverdon-les-Bains) ou du site de la commune par le robot communal (ADR 0006 et 0010), puis les garde
  dans le dépôt de données ; le site lit les fichiers que celui-ci publie (voir [Cron et dépôt de
  données](#cron-et-dépôt-de-données)). Sur la carte, seul le marqueur du Grand Conseil, qui ouvre la fiche du
  Grand Conseil ; les conseils communaux sont dans l'onglet Conseils communaux de leur fiche commune. Deux rubriques :
  Conseils communaux (les communes suivies) et Grand Conseil (sa fiche). Les Objets du Grand Conseil sont rattachés
  aux communes qu'ils nomment (ADR 0016), sous « Au Grand Conseil ».
- **Routes** (`web/src/lib/couches/routes/`) : les restrictions de circulation en cours et à venir de la DGMR
  (fermetures, déviations, feux…) ; chaque restriction renvoie aux autres de ses travaux. Voie d'accès Direct, sur le même service du canton que les
  Permis ; chaque restriction est rattachée à chaque commune où elle parcourt au moins 20 m, sinon à celle qui en
  contient la plus grande part.
- **Trains** (`web/src/lib/couches/trains/`) : les Gares du canton, trains à crémaillère compris, et les départs de la
  Gare ouverte (`?g=<n° Didok>`). Les Gares sont Préparées depuis le répertoire Didok des CFF par `pipeline/gares.py`
  (`web/static/gares.json`) ; les départs sont lus en Direct sur transport.opendata.ch, pour la seule Gare ouverte, une
  fois par minute tant que sa fiche l'est. Un retard lu il y a plus de 90 s, ou suivi d'un échec, n'est plus présenté
  comme actuel (`web/src/lib/couches/trains/tableau.ts`). Les Perturbations n'y sont pas : le flux des CFF est figé
  depuis le 17 novembre 2026. Rubrique ou onglet Trains ouvert, les Gares sont le sujet de la carte : les hôtels de
  ville s'estompent, et un clic près d'une Gare l'ouvre (`Contexte.reclamer`).
- **Météo** (`web/src/lib/couches/meteo/`) : un onglet de la fiche commune, sans rubrique ni dessin sur la carte
  (ADR 0022). Il montre le temps qu'il fait et la prévision des 24 prochaines heures du modèle ICON-CH1 de MétéoSuisse,
  à la position de l'hôtel de ville et à l'altitude que donne Open-Meteo. Voie d'accès Direct : une lecture fait deux
  requêtes à Open-Meteo, la prévision et l'heure du calcul du modèle (le badge), à l'ouverture de l'onglet puis tous
  les quarts d'heure tant qu'il l'est, et chaque minute après un échec. « Maintenant » est retiré quand la dernière
  lecture réussie a plus de 30 minutes (`web/src/lib/couches/meteo/prevision.ts`). Pas d'avertissements officiels :
  un lien vers la page des dangers de MétéoSuisse.
- **Incidents** (`web/src/lib/couches/incidents/`) : les communiqués de la Police cantonale vaudoise des 90 derniers
  jours, réduits à leur titre, leur date et leur lien, et rattachés aux communes que nomme leur titre (ADR 0021).
  Voie d'accès Cron : `pipeline/incidents.py` lit le flux RSS de vd.ch à chaque passage (sauf un rattrapage ciblé), dans
  sa propre phase, et écrit `incidents.json` ; un communiqué qui pourrait nommer une personne n'est jamais écrit, ni un avis de
  disparition que son lien ou ses tournures font reconnaître (un avis sans nom écrit autrement peut passer). Un
  communiqué retenu à tort se reprend par son `guid` (`docs/reprise-incident.md`). Sur la carte, une marque par commune nommée,
  posée sur son hôtel de ville, avec le nombre de ses Incidents et une teinte selon l'âge du plus récent ; ceux qui
  ne nomment aucune commune sont listés à part dans la rubrique.
- **Hôtels de ville** (`web/src/lib/couches/hotels-de-ville/`) : un marqueur par commune, sur le siège de son
  administration, ou en terre ferme quand sa position est approximative. Couche permanente, dessinée au-dessus des
  autres. Voie d'accès Préparée : les positions viennent de `pipeline/hotels-de-ville.csv` par
  `pipeline/communes.py`.

La liste de chaque rubrique porte, après ses éléments, le badge de fraîcheur de ses sources. La page `/couverture`
(« Sources par commune ») dit ce que chaque source apporte à chaque commune (Couverture : mode et état, mesuré par les
sondes du cron).

### Le sommaire et les rubriques

Chaque couche déclare ses rubriques (nom, phrase, rang, et une fonction de compte chargée à la demande) ; le registre
les range au sommaire et les compte sans en nommer aucune
([`web/src/lib/registre/rubriques.ts`](web/src/lib/registre/rubriques.ts)). Le nombre d'une ligne est celui de la
liste qu'elle ouvre, avec les réglages par défaut de la couche et la zone de la carte ; une source en échec la rend
« indisponible ». La couche que dessine la carte se déduit du panneau et de l'onglet de la fiche commune ouverte
([`web/src/lib/registre/dessin.ts`](web/src/lib/registre/dessin.ts)), comme l'attribution.

### Pages et adresses

| Chemin | Contenu |
|---|---|
| `/` | La carte, avec le sommaire |
| `/commune/<slug>` | La carte, avec la fiche d'une commune ouverte (300 pages pré-générées, ADR 0012) |
| `/grand-conseil` | La carte, avec la fiche du Grand Conseil ouverte |
| `/a-propos` | Les couches, le robot de Vigie Vaud, les sources, le contact, la licence |
| `/couverture` | La Couverture de chaque source, commune par commune, et l'état des sondes |
| `/enquete-publique` | L'enquête publique : consultation, observations, oppositions et recours |
| `/protection-des-donnees` | Masquage, retrait, et ce que la visite transmet à chaque destinataire |
| `/sitemap.xml`, `/robots.txt` | Générés à la construction depuis `config.json` |

Les pages de la carte sont dans `web/src/routes/(carte)/`. Le reste de l'état de la carte est dans la requête de
l'adresse, lue et écrite par le registre ([`web/src/lib/registre/url.ts`](web/src/lib/registre/url.ts)) :

- l'élément ouvert, par la clé de sa couche : `?d=<n° CAMAC>` (dossier), `?c=<conseil>/<numéro ou date>` (Objet ou
  Séance, par exemple `?c=vd/26_INT_140`), `?r=<n°>` (restriction de circulation) ;
- `vue` (centre et zoom), `volet` (la rubrique ouverte ; `volet=sommaire` pour un élément ouvert depuis le sommaire),
  `affichage` (vue du téléphone : `panneau`, `carte`, `fiche`), `onglet` (onglet de la fiche commune) ; une ancienne
  adresse à `couches=`, `volet=fil` ou `affichage=fil` s'ouvre toujours, sur le sommaire ;
- les réglages des couches : `statuts`, `nature`, `historique`, `depuis` et `tri` (Permis), `communes` (Conseils),
  `sortes`, `etats` et `ordre` (Routes).

Le marqueur « Autour de moi » n'est jamais écrit dans l'adresse ; le centre de la carte, lui, l'est, sauf à moins de
200 m de la position de l'appareil (ADR 0012). La mesure d'audience GoatCounter, active seulement si `VITE_GOATCOUNTER` est défini à la construction, compte chaque page par
son chemin seul, sans ces paramètres ([`web/src/lib/audience.ts`](web/src/lib/audience.ts)).

### Masquage

Les noms de propriétaire, de requérant ou d'architecte des avis officiels ne sont pas repris. Dans les textes
libres, les noms de particuliers sont masqués (ADR 0007) : dans le navigateur, avant affichage, pour les dossiers
([`web/src/lib/masquage.ts`](web/src/lib/masquage.ts), portage exact de `mask_names` de la version qui hébergeait
les données, conservée sous l'étiquette `chantiers-hebergee`) ; par le cron, avant tout commit, pour les conseils
([`pipeline/masquage.py`](pipeline/masquage.py), qui épargne en plus les élu·e·s connu·e·s). Les entreprises et
collectivités restent nommées. Un retrait suit [`docs/retrait.md`](docs/retrait.md).

### Permis et Routes : lecture en direct

Le site **ne stocke ni ne rediffuse les données CAMAC ni DGMR** (norme DCG 8401). C'est le navigateur de chaque
visiteur qui interroge le WMS public du canton, `www.ogc.vd.ch` (`wmsVD/MapServer/WMSServer`) : couche
`vd.demande_permis_construire` pour les Permis, `vd.circulation_restriction_actuelle` et
`vd.circulation_restriction_future` pour les restrictions en cours et à venir. Le canton a fermé l'API REST de ce
MapServer le 30 novembre 2026 ; le WMS la remplace (ADR 0019). Aucun fichier de ces données n'est produit, versionné ou
publié ; en garde-fou, la CI et la publication échouent si le site construit a un dossier `data/`, ou un fichier où l'un
des champs caractéristiques que cherche le script sert de clé
([`.github/scripts/verifier-sans-rediffusion.sh`](.github/scripts/verifier-sans-rediffusion.sh)). Ce contrôle ne voit
ni un export CSV, ni les alias du WMS (« N° CAMAC »), ni des données déjà converties au format du site.

- Client WMS partagé : [`web/src/lib/api.ts`](web/src/lib/api.ts). `GetFeatureInfo` d'un seul pixel, filtré par
  `layerDefs`, lu au format `application/vnd.esri.wms_raw_xml` (le seul qui porte la géométrie) ; une réponse pleine
  (2000) est redécoupée par plages d'`OBJECTID`. 6 requêtes au plus en même temps par source, délai d'attente de 20 s, une
  nouvelle tentative, messages d'erreur si le service ne répond pas. Le module refuse de s'exécuter hors du
  navigateur : ni la construction ni le serveur de développement n'interrogent le canton. Les noms des couches et
  les alias des champs sont dans `web/src/lib/couches/permis/champs.ts` et `web/src/lib/couches/routes/champs.ts`.
- Dossiers en cours au chargement (enquête, ou procédure de moins de 3 ans), fiche d'un dossier par son n° CAMAC,
  historique en points légers une année à la fois : `web/src/lib/couches/permis/donnees.svelte.ts`.
- Restrictions de circulation : `web/src/lib/couches/routes/dgmr.ts`, sans emprise dans les requêtes (le canton ne
  reçoit pas la zone affichée).
- Rattachement aux communes : [`web/src/lib/socle/communes.ts`](web/src/lib/socle/communes.ts) (point dans
  polygone, sinon commune la plus proche), avec les limites simplifiées de `web/static/communes-limites.json` et
  l'index `web/static/communes.json`, produits par `pipeline/communes.py` (swisstopo, données ouvertes) et
  versionnés.

Limites du WMS cantonal, mesurées le 9 décembre 2026 (ADR 0019) :

- Une réponse compte au plus 2000 entités, sans ordre ni pagination : d'où le redécoupage par `OBJECTID`.
- Le pixel touche les entités à 3 fois son côté de son coin nord-ouest : le pixel d'une emprise est carré, d'un
  cinquième de sa plus grande dimension, coin nord-ouest au centre, et le site garde ensuite ce qui est dans
  l'emprise.
- La sonde CAMAC du cron demande 2000 dossiers (`au_moins`) : si le plafond baisse, la source passe en panne.
- Une clause `layerDefs` que le serveur refuse rend une réponse vide, sans erreur.
- Les champs sont sous leurs alias (« N° CAMAC », « Date de début »), une valeur vide s'écrit « Null », et les dates
  de la DGMR sont du texte.
- `GetMap` (image) n'affiche rien au-delà du 1:9 449 ; `GetFeatureInfo` n'a pas cette limite. La carte charge donc
  des points, pas des images.

## Structure

| Dossier | Rôle |
|---|---|
| `web/` | Site statique SvelteKit + MapLibre (fond swisstopo) : pages dans `src/routes/`, couches dans `src/lib/couches/`, registre (adresse, sommaire, rubriques, fiches) dans `src/lib/registre/`, carte et recherche dans `src/lib/socle/` |
| `pipeline/` | Python (uv) : préparation des communes, cron, import des conseils, robot communal, schéma commun (voir ci-dessous) |
| `schema/` | JSON Schema générés depuis `pipeline/schema.py` (ne pas modifier) |
| `cas-partages/` | Cas de test des règles écrites en Python et en TypeScript (Masquage, nom du conseil, clé d'un Objet, niveaux), lus par les deux suites |
| `sources.json` | Déclaration de chaque source (attribution, voie d'accès, fraîcheur, Couverture, sonde, site d'une commune scrapée) et des plateformes, lue par le site et le cron |
| `config.json` | Adresses du dépôt, du courriel de contact, du site public et des Pages du dépôt de données |
| `docs/` | ADR, inventaire des sources, marches à suivre, recherches, feuille de route provisoire |
| `.github/` | Contrôles des PR, publication du site, workflow réutilisable du cron |
| `scripts/` | Scripts ponctuels de mise en ligne des jalons |

### Modules du pipeline

**Préparation des communes**, relancée à chaque fusion (sources Préparées, publiées avec le site) :

- `pipeline/communes.py` : index, limites, hôtels de ville et anciens noms des communes (`web/static/`) ;
- `pipeline/terre.py` : partie terrestre des communes, leurs limites moins les lacs ;
- `pipeline/gares.py` : les Gares vaudoises depuis le répertoire Didok (`web/static/gares.json`), relancé au
  changement d'horaire ;
- `pipeline/hotels_de_ville.py` : outil d'initialisation de `pipeline/hotels-de-ville.csv`, seulement pour une
  nouvelle commune ;
- `pipeline/telechargement.py` : téléchargement des fichiers sources, une seule fois dans `data/cache/`.

**Cron et import des conseils** (ADR 0005, 0014, 0015, 0017 et 0023) :

- `pipeline/cron.py` : un passage du cron (sondes, état des sources, issues, import, commit et push) ;
- `pipeline/machine_lecture.py` : une lecture des sites des communes par la machine de lecture (sondes, import, un commit
  et un push) ; ses unités systemd et son lanceur sont dans `pipeline/machine/` ;
- `pipeline/conseils.py` : import des conseils dans l'archive du dépôt de données, et sa reconstruction ;
- `pipeline/bruts.py` : les enregistrements bruts d'un conseil, communs à OpenParlData et aux sites des communes ;
- `pipeline/lecture_conseils.py` : fichiers de lecture que le site liste (`conseils/index.json`…) ;
- `pipeline/masquage.py` : masquage des noms de particuliers avant tout commit (ADR 0007) ;
- `pipeline/rattachement.py` : rattachement par le nom des Objets du Grand Conseil (ADR 0016) ;
- `pipeline/retraits.py` : retraits de `retraits.json`, réappliqués à chaque import, et empreinte du titre d'un
  point d'ordre du jour sous la clé `RETRAITS_CLE` (ADR 0007).

**Sites communaux** (ADR 0006 et 0010) :

- `pipeline/robot_communal.py` : le robot communal, seul client HTTP des sites des communes ;
- `pipeline/sites_communaux.py` : lecture du conseil d'une commune scrapée, aux mêmes `Bruts` qu'OpenParlData ;
- `pipeline/lecture_iweb.py`, `pipeline/lecture_quicksite.py` : modules de lecture des plateformes i-web et
  Quicksite ;
- `pipeline/socle_lecture.py` : ce que les modules de lecture partagent (journal, préambule de `lire`, requêtes,
  date et heure, Séance, point et document à la forme d'OpenParlData) ;
- `pipeline/pages_html.py` : analyse du HTML, partagée par les modules de lecture ;
- `pipeline/sonde_sites.py` : sonde des sites communaux, la même pour toutes les plateformes.

**Scripts lancés à la main** :

- `pipeline/preparation_sources.py` : remesure les sites d'une plateforme pour écrire les sources communales de
  `sources.json` ;
- `pipeline/mesure_sites.py` : ce que les modules de lecture partagent pour cette mesure ;
- `pipeline/echantillon_sites.py`, `pipeline/echantillon_openparldata.py` : réenregistrent les échantillons réels
  des tests (`pipeline/tests/`).

**Schéma commun** : `pipeline/schema.py`, les modèles Pydantic de `sources.json` et des fichiers du dépôt de données
(ADR 0013).

## Lancer en local

Prérequis : Node 24+, pnpm 11+ (`engines` de `web/package.json` : une autre version fait échouer l'installation ;
pnpm passe de lui-même à la version de `packageManager`). [uv](https://docs.astral.sh/uv/) seulement pour régénérer
les communes ou le schéma commun, et pour le cron et les tests du pipeline.

```bash
cd web && pnpm install && pnpm dev
```

Tests du site (Vitest, sans navigateur ni appel au canton) :

```bash
cd web && pnpm test
```

Tests du pipeline (pytest, sans réseau). La pile géographique (geopandas, pyproj, shapely) est dans le groupe de
dépendances `geo`, que ni le cron ni `uv sync` n'installent : sans lui, les tests de la préparation des communes ne
sont pas collectés (l'en-tête de pytest le dit). `--group geo` l'installe et les lance tous :

```bash
(cd pipeline && uv run pytest)              # sans la pile géographique, comme le cron
(cd pipeline && uv run --group geo pytest)  # toute la suite
```

Préparation des communes, relancée à chaque fusion, avec le groupe `geo` : limites, hôtels de ville (lus dans
`pipeline/hotels-de-ville.csv`), cadre de la partie terrestre et anciens noms (répertoire historisé de l'OFS). Elle
échoue si un hôtel de ville du CSV tombe hors de la partie terrestre de sa commune, et place une commune absente du
CSV en repli avec un avertissement. Elle télécharge environ 450 Mo dans `data/cache/` la première fois.

```bash
cd pipeline && uv run --group geo python communes.py
```

Hôtels de ville, seulement pour une nouvelle commune : l'outil d'initialisation réécrit `pipeline/hotels-de-ville.csv`
(qui fait foi ; les lignes `manuel` n'y bougent jamais) et la liste des cas à revoir,
`pipeline/hotels-de-ville-a-revoir.csv`. Il télécharge environ 500 Mo dans `data/cache/hotels-de-ville/`.

```bash
cd pipeline && uv run --group geo python hotels_de_ville.py
```

## Sources et schéma commun

Chaque source est déclarée une seule fois, dans `sources.json` à la racine ; toutes les attributions affichées en
viennent. La construction du site échoue si le fichier ne suit pas le schéma ou cite un n° OFS qui n'est pas une
commune actuelle.

Le schéma commun (ADR 0013) s'écrit seulement dans les modèles Pydantic de `pipeline/schema.py`. On en tire le JSON
Schema (`schema/`) puis les types du site (`web/src/lib/schema.ts`), tous deux versionnés. Après une modification
des modèles :

```bash
pnpm --dir web schema          # régénère schema/ et web/src/lib/schema.ts (uv et pnpm requis)
cd pipeline && uv run pytest   # tests du pipeline
```

## Cron et dépôt de données

Le cron (ADR 0005 et 0014) envoie une sonde à chaque source de `sources.json` qui a un bloc `sonde`, puis écrit
`etat-sources.json` et `schema/` dans le dépôt de données `vigie-vaud-donnees`, lit les Incidents (`incidents.json`),
committe et pousse. En local, on le
lance contre un clone de ce dépôt ; `--sans-push` écrit l'état et committe sans pousser, et affiche les issues
`panne-source` qu'il ouvrirait ou fermerait au lieu de toucher à GitHub :

```bash
cd pipeline && uv run python cron.py --depot ../../vigie-vaud-donnees --sans-push
```

Le site lit `etat-sources.json` et les fichiers des conseils sur les Pages du dépôt de données (`donnees` dans
`config.json`). Pour qu'il lise plutôt ce clone local, par exemple sur la page `/couverture`, on le désigne au
serveur de développement :

```bash
cd web && DONNEES_LOCALES=../../vigie-vaud-donnees pnpm dev
```

Le déclencheur `pipeline/depot-donnees/.github/workflows/cron.yml` se pose tel quel dans le dépôt de données : il
appelle le workflow réutilisable `.github/workflows/cron.yml` (planifié toutes les 30 minutes, lancé en pratique 5 à
8 fois par jour par GitHub, voir l'ADR-0014), qui fait le passage puis publie le dépôt de données sur Pages, avec son
seul `GITHUB_TOKEN`. Ce jeton sert aussi aux issues `panne-source` : une issue « Panne : <nom de la source> » s'ouvre
quand la source passe en panne (sauf si elle est déjà ouverte), puis est commentée et fermée à son retour. Une erreur
de l'API des issues ne fait pas échouer le passage : l'état est publié quand même, et le passage suivant ouvre ou
ferme ce qui a manqué.

Le même passage importe les conseils (ADR 0015) : chacun une fois par jour, au premier passage après 7 h à Lausanne,
depuis la veille de son dernier import réussi (`conseils/import.json` ; ce jour de recouvrement relit des éléments déjà
importés ; les sites des communes, eux, sont relus par leurs pages de liste), et de nouveau au passage suivant si
l'import a échoué. Quand aucun import d'un conseil n'a réussi depuis plus de 24 h (ou dès le premier échec d'un conseil
qui n'a jamais été importé), une issue `import-conseils` « Import en échec : <nom de la source> » s'ouvre, puis est
commentée et fermée au premier import réussi ; la source n'est pas mise en panne pour autant, seules les sondes en
décident. Le rattrapage de tout l'historique d'OpenParlData suit le même chemin avec `--rattrapage`, sans toucher aux
sites des communes ; le rattrapage ciblé des sites communaux, avec `--rattrapage-cible` suivi d'une plateforme (`i-web`)
ou du n° OFS d'une commune scrapée, rouvre toutes leurs pages, sans plafond de requêtes, au même débit, sans relire
OpenParlData ni les autres communes, et note son heure dans `conseils/import.json` (`rattrapages`). En local sans rien
pousser :

```bash
(cd pipeline && uv run python cron.py --depot ../../vigie-vaud-donnees --sans-push --rattrapage)
(cd pipeline && uv run python cron.py --depot ../../vigie-vaud-donnees --sans-push --rattrapage-cible i-web)
```

ou dans le dépôt de données, par un lancement manuel du workflow « Cron » avec la case `rattrapage` cochée ou le
champ `rattrapage_cible` rempli. Rattrapages et passages ordinaires partagent le même groupe `concurrency` : ils ne
tournent jamais en même temps, et chacun part de la tête du dépôt de données au moment où il démarre. Le groupe est une file d'attente (`queue: max`) : un rattrapage lancé pendant un
passage attend sa fin, puis démarre, sans être remplacé par le passage planifié suivant (à :17 ou :47) ; on peut
donc le lancer à toute heure. Une fois lancé, c'est lui qui retient les passages planifiés, qui tournent ensuite
l'un après l'autre.

Les sites des communes sont lus par la **machine de lecture**, un ordinateur du projet en Suisse, parce que plusieurs
ne répondent pas aux machines de GitHub (ADR 0023). Elle les sonde et les importe avec le même code et pousse son
résultat, `etat-sites.json` compris, dans le dépôt de données. Dès que ce fichier existe, le passage du cron ne lit plus
aucun site : il publie ce que la machine a écrit, tient les issues et ouvre « Lecture des sites arrêtée » après 24 h sans
lecture. Le rattrapage ciblé se lance alors sur la machine (voir
[`docs/machine-de-lecture.md`](docs/machine-de-lecture.md)). Tant que ce fichier manque, le cron lit les sites lui-même,
comme décrit ici. En local, une lecture contre un clone du dépôt de données envoie de vraies requêtes aux sites, et ne
doit jamais tourner en même temps que la machine :

```bash
cd pipeline && uv run python machine_lecture.py --depot ../../vigie-vaud-donnees --sans-push
```

Le passage committe et pousse après chaque phase : les sondes, puis les Incidents, puis l'import d'OpenParlData, puis
celui des sites des communes (lus ensemble, un fil par réseau) ou, dès que la machine de lecture les lit, la publication
de ce qu'elle a écrit, enfin, s'il y en a de nouveaux, les réseaux bloqués. Une phase qui n'a rien changé ne committe rien. Le job a 51 minutes
(6 h pour un rattrapage), dont jusqu'à 16 pour la publication sur Pages ; l'étape du passage a duré jusqu'à
35 minutes du 15 octobre au 13 novembre 2026, avant ce découpage, soit 15 minutes de marge quand Pages publie en
quelques secondes et presque rien quand ses deux essais vont jusqu'à leur délai. Un passage qui dépasse son délai ne
perd donc que la phase en cours : les phases déjà poussées restent dans le dépôt de données, et Pages les publie au passage suivant.

Les fichiers de lecture (`conseils/index.json`, les listes par conseil et par commune) se reconstruisent
seuls depuis l'archive, sans aucune requête à OpenParlData, après un changement de leur forme ou une réécriture à la
main de l'archive (ADR 0017) :

```bash
cd pipeline && uv run python conseils.py --depot ../../vigie-vaud-donnees --reconstruire
```

### Branche cron

Le cron ne tourne jamais au code de `main`, mais au bout de la branche `cron`. Le déclencheur appelle
`cron.yml@cron`, et le workflow réutilisable clone le code du cron au commit de ce même appel (`job.workflow_sha`) :
le déclencheur est le seul endroit qui nomme la référence.

**Comment `cron` avance.** Le dernier job de `ci.yml`, `avancer-cron`, ne tourne que sur un push vers `main`. Une fois
verts les jobs du site, du schéma et du pipeline, il pousse le commit contrôlé vers `cron`, sans force. Une fusion
dont la CI échoue n'atteint donc pas le cron : `cron` reste au dernier commit vert. Sans force, la branche ne fait
qu'avancer : une CI plus ancienne qui finit après une plus récente voit son push refusé, et le job le note dans son
journal sans échouer. Tout autre refus le fait échouer. Le job pousse avec la clé de déploiement `CRON_CLE`, en
écriture, et non avec le `GITHUB_TOKEN` : GitHub refuse à ce jeton toute avancée d'une branche qui fait entrer un
changement sous `.github/workflows/`, comme chaque mise à jour d'action par Dependabot.

**Revenir en arrière**, quand un commit vert casse quand même le cron :

1. repousser `cron` de force au dernier commit sain :

   ```bash
   git push --force origin <sha>:refs/heads/cron
   ```

2. annuler le commit fautif sur `main` (revert). La CI verte du revert fait de nouveau avancer `cron`, à un commit
   qui ne contient plus la faute.

**Le revert d'abord.** Après un retour en arrière, le revert est fusionné dans `main` avant toute autre PR, celles de
Dependabot comprises, et aucune CI de `main` n'est relancée d'ici là. La CI verte de n'importe quel commit qui
contient encore le commit fautif ferait avancer `cron` jusqu'à lui. Il n'y a pas d'interrupteur de gel : cette règle
en tient lieu.

**Mise en place**, une seule fois et à la main, dans l'ordre :

1. créer la clé de déploiement, sans phrase de passe, hors du dépôt :

   ```bash
   ssh-keygen -t ed25519 -N '' -C avancer-cron -f cron_cle
   ```

   ajouter `cron_cle.pub` aux clés de déploiement du dépôt principal (Settings → Deploy keys, « Allow write
   access »), puis le contenu de `cron_cle` au secret Actions `CRON_CLE` du même dépôt, et effacer les deux fichiers ;
2. fusionner dans `main` la PR qui introduit `avancer-cron` ;
3. attendre la CI verte de ce commit sur `main`, qui crée `cron` (`git ls-remote origin cron` la montre) ;
4. copier le déclencheur `pipeline/depot-donnees/.github/workflows/cron.yml` (`cron.yml@cron`) dans le dépôt de
   données et le pousser.

Entre la fusion et la copie, l'ancien déclencheur (`cron.yml@main`) continue de tourner : le workflow clone le code
au commit de son appel, ici `main`, comme avant.

## Configuration

Les adresses du dépôt, du courriel de contact, du site public et des Pages du dépôt de données sont écrites une
seule fois, dans `config.json` à la racine. Le site les lit par `web/src/lib/config.ts`.

## Contrôles et publication

Le workflow `ci.yml` se lance sur chaque PR et sur chaque push vers `main` : `svelte-check`, le linter du site
(ESLint), les tests du site (Vitest), la construction (qui valide `sources.json`), la vérification qu'aucune donnée
CAMAC ni DGMR n'est dans le site construit, les scénarios dans un navigateur (Playwright), la régénération du schéma
commun (qui doit ne rien changer), le linter du pipeline (ruff) et ses tests (pytest). Sur un push vers `main`
seulement, un dernier job (`avancer-cron`) avance la branche `cron` au commit contrôlé quand tout est vert (voir
[Branche cron](#branche-cron)).

Les scénarios Playwright (`web/e2e/`) tournent sur bureau et en vue téléphone contre le site construit, avec des
services factices : toute requête qui quitterait la machine fait échouer le scénario.

```bash
cd web && pnpm test:e2e   # construit le site puis lance Playwright (une fois : pnpm exec playwright install chromium)
```

`svelte-check` vérifie les types du site, de ses tests et de ses scripts (`web/scripts/`), et signale les variables
et paramètres inutilisés. ESLint tourne sans formateur, avec les configurations recommandées d'ESLint, de
typescript-eslint et d'eslint-plugin-svelte. Les constats présents à son ajout sont gelés fichier par fichier dans
`ETAT_DE_REFERENCE` de `web/eslint.config.js` : tout nouveau constat fait échouer la CI. On le réduit comme celui de
ruff, en retirant une règle d'un fichier puis en corrigeant ce qu'ESLint signale ; on n'y ajoute rien pour du code
nouveau.

```bash
cd web && pnpm check   # types (svelte-check)
cd web && pnpm lint    # linter du site
```

ruff tourne sans formateur, avec ses règles par défaut plus E4, E7 et E9. Les constats présents à son ajout sont
gelés fichier par fichier dans `[tool.ruff.lint.per-file-ignores]` de `pipeline/pyproject.toml` : tout nouveau
constat fait échouer la CI. On réduit cet état de référence en retirant une règle d'un fichier puis en corrigeant ce
que ruff signale ; on n'y ajoute rien pour du code nouveau.

```bash
cd pipeline && uv run ruff check   # linter du pipeline
```

Le workflow `publier.yml` se lance à la main. Il lance `svelte-check` et les tests du site, et s'arrête avant tout
déploiement si l'un échoue. Il construit ensuite le site, sans aucune donnée CAMAC ni DGMR, et le publie sur GitHub
Pages si la variable `PUBLIER` vaut `true`. Variables : `BASE_PATH` (ex. `/vigie-vaud` sans domaine propre),
`GOATCOUNTER` (facultatif).

## Exploitation et marches à suivre

Ce qu'il faut savoir pour faire tourner le projet, une ligne par sujet, avec un renvoi à sa marche à suivre quand
elle est écrite :

- Retrait d'un nom à la demande d'une personne : [`docs/retrait.md`](docs/retrait.md).
- Machine de lecture, installer, vérifier, arrêter, retirer, et que faire quand l'issue « Lecture des sites arrêtée »
  s'ouvre : [`docs/machine-de-lecture.md`](docs/machine-de-lecture.md).
- Unités de `pipeline/machine/` changées : elles n'agissent qu'une fois recopiées sur la machine de lecture (même
  document, « Au quotidien ») ; le lanceur et le pipeline, eux, suivent la branche `cron`.
- Fusion de communes : [`docs/fusions-de-communes.md`](docs/fusions-de-communes.md), liste de contrôle à suivre dans l'ordre.
- Pile géographique (groupe `geo`) : seuls `pipeline/communes.py` et `pipeline/hotels_de_ville.py` en ont besoin,
  lancés avec `uv run --group geo` ; le cron s'installe sans elle (`uv sync --no-dev`), à chaque passage.
- Déclencheur du cron changé dans `pipeline/depot-donnees/.github/workflows/cron.yml` (ex. la file d'attente des
  rattrapages) : il n'agit qu'une fois recopié dans `.github/workflows/cron.yml` du dépôt de données et poussé, après
  la fusion dans `main` et une fois `cron` avancée à ce commit.
- Fusion qui casse le cron malgré une CI verte : [Branche cron](#branche-cron), retour en arrière puis revert, fusionné
  avant toute autre PR.

## Données et licence

Le code est sous licence AGPL-3.0 (fichier [`LICENSE`](LICENSE)). Les données restent sous les conditions de leur
source : chaque attribution est déclarée dans `sources.json` et affichée par le site, et
[`docs/sources.md`](docs/sources.md) en tient l'inventaire.

- **Permis** : Géodonnées Etat de Vaud, couche « Demandes de permis de construire (enquête publique) » de la CAMAC
  ([fiche viageo](https://viageo.ch/md/cb71405f-13f6-421b-b2ee-3ca76efbd56d)). Ces données sont dépourvues de foi
  publique : seule la Feuille des avis officiels (FAO) fait foi.
- **Routes** : Géodonnées Etat de Vaud, restrictions de circulation de la DGMR.
- **Conseils** : OpenParlData (CC BY 4.0) et les sites des communes, dont le robot ne reprend que les métadonnées
  et les liens des actes officiels (ADR 0006).
- **Communes et hôtels de ville** : swisstopo (limites, lacs, adresses de bâtiments, fond de carte et recherche
  d'adresses), annuaire de l'Union des communes vaudoises, répertoire historisé des communes de l'OFS.

L'utilisation des géodonnées de l'État de Vaud est régie par la norme
[DCG 8401](https://www.vd.ch/fileadmin/user_upload/dinf/8000/8401.pdf), qui interdit la rediffusion à des tiers sans
autorisation de la Direction du cadastre et de la géoinformation. Vigie Vaud ne rediffuse ni les Permis ni les
Routes : il ne fait qu'orienter le navigateur du visiteur vers le service public du canton, dont il met en forme les
réponses.
