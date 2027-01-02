"""Incidents : les communiqués de la police cantonale vaudoise, lus par le cron dans leur flux RSS (ADR 0021).

Un Incident ne garde que le titre, la date, le lien vers vd.ch et les communes que nomme le titre (ADR 0016) : jamais
le texte du communiqué (ADR 0006), qui n'est même pas lu. Le site ne publie aucun nom de particulier (ADR 0007), et le
lien ne peut pas être raccourci (vd.ch répond 404 sans la fin tirée du titre) : un communiqué qui pourrait nommer une
personne n'est donc jamais écrit, au lieu d'être masqué. Sont écartés (`motif_d_ecart`) :

- les avis de disparition, de recherche de personne et de fugue, par leur lien ou leur titre ;
- un titre que le masquage changerait, ou qui a un mot à majuscule inconnu (`nom_probable`, une règle fermée : ni
  une commune, ni une entité, ni un mot ou un sigle de `VOCABULAIRE`) ; la propriétaire le reprend par son `guid`
  (`corrections.json`, `reprendre`) après l'avoir lu ;
- un lien dont la fin a un mot que le titre n'a pas : la fin d'un ancien titre, qui peut porter un nom.

`incidents.json` garde les Incidents des 90 derniers jours (`FENETRE`) ; l'historique git du dépôt garde les autres.
Le flux ne donne que ses 30 derniers communiqués, sans pagination : ce qui sort du flux par le bas reste dans le
fichier jusqu'à la fin de sa fenêtre, ce qui en est retiré plus haut que son dernier élément en sort aussitôt.

Un retrait (`retraits.json`, ADR 0007) d'un Incident, sous la clé `polcant/<guid>`, le retire du fichier, quelle que
soit sa cible ; une correction de rattachement (`corrections.json`, ADR 0016) retire ou ajoute des communes. Les deux
sont réappliqués à chaque passage, après la lecture du flux.
"""

from __future__ import annotations

import argparse
import functools
import itertools
import json
import re
import xml.etree.ElementTree as ET
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path

import httpx
from pydantic import ValidationError

from conseils import USER_AGENT
from masquage import masquer
from rattachement import COMMUNES_JSON, Repertoire, lire_corrections, plier, rattacher
from retraits import PREFIXE_INCIDENTS, lire_retraits
from schema import Correction, FichierIncidents, Incident, Retrait

FLUX = "https://www.vd.ch/djes/polcant/flux.rss"
ID_SOURCE = "polcant-incidents"
FICHIER_INCIDENTS = "incidents.json"
FENETRE = timedelta(days=90)
# Une date plus loin que ça dans le futur est une erreur de la source : l'élément n'est pas lu.
AVANCE_MAX = timedelta(days=1)
DELAI = 30  # secondes
# Le flux en donne 30 (11 décembre 2026) ; au-delà, on ne lit pas.
MAX_ELEMENTS = 200
# Le flux pèse 88 Ko ; la lecture s'arrête au-delà : ce n'est plus un flux de communiqués.
MAX_OCTETS = 2_000_000
TITRE_MAX = 300
# Le préfixe de la clé d'un Incident dans `retraits.json` et `corrections.json` : `polcant/news-26822`.
PREFIXE_CLE = PREFIXE_INCIDENTS
_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
# Un communiqué de vd.ch : `https://www.vd.ch/…/<n°>-<fin tirée du titre>`.
_LIEN = re.compile(r"^https://www\.vd\.ch/\S*?/\d+-([a-z0-9]+(?:-[a-z0-9]+)*)/?$")
_URL = re.compile(r"^https?://\S+$")
_ESPACES = re.compile(r"\s+")

# Un avis de disparition, de recherche de personne ou de fugue : par son lien (« …/news/26858-avis-de-disparition »,
# même quand le titre ne dit que « APPEL A TEMOIN ») ou par son titre, lu plié (sans accents, en minuscules).
_DISPARITION_LIEN = re.compile(
    r"disparition|disparu|avis-de-recherche|personnes?-recherchees?|recherche-de-personne|fugue"
    r"|manquante?s?\b|avez-vous-vu|sans-nouvelles|donne-de-nouvelles"
)
_DISPARITION_TITRE = re.compile(
    r"\b(?:disparitions?|disparue?s?|avis de recherche|personnes? recherchees?|recherche de personnes?"
    r"|fugues?|fugueu(?:r|se)s?|manquante?s?|portee?s? manquante?s?|avez-vous vu|qui a vu|sans nouvelles"
    r"|(?:plus )?donne de (?:ses )?nouvelles|pas rentree?s?|introuvables?|pas regagne|inquietude pour"
    r"|quitte (?:son|sa|le|la) (?:domicile|foyer|etablissement|ems|institution|famille|maison)"
    r"|vue?s? pour la derniere fois|est rentree? (?:chez|a son|au)|pas ete revue?s?|regagne (?:son|sa) (?:domicile|foyer)"
    r")\b"
)
# Une personne retrouvée ou recherchée (« Un adolescent recherché », « L'enfant a été retrouvé ») : un avis, ou sa
# fin. Le participe seulement, lu avec ses accents (« La police recherche des témoins » et « Recherche de témoins »
# n'en sont pas), sauf dans un titre tout en capitales et dans le lien, qui n'en ont pas ; ni une personne retrouvée
# sans vie, ni une chose ou l'auteur d'un délit (« deux auteurs recherchés »), qui ne sont pas dans la liste.
_PERSONNES = (
    r"(?:adolescente?s?|ados?|enfants?|jeunes?|hommes?|femmes?|personnes?|seniors?|octog[eé]naires?"
    r"|septuag[eé]naires?|nonag[eé]naires?|mineure?s?|filles?|fillettes?|gar[cç]ons?|pensionnaires?"
    r"|r[eé]sidente?s?|patiente?s?|retrait[eé]e?s?)"
)


