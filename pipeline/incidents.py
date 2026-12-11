"""Incidents : les communiqués de la police cantonale vaudoise, lus par le cron dans leur flux RSS (ADR 0021).

Un Incident ne garde que le titre (masqué, ADR 0007), la date, le lien vers vd.ch et les communes que nomme le titre
(ADR 0016) : jamais le texte du communiqué (ADR 0006), qui n'est même pas lu. Les avis de disparition et de recherche
de personne ne sont jamais écrits : ils nomment un particulier sans civilité, que le masquage ne voit pas, et
l'historique du dépôt de données est permanent.

`incidents.json` garde les Incidents des 90 derniers jours (`FENETRE`) ; l'historique git du dépôt garde les autres.
Le flux ne donne que ses 30 derniers communiqués, sans pagination : ce qui sort du flux reste dans le fichier
jusqu'à la fin de sa fenêtre.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path

import httpx
from pydantic import ValidationError

from conseils import USER_AGENT
from masquage import masquer
from rattachement import Repertoire, plier, rattacher
from schema import FichierIncidents, Incident

FLUX = "https://www.vd.ch/djes/polcant/flux.rss"
ID_SOURCE = "polcant-incidents"
FICHIER_INCIDENTS = "incidents.json"
FENETRE = timedelta(days=90)
DELAI = 30  # secondes
# Le flux en donne 30 (11 décembre 2026) ; au-delà, on ne lit pas.
MAX_ELEMENTS = 200
# Le flux pèse 88 Ko ; une réponse plus lourde n'est pas un flux de communiqués.
MAX_OCTETS = 2_000_000
TITRE_MAX = 300
_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_LIEN = re.compile(r"^https?://\S+$")
_ESPACES = re.compile(r"\s+")

# Un avis de disparition ou de recherche de personne : par son lien (« …/news/26858-avis-de-disparition », même
# quand le titre ne dit que « APPEL A TEMOIN ») ou par son titre, lu plié (sans accents, en minuscules).
_DISPARITION_LIEN = re.compile(
    r"disparition|disparu|avis-de-recherche|personnes?-recherchees?|recherche-de-personne"
)
_DISPARITION_TITRE = re.compile(
    r"\b(?:disparitions?|disparue?s?|avis de recherche|personnes? recherchees?|recherche de personnes?)\b"
)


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
    for element in canal.findall("item")[:MAX_ELEMENTS]:
        id_ = _texte(element, "guid")
        titre = _texte(element, "title")[:TITRE_MAX].strip()
        date = _date(_texte(element, "pubDate"))
        lien = _texte(element, "link")
        if not _ID.match(id_) or not titre or date is None or not _LIEN.match(lien):
            illisibles += 1
            continue
        communiques.append(Communique(id=id_, titre=titre, date=date, lien=lien))
    return Lecture(communiques, illisibles)


def est_avis_de_disparition(titre: str, lien: str) -> bool:
    """Vrai pour un avis de disparition ou de recherche de personne, qui n'est jamais écrit."""
    return bool(
        _DISPARITION_LIEN.search(lien.lower())
        or _DISPARITION_TITRE.search(plier(titre).lower())
    )


def incident(communique: Communique, repertoire: Repertoire | None = None) -> Incident:
    """L'Incident d'un communiqué : titre masqué, communes nommées dans ce titre masqué."""
    titre = masquer(communique.titre)
    communes = [c.ofs for c in rattacher(titre, "titre", repertoire)]
    return Incident(
        id=communique.id,
        titre=titre,
        date=communique.date,
        lien=communique.lien,
        communes=communes,
    )


def importer(
    archive: Mapping[str, Incident],
    communiques: Iterable[Communique],
    maintenant: datetime,
    repertoire: Repertoire | None = None,
) -> list[Incident]:
    """Les Incidents après la lecture du flux : ceux de l'archive encore dans la fenêtre, puis chaque communiqué du
    flux dans la fenêtre, qui remplace l'Incident du même `guid`. Aucun avis de disparition, même s'il était déjà
    dans l'archive. Du plus récent au plus ancien (à égalité, par `guid`)."""
    limite = maintenant - FENETRE
    garde = {
        i.id: i
        for i in archive.values()
        if i.date >= limite and not est_avis_de_disparition(i.titre, i.lien)
    }
    for c in communiques:
        if est_avis_de_disparition(c.titre, c.lien):
            garde.pop(c.id, None)
        elif c.date >= limite:
            garde[c.id] = incident(c, repertoire)
    return sorted(garde.values(), key=lambda i: (i.date, i.id), reverse=True)


def lire_archive(depot: Path) -> dict[str, Incident]:
    """Les Incidents de `incidents.json` dans le clone ; absent, illisible ou d'une autre version : aucun."""
    chemin = depot / FICHIER_INCIDENTS
    try:
        fichier = FichierIncidents.model_validate_json(chemin.read_bytes())
    except (OSError, ValidationError):
        return {}
    return {i.id: i for i in fichier.incidents}


@dataclass(frozen=True)
class Bilan:
    """Ce qu'un passage a fait des Incidents. `motif` : la cause d'un échec, `None` si le flux a été lu."""

    motif: str | None
    ecrit: bool = False
    incidents: int = 0
    rattaches: int = 0
    illisibles: int = 0


def ecrire(depot: Path, incidents: list[Incident], genere: datetime) -> bool:
    """Écrit `incidents.json` si la liste a changé ; rend vrai s'il l'a écrit."""
    chemin = depot / FICHIER_INCIDENTS
    if chemin.exists() and list(lire_archive(depot).values()) == incidents:
        return False
    fichier = FichierIncidents(version=1, genere=genere, incidents=incidents)
    chemin.write_text(fichier.model_dump_json(indent=2) + "\n", encoding="utf-8")
    return True


def telecharger(client: httpx.Client) -> bytes:
    """Le flux, en une requête sans nouvel essai. Lève `httpx.HTTPError` ou `FluxIllisible` (réponse trop lourde)."""
    r = client.get(
        FLUX, timeout=DELAI, headers={"User-Agent": USER_AGENT}, follow_redirects=True
    )
    r.raise_for_status()
    if len(r.content) > MAX_OCTETS:
        raise FluxIllisible("réponse trop lourde")
    return r.content


def importer_les_incidents(
    depot: Path, client: httpx.Client, maintenant: datetime
) -> Bilan:
    """Lit le flux et met à jour `incidents.json` dans le clone. Un flux injoignable, illisible ou sans aucun
    communiqué lisible ne change rien : c'est un échec de la source, pas une liste vide."""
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
    incidents = importer(lire_archive(depot), lecture.communiques, maintenant)
    ecrit = ecrire(depot, incidents, maintenant)
    return Bilan(
        None,
        ecrit=ecrit,
        incidents=len(incidents),
        rattaches=sum(1 for i in incidents if i.communes),
        illisibles=lecture.illisibles,
    )
