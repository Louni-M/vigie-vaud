"""Schéma commun de Vigie Vaud (ADR 0013) : le seul endroit où il s'écrit.

Ces modèles Pydantic décrivent `sources.json` (déclaration des sources, écrite à la main) et les fichiers du
dépôt de données, qui portent tous l'enveloppe `version` + `genere`. Le cron valide ce qu'il lit et écrit en
construisant ces modèles.

On en tire le JSON Schema, versionné dans `schema/` à la racine du dépôt, puis les types TypeScript du site
(`web/src/lib/schema.ts`). Après toute modification, régénérer les deux avec `pnpm --dir web schema` ; la CI
échoue s'ils ne sont pas à jour.

Réglages repris de l'essai de #3, pour des types TypeScript aussi propres qu'écrits à la main :
- pas de titre par champ (sinon `json-schema-to-typescript` crée un alias par champ) ;
- énumérations nommées par `TypeAliasType` (un seul type TypeScript, réutilisé partout) ;
- `extra="forbid"` (sinon chaque interface admet des clés inconnues).

Usage : `uv run python schema.py` écrit les JSON Schema dans `schema/`.
"""

from __future__ import annotations

import datetime as dt
import ipaddress
import json
import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal, NamedTuple
from zoneinfo import ZoneInfo

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    RootModel,
    StringConstraints,
    model_validator,
)
from pydantic.json_schema import GenerateJsonSchema
from typing_extensions import TypeAliasType

RACINE = Path(__file__).resolve().parent.parent
DOSSIER_SCHEMA = RACINE / "schema"
# L'heure de Lausanne : le jour d'un passage, sa fenêtre, le 7 h des imports, les jours des fichiers de lecture.
FUSEAU = ZoneInfo("Europe/Zurich")


