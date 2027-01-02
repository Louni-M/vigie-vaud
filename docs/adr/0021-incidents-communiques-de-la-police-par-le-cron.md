# Incidents : les communiqués de la police cantonale, lus par le cron

La couche Incidents montre les communiqués de la Police cantonale vaudoise des 90 derniers jours, rattachés aux
communes que nomme leur titre. Sur la carte, chaque commune nommée reçoit une marque posée sur son hôtel de ville.
Elle porte le nombre de ses Incidents et prend une teinte selon l'âge du plus récent. La fiche commune a un onglet
Incidents ; la rubrique liste à part ceux qui ne nomment aucune commune.

- **Voie Cron (ADR-0004).** Le flux `www.vd.ch/djes/polcant/flux.rss` n'envoie aucun en-tête CORS (mesuré le
  11 décembre 2026) : le navigateur ne peut pas le lire. Le cron le lit à chaque passage, sauf un rattrapage
  ciblé, dans sa propre phase après le commit des sondes (`pipeline/incidents.py`, appelé par `passage`), écrit `incidents.json` à la racine du
  dépôt de données, réécrit l'état de la source dans `etat-sources.json` et committe les deux. Une erreur imprévue
  de cette phase devient le motif de l'échec de la source (son type seul : un message peut citer un titre) et
  n'arrête pas le passage.
- **Titre, date, lien et communes, rien d'autre (ADR-0006).** Le texte du communiqué (`description`,
  `content:encoded`) n'est ni gardé ni lu, même pour le rattachement.
- **Un communiqué qui peut nommer quelqu'un n'est jamais écrit, au lieu d'être masqué (ADR-0007).** Le lien vd.ch
  finit par le titre de la première publication, et ne peut pas être raccourci (sans cette fin, vd.ch répond 404,
  mesuré le 11 décembre 2026) : masquer le titre laisserait le nom dans le lien, donc dans le dépôt public et dans
  la page. Sont écartés (`motif_d_ecart`) : un titre que le masquage changerait ; un lien dont la fin a un mot que le
  titre n'a pas (la fin d'un ancien titre ; l'apostrophe retirée ou devenue tiret, « œ » en deux lettres ou en une,
  comptent comme le titre) ; et, par une règle fermée (`nom_probable`), un titre qui a un mot à majuscule inconnu.
  Un mot est connu s'il est une commune (actuelle ou ancienne, de plusieurs mots compris : « La Rippe », et comme la
  police l'écrit : « St-Cergue », « Mont-sur-Lausanne », « Chenit »), une localité ou un lieu de `LIEUX` (« Les
  Diablerets », « L'Etivaz », « Savatan »), une entité de `ENTITES` (« Fête des Vignerons »), un mot ou un sigle de
  `VOCABULAIRE` (mots outils, mots du métier, sigles connus comme « CFF »), en capitales ou non, après son élision,
  ou un mot à tirets dont chaque partie est connue. Les listes sont écrites à la main, sans aucun prénom, et
  nourries de l'archive publique de vd.ch (840 titres, juillet 2021 à décembre 2026). Une initiale n'est jamais
  connue. Tout le reste retient le communiqué : un prénom, un nom, en capitales ou non, après un grade ou seul, mais
  aussi un lieu ou une marque que les listes n'ont pas. Un mot connu qui sert de nom est aussi retenu : deux
  communes ou lieux séparés par une espace seule (« Constantine Roche »), une commune ou un lieu juste avant ce qu'on
  dit d'une personne ou un âge (« Forel interpellé », « Chailly, 82 ans, »), un mot des listes à cette place hors
  d'un début de phrase (« Morat condamné »), un mot à majuscule après un grade (« le gendarme Forclaz »). Cette règle remplace une règle par motifs (deux mots à majuscule de suite, grades,
  âges), qui laissait passer chaque nouvelle tournure : l'erreur coûte désormais un communiqué, jamais un nom
  publié. Passent : un nom qui est aussi une commune ou un mot des listes, à une autre place (« Hommage à Petit »),
  et un nom écrit sans majuscule. Mesures sur des titres que les listes n'avaient pas lus, communiqués ordinaires
  retenus : 4 sur 49 d'août à décembre 2026 ; 19 sur 114 d'avril à décembre 2022 (relevé du juge, tour 7) ; 28 sur
  120 de novembre 2020 à juillet 2021, après les ajouts du tour 7. Plus le titre est ancien, plus il en retient : la
  police change ses mots. Un test de non-régression tient les titres déjà lus : au plus un sur dix retenu, sur les
  793 titres ordinaires de l'archive (`pipeline/tests/echantillon-polcant/archive-titres.tsv`, ni avis ni nom) ; il
  ne mesure pas un titre jamais lu.
  Sur les 30 communiqués du 11 décembre 2026, la règle n'en retient aucun en plus de l'avis de disparition. Un test
  tire 400 titres de mots connus avec un mot inconnu placé n'importe où : aucun n'est écrit.
