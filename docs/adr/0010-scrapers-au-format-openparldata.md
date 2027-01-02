# Scrapers communaux au format OpenParlData

Les scrapers communaux, à partir de J3 Conseils communaux, produisent des séances et des objets au format des
*meetings* et *affairs* d'OpenParlData, plutôt qu'un format propre. On pourra ainsi les proposer à OpenParlData.

## Conséquences

- Un scraper produit les mêmes enregistrements bruts que l'import de J1 lit chez OpenParlData : des *affairs* et des
  *meetings* avec leurs relations développées (`docs`, `agendas`, `contributors`, `events`), réduits aux champs que
  l'import lit déjà. Ils passent ensuite par la même normalisation, le même masquage et la même écriture que ceux
  d'OpenParlData ; il n'y a qu'un chemin vers l'archive. Écartée : l'entrée directe dans le modèle commun, qui
  ferait un second masquage et laisserait le format OpenParlData sur le papier.
- Correspondance des champs : `body_key` est le n° OFS de la commune ; les libellés sont imbriqués (`{"fr": …}`) ;
  le type est celui que le site donne (catégorie, type de document, titre d'une page qui ne liste que des préavis),
  sans regroupement ; statut, auteur·e·s et étapes ne figurent que si le site les publie. Le numéro d'un Objet est
  brut, fautes de saisie comprises, sans le mot qui le précède (« Préavis n° »), et pris à un seul endroit par
  variante ; un Objet sans numéro n'est pas importé (noté dans le journal), et une commune dont les préavis n'ont
  pas de numéro est déclarée en Séances seules. Dans la recherche `coreapi` de Quicksite, c'est le titre du préavis
  (« Préavis 005_2026-2031 »), et sa référence d'Objet (« Objet n° 05-2026 ») seulement quand ce titre n'a pas de
  numéro et que le document est typé « Préavis » ou n'a pas de type ; un rapport de commission ou de minorité n'y est
  jamais un préavis, quel que soit le type que le site lui donne. Sa date est celle que le site lui donne, sinon la
  mise en ligne de son premier document. Un document a pour nom le texte de son lien, sinon le nom du fichier, et pour
  date celle affichée, sinon sa mise en ligne. Le lien d'un élément est sa page propre sous sa forme stable
  (`/_rte/anlass/<id>` plutôt que la redirection), sinon rien.
- Une Séance porte ses documents (ordre du jour, procès-verbal, convocation), comme les `docs` d'un *meeting*. Ses
  points ne sont remplis que si le site structure l'ordre du jour en HTML ; sinon son PDF est un document de la
  Séance. Le scraper relie un point à son Objet par le numéro (`item_affair_number`), qu'il tire lui-même des listes
  relues chaque jour ; les documents d'un point sans Objet vont à la Séance. Deux Séances d'un même jour sont
  fusionnées en une, comme OpenParlData le fait pour Lausanne. Lausanne et Yverdon restent sans documents de Séance
  dans J3.
- Un élément scrapé n'a pas d'identifiant OpenParlData (`id` nul) et ne garde pas celui de sa plateforme, qui reste
  dans son lien quand il en a un : son identité est sa clé dans l'archive (ADR-0017). Un nom de fichier ou une
  empreinte (COMMUNEapp) n'identifie qu'un document. Si un site donne deux Objets de même numéro, le premier dans
  l'ordre du site l'emporte et l'autre est noté dans le journal ; dans la recherche `coreapi` de Quicksite, qui ne
  range pas toujours de la même façon deux documents à égalité de tri, c'est le plus ancien (le plus petit nœud
  `/n<id>`), pour qu'un passage ne remplace pas l'Objet lu la veille. Écartée : une empreinte entière tirée de
  l'identifiant de la plateforme (un faux identifiant OpenParlData, qui ne survit pas à une refonte).
- La réponse d'OpenParlData sur une contribution (forme, licence) est inconnue au 23 octobre 2026 : J3 ne construit
  ni flux ni export pour eux. Leur réponse ouvrira un ticket à part.