class Modele(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --- Types communs ---------------------------------------------------------------------------------------------

Lien = TypeAliasType("Lien", Annotated[str, StringConstraints(pattern=r"^https?://\S+$")])
NumeroOfs = TypeAliasType("NumeroOfs", Annotated[int, Field(ge=1, le=9999)])


def _en_utc(d: datetime) -> datetime:
    if d.utcoffset() != timedelta(0):
        raise ValueError("l'heure doit être en UTC (suffixe Z)")
    return d


Horodatage = TypeAliasType("Horodatage", Annotated[AwareDatetime, AfterValidator(_en_utc)])


class Enveloppe(Modele):
    """Enveloppe de chaque fichier du dépôt de données."""

    version: Annotated[int, Field(ge=1)] = Field(
        description="Version majeure du format : seul un changement incompatible l'augmente. "
        "Le site refuse une version qu'il ne connaît pas."
    )
    genere: Horodatage = Field(
        description="Heure du passage du cron, ou de la lecture des sites, qui a écrit le fichier (ISO 8601, UTC en Z)."
    )


# --- sources.json ----------------------------------------------------------------------------------------------

IdSource = TypeAliasType("IdSource", Annotated[str, StringConstraints(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")])
VoieAcces = TypeAliasType("VoieAcces", Literal["direct", "cron", "worker", "preparee"])
SorteFraicheur = TypeAliasType("SorteFraicheur", Literal["donnee", "requete", "millesime", "import", "calcul"])
ModeCouverture = TypeAliasType("ModeCouverture", Literal["api", "scrape", "non_couvert"])
RaisonNonCouvert = TypeAliasType(
    "RaisonNonCouvert",
    Literal["preavis_seuls", "rien_en_ligne", "demande_commune", "refus_robots", "nouveau_site", "forme_non_lue"],
)


class Attribution(Modele):
    texte: str = Field(min_length=1, description="Texte affiché, par ex. « © swisstopo ».")
    lien: Lien
    licence: str = Field(min_length=1)


# Une raison en `non_couvert`, aucune ailleurs : la règle du validateur, pour le contrôle du site (Ajv).
_RAISON_SI_NON_COUVERT = {
    "if": {"properties": {"mode": {"const": "non_couvert"}}},
    "then": {"required": ["raison"], "properties": {"raison": {"not": {"type": "null"}}}},
    "else": {"properties": {"raison": {"type": "null"}}},
}


class CouvertureDeclaree(Modele):
    model_config = ConfigDict(json_schema_extra=_RAISON_SI_NON_COUVERT)

    communes: Literal["canton"] | Annotated[list[NumeroOfs], Field(min_length=1)] = Field(
        description="« canton » (les 300 communes) ou la liste des n° OFS des communes couvertes ; en `non_couvert`, "
        "la commune d'une plateforme retenue que Vigie Vaud ne lit pas."
    )
    mode: ModeCouverture
    raison: RaisonNonCouvert | None = Field(
        default=None,
        description="Pourquoi une commune d'une plateforme retenue n'est pas couverte : obligatoire en `non_couvert`, "
        "interdite ailleurs. Les phrases de la Couverture et de l'onglet ne s'écrivent que côté site.",
    )

    @model_validator(mode="after")
    def _raison_si_non_couvert(self) -> CouvertureDeclaree:
        if (self.mode == "non_couvert") != (self.raison is not None):
            raise ValueError("une raison en mode `non_couvert`, et seulement là")
        return self


class Sonde(Modele):
    """Requête de vérification envoyée par le cron, sans conserver de données.

    Une seule requête GET par passage, sans nouvel essai. La réponse doit être un objet JSON dont une clé
    (`enregistrements`) liste les enregistrements ; elle doit donc rester légère : un enregistrement suffit, sauf pour
    une sonde qui vérifie un plafond (`au_moins`).
    """

    url: Lien
    delai: Annotated[int, Field(ge=1, le=60)] = Field(description="Délai de réponse en secondes.")
    champs: list[str] = Field(
        default=[],
        description="Champs que doit porter chaque enregistrement renvoyé, lus dans `attributes` (JSON ArcGIS) "
        "ou `properties` (GeoJSON), sinon à plat dans l'enregistrement (OpenParlData).",
    )
    enregistrements: str = Field(
        default="features",
        min_length=1,
        description="Clé de la réponse qui liste les enregistrements : `features` (JSON ArcGIS, GeoJSON) ou `data` "
        "(OpenParlData).",
    )
    jamais_vide: bool = Field(default=False, description="Une réponse sans enregistrement compte comme un échec.")
    au_moins: Annotated[int, Field(ge=1)] | None = Field(
        default=None,
        description="Enregistrements que doit compter une réponse non vide : moins compte comme un échec. Pour un "
        "service qui tronque ses réponses sans le dire, la sonde demande autant d'enregistrements que son plafond : "
        "si le plafond baisse, la sonde échoue.",
    )


DonneeConseil = TypeAliasType("DonneeConseil", Literal["objets", "preavis", "seances"])


class Niveau(NamedTuple):
    """Un niveau (GLOSSARY.md) : ce que donne un conseil scrapé, tel que `conseil.donne` l'écrit (ADR-0010)."""

    donne: frozenset[str]
    libelle: str  # « objets et séances »
    objets: bool  # le conseil donne-t-il des Objets, tous ou ses préavis seulement ?


# Les trois niveaux, du plus complet au moins complet : le seul endroit où un niveau s'interprète, côté pipeline.
NIVEAUX = (
    Niveau(frozenset({"objets", "seances"}), "objets et séances", True),
    Niveau(frozenset({"preavis", "seances"}), "séances et préavis", True),
    Niveau(frozenset({"seances"}), "séances seulement", False),
)


def niveau_de(donne: list[str] | tuple[str, ...]) -> Niveau | None:
    """Le niveau de ce que donne un conseil, lu comme un ensemble (dans n'importe quel ordre, une répétition ne compte
    qu'une fois), comme `niveauDe` du site ; `None` hors des trois."""
    return next((n for n in NIVEAUX if n.donne == frozenset(donne)), None)


class Conseil(Modele):
    """Un conseil importé par le cron : exposé par OpenParlData, ou lu sur le site de sa commune quand la source a un
    bloc `site`. Le cron importe chaque source qui a ce bloc."""

    body_key: str = Field(
        pattern=r"^[A-Z0-9]+$",
        description="Clé du conseil dans OpenParlData : `VD` (Grand Conseil) ou le n° OFS de la commune. "
        "En minuscules, c'est la clé du conseil dans le dépôt de données.",
    )
    donne: Annotated[list[DonneeConseil], Field(min_length=1)] = Field(
        description="Ce que le conseil donne : ses Objets, ses Séances, ou les deux ; `preavis` : ses préavis seulement, "
        "parmi ses Objets. Pour une commune scrapée, c'est son niveau, déclaré d'après sa variante, jamais déduit de "
        "l'import : `objets` + `seances` (« objets et séances »), `preavis` + `seances` (« séances et préavis ») ou "
        "`seances` (« séances seulement »)."
    )
    page: Lien | None = Field(
        default=None,
        description="Page du conseil sur le site de sa commune, vers laquelle renvoie la note de niveau d'un conseil "
        "qui ne donne pas tout et n'a pas de bloc `site` (Yverdon) ; une commune scrapée renvoie à `site.seances`.",
    )
    groupe: int | None = Field(
        default=None,
        description="`group_id` des Séances à importer : celui du Grand Conseil écarte les Séances du Conseil d'État.",
    )

    @property
    def cle(self) -> str:
        """Clé du conseil dans le dépôt de données : `body_key` en minuscules (`vd`, `5586`), comme `cleConseil`
        du site."""
        return self.body_key.lower()

    @property
    def commune(self) -> int | None:
        """N° OFS de la commune d'un conseil communal (`body_key` numérique) ; `None` pour le Grand Conseil."""
        return int(self.body_key) if self.body_key.isdigit() else None


def nom_du_conseil(nom_source: str) -> str:
    """Nom du conseil, tiré du nom de sa source : sans la mention finale entre parenthèses, l'apostrophe
    typographique (« Conseil communal d’Yverdon-les-Bains »). La même règle que `nomDuConseil` du site."""
    return re.sub(r"\s*\([^()]*\)$", "", nom_source).replace("'", "’")


IdPlateforme = TypeAliasType("IdPlateforme", Annotated[str, StringConstraints(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")])


class Site(Modele):
    """Le site d'une commune scrapée : sa plateforme, sa variante et ses pages. Le cron le lit par le robot communal.
    Une commune non couverte d'une plateforme retenue n'y déclare que sa plateforme."""

    plateforme: IdPlateforme = Field(description="Identifiant de la plateforme, déclarée dans `plateformes`.")
    variante: str | None = Field(
        default=None,
        min_length=1,
        description="Identifiant de la variante, déclarée dans sa plateforme ; obligatoire avec un bloc `conseil`.",
    )
    seances: Lien | None = Field(
        default=None,
        description="Page de liste des Séances, relue en entier à chaque import ; c'est aussi la page sondée. "
        "Obligatoire avec un bloc `conseil`.",
    )
    objets: Lien | None = Field(default=None, description="Page de liste des Objets ou des préavis, selon la variante.")
    membres: Lien | None = Field(
        default=None, description="Page des membres du conseil, en HTML ; absente si le site n'en a pas."
    )
    coreapi: Coreapi | Annotated[list[Coreapi], Field(min_length=2)] | None = Field(
        default=None,
        description="Paramètres de la recherche `coreapi` d'un site Quicksite de nouvelle génération, dont la page "
        "`seances` est vide et remplie par le navigateur. Une commune qui sépare ses préavis et ses procès-verbaux en "
        "deux pages, chacune avec sa recherche, en déclare la liste (une recherche par nœud), lue recherche après "
        "recherche.",
    )

    @property
    def recherches(self) -> list[Coreapi]:
        """Les recherches `coreapi` déclarées, dans leur ordre : une, plusieurs, ou aucune hors de cette variante."""
        if self.coreapi is None:
            return []
        return self.coreapi if isinstance(self.coreapi, list) else [self.coreapi]

    @model_validator(mode="after")
    def _recherches_distinctes(self) -> Site:
        cles = [c.cle for c in self.recherches]
        if len(set(cles)) != len(cles):
            raise ValueError("deux recherches `coreapi` d'un même nœud")
        return self


class Coreapi(Modele):
    """La recherche `coreapi` d'une page Quicksite de nouvelle génération : les attributs `data-elasticsearch-*` de
    sa section `tplDeepsearch`, et le projet de son script. Le cron demande le fragment HTML de cette recherche
    (`/coreapi/elasticsearch/projects/<projet>/<vue>/search?…`), page par page, au lieu de la page elle-même."""

    projet: str = Field(min_length=1, pattern=r"^[\w-]+$", description="Projet du site (`founex25`).")
    vue: str = Field(min_length=1, pattern=r"^[\w-]+$", description="Vue de la recherche (`documentconseildates`).")
    noeud: int = Field(ge=1, description="Nœud de la page des documents (`data-elasticsearch-node`).")
    taille: int = Field(ge=1, le=500, description="Documents par page de résultats (`data-elasticsearch-pagesize`).")
    tri: str = Field(min_length=1, pattern=r"^\w+$", description="Tri des résultats (`date_extid`).")

    @property
    def cle(self) -> tuple[str, int]:
        """Ce qui distingue une recherche d'une autre : son projet et son nœud (ses autres paramètres n'en changent que
        la lecture)."""
        return (self.projet, self.noeud)


class Variante(Modele):
    id: str = Field(min_length=1, description="Identifiant de la variante dans sa plateforme (`seances`).")
    marqueur: str = Field(
        min_length=1, description="Marqueur que la sonde cherche sur la page de liste des Séances d'une commune."
    )
    niveaux: Annotated[list[Annotated[list[DonneeConseil], Field(min_length=1)]], Field(min_length=1)] = Field(
        description="Les niveaux que la variante permet : chacun est un `conseil.donne` qu'une commune de cette "
        "variante peut déclarer (`[\"seances\"]` : séances seulement ; `[\"preavis\", \"seances\"]` : séances et "
        "préavis)."
    )


class Plateforme(Modele):
    """Une plateforme retenue : le logiciel d'un éditeur sur lequel tournent les sites de plusieurs communes."""

    id: IdPlateforme = Field(description="Identifiant cité par le bloc `site` des sources (`i-web`).")
    nom: str = Field(min_length=1, description="Nom affiché par la page Couverture et l'À propos.")
    editeur: str = Field(min_length=1)
    variantes: Annotated[list[Variante], Field(min_length=1)]

    def variante(self, id_variante: str | None) -> Variante | None:
        """La variante déclarée sous cet identifiant, ou `None`."""
        return next((v for v in self.variantes if v.id == id_variante), None)


# La règle du validateur de `Source` pour une commune non couverte, ni conseil ni sonde, reprise pour le contrôle de
# `sources.json` à la construction du site (Ajv). Un seul `if` : un `allOf` ferait de `Source` un alias en TypeScript.
_NON_COUVERTE_SANS_CONSEIL_NI_SONDE = {
    "if": {
        "properties": {"couverture": {"type": "object", "properties": {"mode": {"const": "non_couvert"}}}},
        "required": ["couverture"],
    },
    "then": {"properties": {"conseil": {"type": "null"}, "sonde": {"type": "null"}}},
}


class Source(Modele):
    model_config = ConfigDict(json_schema_extra=_NON_COUVERTE_SANS_CONSEIL_NI_SONDE)

    id: IdSource = Field(description="Identifiant stable, clé de la source dans l'état des sources.")
    nom: str = Field(min_length=1)
    nom_court: str = Field(min_length=1, description="Nom affiché dans le badge de fraîcheur (« · CAMAC »).")
    attribution: Attribution
    voie_acces: VoieAcces
    fraicheur: SorteFraicheur
    couverture: CouvertureDeclaree | None = Field(
        default=None,
        description="Absente, la source n'a pas de Couverture : elle porte sur le canton (Grand Conseil) ou ses "
        "éléments n'appartiennent à aucune commune.",
    )
    limites: str | None = Field(
        default=None,
        min_length=1,
        description="Ce que la source ne publie pas toujours dans les communes qu'elle couvre : une phrase qui "
        "complète « La DGMR publie … ». Reprise par la page Couverture et par l'onglet de la couche ; "
        "ne change ni le mode ni l'état.",
    )
    sonde: Sonde | None = Field(default=None, description="Sans sonde, la source n'est pas surveillée.")
    conseil: Conseil | None = Field(default=None, description="Le conseil que donne la source, importé par le cron.")
    site: Site | None = Field(
        default=None,
        description="Le site d'une commune scrapée. Avec un bloc `conseil`, le cron lit le conseil sur ce site au lieu "
        "d'OpenParlData. Une commune non couverte d'une plateforme retenue y déclare sa plateforme.",
    )

    @model_validator(mode="after")
    def _non_couverte_sans_conseil_ni_sonde(self) -> Source:
        if self.couverture is not None and self.couverture.mode == "non_couvert":
            if self.conseil is not None or self.sonde is not None:
                raise ValueError(f"{self.id} : une commune non couverte n'a ni conseil ni sonde")
        if self.conseil is not None and self.site is not None:
            if self.site.variante is None or self.site.seances is None:
                raise ValueError(f"{self.id} : un conseil scrapé déclare sa variante et sa page des Séances")
        return self


def _reseau_canonique(reseau: str) -> str:
    """Un /24 IPv4 ou un /64 IPv6, écrit comme le robot communal l'écrit (« 195.65.10.0/24 »)."""
    try:
        lu = ipaddress.ip_network(reseau)
    except ValueError as e:
        raise ValueError(f"réseau illisible : {reseau}") from e
    if lu.prefixlen != (24 if lu.version == 4 else 64) or str(lu) != reseau:
        raise ValueError(f"{reseau} : un /24 IPv4 ou un /64 IPv6, écrit « 195.65.10.0/24 »")
    return reseau


Reseau = TypeAliasType(
    "Reseau",
    Annotated[
        str, StringConstraints(pattern=r"^[0-9a-f.:]+/(24|64)$"), AfterValidator(_reseau_canonique)
    ],
)


class ReseauRalenti(Modele):
    """Un réseau que le robot communal lit plus lentement que 5 s par requête : un ralentissement décidé à la main,
    après un blocage. Rien ne s'adapte tout seul."""

    reseau: Reseau = Field(description="Le /24 (IPv6 : /64) des sites concernés, « 195.65.10.0/24 ».")
    intervalle: Annotated[float, Field(gt=5)] = Field(
        description="Secondes, au moins, entre deux requêtes vers ce réseau (5 s ailleurs, ou le `Crawl-delay` d'un "
        "site s'il est plus grand)."
    )


class FichierSources(Modele):
    """`sources.json` : chaque source y est déclarée une seule fois, pour le site et pour le cron."""

    schema_: str | None = Field(default=None, alias="$schema")
    plateformes: list[Plateforme] = Field(
        default=[], description="Les plateformes retenues, que citent les blocs `site` des sources communales."
    )
    reseaux: list[ReseauRalenti] = Field(
        default=[], description="Les réseaux ralentis à la main pour le robot communal."
    )
    sources: list[Source]

    def plateforme(self, id_plateforme: str) -> Plateforme | None:
        """La plateforme déclarée sous cet identifiant, ou `None`."""
        return next((p for p in self.plateformes if p.id == id_plateforme), None)

    @model_validator(mode="after")
    def _ids_uniques(self) -> FichierSources:
        vus: set[str] = set()
        for s in self.sources:
            if s.id in vus:
                raise ValueError(f"identifiant de source en double : {s.id}")
            vus.add(s.id)
        reseaux = [r.reseau for r in self.reseaux]
        if len(set(reseaux)) != len(reseaux):
            raise ValueError("réseau ralenti déclaré deux fois")
        return self


def lire_sources(chemin: Path) -> FichierSources:
    return FichierSources.model_validate_json(chemin.read_bytes())


# --- État des sources (etat-sources.json, dépôt de données) ----------------------------------------------------

EtatSonde = TypeAliasType("EtatSonde", Literal["disponible", "en_panne"])


class EtatSource(Modele):
    """Ce que les sondes ont mesuré pour une source, dans un état binaire (sans « dégradée »).

    Aucun numéro d'issue n'y figure.
    """

    etat: EtatSonde
    depuis: Horodatage | None = Field(
        description="En panne : heure de la première sonde en échec. Disponible : heure du retour, ou de la première "
        "sonde réussie ; `null` tant qu'aucune sonde n'a réussi."
    )
    derniere_sonde: Horodatage
    dernier_succes: Horodatage | None = Field(description="`null` tant qu'aucune sonde n'a réussi.")
    echecs_consecutifs: Annotated[int, Field(ge=0)] = Field(description="La source passe en panne à 2.")
    motif: str | None = Field(
        description="Cause courte du dernier échec (« HTTP 503 », « délai dépassé », « marqueur absent »…)."
    )


class EtatReseau(Modele):
    """Un réseau que le robot communal a cessé de lire après une 429, une 503, une connexion refusée ou un délai
    dépassé. Au passage suivant (ou après `jusqu_a`), une seule sonde le teste avant les autres."""

    depuis: Horodatage = Field(description="Heure du blocage.")
    jusqu_a: Horodatage | None = Field(
        description="Fin du blocage demandée par `Retry-After` ; `null` : la fin du passage du blocage."
    )
    motif: str = Field(description="Ce qui a bloqué le réseau (« HTTP 429 », « délai dépassé »…).")


# Les réseaux bloqués, que gardent l'état des sources et celui des sites.
ReseauxBloques = Annotated[
    dict[Reseau, EtatReseau],
    Field(
        default={},
        exclude_if=lambda reseaux: not reseaux,
        description="Les réseaux (/24) bloqués pour le robot communal et pas encore testés de nouveau ; absent "
        "quand il n'y en a aucun.",
    ),
]


class EtatSources(Enveloppe):
    """`etat-sources.json` : l'état de chaque source sondée, indexé par identifiant de source."""

    version: Literal[1] = Field(description="Version 1. Le cron repart de zéro devant une autre version.")
    sources: dict[IdSource, EtatSource] = Field(
        description="Les sources qui ont un bloc `sonde`, et les sources communales sondées (bloc `site` et conseil), "
        "qui y figurent dès leur première sonde, faite une fois par jour juste avant leur import."
    )
    reseaux: ReseauxBloques


# --- Import des conseils (conseils/import.json, dépôt de données) ----------------------------------------------

CleConseil = TypeAliasType("CleConseil", Annotated[str, StringConstraints(pattern=r"^[a-z0-9]+$")])


class DatesImport(Enveloppe):
    """Les dates d'import des conseils, telles que les gardent `conseils/import.json` et `etat-sites.json`."""

    version: Literal[1] = Field(description="Version 1.")
    conseils: dict[CleConseil, Horodatage] = Field(
        description="Par clé de conseil (`body_key` en minuscules : `vd`, `5586`…), l'heure du dernier import "
        "réussi. Un conseil jamais importé n'y figure pas."
    )
    premiers: dict[CleConseil, Horodatage] = Field(
        default={},
        exclude_if=lambda premiers: not premiers,
        description="Par clé de conseil scrapé, l'heure de son premier import réussi : l'issue `a-verifier` compte "
        "9 mois depuis ce jour tant que l'archive du conseil n'a aucune Séance. Absent quand il n'y en a pas : les "
        "conseils d'OpenParlData n'y figurent pas.",
    )
    rattrapages: dict[CleConseil, Horodatage] = Field(
        default={},
        exclude_if=lambda rattrapages: not rattrapages,
        description="Par clé de conseil, l'heure de son dernier rattrapage réussi (relecture de tout l'historique, "
        "lancée à la main : rattrapage ciblé d'une plateforme ou d'une commune scrapée, ou rattrapage "
        "d'OpenParlData). Un conseil jamais rattrapé n'y figure pas ; absent quand il n'y en a aucun.",
    )


class ImportConseils(DatesImport):
    """`conseils/import.json` : l'heure du dernier import réussi de chaque conseil, importé à part. C'est la
    mémoire du cron et la base du badge de fraîcheur des sources `import`."""


# --- État des sites (etat-sites.json, dépôt de données ; ADR 0023) ---------------------------------------------


class EtatSites(DatesImport):
    """`etat-sites.json` : ce que la machine de lecture sait des sites communaux, et sa seule mémoire d'une lecture
    à l'autre. Elle seule l'écrit, à la fin d'une lecture ; le cron le fusionne dans `etat-sources.json` et
    `conseils/import.json`, que lit le site. Tant qu'il n'existe pas, le cron lit les sites lui-même."""

    derniere_lecture: Horodatage = Field(
        description="Heure de début de la dernière lecture ordinaire allée au bout. Un rattrapage ciblé ne la change "
        "pas."
    )
    sources: dict[IdSource, EtatSource] = Field(
        description="L'état de la sonde de chaque site communal, par identifiant de source."
    )
    reseaux: ReseauxBloques


class MembresConseil(Enveloppe):
    """`conseils/<conseil>/membres.json` : les élu·e·s connu·e·s d'un conseil scrapé, que le masquage épargne
    (ADR 0007) : vu·e·s sur la page des membres du conseil ou comme contributeur·rice·s d'un Objet autre qu'une
    pétition. La liste ne fait que s'allonger : un nom qui disparaît de la page y reste. Publique, en clair, sans
    limite de durée. Les conseils d'OpenParlData n'en ont pas : leurs élu·e·s connu·e·s sont tiré·e·s de l'archive."""

    version: Literal[1] = Field(description="Version 1.")
    conseil: CleConseil = Field(description="Le conseil (`body_key` en minuscules : le n° OFS de la commune).")
    membres: list[str] = Field(
        description="Noms complets, « Prénom Nom », triés sans tenir compte des accents ni de la casse."
    )


# --- Archive des conseils (conseils/<conseil>/objets|seances/*.json, dépôt de données ; ADR 0017) --------------

CleElement = TypeAliasType("CleElement", Annotated[str, StringConstraints(pattern=r"^[a-z0-9]+/[^/\s]+$")])
SorteContributeur = TypeAliasType("SorteContributeur", Literal["personne", "groupe"])


class Statut(Modele):
    libelle: str = Field(
        description="Le `state_name` brut de la source quand il existe, sinon le libellé de la dernière étape datée."
    )
    date: dt.date | None = Field(description="Date de la dernière étape datée ; `null` si aucune étape n'est datée.")


class Contributeur(Modele):
    nom: str
    parti: str | None = Field(description="Abréviation du parti, telle que la source la donne.")
    role: str | None = Field(description="Rôle brut (« Auteur », « Cosignataires », « Federführung »…).")
    sorte: SorteContributeur


class Etape(Modele):
    date: dt.date
    libelle: str = Field(description="`title.fr` de la source, sinon `title_harmonized.fr`, brut.")


class DocumentObjet(Modele):
    titre: str | None = Field(description="Nom du document, sinon sa catégorie.")
    date: dt.date | None
    lien: Lien = Field(description="Le document chez la source (PDF, page ou vidéo).")


OrigineCommune = TypeAliasType("OrigineCommune", Literal["titre", "document", "correction"])


class CommuneRattachee(Modele):
    """Une commune rattachée à un Objet du Grand Conseil (ADR 0016), avec l'origine du rattachement."""

    ofs: NumeroOfs
    origine: OrigineCommune = Field(
        description="`titre` : nommée dans le titre ; `document` : citée dans un document ; `correction` : ajoutée "
        "à la main par `corrections.json`."
    )


class Objet(Enveloppe):
    """`conseils/<conseil>/objets/<numéro>.json` : un Objet d'un conseil, normalisé depuis OpenParlData. Sa clé est
    `<conseil>/<numéro>`, la barre oblique du numéro devenant `-` (`vd/26_INT_140`, `5586/POS25-115`)."""

    version: Literal[1] = Field(description="Version 1.")
    id: int | None = Field(description="Identifiant de l'Objet dans OpenParlData ; `null` pour un Objet scrapé.")
    numero: str = Field(min_length=1, description="Numéro que lui donne le conseil (`26_INT_140`, `POS25/115`).")
    type: str = Field(description="Type brut de la source (`type_name`).")
    statut: Statut | None
    depose: dt.date | None = Field(description="Date de dépôt (`begin_date`).")
    titre: str = Field(description="`title.fr` de la source, noms de particuliers masqués (« [particulier] », ADR 0007).")
    contributeurs: list[Contributeur] = Field(description="Dans l'ordre de la source ; vide pour une pétition.")
    etapes: list[Etape] = Field(description="Étapes datées, de la plus ancienne à la plus récente.")
    documents: list[DocumentObjet]
    lien: Lien | None = Field(description="Page de l'Objet chez le conseil (`url_external`).")
    communes: list[CommuneRattachee] = Field(
        description="Grand Conseil : les communes rattachées par le nom (ADR 0016), dans l'ordre du rattachement "
        "(titre, puis documents de la plus à la moins citée, puis corrections), `corrections.json` appliqué. Vide "
        "pour un conseil communal, dont les Objets n'appartiennent qu'à leur commune."
    )


DateSeance = TypeAliasType(
    "DateSeance", Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$")]
)


class PointOrdreDuJour(Modele):
    numero: str | None = Field(description="Numéro du point tel que la source l'affiche.")
    titre: str = Field(description="`item_title` de la source, noms de particuliers masqués (« [particulier] », ADR 0007).")
    categorie: str | None
    resultat: str | None = Field(description="Résultat brut (« Transmise au CE », « Renvoi en Municipalité »…).")
    objet: CleElement | None = Field(description="Clé de l'Objet du point, quand il est dans l'archive.")


class Seance(Enveloppe):
    """`conseils/<conseil>/seances/<AAAA-MM-JJ>.json` : une Séance d'un conseil. Sa clé est `<conseil>/<jour>`."""

    version: Literal[1] = Field(description="Version 1.")
    id: int | None = Field(description="Identifiant de la Séance dans OpenParlData ; `null` pour une Séance scrapée.")
    date: DateSeance = Field(description="Jour, heure locale comprise quand la source la donne (`2026-10-01T20:00`).")
    nom: str = Field(description="Nom brut de la source ; le site affiche un nom composé à partir de la date.")
    lien: Lien | None
    ordre_du_jour: list[PointOrdreDuJour]
    documents: list[DocumentObjet] = Field(
        default=[],
        exclude_if=lambda documents: not documents,
        description="Documents de la Séance (ordre du jour, procès-verbal…), titres masqués. Absent quand il n'y en "
        "a pas : Lausanne et Yverdon n'en ont pas.",
    )


class Correction(Modele):
    """Une correction de rattachement écrite à la main dans `corrections.json` (ADR 0016)."""

    objet: CleElement = Field(description="Clé de l'Objet corrigé (`vd/26_INT_140`).")
    retirer: list[NumeroOfs] = Field(default=[], description="Communes à retirer du rattachement par le nom.")
    ajouter: list[NumeroOfs] = Field(
        default=[], description="Communes à ajouter, en fin de liste, avec l'origine `correction`."
    )
    reprendre: bool = Field(
        default=False,
        description="Pour un Incident (`polcant/<guid>`) que la règle des noms retient (motif `nom`) : la propriétaire "
        "a lu le communiqué sur vd.ch, son titre ne nomme personne, il est repris. Sans effet sur un avis de "
        "disparition, ni sur un titre que le masquage changerait (ADR 0021).",
    )
    note: str = Field(min_length=1, description="La raison de la correction, pour qui la relit.")


class Corrections(RootModel[list[Correction]]):
    """`corrections.json`, à la racine du dépôt de données : les corrections de rattachement, écrites à la main et
    appliquées à chaque import comme au rattrapage. Sans enveloppe : le cron ne l'écrit jamais."""


CibleRetrait = TypeAliasType(
    "CibleRetrait", Annotated[str, StringConstraints(pattern=r"^(titre|nom|point:[1-9][0-9]*|document:https?://\S+)$")]
)


class Retrait(Modele):
    """Une correction par élément (ADR 0007), écrite à la main dans `retraits.json` pour un retrait : le texte
    corrigé d'un champ d'un élément de l'archive, que le cron réapplique à chaque import et à chaque rattrapage. Le
    nom retiré n'y figure jamais."""

    element: CleElement = Field(description="Clé de l'Objet (`5586/POS25-115`) ou de la Séance (`5586/2026-10-20`).")
    cible: CibleRetrait = Field(
        description="Le champ corrigé : `titre` (d'un Objet), `nom` (d'une Séance), `point:<n>` (titre du n-ième "
        "point de l'ordre du jour d'une Séance, à partir de 1) ou `document:<lien>` (titre du document qui a ce lien)."
    )
    empreinte: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")] | None = Field(
        default=None,
        description="Pour un `point:<n>` seulement : HMAC-SHA256, en hexadécimal, du titre d'origine du point, sous la "
        "clé secrète du dépôt de données (`RETRAITS_CLE`, ADR 0007). Le cron corrige chaque point qui a cette "
        "empreinte, au rang `<n>` ou ailleurs si la source a inséré ou retiré des points. Absente : le point au rang "
        "`<n>`.",
    )
    texte: str = Field(min_length=1, description="Le texte qui remplace celui de la source, sans le nom retiré.")
    date: dt.date = Field(description="Jour du retrait.")

    @model_validator(mode="after")
    def _empreinte_d_un_point(self) -> Retrait:
        if self.empreinte is not None and not self.cible.startswith("point:"):
            raise ValueError("une empreinte ne vise qu'un point d'ordre du jour (`point:<n>`)")
        return self


class Retraits(RootModel[list[Retrait]]):
    """`retraits.json`, à la racine du dépôt de données : les corrections par élément des retraits, écrites à la
    main et appliquées après le masquage, à chaque import comme au rattrapage, pour tous les conseils. Sans
    enveloppe : le cron ne l'écrit jamais."""


# --- Fichiers de lecture des conseils (conseils/*.json, dépôt de données ; ADR 0017) ---------------------------
# Reconstruits en entier depuis l'archive à chaque import : c'est ce que le site lit pour lister.


class Auteur(Modele):
    nom: str
    parti: str | None


class LigneObjet(Modele):
    """Un Objet en ligne légère, commune aux listes par année, à « Au Grand Conseil » et à l'index : de quoi
    l'afficher dans une liste. Le détail est dans son fichier d'archive."""

    cle: CleElement = Field(description="`<conseil>/<numéro>` : le fichier d'archive de l'Objet.")
    numero: str
    type: str
    depose: dt.date | None
    titre: str
    auteurs: list[Auteur] = Field(description="Les deux premiers contributeurs, dans l'ordre de la source.")
    nombre_auteurs: Annotated[int, Field(ge=0)] = Field(description="Nombre de tous les contributeurs.")
    statut: Statut | None
    derniere_etape: dt.date | None = Field(description="Date de la dernière étape datée.")
    communes: list[CommuneRattachee] = Field(
        description="Grand Conseil : les communes rattachées, dans l'ordre du rattachement. Vide pour un conseil "
        "communal, dont les Objets n'appartiennent qu'à sa commune."
    )


class ListeObjets(Enveloppe):
    """`conseils/<conseil>/objets-<année>.json` : les Objets du conseil déposés cette année-là, du plus récent au
    plus ancien. Un Objet sans date de dépôt est classé à l'année de sa première étape datée ; sans aucune date, il
    n'est dans aucune liste (son fichier d'archive reste ouvrable)."""

    version: Literal[1] = Field(description="Version 1.")
    conseil: CleConseil
    annee: int
    objets: list[LigneObjet]


class LigneSeance(Modele):
    """Une Séance en ligne légère : de quoi l'afficher dans une liste, sans son ordre du jour."""

    cle: CleElement = Field(description="`<conseil>/<jour>` : le fichier d'archive de la Séance.")
    date: DateSeance
    points: Annotated[int, Field(ge=0)] = Field(description="Nombre de points de l'ordre du jour.")
    documents: list[DocumentObjet] = Field(
        default=[],
        exclude_if=lambda documents: not documents,
        description="Les documents d'une Séance sans points, que sa ligne montre à la place du nombre de points. "
        "Absent pour une Séance avec points ou sans documents.",
    )


class ListeSeances(Enveloppe):
    """`conseils/<conseil>/seances.json` : toutes les Séances du conseil, de la plus récente à la plus ancienne."""

    version: Literal[1] = Field(description="Version 1.")
    conseil: CleConseil
    seances: list[LigneSeance]


class RattachementsCommune(Enveloppe):
    """`conseils/communes/<ofs>.json` (« Au Grand Conseil ») : les Objets du Grand Conseil rattachés à la commune,
    par date de dernière étape décroissante. Écrit seulement s'il y en a au moins un."""

    version: Literal[1] = Field(description="Version 1.")
    commune: NumeroOfs
    objets: list[LigneObjet]


class ConseilIndexe(Modele):
    """Un conseil dans l'index : de quoi remplir le volet et les compteurs sans autre requête."""

    cle: CleConseil
    source: IdSource = Field(description="La source qui donne le conseil, dans `sources.json`.")
    nom: str = Field(description="Nom du conseil, tiré du nom de sa source (« Conseil communal de Lausanne »).")
    commune: NumeroOfs | None = Field(description="La commune d'un conseil communal ; `null` pour le Grand Conseil.")
    donne: list[DonneeConseil]
    objets: Annotated[int, Field(ge=0)] = Field(description="Nombre d'Objets listés, toutes années confondues.")
    objets_par_annee: dict[str, Annotated[int, Field(ge=1)]] = Field(
        description="Nombre d'Objets par année (« 2026 »), une par fichier `objets-<année>.json`."
    )
    recents: list[LigneObjet] = Field(
        description="Les Objets des 14 derniers jours (date de dépôt, sinon de la première étape datée), du plus "
        "récent au plus ancien."
    )
    seances: Annotated[int, Field(ge=0)] = Field(description="Nombre de Séances.")
    prochaine_seance: CleElement | None = Field(description="La première Séance du jour du passage ou après.")
    derniere_seance: CleElement | None = Field(description="La dernière Séance avant le jour du passage.")


class IndexConseils(Enveloppe):
    """`conseils/index.json` : chaque conseil importé, dans l'ordre de `sources.json`, et le nombre d'Objets du
    Grand Conseil rattachés à chaque commune."""

    version: Literal[1] = Field(description="Version 1.")
    conseils: list[ConseilIndexe]
    communes: dict[str, Annotated[int, Field(ge=1)]] = Field(
        description="Par n° OFS de commune (« 5586 »), le nombre d'Objets du Grand Conseil qui lui sont rattachés. "
        "Une commune absente n'en a aucun : « Au Grand Conseil » est vide sans autre requête."
    )


# --- Incidents (incidents.json, ADR 0021) ----------------------------------------------------------------------

IdIncident = TypeAliasType("IdIncident", Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")])


class Incident(Modele):
    """Un Incident : un communiqué de la police cantonale vaudoise, réduit à son titre, sa date, son lien et les
    communes que nomme son titre (ADR 0006, ADR 0016). Jamais son texte."""

    id: IdIncident = Field(description="Le `guid` du flux (« news-26822 »), stable d'un passage à l'autre.")
    titre: Annotated[str, StringConstraints(min_length=1, max_length=300)] = Field(
        description="Titre du communiqué, espaces réduits ; un titre que le masquage changerait n'est jamais écrit (ADR 0007, ADR 0021)."
    )
    date: Horodatage = Field(description="Date de publication du communiqué (`pubDate`), en UTC.")
    lien: Lien = Field(description="Le communiqué sur vd.ch.")
    communes: list[NumeroOfs] = Field(
        description="Les communes que nomme le titre, dans leur ordre (ADR 0016) ; vide : l'Incident ne va qu'au "
        "fil du canton."
    )


class FichierIncidents(Enveloppe):
    """`incidents.json` : les Incidents des 90 derniers jours, du plus récent au plus ancien. L'historique git du
    dépôt de données garde les plus anciens. Réécrit seulement quand la liste ou les nombres de communiqués lus et
    non repris changent."""

    version: Literal[1] = Field(description="Version 1.")
    incidents: list[Incident]
    lus: int = Field(
        0, ge=0, description="Le nombre de communiqués lisibles du flux au dernier passage qui l'a lu ; 0 avant le premier."
    )
    non_repris: int = Field(
        0,
        ge=0,
        description="Parmi eux, ceux qui ne sont pas repris parce qu'ils pourraient nommer quelqu'un (avis de "
        "disparition, nom probable, lien qui ne suit pas le titre) : le site le dit, une omission n'est jamais muette.",
    )


# --- Génération du JSON Schema ---------------------------------------------------------------------------------

# Un JSON Schema par document : `schema/<nom>.schema.json`.
DOCUMENTS: dict[str, type[BaseModel]] = {
    "sources": FichierSources,
    "enveloppe": Enveloppe,
    "etat-sources": EtatSources,
    "import-conseils": ImportConseils,
    "etat-sites": EtatSites,
    "membres-conseil": MembresConseil,
    "objet": Objet,
    "seance": Seance,
    "liste-objets": ListeObjets,
    "liste-seances": ListeSeances,
    "index-conseils": IndexConseils,
    "rattachements-commune": RattachementsCommune,
    "corrections": Corrections,
    "retraits": Retraits,
    "incidents": FichierIncidents,
}


class _SansTitresDeChamps(GenerateJsonSchema):
    def field_title_should_be_set(self, schema) -> bool:  # noqa: ANN001
        return False


def json_schema(modele: type[BaseModel]) -> dict:
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        **modele.model_json_schema(schema_generator=_SansTitresDeChamps),
    }


def ecrire_schemas(dossier: Path = DOSSIER_SCHEMA) -> list[Path]:
    dossier.mkdir(parents=True, exist_ok=True)
    ecrits = []
    for nom, modele in DOCUMENTS.items():
        chemin = dossier / f"{nom}.schema.json"
        chemin.write_text(json.dumps(json_schema(modele), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        ecrits.append(chemin)
    return ecrits


if __name__ == "__main__":
    for chemin in ecrire_schemas():
        print(chemin.relative_to(RACINE))
