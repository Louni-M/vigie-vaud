"""Un passage du cron (ADR 0005, 0014 et 0015) : sondes et état des sources, puis import quotidien des conseils.

Le passage relit `sources.json` et l'état précédent dans un clone du dépôt de données, sonde chaque source qui a
un bloc `sonde` et le site de chaque commune due (`sonde_sites.py`, par le robot communal), écrit
`etat-sources.json`, copie `schema/`, importe les conseils dus (`conseils.py` : OpenParlData, et les sites des
communes par le robot communal). Il committe (l'historique sert d'archive) et pousse après chaque phase : les
sondes, puis l'import d'OpenParlData, puis celui des sites des communes ; un passage arrêté au délai du job ne perd
que la phase en cours, et une phase qui n'a rien changé ne committe rien. Il ouvre l'issue
`panne-source` d'une source en panne et ferme celle d'une source disponible, dans le dépôt de données ; pour les
communes scrapées, l'issue est celle de leur plateforme (« Panne : i-web »), avec la liste des communes en panne,
ouverte avec la première et fermée au retour de la dernière. Une erreur de l'API des issues ne fait pas échouer le
passage : l'état est tout de même écrit et publié, et le passage suivant, qui compare de nouveau l'état aux issues
ouvertes, refait ce qui a manqué.

Les sondes des sources tournent à chaque passage (planifié toutes les 30 minutes, lancé 5 à 8 fois par jour). Chaque conseil, lui, s'importe une fois
par jour, au premier passage après 7 h à Lausanne, depuis le jour de son dernier import réussi ; un import en échec
est refait au passage suivant. Le site d'une commune est sondé une fois par jour, juste avant son import : une sonde
en échec saute l'import et est refaite au passage suivant. Quand aucun import d'un conseil n'a réussi depuis plus de
24 h, ou dès le premier échec d'un conseil qui n'a jamais été importé, le passage ouvre son issue `import-conseils`,
qu'il commente et ferme au premier import réussi. Seules les sondes mettent une source en panne : un import en échec
ne touche pas à l'état des sources. Pour les communes scrapées, l'issue `import-conseils` est aussi celle de leur
plateforme (« Import en échec : i-web »), comme l'issue `a-verifier` (« À vérifier : i-web »), qui liste les conseils
sans aucune nouvelle Séance, tenue ou annoncée, depuis 9 mois.

Dès que `etat-sites.json` existe dans le dépôt de données, le passage ne lit plus aucun site de commune : la machine de
lecture s'en charge (`machine_lecture.py`, ADR 0023). Le passage publie ce qu'elle a écrit, accorde les mêmes issues, et
ouvre « Lecture des sites arrêtée » (`lecture-sites`) quand aucune lecture n'a abouti depuis plus de 24 h. Le
`--rattrapage-cible` décrit plus bas est alors refusé : il se lance sur la machine (docs/machine-de-lecture.md). Tant
que ce fichier manque, tout ce qui précède vaut.

En local, contre un clone du dépôt de données (depuis `pipeline/`) :

    uv run python cron.py --depot ../../vigie-vaud-donnees --sans-push
    uv run python cron.py --depot ../../vigie-vaud-donnees --sans-push --rattrapage
    uv run python cron.py --depot ../../vigie-vaud-donnees --sans-push --rattrapage-cible i-web

`--sans-push` écrit l'état et committe sans pousser, et affiche les issues au lieu de les ouvrir. `--rattrapage`
importe tous les conseils d'OpenParlData depuis tout l'historique, à toute heure (le même chemin, `depuis` vide),
sans toucher aux sites des communes. `--rattrapage-cible` (ADR 0010) prend une plateforme (`i-web`) ou le n° OFS
d'une commune scrapée et rouvre toutes les pages de son site ou de ceux de la plateforme, hors de la fenêtre de
6 mois et sans plafond de requêtes, au même débit, sans toucher à OpenParlData ni aux autres communes ; il note
l'heure de chaque rattrapage dans `conseils/import.json` (`rattrapages`). En production, le workflow réutilisable
`.github/workflows/cron.yml` lance la même commande sans `--sans-push`, avec le `GITHUB_TOKEN` et le
`GITHUB_REPOSITORY` du dépôt de données dans l'environnement, et son secret `RETRAITS_CLE` (la clé des empreintes des
retraits, ADR 0007 ; sans elle, l'issue `retrait-sans-effet` le dit), puis publie le dépôt sur Pages ; un lancement manuel
(`workflow_dispatch`) y ajoute `--rattrapage` avec l'entrée `rattrapage`, ou `--rattrapage-cible` avec l'entrée
`rattrapage_cible`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import traceback
from collections.abc import Callable, Collection, Iterable, Mapping
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from datetime import time as time_du_jour
from pathlib import Path
from typing import Protocol

import httpx
from pydantic import ValidationError

from conseils import (
    FICHIER_IMPORT,
    OpenParlData,
    ecrire,
    importer_conseils,
    lire_dates_import,
    lire_imports,
    lire_premiers_imports,
    reconstruire,
)
from incidents import ID_SOURCE as ID_INCIDENTS
from incidents import Bilan as BilanIncidents
from incidents import FICHIER_INCIDENTS, importer_les_incidents
from retraits import FICHIER_RETRAITS, ConstatRetraits, cible_affichee, cle_des_retraits, constat_des_retraits
from robot_communal import Alternance, CrawlDelayTropLong, Robot, alterner, erreur_tls, robot_des_sources
from schema import (
    DOSSIER_SCHEMA,
    FUSEAU,
    RACINE,
    EtatSites,
    EtatSource,
    EtatSources,
    FichierSources,
    ImportConseils,
    Plateforme,
    Retrait,
    Sonde,
    Source,
    lire_sources,
)
from sites_communaux import mois_plus_tot
from sonde_sites import sonder_site

FICHIER_ETAT = "etat-sources.json"
# Écrit par la machine de lecture (`machine_lecture.py`, ADR 0023) : tant qu'il manque, le passage lit les sites.
FICHIER_ETAT_SITES = "etat-sites.json"
ECHECS_AVANT_PANNE = 2
# L'adresse du dépôt vient de `config.json`, puisque le dépôt est renommé à la fin de J0.
USER_AGENT = f"VigieVaud-sonde (+{json.loads((RACINE / 'config.json').read_text(encoding='utf-8'))['depot']})"


@dataclass(frozen=True)
class SorteIssue:
    """Une sorte d'issue ouverte par plateforme pour les communes scrapées : `panne-source` (`PANNES`),
    `import-conseils` (`IMPORTS`) et `a-verifier` (`A_VERIFIER`). `constat` et `retour` reçoivent `{plateforme}`."""

    etiquette: str
    titre: str  # « Panne » : l'issue s'intitule « Panne : i-web »
    constat: str  # la phrase qui précède la liste des communes
    suite: str  # le paragraphe qui la suit
    touchees: str  # « Communes en panne : … », en commentaire quand la liste change
    revenues: str  # « De nouveau disponibles : … », au même commentaire et à la fermeture
    retour: str  # la phrase du commentaire de fermeture


# Une commune touchée, avec ce qui la touche, dans l'issue de sa plateforme : (source, « depuis le …, marqueur absent »).
Touchee = tuple[Source, str]


class ClientIssues(Protocol):
    """Les issues `panne-source`, `import-conseils`, `a-verifier`, `retrait-sans-effet` et `lecture-sites` du dépôt de
    données : `IssuesGitHub` en production, `IssuesAffichees` sans push. Une erreur de l'API lève `httpx.HTTPError`."""

    def signalees(self, sources: list[Source]) -> set[str] | None:
        """Identifiants des `sources` qui ont une issue `panne-source` ouverte, ou `None` pour un client qui ne voit
        pas les issues : le passage les suppose alors ouvertes pour les sources en panne dans l'état relu."""

    def panne(self, source: Source, etat: EtatSource) -> None:
        """La source est en panne sans issue ouverte ; `etat.depuis` est l'heure de la première sonde en échec."""

    def retour(self, source: Source, panne: EtatSource | None, etat: EtatSource) -> None:
        """La source qui a une issue ouverte est disponible depuis `etat.depuis`. `panne` est son état en panne
        quand elle revient à ce passage, `None` quand son retour date d'un passage précédent."""

    def plateformes_signalees(self, sorte: SorteIssue, plateformes: list[Plateforme]) -> dict[str, set[str]] | None:
        """Pour chaque plateforme qui a une issue ouverte de cette `sorte`, les identifiants des sources communales
        que l'issue liste ; `None` pour un client qui ne voit pas les issues : le passage les déduit alors de l'état
        ou des imports relus."""

    def plateforme_touchee(self, sorte: SorteIssue, plateforme: Plateforme, communes: list[Touchee]) -> None:
        """Des communes de la plateforme sont touchées, sans issue ouverte de cette `sorte` : `communes`, dans
        l'ordre de `sources.json`, chacune avec ce qui la touche (« depuis le …, marqueur absent »)."""

    def liste_plateforme(
        self, sorte: SorteIssue, plateforme: Plateforme, communes: list[Touchee], revenues: list[Source]
    ) -> None:
        """L'issue ouverte de la plateforme liste d'autres communes que `communes` : la liste change. `revenues` sont
        les communes listées qui ne sont plus touchées."""

    def retour_plateforme(self, sorte: SorteIssue, plateforme: Plateforme, revenues: list[Source]) -> None:
        """Plus aucune commune de la plateforme qui a une issue ouverte de cette `sorte` n'est touchée ; `revenues`
        sont celles que l'issue listait."""

    def imports_signales(self, conseils: list[Source]) -> set[str] | None:
        """Identifiants des `conseils` qui ont une issue `import-conseils` ouverte, ou `None` pour un client qui ne
        voit pas les issues : le passage lui signale alors chaque conseil en échec, à chaque passage, et le retour
        de ceux qui étaient en échec avant lui."""

    def import_en_echec(self, conseil: Source, dernier: datetime | None) -> None:
        """Aucun import du conseil n'a réussi depuis plus de 24 h, sans issue ouverte ; `dernier` est l'heure du
        dernier import réussi, `None` pour un conseil qui n'a encore jamais été importé."""

    def import_retour(self, conseil: Source, dernier: datetime) -> None:
        """Le conseil qui a une issue ouverte a de nouveau été importé, à `dernier`."""

    def retraits_signales(self) -> set[str] | None:
        """Ce que liste l'issue `retrait-sans-effet` ouverte (`identifiants_retraits`), un ensemble vide sans issue
        ouverte, ou `None` pour un client qui ne voit pas les issues : le passage lui signale alors le constat à
        chaque passage."""

    def retraits_sans_effet(self, constat: ConstatRetraits) -> None:
        """Des retraits sont sans effet ou non vérifiés, sans issue ouverte."""

    def liste_retraits(self, constat: ConstatRetraits) -> None:
        """L'issue ouverte liste d'autres retraits que `constat` : la liste change."""

    def retraits_en_effet(self) -> None:
        """Chaque retrait de l'issue ouverte a de nouveau effet."""

    def arret_signale(self) -> bool | None:
        """Vrai si l'issue `lecture-sites` est ouverte, ou `None` pour un client qui ne voit pas les issues : le
        passage lui signale alors l'arrêt à chaque passage, sans retour."""

    def lecture_arretee(self, derniere: datetime | None) -> None:
        """Aucune lecture des sites n'a abouti depuis plus de 24 h, sans issue ouverte ; `derniere` est l'heure de la
        dernière, `None` si `etat-sites.json` ne se lit pas."""

    def lecture_de_retour(self, derniere: datetime) -> None:
        """Une lecture des sites a de nouveau abouti, à `derniere`, et l'issue est ouverte."""