def _personne_trouvee(e: str) -> re.Pattern[str]:
    return re.compile(
        rf"\b{_PERSONNES}\b(?:\s+\S+){{0,3}}?\s+(?:retrouv{e}e?s?|recherch{e}e?s?)\b"
        r"(?!\s+(?:sans vie|morte?s?|d[eé]c[eé]d[eé]e?s?)\b)"
    )


_PERSONNE_TROUVEE = _personne_trouvee("é")
# Un corps retrouvé (« Homme sans vie retrouvé dans la Thièle », « la personne a été retrouvée, décédée ») est un
# communiqué ordinaire, où que soient ces mots : seul un avis par ses mots ou par son lien l'écarte alors.
_SANS_VIE = re.compile(r"\b(?:sans vie|decedee?s?|morte?s?)\b")
_PERSONNE_TROUVEE_PLIEE = _personne_trouvee("e")

# Les mots à majuscule qu'un titre de la police peut avoir sans nommer personne (pliés, en minuscules, sans
# apostrophe) : mots outils, mots du métier, lieux qui ne sont pas des communes. Écrits à la main, jamais un prénom ni
# un nom de famille courant qui serait aussi un mot (ni « noël », ni « rose », ni « pierre », ni « prudence »). Un
# mot à majuscule qui n'est ni ici, ni une commune, ni une entité, ni un sigle retient le communiqué (`nom_probable`).
VOCABULAIRE = frozenset(
    """
    a au aux avec ce ces cet cette dans de des du d en et l la le les leur ou par pas plus pour quand que qui quoi sur
    un une sous vers apres avant entre depuis pendant contre chez sans ni mais deja encore tres trop tout toute tous
    toutes comment pourquoi ou alors ainsi aussi bien mal non oui voici voila
    deux trois quatre cinq six sept huit neuf dix onze douze quinze vingt trente cent cents mille plusieurs nombreux
    nombreuses quelques aucun aucune premier premiere premiers dernier derniere derniers nouvel nouvelle nouveau
    nouveaux nouvelles grand grande grands grandes gros grosse grave graves important importante importants
    accident accidents incendie incendies feu feux explosion explosions collision collisions carambolage embardee
    sortie chute chutes noyade deces drame drames mort morts mortel mortelle mortels blesse blesses blessee blessees
    victime victimes cambriolage cambriolages cambrioleur cambrioleurs vol vols voleur voleurs brigandage brigandages
    braquage braquages agression agressions rixe rixes bagarre bagarres altercation altercations violence violences
    menace menaces escroquerie escroqueries arnaque arnaques fraude fraudes escroc escrocs trafic trafics stupefiants
    drogue drogues cannabis cocaine interpellation interpellations interpelle interpelles interpellee interpellees
    arrestation arrestations arrete arretes condamne condamnes condamnation enquete enquetes appel appels temoin
    temoins avis communique communiques information informations prevention campagne campagnes conseil conseils
    securite controle controles radar radars vitesse exces alcool chauffard chauffards conducteur conductrice
    conducteurs automobiliste automobilistes motard motards cycliste cyclistes pieton pietons pietonne pietonnes
    trottinette trottinettes voiture voitures vehicule vehicules camion camions moto motos bus train trains tram
    route routes routier routiere routieres autoroute autoroutes tunnel pont circulation bouchon bouchons
    perturbation perturbations chantier chantiers fermeture fermetures deviation deviations manifestation
    manifestations manifestant manifestants rassemblement rassemblements cortege match matchs hockey football ski
    sport supporters supporter police polices policier policiers policiere gendarmerie gendarme gendarmes agents
    sauvetage secours pompiers ambulance helicoptere intervention interventions operation operations dispositif
    mesure mesures intrusion cyberattaque cybercriminalite informatique internet faux fausse fausses home-jacking
    car-jacking nuit nuits journee journees jour jours week-end soiree matin semaine mois annee an ete hiver
    printemps automne paques halloween carnaval fete fetes festival marathon course courses foire marche marches
    ville canton cantonal cantonale cantonaux commune communes region quartier gare centre prison ecole ecoles
    hopital chateau lac montagne montagnes foret plage port aeroport frontiere douane douanes suisse romande vaud
    vaudois vaudoise valais valaisan valaisanne fribourg fribourgeois geneve genevois neuchatel berne jura alpes
    prealpes riviera lavaux chablais broye cote nord sud est ouest plans
    autorite autorites justice ministere public tribunal mineur mineurs homme hommes femme femmes personne personnes
    jeune jeunes enfant enfants adolescent adolescente adolescents adolescentes individu individus suspect suspects
    auteur auteurs chien chiens animal animaux faune chasse braconnage arme armes armurerie armureries bijouterie
    bijouteries commerce commerces magasin magasins banque banques butin argent plainte plaintes signalement
    signalements danger dangers vigilance rappel rappels recommandations bilan statistiques chiffres rapport hausse
    baisse record interdiction attentat harcelement cybersecurite piratage hameconnage attention alerte alertes
    cambriolage dans le viseur succes echec retour suite fin debut point etat
    chuv ofrou epfl unil tpf tpg mbc tl cff sbb ems fc hc tcs sdis apea udc plr pdc ps bcv rts ofs onu ue vd ch
    uefa uci fifa lcr epo orca qr eco sms co be fr ge vs ne
    il elle ils elles on nous vous votre vos notre nos son sa ses se ne je tu mon ma mes leurs y ceci cela ca soyez
    lundi mardi mercredi jeudi vendredi samedi dimanche janvier fevrier mars avril mai juin juillet aout septembre
    octobre novembre decembre ascension pentecote brandons vacances rentree
    tentative tentatives corps intemperies contresens championnat championnats crue crues debordement debordements
    mine mines action actions conference conferences services service zone zones identification loi lois poste
    postes retablissement issue hold-up etablissement etablissements prise prises delit delits prealerte fuite fuites
    effraction effractions mise mises mis emeute emeutes mobilite observer ralentir ralentissez panneau panneaux
    golf kids bike challenge bureau bureaux president presidente graffiti graffitis boire roulez refus cure
    degivrez visibilite invitation invitations jet retrait retraits reouverture lumiere lumieres vente ventes
    evacuation evacuations panne pannes rave party toujours centrale eau eaux chasseur chasseurs exercice exercices
    traite gran fondo decouverte double tags court-circuit malaise risque risques academie jazz tour tours
    protegeons-nous arretez-vous reflechissez mobilisation patrouille patrouilles levee bouclage meurtre meurtres
    homicide homicides tentatives brigade brigades fusillade coups feu-vert perte pertes maitrise glissade
    avalanche avalanches eboulement crash crashs atterrissage parapente parapentiste deltaplane noye noyes
    baignade randonneur randonneurs randonneuse alpiniste alpinistes skieur skieurs skieuse grimpeur
    vehicule-ventouse fourgon fourgons tracteur tracteurs remorque autocar autocars velo velos scooter scooters
    gaz fumee fumees odeur pollution hydrocarbures produit produits chimique chimiques inondation inondations
    orage orages tempete tempetes neige verglas grele vent vents canicule secheresse foudre seisme
    ukraine israel europe depart attouchement attouchements deploiement apprehension diablement safe ride club clubs
    gymnase gymnases ii iii iv vi vii viii ix xi xii usage ouverture
    vision amendes coup sequestre sequestres sequestration decouverte decouvertes receleur receleurs zadiste zadistes
    ancien ancienne battoir penitencier ivresse tir tirs glissement rodeo rodeos enlevement ensemble chalet chalets
    liberez degivrez covid casino affaire troubles durant restaurant aviation civile fait microsoft
        """.split()  # noqa: SIM905 (une liste de mots se relit mieux en texte)
)
# Les localités vaudoises qui ne sont pas des communes, et les lieux voisins (pliés, en minuscules, sans apostrophe,
# sans article) : un communiqué les nomme souvent au lieu de la commune (« Accident aux Diablerets »). Écrits à la
# main, sans aucun prénom (ni « blanche », ni « jean ») : un nom de famille qui en serait un passe, comme une commune.
LIEUX = frozenset(
    """
    diablerets etivaz sepey mosses lecherette sentier brassus pont lieu charbonnieres solliat orient sechey bioux
    rasses auberson savatan saint-triphon st-triphon morcles lavey-les-bains rochers-de-naye jaman glion caux
    territet clarens chernex brent chailly vers-l-eglise vers-leglise villard-sur-chamby forclaz cour-au-chantre
    malley ouchy vidy bellerive chamblandes rosiaz maladiere lausanne-maladiere flon sallaz blecherette bruyeres
    villars villars-sur-ollon bretaye solalex anzeindaz taveyanne pillon marchairuz mollendruz mont-pelerin
    mont-tendre dole barillette glacier saint-legier-village st-legier-village plans-sur-bex les-plans-sur-bex
    chesieres arveyes huemoz frenieres gryon-village leysin-village mont-soleil chalet-a-gobet vers-chez-les-blanc
    montheron sauvabelin bourdonnette malley-lumieres ecublens-epfl
    rhone leman broye orbe venoge thiele aubonne promenthouse dent naye jura alpes chasseral
    bienne bale berne geneve fribourg morat estavayer-le-lac vaumarcus neuchatel sion monthey martigny
    saint-maurice st-maurice yvonand-plage annemasse thonon evian pontarlier vallorbe-gare
    pays pays-denhaut pays-d-enhaut lacs ormonts ormont-dessous dormonts-dessous
    swisscom servette romandie palezieux-village burier oex bois-mermet ormonts-dessous saint-legier st-legier
    croisee bochuz chauderon joux terre-sainte montagny-sur-yverdon france italie pays-bas afghanistan
    """.split()  # noqa: SIM905 (une liste de mots se relit mieux en texte)
)
# Les noms de plusieurs mots qui ne nomment personne (« Fête des Vignerons », « Vallée de Joux ») : masqués avant la
# règle, quels que soient leurs mots.
ENTITES = frozenset(
    {
        "via sicura",
        "lac leman",
        "jazz festival",
        "paleo festival",
        "black friday",
        "fete des vignerons",
        "tour de romandie",
        "tour de france",
        "super league",
        "marches de noel",
        "marche de noel",
        "giron des jeunesses",
        "grand tetras",
        "vallee de joux",
        "nouvel an",
        "comptoir suisse",
        "nez rouge",
        "coupe du monde",
        "route cantonale",
        "portes ouvertes",
        "centre hospitalier universitaire vaudois",
        "pere noel",
    }
)
# Un mot à majuscule après ce mot est le nom d'une chose (« Tempête Ciara »).
_AVANT_UN_NOM_DE_CHOSE = frozenset({"tempete"})
# Un mot du titre.
_MOT = re.compile(r"[^\s,;:!?«»()\"“”/–—]+")
_APOSTROPHES = re.compile(r"['’‘]")
# L'élision d'un mot (« L'Isle » est une commune, « l'alcool » un mot, « d'Arx » un nom).
_ELISION = re.compile(r"^(?:[cdjlmnst]|qu|jusqu|lorsqu|puisqu)['’‘]", re.IGNORECASE)