- Chaque scraper est testé sur des pages HTML enregistrées, comme l'import de J1 sur son échantillon réel
  d'OpenParlData. Un échantillon par variante de plateforme (et non par commune) donne, pour une commune choisie,
  chaque sorte de page que le scraper lit : liste des Séances, page d'une Séance, liste et page des Objets, page des
  membres. Chaque réponse est gardée avec les en-têtes dont dépend la lecture (`Content-Type` et son charset,
  `Content-Disposition`, `Content-Encoding`). Les pages sont réduites au bloc que le scraper lit (le tableau
  `data-entities` d'i-web, le fragment `coreapi`, la section d'une page COMMUNEapp…), avec le marqueur de la sonde
  et le chemin de balises qui y mène : ni scripts, ni styles, ni menus, ni textes rédigés. Il ne reste que des
  dates, des titres et des liens d'actes officiels (LDA, art. 5), ce que le robot garde de toute façon (ADR-0006).
  Les listes ne gardent que quelques lignes choisies par identifiant, qui portent les cas à couvrir et ne nomment
  aucun particulier. Un commentaire en tête de chaque page donne la commune, l'URL, la date d'enregistrement et la
  réduction faite. Un script de `pipeline/` à part (et non celui qui prépare les déclarations des sources) enregistre et
  réduit les pages sans retouche à la main, avec le débit de l'ADR-0006. Il est lancé à la main, jamais par le cron :
  au début de chaque étape de J3 pour sa plateforme, puis dans la PR qui corrige une refonte si celle-ci touche la
  commune d'un échantillon. Après chaque passage, on relit l'échantillon : aucun particulier ne doit y figurer.
  Les cas que le réel n'offre pas de façon stable (liste vide, ligne ou liste illisible, marqueur absent, date
  fictive, ligne en `dd.mm.yy` disparue du site) sont fabriqués dans les tests par de petites retouches de
  l'échantillon. Les noms de particuliers des tests du masquage restent inventés. Les comportements du réseau (429,
  503, `Retry-After`, délai dépassé, `robots.txt`, plafond de requêtes, redirections) passent par un faux transport
  écrit à la main, comme le faux OpenParlData de J1. Écartés : les pages entières, même compressées (340 ko par page
  i-web, et les menus et textes rédigés d'une commune dans un dépôt public) ; des pages entièrement fabriquées,
  comme pour la DGMR (leur forme ne serait pas celle des plateformes).
- Comme pour toute source, seules les sondes décident d'une panne. La sonde d'une commune scrapée lit sa page de
  liste et y cherche le marqueur de sa plateforme (`icmsTablePastSitzungen` chez i-web, la réponse `coreapi` chez
  Quicksite…). Elle passe une fois par jour, juste avant l'import, et non toutes les 30 minutes (3 840 requêtes
  par jour vers des sites communaux). Une sonde en échec est refaite au passage suivant, et l'import du jour
  attend qu'elle réussisse. Sont des pannes : une erreur HTTP, un délai dépassé, un marqueur absent (refonte du
  site), une page illisible. Une liste vide n'en est pas une (un conseil général entre deux séances, un site qui
  ne garde que les Séances à venir). Une liste dont aucune ligne ne se lit est un import en échec, un élément
  illisible est sauté et noté dans le journal, et une date fictive est importée telle quelle. Une liste n'est vide
  que si rien n'y dit le contraire : une recherche `coreapi` sans document doit annoncer « 0 sur 0 » (un total
  absent n'est pas un total nul, et la pagination continue alors jusqu'à une page sans rien de nouveau), et le bloc du
  module Conseil de Quicksite ne doit contenir aucun lien vers une Séance (`?ID=`) hors des lignes reconnues ; les
  liens du menu ne comptent pas. Un écart partiel va au journal : des documents annoncés mais pas reconnus, une
  recherche qui donne moins de documents distincts que le plus grand total annoncé par ses pages, un lien de Séance dans une
  présentation inconnue, un point d'ordre du jour sans ses cellules ou sans titre (il n'est pas importé). Écartée : la panne
  au premier résultat vide ou inattendu du scraper, qui faisait deux règles et prenait chaque silence pour une
  panne.
- Les issues des communes scrapées (`panne-source`, `import-conseils`, et `a-verifier` pour un conseil sans
  nouvelle Séance, tenue ou annoncée, depuis 9 mois) s'ouvrent par plateforme : une seule issue par sorte, avec la
  liste des communes touchées, que le cron tient à jour. Elle s'ouvre avec la première commune touchée et se
  ferme au retour de la dernière. L'état reste mesuré commune par commune. Écartée : une issue par commune, car
  une refonte de plateforme en ouvrirait des dizaines d'un coup.
- Le rattrapage d'une commune scrapée (ADR-0008) prend tout ce que son site garde, sans plancher. À la différence
  de J1, le passage ordinaire ne lit jamais l'historique, même au premier import d'une commune : sur une
  trentaine de communes ajoutées d'un coup, il ne tiendrait pas dans un passage. L'historique arrive par un
  rattrapage ciblé, lancé à la main sur une plateforme ou une commune : à chaque étape de J3 avant sa mise en
  ligne, puis pour chaque commune ajoutée plus tard. Le rattrapage global, qui relit aussi OpenParlData, ne
  relance pas tous les sites communaux pour autant.