class IssuesAffichees:
    """Client d'issues du mode local : il affiche ce qu'il signalerait, sans rien ouvrir."""

    def signalees(self, sources: list[Source]) -> None:
        return None

    def panne(self, source: Source, etat: EtatSource) -> None:
        print(f"Panne : {source.nom} (depuis {etat.depuis:%Y-%m-%d %H:%M}Z, {etat.motif})")

    def retour(self, source: Source, panne: EtatSource | None, etat: EtatSource) -> None:
        print(f"Retour : {source.nom} (disponible depuis {etat.depuis:%Y-%m-%d %H:%M}Z)")

    def plateformes_signalees(self, sorte: SorteIssue, plateformes: list[Plateforme]) -> None:
        return None

    def plateforme_touchee(self, sorte: SorteIssue, plateforme: Plateforme, communes: list[Touchee]) -> None:
        print(f"{titre_plateforme(sorte, plateforme)} : {', '.join(_commune_touchee(c) for c in communes)}")

    def liste_plateforme(
        self, sorte: SorteIssue, plateforme: Plateforme, communes: list[Touchee], revenues: list[Source]
    ) -> None:
        self.plateforme_touchee(sorte, plateforme, communes)

    def retour_plateforme(self, sorte: SorteIssue, plateforme: Plateforme, revenues: list[Source]) -> None:
        print(f"{titre_plateforme(sorte, plateforme)} : {sorte.retour.format(plateforme=plateforme.nom)}")

    def imports_signales(self, conseils: list[Source]) -> None:
        return None

    def import_en_echec(self, conseil: Source, dernier: datetime | None) -> None:
        reussi = f"dernier import réussi {dernier:%Y-%m-%d %H:%M}Z" if dernier else "aucun import réussi"
        print(f"{titre_import(conseil)} ({reussi})")

    def import_retour(self, conseil: Source, dernier: datetime) -> None:
        print(f"Import de retour : {conseil.nom} (importé {dernier:%Y-%m-%d %H:%M}Z)")

    def retraits_signales(self) -> None:
        return None

    def retraits_sans_effet(self, constat: ConstatRetraits) -> None:
        print(commentaire_retraits(constat))

    def liste_retraits(self, constat: ConstatRetraits) -> None:
        self.retraits_sans_effet(constat)

    def retraits_en_effet(self) -> None:
        print(RETRAITS_EN_EFFET)

    def arret_signale(self) -> None:
        return None

    def lecture_arretee(self, derniere: datetime | None) -> None:
        print(f"{TITRE_ARRET} : {_constat_arret(derniere)}")

    def lecture_de_retour(self, derniere: datetime) -> None:
        print(_retour_lecture(derniere))


ETIQUETTE_PANNE = "panne-source"
ETIQUETTE_IMPORT = "import-conseils"
ETIQUETTE_A_VERIFIER = "a-verifier"

_SUITE_LISTE = "Le cron tient cette liste à jour à chaque passage et fermera l'issue au retour de la dernière commune."

PANNES = SorteIssue(
    etiquette=ETIQUETTE_PANNE,
    titre="Panne",
    constat="La sonde du site de ces communes de {plateforme} échoue",
    suite="Tant que la sonde d'une commune échoue, son import du jour est sauté ; le site garde ce qui a déjà été "
    f"importé. {_SUITE_LISTE}",
    touchees="Communes en panne",
    revenues="De nouveau disponibles",
    retour="Plus aucune commune de {plateforme} n'est en panne",
)
IMPORTS = SorteIssue(
    etiquette=ETIQUETTE_IMPORT,
    titre="Import en échec",
    constat="Aucun import du conseil de ces communes de {plateforme} n'a réussi depuis plus de 24 h, ou aucun "
    "encore pour un conseil jamais importé",
    suite="Le cron réessaie l'import à chaque passage ; le journal du workflow donne la cause de chaque échec. Une "
    "commune n'est pas en panne pour autant : le site garde ce qui a déjà été importé et seul le badge de fraîcheur "
    f"vieillit. {_SUITE_LISTE}",
    touchees="Communes sans import réussi",
    revenues="De nouveau importées",
    retour="Le conseil de chaque commune de {plateforme} est de nouveau importé",
)
# La même issue une fois les sites lus par la machine de lecture (ADR 0023) : la cause n'est plus au même endroit.
IMPORTS_MACHINE = replace(
    IMPORTS,
    suite="La machine de lecture réessaie l'import toutes les 3 heures ; son journal donne la cause de chaque échec "
    "(marche à suivre : `docs/machine-de-lecture.md` du dépôt principal). Une commune n'est pas en panne pour "
    "autant : le site garde ce qui a déjà été importé et seul le badge de fraîcheur vieillit. "
    f"{_SUITE_LISTE}",
)
A_VERIFIER = SorteIssue(
    etiquette=ETIQUETTE_A_VERIFIER,
    titre="À vérifier",
    constat="Le site de ces communes de {plateforme} ne montre aucune nouvelle Séance, tenue ou annoncée, depuis "
    "9 mois",
    suite="La page de liste répond et se lit, mais elle est peut-être figée alors que le conseil publie ailleurs : "
    "à vérifier sur le site de la commune. La Couverture ne change pas. Le cron tient cette liste à jour à chaque "
    "passage et fermera l'issue quand la dernière commune aura de nouveau une Séance.",
    touchees="Communes à vérifier",
    revenues="Avec une nouvelle Séance",
    retour="Chaque commune de {plateforme} a de nouveau une Séance de moins de 9 mois",
)