class FluxIllisible(Exception):
    """Le flux n'est pas un flux RSS lisible : rien n'est écrit, la source compte un échec."""


@dataclass(frozen=True)
class Communique:
    """Un élément du flux, tel que lu : rien de son texte."""

    id: str
    titre: str
    date: datetime
    lien: str


@dataclass(frozen=True)
class Lecture:
    """Ce que le flux a donné : les communiqués lisibles, et combien d'éléments ont été écartés faute de `guid`, de
    titre, de date ou de lien lisible."""

    communiques: list[Communique]
    illisibles: int
    # Tous les `guid` du flux, éléments illisibles compris : un Incident encore dans le flux n'en a pas été retiré.
    vus: frozenset[str] = frozenset()


def _texte(element: ET.Element, balise: str) -> str:
    return _ESPACES.sub(" ", element.findtext(balise) or "").strip()


def _date(texte: str) -> datetime | None:
    try:
        d = parsedate_to_datetime(texte)
    except (TypeError, ValueError, IndexError):
        return None
    if d is None or d.tzinfo is None:
        return None
    return d.astimezone(UTC)


def lire_flux(contenu: bytes) -> Lecture:
    """Les communiqués du flux, dans son ordre. Lève `FluxIllisible` si ce n'est pas du XML ou s'il n'a pas de
    `channel`. Un élément sans `guid` utilisable, sans titre, sans date ou sans lien est compté, pas lu."""
    try:
        racine = ET.fromstring(contenu)
    except ET.ParseError as e:
        raise FluxIllisible("flux illisible") from e
    canal = racine.find("channel")
    if canal is None:
        raise FluxIllisible("canal absent")
    communiques: list[Communique] = []
    illisibles = 0
    vus: set[str] = set()
    for element in canal.findall("item")[:MAX_ELEMENTS]:
        id_ = _texte(element, "guid")
        titre = _texte(element, "title")[:TITRE_MAX].strip()
        date = _date(_texte(element, "pubDate"))
        lien = _texte(element, "link")
        if _ID.match(id_):
            vus.add(id_)
        if not _ID.match(id_) or not titre or date is None or not _URL.match(lien):
            illisibles += 1
            continue
        communiques.append(Communique(id=id_, titre=titre, date=date, lien=lien))
    return Lecture(communiques, illisibles, frozenset(vus))


