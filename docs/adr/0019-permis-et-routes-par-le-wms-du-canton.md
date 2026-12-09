# Permis et Routes passent par le WMS du canton, son API REST étant fermée

Le 30 novembre 2026, entre 02 h 14 et 11 h 48 UTC, le serveur ArcGIS du canton (`www.ogc.vd.ch`) a fermé l'API REST
de son MapServer `OGC/wmsVD`, dont le site lisait les permis (`/MapServer/537/query`) et les restrictions de
circulation (`/596/query`, `/595/query`). Les sondes du cron mettent les deux sources en panne depuis ce passage,
avec le motif `HTTP 404`, et le site les dit indisponibles.

Ce n'est pas une panne passagère, mais une fermeture. Mesures du 9 décembre 2026 :

- le serveur passe en ArcGIS 11.5, fédéré au portail `portailsig.map.vd.ch`, avec une sécurité par jeton
  (`/public/rest/info`) ;
- le dossier `OGC` liste toujours le service `wmsVD`, mais `/MapServer`, `/MapServer/537`, `/layers`, `/identify` et
  `/find` répondent 404, et `/export` 403 : le filtre est posé devant le service, pas dans ArcGIS ;
- les autres dossiers (`GeoThemes`, `Hosted`…) exigent un jeton ; le portail ne publie aucune couche des permis ni
  des restrictions ;
- le WMS du même service (`/public/services/OGC/wmsVD/MapServer/WMSServer`) répond toujours, sans jeton, avec un CORS
  qui renvoie l'origine reçue. C'est le géoservice que la fiche viageo de la donnée publie.

Le site lit donc les deux sources sur ce WMS, toujours depuis le navigateur du visiteur (ADR-0004, norme
DCG 8401) :

- **`GetFeatureInfo` d'un seul pixel.** Le pixel (`WIDTH=HEIGHT=1`) couvre tout le canton, ou l'emprise voulue. Le
  serveur touche les entités à 3,5 fois le côté du pixel de son centre (le plus grand côté d'un pixel non carré) : le
  pixel d'une emprise est carré, de côté le tiers de sa demi-largeur, et le site garde ensuite ce qui est dans
  l'emprise. L'échelle limite de la couche (1:9 449) ne s'applique pas à `GetFeatureInfo`.
- **Filtre `layerDefs`.** Le paramètre `layerDefs={"<couche>":"<clause>"}` filtre côté serveur, sur les noms de
  champs (`NO_CAMAC IN (…)`, `SUBSTRING(DATE_ENQUETE FROM 10 FOR 4) = '2025'`, `DATE_DEBUT >= DATE '…'`). Une clause
  que le serveur refuse rend une réponse vide, sans erreur.
- **Format `application/vnd.esri.wms_raw_xml`.** C'est le seul format qui porte la géométrie (point, ou polyligne en
  chemins), dans le CRS demandé (`CRS:84`, longitude d'abord). Les champs y sont sous leur alias (« N° CAMAC »,
  « Statut demande », « Date de début ») et une valeur vide s'écrit « Null » ; le site les rend à leurs noms. Les
  dates de la DGMR y sont du texte (« 14.12.2026 07:00:00 ») : le site les remet en millisecondes, composantes codées
  comme de l'UTC, comme l'API REST les rendait.
- **Plafond de 2000, sans pagination.** Une réponse compte au plus 2000 entités, sans ordre ni décalage. Une
  réponse pleine est écartée, et son intervalle d'`OBJECTID` coupé en deux à la médiane des `OBJECTID` reçus,
  jusqu'à ce qu'aucune réponse gardée ne soit pleine : aucune liste n'est tronquée en silence.
- **Les couches du WMS** : `vd.demande_permis_construire` (Permis), `vd.circulation_restriction_actuelle` et
  `vd.circulation_restriction_future` (Routes, en cours et à venir). Les sondes de `sources.json` y lisent une entité
  en GeoJSON (`application/geo+json`, champs sous leurs alias dans `properties`), que le cron sait déjà lire.
- **Une clause refusée ne passe pas pour une liste vide.** Les sondes filtrent sur les noms de champs que le site
  emploie (`ETAT`, `DATE_ENQUETE`, `NO_CAMAC`, `DATE_DEBUT`) : un champ renommé rend leur réponse vide, et la source
  passe en panne. Côté site, des dossiers en cours vides sont un échec de lecture (la source devient
  « indisponible »), puisque le canton en compte toujours des centaines.

Les noms des deux sources dans `sources.json` (« Permis CAMAC (MapServer/537) », « Restrictions de circulation DGMR
(MapServer/596 et 595) ») ne changent pas dans ce changement : le cron retrouve l'issue `panne-source` ouverte par
son titre, qui les contient, et doit pouvoir la fermer au retour des sources.

## Conséquences

- Les dossiers en cours (environ 2500) arrivent en trois requêtes ; une année d'historique (environ 3600 dossiers)
  en trois à cinq. Le WMS rend tous les champs, description comprise : un point de l'historique pèse plus qu'avec
  `outFields`, et les chiffres d'une grande commune (Lausanne) chargent plusieurs mégaoctets compressés.
- Le site ne peut plus compter sans charger (`returnCountOnly`) ni choisir ses champs.
- La tolérance de 3,5 pixels et le plafond de 2000 sont des réglages du serveur, mesurés, pas documentés. Si le
  plafond baissait, une réponse pleine passerait pour complète ; si la tolérance baissait, les chiffres d'une commune
  perdraient ses bords. Les sondes ne le voient pas : à remesurer si les nombres changent sans raison.
- Si le canton fermait aussi le WMS, il ne resterait que le portail à jeton ou une demande d'accès à la DCG.

## Considered Options

- **Un jeton du portail SIG** : le guichet `geo.vd.ch` en obtient un pour ses visiteurs, mais s'en servir
  contournerait un contrôle d'accès que le canton vient de poser.
- **Les images du WMS (`GetMap`) en SVG**, avec les n° CAMAC en étiquettes par SLD : les positions sont exactes, mais
  l'étiquetage écarte les étiquettes qui se chevauchent (25 étiquettes pour 38 points dans 200 m de Lausanne) et
  `GetMap` s'arrête au 1:9 449.
- **Le cron, qui copierait les données dans le dépôt de données** : interdit par la norme DCG 8401 (ADR-0004).
- **Attendre la réouverture** : rien n'indique qu'elle viendra, et les deux couches sont tombées depuis neuf jours.