class IssuesGitHub:
    """Client d'issues du cron : il ouvre et ferme les issues `panne-source`, `import-conseils` et `a-verifier` du
    dépôt de données `depot` (« propriétaire/nom ») avec le `GITHUB_TOKEN` de ce dépôt (ADR 0014)."""

    def __init__(self, client: httpx.Client, depot: str, jeton: str) -> None:
        self._client = client
        self._api = f"https://api.github.com/repos/{depot}/issues"
        self._entetes = {
            "Authorization": f"Bearer {jeton}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": USER_AGENT,
        }

    def signalees(self, sources: list[Source]) -> set[str]:
        titres = {i["title"] for i in self._issues_ouvertes(ETIQUETTE_PANNE)}
        return {s.id for s in sources if titre_panne(s) in titres}

    def panne(self, source: Source, etat: EtatSource) -> None:
        corps = (
            f"La sonde de {source.nom} échoue depuis le {etat.depuis:%Y-%m-%d à %H:%M} UTC ({etat.motif}).\n\n"
            "Le cron commentera puis fermera cette issue au retour de la source."
        )
        self._requete(
            "POST", self._api, json={"title": titre_panne(source), "body": corps, "labels": [ETIQUETTE_PANNE]}
        )

    def retour(self, source: Source, panne: EtatSource | None, etat: EtatSource) -> None:
        if panne is not None:
            commentaire = f"{source.nom} est de nouveau disponible après {duree(etat.depuis - panne.depuis)}."
        else:
            commentaire = f"{source.nom} est de nouveau disponible depuis le {etat.depuis:%Y-%m-%d à %H:%M} UTC."
        self._fermer(ETIQUETTE_PANNE, titre_panne(source), commentaire)

    def plateformes_signalees(self, sorte: SorteIssue, plateformes: list[Plateforme]) -> dict[str, set[str]]:
        corps = {i["title"]: i.get("body") or "" for i in self._issues_ouvertes(sorte.etiquette)}
        return {
            p.id: _sources_listees(corps[titre_plateforme(sorte, p)])
            for p in plateformes
            if titre_plateforme(sorte, p) in corps
        }

    def plateforme_touchee(self, sorte: SorteIssue, plateforme: Plateforme, communes: list[Touchee]) -> None:
        corps = {"title": titre_plateforme(sorte, plateforme), "body": corps_plateforme(sorte, plateforme, communes)}
        self._requete("POST", self._api, json=corps | {"labels": [sorte.etiquette]})

    def liste_plateforme(
        self, sorte: SorteIssue, plateforme: Plateforme, communes: list[Touchee], revenues: list[Source]
    ) -> None:
        titre = titre_plateforme(sorte, plateforme)
        lignes = [f"{sorte.touchees} : {', '.join(s.nom_court for s, _ in communes)}."]
        if revenues:
            lignes.append(f"{sorte.revenues} : {', '.join(s.nom_court for s in revenues)}.")
        corps = corps_plateforme(sorte, plateforme, communes)
        for numero in [i["number"] for i in self._issues_ouvertes(sorte.etiquette) if i["title"] == titre]:
            self._requete("PATCH", f"{self._api}/{numero}", json={"body": corps})
            self._requete("POST", f"{self._api}/{numero}/comments", json={"body": "\n".join(lignes)})

    def retour_plateforme(self, sorte: SorteIssue, plateforme: Plateforme, revenues: list[Source]) -> None:
        lignes = [sorte.retour.format(plateforme=plateforme.nom) + "."]
        if revenues:
            lignes.append(f"{sorte.revenues} : {', '.join(s.nom_court for s in revenues)}.")
        self._fermer(sorte.etiquette, titre_plateforme(sorte, plateforme), "\n".join(lignes))

    def imports_signales(self, conseils: list[Source]) -> set[str]:
        titres = {i["title"] for i in self._issues_ouvertes(ETIQUETTE_IMPORT)}
        return {s.id for s in conseils if titre_import(s) in titres}

    def import_en_echec(self, conseil: Source, dernier: datetime | None) -> None:
        if dernier is None:
            constat = f"Aucun import de {conseil.nom} n'a encore réussi."
        else:
            constat = f"Aucun import de {conseil.nom} n'a réussi depuis le {dernier:%Y-%m-%d à %H:%M} UTC."
        corps = (
            f"{constat} Le cron le réessaie à chaque passage ; le journal du workflow donne la cause de chaque échec.\n\n"
            "La source n'est pas en panne pour autant : le site garde les données déjà importées et seul le badge "
            "de fraîcheur vieillit. Le cron commentera puis fermera cette issue au premier import réussi."
        )
        self._requete(
            "POST", self._api, json={"title": titre_import(conseil), "body": corps, "labels": [ETIQUETTE_IMPORT]}
        )

    def import_retour(self, conseil: Source, dernier: datetime) -> None:
        commentaire = f"{conseil.nom} est de nouveau importé : import réussi le {dernier:%Y-%m-%d à %H:%M} UTC."
        self._fermer(ETIQUETTE_IMPORT, titre_import(conseil), commentaire)

    def retraits_signales(self) -> set[str]:
        ouvertes = [i for i in self._issues_ouvertes(ETIQUETTE_RETRAITS) if i["title"] == TITRE_RETRAITS]
        return set().union(*(_retraits_listes(i.get("body") or "") for i in ouvertes))

    def retraits_sans_effet(self, constat: ConstatRetraits) -> None:
        corps = {"title": TITRE_RETRAITS, "body": corps_retraits(constat), "labels": [ETIQUETTE_RETRAITS]}
        self._requete("POST", self._api, json=corps)

    def liste_retraits(self, constat: ConstatRetraits) -> None:
        ouvertes = [i["number"] for i in self._issues_ouvertes(ETIQUETTE_RETRAITS) if i["title"] == TITRE_RETRAITS]
        for numero in ouvertes:
            self._requete("PATCH", f"{self._api}/{numero}", json={"body": corps_retraits(constat)})
            self._requete("POST", f"{self._api}/{numero}/comments", json={"body": commentaire_retraits(constat)})

    def retraits_en_effet(self) -> None:
        self._fermer(ETIQUETTE_RETRAITS, TITRE_RETRAITS, RETRAITS_EN_EFFET)

    def arret_signale(self) -> bool:
        return any(i["title"] == TITRE_ARRET for i in self._issues_ouvertes(ETIQUETTE_ARRET))

    def lecture_arretee(self, derniere: datetime | None) -> None:
        corps = {"title": TITRE_ARRET, "body": corps_arret(derniere), "labels": [ETIQUETTE_ARRET]}
        self._requete("POST", self._api, json=corps)

    def lecture_de_retour(self, derniere: datetime) -> None:
        self._fermer(ETIQUETTE_ARRET, TITRE_ARRET, _retour_lecture(derniere))

    def _fermer(self, etiquette: str, titre: str, commentaire: str) -> None:
        """Commente puis ferme les issues ouvertes `etiquette` de ce titre."""
        for numero in [i["number"] for i in self._issues_ouvertes(etiquette) if i["title"] == titre]:
            self._requete("POST", f"{self._api}/{numero}/comments", json={"body": commentaire})
            self._requete("PATCH", f"{self._api}/{numero}", json={"state": "closed", "state_reason": "completed"})

    def _issues_ouvertes(self, etiquette: str) -> list[dict]:
        params = {"labels": etiquette, "state": "open", "per_page": 100}
        issues = self._requete("GET", self._api, params=params).json()
        return [i for i in issues if "pull_request" not in i]

    def _requete(self, methode: str, url: str, **options) -> httpx.Response:
        reponse = self._client.request(methode, url, headers=self._entetes, **options)
        reponse.raise_for_status()
        return reponse


def client_issues(sans_push: bool, environ: Mapping[str, str], client: httpx.Client) -> ClientIssues:
    """Sans push, les issues sont seulement affichées. Avec push, elles s'ouvrent dans le dépôt de données avec son
    `GITHUB_TOKEN` : dans le workflow, `GITHUB_REPOSITORY` désigne ce dépôt, qui porte le déclencheur."""
    if sans_push:
        return IssuesAffichees()
    manquantes = [v for v in ("GITHUB_TOKEN", "GITHUB_REPOSITORY") if not environ.get(v)]
    if manquantes:
        raise SystemExit(f"{' et '.join(manquantes)} absent(s) : lancer le passage avec --sans-push hors du workflow")
    return IssuesGitHub(client, environ["GITHUB_REPOSITORY"], environ["GITHUB_TOKEN"])


def titre_panne(source: Source) -> str:
    return f"Panne : {source.nom}"


def titre_plateforme(sorte: SorteIssue, plateforme: Plateforme) -> str:
    """« Panne : i-web », « Import en échec : i-web », « À vérifier : i-web »."""
    return f"{sorte.titre} : {plateforme.nom}"


# Les identifiants des communes listées, en fin de corps de l'issue d'une plateforme, invisibles dans GitHub : le
# passage suivant y relit la liste sans dépendre de la mise en forme.
_SOURCES_LISTEES = re.compile(r"<!-- sources : ([^>]*) -->")


def _sources_listees(corps: str) -> set[str]:
    m = _SOURCES_LISTEES.search(corps)
    return set(m[1].split()) if m else set()


def _commune_touchee(commune: Touchee) -> str:
    source, detail = commune
    return f"{source.nom_court} ({detail})"


def corps_plateforme(sorte: SorteIssue, plateforme: Plateforme, communes: list[Touchee]) -> str:
    """Le corps de l'issue d'une plateforme : le constat, la liste des communes touchées et ce qui touche chacune,
    la suite, puis leurs identifiants pour le passage suivant."""
    lignes = "\n".join(f"- {_commune_touchee(c)}" for c in communes)
    return (
        f"{sorte.constat.format(plateforme=plateforme.nom)} :\n\n{lignes}\n\n{sorte.suite}\n\n"
        f"<!-- sources : {' '.join(s.id for s, _ in communes)} -->"
    )


# --- Issue `retrait-sans-effet` (ADR 0007) : la clé de l'élément et la cible de chaque retrait, jamais un texte ---

ETIQUETTE_RETRAITS = "retrait-sans-effet"
TITRE_RETRAITS = "Retraits sans effet"
RETRAITS_EN_EFFET = "Chaque retrait de `retraits.json` a de nouveau effet."
_CLE_ABSENTE = "cle-absente"
_RETRAITS_LISTES = re.compile(r"<!-- retraits : ([^>]*) -->")


def _retraits_listes(corps: str) -> set[str]:
    m = _RETRAITS_LISTES.search(corps)
    return set(m[1].split()) if m else set()


def identifiants_retraits(constat: ConstatRetraits) -> set[str]:
    """Ce que l'issue liste, pour que le passage suivant la compare au constat : `<élément>|<cible>` de chaque
    retrait sans effet, `<élément>|<cible>|texte` de chaque retrait au texte à rendre distinct, et `cle-absente` s'il y
    a des retraits non vérifiés."""
    ids = {f"{r.element}|{cible_affichee(r)}" for r in constat.sans_effet}
    ids |= {f"{r.element}|{cible_affichee(r)}|texte" for r in constat.a_distinguer}
    return ids | ({_CLE_ABSENTE} if constat.non_verifies else set())


def _liste_retraits(retraits: Iterable[Retrait]) -> list[str]:
    return list(dict.fromkeys(f"`{r.element}` : `{cible_affichee(r)}`" for r in retraits))