def est_avis_de_disparition(titre: str, lien: str) -> bool:
    """Vrai pour un avis de disparition, de recherche de personne ou de fugue, qui n'est jamais écrit, ni repris :
    par son lien, par ses mots (`_DISPARITION_TITRE`), ou par une personne retrouvée ou recherchée
    (`_PERSONNE_TROUVEE`)."""
    if _DISPARITION_LIEN.search(lien.lower()) or _DISPARITION_TITRE.search(plier(titre).lower()):
        return True
    m = _LIEN.match(lien)
    fin = m.group(1).replace("-", " ") if m else ""
    if _SANS_VIE.search(plier(titre).lower()) or _SANS_VIE.search(fin):
        return False
    if titre.isupper() and _PERSONNE_TROUVEE_PLIEE.search(plier(titre).lower()):
        return True
    if not titre.isupper() and _PERSONNE_TROUVEE.search(titre.lower()):
        return True
    return _PERSONNE_TROUVEE_PLIEE.search(fin) is not None


def _variantes(nom: str) -> set[str]:
    """Les façons dont la police écrit une commune : sans son article (« Mont-sur-Lausanne », « Chenit »), « St- »
    et « Ste- » pour « Saint- » et « Sainte- », espaces et « - » en tirets (« Blonay-St-Légier »)."""
    formes = {nom, _APOSTROPHES.sub("", nom), nom.replace(" - ", "-").replace(" ", "-")}
    formes |= {f[len(a) :] for f in formes for a in ("le ", "la ", "les ", "l'", "l’") if f.startswith(a)}
    formes |= {f.replace("sainte-", "ste-").replace("saint-", "st-") for f in formes}
    return {_APOSTROPHES.sub("", f) for f in formes} | formes


@functools.cache
def _communes_pliees() -> frozenset[str]:
    """Les noms des communes vaudoises, actuelles et anciennes, pliés : un mot à majuscule qui en est une n'est pas un
    prénom."""
    noms: set[str] = set()
    for c in json.loads(COMMUNES_JSON.read_text(encoding="utf-8")):
        for nom in [c["nom"], *(a["nom"] for a in c.get("anciens", []))]:
            noms.add(plier(nom).lower())
            noms.add(plier(nom.split(" (")[0]).lower())  # « Saint-Saphorin (Lavaux) » s'écrit aussi sans précision
            noms.add(_APOSTROPHES.sub("", plier(nom.split(" (")[0]).lower()))  # « LIsle », comme `_plie`
            noms |= _variantes(plier(nom.split(" (")[0]).lower())
    return frozenset(noms)


