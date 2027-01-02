# Feuille de route (provisoire)

> Ce fichier est temporaire : il garde la planification jusqu'à sa migration vers GitHub, avec un milestone par
> jalon et une issue par élément. Il sera supprimé une fois cette migration faite. Le vocabulaire est défini dans
> `GLOSSARY.md`, les décisions dans `docs/adr/` et les sources dans `docs/sources.md`.

## Point de départ

Fait : l'étiquette `chantiers-hebergee` conserve l'ancienne version, qui hébergeait les données, et la branche
`prototype/live-api` a remplacé `main`. Chaque jalon a sa propre branche et sa propre PR.

## Interface visée (J0)

- **Écrans** : conçu d'abord pour le bureau ; sur téléphone, une vue plein écran à la fois : le panneau, la carte ou
  la fiche (ADR 0018).
- **Sommaire** à l'arrivée, dans un panneau posé sur la carte : une ligne par rubrique (Permis de construire, Routes,
  Conseils communaux, Grand Conseil, puis Trains, Incidents, Presse…), avec son nombre ; une ligne ouvre la
  liste de son sujet, et la carte ne dessine que lui.
- **Un marqueur « hôtel de ville » par commune** (position : voir `docs/sources.md`).
- Un clic sur ce marqueur ouvre la **fiche commune**, organisée en onglets, un par sujet : Permis de construire,
  Conseils communaux, Routes, puis Trains, Météo, Incidents, Presse, Radio. Météo n'a qu'un onglet, sans ligne au
  sommaire (ADR 0022). Elle remplace et étend `/commune/[slug]`.
- **Le Grand Conseil** a son propre marqueur, au Parlement vaudois (Cité, Lausanne).
- **Une légende de la carte** expliquait chaque marqueur visible, hôtels de ville compris ; elle est retirée
  (novembre 2026, ADR 0018).
- **État dans l'URL** : rubrique ouverte et commune ouverte. Le fil cantonal des premiers jalons est retiré
  (ADR 0018).
- **Transparence** :
  - une page **Couverture** (« Sources par commune ») liste les 300 communes avec l'état de chaque source (API, scrapé, non couvert, en
    panne depuis…) ;
  - les communes non couvertes sont grisées sur la carte ;
  - chaque couche porte un **badge de fraîcheur** (« consulté il y a 2 min · DGMR ») et l'attribution de sa source.

## Jalons

Chaque jalon est publiable seul. L'ordre suit les priorités : conseils, routes, conseils communaux, trains, presse,
météo, radios, accidents.

