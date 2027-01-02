"""Retraits (ADR 0007) : les corrections par élément de `retraits.json`, réappliquées à chaque import.

Un nom retiré à la demande d'une personne reviendrait dès que le cron relit l'élément : un Objet qu'OpenParlData
modifie, une page de liste qu'un scraper relit chaque jour, un rattrapage. `retraits.json`, écrit à la main dans le
dépôt de données, donne pour un champ d'un élément le texte corrigé ; `appliquer_retraits` le remet sur toute
l'archive après chaque import, pour tous les conseils, et renvoie les éléments qu'il change. Le nom retiré n'y figure
jamais : il disparaît de l'historique par une réécriture à la main (docs/retrait.md).

Un point d'ordre du jour se vise par son rang, que la source peut décaler en insérant un point, et par l'empreinte
de son titre d'origine, tel que l'archive le garde (masqué) : un HMAC-SHA256 sous la clé secrète du dépôt de données
(`RETRAITS_CLE`), que personne ne peut recalculer pour essayer des noms sans cette clé. L'empreinte d'un point se
calcule depuis le clone du dépôt de données, sans écrire le titre ni la clé sur la ligne de commande (depuis
`pipeline/`, `RETRAITS_CLE` exportée) ; avec `--stdin`, le titre de la source, collé tel quel, est d'abord masqué
comme l'import le masque, avec les élu·e·s connu·e·s du conseil de la Séance :

    uv run python retraits.py --depot ../../vigie-vaud-donnees 5607/2026-06-11 point:4
    uv run python retraits.py --depot ../../vigie-vaud-donnees --stdin 5607/2026-06-11   # coller, puis Ctrl-D
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import os
import re
import sys
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from masquage import elus_connus, masquer
from schema import MembresConseil, Objet, Retrait, Retraits, Seance

FICHIER_RETRAITS = "retraits.json"
# Le préfixe des clés des Incidents (`polcant/news-26822`, ADR 0021) : un retrait retire l'Incident entier, quelle que
# soit sa cible (`incidents.trier`), et ils ne sont pas dans les dossiers des conseils.
PREFIXE_INCIDENTS = "polcant"
# La clé des empreintes : un secret du dépôt de données, passé au cron par l'environnement (ADR 0007).
VARIABLE_CLE = "RETRAITS_CLE"
# Au moins 32 caractères : une clé courte se retrouverait par essais, et avec elle les noms.
LONGUEUR_MIN_CLE = 32


def lire_retraits(depot: Path) -> dict[str, list[Retrait]]:
    """`retraits.json` du dépôt de données, par clé d'élément ; vide si le fichier n'existe pas. Un fichier invalide
    lève `pydantic.ValidationError` : mieux vaut un import en échec qu'un nom retiré qui revient en silence."""
    try:
        texte = (depot / FICHIER_RETRAITS).read_bytes()
    except FileNotFoundError:
        return {}
    par_element: dict[str, list[Retrait]] = {}
    for r in Retraits.model_validate_json(texte).root:
        par_element.setdefault(r.element, []).append(r)
    return par_element


def cle_des_retraits(environ: Mapping[str, str] = os.environ) -> bytes | None:
    """La clé des empreintes, lue dans `RETRAITS_CLE` ; `None` si la variable est absente ou vide (un secret non
    défini arrive vide dans un workflow). Une clé trop courte lève `ValueError`."""
    valeur = environ.get(VARIABLE_CLE, "").strip()
    if not valeur:
        return None
    if len(valeur) < LONGUEUR_MIN_CLE:
        raise ValueError(f"{VARIABLE_CLE} trop courte : {LONGUEUR_MIN_CLE} caractères au moins (docs/retrait.md)")
    return valeur.encode("utf-8")


def empreinte(titre: str, cle: bytes) -> str:
    """HMAC-SHA256 hexadécimal du titre, en Unicode NFC et espaces réduits à un seul, sous `cle`."""
    normalise = " ".join(unicodedata.normalize("NFC", titre).split())
    return hmac.new(cle, normalise.encode("utf-8"), hashlib.sha256).hexdigest()


def _a_l_empreinte(seance: Seance, attendue: str, cle: bytes) -> list[int]:
    """Les rangs (à partir de 0) des points dont le titre a l'empreinte `attendue`."""
    points = enumerate(seance.ordre_du_jour)
    return [i for i, p in points if hmac.compare_digest(empreinte(p.titre, cle), attendue)]


