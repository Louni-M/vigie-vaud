"""Incidents : les communiqués de la police cantonale vaudoise, lus par le cron dans leur flux RSS (ADR 0021).

Un Incident ne garde que le titre, la date, le lien vers vd.ch et les communes que nomme le titre (ADR 0016) : jamais
le texte du communiqué (ADR 0006), qui n'est même pas lu. Le site ne publie aucun nom de particulier (ADR 0007), et le
lien ne peut pas être raccourci (vd.ch répond 404 sans la fin tirée du titre) : un communiqué qui pourrait nommer une
personne n'est donc jamais écrit, au lieu d'être masqué. Sont écartés (`motif_d_ecart`) :

- les avis de disparition, de recherche de personne et de fugue, par leur lien ou leur titre ;
- un titre que le masquage changerait, ou qui a deux mots à majuscule de suite qui ne sont ni une commune, ni un
  article suivi d'un nom, ni une entité connue (« Jean Dupont », « DUPONT Jean », « J. Dupont », « Marie von Arx ») ;
- un lien dont la fin a un mot que le titre n'a pas : la fin d'un ancien titre, qui peut porter un nom.

`incidents.json` garde les Incidents des 90 derniers jours (`FENETRE`) ; l'historique git du dépôt garde les autres.
Le flux ne donne que ses 30 derniers communiqués, sans pagination : ce qui sort du flux par le bas reste dans le
fichier jusqu'à la fin de sa fenêtre, ce qui en est retiré plus haut que son dernier élément en sort aussitôt.

Un retrait (`retraits.json`, ADR 0007) d'un Incident, sous la clé `polcant/<guid>`, le retire du fichier, quelle que
soit sa cible ; une correction de rattachement (`corrections.json`, ADR 0016) retire ou ajoute des communes. Les deux
sont réappliqués à chaque passage, après la lecture du flux.
"""

from __future__ import annotations

import functools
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
    r"disparition|disparu|avis-de-recherche|personnes?-recherchees?|recherche-de-personne|fugue|retrouvee?s?\b"
    r"|manquante?s?\b|avez-vous-vu|sans-nouvelles|donne-de-nouvelles"
)
_DISPARITION_TITRE = re.compile(
    r"\b(?:disparitions?|disparue?s?|avis de recherche|personnes? recherchees?|recherche de personnes?"
    r"|fugues?|fugueu(?:r|se)s?|retrouvee?s?|manquante?s?|portee?s? manquante?s?|avez-vous vu|sans nouvelles"
    r"|(?:plus )?donne de (?:ses )?nouvelles)\b"
)

# Deux mots à majuscule de suite, qui ne sont pas un nom de personne : un article suivi d'un nom (« La Côte »,
# « Les Plans-sur-Bex »), une commune suivie d'un nom (« Lausanne Marathon »), ou une entité de cette liste.
_ARTICLES = frozenset({"la", "le", "les", "l"})
_PARTICULES = frozenset(
    {"de", "du", "des", "von", "van", "da", "di", "del", "dos", "ter"}
)
ENTITES = frozenset({"via sicura"})
_MOT = re.compile(r"[^\s,;:!?«»()\"“”/–—]+")
_APOSTROPHES = re.compile(r"['’]")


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
    """Vrai pour un avis de disparition, de recherche de personne ou de fugue, qui n'est jamais écrit."""
    return bool(
        _DISPARITION_LIEN.search(lien.lower())
        or _DISPARITION_TITRE.search(plier(titre).lower())
    )


@functools.cache
def _communes_pliees() -> frozenset[str]:
    """Les noms des communes vaudoises, actuelles et anciennes, pliés : un mot à majuscule qui en est une n'est pas un
    prénom."""
    noms: set[str] = set()
    for c in json.loads(COMMUNES_JSON.read_text(encoding="utf-8")):
        for nom in [c["nom"], *(a["nom"] for a in c.get("anciens", []))]:
            noms.add(plier(nom).lower())
            noms.add(plier(nom.split(" (")[0]).lower())  # « Saint-Saphorin (Lavaux) » s'écrit aussi sans précision
    return frozenset(noms)


@functools.cache
def numeros_ofs() -> frozenset[int]:
    """Les n° OFS des communes que le site connaît (`communes.json`)."""
    return frozenset(
        c["bfs"] for c in json.loads(COMMUNES_JSON.read_text(encoding="utf-8"))
    )


def _majuscule(mot: str) -> bool:
    return mot[:1].isupper()


def _plie(mot: str) -> str:
    return plier(_APOSTROPHES.sub("", mot)).lower().rstrip(".")


