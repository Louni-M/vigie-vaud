# Météo : un onglet seul, la prévision du modèle de MétéoSuisse lue en direct sur Open-Meteo

La fiche commune a un onglet Météo, entre Trains et Incidents. Il montre le temps qu'il fait maintenant et la prévision
heure par heure des 24 heures qui suivent : température, ciel, pluie, vent et rafales. Les deux viennent du modèle
ICON-CH1 de MétéoSuisse, calculé à la position de l'hôtel de ville de la commune et lu sur Open-Meteo. Le jalon J6
prévoyait aussi les mesures des stations de MétéoSuisse sur la carte ; la propriétaire les a écartées le
14 décembre 2026, avec la carte et le sommaire.

- **Un onglet, sans ligne météo en tête de fiche.** La météo est un sujet parmi d'autres : on la voit en ouvrant son
  onglet, et l'onglet Routes n'en dit rien. Une ligne visible sur tous les onglets montrerait deux sujets à la fois.
- **Le modèle seul, à l'hôtel de ville, « maintenant » compris.** Le canton n'a que 14 stations de température
  (19 pour les précipitations) : pour la plupart des 300 communes, la mesure la plus proche serait prise à plusieurs
  kilomètres, parfois à une autre altitude. L'onglet dit que les valeurs sont une prévision du modèle, pour quel point
  et à quelle altitude (`elevation` de la réponse, « vers 505 m d'altitude ») ; une position approximative de l'hôtel
  de ville est dite aussi. Le village et les hauts d'une commune comme Leysin peuvent différer de plusieurs degrés.
- **Ni ligne au sommaire, ni dessin sur la carte.** La valeur attendue est la météo à côté de sa commune, pas une vue
  du canton. La couche Météo ne déclare ni rubrique, ni `Carte`, ni `Apercu` : seulement son `Onglet`. C'est la seule
  exception à l'ADR 0018. Une couche à onglet sans rubrique y est dessinée au sens du registre (celle de l'onglet
  choisi) sans rien montrer : la carte ne garde que les hôtels de ville et le marqueur du Grand Conseil, aucune
  commune n'est grisée, et son attribution ne cite pas Open-Meteo. Choisir l'onglet Météo pendant qu'une rubrique
  est ouverte ramène le panneau au sommaire, selon la règle du dernier sujet choisi (`rubriqueDeLaCouche` rend le
  sommaire pour une couche sans rubrique). Sur téléphone, l'aperçu de la fiche nomme l'onglet ouvert
  (« Lausanne · Météo · Voir la fiche › »), puisque aucune rubrique ne le nomme.
- **Maintenant et 24 heures, pas les prochains jours.** ICON-CH1 donne 32 à 33 heures de valeurs après le début de
  son calcul, et un calcul est disponible environ 2 heures après son début : il en reste au moins 27, soit une marge
  sur les 24 heures montrées. Les prochains jours demanderaient ICON-CH2.
- **Pas d'avertissements officiels, un lien à leur place.** Les avertissements de MétéoSuisse ne sont pas en données
  ouvertes au 14 décembre 2026, et sa feuille de route open data ne les annonce pas. L'onglet le dit et renvoie à la
  page des dangers météorologiques de MétéoSuisse.
- **Voie Direct (ADR-0004) : une lecture, deux requêtes réussies ensemble.** Le navigateur lit
  `api.open-meteo.com/v1/forecast?models=meteoswiss_icon_ch1` (CORS ouvert, sans clé, `timeformat=unixtime`) et l'heure
  du calcul dans `…/data/meteoswiss_icon_ch1/static/meta.json`. La lecture n'est réussie que si les deux le sont : un
  seul état de source, que toute lecture met en erreur ou rétablit. Une lecture part à l'ouverture de l'onglet, puis
  tous les quarts d'heure tant que la page est visible, au retour sur la page si la dernière tentative est plus
  ancienne, et chaque minute après un échec. Un 429, un 5xx, un délai dépassé ou une réponse `{"error": true}` sont
  un service indisponible. Le site ne garde ni ne republie les prévisions. Les instants sont lus en secondes UTC :
  avec `timezone=Europe/Zurich`, Open-Meteo applique un seul décalage à toute la série et fausse d'une heure les lignes
  situées de l'autre côté d'un changement d'heure.
