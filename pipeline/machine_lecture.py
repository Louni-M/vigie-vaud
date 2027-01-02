"""Une lecture des sites par la machine de lecture (ADR 0023) : sondes et import des conseils scrapés.

Les sites de certaines communes ne répondent pas aux machines de GitHub. Un ordinateur du projet, en Suisse, lit donc
tous les sites communaux à la place du cron, avec le même robot, les mêmes règles (ADR 0006) et le même import
(ADR 0015). La lecture part d'un clone frais du dépôt de données et n'y écrit que trois sortes de fichiers, que le
cron n'écrit pas : `etat-sites.json`, les éléments d'archive des conseils scrapés et leurs `membres.json`. Le cron
fusionne ensuite `etat-sites.json` dans `etat-sources.json` et `conseils/import.json`, refait les fichiers de lecture
et tient toutes les issues (`cron.py`).

`etat-sites.json` est la seule mémoire de la machine. Son existence fait la bascule : tant qu'il manque, le cron lit
les sites lui-même. La première lecture ne l'écrit donc que si elle a importé au moins une commune.

La machine est lancée toutes les 3 heures (`machine/vigie-lecture.timer`). Une commune s'importe à la première lecture
après 7 h à Lausanne ; les autres lectures ne refont que les sondes et les imports en échec. Une lecture fait un seul
commit et un seul push, à la fin : une lecture interrompue ne laisse rien.

En local, contre un clone du dépôt de données (depuis `pipeline/`), sans pousser :

    uv run python machine_lecture.py --depot ../../vigie-vaud-donnees --sans-push
    uv run python machine_lecture.py --depot ../../vigie-vaud-donnees --sans-push --rattrapage-cible i-web

Marche à suivre pour installer, vérifier et arrêter la machine : docs/machine-de-lecture.md.
"""

from __future__ import annotations

import argparse
import socket
import sys
import time
import traceback
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import httpx

from conseils import documents_archive, ecrire, lire_dates_import, lire_les_conseils
from cron import (
    FICHIER_ETAT,
    FICHIER_ETAT_SITES,
    a_la_seconde,
    conseils_a_importer,
    conseils_rattrapes,
    lire_etat,
    lire_etat_sites,
    publier,
    sans_les_sautes,
    sites_sondes,
    sonder_les_sites,
)
from retraits import appliquer_retraits_aux_lus, cle_des_retraits, lire_retraits
from robot_communal import Alternance, alterner, robot_des_sources
from schema import RACINE, EtatSites, FichierSources, lire_sources

CHEMINS_DE_LA_LECTURE = (FICHIER_ETAT_SITES, "conseils")


class LectureAbandonnee(Exception):
    """La lecture s'arrête sans avoir rien écrit, pour une raison que dit son message."""


def lecture_des_sites(
    depot: Path,
    sources: FichierSources,
    client: httpx.Client,
    horloge: Callable[[], datetime],
    attendre: Callable[[float], None] = time.sleep,
    resoudre: Callable[[str], str] = socket.gethostbyname,
    rattrapage_cible: str | None = None,
    alternance: Alternance = alterner,
) -> EtatSites:
    """Sonde puis importe les communes dues dans `depot`, un clone du dépôt de données, et écrit `etat-sites.json`.

    Un `rattrapage_cible` (une plateforme ou le n° OFS d'une commune scrapée) relit tout le site des seules communes
    visées, comme celui du cron, sans compter comme une lecture (`derniere_lecture` ne bouge pas). Il refuse de partir
    tant qu'une lecture ordinaire n'a pas écrit `etat-sites.json`.

    Un `retraits.json` invalide ou une `RETRAITS_CLE` trop courte lève avant toute requête. Les retraits s'appliquent
    aux seuls éléments lus (`appliquer_retraits_aux_lus`) ; ceux du reste de l'archive sont l'affaire du cron."""
    rattrapes = conseils_rattrapes(sources, False, rattrapage_cible)
    debut = a_la_seconde(horloge())
    premiere = not (depot / FICHIER_ETAT_SITES).exists()
    avant = lire_etat_sites(depot)
    if avant is None and rattrapes is not None:
        raise LectureAbandonnee(
            f"Rattrapage refusé : {FICHIER_ETAT_SITES} manque ou ne se lit pas. Lancer d'abord une lecture ordinaire."
        )
    retraits, cle = lire_retraits(depot), cle_des_retraits()
    sites = sites_sondes(sources)
    avant = avant or _amorce(depot, sources, debut)

    robot = robot_des_sources(
        client,
        sources,
        horloge,
        attendre,
        resoudre,
        rattrapage=rattrapes is not None,
        bloques=avant.reseaux,
        alternance=alternance,
    )
    etats, sautes = sonder_les_sites(robot, sources, avant.sources, avant.conseils, horloge, rattrapes)
    heure = a_la_seconde(horloge())
    dus = sans_les_sautes(sites, conseils_a_importer(sites, avant.conseils, heure, rattrapes), sautes)

    documents, dates = {}, avant
    if dus:
        try:
            lus = lire_les_conseils(
                depot,
                sources,
                None,
                heure,
                avant,
                dus=dus,
                rattrapage=rattrapes is not None,
                robot=robot,
                controler=lambda elements: appliquer_retraits_aux_lus(elements, retraits, cle),
            )
            documents, dates = documents_archive(lus.elements, lus.membres), lus
        except Exception:  # noqa: BLE001 — comme le passage du cron : la trace va au journal, l'état est publié
            # Une erreur imprévue (archive illisible, bogue) vaut un échec de toutes les communes dues : l'état des
            # sondes est tout de même publié, et le cron ouvrira l'issue `import-conseils` au-delà de 24 h.
            print("Import des sites en échec, la lecture suivante réessaiera :", file=sys.stderr)
            traceback.print_exc()
    if premiere and dates.conseils == avant.conseils:
        raise LectureAbandonnee(
            "Première lecture sans aucune commune importée : rien n'est écrit, le cron continue de lire les sites."
        )

    etat = EtatSites(
        version=1,
        genere=debut,
        conseils=dates.conseils,
        premiers=dates.premiers,
        rattrapages=dates.rattrapages,
        derniere_lecture=debut if rattrapes is None else avant.derniere_lecture,
        sources=etats,
        reseaux=robot.reseaux_bloques(),
    )
    ecrire(depot, documents, heure)
    (depot / FICHIER_ETAT_SITES).write_text(etat.model_dump_json(indent=2) + "\n", encoding="utf-8")
    return etat