- **La propriétaire reprend un communiqué retenu, par son `guid`.** Une entrée de `corrections.json` à la clé
  `polcant/<guid>` avec `"reprendre": true` reprend un communiqué que la règle des noms retenait, après que la
  propriétaire l'a lu sur vd.ch. Elle ne reprend jamais un avis de disparition, ni un titre que le masquage
  changerait, ni un lien hors du titre. Marche à suivre : `docs/reprise-incident.md`. Le cron affiche les `guid` écartés et leur motif, jamais leur titre ;
  `incidents.json` dit combien de communiqués lisibles le dernier passage a lus (`lus`) et combien il n'a pas repris
  (`non_repris`), et le volet le dit dès la ligne sous le nombre (« 2 non repris », lien vers À propos) : une
  omission n'est jamais muette. Ouvrir une issue par `guid` retenu serait une écriture du cron hors du dépôt de
  données : laissé à la décision de la propriétaire.
- **Rattachement par le titre seul (ADR-0016).** `rattacher(titre, "titre")`, avec les contextes exclus de toutes
  les sources. Sur les 30 communiqués du flux relevé le 11 décembre 2026, 16 sont rattachés, sans aucune commune
  fausse (jeu annoté dans `pipeline/tests/test_incidents.py`). Le texte aurait rattaché Lausanne par « Lausanne
  Hockey Club ». Un titre qui ne nomme qu'un hameau (« Les Plans-sur-Bex »), une route ou une région (« La Côte »)
  ne rattache rien. Un Incident sans commune va à la liste « Sans commune nommée », jamais à une commune devinée.