- Le passage ordinaire relit chaque jour les pages de liste en entier. Il ne rouvre les pages d'une Séance ou d'un
  Objet que pour ceux des 6 derniers mois et ceux à venir : un procès-verbal publié plus tard ne s'ajoute qu'au
  rattrapage suivant. Écartés : ne rouvrir que les nouveaux éléments (les procès-verbaux d'un conseil général qui
  siège quatre fois par an manqueraient tous) ; tout rouvrir chaque jour (environ 2 000 pages chez i-web).
- Un site qui ne garde que le présent (les seules Séances à venir) s'archive à partir du premier import ; le passé
  d'avant est perdu, et on ne va pas le chercher ailleurs (Wayback Machine, recueils en PDF). Une Séance qui
  disparaît du site reste dans le dépôt de données (ADR-0017) et ne vaut pas une panne.
- Le rattrapage suit la même règle de débit que le passage ordinaire.
- Les ancien·ne·s élu·e·s nommé·e·s dans les titres rattrapés, absent·e·s de la page des membres actuelle et
  jamais vu·e·s comme auteur·e·s, sont masqué·e·s après une civilité (ADR-0007) : c'est le prix d'un historique
  sans plancher.
- Les communes scrapées sont déclarées dans `sources.json`, une source par commune (`site-<n° OFS>`), comme toute
  source (ADR-0013) : il n'y a pas de registre à part. Chaque source donne sa plateforme, sa variante, sa page de liste
  des Séances (la page sondée), et selon le cas celles des Objets et des membres et les paramètres de sa recherche
  `coreapi`, ou de ses recherches quand la commune sépare ses préavis et ses procès-verbaux en deux pages (Duillier,
  Juriens) : leurs documents sont réunis, puis lus comme ceux d'une seule recherche, leurs pages comptent ensemble
  dans le plafond de requêtes de la commune, et une recherche vide parmi elles met l'import en échec (seule la page
  des Séances est sondée) ; son niveau se déclare dans `conseil.donne` (Objets, préavis ou Séances
  seules), et non d'après ce que l'import trouve.
  Chaque plateforme se déclare une fois, avec ses variantes, leur marqueur de sonde et les niveaux qu'elles
  permettent, dans son module de lecture, que lisent la sonde, l'import et le script de préparation (#202) ; la
  section `plateformes` de `sources.json`, que lit le site, en est la copie, vérifiée par les tests. Une commune non couverte d'une plateforme retenue a aussi sa source, sans conseil ni sonde,
  avec une raison prise dans une liste fermée (« préavis seuls », « rien en ligne », « à la demande de la commune »,
  « le site refuse les robots », « nouveau site pas encore lu », « forme pas encore lue » : le site publie son
  conseil sous une forme que le module de sa plateforme ne lit pas encore, comme des pages rédigées ou une
  recherche documentaire seule). Écartés : un fichier préparé à part, comme
  `hotels-de-ville.csv` (deux déclarations d'une même source) ; la découverte des pages par le cron (une erreur y
  publierait n'importe quelle page).
- Ces déclarations ne changent que par une PR dans le dépôt principal, jamais par le cron. Un script de `pipeline/`
  les prépare une fois en remesurant chaque site (plateforme réelle, variante, pages, plafond de requêtes), puis les
  revérifie à la demande sans les écrire ; le recensement du 20 octobre 2026 reste une mesure datée, non corrigée.
  Ce qui se lit au passage n'y est pas : le /24 (résolu à chaque passage), `robots.txt` et `Crawl-delay`, l'encodage.
  Seul le ralentissement d'un /24 à la main y figure. Ce qui reste à rattraper est un état : le dépôt de données garde
  la date du dernier rattrapage de chaque conseil.
- Les tests du dépôt principal vérifient, sans réseau, que chaque commune déclarée existe dans `communes.json` (une
  fusion qui l'efface fait échouer la PR qui met `communes.json` à jour), qu'un conseil n'a qu'une source, que chaque
  plateforme et variante citées sont déclarées et permettent le niveau déclaré, et qu'une commune non couverte a une
  raison et pas de conseil.
- Une étape de J3 ajoute les sources de sa plateforme dans sa PR, puis un rattrapage ciblé est lancé à la main ; une
  commune ajoutée plus tard suit le même chemin. Après une refonte, la commune reste en panne jusqu'à la PR qui la
  corrige : nouvelles pages, autre plateforme retenue, ou non couverte « nouveau site pas encore lu ».
- Les communes qui disparaissent au 1er janvier 2027 (Le Lieu sur i-web, Lucens sur Quicksite) ne sont pas
  scrapées ; les nouvelles communes entrent comme des communes ajoutées, une fois leur site en ligne et s'il tourne
  sur une plateforme retenue.