@functools.cache
def numeros_ofs() -> frozenset[int]:
    """Les n° OFS des communes que le site connaît (`communes.json`)."""
    return frozenset(c["bfs"] for c in json.loads(COMMUNES_JSON.read_text(encoding="utf-8")))


def _majuscule(mot: str) -> bool:
    return mot[:1].isupper()


def _plie(mot: str) -> str:
    return plier(_APOSTROPHES.sub("", mot)).lower().rstrip(".")


def _nom(mot: str) -> bool:
    """Un mot qui peut être un prénom ou un nom : à majuscule, sans chiffre (« A9 », « A1 » sont des routes)."""
    return _majuscule(mot) and not any(ch.isdigit() for ch in mot)


@functools.cache
def _entites_mots() -> tuple[frozenset[tuple[str, ...]], list[int]]:
    """Les entités de `ENTITES` et les communes de plusieurs mots (« La Rippe », « Le Chenit »), mot par mot, pliées ;
    et leurs longueurs, de la plus longue à la plus courte."""
    noms = {tuple(e.split()) for e in ENTITES}
    noms |= {tuple(_plie(m) for m in _MOT.findall(c)) for c in _communes_pliees()}
    noms = {n for n in noms if len(n) > 1}
    return frozenset(noms), sorted({len(n) for n in noms}, reverse=True)


def sans_entites(titre: str) -> str:
    """Le titre où chaque entité de `ENTITES` (« Fête des Vignerons »), et chaque mot à majuscule qui suit un mot de
    `_AVANT_UN_NOM_DE_CHOSE` (« Tempête Ciara »), est remplacé par « entité » en minuscules : ni un prénom, ni un nom
    pour les règles qui suivent."""
    entites, longueurs = _entites_mots()
    jetons = list(_MOT.finditer(titre))
    plies = [_plie(j.group()) for j in jetons]
    remplaces: list[tuple[int, int]] = []
    k = 0
    while k < len(jetons):
        n = next((n for n in longueurs if k + n <= len(plies) and tuple(plies[k : k + n]) in entites), 0)
        if n:
            remplaces.append((jetons[k].start(), jetons[k + n - 1].end()))
            k += n
            continue
        if plies[k] in _AVANT_UN_NOM_DE_CHOSE:
            fin = k + 1
            while fin < len(jetons) and _nom(jetons[fin].group()):
                fin += 1
            if fin > k + 1:
                remplaces.append((jetons[k].start(), jetons[fin - 1].end()))
                k = fin
                continue
        k += 1
    for debut, fin in reversed(remplaces):
        titre = f"{titre[:debut]}entité{titre[fin:]}"
    return titre


# Les caractères invisibles qu'un titre peut porter (« \u200bTour »).
_INVISIBLES = re.compile("[\u200b-\u200d\u2060\ufeff]")
# Une initiale (« J. »), qui n'est jamais un mot connu, même quand sa lettre en est un (« A. Dupont »).
_INITIALE = re.compile(r"^\w\.$")


def _mot_connu(mot: str, communes: frozenset[str]) -> bool:
    """Un mot qui ne nomme personne : une commune (« L'Isle », « Yverdon-les-Bains »), un mot sans aucune capitale ou
    à chiffre (« A9 »), un mot ou un sigle de `VOCABULAIRE`, en capitales ou non (« APPEL », « CFF »), lu après son
    élision (« l'Autoroute », mais « d'Olivier » ne l'est pas) ; un mot à tirets dont chaque partie en est un
    (« Plans-sur-Bex »). Jamais une initiale, ni trois capitales qui ne sont pas un sigle connu (« LÉA »)."""
    if _INITIALE.match(mot):
        return False
    if _plie(mot) in communes:
        return True
    reste = _ELISION.sub("", mot)
    if reste != mot:
        return _mot_connu(reste, communes)
    if not any(ch.isupper() for ch in mot) or any(ch.isdigit() for ch in mot):
        return True
    if _plie(mot) in VOCABULAIRE or _plie(mot) in LIEUX:
        return True
    parties = [p for p in mot.split("-") if p]
    return len(parties) > 1 and all(_mot_connu(p, communes) for p in parties)


def nom_probable(titre: str) -> bool:
    """Vrai quand le titre a un mot à majuscule qui n'est pas connu (`_mot_connu`), hors des entités de `ENTITES` :
    un prénom, un nom de famille, une initiale (« J. »), un nom en capitales (« DUPONT »), mais aussi un lieu ou une
    marque que la liste n'a pas. La règle est fermée : dans le doute, le communiqué est retenu, compté comme non
    repris, et la propriétaire le reprend par son `guid` (`corrections.json`, `reprendre`) après l'avoir lu. Vrai
    aussi pour un mot connu qui sert de nom (`_sert_de_nom`, un âge après un nom). Passent : un nom qui est aussi une commune ou un
    mot de la liste, ailleurs qu'à ces places (« Hommage à Petit »), et un nom écrit sans majuscule."""
    communes = _communes_pliees()
    texte = sans_entites(_INVISIBLES.sub("", titre))
    jetons = list(_MOT.finditer(texte))
    if not all(_mot_connu(j.group(), communes) for j in jetons):
        return True
    if any(_nom(j.group()) and _lieu(j.group(), communes) and _AGE.match(texte, j.end()) for j in jetons):
        return True
    # Deux mots séparés par une espace seule : « Villeneuve – Roche » ou « Essert-Pittet/Vallorbe » sont un trajet.
    return any(
        not texte[a.end() : b.start()].strip()
        and _sert_de_nom(a.group(), b.group(), communes, premier=_ouvre_une_phrase(texte, a.start()))
        for a, b in itertools.pairwise(jetons)
    )


