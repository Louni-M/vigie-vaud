# L'entrée du site est un sommaire, et la carte suit le sujet ouvert

Quand le site ne montrait que les permis de construire, un visiteur comprenait tout de suite ce qu'il voyait. Avec les
conseils communaux, le Grand Conseil et les routes, l'écran d'arrivée empilait tout : le fil cantonal ouvrait plus de
cent entrées du Grand Conseil et des Séances avant le premier permis, la carte affichait toutes les couches dès
l'arrivée, et des mots comme « Fil », « Couches », « Couverture » ou « Sans commune » ne disaient rien à qui ne
connaît pas le projet.

À l'arrivée, le panneau posé sur la carte montre donc un **sommaire** : une ligne par **rubrique**, avec son nom, une
phrase et son nombre d'éléments dans la zone affichée (le Grand Conseil, sans position, compte pour tout le canton ;
les Incidents aussi, depuis l'ADR 0021, puisqu'une partie ne nomme aucune commune).
Une rubrique est un sujet tel que le visiteur le nomme ; ce n'est pas une couche : chaque couche déclare les siennes,
avec leur rang au sommaire, et la couche Conseils en déclare deux, Conseils communaux et Grand Conseil. Le registre
les range et les compte sans en nommer aucune, comme il ne nomme aucune couche (ADR-0012). Un clic sur une ligne
ouvre la liste complète de la rubrique dans le panneau, avec un lien de retour au sommaire, ou, pour le Grand Conseil,
sa fiche. Une seule rubrique est ouverte à la fois. Le fil cantonal, qui mélangeait tous les sujets, est retiré du
site ; « plus récents d'abord » devient un tri des listes.

La carte dessine une seule couche à la fois, en plus des hôtels de ville et du marqueur du Grand Conseil, toujours
là : celle de l'onglet de la fiche commune ouverte, sinon celle de la rubrique ouverte, sinon aucune. Le grisage
et l'attribution de la carte suivent cette couche ; la légende de la carte, qui la suivait aussi, est retirée
(novembre 2026) : les puces de statut ou de sorte des listes disent déjà ce que montrent les marqueurs.
Exception (décembre 2026, ADR-0021) : sur téléphone, où la vue Carte cache la liste, une rubrique qui déclare la
clé de ses teintes a un bandeau « Sur la carte » ; seuls les Incidents en déclarent une.
La rubrique Conseils communaux dit elle-même ce que voile le grisage, et la bulle d'un hôtel de ville survolé donne
son nom. Que le clic sur un hôtel de ville ou sur le marqueur du Grand Conseil ouvre une fiche n'est plus écrit sur
la carte : perte acceptée avec le retrait.
L'interrupteur « Affichée » et la clé d'adresse `couches=` disparaissent ; une ancienne adresse qui la porte s'ouvre
sur le sommaire.

Les mots montrés au visiteur changent ; les termes du glossaire, du code et des adresses restent. `GLOSSARY.md` donne,
pour chaque terme visible, le mot montré au visiteur.

## Amendement : le dernier sujet choisi (décembre 2026)

La règle « l'onglet de la fiche commune, sinon la rubrique » laissait la fiche de droite décider seule. Un visiteur
qui lisait un dossier de Lausanne puis ouvrait Incidents à gauche voyait la liste des communiqués s'ouvrir, mais la
carte restait sur les permis : rien ne se révélait tant qu'il n'avait pas refermé le dossier ou la fiche. Le
propriétaire l'a signalé comme peu intuitif, pour toutes les rubriques et quelle que soit la fiche ouverte à droite.

La règle devient : **le dernier sujet choisi l'emporte, et l'écran n'en montre qu'un.**

