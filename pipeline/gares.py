"""Préparation des Gares vaudoises : `web/static/gares.json`, publié avec le site.

Préparée une fois, et relancée à chaque changement d'horaire (mi-décembre) ou quand une Gare ouvre ou ferme. Les
départs et leurs retards ne sont jamais lus ici : le navigateur les demande lui-même, pour la seule Gare ouverte.

Source : les points d'arrêt du répertoire Didok, publiés par les CFF sur data.sbb.ch
(`dienststellen-gemass-opentransportdataswiss`, mis à jour chaque jour). Une Gare est un point d'arrêt vaudois en
service desservi par le train, crémaillère comprise, quel que soit l'exploitant (GLOSSARY.md) : ni bus, ni métro, ni
bateau, ni funiculaire. Chaque Gare appartient à la commune que Didok lui donne par son n° OFS ; un n° OFS absent de
`communes.json` (fusion non encore préparée) fait échouer la préparation, pour qu'aucune Gare ne reste sans fiche.

Usage (depuis `pipeline/`) :
    uv run python gares.py

Fichiers écrits (versionnés) :
  web/static/gares.json          une Gare par point d'arrêt : `id` (n° Didok), `nom`, `position` [lon, lat],
                                 `bfs` (n° OFS de sa commune) et `exploitant` (abréviation française), par nom
  web/src/lib/millesimes.json    l'édition de Didok (`didok-gares`), à côté de celles des autres sources Préparées
"""

from __future__ import annotations

import json
import sys
from datetime import date
from pathlib import Path

import httpx

ICI = Path(__file__).resolve().parent
ROOT = ICI.parent
GARES = ROOT / "web" / "static" / "gares.json"
COMMUNES = ROOT / "web" / "static" / "communes.json"
MILLESIMES = ROOT / "web" / "src" / "lib" / "millesimes.json"

USER_AGENT = "vigie-vaud/0.1 (projet citoyen non commercial)"
DIDOK = (
    "https://data.sbb.ch/api/explore/v2.1/catalog/datasets/dienststellen-gemass-opentransportdataswiss/exports/json"
)
CHAMPS = [
    "number", "designationofficial", "geopos", "fsonumber", "cantonabbreviation", "meansoftransport", "stoppoint",
    "stoppointtype", "validfrom", "validto", "businessorganisationabbreviationfr",
]
# Les moyens de transport d'une Gare ; un point d'arrêt qui en a un parmi d'autres (« BUS|TRAIN ») en est une.
TRAINS = {"TRAIN", "RACK_RAILWAY"}
SOURCE = "didok-gares"


class CommunesInconnues(Exception):
    """Des Gares portent un n° OFS que `communes.json` ne connaît pas."""

    def __init__(self, gares: list[str]):
        super().__init__(
            "Gares dont la commune manque à communes.json (relancer communes.py après une fusion) : "
            + ", ".join(gares)
        )


# Une préparation qui donne moins de Gares est une lecture ratée de Didok, pas l'état du canton : il en a 258 en
# décembre 2026, et n'en perd que quelques-unes d'un horaire à l'autre.
GARES_AU_MOINS = 200


class TropPeuDeGares(Exception):
    """Didok a répondu sans les Gares attendues (réponse vide, tronquée ou d'une autre forme)."""

    def __init__(self, lues: int):
        super().__init__(
            f"{lues} Gare(s) lue(s) dans Didok, {GARES_AU_MOINS} au moins attendues : gares.json reste tel quel"
        )


def est_gare(p: dict, jour: date) -> bool:
    """Un point d'arrêt vaudois, en service ce jour-là, desservi par le train ou la crémaillère."""
    moyens = set((p.get("meansoftransport") or "").split("|"))
    valide = (p.get("validfrom") or "0000") <= jour.isoformat() <= (p.get("validto") or "9999")
    return (
        p.get("cantonabbreviation") == "VD"
        and str(p.get("stoppoint")).lower() == "true"
        and p.get("stoppointtype") != "OUT_OF_ORDER"
        and bool(moyens & TRAINS)
        and valide
        and p.get("geopos") is not None
    )


def gares(points: list[dict], communes: set[int], jour: date) -> list[dict]:
    """Les Gares, une par n° Didok, triées par nom puis par n° ; lève `CommunesInconnues` au besoin."""
    retenues: dict[int, dict] = {}
    inconnues: list[str] = []
    for p in points:
        if not est_gare(p, jour):
            continue
        # Un point sans n° OFS est une commune inconnue comme une autre : la préparation le nomme, sans planter.
        bfs = int(p["fsonumber"]) if str(p.get("fsonumber") or "").strip().isdigit() else None
        if bfs is None or bfs not in communes:
            inconnues.append(f"{p['designationofficial']} (OFS {bfs})")
            continue
        retenues[int(p["number"])] = {
            "id": int(p["number"]),
            "nom": p["designationofficial"],
            "position": [round(p["geopos"]["lon"], 5), round(p["geopos"]["lat"], 5)],
            "bfs": bfs,
            "exploitant": p.get("businessorganisationabbreviationfr") or "",
        }
    if inconnues:
        raise CommunesInconnues(sorted(inconnues))
    return sorted(retenues.values(), key=lambda g: (g["nom"], g["id"]))


def lire_didok(client: httpx.Client) -> list[dict]:
    """Les points d'arrêt vaudois de Didok, champs utiles seulement (environ 3 000 points, une requête)."""
    r = client.get(
        DIDOK,
        params={"where": "cantonabbreviation='VD'", "select": ",".join(CHAMPS)},
        timeout=120,
    )
    r.raise_for_status()
    return r.json()


def ecrire(liste: list[dict], jour: date, gares_json: Path = GARES, millesimes_json: Path = MILLESIMES) -> None:
    """Écrit les Gares et ajoute l'édition de Didok aux millésimes, sans toucher ceux des autres sources.

    L'édition est l'année du jour de lecture de Didok, que le répertoire met à jour chaque jour : une préparation de
    mi-décembre, pour l'horaire qui commence, est datée de l'année qui finit.
    """
    gares_json.write_text(json.dumps(liste, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    editions = json.loads(millesimes_json.read_text(encoding="utf-8")) if millesimes_json.exists() else {}
    editions[SOURCE] = jour.year
    millesimes_json.write_text(json.dumps(editions, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def preparer(client: httpx.Client, jour: date, communes_json: Path = COMMUNES, gares_json: Path = GARES,
             millesimes_json: Path = MILLESIMES) -> list[dict]:
    """Lit Didok et écrit les Gares, ou lève `CommunesInconnues` ou `TropPeuDeGares` sans rien écrire."""
    communes = {c["bfs"] for c in json.loads(communes_json.read_text(encoding="utf-8"))}
    liste = gares(lire_didok(client), communes, jour)
    if len(liste) < GARES_AU_MOINS:
        raise TropPeuDeGares(len(liste))
    ecrire(liste, jour, gares_json, millesimes_json)
    print(f"{len(liste)} Gares écrites dans {gares_json}", file=sys.stderr)
    return liste


def main() -> None:
    with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        try:
            preparer(client, date.today())
        except (CommunesInconnues, TropPeuDeGares) as e:
            sys.exit(str(e))


if __name__ == "__main__":
    main()