def _ouvre_une_phrase(texte: str, debut: int) -> bool:
    """Vrai pour un mot qui ouvre le titre ou une phrase (« … à Yverdon. Suspect appréhendé ») : sa majuscule n'en
    fait pas un nom."""
    avant = texte[:debut].rstrip()
    return not avant or avant[-1] in ".!?:–—-«\""


# Ce qu'on dit d'une personne, juste après son nom (« Forel interpellé à Bex »), plié.
_SUR_UNE_PERSONNE = re.compile(
    r"^(?:interpellee?s?|arretee?s?|blessee?s?|retrouvee?s?|condamnee?s?|decedee?s?|tuee?s?|agressee?s?"
    r"|apprehendee?s?|inculpee?s?|accusee?s?|prevenue?s?|recherchee?s?|disparue?s?|mort|morte"
    r"|honoree?s?|decoree?s?|recue?s?|nommee?s?|promue?s?|elue?s?)$"
)
# Un grade ou une fonction, juste avant un nom (« le gendarme Forclaz », « l'adjudant Bellerive »), plié.
_GRADE = re.compile(
    r"^(?:gendarmes?|agente?s?|appointee?s?|caporale?s?|sergente?s?|adjudante?s?|brigadiere?s?|lieutenante?s?"
    r"|capitaines?|majors?|colonels?|commandante?s?|inspecteur|inspectrice|commissaires?|procureure?s?|juges?"
    r"|presidente?s?|syndique?s?|municipale?s?|docteure?s?|directeur|directrice|chef|cheffe|madame|monsieur)$"
)
# Un âge mis après un nom, entre virgules ou en fin de titre : « Glion Chailly, 82 ans, … » (pas « Morges, 10 ans de
# prévention »).
_AGE = re.compile(r"\s*,\s*\d{1,3}\s*ans\s*(?:,|$)")


def _lieu(mot: str, communes: frozenset[str]) -> bool:
    """Une commune ou un lieu de `LIEUX`, souvent aussi un nom de famille du canton (« Forel », « Auberson »)."""
    return _plie(mot) in communes or _plie(mot) in LIEUX


def _sert_de_nom(a: str, b: str, communes: frozenset[str], *, premier: bool) -> bool:
    """Vrai quand un mot connu sert de nom de personne : deux communes ou lieux côte à côte (« Constantine
    Roche »), une commune, un lieu, ou un mot des listes qui n'ouvre pas le titre, juste avant ce qu'on dit d'une
    personne (« Forel interpellé », « Auberson interpellé », « Morat condamné ») ; un mot à majuscule juste après un
    grade (« le gendarme Forclaz »)."""
    if _nom(b) and _GRADE.match(_plie(_ELISION.sub("", a))):
        return True
    if not _nom(a):
        return False
    lieu = _lieu(a, communes)
    if lieu and _nom(b) and _lieu(b, communes):
        return True
    return (lieu or not premier) and _SUR_UNE_PERSONNE.match(_plie(b)) is not None


def _mots(texte: str) -> set[str]:
    """Les mots du titre comme vd.ch peut les écrire dans le lien : apostrophe retirée (« lautoroute ») ou devenue un
    tiret (« d-oex »), « œ » et « æ » en deux lettres ou en une (« manoeuvre », « manuvre »)."""
    plie = plier(texte).lower().replace("æ", "ae")
    mots: set[str] = set()
    for variante in (_APOSTROPHES.sub("", plie), _APOSTROPHES.sub(" ", plie)):
        for mot in re.findall(r"[a-z0-9]+", variante):
            mots |= {mot, mot.replace("oe", "o"), mot.replace("ae", "a"), mot.replace("oe", "")}
    return mots


def lien_hors_titre(titre: str, lien: str) -> bool:
    """Vrai quand la fin du lien (tirée par vd.ch du titre de la première publication) a un mot que le titre n'a pas,
    apostrophes retirées comme vd.ch les retire : un titre changé depuis, dont l'ancien pouvait nommer quelqu'un."""
    m = _LIEN.match(lien)
    return m is None or not set(m.group(1).split("-")) <= _mots(titre)


def motif_d_ecart(titre: str, lien: str) -> str | None:
    """Pourquoi un communiqué n'est jamais écrit : `avis` (de disparition, de recherche, de fugue), `nom` (le masquage
    changerait le titre, ou il a un nom probable), `lien` (la fin du lien n'est pas tirée du titre) ; `None` sinon."""
    if est_avis_de_disparition(titre, lien):
        return "avis"
    if masquer(titre) != titre or nom_probable(titre):
        return "nom"
    if lien_hors_titre(titre, lien):
        return "lien"
    return None


def motif_apres_reprise(titre: str, lien: str, correction: Correction | None) -> str | None:
    """`motif_d_ecart`, sauf pour un communiqué que la propriétaire a repris (`reprendre` dans `corrections.json`)
    après l'avoir lu : seul le motif `nom` se reprend, et seulement quand le masquage ne changerait pas le titre. Un
    avis de disparition et un lien hors du titre ne se reprennent pas."""
    motif = motif_d_ecart(titre, lien)
    if motif == "nom" and correction is not None and correction.reprendre and masquer(titre) == titre:
        return None
    return motif