def _phrase_cle_absente(constat: ConstatRetraits) -> str:
    n = len(constat.non_verifies)
    return (
        f"`RETRAITS_CLE` absente : {n} retrait{'s' if n > 1 else ''} à empreinte "
        f"{'sont corrigés' if n > 1 else 'est corrigé'} au point de {'leur' if n > 1 else 'son'} rang, sans "
        "vérification ; un point inséré par la source décale la correction et le nom retiré revient. Donner le secret "
        "`RETRAITS_CLE` du dépôt de données au workflow du cron (ADR 0007)."
    )


def commentaire_retraits(constat: ConstatRetraits) -> str:
    """Une ligne : les retraits sans effet, ceux au texte à rendre distinct, et la clé absente s'il y a lieu."""
    phrases = []
    if constat.sans_effet:
        phrases.append(f"{TITRE_RETRAITS} : {', '.join(_liste_retraits(constat.sans_effet))}.")
    if constat.a_distinguer:
        phrases.append(f"Textes corrigés à rendre distincts : {', '.join(_liste_retraits(constat.a_distinguer))}.")
    if constat.non_verifies:
        phrases.append(_phrase_cle_absente(constat))
    return " ".join(phrases)


def corps_retraits(constat: ConstatRetraits) -> str:
    """Le corps de l'issue : les retraits sans effet, ceux au texte à rendre distinct, la clé absente s'il y a lieu,
    la suite, puis les identifiants pour le passage suivant. Ni le texte corrigé ni le lien d'un document : seulement la clé et la cible."""
    parties = []
    if constat.sans_effet:
        lignes = "\n".join(f"- {ligne}" for ligne in _liste_retraits(constat.sans_effet))
        parties.append(
            "Ces retraits de `retraits.json` sont sans effet : leur cible est introuvable dans l'élément de l'archive, "
            "ou aucun point n'a plus l'empreinte du titre d'origine (la source l'a changé). Le nom retiré peut être "
            f"revenu.\n\n{lignes}"
        )
    if constat.a_distinguer:
        lignes = "\n".join(f"- {ligne}" for ligne in _liste_retraits(constat.a_distinguer))
        parties.append(
            "Ces retraits donnent à plusieurs points d'une même Séance le même texte corrigé : l'archive ne dit pas "
            "lequel a corrigé quoi, et l'un d'eux peut ne plus avoir d'effet. Vérifier chaque point, puis donner à "
            f"chaque retrait un texte distinct.\n\n{lignes}"
        )
    if constat.non_verifies:
        parties.append(_phrase_cle_absente(constat))
    parties.append(
        "Marche à suivre : `docs/retrait.md` du dépôt principal (vérifier l'élément, recalculer l'empreinte ou le "
        "rang, rendre les textes distincts). Le cron tient cette issue à jour à chaque passage et la fermera quand il "
        "n'y aura plus rien à signaler."
    )
    parties.append(f"<!-- retraits : {' '.join(sorted(identifiants_retraits(constat)))} -->")
    return "\n\n".join(parties)


# --- Issue `lecture-sites` (ADR 0023) : la machine de lecture s'est arrêtée --------------------------------------

ETIQUETTE_ARRET = "lecture-sites"
TITRE_ARRET = "Lecture des sites arrêtée"
DELAI_AVANT_ISSUE_ARRET = timedelta(hours=24)


def _constat_arret(derniere: datetime | None) -> str:
    if derniere is None:
        return f"`{FICHIER_ETAT_SITES}` ne se lit pas : l'heure de la dernière lecture est inconnue."
    return f"Aucune lecture des sites des communes n'a abouti depuis le {derniere:%Y-%m-%d à %H:%M} UTC."


def _retour_lecture(derniere: datetime) -> str:
    return f"La lecture des sites a repris : dernière lecture le {derniere:%Y-%m-%d à %H:%M} UTC."


def corps_arret(derniere: datetime | None) -> str:
    return (
        f"{_constat_arret(derniere)} La machine de lecture en fait une toutes les 3 heures.\n\n"
        "Rien n'est effacé et aucune commune ne passe en panne : le site garde ce qui a déjà été importé, et le badge "
        "de fraîcheur des communes scrapées vieillit.\n\n"
        "Marche à suivre : `docs/machine-de-lecture.md` du dépôt principal. Le cron commentera puis fermera cette "
        "issue à la première lecture aboutie."
    )


def titre_import(conseil: Source) -> str:
    return f"Import en échec : {conseil.nom}"


