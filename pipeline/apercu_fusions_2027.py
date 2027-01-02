"""Aperçu local des fusions, avant ouverture de l'API des mutations effectives (#198).

Depuis pipeline/ : uv run --group geo python apercu_fusions_2027.py
Écrit uniquement dans data/apercu-fusions-2027/ (ignoré par git). Ce n'est pas
une préparation des données publiables : utiliser communes.py et gares.py
après les confirmations des services officiels.
"""

import csv
import json
from datetime import date
from unittest.mock import patch

import httpx

import communes
import reference
from fusions_2027 import FUSIONS, verifier_index

SORTIE = communes.ROOT / "data" / "apercu-fusions-2027"


def projeter_anciens(index: list[dict]) -> dict[int, list[dict]]:
    """Historique publié en 2026 + fusions approuvées de 2027, uniquement pour l'aperçu."""
    par_ofs = {c["bfs"]: c for c in index}
    rattachements = {c["bfs"]: c["anciens"] for c in index}
    for nouveau, (_, _, anciennes) in FUSIONS.items():
        liste = {}
        for ofs, ancien in anciennes.items():
            commune = par_ofs[ofs]
            for a in commune["anciens"]:
                liste[a["slug"]] = a
            if ofs != nouveau:
                liste[ancien] = {"nom": commune["nom"], "slug": ancien, "type": "Ancienne commune", "annee": 2027}
                rattachements.pop(ofs)
        rattachements[nouveau] = sorted(liste.values(), key=lambda a: a["slug"])
    return rattachements


def hotels_apercu() -> None:
    """Reprend deux adresses existantes dont les futures administrations confirment le siège.

    Les positions de ces bâtiments viennent du CSV en place, non d'une lecture 2027 du registre.
    """
    hotels = communes.lire_hotels(communes.CSV_HDV)
    for nouveau, ancien, url in [
        (5940, 5872, "https://fusion.valleedejoux.ch/2026/12/une-commune-a-votre-service-des-le-11-janvier-2027/"),
        (5941, 5919, "https://www.mathod.ch/2026/11/30/informations-importantes/"),
    ]:
        hotels[nouveau] = hotels[ancien] | {
            "ofs": str(nouveau),
            "nom": FUSIONS[nouveau][0],
            "origine": "manuel",
            "note": f"Aperçu : siège annoncé {url} ; coordonnées du CSV 2026 (OFS {ancien}).",
        }
    with (SORTIE / "hotels-de-ville.csv").open("w", encoding="utf-8", newline="") as fichier:
        ecrivain = csv.DictWriter(fichier, fieldnames=["ofs", "nom", "adresse", "E", "N", "origine", "note"])
        ecrivain.writeheader()
        ecrivain.writerows(hotels.values())


def main() -> None:
    if reference.ANNEE != 2026:
        raise SystemExit("Cet aperçu part uniquement des données de référence 2026.")
    SORTIE.mkdir(parents=True, exist_ok=True)
    index = json.loads((communes.OUT / "communes.json").read_text(encoding="utf-8"))
    editions = json.loads(communes.MILLESIMES.read_text(encoding="utf-8"))
    millesimes = SORTIE / "millesimes.json"
    hotels_apercu()
    # Seule la géométrie vient de l'édition officielle 2027. On ne forge pas une réponse OFS ;
    # on injecte la projection dans cet outil d'aperçu, jamais dans le chemin de production.
    with (
        patch.object(reference, "ANNEE", 2027),
        patch.object(communes, "lire_anciens", return_value=projeter_anciens(index)),
        httpx.Client(headers={"User-Agent": communes.USER_AGENT}, follow_redirects=True) as client,
    ):
        communes.preparer(
            client, csv_hdv=SORTIE / "hotels-de-ville.csv", sortie=SORTIE,
            millesimes_json=millesimes, jusqu_au=date(2026, 12, 30),
        )
    verifier_index(json.loads((SORTIE / "communes.json").read_text(encoding="utf-8")))
    # Ne pas prétendre avoir relu les autres sources Préparées en 2027.
    editions["swisstopo-limites"] = 2027
    millesimes.write_text(json.dumps(editions, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    gares = json.loads((communes.OUT / "gares.json").read_text(encoding="utf-8"))
    migration = {ofs: nouveau for nouveau, (_, _, anciennes) in FUSIONS.items() for ofs in anciennes}
    for gare in gares:
        gare["bfs"] = migration.get(gare["bfs"], gare["bfs"])
    (SORTIE / "gares.json").write_text(json.dumps(gares, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("Aperçu non publiable : limites 2027 officielles ; rattachements, hôtels de ville et Gares projetés.")


if __name__ == "__main__":
    main()