- **Les avis de disparition sont écartés par leur lien et leurs tournures connues.** Ils nomment une personne sans
  civilité, que le masquage ne voit pas, et l'historique du dépôt de données est public et permanent (ADR-0005, ADR-0007). La règle est fixe
  (ADR-0003) : le lien (`avis-de-disparition`, `disparu`, `avis-de-recherche`, `personne-recherchee`,
  `recherche-de-personne`, `fugue`, `manquant`, `avez-vous-vu`, `sans-nouvelles`, `donne-de-nouvelles`)
  ou le titre lu plié (disparition, disparu·e·s, avis de recherche, personne recherchée, recherche de personne,
  fugue, fugueur·se, manquant·e, porté·e manquant·e, avez-vous vu, qui a vu, sans nouvelles, (plus) donné de
  nouvelles, pas rentré·e, introuvable) et les tournures d'un départ ou d'un retour (a quitté son domicile, son
  foyer ou son établissement, n'a pas regagné, a regagné son domicile, n'a pas été revu·e, vu·e pour la dernière
  fois, inquiétude pour, est rentré·e chez…) ;
  une personne (adolescent·e, enfant, homme, femme, septuagénaire…) « retrouvée » ou « recherchée », au participe
  (« La police recherche des témoins » n'en est pas un), sauf quand le titre ou son lien dit un corps (sans vie,
  décédé·e, mort·e, où que soient ces mots : « Homme sans vie retrouvé dans la Thièle ») : c'est un communiqué
  ordinaire, que la règle des noms lit ensuite. Un avis qui nomme quelqu'un est
  aussi retenu par la règle des noms. Le flux du 11 décembre 2026 en avait un, titré « APPEL A TEMOIN » et reconnu par son lien. Un avis
  déjà présent dans le fichier en sort au passage suivant. Un appel à témoins d'accident reste un Incident. Limite
  connue, acceptée par la propriétaire le 11 décembre 2026 : un avis qui ne nomme personne et que ni son lien ni ses
  mots ne trahissent (« Un pensionnaire de 79 ans s'est éloigné de son EMS à Rolle ») passe. Aucune règle de titre
  ne le ferme sans retenir les communiqués ordinaires ; il ne nomme personne, et un retrait le corrige. À propos le
  dit.
- **Retraits et corrections, comme pour les Objets (élargit l'ADR-0007, écrit « pour tous les conseils »).** Un
  Incident a la clé `polcant/<guid>` dans `retraits.json` et `corrections.json`. Un retrait, quelle que soit sa
  cible, retire l'Incident du fichier (remplacer le titre laisserait le nom dans le lien) ; une correction retire ou
  ajoute des communes, parmi celles que le site connaît. Les deux sont réappliqués à chaque passage, après la
  lecture du flux, qui redonne le communiqué tant qu'il y est : un Incident retiré ne revient pas. Les communes sont
  recalculées à chaque passage depuis le titre, puis corrigées : une correction retirée du fichier se défait au
  passage suivant. Un `retraits.json` ou un `corrections.json` invalide arrête l'import des Incidents sans toucher au
  fichier, comme celui des conseils.
- **Conservation : 90 jours (complète l'ADR-0008, muet sur les incidents).** `incidents.json` garde les Incidents
  publiés depuis 90 jours, du plus récent au plus ancien ; l'historique git du dépôt de données garde les autres.
  Le flux ne donne que ses 30 derniers communiqués (environ dix semaines), sans pagination : un Incident sorti du
  flux par le bas reste dans le fichier jusqu'à la fin de sa fenêtre. Un Incident plus récent que le plus ancien
  communiqué du flux et absent du flux (élément illisible compris) a été retiré par la police : il sort du fichier
  au passage suivant. Un communiqué daté de plus d'un jour dans le futur n'est pas lu. Le site applique aussi la
  fenêtre à l'heure du visiteur, au cas où le cron s'arrêterait, et pendant toute la visite : un Incident qui en sort
  quitte la liste et la carte d'une page restée ouverte. Une fiche déjà ouverte reste lisible jusqu'à sa fermeture.
- **Le fichier n'est réécrit que si la liste ou ses deux nombres changent** (communiqués lus, et non repris, que le
  volet affiche dès qu'un communiqué n'est pas repris) : `genere` peut donc avancer à liste constante. Un flux injoignable, illisible, plus lourd que 2 Mo (la
  lecture s'arrête en cours) ou sans aucun communiqué lisible, ou un `incidents.json` existant mais illisible (tronqué,
  autre version : l'écraser perdrait ce qui est sorti du flux), ne le touche pas et compte un échec de la source `polcant-incidents` dans `etat-sources.json`. Deux échecs
  de suite la passent en panne et ouvrent son issue `panne-source`, comme une source sondée. Le badge de fraîcheur
  (« mis à jour il y a … · Police cantonale ») donne `dernier_succes` de cet état, tel que la liste affichée le
  contient : quand il avance pendant la visite, le site relit `incidents.json`, et si cette relecture échoue, la liste
  et l'âge affichés restent ceux d'avant jusqu'à l'essai suivant, 30 s plus tard. En panne, il le dit, teinté
  (« flux injoignable depuis 3 j, dernier import il y a 4 j »).
- **Sur la carte du téléphone, un bandeau (exception à l'ADR-0018, qui retire la légende de la carte).** L'ADR-0018
  compte sur les puces des listes pour dire ce que montrent les marques ; sur un téléphone, la vue Carte cache la
  liste, et une marque teintée par l'âge ne se lit pas sans sa clé. Une rubrique peut donc déclarer la clé de ses
  teintes (`Rubrique.cle`) : quand elle est ouverte et que rien d'autre ne l'est, la carte du téléphone porte sous la
  recherche un bandeau « Sur la carte » avec son nom, son nombre (ou « Nombre indisponible ») et cette clé. Seuls les
  Incidents la déclarent ; les autres couches restent sans légende.
- **Les marques passent au-dessus des hôtels de ville, et le clic les prend à 22 px.** Dessinées sous eux, elles
  étaient coupées par leurs disques estompés. Elles sont posées au-dessus de toutes les couches, sous le repère du
  socle ; les récentes, puis les plus nombreuses, devant les autres ; de 32 à 40 px, la semaine cerclée d'un anneau
  de sa teinte (un second repère que la couleur). Un clic ou un doigt prend la plus proche dans son rayon, 22 px au
  moins.
- **On compte des communiqués.** La couche s'appelle Incidents, mais son nombre est celui des communiqués (« 29
  communiqués, pour tout le canton ») : une campagne de prévention en est un, pas un incident.

## Conséquences

- La police publie après coup, et seulement ce qu'elle choisit de communiquer : la couche, sa fiche et l'À propos le
  disent, et aucun texte ne dit « en direct ». Les polices municipales n'y sont pas.
- La marque sur l'hôtel de ville ne dit pas le lieu des faits : un Incident ouvert cadre sa commune, sans zoom sur
  un point.
- Rien ne s'affiche en production avant le premier passage du cron qui suit la fusion : sans `incidents.json`
  (404), la couche dit que les communiqués n'ont pas encore été importés, et les autres couches ne changent pas.
- Un communiqué qui ne nomme qu'un hameau reste sans commune, sauf correction écrite à la main dans
  `corrections.json` (« Les Plans-sur-Bex » → Bex).
- Un communiqué au titre qui nomme une personne manque à la couche, même quand la police l'a nommée volontairement :
  un faux positif coûte un communiqué, un faux négatif resterait dans l'historique public.
- Le site vérifie la forme de chaque Incident et ne rend que les liens vers `https://www.vd.ch/` ; une commune qu'il
  ne connaît pas est retirée de l'Incident.
- Avec un cinquième onglet, la fiche commune ne tenait plus ses badges de fraîcheur sous chaque nom (213 px de haut au
  lieu de 133, noms coupés à 390 px) : pour toutes les couches, les badges passent sur une ligne sous la barre, ceux de
  l'onglet choisi seulement, et la barre défile de côté quand les noms n'y tiennent pas. Le badge d'un onglet non
  choisi ne se voit plus avant de l'ouvrir.

## Considered Options

- **Lire le texte du communiqué pour le rattachement** : plus de communes trouvées, mais des erreurs (« Lausanne
  Hockey Club », « domicilié à … »), et un texte qui nomme parfois des personnes.
- **Masquer le nom dans le titre et garder le communiqué** : le nom resterait dans le lien, que vd.ch ne sert pas
  sans sa fin.
- **Garder les avis de disparition, masqués** : le nom suit souvent « Disparition de », sans civilité, et le
  masquage ne le voit pas. Un avis expire quand la personne est retrouvée ; l'archive, elle, ne l'oublierait pas.
- **Tout l'historique, sans fenêtre** : les communiqués portent sur des personnes, même sans les nommer. L'historique
  git suffit comme archive.
- **Accidents autoroutiers en temps réel (ASTRA DATEX II)** : demandent une clé, donc le Worker de la phase 2.
