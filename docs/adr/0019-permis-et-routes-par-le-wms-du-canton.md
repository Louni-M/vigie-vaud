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
  serveur touche les entités à 3 fois le côté du pixel de son coin nord-ouest, dans les quatre directions (le plus
  grand côté d'un pixel non carré). Le pixel d'une emprise est donc carré, de côté le cinquième de sa plus grande
  dimension, coin nord-ouest au centre de l'emprise : la zone touchée s'étend à 0,6 fois cette dimension de part et
  d'autre du centre, et le site garde ensuite ce qui est dans l'emprise. Une première mesure, qui lisait 3,5 côtés
  depuis le centre, tronquait le douzième est et sud des communes (Ollon perdait deux dossiers) ; la portée a été
  remesurée par rapport au coin (de −2,99 à +2,99 côtés en x, de −2,90 à +2,81 en y). L'échelle limite de la couche
  (1:9 449) ne s'applique pas à `GetFeatureInfo`.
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
  jusqu'à ce qu'aucune réponse gardée ne soit pleine : aucune liste n'est tronquée en silence, tant que le plafond
  reste à 2000. La sonde CAMAC du cron demande 2000 dossiers (`au_moins`) : si le serveur en rend moins, le plafond
  a baissé et la source passe en panne.
- **Les couches du WMS** : `vd.demande_permis_construire` (Permis), `vd.circulation_restriction_actuelle` et
  `vd.circulation_restriction_future` (Routes, en cours et à venir). Les sondes de `sources.json` lisent les deux
  premières en GeoJSON (`application/geo+json`, champs sous leurs alias dans `properties`), que le cron sait déjà lire :
  2000 dossiers pour la CAMAC (ci-dessus), une seule restriction pour la DGMR.
- **Une clause refusée ne passe pas pour une liste vide.** Les sondes filtrent sur les noms de champs que le site
  emploie (`ETAT`, `DATE_ENQUETE`, `NO_CAMAC`, `DATE_DEBUT`) : un champ renommé rend leur réponse vide, et la source
  passe en panne. Côté site, des dossiers en cours vides sont un échec de lecture (la source devient
  « indisponible »), puisque le canton en compte toujours des centaines ; de même les chiffres d'une commune, y compris
  quand la réponse n'a que des dossiers voisins pris dans sa marge, et une année passée de l'historique. Une réponse ainsi refusée ne reste pas dans le cache de la visite : « Réessayer »
  interroge de nouveau le canton. Les restrictions et les chiffres d'une commune demandent `1=1`, une clause que le
  serveur ne peut pas refuser.
- **Une valeur absente n'est pas remplacée.** Un dossier sans n° CAMAC ou sans position est sauté : il aurait le n° 0,
  ou la commune la plus proche du point (0, 0). Une position
  ne se lit que si ses deux composantes sont des nombres, dans une emprise large autour du canton (`api.ts`) ; un tracé
  de la DGMR dont un seul point ne se lit pas vaut un tracé absent, et la restriction est sautée : amputé, il serait
  faux. Une réponse dont aucun dossier ne se lit est un échec. Une fiche absente d'une réponse réussie est un fait : la
  liste le dit et ne la redemande pas. Une date
  d'enquête absente du calendrier (31 février) est laissée vide. Une date de la DGMR absente, écrite sous une autre
  forme ou absente du calendrier rejette la réponse : la DGMR remplit toujours les deux dates, et la restriction
  daterait sinon de 1970 ou d'un autre jour.
- **Toute lecture du canton compte pour l'état de la source**, fiches et années d'historique comprises. L'échec du
  fichier des limites des communes, que le site publie lui-même, se dit à part (« limites des communes non
  chargées ») : il n'est pas imputé au canton, et seule une
  lecture réussie de ce fichier le lève.
- **Les jours se comptent à Lausanne**, quel que soit le fuseau de l'appareil : échéance d'une enquête, et limite de
  trois ans des procédures en cours. Cette limite s'applique à la réponse gardée, au jour qu'il est : une procédure qui
  la passe pendant la visite quitte les dossiers en cours pour l'historique de sa commune, sans relecture.
  Les restrictions de la DGMR ne sont pas relues non plus : passé la date annoncée, le site dit « fin prévue passée » ou
  « début prévu passé », et n'en déduit ni la fin ni le début de la restriction.

Les noms des deux sources dans `sources.json` (« Permis CAMAC (MapServer/537) », « Restrictions de circulation DGMR
(MapServer/596 et 595) ») ne changent pas dans ce changement : le cron retrouve l'issue `panne-source` ouverte par
son titre, qui les contient, et doit pouvoir la fermer au retour des sources.

## Conséquences

- Les dossiers en cours (environ 2500) arrivent en trois requêtes ; une année d'historique (environ 3600 dossiers)
  en trois à sept. Le WMS rend tous les champs, description comprise : une réponse pleine pèse 4,4 Mo de XML (220 Ko
  compressés), et une réponse pleine est relue en deux moitiés. Les chiffres de Lausanne demandent une quarantaine
  de requêtes et environ 150 Mo de XML à lire dans le navigateur (9 à 11 s sur une bonne ligne, mesuré par la revue
  du 9 décembre 2026). Pistes si c'est trop lourd : découper d'avance par date ce qui dépasse 2000, lire les réponses
  hors du fil principal.
- Le site ne peut plus compter sans charger (`returnCountOnly`) ni choisir ses champs.
- La portée de 3 pixels et le plafond de 2000 sont des réglages du serveur, mesurés, pas documentés. Un plafond plus
  bas met la sonde CAMAC en panne ; une portée plus courte ferait perdre leurs bords aux chiffres d'une commune sans
  que rien ne le voie : à remesurer si les nombres changent sans raison.
- Les sondes lisent le GeoJSON de la couche des permis et de celle des restrictions en cours. Si le canton retirait
  le format `application/vnd.esri.wms_raw_xml` ou la couche des restrictions à venir, le site dirait la source
  indisponible, mais le cron n'ouvrirait pas d'issue.
- Les 6 requêtes simultanées au plus le sont par source : Permis et Routes ont chacune leur file.
- Si le canton fermait aussi le WMS, il ne resterait que le portail à jeton ou une demande d'accès à la DCG.

## Considered Options

- **Un jeton du portail SIG** : le guichet `geo.vd.ch` en obtient un pour ses visiteurs, mais s'en servir
  contournerait un contrôle d'accès que le canton vient de poser.
- **Les images du WMS (`GetMap`) en SVG**, avec les n° CAMAC en étiquettes par SLD : les positions sont exactes, mais
  l'étiquetage écarte les étiquettes qui se chevauchent (25 étiquettes pour 38 points dans 200 m de Lausanne) et
  `GetMap` s'arrête au 1:9 449.
- **Le cron, qui copierait les données dans le dépôt de données** : interdit par la norme DCG 8401 (ADR-0004).
- **Attendre la réouverture** : rien n'indique qu'elle viendra, et les deux couches sont tombées depuis neuf jours.
