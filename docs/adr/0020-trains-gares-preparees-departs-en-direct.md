# Trains : Gares préparées depuis Didok, départs lus en direct sur transport.opendata.ch

La couche Trains montre les Gares du canton et, pour la Gare ouverte, ses prochains départs avec leur retard. Les
Perturbations, prévues au jalon J4, en sont sorties : le jeu `rail-traffic-information` de data.sbb.ch est figé
depuis le 17 novembre 2026 (dernier enregistrement et `data_processed` ce jour-là, alors qu'il se dit mis à jour
toutes les 5 minutes), et ses textes ne sont qu'en anglais.

- **Les Gares sont Préparées (ADR-0004), depuis le répertoire Didok des CFF.** `pipeline/gares.py` lit le jeu
  `dienststellen-gemass-opentransportdataswiss` (mis à jour chaque jour, sans clé) et garde les points d'arrêt
  vaudois en service, valides le jour de la préparation, desservis par `TRAIN` ou `RACK_RAILWAY` : 258 Gares au
  10 décembre 2026, tous exploitants (CFF, MOB, LEB, TPC, MBC, NStCM…), Glion–Rochers-de-Naye compris, sans métro,
  bus, bateau ni funiculaire. Chaque Gare porte le n° OFS de sa commune selon Didok ; la préparation échoue si ce
  numéro manque à `communes.json`, ou si Didok donne moins de 200 Gares (réponse vide ou tronquée). Le fichier (`web/static/gares.json`) est publié avec le site.
- **Les départs sont Directs : le navigateur du visiteur lit `transport.opendata.ch/v1/stationboard`**, service
  d'Opendata.ch sur les données d'opentransportdata.swiss (CORS ouvert, sans clé, sans limite fixe par client,
  hébergé en Suisse). Une lecture à l'ouverture d'une Gare, puis une par minute tant que sa fiche est ouverte et la
  page visible ; aucune sans Gare ouverte. Rouvrir une Gare (précédent, suivant) la relit aussitôt. Le site ne garde ni ne republie les départs.
- **Le tableau est demandé une heure plus tôt.** Le service ne rend que les départs dont l'heure prévue est à
  venir : un train en retard disparaît dès son heure prévue passée (Epesses, 10 décembre 2026 : le 17 h 12, en
  retard de 2 min, absent à 17 h 13). Le site demande donc le tableau à partir de l'heure qu'il était il y a
  60 minutes (`datetime`, heure de Lausanne), 60 départs, et garde ceux dont l'heure attendue (prévue plus le
  retard) n'est pas passée. `fields[]` limite la réponse aux champs lus (21 Ko au lieu de 670 Ko à Lausanne).
- **Un retard n'est présenté comme actuel que lu avec succès il y a moins de 90 s,** mesuré sur l'horloge du
  navigateur depuis l'heure de la requête. Au-delà, ou après un échec, la fiche garde les départs et dit depuis
  quand les retards ne sont plus actualisés, avec « Réessayer ». Un `delay` absent (`null`) est « sans temps
  réel », jamais « à l'heure » ; un `delay` négatif est une avance (« −2 min »), montrée avec son heure attendue. Une
  ligne illisible de la réponse est sautée (une heure prévue ou annoncée qui n'est pas une date complète, ou dont le
  jour n'existe pas, la rend illisible) ; si aucune ne se lit, la lecture a échoué. La règle est dans `tableau.ts`
  et `suivi.ts`, fonctions pures, vérifiées sur toutes les suites d'événements d'un modèle
  (`web/verify/suivi-tableau.mjs`, modèle dans `web/verify/modele-suivi-tableau.mjs`).

## Conséquences

- transport.opendata.ch devient un destinataire de l'adresse IP des visiteurs qui ouvrent une Gare : la page
  Protection des données le nomme, avec la Gare demandée et la durée de son journal (30 jours).
- Un train en retard de plus de 60 minutes peut manquer au tableau ; la fiche le dit.
- Le service ne marque pas les trains supprimés : aucun champ ne les distingue. Le 10 décembre 2026 à 20 h 06, l'IC 5
  de 20 h 34 pour Zürich, que search.ch donnait supprimé, manquait au tableau : un train supprimé peut disparaître
  sans mention (une seule observation). La fiche et la page À propos disent que les suppressions ne sont pas
  signalées et que les annonces en gare font foi.
- Certains exploitants ne publient pas de retard pour tous leurs trains (LEB et TPC au-delà de l'heure qui vient,
  MOB sans voie) : ces départs sont « sans temps réel ».
- Le fichier des Gares est à relancer au changement d'horaire (mi-décembre) ; une Gare ouverte ou fermée entre deux
  préparations manque, ou reste sans départ (Orbe, ligne fermée pour travaux, n'en a aucun).
- Les Perturbations attendent une source vivante : SIRI-SX d'opentransportdata.swiss, qui demande une clé, donc le
  Worker de la phase 2.

## Considered Options

- **Le tableau de search.ch** (`search.ch/timetable/api/stationboard.json`) garde les trains en retard, mais il est
  limité à 10 080 tableaux par jour, et ses conditions d'usage n'ont pas été lues.
- **L'API d'opentransportdata.swiss** (OJP, GTFS-RT) demande une clé, qu'un site statique ne peut pas cacher : elle
  passe par le Worker de la phase 2.
- **Échantillonner les retards par le cron** donnerait un historique, mais des retards vieux de plusieurs minutes ;
  écarté pour cette version, à la demande du propriétaire, comme la mise en évidence des Gares en retard sur la
  carte.
