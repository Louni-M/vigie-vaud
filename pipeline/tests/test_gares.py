"""Préparation des Gares : gares.json depuis le répertoire Didok, et l'édition de Didok aux millésimes."""

import json
from datetime import date

import pytest

from gares import CommunesInconnues, ecrire, est_gare, gares

JOUR = date(2026, 12, 10)


def point(numero: int, nom: str, moyens: str | None = "TRAIN", **champs) -> dict:
    """Un point d'arrêt Didok, champs tels que l'export JSON de data.sbb.ch les écrit."""
    p = {
        "number": numero,
        "designationofficial": nom,
        "geopos": {"lon": 6.629091234, "lat": 46.516793456},
        "fsonumber": "5586",
        "cantonabbreviation": "VD",
        "meansoftransport": moyens,
        "stoppoint": "true",
        "stoppointtype": "ORDERLY",
        "validfrom": "2021-04-01",
        "validto": "9999-12-31",
        "businessorganisationabbreviationfr": "CFF",
    }
    p.update(champs)
    return p


@pytest.mark.parametrize(
    ("moyens", "attendu"),
    [("TRAIN", True), ("RACK_RAILWAY", True), ("BUS|TRAIN", True), ("BUS", False), ("METRO", False),
     ("BOAT", False), ("CABLE_RAILWAY", False), (None, False)],
)
def test_une_gare_est_desservie_par_le_train_ou_la_cremaillere_seulement(moyens, attendu):
    assert est_gare(point(1, "x", moyens), JOUR) is attendu


@pytest.mark.parametrize(
    "champs",
    [{"cantonabbreviation": "FR"}, {"stoppointtype": "OUT_OF_ORDER"}, {"stoppoint": "false"},
     {"validto": "2026-12-09"}, {"validfrom": "2026-12-14"}, {"geopos": None}],
)
def test_ni_hors_du_canton_ni_hors_service_ni_hors_validite_ni_sans_position(champs):
    assert not est_gare(point(1, "x", **champs), JOUR)


def test_les_gares_sont_triees_par_nom_une_par_numero_arrondies_et_rattachees_a_leur_commune():
    points = [
        point(8501181, "Lausanne-Flon", businessorganisationabbreviationfr="LEB"),
        point(8501120, "Lausanne"),
        point(8501120, "Lausanne"),
        point(8501190, "Arrêt de bus", "BUS"),
    ]

    liste = gares(points, {5586}, JOUR)

    assert liste == [
        {"id": 8501120, "nom": "Lausanne", "position": [6.62909, 46.51679], "bfs": 5586, "exploitant": "CFF"},
        {"id": 8501181, "nom": "Lausanne-Flon", "position": [6.62909, 46.51679], "bfs": 5586, "exploitant": "LEB"},
    ]


def test_une_commune_inconnue_fait_echouer_la_preparation_en_nommant_la_gare():
    with pytest.raises(CommunesInconnues, match=r"Nouvelle \(OFS 9999\)"):
        gares([point(8509999, "Nouvelle", fsonumber="9999")], {5586}, JOUR)


@pytest.mark.parametrize("ofs", [None, "", " "])
def test_une_gare_sans_numero_ofs_fait_echouer_la_preparation_en_la_nommant(ofs):
    with pytest.raises(CommunesInconnues, match=r"Sans commune \(OFS None\)"):
        gares([point(8509998, "Sans commune", fsonumber=ofs)], {5586}, JOUR)


def test_l_edition_de_didok_s_ajoute_aux_millesimes_sans_effacer_les_autres(tmp_path):
    millesimes = tmp_path / "millesimes.json"
    millesimes.write_text('{"swisstopo-limites":2026}', encoding="utf-8")

    ecrire([], JOUR, tmp_path / "gares.json", millesimes)

    assert json.loads(millesimes.read_text(encoding="utf-8")) == {"swisstopo-limites": 2026, "didok-gares": 2026}
    assert json.loads((tmp_path / "gares.json").read_text(encoding="utf-8")) == []


def test_le_fichier_publie_ne_contient_que_des_gares_vaudoises_de_communes_connues():
    from pathlib import Path

    racine = Path(__file__).resolve().parents[2]
    publiees = json.loads((racine / "web" / "static" / "gares.json").read_text(encoding="utf-8"))
    communes = {c["bfs"] for c in json.loads((racine / "web" / "static" / "communes.json").read_text(encoding="utf-8"))}

    assert len(publiees) > 200
    assert {g["bfs"] for g in publiees} <= communes
    assert len({g["id"] for g in publiees}) == len(publiees)
    assert all(5.9 < g["position"][0] < 7.3 and 46.1 < g["position"][1] < 47.0 for g in publiees)
