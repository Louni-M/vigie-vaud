# Sources de données

Inventaire des sources de Vigie Vaud : celles qu'on utilise, celles qu'on a retenues pour la suite, celles qu'on a
écartées et celles qu'on n'a pas trouvées. Les voies d'accès sont définies dans `GLOSSARY.md` et justifiées par
l'ADR-0004.

Vérification du 13 octobre 2026 : appels `curl` avec un en-tête `Origin`, lecture de
`Access-Control-Allow-Origin`. Une source qui change se modifie ici. Permis et Routes remesurés le 9 décembre 2026,
après la fermeture de l'API REST du MapServer du canton (ADR 0019).

## Sources en service

| Domaine | Source | Accès | Remarques |
|---|---|---|---|
| Permis | `www.ogc.vd.ch/public/services/OGC/wmsVD/MapServer/WMSServer`, couche `vd.demande_permis_construire` | Direct | `GetFeatureInfo` d'un pixel, filtré par `layerDefs`, en `application/vnd.esri.wms_raw_xml` (ADR 0019). L'API REST (`/rest/services/OGC/wmsVD/MapServer/537`) répond 404 depuis le 30 novembre 2026 |
| Parlement | `api.openparldata.ch/v1/` | Cron | CORS ouvert, mais passé par le cron pour le rattachement, l'archive et l'usage loyal (ADR-0015). Une relation vide y vaut `null`, et `meta.has_more` dit s'il reste une page ; `meta.total_records` compte tous les éléments de la requête filtrée, ou de la relation : sans `has_more`, ou avec moins d'éléments que le plus grand total annoncé, l'import est en échec (mesuré le 2 janvier 2027, ADR-0017). CC BY 4.0, « Source: OpenParlData.ch ». Vaud : Grand Conseil (`body_key=VD`), Lausanne (`5586`), Yverdon (`5938`, séances seulement). Ni votes ni débats |
| Conseils communaux | Sites des communes sur i-web et Quicksite (avec le module Conseil de Montreux et Vevey) | Cron | Scrapés à partir de J3 (ADR-0006, ADR-0010) : métadonnées et liens, actes officiels (art. 5 LDA). Lus par la machine de lecture, pas par GitHub Actions, auquel i-web et Vevey ne répondent plus de façon fiable depuis fin 2026 (ADR-0023). Une source par commune dans `sources.json`, qui fait foi. Duillier et Juriens séparent leurs préavis et leurs procès-verbaux en deux recherches `coreapi`, lues l'une après l'autre (remesurées le 9 novembre 2026). Vevey : la liste des Séances est sur le site de la Ville (`www.vevey.ch`, Drupal, hors Quicksite), les Séances sur le module Conseil (`conseil.vevey.ch`), dont le `robots.txt` interdit la recherche de documents (séances seulement) ; le recensement du 20 octobre 2026 (`docs/recherche/sites-communaux.md`) est une mesure datée, non corrigée |
| Routes | Même WMS, couches `vd.circulation_restriction_actuelle` (en cours) et `vd.circulation_restriction_future` (à venir) | Direct | Restrictions de circulation DGMR. Remplacent les couches REST `596` et `595`, fermées le 30 novembre 2026 (ADR 0019) |
| Trains (Gares) | Répertoire Didok, `data.sbb.ch/api/explore/v2.1/catalog/datasets/dienststellen-gemass-opentransportdataswiss` | Préparé une fois | Données ouvertes des CFF. Lu par `pipeline/gares.py` : points d'arrêt vaudois en service desservis par `TRAIN` ou `RACK_RAILWAY` (258 au 10 décembre 2026), écrits dans `web/static/gares.json` avec le n° OFS de leur commune ; relancé au changement d'horaire ; moins de 200 Gares lues, et rien n'est écrit |
| Trains (départs) | `transport.opendata.ch/v1/stationboard` | Direct | CORS ouvert, sans clé ni limite fixe par client (documentation de l'API, 10 décembre 2026), hébergé en Suisse, journal d'accès gardé 30 jours (page Privacy du service). Données d'opentransportdata.swiss : publication permise en citant la source. Une requête par Gare ouverte, puis une par minute tant qu'elle l'est. Le service ne rend que les départs dont l'heure **prévue** est à venir : un train en retard disparaît dès son heure prévue passée (Epesses, 10 décembre 2026, 17 h 12 +2 absent à 17 h 13). On demande donc le tableau depuis une heure plus tôt (`datetime`) et l'heure attendue décide ; `fields[]` réduit la réponse de 670 Ko à 21 Ko à Lausanne. `delay` vaut `null` sans temps réel (TPC, LEB au-delà de l'heure qui vient, CFF pour les départs lointains). Aucun champ ne marque un train supprimé (champs de la réponse relevés le 10 décembre 2026) ; le même soir, un IC 5 que search.ch donnait supprimé manquait au tableau. La fiche dit qu'elle ne signale pas les suppressions |
| Météo | `api.open-meteo.com/v1/forecast?models=meteoswiss_icon_ch1`, et l'heure du calcul dans `api.open-meteo.com/data/meteoswiss_icon_ch1/static/meta.json` (`last_run_initialisation_time`) | Direct | Prévision du modèle ICON-CH1 de MétéoSuisse, CC BY 4.0, « MétéoSuisse par Open-Meteo » ; un site sans abonnement ni publicité est un usage non commercial selon les conditions d'Open-Meteo (ADR 0002). CORS ouvert, sans clé ; limites de 600 appels par minute, 5 000 par heure et 10 000 par jour, par adresse IP. Exploité par OpenMeteo GmbH (Bürglen, Suisse), journaux gardés 90 jours, qui peuvent contenir les coordonnées demandées (conditions lues le 14 décembre 2026). Une lecture, deux requêtes, à l'ouverture de l'onglet Météo d'une commune, à la position de son hôtel de ville, puis une par quart d'heure tant qu'il l'est (ADR 0022). Mesuré le 14 décembre 2026 : un calcul revient toutes les 3 heures, disponible environ 2 heures après son début, et donne 32 à 33 heures de valeurs, puis `null` ; `current` porte le quart d'heure commencé et cumule ses précipitations sur 15 minutes, la série horaire cumule l'heure qui précède ; la réponse donne l'altitude du point (`elevation`) ; avec `timezone=Europe/Zurich`, un seul décalage vaut pour toute la série, ce qui fausse d'une heure les lignes situées de l'autre côté d'un changement d'heure (le site demande `timeformat=unixtime`) ; une erreur est un JSON `{"error": true, "reason": …}`. Deux réponses sur quatre ont mis plus de 40 s ce soir-là. Pas de Couverture ni de sonde : la source est non surveillée |
| Incidents | Police cantonale (`www.vd.ch/djes/polcant/flux.rss`) | Cron | Sans CORS (mesuré le 11 décembre 2026). Lu par `pipeline/incidents.py` à chaque passage du cron : titre, date, lien et communes nommées dans le titre (un communiqué qui pourrait nommer une personne n'est jamais écrit), sur 90 jours, dans `incidents.json` (ADR 0021). Le flux ne donne que ses 30 derniers communiqués (du 2 octobre au 11 décembre 2026 ce jour-là), sans pagination (`?page=1` répond 404) ; 16 sur 30 nommaient une commune. Les avis de disparition reconnus à leur lien ou à leurs tournures ne sont pas écrits ; un avis sans nom écrit autrement peut passer (limite acceptée par la propriétaire). Un communiqué retenu par la règle des noms se reprend par son `guid` (`docs/reprise-incident.md`). Archive publique des titres : `www.vd.ch/djes/polcant/communiques-de-presse?tx_solr[page]=N` (10 par page, 4101 au 11 décembre 2026), lue (pages 1 à 96, novembre 2020 à décembre 2026) pour nourrir les listes de la règle des noms et la mesurer. Pas de sonde à part : l'état de la source est celui de la lecture du flux |
| Anciennes communes | OFS, répertoire historisé des communes (`agvchapp.bfs.admin.ch/api/communes/mutations`, depuis 1960) | Préparé une fois | OGD. Lu par `pipeline/communes.py` : 101 anciennes communes vaudoises et 7 anciens noms, écrits avec la commune actuelle dans `web/static/communes.json` ; relancé à chaque fusion. La préparation signale tout nom perdu depuis l'index précédent, y compris celui d'une commune qui vient de fusionner |
| Hôtels de ville | Annuaire de l'UCV (`ucv.ch/annuaire/recherche-par-localite`), adresse du siège de chaque commune | Préparé une fois | HTML sans licence de réutilisation : seuls les faits (une adresse par commune) sont repris, avec attribution. Lu une fois pour remplir `pipeline/hotels-de-ville.csv`, qui fait foi |
| Hôtels de ville (position) | swisstopo, Répertoire officiel des adresses de bâtiments (`data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/…`) | Préparé une fois | OGD, « © swisstopo ». Géocode les adresses de l'UCV par n° OFS (287 sur 300 sans retouche ; les 6 adresses sans rue et les 7 mal saisies relues à la main, ticket #26) ; OpenStreetMap `amenity=townhall` ne sert que de contrôle |
| Lacs | swissTLMRegio, couche `tlmregio_hydrography_lake` | Préparé une fois | OGD, « © swisstopo ». Soustraits des limites des communes pour la partie terrestre (cadrage et position approximative de l'hôtel de ville) |
| Fond de carte | `vectortiles.geo.admin.ch` (carte de base) et `wmts.geo.admin.ch` (SWISSIMAGE, vue aérienne) | Direct | `swisstopo-fond`. OGD, « © swisstopo ». Le navigateur demande les tuiles de la zone affichée |
| Recherche d'adresses et de lieux | `api3.geo.admin.ch/rest/services/api/SearchServer` | Direct | `swisstopo-recherche`. OGD, « © swisstopo ». Reçoit le texte saisi dans la Recherche |
| Limites des communes | swissBOUNDARIES3D, édition de janvier (catalogue STAC de `data.geo.admin.ch`) | Préparé une fois | `swisstopo-limites`. OGD, « © swisstopo ». Lu par `pipeline/communes.py`, écrit dans `web/static/communes-limites.json` ; relancé à chaque fusion (`docs/fusions-de-communes.md`) |

## Sources retenues pour la suite

Choisies, mais lues par aucune couche à ce jour : elles attendent leur jalon ou la phase 2 (`docs/feuille-de-route.md`).

| Domaine | Source | Accès | Remarques |
|---|---|---|---|
| Conseils communaux | Sites des communes sur Webcommunes et COMMUNEapp | Cron | Étapes suivantes de J3 ; aucun lecteur écrit à ce jour |
| Routes (autoroutes) | ASTRA DATEX II, `api.opentransportdata.swiss/TDP/…` | Worker | SOAP, clé, conditions OFROU |
| Trains (réseau) | `api.opentransportdata.swiss/la/gtfs-rt`, `/la/siri-sx` | Worker | Clé, 2 à 5 requêtes/min |
| Presse | 24 heures (`24heures.ch/rss.html`), Le Temps (`letemps.ch/suisse/vaud.rss`) | Cron | CORS ouvert, mais passés par le cron pour l'archive de 30 jours |
| Presse | RTS Vaud (`rts.ch/info/regions/vaud/?format=rss/news`), 20 minutes (`partner-feeds.20min.ch/rss/20minutes/suisse-romande`), Le Courrier (`lecourrier.ch/feed/`) | Cron | Sans CORS |
| Officiel | vd.ch : communiqués (`/actualites/communiques-de-presse-de-letat-de-vaud/flux.rss`), Grand Conseil (`/gc/flux.rss`) | Cron | Sans CORS |
| Radios | `stream.srg-ssr.ch/srgssr/{la-1ere,couleur3,espace-2,option-musique}/mp3/128` ; `*.ice.infomaniak.ch` (LFM, Rouge FM, One FM, Radio Lac, Radio Chablais) | Direct | HTTPS obligatoire. Éviter les URL SRG `/m/…`, qui redirigent vers du HTTP |
| Radios (zones) | geo.admin.ch `ch.bakom.versorgungsgebiet-ukw` | Préparé une fois | Libellés possiblement antérieurs aux concessions 2025, à recouper avec l'annexe 1 de l'ORTV (RS 784.401) |
| Accidents (historique) | geo.admin.ch `ch.astra.unfaelle-personenschaeden_alle` | Direct | Annuel, 2011–2025 |

## Sources écartées

- **Mesures des stations de MétéoSuisse** (`data.geo.admin.ch/ch.meteoschweiz.messwerte-*-10min/…_fr.json`,
  GeoJSON EPSG:2056, « Source: MeteoSwiss ») : 14 stations de température dans le canton (19 pour les
  précipitations), donc une mesure souvent prise à plusieurs kilomètres de la commune, parfois à une autre altitude.
  La couche Météo montre la prévision du modèle à l'hôtel de ville, « maintenant » compris (ADR 0022, 14 décembre
  2026).
- **Perturbations CFF** (`data.sbb.ch … rail-traffic-information`) : figé depuis le 17 novembre 2026 (dernier
  enregistrement et `data_processed` ce jour-là, alors que le jeu se dit mis à jour toutes les 5 minutes), textes en
  anglais seulement. Les Perturbations attendent une source vivante ; SIRI-SX passe par le Worker (phase 2).
- **Tableau des départs de search.ch** (`search.ch/timetable/api/stationboard.json`) : garde les trains en retard,
  mais limité à 10 080 tableaux par jour (transport.opendata.ch n'a pas de limite fixe) et conditions d'usage non
  lues ; transport.opendata.ch, avec sa fenêtre d'une heure, suffit (10 décembre 2026).
- **FAO Vaud** : payante, sans API.
- **La Région** : flux figé depuis juillet 2025.
- **Lausanne Cités** : flux vide.
- **La Côte** : aucun flux.
- **Keystone-ATS** : payant.
- **Google News** : conditions d'utilisation floues, une requête par commune.
- **Bluesky de la police VD** : inactif depuis août 2025.
- **Alertswiss** : endpoint non officiel.
- **radio-browser.info** : attribution régionale peu fiable.
- **API REST du MapServer du canton** (`www.ogc.vd.ch/public/rest/services/OGC/wmsVD/MapServer`) : fermée le
  30 novembre 2026 (404, `/export` 403), remplacée par le WMS du même service (ADR 0019).
- **Portail SIG du canton** (`portailsig.map.vd.ch`), dossiers `GeoThemes`, `Hosted` : jeton exigé, aucune couche
  publique des permis ni des restrictions (9 décembre 2026).

## Introuvables au 13 octobre 2026

- alertes météo officielles en données ouvertes : toujours absentes au 14 décembre 2026 (aucune collection sur
  `data.geo.admin.ch`), et la feuille de route open data de MétéoSuisse d'octobre 2026 à mars 2027
  (`opendatadocs.meteoswiss.ch/general/roadmap`) ne les annonce plus. L'onglet Météo renvoie à la page des dangers
  de MétéoSuisse ;
- chantiers de la Ville de Lausanne ;
- API de qualité de l'air vaudoise ;
- journal régional vaudois en podcast.