def duree(ecart: timedelta) -> str:
    """Durée d'une panne à la minute : « 3 h 10 », « 2 h », « 40 min »."""
    heures, minutes = divmod(int(ecart.total_seconds()) // 60, 60)
    if not heures:
        return f"{minutes} min"
    return f"{heures} h {minutes:02d}" if minutes else f"{heures} h"


def passage(
    depot: Path,
    sources: FichierSources,
    client: httpx.Client,
    horloge: Callable[[], datetime],
    issues: ClientIssues,
    attendre: Callable[[float], None] = time.sleep,
    rattrapage: bool = False,
    resoudre: Callable[[str], str] = socket.gethostbyname,
    rattrapage_cible: str | None = None,
    alternance: Alternance = alterner,
    fin_de_phase: Callable[[str], None] = lambda message: None,
) -> EtatSources:
    """Sonde chaque source qui a un bloc `sonde` et le site de chaque commune due (`sonder_les_sites`), lit le flux
    puis écrit `etat-sources.json` et copie `schema/` dans `depot`, un clone du dépôt de données. L'état précédent est relu
    dans ce clone ; absent, illisible ou d'une autre version, le passage repart de zéro. Les issues sont ensuite
    accordées à l'état écrit ; une erreur de leur API est affichée sans faire échouer le passage. Vient ensuite
    l'import des conseils dus (`importer_les_conseils`), sauf ceux dont la sonde du site a échoué ou dont le
    `Crawl-delay` dépasse 30 s ; l'import ne touche pas à l'état des sources. Les sites des communes sont sondés et lus par un robot communal, un seul pour
    tout le passage, sur le même client HTTP, avec la même horloge et la même attente, et `resoudre` pour le /24 de
    chaque hôte ; il ralentit les réseaux de la section `reseaux` de `sources.json`, plafonne chaque commune à
    `PLAFOND` requêtes hors rattrapage ciblé, et reçoit puis rend les réseaux bloqués, gardés dans `etat-sources.json`
    (`reseaux`) pour que le passage suivant les teste d'abord. Les sondes, puis les lectures des sites, se font un
    fil par réseau /24 (`alternance`, que reçoit le robot) : un réseau lit pendant que les autres attendent leurs
    5 s ; leurs résultats sont appliqués dans l'ordre de `sources.json`.

    Le passage appelle `fin_de_phase` avec un message de commit (« Passage du cron du 2026-11-13 06:17Z : sondes »)
    à la fin de chaque phase : les sondes (l'état écrit et le schéma copié), puis les Incidents, puis l'import des conseils
    d'OpenParlData, puis celui des sites des communes, puis, s'il y a lieu, l'écriture des réseaux bloqués pendant
    l'import. `main` y committe et pousse ce que la phase a écrit (`publier`), pour qu'un dépassement du délai du job
    ne perde que la phase en cours ; par défaut, rien n'est committé.

    Les Incidents ont leur propre phase, après les sondes et avant les issues, si `sources.json` les déclare
    (`importer_les_incidents`, ADR 0021) : leur état est celui de la lecture du flux, sans sonde à part ; il est
    réécrit dans `etat-sources.json` avec `incidents.json`, et une erreur imprévue de la phase en devient le motif.

    Un `rattrapage` relit tout l'historique des conseils d'OpenParlData, à toute heure, sans toucher aux sites des
    communes. Un `rattrapage_cible` (une plateforme ou le n° OFS d'une commune scrapée, lancé à la main) relit tout
    le site des seules communes visées, à toute heure, chacune sondée d'abord comme au passage ordinaire, sans
    plafond de requêtes mais au même débit, sans toucher à OpenParlData, aux sondes des sources, à l'heure de
    `etat-sources.json` (`genere`, celle du dernier tour des sondes) ni aux autres communes ; une cible qui ne désigne aucune commune scrapée lève `ValueError` avant toute écriture.

    Dès que `etat-sites.json` existe, la machine de lecture lit les sites (ADR 0023) et le passage ne leur envoie plus
    aucune requête, même si ce fichier est illisible. Il en copie les états et les réseaux bloqués dans
    `etat-sources.json` ; la phase des sites des communes en fusionne les dates et refait les fichiers de lecture
    (`publier_les_sites`). Un `rattrapage_cible` lève alors `ValueError` avant toute écriture."""
    rattrapes = conseils_rattrapes(sources, rattrapage, rattrapage_cible)
    bascule = (depot / FICHIER_ETAT_SITES).exists()
    if bascule and rattrapage_cible is not None:
        raise ValueError(
            "rattrapage ciblé : les sites sont lus par la machine de lecture, qui le lance elle-même "
            "(docs/machine-de-lecture.md)"
        )
    genere = a_la_seconde(horloge())
    lu = lire_etat(depot / FICHIER_ETAT)
    precedent = lu.sources if lu else {}
    etats: dict[str, EtatSource] = {}
    for source in sources.sources:
        if source.sonde is None:
            continue
        if rattrapage_cible is not None:
            # Le rattrapage ciblé ne touche qu'aux sites visés : les sondes des sources gardent leur état.
            if source.id in precedent:
                etats[source.id] = precedent[source.id]
            continue
        heure = a_la_seconde(horloge())
        etats[source.id] = _suivant(precedent.get(source.id), heure, sonder(client, source.sonde))
    bloques = lu.reseaux if lu else {}
    robot, sautes = None, {}
    etat_sites = lire_etat_sites(depot) if bascule else None
    if bascule:
        # Illisible : les sites gardent l'état du passage précédent, et l'issue d'arrêt le dit.
        connus = etat_sites.sources if etat_sites else precedent
        sondes = {s.id: connus[s.id] for s in sites_sondes(sources) if s.id in connus}
        bloques = etat_sites.reseaux if etat_sites else bloques
    else:
        robot = robot_des_sources(
            client,
            sources,
            horloge,
            attendre,
            resoudre,
            rattrapage=rattrapage_cible is not None,
            bloques=bloques,
            alternance=alternance,
        )
        sondes, sautes = sonder_les_sites(robot, sources, precedent, lire_imports(depot), horloge, rattrapes)
        bloques = robot.reseaux_bloques()
    etats |= sondes
    incidents = next((s for s in sources.sources if s.id == ID_INCIDENTS), None)
    if incidents is not None and incidents.id in precedent:
        # L'état des Incidents est celui de leur propre phase, qui suit : celui du passage précédent jusque-là.
        etats[incidents.id] = precedent[incidents.id]
    # Le site tient la surveillance pour interrompue d'après l'heure de cet état : un rattrapage ciblé, qui ne sonde que
    # les sites visés, garde donc celle du dernier tour des sondes.
    heure_de_l_etat = lu.genere if rattrapage_cible is not None and lu else genere
    etat = EtatSources(version=1, genere=heure_de_l_etat, sources=etats, reseaux=bloques)
    ecrire_etat(depot / FICHIER_ETAT, etat)
    shutil.rmtree(depot / "schema", ignore_errors=True)
    shutil.copytree(DOSSIER_SCHEMA, depot / "schema")

    def message(phase: str) -> str:
        return f"Passage du cron du {genere:%Y-%m-%d %H:%M}Z : {phase}"

    fin_de_phase(message("sondes"))

    if incidents is not None and rattrapage_cible is None:
        heure = a_la_seconde(horloge())
        bilan = _lire_les_incidents(depot, client, heure)
        etats[incidents.id] = _suivant(precedent.get(incidents.id), heure, bilan.motif)
        etat = etat.model_copy(update={"sources": dict(etats)})
        ecrire_etat(depot / FICHIER_ETAT, etat)
        fin_de_phase(message("incidents"))

    try:
        sondees = [s for s in sources.sources if (s.sonde is not None or s.id == ID_INCIDENTS) and s.id in etats]
        _accorder_issues(issues, sondees, precedent, etats)
        _accorder_pannes_plateformes(issues, sources, precedent, etats)
    except httpx.HTTPError as e:
        print(f"Issues panne-source non mises à jour, le passage suivant réessaiera : {e}", file=sys.stderr)

    opd = OpenParlData(client, horloge, attendre)
    importer_les_conseils(
        depot,
        sources,
        opd,
        robot,
        horloge,
        issues,
        rattrapes,
        sautes,
        lambda phase: fin_de_phase(message(phase)),
        etat_sites,
    )
    if robot is not None and robot.reseaux_bloques() != etat.reseaux:
        # Un réseau bloqué pendant l'import : le passage suivant doit le savoir pour le tester d'abord.
        etat = etat.model_copy(update={"reseaux": robot.reseaux_bloques()})
        ecrire_etat(depot / FICHIER_ETAT, etat)
        fin_de_phase(message("réseaux bloqués"))
    return etat


def _lire_les_incidents(depot: Path, client: httpx.Client, heure: datetime) -> BilanIncidents:
    """`importer_les_incidents`, dans sa propre phase : une erreur imprévue devient le motif de l'échec de la source,
    sans arrêter le passage. Le motif ne garde que le type de l'erreur : son message peut citer un titre, et le motif
    est publié (`etat-sources.json`, issue panne-source)."""
    try:
        bilan = importer_les_incidents(depot, client, heure)
    except Exception as e:
        print(f"Incidents : erreur {type(e).__name__}", file=sys.stderr)
        return BilanIncidents(f"erreur {type(e).__name__}")
    if bilan.motif:
        print(f"Incidents : {bilan.motif}")
    else:
        print(
            f"Incidents : {bilan.incidents} dans la fenêtre, {bilan.rattaches} rattachés"
            + (f", {bilan.illisibles} élément(s) illisible(s)" if bilan.illisibles else "")
            + ("" if bilan.ecrit else ", inchangés")
        )
    for id_, motif in sorted(bilan.ecartes.items()):
        print(f"Incidents : {id_} écarté ({motif})")
    return bilan


def conseils_rattrapes(sources: FichierSources, rattrapage: bool, cible: str | None) -> frozenset[str] | None:
    """Les clés des conseils qu'un rattrapage relit en entier : ceux d'OpenParlData pour un `rattrapage`, ceux des
    communes scrapées de la plateforme ou du n° OFS `cible` pour un rattrapage ciblé ; `None` pour un passage
    ordinaire. Lève `ValueError` si les deux sont demandés, ou si `cible` ne désigne aucune commune scrapée."""
    if cible is None:
        if not rattrapage:
            return None
        return frozenset(s.conseil.cle for s in sources.sources if s.conseil is not None and s.site is None)
    if rattrapage:
        raise ValueError("un rattrapage d'OpenParlData et un rattrapage ciblé ne se lancent pas ensemble")
    cles = frozenset(
        s.conseil.cle
        for s in sites_sondes(sources)
        if s.site.plateforme == cible.strip() or s.conseil.cle == cible.strip().lower()
    )
    if not cles:
        raise ValueError(
            f"rattrapage ciblé : « {cible} » n'est ni une plateforme ni le n° OFS d'une commune scrapée"
        )
    return cles


def _accorder_issues(
    issues: ClientIssues, sondees: list[Source], precedent: dict[str, EtatSource], etats: dict[str, EtatSource]
) -> None:
    """Ouvre l'issue de chaque source en panne qui n'en a pas et ferme celle de chaque source dont la dernière sonde
    a réussi (un seul échec la laisse disponible, sans la faire revenir). La décision part des issues ouvertes, pas
    du seul changement d'état, pour qu'un passage refasse ce qu'un passage précédent a manqué."""
    signalees = issues.signalees(sondees)
    if signalees is None:
        signalees = {id_source for id_source, e in precedent.items() if e.etat == "en_panne"}
    for source in sondees:
        avant, apres = precedent.get(source.id), etats[source.id]
        if apres.etat == "en_panne" and source.id not in signalees:
            issues.panne(source, apres)
        elif apres.echecs_consecutifs == 0 and source.id in signalees:
            issues.retour(source, avant if avant is not None and avant.etat == "en_panne" else None, apres)


def _accorder_pannes_plateformes(
    issues: ClientIssues, sources: FichierSources, precedent: Mapping[str, EtatSource], etats: Mapping[str, EtatSource]
) -> None:
    """L'issue `panne-source` de chaque plateforme, pour ses communes en panne : depuis quand et pourquoi."""

    def en_panne(lus: Mapping[str, EtatSource]) -> dict[str, EtatSource]:
        return {i: e for i, e in lus.items() if e.etat == "en_panne"}

    touchees = {
        i: f"depuis le {e.depuis:%Y-%m-%d à %H:%M} UTC, {e.motif}" if e.depuis else f"en panne, {e.motif}"
        for i, e in en_panne(etats).items()
    }
    _accorder_issues_plateformes(issues, PANNES, sources, touchees, en_panne(precedent).keys())


def _accorder_issues_plateformes(
    issues: ClientIssues,
    sorte: SorteIssue,
    sources: FichierSources,
    touchees: Mapping[str, str],
    avant: Collection[str],
) -> None:
    """Une issue de cette `sorte` par plateforme pour les communes scrapées : ouverte avec la première commune
    touchée, sa liste mise à jour quand une commune y entre ou en sort, fermée au retour de la dernière. `touchees`
    donne, par identifiant de source, ce qui touche chaque commune à ce passage. Comme pour une source, la décision
    part des communes que listent les issues ouvertes ; un client qui ne les voit pas les laisse déduire de `avant`,
    les communes touchées d'après l'état ou les imports relus."""
    sites = sites_sondes(sources)
    plateformes = [p for p in sources.plateformes if any(s.site.plateforme == p.id for s in sites)]
    if not plateformes:
        return
    par_plateforme = {p.id: [s for s in sites if s.site.plateforme == p.id] for p in plateformes}
    signalees = issues.plateformes_signalees(sorte, plateformes)
    if signalees is None:
        deduites = {p: {s.id for s in siennes if s.id in avant} for p, siennes in par_plateforme.items()}
        signalees = {p: ids for p, ids in deduites.items() if ids}
    for plateforme in plateformes:
        siennes = par_plateforme[plateforme.id]
        communes = [(s, touchees[s.id]) for s in siennes if s.id in touchees]
        listees = signalees.get(plateforme.id)
        revenues = [s for s in siennes if listees and s.id in listees and s.id not in touchees]
        if communes and listees is None:
            issues.plateforme_touchee(sorte, plateforme, communes)
        elif communes and {s.id for s, _ in communes} != listees:
            issues.liste_plateforme(sorte, plateforme, communes, revenues)
        elif not communes and listees is not None:
            issues.retour_plateforme(sorte, plateforme, revenues)


def a_la_seconde(heure: datetime) -> datetime:
    return heure.astimezone(UTC).replace(microsecond=0)


def ecrire_etat(chemin: Path, etat: EtatSources | EtatSites) -> None:
    chemin.write_text(etat.model_dump_json(indent=2) + "\n", encoding="utf-8")


def lire_etat(chemin: Path) -> EtatSources | None:
    """L'état du passage précédent ; `None` s'il est absent, illisible ou d'une autre version."""
    try:
        return EtatSources.model_validate_json(chemin.read_bytes())
    except (FileNotFoundError, ValidationError):
        return None


def sonder(client: httpx.Client, sonde: Sonde) -> str | None:
    """Envoie la sonde : une seule requête, sans nouvel essai. Renvoie `None` si elle réussit, sinon le motif court
    de son échec. Rien de la réponse n'est conservé (DCG 8401)."""
    try:
        reponse = client.get(sonde.url, headers={"User-Agent": USER_AGENT}, timeout=sonde.delai)
    except httpx.TimeoutException:
        return "délai dépassé"
    except httpx.RequestError as e:
        return "erreur TLS" if erreur_tls(e) else "erreur réseau"
    if not reponse.is_success:
        return f"HTTP {reponse.status_code}"
    try:
        corps = reponse.json()
    except ValueError:
        return "JSON illisible"
    if not isinstance(corps, dict):
        return "réponse sans enregistrements"
    # ArcGIS répond 200 avec un objet `error` quand la requête est refusée.
    if isinstance(corps.get("error"), dict):
        return f"erreur du service ({corps['error'].get('code', '?')})"
    enregistrements = corps.get(sonde.enregistrements)
    if not isinstance(enregistrements, list):
        return "réponse sans enregistrements"
    if not enregistrements:
        return "réponse vide" if sonde.jamais_vide else None
    if sonde.au_moins is not None and len(enregistrements) < sonde.au_moins:
        return f"réponse tronquée ({len(enregistrements)} sur {sonde.au_moins})"
    for enregistrement in enregistrements:
        absents = [c for c in sonde.champs if c not in _champs(enregistrement)]
        if absents:
            return "champs absents : " + ", ".join(absents)
    return None


def _champs(enregistrement: object) -> dict:
    """Champs d'un enregistrement : `attributes` (JSON ArcGIS) ou `properties` (GeoJSON), sinon l'enregistrement
    lui-même, à plat (OpenParlData)."""
    if not isinstance(enregistrement, dict):
        return {}
    for cle in ("attributes", "properties"):
        if isinstance(enregistrement.get(cle), dict):
            return enregistrement[cle]
    return enregistrement


def lire_etat_sites(depot: Path) -> EtatSites | None:
    """Ce qu'a écrit la machine de lecture ; `None` si le fichier est absent, illisible ou d'une autre version."""
    try:
        return EtatSites.model_validate_json((depot / FICHIER_ETAT_SITES).read_bytes())
    except (FileNotFoundError, ValidationError):
        return None


def _suivant(avant: EtatSource | None, heure: datetime, motif: str | None) -> EtatSource:
    if avant is None:
        avant = EtatSource(
            etat="disponible",
            depuis=None,
            derniere_sonde=heure,
            dernier_succes=None,
            echecs_consecutifs=0,
            motif=None,
        )
    if motif is None:
        retour = avant.etat == "en_panne" or avant.depuis is None
        return EtatSource(
            etat="disponible",
            depuis=heure if retour else avant.depuis,
            derniere_sonde=heure,
            dernier_succes=heure,
            echecs_consecutifs=0,
            motif=None,
        )
    echecs = avant.echecs_consecutifs + 1
    en_panne = echecs >= ECHECS_AVANT_PANNE
    if avant.etat == "en_panne":
        depuis = avant.depuis
    elif en_panne:
        # Avec 2 échecs avant la panne, la sonde précédente était le premier de la série : la panne part de son heure.
        depuis = avant.derniere_sonde if avant.echecs_consecutifs else heure
    else:
        depuis = avant.depuis
    return EtatSource(
        etat="en_panne" if en_panne else "disponible",
        depuis=depuis,
        derniere_sonde=heure,
        dernier_succes=avant.dernier_succes,
        echecs_consecutifs=echecs,
        motif=motif,
    )


# --- Import quotidien des conseils (ADR 0015) ------------------------------------------------------------------

HEURE_IMPORT = time_du_jour(7)  # à Lausanne


def dernier_seuil(heure: datetime) -> datetime:
    """Le dernier 7 h passé à Lausanne, à `heure` ou avant."""
    locale = heure.astimezone(FUSEAU)
    seuil = datetime.combine(locale.date(), HEURE_IMPORT, tzinfo=FUSEAU)
    if seuil > locale:
        seuil = datetime.combine(locale.date() - timedelta(days=1), HEURE_IMPORT, tzinfo=FUSEAU)
    return seuil


def conseils_dus(conseils: list[Source], imports: Mapping[str, datetime], heure: datetime) -> set[str]:
    """Les clés des conseils à importer à `heure` : ceux dont le dernier import réussi précède le dernier 7 h
    passé à Lausanne, et ceux qui n'ont jamais été importés. Un conseil s'importe ainsi au premier passage après
    7 h, une fois par jour, et un import en échec est refait au passage suivant."""
    seuil = dernier_seuil(heure)
    cles = (s.conseil.cle for s in conseils if s.conseil is not None)
    return {c for c in cles if c not in imports or imports[c] < seuil}


def conseils_a_importer(
    conseils: list[Source], imports: Mapping[str, datetime], heure: datetime, rattrapes: Collection[str] | None
) -> set[str]:
    """Les clés des conseils que ce passage importe (et dont il sonde le site) : ceux qui sont dus, ou, pour un
    rattrapage, ceux de `rattrapes`."""
    if rattrapes is None:
        return conseils_dus(conseils, imports, heure)
    return {s.conseil.cle for s in conseils if s.conseil is not None} & set(rattrapes)


def sites_sondes(sources: FichierSources) -> list[Source]:
    """Les sources communales sondées : un bloc `site` et un conseil (une commune non couverte n'en a pas)."""
    return [s for s in sources.sources if s.site is not None and s.conseil is not None]


def sonder_les_sites(
    robot: Robot,
    sources: FichierSources,
    precedent: Mapping[str, EtatSource],
    imports: Mapping[str, datetime],
    horloge: Callable[[], datetime],
    rattrapes: Collection[str] | None = None,
) -> tuple[dict[str, EtatSource], dict[str, str]]:
    """L'état de chaque source communale sondée, et les conseils dont l'import est sauté à ce passage, avec la
    raison. Une commune est sondée une fois par jour, juste avant son import : au passage où son conseil est dû (pour
    un rattrapage, quand sa clé est dans `rattrapes`), sauf si une sonde a déjà réussi depuis le dernier 7 h à
    Lausanne. Une sonde en échec est donc refaite au passage suivant, et la commune passe en panne à deux échecs,
    comme toute source ; tant qu'elle échoue, l'import est sauté. Une commune qui n'est pas sondée à ce passage garde
    son état précédent, comme celle dont le `Crawl-delay` est trop long : ni succès ni panne, mais son import est
    sauté (« Crawl-delay trop long (600 s) »)."""
    sites = sites_sondes(sources)
    heure = a_la_seconde(horloge())
    dus = conseils_a_importer(sites, imports, heure, rattrapes)
    seuil = dernier_seuil(heure)
    etats: dict[str, EtatSource] = {}
    lents: dict[str, str] = {}  # les conseils des sites au `Crawl-delay` trop long, et ce motif

    def sonde(source: Source) -> tuple[str | None, datetime] | CrawlDelayTropLong:
        """La sonde d'une commune, et son heure ; sans état modifié, pour pouvoir passer dans le fil de son réseau."""
        try:
            motif = sonder_site(robot, source)
        except CrawlDelayTropLong as e:
            return e
        return motif, a_la_seconde(horloge())

    def appliquer(source: Source, resultat: tuple[str | None, datetime] | CrawlDelayTropLong) -> None:
        if isinstance(resultat, CrawlDelayTropLong):
            lents[source.conseil.cle] = resultat.motif
            if source.id in precedent:
                etats[source.id] = precedent[source.id]
            return
        motif, quand = resultat
        etats[source.id] = _suivant(precedent.get(source.id), quand, motif)

    def sonder(source: Source) -> None:
        appliquer(source, sonde(source))

    # Un réseau bloqué à un passage précédent est d'abord testé par une seule sonde, celle de sa première commune
    # due, même si elle a déjà été sondée ce jour : elle le rouvre aux autres, ou il reste bloqué.
    for source in sites:
        if source.conseil.cle in dus and robot.a_tester(source.site.seances):
            sonder(source)
    a_sonder = []
    for source in sites:
        if source.id in etats:
            continue
        avant = precedent.get(source.id)
        reussie_ce_jour = avant is not None and not avant.echecs_consecutifs and avant.derniere_sonde >= seuil
        if source.conseil.cle not in dus or reussie_ce_jour:
            if avant is not None:
                etats[source.id] = avant
            continue
        a_sonder.append(source)
    # Un fil par réseau ; les états sont ensuite écrits dans l'ordre des sources.
    resultats = robot.en_alternance(a_sonder, lambda s: s.site.seances, sonde)
    for source, resultat in zip(a_sonder, resultats, strict=True):
        appliquer(source, resultat)
    etats = {s.id: etats[s.id] for s in sites if s.id in etats}
    sautes = {
        s.conseil.cle: f"sonde en échec : {etats[s.id].motif}"
        for s in sites
        if s.id in etats and etats[s.id].echecs_consecutifs
    }
    return etats, sautes | lents


def sans_les_sautes(conseils: list[Source], dus: Collection[str], sautes: Mapping[str, str]) -> set[str]:
    """Les `dus` dont l'import n'est pas sauté ; chaque import sauté est noté au journal avec sa raison."""
    for conseil in conseils:
        if conseil.conseil.cle in dus and conseil.conseil.cle in sautes:
            print(f"Import sauté : {conseil.nom} ({sautes[conseil.conseil.cle]})", file=sys.stderr)
    return set(dus) - sautes.keys()


PHASE_SITES = "sites des communes"


def publier_les_sites(
    depot: Path, sources: FichierSources, etat_sites: EtatSites | None, horloge: Callable[[], datetime]
) -> dict[str, datetime]:
    """Publie ce que la machine de lecture a écrit : ses dates entrent dans `conseils/import.json`, et les fichiers de
    lecture sont refaits depuis l'archive. Une date ne recule jamais, et un premier import déjà noté reste. Rend les
    dates des derniers imports réussis. `etat_sites` est `None` s'il est illisible : les dates ne changent pas."""
    dates = lire_dates_import(depot)
    if etat_sites is not None:
        heure = a_la_seconde(horloge())
        connues = dates or ImportConseils(version=1, genere=heure, conseils={})
        dates = ImportConseils(
            version=1,
            genere=heure,
            conseils=_plus_recentes(connues.conseils, etat_sites.conseils),
            premiers=etat_sites.premiers | connues.premiers,
            rattrapages=_plus_recentes(connues.rattrapages, etat_sites.rattrapages),
        )
    reconstruire(depot, sources, horloge)
    if etat_sites is not None:
        # En dernier : si les fichiers de lecture ne se refont pas, le badge de fraîcheur ne doit pas avancer.
        ecrire(depot, {FICHIER_IMPORT: dates}, heure)
    return dict(dates.conseils) if dates else {}


def _plus_recentes(a: Mapping[str, datetime], b: Mapping[str, datetime]) -> dict[str, datetime]:
    return {cle: max(h for h in (a.get(cle), b.get(cle)) if h is not None) for cle in sorted({*a, *b})}


def importer_les_conseils(
    depot: Path,
    sources: FichierSources,
    opd: OpenParlData,
    robot: Robot | None,
    horloge: Callable[[], datetime],
    issues: ClientIssues,
    rattrapes: Collection[str] | None = None,
    sautes: Mapping[str, str] | None = None,
    fin_de_phase: Callable[[str], None] = lambda phase: None,
    etat_sites: EtatSites | None = None,
) -> None:
    """Importe les conseils dus (pour un rattrapage, ceux de `rattrapes`, depuis tout l'historique) en deux phases,
    chacune suivie de `fin_de_phase`, appelé avec le nom de la phase : ceux d'OpenParlData, puis ceux des sites des communes, lus ensemble, un fil par
    réseau (les séparer par plateforme ferait attendre l'un après l'autre des réseaux qui lisent en même temps). Hors
    rattrapage, accorde les issues `import-conseils` et `a-verifier` aux dates d'import. `sautes` donne, par clé, les conseils dont le site n'est pas lu
    à ce passage et pourquoi (sonde en échec, `Crawl-delay` trop long) : leur import du jour est sauté, ce qui vaut un
    import en échec ordinaire. Seules les sondes
    décident d'une panne : l'import ne touche pas à l'état des sources, et une erreur de l'API des issues est
    affichée sans faire échouer le passage.

    Sans `robot`, c'est la machine de lecture qui lit les sites (ADR 0023) : leur phase publie ce qu'elle a écrit
    (`publier_les_sites`), d'après `etat_sites` (`None` s'il est illisible), et le passage accorde aussi l'issue
    `lecture-sites`."""
    conseils = [s for s in sources.sources if s.conseil is not None]
    if not conseils:
        return
    sautes = sautes or {}
    heure = a_la_seconde(horloge())
    avant = lire_imports(depot)
    dus = conseils_a_importer(conseils, avant, heure, rattrapes)
    dus = sans_les_sautes(conseils, dus, sautes)
    apres = avant
    phases = {
        "conseils d'OpenParlData": {s.conseil.cle for s in conseils if s.site is None} & dus,
        PHASE_SITES: {s.conseil.cle for s in conseils if s.site is not None} & dus,
    }
    for phase, dus_de_la_phase in phases.items():
        publication = robot is None and phase == PHASE_SITES
        if not dus_de_la_phase and not publication:
            continue
        try:
            if publication:
                apres = publier_les_sites(depot, sources, etat_sites, horloge)
            else:
                apres = importer_conseils(
                    depot,
                    sources,
                    opd,
                    horloge,
                    dus=dus_de_la_phase,
                    rattrapage=rattrapes is not None,
                    robot=robot,
                ).conseils
        except Exception:
            # Une erreur imprévue (archive illisible, bogue) vaut un échec de tous les conseils dus de la phase :
            # l'état des sources est tout de même publié, et l'issue `import-conseils` s'ouvrira au-delà de 24 h.
            print(f"Import des conseils en échec ({phase}), le passage suivant réessaiera :", file=sys.stderr)
            traceback.print_exc()
        fin_de_phase(phase)

    try:
        _accorder_issue_retraits(issues, depot)
    except httpx.HTTPError as e:
        print(f"Issue retrait-sans-effet non mise à jour, le passage suivant réessaiera : {e}", file=sys.stderr)
    if rattrapes is not None:
        # Un rattrapage ne lit que les conseils visés : les autres, qu'il ne tente pas, n'y sont pas en échec. Le
        # passage ordinaire suivant accorde les issues.
        return
    try:
        if robot is not None:
            _accorder_issues_import_sites(issues, IMPORTS, sources, avant, apres, heure)
        elif etat_sites is not None:
            # À l'heure de la dernière lecture, pas à celle du passage : un arrêt de la machine ne met aucune commune
            # en échec. Avec un fichier illisible, ces issues ne bougent pas.
            derniere = etat_sites.derniere_lecture
            _accorder_issues_import_sites(issues, IMPORTS_MACHINE, sources, avant, apres, derniere)
        _accorder_issues_import(issues, sources, avant, apres, heure)
    except httpx.HTTPError as e:
        print(f"Issues import-conseils non mises à jour, le passage suivant réessaiera : {e}", file=sys.stderr)
    try:
        _accorder_issues_a_verifier(issues, depot, sources, heure)
    except httpx.HTTPError as e:
        print(f"Issues a-verifier non mises à jour, le passage suivant réessaiera : {e}", file=sys.stderr)
    if robot is not None:
        return
    try:
        _accorder_issue_arret(issues, etat_sites, heure)
    except httpx.HTTPError as e:
        print(f"Issue lecture-sites non mise à jour, le passage suivant réessaiera : {e}", file=sys.stderr)


def _accorder_issue_arret(issues: ClientIssues, etat_sites: EtatSites | None, heure: datetime) -> None:
    """L'issue `lecture-sites` : ouverte quand aucune lecture des sites n'a abouti depuis plus de 24 h, ou quand
    `etat-sites.json` ne se lit pas, fermée à la première lecture aboutie."""
    derniere = etat_sites.derniere_lecture if etat_sites else None
    arretee = derniere is None or heure - derniere > DELAI_AVANT_ISSUE_ARRET
    signalee = issues.arret_signale()
    if arretee and not signalee:
        issues.lecture_arretee(derniere)
    elif signalee and not arretee:
        issues.lecture_de_retour(derniere)


MOIS_AVANT_A_VERIFIER = 9


def _accorder_issues_a_verifier(issues: ClientIssues, depot: Path, sources: FichierSources, heure: datetime) -> None:
    """L'issue `a-verifier` de chaque plateforme, pour ses conseils sans aucune nouvelle Séance, tenue ou annoncée,
    depuis 9 mois : la date de la dernière Séance de l'archive, sinon celle du premier import (jour à Lausanne). Un
    conseil jamais importé n'en a pas : c'est l'affaire de l'issue `import-conseils`. Un client qui ne voit pas les
    issues se voit signaler la liste à chaque passage, sans retour."""
    seuil = mois_plus_tot(heure.astimezone(FUSEAU).date(), MOIS_AVANT_A_VERIFIER)
    premiers = lire_premiers_imports(depot)
    touchees = {}
    for site in sites_sondes(sources):
        cle = site.conseil.cle
        jours = [f.stem for f in (depot / "conseils" / cle / "seances").glob("*.json")]
        if jours:
            derniere = date.fromisoformat(max(jours))
            if derniere <= seuil:
                touchees[site.id] = f"dernière Séance le {derniere:%Y-%m-%d}"
        elif cle in premiers:
            premier = premiers[cle].astimezone(FUSEAU).date()
            if premier <= seuil:
                touchees[site.id] = f"aucune Séance depuis le premier import, le {premier:%Y-%m-%d}"
    _accorder_issues_plateformes(issues, A_VERIFIER, sources, touchees, ())


def _accorder_issue_retraits(issues: ClientIssues, depot: Path) -> None:
    """L'issue `retrait-sans-effet` : ouverte au premier retrait sans effet (ou non vérifié faute de `RETRAITS_CLE`),
    complétée quand la liste change, fermée quand chaque retrait a de nouveau effet et son propre texte. Le constat porte sur l'archive
    écrite, à chaque passage : un retrait n'est appliqué qu'à l'import, mais l'archive ne change qu'avec lui. Sans
    `retraits.json`, rien à faire ; un `retraits.json` illisible fait déjà échouer l'import, qui le dit."""
    if not (depot / FICHIER_RETRAITS).is_file():
        return
    try:
        constat = constat_des_retraits(depot, cle_des_retraits())
    except ValueError as e:  # `ValidationError` compris ; son message citerait le texte corrigé
        print(f"Retraits non vérifiés : {type(e).__name__}", file=sys.stderr)
        return
    courants = identifiants_retraits(constat)
    signales = issues.retraits_signales()
    if signales is None:
        if courants:
            issues.retraits_sans_effet(constat)
    elif courants and not signales:
        issues.retraits_sans_effet(constat)
    elif courants and courants != signales:
        issues.liste_retraits(constat)
    elif signales and not courants:
        issues.retraits_en_effet()


DELAI_AVANT_ISSUE_IMPORT = timedelta(hours=24)


def _import_perime(imports: Mapping[str, datetime], conseil: Source, heure: datetime) -> bool:
    dernier = imports.get(conseil.conseil.cle)
    return dernier is not None and heure - dernier > DELAI_AVANT_ISSUE_IMPORT


def _accorder_issues_import_sites(
    issues: ClientIssues,
    sorte: SorteIssue,
    sources: FichierSources,
    avant: Mapping[str, datetime],
    apres: Mapping[str, datetime],
    heure: datetime,
) -> None:
    """L'issue d'import de chaque plateforme (« Import en échec : i-web »), avec la liste de ses communes sans import
    réussi depuis plus de 24 h à `heure`, ou jamais importées."""
    sites = sites_sondes(sources)
    touchees = {}
    for site in sites:
        dernier = apres.get(site.conseil.cle)
        if dernier is None:
            touchees[site.id] = "aucun import réussi"
        elif _import_perime(apres, site, heure):
            touchees[site.id] = f"dernier import réussi le {dernier:%Y-%m-%d à %H:%M} UTC"
    _accorder_issues_plateformes(
        issues, sorte, sources, touchees, {s.id for s in sites if _import_perime(avant, s, heure)}
    )


def _accorder_issues_import(
    issues: ClientIssues,
    sources: FichierSources,
    avant: Mapping[str, datetime],
    apres: Mapping[str, datetime],
    heure: datetime,
) -> None:
    """Ouvre l'issue de chaque conseil d'OpenParlData sans import réussi depuis plus de 24 h qui n'en a pas, et ferme
    celle de chaque conseil importé depuis. Un conseil qui n'a jamais été importé n'a pas de date d'où compter : il est
    dû à chaque passage, et son issue s'ouvre dès qu'il manque encore à `apres`."""
    conseils = [s for s in sources.sources if s.conseil is not None and s.site is None]
    signales = issues.imports_signales(conseils)
    for conseil in conseils:
        dernier = apres.get(conseil.conseil.cle)
        if dernier is None or _import_perime(apres, conseil, heure):
            if signales is None or conseil.id not in signales:
                issues.import_en_echec(conseil, dernier)
        elif conseil.id in signales if signales is not None else _import_perime(avant, conseil, heure):
            issues.import_retour(conseil, dernier)


# --- Commit et push (testés contre un dépôt nu local : `tests/test_cron_git.py`) --------------------------------

NOUVEAUX_ESSAIS_PUSH = 2
# Délai d'attente de chaque appel à git, en secondes : un git bloqué (réseau, verrou) fait échouer le passage avec
# un message plutôt que d'attendre la fin du job.
DELAI_GIT = 120


def _git(depot: Path, *args: str, verifier: bool = True, capturer: bool = False) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            ["git", "-C", str(depot), *args],
            check=verifier,
            capture_output=capturer,
            text=True,
            encoding="utf-8",
            timeout=DELAI_GIT,
        )
    except subprocess.TimeoutExpired:
        raise SystemExit(
            f"git {args[0]} : sans réponse après {DELAI_GIT} s, abandon ; "
            "la prochaine exécution repartira de l'état relu."
        ) from None