def incident(communique: Communique, repertoire: Repertoire | None = None) -> Incident:
    """L'Incident d'un communiqué déjà retenu (`motif_d_ecart` vaut `None`) : son titre, sa date, son lien, les
    communes que nomme son titre. Lève `ValidationError` pour un élément que le schéma refuse."""
    communes = [c.ofs for c in rattacher(communique.titre, "titre", repertoire)]
    return Incident(
        id=communique.id, titre=communique.titre, date=communique.date, lien=communique.lien, communes=communes
    )


def cle(incident_id: str) -> str:
    """La clé d'un Incident dans `retraits.json` et `corrections.json`."""
    return f"{PREFIXE_CLE}/{incident_id}"


def corriger(i: Incident, correction: Correction | None = None, repertoire: Repertoire | None = None) -> Incident:
    """`i` avec les communes que nomme son titre, moins celles que `correction` retire, plus celles qu'elle ajoute (en
    fin de liste) parmi les communes que le site connaît. Recalculées à chaque passage : une correction retirée du
    fichier se défait au passage suivant."""
    communes = [c.ofs for c in rattacher(i.titre, "titre", repertoire)]
    if correction is not None:
        communes = [o for o in communes if o not in correction.retirer]
        connues = numeros_ofs()
        communes += [o for o in dict.fromkeys(correction.ajouter) if o not in communes and o in connues]
    return i if communes == i.communes else Incident.model_validate({**i.model_dump(), "communes": communes})


@dataclass(frozen=True)
class Tri:
    """Ce qu'un passage garde, et les `guid` qu'il écarte, avec leur motif : jamais leur titre."""

    incidents: list[Incident]
    ecartes: dict[str, str] = field(default_factory=dict)


def trier(
    archive: Mapping[str, Incident],
    communiques: Iterable[Communique],
    maintenant: datetime,
    repertoire: Repertoire | None = None,
    retraits: Mapping[str, list[Retrait]] | None = None,
    corrections: Mapping[str, Correction] | None = None,
    vus: Iterable[str] | None = None,
) -> Tri:
    """Les Incidents après la lecture du flux, et les communiqués écartés (`motif_d_ecart`, `retrait`, `date`).

    Partent de l'archive : ce qui a passé ses 90 jours ; ce qui est plus récent que le plus ancien communiqué du flux
    sans y être (`vus` : tous les `guid` du flux, éléments illisibles compris), donc retiré par la police ; ce que les
    règles d'écart refusent désormais. Puis chaque communiqué du flux dans la fenêtre remplace l'Incident du même
    `guid`, et un communiqué écarté retire celui de l'archive. Un retrait retire l'Incident ; une correction change ses
    communes, ou reprend un communiqué que la règle des noms retenait (`motif_apres_reprise`). Du plus récent au plus
    ancien (à égalité, par `guid`)."""
    communiques = list(communiques)
    retraits = retraits or {}
    corrections = corrections or {}
    vus = set(vus) if vus is not None else {c.id for c in communiques}
    limite = maintenant - FENETRE
    futur = maintenant + AVANCE_MAX
    plus_ancien = min((c.date for c in communiques), default=None)
    garde: dict[str, Incident] = {}
    ecartes: dict[str, str] = {}
    for i in archive.values():
        retire = plus_ancien is not None and i.date > plus_ancien and i.id not in vus
        reprise = corrections.get(cle(i.id))
        if limite <= i.date <= futur and not retire and motif_apres_reprise(i.titre, i.lien, reprise) is None:
            garde[i.id] = i
    for c in communiques:
        motif = motif_apres_reprise(c.titre, c.lien, corrections.get(cle(c.id)))
        motif = motif or ("date" if c.date > futur else None)
        if motif is not None:
            ecartes[c.id] = motif
            garde.pop(c.id, None)
        elif c.date >= limite:
            try:
                garde[c.id] = incident(c, repertoire)
            except ValidationError:
                ecartes[c.id] = "schéma"
                garde.pop(c.id, None)
    for id_ in [i for i in garde if cle(i) in retraits]:
        ecartes[id_] = "retrait"
        del garde[id_]
    corriges = [corriger(i, corrections.get(cle(i.id)), repertoire) for i in garde.values()]
    return Tri(sorted(corriges, key=lambda i: (i.date, i.id), reverse=True), ecartes)


def importer(
    archive: Mapping[str, Incident],
    communiques: Iterable[Communique],
    maintenant: datetime,
    repertoire: Repertoire | None = None,
    retraits: Mapping[str, list[Retrait]] | None = None,
    corrections: Mapping[str, Correction] | None = None,
    vus: Iterable[str] | None = None,
) -> list[Incident]:
    """Les Incidents que `trier` garde."""
    return trier(archive, communiques, maintenant, repertoire, retraits, corrections, vus).incidents


class ArchiveIllisible(Exception):
    """`incidents.json` existe mais ne se lit pas : il n'est pas écrasé, la source compte un échec."""


def lire_archive(depot: Path) -> dict[str, Incident]:
    """Les Incidents de `incidents.json` dans le clone ; aucun s'il n'existe pas encore. Lève `ArchiveIllisible` s'il
    existe sans être lisible (tronqué, autre version) : l'écraser perdrait les Incidents sortis du flux."""
    chemin = depot / FICHIER_INCIDENTS
    try:
        contenu = chemin.read_bytes()
    except FileNotFoundError:
        return {}
    try:
        fichier = FichierIncidents.model_validate_json(contenu)
    except ValidationError as e:
        raise ArchiveIllisible from e
    return {i.id: i for i in fichier.incidents}