def _meme_point(a: Retrait, b: Retrait) -> bool:
    """Deux retraits de points visent-ils le même titre d'origine : par l'empreinte si les deux en ont une, sinon par le
    rang ?"""
    if a.empreinte is not None and b.empreinte is not None:
        return a.empreinte == b.empreinte
    return a.cible == b.cible


def _a_distinguer(retrait: Retrait, retraits: list[Retrait]) -> bool:
    """Un autre des `retraits` de la même Séance donne-t-il le même texte corrigé à un autre point ? Un point qui porte
    ce texte ne dit alors pas lequel l'a corrigé, ni donc si l'autre a encore effet : les textes sont à rendre distincts
    (docs/retrait.md, étape 3)."""
    return retrait.cible.startswith("point:") and any(
        r.cible.startswith("point:") and r.texte == retrait.texte and not _meme_point(r, retrait) for r in retraits
    )


def _points_au_meme_texte(retrait: Retrait, retraits: list[Retrait]) -> int:
    """Combien de points distincts les `retraits` de la Séance corrigent avec le texte de `retrait`."""
    freres = [r for r in retraits if r.cible.startswith("point:") and r.texte == retrait.texte]
    a_empreinte = {r.empreinte: r.cible for r in freres if r.empreinte is not None}
    return len(a_empreinte) + len({r.cible for r in freres if r.empreinte is None} - set(a_empreinte.values()))


def _rangs(origine: Seance, retrait: Retrait, cle: bytes | None, retraits: list[Retrait]) -> list[int] | None:
    """Les rangs (à partir de 0) des points que `retrait` corrige dans `origine`, la Séance avant tout retrait de ce
    passage ; `[]` si son texte corrigé y est déjà, `None` s'il est sans effet. Avec une empreinte et la clé, chaque
    point qui a cette empreinte, quel que soit son rang : le même titre deux fois porte deux fois le nom. Sans empreinte,
    ou sans la clé pour la vérifier, le point du rang ; mais un retrait à empreinte dont le texte corrigé est déjà en
    place ne touche à rien, même sans la clé. Quand plusieurs des `retraits` donnent ce texte, il faut sans la clé qu'il
    soit en place autant de fois : sinon l'un d'eux n'a pas encore été appliqué, et le nom resterait lisible."""
    points = origine.ordre_du_jour
    if retrait.empreinte is not None:
        vises = _a_l_empreinte(origine, retrait.empreinte, cle) if cle is not None else []
        if vises:
            return vises
        en_place = sum(p.titre == retrait.texte for p in points)
        if cle is not None:
            return [] if en_place else None
        if en_place >= _points_au_meme_texte(retrait, retraits):
            # Le point corrigé, peut-être déplacé, reste où il est : le rang écraserait un autre point.
            return []
    rang = int(retrait.cible.removeprefix("point:")) - 1
    return [rang] if rang < len(points) else None


def _non_verifie(retrait: Retrait, cle: bytes | None) -> bool:
    """Un retrait à empreinte, sans la clé pour la vérifier : il vaut pour le point de son rang."""
    return retrait.empreinte is not None and cle is None


def _corriger(
    element: Objet | Seance, retrait: Retrait, cle: bytes | None, origine: Objet | Seance, retraits: list[Retrait]
) -> Objet | Seance | None:
    """`element` avec le champ que vise `retrait` remplacé, ou `None` si la cible n'existe pas dans cet élément.
    `origine` : l'élément avant tout retrait de ce passage ; `retraits` : tous ceux de l'élément."""
    cible = retrait.cible
    if cible == "titre" and isinstance(element, Objet):
        return element.model_copy(update={"titre": retrait.texte})
    if cible == "nom" and isinstance(element, Seance):
        return element.model_copy(update={"nom": retrait.texte})
    if cible.startswith("point:") and isinstance(element, Seance) and isinstance(origine, Seance):
        rangs = _rangs(origine, retrait, cle, retraits)
        if rangs is None:
            return None
        points = [
            p.model_copy(update={"titre": retrait.texte}) if i in rangs else p
            for i, p in enumerate(element.ordre_du_jour)
        ]
        return element.model_copy(update={"ordre_du_jour": points})
    if cible.startswith("document:"):
        lien = cible.removeprefix("document:")
        documents = getattr(element, "documents", None)
        if not documents or not any(d.lien == lien for d in documents):
            return None
        corriges = [d.model_copy(update={"titre": retrait.texte}) if d.lien == lien else d for d in documents]
        return element.model_copy(update={"documents": corriges})
    return None