# Chaque fichier que le passage écrit, à la racine du dépôt de données : un fichier oublié ici ne serait jamais committé,
# et le clone neuf du passage suivant ne l'aurait pas.
CHEMINS_DU_PASSAGE = (FICHIER_ETAT, FICHIER_INCIDENTS, "schema", "conseils")


def committer(depot: Path, message: str, chemins: Collection[str] = CHEMINS_DU_PASSAGE) -> bool:
    """Committe `chemins` (par défaut, l'état, les Incidents, le schéma et les conseils) sous `message`, sauf ceux qui n'existent
    pas ; rien, et rend `False`, si rien n'a changé."""
    presents = [c for c in chemins if (depot / c).exists()]
    if not presents:
        return False  # sans chemin, `git add --all` prendrait tout le dépôt
    _git(depot, "add", "--all", "--", *presents)
    if _git(depot, "diff", "--cached", "--quiet", verifier=False).returncode == 0:
        return False
    _git(depot, "commit", "--quiet", "-m", message)
    return True


def pousser(depot: Path) -> None:
    """Pousse ; si le push est refusé, `fetch` et `rebase` puis nouvel essai, deux fois au plus. Au-delà, le passage ou
    la lecture échoue, et l'exécution suivante repart de l'état relu. Deux changements distants arrêtent tout sans rien
    rejouer, parce que les commits d'ici pourraient remettre en ligne un nom retiré (docs/retrait.md) : un historique
    réécrit, et un `retraits.json` changé, dont les retraits n'ont pas été appliqués à ces commits."""
    for essai in range(NOUVEAUX_ESSAIS_PUSH + 1):
        if _git(depot, "push", "--quiet", verifier=False).returncode == 0:
            return
        if essai == NOUVEAUX_ESSAIS_PUSH:
            break
        print(f"Push refusé : rebase puis nouvel essai ({essai + 1}/{NOUVEAUX_ESSAIS_PUSH})", file=sys.stderr)
        avant = _pointe_distante(depot)
        if _git(depot, "fetch", "--quiet", verifier=False).returncode != 0:
            break
        if _git(depot, "merge-base", "--is-ancestor", avant, "@{upstream}", verifier=False).returncode != 0:
            raise SystemExit(
                "Push refusé : l'historique du dépôt de données a été réécrit depuis le clone ; rien n'est rejoué "
                "ni poussé, la prochaine exécution repartira de l'état relu."
            )
        if _git(depot, "diff", "--quiet", avant, "@{upstream}", "--", FICHIER_RETRAITS, verifier=False).returncode != 0:
            raise SystemExit(
                f"Push refusé : {FICHIER_RETRAITS} a changé depuis le clone ; rien n'est rejoué ni poussé, "
                "la prochaine exécution repartira de l'état relu."
            )
        if _git(depot, "rebase", "--quiet", "@{upstream}", verifier=False).returncode != 0:
            _git(depot, "rebase", "--abort", verifier=False)
            break
    raise SystemExit("Push refusé : abandon, la prochaine exécution repartira de l'état relu.")