- Une rubrique à volet choisie avec une fiche commune ouverte fait passer la fiche sur l'onglet de sa couche. La
  commune reste ouverte ; l'élément ouvert d'une autre couche se ferme (il tenait l'onglet), et la carte quitte son
  zoom pour cadrer la commune. Le précédent du navigateur rouvre l'élément ; le suivant cadre de nouveau la commune.
- Une rubrique à volet choisie avec une fiche propre ouverte (le Grand Conseil) ferme la fiche, qui ne montre pas
  d'autre sujet, et la carte revient au canton.
- Un onglet choisi dans la fiche commune fait suivre la rubrique ouverte dans le panneau, dans une nouvelle entrée
  d'historique ; le sommaire, lui, ne bouge pas, et marque « Sur la carte » la rubrique que la carte dessine.
- Une fiche commune s'ouvre sur l'onglet de la rubrique ouverte, et un élément ouvert fait suivre la rubrique d'une
  autre couche.
- Le retour au sommaire ne choisit pas de sujet. Avec une fiche commune ouverte, la carte garde celui de son onglet,
  que le sommaire marque « Sur la carte » ; sans fiche, rien ne le tient, et la carte n'en dessine plus.
- Le lien d'une rubrique mène où mène son clic : il porte l'onglet qui la suit, sans l'élément ni la fiche propre
  qu'elle ferme (janvier 2027). Écrit avec l'onglet d'avant, il rouvrait l'ancien sujet.
- Un élément encore cherché quand le visiteur choisit autre chose (une fiche, une rubrique, un onglet, une adresse, le
  précédent) ne s'ouvre pas ; le retour au sommaire, qui ne choisit pas de sujet, le laisse s'ouvrir (janvier 2027).
- Choisir la fiche déjà ouverte ferme l'élément ouvert, dans une entrée que le précédent défait, et cadre la fiche
  (janvier 2027).
- Une adresse qui met deux sujets à l'écran (écrite avant cet amendement, ou à la main) est accordée à la lecture : le
  panneau suit l'élément ouvert, sinon l'onglet, et le sommaire s'ouvre sous une fiche propre.
- La carte nomme le marqueur du Grand Conseil dès le zoom 11 ; sur téléphone, l'aperçu d'une fiche commune nomme le
  sujet dessiné (« Lausanne · Incidents · Voir la fiche › »).

La formule de la couche dessinée ne change pas (l'onglet de la fiche commune, sinon la rubrique) : ce sont le panneau
et l'onglet qui s'accordent. Les fonctions pures sont dans `web/src/lib/registre/sujet.ts` ; l'interrupteur
`SUJET_UNIQUE` remet le panneau immobile quand on change d'onglet, et le vérificateur `web/verify/sujet.mjs` parcourt
toutes les suites de choix d'un petit registre (propriétés écrites dans `web/verify/modele-sujet.mjs`).

Options écartées : fermer la fiche commune à chaque rubrique choisie (le visiteur perd sa commune) ; laisser la carte
suivre la rubrique sans toucher à l'onglet (la fiche et la carte montreraient deux sujets) ; garder la règle et
seulement signaler le conflit (le défaut resterait).

## Considered Options

- **Des onglets toujours visibles, un par sujet** : un clic de moins pour ouvrir un sujet, mais rien ne dit d'un coup
  d'œil ce que contient le site.
- **L'entrée par le lieu (« Que se passe-t-il près de chez vous ? »)** : parle au visiteur qui vient pour sa commune,
  mais cache l'étendue du site derrière une recherche ; gardée pour plus tard.
- **Le fil filtré sur le sujet ouvert** : garde le fil, mais un même élément aurait deux endroits, sa liste et le fil.
- **Une cinquième rubrique « Quoi de neuf »** : refait le fil mélangé sous un autre nom.
- **Garder l'interrupteur « Affichée » et `couches=`** : le visiteur choisirait ce que la carte montre, mais la carte
  ne montrerait plus ce qu'il est en train de lire.

## Conséquences

- Le panneau garde la clé d'adresse `volet=` : `volet=routes` ouvre la rubrique Routes, une valeur qui n'est pas celle
  d'une rubrique à volet (`volet=fil`, `volet=hotels-de-ville`, `volet=`) donne le sommaire. Sans `volet=`, un lien
  vers un élément ouvre sa rubrique ; un élément ouvert depuis le sommaire écrit `volet=sommaire`. Les liens déjà
  partagés restent valides.
- Le nombre d'une rubrique est celui de sa liste à l'ouverture : la même fonction de compte, avec les réglages par
  défaut de la couche et la zone de la carte. Quand la lecture dont vient ce nombre a échoué, la ligne est
  « indisponible », jamais un nombre partiel ; l'échec d'une autre lecture de la même source (une fiche, une année
  d'historique des permis) laisse le nombre, qui reste complet, et se dit dans la rubrique (janvier 2027).
- ~~Une fiche commune ouverte fait dessiner à la carte la couche de son onglet courant, sans changer le panneau : un
  visiteur qui lit les permis de Morges les voit sur la carte, même si la rubrique Routes est ouverte à gauche.~~
  Remplacée en décembre 2026 : voir « Amendement : le dernier sujet choisi » ci-dessous.
- Sur téléphone, trois vues : le panneau (le sommaire ou la rubrique ouverte, la recherche en tête), la carte et la
  fiche. L'arrivée se fait sur le panneau, sauf quand l'adresse ouvre une fiche, un élément ou une vue de la carte ;
  `affichage=fil` et `affichage=couches` sont lus comme le panneau. Une adresse ou la position de l'appareil, choisie
  depuis le panneau, mène à la carte, où elle est marquée ; le message d'un élément introuvable s'affiche aussi en
  tête de la fiche, dont la vue cache la recherche (janvier 2027).
- Sur tablette, une fiche ouverte ne laisse qu'une bande de carte à côté du panneau : la carte y centre ce qu'elle
  montre, et une commune y garde le zoom qu'elle aurait sur toute la carte (janvier 2027).
- Quand la carte ne peut pas s'afficher (fond injoignable, navigateur sans WebGL), la page le dit, et les rubriques
  comptent et listent tout le canton. Le volet Permis charge aussi les années d'historique demandées, même sans
  carte (janvier 2027).
- Une couche nouvelle (trains, presse, incidents) s'ajoute comme une ligne du sommaire en déclarant sa rubrique, sans
  changer le reste de l'entrée.
- Le cron n'écrit plus `conseils/fil.json`. Son motif reste dans `MOTIFS_LECTURE` pour que le prochain import des
  conseils retire l'ancien fichier du dépôt de données ; il pourra partir ensuite.