def cible_affichee(retrait: Retrait) -> str:
    """La cible d'un retrait telle que le journal et les issues la montrent : sans le lien d'un document, dont le nom
    de fichier peut porter le nom retiré."""
    return "document" if retrait.cible.startswith("document:") else retrait.cible


def appliquer_retraits(
    archive: Mapping[str, object], retraits: Mapping[str, list[Retrait]], cle: bytes | None = None
) -> dict[str, object]:
    """Les éléments de `archive` que `retraits` change, corrigés. Un retrait dont l'élément n'est pas (encore) dans
    l'archive attend son import ; un retrait dont la cible n'existe pas dans l'élément est signalé, sans faire
    échouer l'import (le cron en ouvre l'issue, `constat_des_retraits`). Sans `cle`, un retrait à empreinte vaut
    pour le point de son rang, comme un retrait sans empreinte, et il est signalé comme non vérifié. Des retraits d'une
    même Séance au même texte corrigé s'appliquent, et sont signalés comme à distinguer."""
    corriges: dict[str, object] = {}
    for cle_element, liste in retraits.items():
        element = archive.get(cle_element)
        if not isinstance(element, Objet | Seance):
            continue
        nouveau = element
        for retrait in liste:
            cible = cible_affichee(retrait)
            if _non_verifie(retrait, cle):
                print(
                    f"Retrait non vérifié : {cle_element}, « {cible} » corrigé au rang, {VARIABLE_CLE} absente",
                    file=sys.stderr,
                )
            if _a_distinguer(retrait, liste):
                print(f"Texte corrigé à rendre distinct : {cle_element}, cible « {cible} »", file=sys.stderr)
            corrige = _corriger(nouveau, retrait, cle, element, liste)
            if corrige is None:
                print(f"Retrait sans effet : {cle_element}, cible « {cible} » introuvable", file=sys.stderr)
                continue
            nouveau = corrige
        if nouveau != element:
            corriges[cle_element] = nouveau
    return corriges


class RetraitNonApplique(Exception):
    """Un élément qui vient d'être lu porte un retrait à empreinte que la machine de lecture ne peut pas appliquer."""


def appliquer_retraits_aux_lus(
    lus: Mapping[str, Objet | Seance], retraits: Mapping[str, list[Retrait]], cle: bytes | None
) -> dict[str, Objet | Seance]:
    """Les éléments `lus` d'un conseil, leurs retraits appliqués, pour la machine de lecture (ADR 0023). Elle a sa
    propre copie de la clé : si celle-ci manque ou n'est pas la bonne, corriger au rang ou laisser passer l'élément
    publierait le nom sans que rien ne le signale. Un retrait à empreinte invérifiable, ou dont aucun point lu n'a
    l'empreinte, lève donc `RetraitNonApplique`, et rien de ce conseil n'est écrit. Un point qui porte déjà le texte
    corrigé ne suffit pas, à la différence de l'archive que le cron repasse : ces points viennent de la source, et le
    masquage en rend souvent plusieurs identiques."""
    for cle_element, element in lus.items():
        for retrait in retraits.get(cle_element, []):
            if retrait.empreinte is None:
                continue
            if cle is None:
                raison = f"{VARIABLE_CLE} absente"
            elif not (isinstance(element, Seance) and _a_l_empreinte(element, retrait.empreinte, cle)):
                raison = "aucun point n'a cette empreinte : clé fausse, ou titre changé par la source"
            else:
                continue
            raise RetraitNonApplique(f"retrait non appliqué à {cle_element}, « {cible_affichee(retrait)} » : {raison}")
    return {**lus, **appliquer_retraits(lus, retraits, cle)}


@dataclass(frozen=True)
class ConstatRetraits:
    """Ce que le cron signale des retraits, sans jamais leur texte : ceux qui sont sans effet sur l'élément de
    l'archive (cible introuvable, empreinte qu'aucun point n'a), ceux à empreinte qu'il n'a pas pu vérifier, faute
    de clé, et ceux dont le texte corrigé est aussi celui d'un autre point de la Séance : l'archive ne dit pas s'ils ont
    encore effet."""

    sans_effet: list[Retrait]
    non_verifies: list[Retrait]
    a_distinguer: list[Retrait]


def _lire_element(depot: Path, cle_element: str) -> Objet | Seance | None:
    conseil, nom = cle_element.split("/", 1)
    for dossier, modele in (("objets", Objet), ("seances", Seance)):
        chemin = depot / "conseils" / conseil / dossier / f"{nom}.json"
        if chemin.is_file():
            return modele.model_validate_json(chemin.read_bytes())
    return None