def nom_probable(titre: str) -> bool:
    """Vrai quand le titre a deux mots à majuscule de suite (ou séparés par une particule, « Marie von Arx ») qui
    pourraient être un prénom et un nom : ni un article suivi d'un nom, ni une commune suivie d'un nom, ni une
    entité de `ENTITES`, ni, pour « X de Y », un Y qui est une commune (« Ville de Lausanne »). Une initiale compte
    comme un mot à majuscule (« J. Dupont »). Un nom de famille seul (« Décès de Dupont ») échappe à la règle."""
    mots = _MOT.findall(titre)
    communes = _communes_pliees()
    for k, a in enumerate(mots[:-1]):
        if not _majuscule(a):
            continue
        b = mots[k + 1]
        if _majuscule(b):
            if (
                _plie(a) in _ARTICLES
                or _plie(a) in communes
                or f"{_plie(a)} {_plie(b)}" in ENTITES
            ):
                continue
            return True
        if (
            b.lower() in _PARTICULES
            and k + 2 < len(mots)
            and _majuscule(c := mots[k + 2])
        ):
            if _plie(c) in communes or _plie(a) in _ARTICLES:
                continue
            return True
    return False


def _mots(texte: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", _APOSTROPHES.sub("", plier(texte).lower())))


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


def incident(communique: Communique, repertoire: Repertoire | None = None) -> Incident:
    """L'Incident d'un communiqué déjà retenu (`motif_d_ecart` vaut `None`) : son titre, sa date, son lien, les
    communes que nomme son titre. Lève `ValidationError` pour un élément que le schéma refuse."""
    communes = [c.ofs for c in rattacher(communique.titre, "titre", repertoire)]
    return Incident(
        id=communique.id,
        titre=communique.titre,
        date=communique.date,
        lien=communique.lien,
        communes=communes,
    )


def cle(incident_id: str) -> str:
    """La clé d'un Incident dans `retraits.json` et `corrections.json`."""
    return f"{PREFIXE_CLE}/{incident_id}"


def corriger(
    i: Incident,
    correction: Correction | None = None,
    repertoire: Repertoire | None = None,
) -> Incident:
    """`i` avec les communes que nomme son titre, moins celles que `correction` retire, plus celles qu'elle ajoute (en
    fin de liste) parmi les communes que le site connaît. Recalculées à chaque passage : une correction retirée du
    fichier se défait au passage suivant."""
    communes = [c.ofs for c in rattacher(i.titre, "titre", repertoire)]
    if correction is not None:
        communes = [o for o in communes if o not in correction.retirer]
        connues = numeros_ofs()
        communes += [
            o
            for o in dict.fromkeys(correction.ajouter)
            if o not in communes and o in connues
        ]
    return (
        i
        if communes == i.communes
        else Incident.model_validate({**i.model_dump(), "communes": communes})
    )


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
    communes. Du plus récent au plus ancien (à égalité, par `guid`)."""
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
        if (
            limite <= i.date <= futur
            and not retire
            and motif_d_ecart(i.titre, i.lien) is None
        ):
            garde[i.id] = i
    for c in communiques:
        motif = motif_d_ecart(c.titre, c.lien) or ("date" if c.date > futur else None)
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
    corriges = [
        corriger(i, corrections.get(cle(i.id)), repertoire) for i in garde.values()
    ]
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
    return trier(
        archive, communiques, maintenant, repertoire, retraits, corrections, vus
    ).incidents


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


def ecrire(depot: Path, incidents: list[Incident], genere: datetime) -> bool:
    """Écrit `incidents.json` si la liste a changé ; rend vrai s'il l'a écrit."""
    chemin = depot / FICHIER_INCIDENTS
    if chemin.exists() and list(lire_archive(depot).values()) == incidents:
        return False
    fichier = FichierIncidents(version=1, genere=genere, incidents=incidents)
    chemin.write_text(fichier.model_dump_json(indent=2) + "\n", encoding="utf-8")
    return True


def telecharger(client: httpx.Client) -> bytes:
    """Le flux, en une requête sans nouvel essai, lu par morceaux jusqu'à `MAX_OCTETS`. Lève `httpx.HTTPError` ou
    `FluxIllisible` (réponse trop lourde)."""
    with client.stream(
        "GET",
        FLUX,
        timeout=DELAI,
        headers={"User-Agent": USER_AGENT},
        follow_redirects=True,
    ) as r:
        r.raise_for_status()
        morceaux: list[bytes] = []
        taille = 0
        for morceau in r.iter_bytes():
            taille += len(morceau)
            if taille > MAX_OCTETS:
                raise FluxIllisible("réponse trop lourde")
            morceaux.append(morceau)
    return b"".join(morceaux)


def importer_les_incidents(
    depot: Path, client: httpx.Client, maintenant: datetime
) -> Bilan:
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
    tri = trier(
        archive,
        lecture.communiques,
        maintenant,
        None,
        retraits,
        corrections,
        lecture.vus,
    )
    ecrit = ecrire(depot, tri.incidents, maintenant)
    return Bilan(
        None,
        ecrit=ecrit,
        incidents=len(tri.incidents),
        rattaches=sum(1 for i in tri.incidents if i.communes),
        illisibles=lecture.illisibles,
        ecartes=tri.ecartes,
    )
