# Élu·e·s nommé·e·s, particuliers masqués

Les élu·e·s sont nommé·e·s, puisqu'ils exercent un mandat public. Les noms de particuliers sont masqués
(`web/src/lib/masquage.ts`) ; les entreprises et les collectivités restent nommées.

## Conséquences

- Ce qui passe par le cron est masqué avant le commit, pas dans le navigateur : l'historique du dépôt de données est
  public et sert d'archive (ADR-0005, ADR-0008), un nom qui y entre y reste. Le cron a donc sa propre version de
  `masquage`, fidèle à celle du site.
- Pour les conseils, le masquage s'applique au titre des Objets, à celui de leurs documents et au titre des points
  d'ordre du jour, mais épargne les élu·e·s connu·e·s du conseil : toute personne qui apparaît comme contributrice
  d'un Objet de ce conseil autre qu'une pétition, ou comme membre du conseil sur sa page des membres, sur tout
  l'historique. Une pétition n'affiche pas d'auteur·e : on ne
  sait pas qui l'a déposée. Ses auteur·e·s, que Lausanne nomme sans civilité dans les titres (« Pétition de Exemple
  Paul et crts »), y sont masqué·e·s comme après une civilité, sauf élu·e connu·e ou entité ; le site, qui ne masque
  que les permis, n'a pas cette règle.
  Les coordonnées d'un particulier y sont masquées avec son nom, en « [coordonnées] » : tout téléphone suisse et tout
  courriel, où qu'il soit, et l'adresse postale (voie et numéro, NPA et localité) qui suit un particulier masqué
  (« Pétition déposée le 27 août 2024 de [particulier] - [coordonnées] : »). Une adresse qui ne suit pas un particulier
  reste : c'est celle d'une entité, ou d'un immeuble ou d'un bien-fonds sujet de l'Objet (« Préavis N° 2023/44 -
  Chemin de la Colline 6-8 - Vente du bien-fonds »).
  Une particule fait partie du nom, au début comme au milieu, d'un mot ou de deux, à majuscule ou non (« M. de
  Montexemple », « Mme Alice De la Rivière », « Jean van den Exemple », « Alice de l'Exemple ») : au cron comme sur le
  site, le masque va jusqu'au bout du nom. Une seule liste de particules vaut après une civilité, après un déclencheur
  et après « pour le compte de ». Dans ce dernier cas, deux mots à majuscule suffisent même si l'un est une
  particule (« Di Stefano », « Van den Berg »). Sans civilité, « d' » n'en est pas une (« Atelier d'Architecture »), sauf
  pour une personne nommée avec une autre (« Jean d'Exemple et Marie Modèle »), que le masquage juge une à une. Une
  particule n'emporte ni l'entité ni l'organe qui suit (« [particulier] de la Banque Cantonale », « de la Commission
  des finances »), sauf après « du » et « des », où le masque emporte aussi la suite ; sans article, ou avec un article à majuscule,
  le même mot est un nom (« Mme Alice de Ville », « Mme Alice de La Poste », « Mme Maria de SA »), comme le mot d'une institution qui n'ouvre pas une dénomination (« Jeanne Maison »,
  mais « Musée de l'Elysée »). Un·e élu·e connu·e suivi·e de sa commune (« Postulat de M. Paul Modèle de La Tour-de-Peilz ») ne
  reste nommé·e que dans un contexte d'élu·e (ci-dessous), jamais juste après un déclencheur : l'opposante « Mme Alice
  Martin de la Rivière » n'est pas l'élue Alice Martin.
  Un titre de document est souvent le nom du fichier (« 17_17_mai_reponse_interpellation_exemple.pdf v1.0 ») ou, au
  Grand Conseil, une URL : il passe par le même masquage, qui n'y voit un nom qu'après une civilité ou « Pétition
  de ».
  Les pétitionnaires que la source connaît (prénom et nom des contributeurs d'une pétition, qu'OpenParlData donne
  mais que le dépôt n'affiche pas) sont en plus masqué·e·s dans les textes de leur pétition, sous toutes les formes
  que Lausanne leur donne : nom de fichier (« 2025_08_rp_petition_paul_exemple_parc.pdf »), sans civilité ni « de »
  (« Pétition Exemple Paul_toilettes », « par Exemple Paul et crts », « (Paul Exemple) »), nom de famille seul
  (« rapport pétition Exemple.pdf »), à la casse et aux accents près. Les textes de la pétition : son titre, ceux de
  ses documents et de ses points d'ordre du jour, et le même document joint à un autre Objet (un rapport-préavis
  qui répond à la pétition et à un postulat). Un·e élu·e connu·e reste ; un nom de famille porté par un·e élu·e
  connu·e, ou de moins de trois lettres, n'est masqué qu'avec le prénom. Ailleurs dans le conseil, le nom de
  famille seul n'est pas masqué : il masquerait des élu·e·s homonymes (prénom d'une élue = nom d'un pétitionnaire).
  OpenParlData nomme parfois un·e pétitionnaire du nom complet d'une autre personne, un·e élu·e même : le prénom et
  le nom de famille de la source comptent aussi. Au Grand Conseil, les contributeurs d'une pétition sont ses
  rapporteur·e·s, élu·e·s connu·e·s : rien n'y change. Un nom qu'OpenParlData ne connaît pas, seul dans un nom de
  fichier (« …_reponse_interpellation_exemple.pdf »), reste lisible.
  Les demandes de grâce ne sont pas des Objets, et leurs points d'ordre du jour sont retirés ; la recherche du site
  ne propose pas leur numéro (`26_GRA_1`).
- Les conseils scrapés (J3) ne donnent souvent ni auteur·e·s ni contributeurs : leurs élu·e·s connu·e·s viennent
  alors de la page des membres du conseil, lue en HTML (tableau des membres d'i-web, page `conseillers` du module
  Conseil de Quicksite, page « membres » ou « composition »), jamais d'une liste en PDF ni d'une liste tenue à la
  main. Une personne vue un jour comme membre reste connue : le cron garde, dans le dépôt de données, une liste
  par conseil, qui ne fait que s'allonger. Un conseil sans page des membres en HTML est importé quand même : ses
  élu·e·s nommé·e·s après une civilité y sont masqué·e·s, puisqu'en cas de doute on masque. Les titres des
  documents d'une Séance passent par le même masquage.
  Deux règles valent pour tous les conseils, Grand Conseil compris (pas pour le site, qui ne masque que les
  permis) :
  - un nom partiel après une civilité (« (Rapp. M. Exemple) », « Interpellation C. Exemple ») reste quand un·e
    élu·e connu·e du conseil porte ce nom de famille, avec la même initiale s'il y en a une, et qu'un contexte
    d'élu·e le précède : « Rapp. », rapporteur·e, interpellation, postulat, motion, question, conseiller·ère,
    consorts. Sans ce contexte, ou juste après un déclencheur (« opposition de M. Exemple et consorts »), il est
    masqué : dans un village, un opposant porte souvent le nom d'un·e élu·e ;
  - un nom sans civilité est masqué comme après une civilité, sauf entité ou élu·e connu·e, quand il suit
    « succession de », « hoirie », « feu », « legs de », « opposition de » ou « acquéreur » : ce sont les préavis
    de succession, de legs, de vente et d'aménagement qui nomment des particuliers. Le nom peut commencer par une
    particule française : toujours après « hoirie » (« Hoirie de la Rivière ») ; ailleurs, et après
    « Pétition de », s'il y a deux noms de suite (« Acquéreur : de la Rive Jean ») ou, sauf pour une pétition, une
    adresse derrière. « Acquéreur du Château de Vufflens » dit ce qui s'achète, et reste, comme « le feu de la Gare ».
- Une amélioration du masquage vaut pour les imports suivants. L'historique n'est réécrit qu'à la main, sur demande
  ou quand un nom est signalé ; l'À propos dit comment demander un retrait.
  Un retrait doit tenir face aux imports suivants, alors qu'un élément relu (un Objet qu'OpenParlData modifie, une
  page de liste qu'un scraper relit chaque jour, un rattrapage) rapporterait le nom. Le dépôt de données garde donc
  des **corrections par élément** : pour un identifiant d'élément, le texte corrigé, que le cron applique à chaque
  import et à chaque rattrapage, pour tous les conseils. Le nom retiré n'y figure pas. Quand le cas révèle une
  règle, on corrige aussi le masquage. Écartés : la règle seule (un cas isolé qu'aucune règle générale n'attrape
  reviendrait) ; une liste de noms à masquer (elle publierait les noms qu'on veut cacher). Une demande se fait par
  courriel, jamais par une issue, qui publierait le nom.
- Un point d'ordre du jour n'a pas d'identifiant stable : son rang bouge quand la source insère un point, et son
  numéro affiché avec lui. Le retrait d'un point porte donc, en plus du rang, une **empreinte** du titre d'origine
  (#199) : un HMAC-SHA256 du titre tel que l'archive le tient (masqué, Unicode NFC, espaces réduits), sous une clé
  secrète du dépôt de données, `RETRAITS_CLE`, que le workflow du cron reçoit comme secret. Le cron corrige chaque
  point qui a cette empreinte, au rang indiqué ou ailleurs ; un point qui porte déjà le texte corrigé compte comme
  corrigé (la Séance n'a pas été relue). Ce texte ne prouve plus rien quand deux retraits d'une même Séance le donnent à
  deux points différents : chacun s'applique, mais le cron les signale tous les deux, dans son journal et dans l'issue,
  jusqu'à ce que leurs textes soient distincts. Écarté : compter les points corrigés et les retraits, qu'un titre en
  double suffit à fausser. Limite : un point que la source donne déjà sous le texte corrigé d'un seul retrait, masqué à
  l'import, compte comme corrigé. Un retrait sans empreinte, écrit avant, garde la règle du rang.
  Le texte corrigé est public, et le nom retiré y a laissé sa place (« Vente de la parcelle 412 à [particulier] ») :
  avec un simple hachage, il suffirait d'y remettre chaque nom d'un dictionnaire et de comparer. La clé l'empêche :
  sans elle, aucune empreinte ne se recalcule. Elle a au moins 32 caractères aléatoires (le cron refuse une clé plus
  courte), n'existe que dans les secrets du dépôt de données et une copie hors ligne de la personne qui tient le
  projet, et ne s'écrit jamais dans un fichier, un commit, une issue ni une ligne de commande. La changer impose de
  recalculer chaque empreinte depuis le titre de la source, que l'archive ne garde plus : l'outil le masque comme
  l'import (élu·e·s connu·e·s du conseil lu·e·s dans le clone) avant de le hacher. Une clé divulguée rend les
  empreintes attaquables par dictionnaire : la changer, puis recalculer.
  Écartés : viser le point par son texte d'origine (il publierait le nom dans `retraits.json`) ; un hachage simple
  ou salé avec un sel publié (dictionnaire) ; un hachage lent, scrypt ou Argon2 (il ralentit l'essai d'un
  dictionnaire de noms, qui reste petit, sans l'empêcher) ; le numéro affiché du point (il bouge avec le rang, et
  manque souvent).
  Un retrait sans effet (cible introuvable, ou empreinte qu'aucun point n'a plus parce que la source a changé le
  titre) ouvre ou complète l'issue `retrait-sans-effet` du dépôt de données, que le cron ferme quand chaque retrait
  a de nouveau effet. Elle ne donne que la clé de l'élément et la cible (`document` sans son lien, qui peut porter le
  nom), jamais un texte. Le prix de l'empreinte : quand la source change le titre du point, plus rien ne le
  corrige, et le nouveau titre, avec le nom, entre dans l'archive jusqu'à ce que l'issue soit traitée (nouvelle
  empreinte, puis réécriture de l'historique) ; le rang seul l'aurait recouvert, mais il recouvre aussi le mauvais
  point dès qu'un point est inséré, en silence. Sans `RETRAITS_CLE` (secret absent ou vide), un retrait à empreinte
  vaut pour le point de son rang, comme avant, sauf si le texte corrigé est déjà en place (rien ne bouge), autant de fois que des retraits
  de la Séance le donnent : le cron le signale dans son journal et dans la même issue.
- La liste des élu·e·s connu·e·s de chaque conseil est publique, en clair, dans le dépôt de données, et sans limite
  de durée (ADR-0008) : elle vient de pages publiques et d'un mandat public, et un·e ancien·ne élu·e doit rester
  lisible dans les titres de son mandat. Les mentions faites dans l'exercice du mandat restent après sa fin ; une
  autre mention de la personne passe par le retrait ordinaire. Écarté : une liste hachée, qui compliquerait la
  règle du nom partiel et se casserait avec un dictionnaire de noms.
- On ne démasque pas un·e élu·e sur demande : la liste ne vient que des sources (Objets, page des membres en HTML),
  jamais d'une main. Un·e élu·e masqué·e par défaut le reste tant que son conseil ne publie pas sa page des membres.
  La page Protection des données le dit.

## Amendement : les retraits sur la machine de lecture (janvier 2027)

Les conseils scrapés sont importés par la machine de lecture (ADR 0023), qui masque et applique les retraits avant son
commit, comme le cron. Deux points changent :

- `RETRAITS_CLE` a une copie de plus, chiffrée par systemd sur cette machine et lisible par le seul service du robot.
  La changer impose de la changer aussi là.
- Sur la machine, un retrait à empreinte ne vaut jamais pour le point de son rang. Quand un élément qu'elle vient de
  lire porte un retrait à empreinte invérifiable (clé absente) ou sans effet (clé fausse, ou titre changé par la
  source), l'import de la commune est en échec et rien d'elle n'est écrit. Le nouveau titre, avec le nom, n'entre donc
  plus dans l'archive : la commune vieillit jusqu'à ce que l'empreinte soit recalculée, et l'issue « Import en échec »
  de sa plateforme le signale. Les conseils d'OpenParlData gardent la règle d'avant.