def constat_des_retraits(depot: Path, cle: bytes | None) -> ConstatRetraits:
    """Les retraits de `retraits.json` sans effet sur l'élément tel qu'il est dans `depot`, ceux qui ne peuvent
    être vérifiés sans `cle`, et ceux au texte à rendre distinct. Un élément pas encore importé attend son import : il n'est pas sans effet. Lève
    `pydantic.ValidationError` pour un `retraits.json` invalide."""
    sans_effet: list[Retrait] = []
    non_verifies: list[Retrait] = []
    a_distinguer: list[Retrait] = []
    for cle_element, liste in lire_retraits(depot).items():
        if cle_element.startswith(f"{PREFIXE_INCIDENTS}/"):
            continue  # un retrait d'Incident a toujours effet : il le retire
        element = _lire_element(depot, cle_element)
        for retrait in liste:
            if _non_verifie(retrait, cle):
                non_verifies.append(retrait)
            if _a_distinguer(retrait, liste):
                a_distinguer.append(retrait)
            if element is not None and _corriger(element, retrait, cle, element, liste) is None:
                sans_effet.append(retrait)
    return ConstatRetraits(sans_effet=sans_effet, non_verifies=non_verifies, a_distinguer=a_distinguer)


def masquer_comme_l_import(titre: str, depot: Path, conseil: str) -> str:
    """`titre`, tel que la source le donne, masqué comme l'import le masque (ADR 0007) : en épargnant les élu·e·s
    connu·e·s du conseil que le clone `depot` connaît, contributeur·rice·s de ses Objets et `membres.json`. Les
    pétitionnaires, que seule la source connaît, n'y sont pas."""
    objets = [Objet.model_validate_json(f.read_bytes()) for f in sorted(depot.glob(f"conseils/{conseil}/objets/*.json"))]
    try:
        membres = MembresConseil.model_validate_json((depot / f"conseils/{conseil}/membres.json").read_bytes()).membres
    except FileNotFoundError:
        membres = []
    return masquer(titre.strip(), elus_connus(objets) | frozenset(membres))


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=f"Empreinte du titre d'origine d'un point d'ordre du jour, sous la clé {VARIABLE_CLE} (ADR 0007)."
    )
    parser.add_argument("--depot", type=Path, help="clone local du dépôt de données")
    parser.add_argument("element", nargs="?", help="clé de la Séance, `5607/2026-06-11`")
    parser.add_argument("cible", nargs="?", help="le point, `point:<n>`")
    parser.add_argument(
        "--stdin",
        action="store_true",
        help="lire sur l'entrée standard le titre de la source, tel quel : il est masqué comme à l'import",
    )
    args = parser.parse_args(argv)

    try:
        cle = cle_des_retraits()
    except ValueError as e:
        raise SystemExit(str(e)) from None
    if cle is None:
        raise SystemExit(f"{VARIABLE_CLE} absente : l'exporter d'abord (docs/retrait.md)")
    if args.stdin:
        # Le masquage dépend du conseil (ses élu·e·s connu·e·s) : sans lui, l'empreinte serait fausse en silence.
        if args.depot is None or args.element is None:
            parser.error("--stdin avec --depot et la clé de la Séance")
        depot = args.depot.resolve()
        if not isinstance(_lire_element(depot, args.element), Seance):
            raise SystemExit(f"Aucune Séance {args.element} dans le dépôt de données")
        conseil = args.element.split("/", 1)[0]
        print(empreinte(masquer_comme_l_import(sys.stdin.read(), depot, conseil), cle))
        return
    if args.depot is None or args.element is None or not re.fullmatch(r"point:[1-9][0-9]*", args.cible or ""):
        parser.error("--depot, la clé de la Séance et `point:<n>`, ou --stdin")
    seance = _lire_element(args.depot.resolve(), args.element)
    if not isinstance(seance, Seance):
        raise SystemExit(f"Aucune Séance {args.element} dans le dépôt de données")
    rang = int(args.cible.removeprefix("point:")) - 1
    if not 0 <= rang < len(seance.ordre_du_jour):
        raise SystemExit(f"La Séance {args.element} n'a que {len(seance.ordre_du_jour)} point(s)")
    print(empreinte(seance.ordre_du_jour[rang].titre, cle))


if __name__ == "__main__":
    main()
