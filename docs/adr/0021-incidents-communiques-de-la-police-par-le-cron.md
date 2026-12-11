# Incidents : les communiqués de la police cantonale, lus par le cron

La couche Incidents montre les communiqués de la Police cantonale vaudoise des 90 derniers jours, rattachés aux
communes que nomme leur titre. Sur la carte, chaque commune nommée reçoit une marque posée sur son hôtel de ville.
Elle porte le nombre de ses Incidents et prend une teinte selon l'âge du plus récent. La fiche commune a un onglet
Incidents ; la rubrique liste à part ceux qui ne nomment aucune commune.

- **Voie Cron (ADR-0004).** Le flux `www.vd.ch/djes/polcant/flux.rss` n'envoie aucun en-tête CORS (mesuré le
  11 décembre 2026) : le navigateur ne peut pas le lire. Le cron le lit à chaque passage
  (`pipeline/incidents.py`, appelé par `passage` avant l'écriture de `etat-sources.json`) et écrit `incidents.json`
  à la racine du dépôt de données.
- **Titre, date, lien et communes, rien d'autre (ADR-0006).** Le texte du communiqué (`description`,
  `content:encoded`) n'est ni gardé ni lu, même pour le rattachement. Le titre est masqué (ADR-0007) avant tout
  usage.
- **Rattachement par le titre seul (ADR-0016).** `rattacher(titre, "titre")`, avec les contextes exclus de toutes
  les sources. Sur les 30 communiqués du flux relevé le 11 décembre 2026, 16 sont rattachés, sans aucune commune
  fausse (jeu annoté dans `pipeline/tests/test_incidents.py`). Le texte aurait rattaché Lausanne par « Lausanne
  Hockey Club ». Un titre qui ne nomme qu'un hameau (« Les Plans-sur-Bex »), une route ou une région (« La Côte »)
  ne rattache rien. Un Incident sans commune va à la liste « Sans commune nommée », jamais à une commune devinée.
- **Les avis de disparition ne sont jamais écrits.** Ils nomment une personne sans civilité, que le masquage ne
  voit pas, et l'historique du dépôt de données est public et permanent (ADR-0005, ADR-0007). La règle est fixe
  (ADR-0003) : le lien (`avis-de-disparition`, `disparu`, `avis-de-recherche`, `personne-recherchee`,
  `recherche-de-personne`) ou le titre lu plié (disparition, disparu·e·s, avis de recherche, personne recherchée,
  recherche de personne). Le flux du 11 décembre 2026 en avait un, titré « APPEL A TEMOIN » et reconnu par son
  lien. Un avis déjà présent dans le fichier en sort au passage suivant. Un appel à témoins d'accident reste un
  Incident.
- **Retraits et corrections, comme pour les Objets (élargit l'ADR-0007, écrit « pour tous les conseils »).** Un
  Incident a la clé `polcant/<guid>` dans `retraits.json` et `corrections.json`. Un retrait de `titre` remplace le
  titre (masqué à son tour) ; une correction retire ou ajoute des communes. Les deux sont réappliqués à chaque
  passage, après la lecture du flux, qui redonne le titre d'origine tant que le communiqué y est : un nom retiré ne
  revient pas. Les communes sont recalculées à chaque passage depuis le titre gardé, puis corrigées : une correction
  retirée du fichier se défait au passage suivant. Un `retraits.json` ou un `corrections.json` invalide arrête
  l'import des Incidents sans toucher au fichier, comme celui des conseils. Un retrait d'Incident d'une autre cible
  que `titre` est sans effet, et l'issue `retrait-sans-effet` le liste.
- **Conservation : 90 jours (complète l'ADR-0008, muet sur les incidents).** `incidents.json` garde les Incidents
  publiés depuis 90 jours, du plus récent au plus ancien ; l'historique git du dépôt de données garde les autres.
  Le flux ne donne que ses 30 derniers communiqués (environ dix semaines), sans pagination : un Incident sorti du
  flux reste dans le fichier jusqu'à la fin de sa fenêtre. Le site applique aussi la fenêtre à l'heure du visiteur,
  au cas où le cron s'arrêterait.
- **Le fichier n'est réécrit que si la liste change.** Un flux injoignable, illisible ou sans aucun communiqué
  lisible ne le touche pas et compte un échec de la source `polcant-incidents` dans `etat-sources.json`. Deux échecs
  de suite la passent en panne et ouvrent son issue `panne-source`, comme une source sondée. Le badge de fraîcheur
  (« mis à jour il y a … · Police cantonale ») donne `dernier_succes` de cet état.

## Conséquences

- La police publie après coup, et seulement ce qu'elle choisit de communiquer : la couche, sa fiche et l'À propos le
  disent, et aucun texte ne dit « en direct ». Les polices municipales n'y sont pas.
- La marque sur l'hôtel de ville ne dit pas le lieu des faits : un Incident ouvert cadre sa commune, sans zoom sur
  un point.
- Rien ne s'affiche en production avant le premier passage du cron qui suit la fusion : sans `incidents.json`
  (404), la couche dit que les communiqués n'ont pas encore été importés, et les autres couches ne changent pas.
- Un communiqué qui ne nomme qu'un hameau reste sans commune, sauf correction écrite à la main dans
  `corrections.json` (« Les Plans-sur-Bex » → Bex).

## Considered Options

- **Lire le texte du communiqué pour le rattachement** : plus de communes trouvées, mais des erreurs (« Lausanne
  Hockey Club », « domicilié à … »), et un texte qui nomme parfois des personnes.
- **Garder les avis de disparition, masqués** : le nom suit souvent « Disparition de », sans civilité, et le
  masquage ne le voit pas. Un avis expire quand la personne est retrouvée ; l'archive, elle, ne l'oublierait pas.
- **Tout l'historique, sans fenêtre** : les communiqués portent sur des personnes, même sans les nommer. L'historique
  git suffit comme archive.
- **Accidents autoroutiers en temps réel (ASTRA DATEX II)** : demandent une clé, donc le Worker de la phase 2.
