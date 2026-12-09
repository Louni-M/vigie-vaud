# Sources de données

Inventaire des sources de Vigie Vaud : celles qu'on utilise, celles qu'on a écartées et celles qu'on n'a pas
trouvées. Les voies d'accès sont définies dans `GLOSSARY.md` et justifiées par l'ADR-0004.

Vérification du 13 octobre 2026 : appels `curl` avec un en-tête `Origin`, lecture de
`Access-Control-Allow-Origin`. Une source qui change se modifie ici. Permis et Routes remesurés le 9 décembre 2026,
après la fermeture de l'API REST du MapServer du canton (ADR 0019).

## Sources retenues

| Domaine | Source | Accès | Remarques |
|---|---|---|---|
| Permis | `www.ogc.vd.ch/public/services/OGC/wmsVD/MapServer/WMSServer`, couche `vd.demande_permis_construire` | Direct | `GetFeatureInfo` d'un pixel, filtré par `layerDefs`, en `application/vnd.esri.wms_raw_xml` (ADR 0019). L'API REST (`/rest/services/OGC/wmsVD/MapServer/537`) répond 404 depuis le 30 novembre 2026 |
| Parlement | `api.openparldata.ch/v1/` | Cron | CORS ouvert, mais passé par le cron pour le rattachement, l'archive et l'usage loyal (ADR-0015). CC BY 4.0, « Source: OpenParlData.ch ». Vaud : Grand Conseil (`body_key=VD`), Lausanne (`5586`), Yverdon (`5938`, séances seulement). Ni votes ni débats |
| Conseils communaux | Sites des communes sur i-web, Quicksite (avec le module Conseil de Montreux et Vevey), Webcommunes et COMMUNEapp | Cron | Scrapés à partir de J3 (ADR-0006, ADR-0010) : métadonnées et liens, actes officiels (art. 5 LDA). Une source par commune dans `sources.json`, qui fait foi. Duillier et Juriens séparent leurs préavis et leurs procès-verbaux en deux recherches `coreapi`, lues l'une après l'autre (remesurées le 9 novembre 2026). Vevey : la liste des Séances est sur le site de la Ville (`www.vevey.ch`, Drupal, hors Quicksite), les Séances sur le module Conseil (`conseil.vevey.ch`), dont le `robots.txt` interdit la recherche de documents (séances seulement) ; le recensement du 20 octobre 2026 (branche `research/sites-communaux`) est une mesure datée, non corrigée |
| Routes | Même WMS, couches `vd.circulation_restriction_actuelle` (en cours) et `vd.circulation_restriction_future` (à venir) | Direct | Restrictions de circulation DGMR. Remplacent les couches REST `596` et `595`, fermées le 30 novembre 2026 (ADR 0019) |
| Routes (autoroutes) | ASTRA DATEX II, `api.opentransportdata.swiss/TDP/…` | Worker | SOAP, clé, conditions OFROU |
| Trains | `data.sbb.ch/api/explore/v2.1/catalog/datasets/rail-traffic-information/records` | Direct | Perturbations, filtre Vaud par mots-clés |
| Trains | `transport.opendata.ch/v1/stationboard` | Direct | Départs et retards par gare, cache court |
| Trains (réseau) | `api.opentransportdata.swiss/la/gtfs-rt`, `/la/siri-sx` | Worker | Clé, 2 à 5 requêtes/min |
| Météo | `data.geo.admin.ch/ch.meteoschweiz.messwerte-*-10min/…_fr.json` | Direct | GeoJSON EPSG:2056, « Source: MeteoSwiss » |
| Météo | `api.open-meteo.com/v1/forecast?models=meteoswiss_icon_ch1` | Direct | CC BY 4.0, non commercial |
| Presse | 24 heures (`24heures.ch/rss.html`), Le Temps (`letemps.ch/suisse/vaud.rss`) | Cron | CORS ouvert, mais passés par le cron pour l'archive de 30 jours |
| Presse | RTS Vaud (`rts.ch/info/regions/vaud/?format=rss/news`), 20 minutes (`partner-feeds.20min.ch/rss/20minutes/suisse-romande`), Le Courrier (`lecourrier.ch/feed/`) | Cron | Sans CORS |
| Officiel | vd.ch : communiqués (`/actualites/communiques-de-presse-de-letat-de-vaud/flux.rss`), Grand Conseil (`/gc/flux.rss`) | Cron | Sans CORS |
| Incidents | Police cantonale (`vd.ch/djes/polcant/flux.rss`) | Cron | Lieu dans le titre, rattachement par commune |
| Radios | `stream.srg-ssr.ch/srgssr/{la-1ere,couleur3,espace-2,option-musique}/mp3/128` ; `*.ice.infomaniak.ch` (LFM, Rouge FM, One FM, Radio Lac, Radio Chablais) | Direct | HTTPS obligatoire. Éviter les URL SRG `/m/…`, qui redirigent vers du HTTP |
| Radios (zones) | geo.admin.ch `ch.bakom.versorgungsgebiet-ukw` | Préparé une fois | Libellés possiblement antérieurs aux concessions 2025, à recouper avec l'annexe 1 de l'ORTV (RS 784.401) |
| Anciennes communes | OFS, répertoire historisé des communes (`agvchapp.bfs.admin.ch/api/communes/mutations`, depuis 1960) | Préparé une fois | OGD. Lu par `pipeline/communes.py` : 101 anciennes communes vaudoises et 7 anciens noms, écrits avec la commune actuelle dans `web/static/communes.json` ; relancé à chaque fusion |
| Hôtels de ville | Annuaire de l'UCV (`ucv.ch/annuaire/recherche-par-localite`), adresse du siège de chaque commune | Préparé une fois | HTML sans licence de réutilisation : seuls les faits (une adresse par commune) sont repris, avec attribution. Lu une fois pour remplir `pipeline/hotels-de-ville.csv`, qui fait foi |
| Hôtels de ville (position) | swisstopo, Répertoire officiel des adresses de bâtiments (`data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/…`) | Préparé une fois | OGD, « © swisstopo ». Géocode les adresses de l'UCV par n° OFS (287 sur 300 sans retouche ; les 6 adresses sans rue et les 7 mal saisies relues à la main, ticket #26) ; OpenStreetMap `amenity=townhall` ne sert que de contrôle |
| Lacs | swissTLMRegio, couche `tlmregio_hydrography_lake` | Préparé une fois | OGD, « © swisstopo ». Soustraits des limites des communes pour la partie terrestre (cadrage et position approximative de l'hôtel de ville) |
| Accidents (historique) | geo.admin.ch `ch.astra.unfaelle-personenschaeden_alle` | Direct | Annuel, 2011–2025 |

## Sources écartées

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

- alertes météo officielles en données ouvertes (annoncées par MétéoSuisse pour fin 2026 au plus tôt) ;
- chantiers de la Ville de Lausanne ;
- API de qualité de l'air vaudoise ;
- journal régional vaudois en podcast.