| Jalon | Contenu |
|---|---|
| **J0 Socle** | Renommage, licence, registre des couches, fiche commune à onglets (seulement ceux des couches présentes), hôtels de ville, dépôt de données et cron (qui surveille les sources pour la Couverture), page Couverture, badges de fraîcheur, permis migrés en couche, suppression du code de la version hébergée ; à la fin, dépôt rendu public sous le nom `vigie-vaud` et GitHub Pages activé. Décisions : carte [#1](https://github.com/Louni-M/vigie-vaud/issues/1) |
| **J1 Conseils** | OpenParlData (Grand Conseil, conseil communal de Lausanne, séances d'Yverdon) ; section « Au Grand Conseil » dans la fiche de chaque commune mentionnée ; fil cantonal (retiré depuis, ADR 0018) |
| **J2 Routes** | Restrictions de circulation DGMR en cours et à venir |
| **J3 Conseils communaux** | Scrapers des sites communaux pour couvrir le plus de communes possible dans la couche Conseils, plateforme par plateforme : i-web, Quicksite (avec Montreux et Vevey), Webcommunes et COMMUNEapp, publiés l'un après l'autre, en une étape de J3 par plateforme, chacune avec sa branche et sa PR (environ 80 communes et 230 000 habitants) ; une commune est couverte dès ses Séances. Décisions : carte « J3 Conseils communaux spécifié » ; spécification [#144](https://github.com/Louni-M/vigie-vaud/issues/144) |
| **J4 Trains** | Gares sur la carte (Didok, voie Préparée), départs et retards en direct au clic (transport.opendata.ch) : fait (PR #248). Reste le panneau des Perturbations : le flux des CFF (`rail-traffic-information`) est figé depuis le 17 novembre 2026, il attend une source vivante (SIRI-SX, Worker de la phase 2) |
| **J5 Presse et incidents** | Flux RSS via le cron ; couche « Incidents » tirée des communiqués de police et rattachée aux communes : faite (PR #252, ADR 0021). Reste la presse |
| **J6 Météo** | Un onglet Météo dans la fiche commune : le temps qu'il fait et la prévision des 24 prochaines heures, tirés du modèle ICON-CH1 de MétéoSuisse par Open-Meteo, à l'hôtel de ville, lus en direct (ADR 0022). Ni ligne au sommaire ni dessin sur la carte ; pas de mesures de stations (14 stations de température pour 300 communes) ni de prévision sur plusieurs jours. Pas d'avertissements officiels, toujours absents des données ouvertes : un lien vers la page des dangers de MétéoSuisse à la place |
| **J7 Radios** | Lecteur persistant, environ 8 stations choisies à la main, « Radios locales ici » par commune, raccourci vers le dernier journal RTS |

### Phase 2

- **Scrapers communaux, suite** : ce que J3 Conseils communaux ne couvre pas. Dans l'ordre :
  - les villes sur mesure : Nyon et Renens (même développement), Pully, Morges, Gland, La Tour-de-Peilz et Prilly,
    environ 120 000 habitants, presque toutes avec leurs Objets complets ;
  - puis imedia, OIOI web et WebForge, dont les pages rédigées à la main demandent des règles par commune ;
  - les objets d'Yverdon, qu'OpenParlData ne donne pas.
  - Ils produisent ce qu'OpenParlData appelle *affairs* et *meetings* :
    - les **séances**, avec leur date et leur ordre du jour ;
    - les **objets** (interpellations, motions, postulats, préavis, questions), avec type, titre, auteur·e, date
      et statut ;
    - le lien vers le PDF.
  - Chaque scraper est testé sur des pages HTML enregistrées.
  - Pannes, sondes et issues suivent les règles de J3 (ADR-0010) : seules les sondes décident d'une panne, et les
    issues s'ouvrent par plateforme.
  - Le format compatible avec OpenParlData permet de leur proposer ces scrapers (le contact est pris par Loulou).
- **Statuts et auteur·e·s des Objets communaux tirés des PDF** (règles fixes, OCR ou IA) : les scrapers de J3
  ne lisent que le HTML et les noms de fichiers.
- **Worker Cloudflare** :
  - bouchons et incidents autoroutiers (ASTRA DATEX II) ;
  - carte des retards du réseau (GTFS-RT).
  - Prérequis : un compte opentransportdata.swiss et l'acceptation des conditions de l'OFROU, à la charge de
    Loulou.
- **Accidentologie OFROU** : couche historique 2011–2025, filtrable par année, gravité et type.

### Backlog

- **Environnement** : niveaux du Léman et des rivières, danger d'incendie, pollen, avalanches.
- **Votations fédérales** : résultats par commune les dimanches de vote, via un relais. Licence à vérifier.
- **Feuille officielle suisse du commerce** : entreprises seulement, sans faillites ni poursuites de
  particuliers.
- **Un flux RSS par commune** généré par le cron, en remplacement des comptes et des alertes.
- **Résumés IA** et **mode dense**.
- **Recherche des restrictions de circulation par le nom de leurs travaux** : il faudrait charger les données
  au moment de chercher, alors que `chercher` reste synchrone. En J2, la commune suffit.
- **Nom de domaine** (par exemple `vigievaud.ch`), après J5, acheté par Loulou. En attendant, le site garde
  l'adresse GitHub Pages ouverte à la fin de J0.

## Actions de Loulou

- Machine de lecture (ADR 0023), après la fusion, dans l'ordre de [`docs/machine-de-lecture.md`](machine-de-lecture.md) :
  installer les unités et les deux clés, vérifier le bac à sable, lancer la première lecture l'après-midi, activer le
  minuteur. Puis recopier le déclencheur du cron dans le dépôt de données (ses commentaires ont changé).
  Après 14 jours où les communes i-web, Vevey et Montreux s'importent chaque jour : retirer de `pipeline/cron.py` la
  lecture des sites d'avant la bascule, `--rattrapage-cible` et l'entrée `rattrapage_cible` du déclencheur. Ensuite
  seulement, ajouter Webcommunes et COMMUNEapp.
- Permis et Routes (ADR 0019) : fusionnés sur `main` (PR #246), et les deux issues « Panne : … » du dépôt de données
  se sont fermées le 10 décembre 2026. Reste à vérifier que la page Sources par commune montre une réussite récente ;
  ensuite seulement, retirer « (MapServer/537) » et « (MapServer/596 et 595) »
  des noms des deux sources dans `sources.json`. Si les nombres de Permis changent sans raison, remesurer la portée
  du pixel (3 côtés) et le plafond (2000).
- Contacter OpenParlData au sujet des scrapers communaux.
- Créer le compte opentransportdata.swiss et accepter les conditions OFROU (phase 2).
- Acheter le nom de domaine (après J5).
