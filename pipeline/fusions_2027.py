"""Contrôles en lecture seule avant et après les quatre fusions vaudoises de 2027 (#198).

Depuis pipeline/ : uv run python fusions_2027.py
Après la préparation : uv run python fusions_2027.py --index ../web/static/communes.json

Les n° OFS attendus proviennent de la liste des projets de fusion de l'OFS. Le passage
n'est autorisé que si le catalogue STAC et le service des mutations effectives les confirment.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx

DATE_FUSION = date(2027, 1, 1)
EDITION = "swissboundaries3d_2027-01"
ASSET = f"{EDITION}_2056_5728.gpkg.zip"
STAC = f"https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo.swissboundaries3d/items/{EDITION}"
MUTATIONS = "https://www.agvchapp.bfs.admin.ch/api/communes/mutations"

# OFS, https://www.agvchapp.bfs.admin.ch/fr/projects ; noms et périmètres du Canton.
# N° OFS nouveau : (nom, slug, n° OFS des communes initiales et leurs slugs).
FUSIONS = {
    5940: ("La Vallée de Joux", "la-vallee-de-joux", {5871: "l-abbaye", 5872: "le-chenit", 5873: "le-lieu"}),
    5941: ("Mathod-Suscévaz", "mathod-suscevaz", {5919: "mathod", 5930: "suscevaz"}),
    5675: ("Lucens", "lucens", {5669: "curtilles", 5675: "lucens"}),
    5428: ("Gimel", "gimel", {5428: "gimel", 5436: "saint-oyens", 5437: "saubraz"}),
}


class BasculeBloquee(Exception):
    """Une source officielle ou une donnée préparée ne confirme pas encore la bascule."""


def verifier_limites(client: httpx.Client) -> None:
    """Le catalogue doit présenter l'édition précise et le produit GPKG que lit communes.py."""
    reponse = client.get(STAC, timeout=30)
    reponse.raise_for_status()
    item = reponse.json()
    attendu = f"https://data.geo.admin.ch/ch.swisstopo.swissboundaries3d/{EDITION}/{ASSET}"
    if (
        item.get("id") != EDITION
        or item.get("properties", {}).get("datetime", "").split("T")[0] != DATE_FUSION.isoformat()
        or item.get("assets", {}).get(ASSET, {}).get("href") != attendu
    ):
        raise BasculeBloquee(f"Édition STAC {EDITION} ou produit GPKG non confirmé.")


def verifier_mutations(client: httpx.Client, jour: date) -> None:
    """Les quatre fusions doivent être effectives, avec chaque commune initiale et le n° OFS attendu."""
    if jour < DATE_FUSION:
        raise BasculeBloquee("Le service des mutations de l'OFS n'accepte pas encore le 1er janvier 2027.")
    reponse = client.get(
        MUTATIONS,
        params={"startPeriod": DATE_FUSION.strftime("%d-%m-%Y"), "endPeriod": jour.strftime("%d-%m-%Y")},
        timeout=120,
    )
    reponse.raise_for_status()
    lecteur = csv.DictReader(io.StringIO(reponse.content.decode("utf-8-sig")))
    champs = {"MutationDate", "InitialCode", "TerminalCode", "TerminalName"}
    if not champs <= set(lecteur.fieldnames or []):
        raise BasculeBloquee("Réponse du service des mutations de l'OFS illisible.")
    initiaux = {ofs for _, _, communes in FUSIONS.values() for ofs in communes}
    attendus = {(ofs, nouveau, nom) for nouveau, (nom, _, communes) in FUSIONS.items() for ofs in communes}
    lus = set()
    for ligne in lecteur:
        if ligne["MutationDate"] != DATE_FUSION.strftime("%d.%m.%Y"):
            continue
        initial, terminal = int(ligne["InitialCode"]), int(ligne["TerminalCode"])
        if initial in initiaux or terminal in FUSIONS:
            lus.add((initial, terminal, ligne["TerminalName"]))
    if lus != attendus:
        manquants = sorted(attendus - lus)
        inattendus = sorted(lus - attendus)
        raise BasculeBloquee(f"Mutations OFS : manquantes {manquants} ; inattendues {inattendus}.")


def verifier_index(index: list[dict]) -> None:
    """Les 294 fiches et les anciens slugs attendus existent dans la sortie de communes.py."""
    par_ofs = {c["bfs"]: c for c in index}
    slugs = {c["slug"] for c in index}
    if len(index) != 294 or len(par_ofs) != 294 or len(slugs) != 294:
        raise BasculeBloquee("L'index doit contenir 294 communes, avec des n° OFS et des slugs uniques.")
    for nouveau, (nom, slug, communes) in FUSIONS.items():
        commune = par_ofs.get(nouveau)
        if commune is None or (commune["nom"], commune["slug"]) != (nom, slug):
            raise BasculeBloquee(f"Fiche {nom} ({nouveau}) absente ou incorrecte.")
        anciens = {(a["slug"], a["type"], a["annee"]) for a in commune["anciens"]}
        for ofs, ancien in communes.items():
            if ofs == nouveau:
                if any(a[0] == ancien for a in anciens):
                    raise BasculeBloquee(f"{nom} ne doit pas être sa propre ancienne commune.")
                continue
            if ofs in par_ofs or ancien in slugs or (ancien, "Ancienne commune", 2027) not in anciens:
                raise BasculeBloquee(f"Rattachement de {ancien} à {nom} absent ou incorrect.")


def main() -> None:
    parseur = argparse.ArgumentParser(description=__doc__)
    parseur.add_argument("--index", type=Path, help="Vérifier aussi l'index produit par communes.py.")
    args = parseur.parse_args()
    jour = datetime.now(ZoneInfo("Europe/Zurich")).date()
    try:
        with httpx.Client(headers={"User-Agent": "vigie-vaud/0.1 (projet citoyen non commercial)"}) as client:
            verifier_limites(client)
            print(f"Limites : {EDITION} confirmé.")
            verifier_mutations(client, jour)
            print("OFS : les quatre fusions sont confirmées.")
        if args.index is not None:
            verifier_index(json.loads(args.index.read_text(encoding="utf-8")))
            print("Index : 294 communes et anciens slugs confirmés.")
    except (BasculeBloquee, httpx.HTTPError) as e:
        parseur.exit(1, f"Bascule bloquée : {e}\n")


if __name__ == "__main__":
    main()