def _amorce(depot: Path, sources: FichierSources, debut: datetime) -> EtatSites:
    """L'état des sites tel que le cron le connaît (`etat-sources.json`, `conseils/import.json`), quand
    `etat-sites.json` manque ou ne se lit pas : aucun premier import n'est perdu, une commune déjà importée ce jour
    n'est pas relue, et un réseau bloqué le reste."""
    sites = sites_sondes(sources)
    ids, cles = {s.id for s in sites}, {s.conseil.cle for s in sites}
    etat, dates = lire_etat(depot / FICHIER_ETAT), lire_dates_import(depot)

    def des_sites(heures: dict[str, datetime]) -> dict[str, datetime]:
        return {cle: heure for cle, heure in heures.items() if cle in cles}

    return EtatSites(
        version=1,
        genere=debut,
        conseils=des_sites(dates.conseils) if dates else {},
        premiers=des_sites(dates.premiers) if dates else {},
        rattrapages=des_sites(dates.rattrapages) if dates else {},
        derniere_lecture=debut,
        sources={i: e for i, e in etat.sources.items() if i in ids} if etat else {},
        reseaux=etat.reseaux if etat else {},
    )


def publier_la_lecture(depot: Path, etat: EtatSites, rattrapage_cible: str | None, pousse: bool = True) -> None:
    """Le seul commit, et le seul push, d'une lecture."""
    message = f"Lecture des sites du {etat.genere:%Y-%m-%d %H:%M}Z"
    if rattrapage_cible is not None:
        message = f"Rattrapage ciblé du {etat.genere:%Y-%m-%d %H:%M}Z : {rattrapage_cible}"
    publier(depot, message, pousse, CHEMINS_DE_LA_LECTURE)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Lit les sites des communes contre un clone du dépôt de données.")
    parser.add_argument("--depot", type=Path, required=True, help="clone local du dépôt de données")
    parser.add_argument("--sources", type=Path, default=RACINE / "sources.json", help="déclaration des sources")
    parser.add_argument("--sans-push", action="store_true", help="écrire et committer sans pousser")
    parser.add_argument(
        "--rattrapage-cible",
        metavar="CIBLE",
        help="relire tout le site des communes d'une plateforme (i-web) ou d'une commune scrapée (n° OFS)",
    )
    args = parser.parse_args(argv)

    depot = args.depot.resolve()
    if not (depot / ".git").exists():
        raise SystemExit(f"{depot} n'est pas un clone git du dépôt de données")
    cible = args.rattrapage_cible or None
    with httpx.Client() as client:
        try:
            etat = lecture_des_sites(
                depot, lire_sources(args.sources), client, lambda: datetime.now(UTC), rattrapage_cible=cible
            )
        except LectureAbandonnee as e:
            raise SystemExit(str(e)) from None
    publier_la_lecture(depot, etat, cible, pousse=not args.sans_push)
    for id_source, e in etat.sources.items():
        print(f"{id_source} : {e.etat}" + (f" ({e.motif}, {e.echecs_consecutifs} échec(s))" if e.motif else ""))
    if args.sans_push:
        print("Commit fait, sans push (--sans-push).")


if __name__ == "__main__":
    main()
