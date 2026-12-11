"""Incidents : les communiqués de la police cantonale vaudoise, lus par le cron dans leur flux RSS (ADR 0021).

Un Incident ne garde que le titre (masqué, ADR 0007), la date, le lien vers vd.ch et les communes que nomme le titre
(ADR 0016) : jamais le texte du communiqué (ADR 0006), qui n'est même pas lu. Les avis de disparition et de recherche
de personne ne sont jamais écrits : ils nomment un particulier sans civilité, que le masquage ne voit pas, et
l'historique du dépôt de données est permanent.

`incidents.json` garde les Incidents des 90 derniers jours (`FENETRE`) ; l'historique git du dépôt garde les autres.
Le flux ne donne que ses 30 derniers communiqués, sans pagination : ce qui sort du flux reste dans le fichier
jusqu'à la fin de sa fenêtre.

Les retraits (`retraits.json`, ADR 0007) et les corrections de rattachement (`corrections.json`, ADR 0016) du dépôt
de données valent pour les Incidents comme pour les Objets, sous la clé `polcant/<guid>` : un retrait remplace le
titre, une correction retire ou ajoute des communes. Ils sont réappliqués à chaque passage, après la lecture du flux,
qui redonne le titre d'origine tant que le communiqué y est.
"""

from __future__ import annotations

import re
import sys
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
from rattachement import Repertoire, lire_corrections, plier, rattacher
from retraits import PREFIXE_INCIDENTS, lire_retraits
from schema import Correction, FichierIncidents, Incident, Retrait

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
# Le préfixe de la clé d'un Incident dans `retraits.json` et `corrections.json` : `polcant/news-26822`.
PREFIXE_CLE = PREFIXE_INCIDENTS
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


def cle(incident_id: str) -> str:
    """La clé d'un Incident dans `retraits.json` et `corrections.json`."""
    return f"{PREFIXE_CLE}/{incident_id}"


def reviser(
    i: Incident,
    retraits: Iterable[Retrait] = (),
    correction: Correction | None = None,
    repertoire: Repertoire | None = None,
) -> Incident:
    """`i` avec ses retraits et sa correction : le titre du dernier retrait qui vise `titre`, puis les communes que
    nomme ce titre, moins celles que la correction retire, plus celles qu'elle ajoute (en fin de liste). Sans retrait
    ni correction, les communes de son titre. Un retrait d'une autre cible est signalé, sans effet."""
    titre = i.titre
    for r in retraits:
        if r.cible == "titre":
            titre = masquer(r.texte)
        else:
            print(
                f"Retrait sans effet : {cle(i.id)}, cible « {r.cible.split(':')[0]} » introuvable",
                file=sys.stderr,
            )
    communes = [c.ofs for c in rattacher(titre, "titre", repertoire)]
    if correction is not None:
        communes = [o for o in communes if o not in correction.retirer]
        communes += [o for o in dict.fromkeys(correction.ajouter) if o not in communes]
    if titre == i.titre and communes == i.communes:
        return i
    return i.model_copy(update={"titre": titre, "communes": communes})


def importer(
    archive: Mapping[str, Incident],
    communiques: Iterable[Communique],
    maintenant: datetime,
    repertoire: Repertoire | None = None,
    retraits: Mapping[str, list[Retrait]] | None = None,
    corrections: Mapping[str, Correction] | None = None,
) -> list[Incident]:
    """Les Incidents après la lecture du flux : ceux de l'archive encore dans la fenêtre, puis chaque communiqué du
    flux dans la fenêtre, qui remplace l'Incident du même `guid`, puis les retraits et les corrections sur tous
    (`reviser`). Aucun avis de disparition, même s'il était déjà dans l'archive. Du plus récent au plus ancien (à
    égalité, par `guid`)."""
    retraits = retraits or {}
    corrections = corrections or {}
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
    revises = [
        reviser(i, retraits.get(cle(i.id), ()), corrections.get(cle(i.id)), repertoire)
        for i in garde.values()
    ]
    return sorted(revises, key=lambda i: (i.date, i.id), reverse=True)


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
    """Lit le flux et met à jour `incidents.json` dans le clone, retraits et corrections du dépôt appliqués. Un flux
    injoignable, illisible ou sans aucun communiqué lisible ne change rien : c'est un échec de la source, pas une
    liste vide. Un `retraits.json` ou un `corrections.json` invalide non plus : un nom retiré ne doit pas revenir."""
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
    incidents = importer(
        lire_archive(depot),
        lecture.communiques,
        maintenant,
        None,
        retraits,
        corrections,
    )
    ecrit = ecrire(depot, incidents, maintenant)
    return Bilan(
        None,
        ecrit=ecrit,
        incidents=len(incidents),
        rattaches=sum(1 for i in incidents if i.communes),
        illisibles=lecture.illisibles,
    )