def _pointe_distante(depot: Path) -> str:
    """Le commit du dépôt distant d'où part le clone, d'après son dernier échange avec lui."""
    return _git(depot, "rev-parse", "@{upstream}", capturer=True).stdout.strip()


def publier(
    depot: Path, message: str, pousse: bool = True, chemins: Collection[str] = CHEMINS_DU_PASSAGE
) -> None:
    """La fin d'une phase du passage (`passage(fin_de_phase=...)`), ou d'une lecture des sites : committe `chemins`
    sous `message` et pousse (sauf si `pousse` est faux) ; si rien n'a changé, ne committe ni ne pousse rien."""
    if committer(depot, message, chemins) and pousse:
        pousser(depot)


def clone_du_depot(chemin: Path) -> Path:
    """Le clone du dépôt de données à `chemin`, ou une sortie en erreur si ce n'en est pas un."""
    depot = chemin.resolve()
    if not (depot / ".git").exists():
        raise SystemExit(f"{depot} n'est pas un clone git du dépôt de données")
    return depot


def afficher_bilan(etats: Mapping[str, EtatSource], sans_push: bool) -> None:
    """La fin du journal d'un passage ou d'une lecture des sites : l'état de chaque source."""
    for id_source, e in etats.items():
        print(f"{id_source} : {e.etat}" + (f" ({e.motif}, {e.echecs_consecutifs} échec(s))" if e.motif else ""))
    if sans_push:
        print("Commit fait, sans push (--sans-push).")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Lance un passage du cron contre un clone du dépôt de données.")
    parser.add_argument("--depot", type=Path, required=True, help="clone local du dépôt de données")
    parser.add_argument("--sources", type=Path, default=RACINE / "sources.json", help="déclaration des sources")
    parser.add_argument("--sans-push", action="store_true", help="écrire l'état et committer sans pousser")
    rattrapages = parser.add_mutually_exclusive_group()
    rattrapages.add_argument(
        "--rattrapage",
        action="store_true",
        help="importer tous les conseils d'OpenParlData depuis tout l'historique, à toute heure, sans les sites",
    )
    rattrapages.add_argument(
        "--rattrapage-cible",
        metavar="CIBLE",
        help="relire tout le site des communes d'une plateforme (i-web) ou d'une commune scrapée (n° OFS)",
    )
    args = parser.parse_args(argv)

    depot = clone_du_depot(args.depot)
    with httpx.Client() as client, httpx.Client(timeout=30) as client_github:
        issues = client_issues(args.sans_push, os.environ, client_github)
        horloge = lambda: datetime.now(UTC)  # noqa: E731
        etat = passage(
            depot,
            lire_sources(args.sources),
            client,
            horloge,
            issues,
            rattrapage=args.rattrapage,
            rattrapage_cible=args.rattrapage_cible or None,
            fin_de_phase=lambda message: publier(depot, message, pousse=not args.sans_push),
        )
    afficher_bilan(etat.sources, args.sans_push)


if __name__ == "__main__":
    main()