@dataclass(frozen=True)
class Bilan:
    """Ce qu'un passage a fait des Incidents. `motif` : la cause d'un échec, `None` si le flux a été lu. `ecartes` :
    les `guid` écartés et leur motif, jamais leur titre."""

    motif: str | None
    ecrit: bool = False
    incidents: int = 0
    rattaches: int = 0
    illisibles: int = 0
    ecartes: dict[str, str] = field(default_factory=dict)


# Les motifs d'écart qui comptent comme « non repris » : ce qui pourrait nommer quelqu'un, pas un retrait, une date à
# venir ou un élément que le schéma refuse.
MOTIFS_NON_REPRIS = frozenset({"avis", "nom", "lien"})


def non_repris(ecartes: Mapping[str, str]) -> int:
    """Combien de communiqués lus ne sont pas repris parce qu'ils pourraient nommer quelqu'un."""
    return sum(1 for motif in ecartes.values() if motif in MOTIFS_NON_REPRIS)


def ecrire(depot: Path, incidents: list[Incident], genere: datetime, lus: int = 0, ecartes: int = 0) -> bool:
    """Écrit `incidents.json` si la liste ou les nombres de communiqués lus et non repris ont changé ; rend vrai s'il
    l'a écrit."""
    chemin = depot / FICHIER_INCIDENTS
    if chemin.exists():
        ancien = FichierIncidents.model_validate_json(chemin.read_bytes())
        if (ancien.incidents, ancien.lus, ancien.non_repris) == (incidents, lus, ecartes):
            return False
    fichier = FichierIncidents(version=1, genere=genere, incidents=incidents, lus=lus, non_repris=ecartes)
    chemin.write_text(fichier.model_dump_json(indent=2) + "\n", encoding="utf-8")
    return True


def telecharger(client: httpx.Client) -> bytes:
    """Le flux, en une requête sans nouvel essai, lu par morceaux jusqu'à `MAX_OCTETS`. Lève `httpx.HTTPError` ou
    `FluxIllisible` (réponse trop lourde)."""
    with client.stream("GET", FLUX, timeout=DELAI, headers={"User-Agent": USER_AGENT}, follow_redirects=True) as r:
        r.raise_for_status()
        morceaux: list[bytes] = []
        taille = 0
        for morceau in r.iter_bytes():
            taille += len(morceau)
            if taille > MAX_OCTETS:
                raise FluxIllisible("réponse trop lourde")
            morceaux.append(morceau)
    return b"".join(morceaux)


def importer_les_incidents(depot: Path, client: httpx.Client, maintenant: datetime) -> Bilan:
    """Lit le flux et met à jour `incidents.json` dans le clone, retraits et corrections du dépôt appliqués. Ne change
    rien, et rend la cause de l'échec : un `retraits.json` ou un `corrections.json` invalide (un nom retiré ne doit pas
    revenir), un flux injoignable, illisible ou sans aucun communiqué lisible (un échec de la source, pas une liste
    vide), un `incidents.json` illisible (l'écraser perdrait ce qui est sorti du flux)."""
    try:
        retraits = lire_retraits(depot)
    except ValidationError:
        return Bilan("retraits.json invalide")
    try:
        corrections = lire_corrections(depot)
    except ValidationError:
        return Bilan("corrections.json invalide")
    try:
        lecture = lire_flux(telecharger(client))
    except httpx.TimeoutException:
        return Bilan("délai dépassé")
    except httpx.HTTPStatusError as e:
        return Bilan(f"HTTP {e.response.status_code}")
    except httpx.HTTPError:
        return Bilan("connexion impossible")
    except FluxIllisible as e:
        return Bilan(str(e))
    if not lecture.communiques:
        return Bilan("flux vide", illisibles=lecture.illisibles)
    try:
        archive = lire_archive(depot)
    except ArchiveIllisible:
        return Bilan("incidents.json illisible", illisibles=lecture.illisibles)
    tri = trier(archive, lecture.communiques, maintenant, None, retraits, corrections, lecture.vus)
    ecrit = ecrire(depot, tri.incidents, maintenant, len(lecture.communiques), non_repris(tri.ecartes))
    return Bilan(
        None,
        ecrit=ecrit,
        incidents=len(tri.incidents),
        rattaches=sum(1 for i in tri.incidents if i.communes),
        illisibles=lecture.illisibles,
        ecartes=tri.ecartes,
    )


def main(argv: list[str] | None = None) -> None:
    """La vérification locale d'un retrait ou d'une reprise (`docs/retrait.md`, `docs/reprise-incident.md`)."""
    parser = argparse.ArgumentParser(description="Importe les Incidents dans un clone du dépôt de données, sans push.")
    parser.add_argument("--depot", type=Path, required=True, help="clone local du dépôt de données")
    args = parser.parse_args(argv)
    with httpx.Client() as client:
        bilan = importer_les_incidents(args.depot.resolve(), client, datetime.now(UTC))
    if bilan.motif is not None:
        raise SystemExit(f"Import des Incidents en échec, rien n'est écrit : {bilan.motif}")
    for id_, motif in sorted(bilan.ecartes.items()):
        print(f"{cle(id_)} : {motif}")
    print(f"{bilan.incidents} Incident(s), {len(bilan.ecartes)} écarté(s)")


if __name__ == "__main__":
    main()