- **« Maintenant » périme après 30 minutes sans lecture réussie.** L'onglet garde alors la liste des heures à venir
  et dit à quelle heure la prévision a été lue. Les heures passées sont retirées à l'horloge du navigateur ; quand
  aucune ne reste, l'onglet est en échec. Les précipitations sont en millimètres sur une heure partout : « maintenant »
  prend le cumul de l'heure en cours dans la série horaire, jamais le cumul sur 15 minutes de `current`. La première
  ligne de chaque autre jour porte « demain » ; la nuit du passage à l'heure d'été, où demain n'a que 23 heures, la
  dernière porte « après-demain ».
- **Une sorte de fraîcheur `calcul`.** Le badge écrit « prévision du calcul de 15 h · MétéoSuisse par Open-Meteo »,
  ou « d'hier, 22 h » quand le calcul date de la veille à Lausanne, ou sa date (« du 29 décembre 2026, 15 h ») quand
  il est plus ancien. La sorte `donnee` écrit un âge (« il y a 3 h »),
  qui ne dit pas qu'il s'agit d'un calcul ; elle reste générique pour une future source datée.
- **La source `open-meteo-prevision` n'a ni Couverture ni sonde.** Sa prévision vaut pour chaque commune : rien n'est à
  surveiller commune par commune, aucune commune n'est à griser, et elle ne paraît pas sur la page Sources par commune.
  Une sonde du cron n'en lirait pas la réponse (`Sonde` n'accepte qu'une liste au premier niveau), et aucune
  Couverture ne montrerait son état : la source reste non surveillée.

## Conséquences

- Open-Meteo (OpenMeteo GmbH, Bürglen, Suisse) devient un destinataire de l'adresse IP des visiteurs qui ouvrent un
  onglet Météo, avec la position de l'hôtel de ville de la commune ouverte ; ses journaux sont gardés 90 jours. La
  page Protection des données le nomme.
- Un onglet resté ouvert fait environ 96 lectures par jour, soit 192 requêtes. La limite de 10 000 appels par jour et
  par adresse IP tiendrait jusqu'à une cinquantaine d'onglets ouverts en continu derrière un même réseau ; au-delà,
  un 429 est un échec ordinaire, et rien ne le traite à part.
- Le type `Couche` admet une couche sans `Carte` : l'attribution de la carte écarte ses sources. Une future couche à
  onglet seul suit la même voie.
- Une panne longue d'Open-Meteo ne se voit que dans l'onglet ouvert : à reprendre si elle passe inaperçue.
- La machine de relecture de Météo (`meteo/suivi.ts`) a la forme de celle des Trains, à un autre rythme ; les mettre
  en commun est reporté.

## Considered Options

- **Une ligne météo en tête de la fiche commune, seule ou avec l'onglet** : visible sur tous les onglets, elle
  montrerait deux sujets à la fois. Écartée par la propriétaire après avoir vu les trois esquisses.
- **La mesure de la station la plus proche, seule ou à côté du modèle** : souvent prise loin de la commune, parfois à
  une autre altitude.
- **Une carte du modèle à chaque hôtel de ville, ou les stations mesurées sur la carte** : une vue du canton, qui
  n'est pas ce que le visiteur vient chercher dans sa commune.
- **La prévision des prochains jours** (ICON-CH2, 5 jours) : hors de la plus petite version utile.
- **Changer le libellé de la sorte `donnee`** au lieu d'en ajouter une : il resterait un âge, et la sorte perdrait
  son sens générique.
- **Rendre générique la machine de relecture des Trains** : toucherait les Trains et leur vérificateur dans la même
  PR.
