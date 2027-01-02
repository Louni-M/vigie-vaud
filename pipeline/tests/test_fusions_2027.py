"""Les contrôles de bascule #198 n'acceptent ni une édition ni une mutation partielle."""

import csv
import io
from datetime import date

import httpx
import pytest

from fusions_2027 import (
    ASSET,
    EDITION,
    FUSIONS,
    BasculeBloquee,
    verifier_index,
    verifier_limites,
    verifier_mutations,
)


def client(reponse):
    return httpx.Client(transport=httpx.MockTransport(lambda requete: reponse(requete)))


def edition():
    return {
        "id": EDITION,
        "properties": {"datetime": "2027-01-01T00:00:00Z"},
        "assets": {ASSET: {"href": f"https://data.geo.admin.ch/ch.swisstopo.swissboundaries3d/{EDITION}/{ASSET}"}},
    }


def test_edition_precise():
    with client(lambda req: httpx.Response(200, json=edition())) as c:
        verifier_limites(c)


@pytest.mark.parametrize("modifs", [{"id": "swissboundaries3d_2026-01"}, {"assets": {}}, {"properties": {}}])
def test_edition_incomplete_ou_ancienne_bloque(modifs):
    with client(lambda req: httpx.Response(200, json=edition() | modifs)) as c, pytest.raises(BasculeBloquee):
        verifier_limites(c)


def lignes():
    return [
        ("01.01.2027", ofs, nouveau, nom)
        for nouveau, (nom, _, communes) in FUSIONS.items()
        for ofs in communes
    ]


def reponse_mutations(mutations):
    sortie = io.StringIO()
    ecrivain = csv.writer(sortie)
    ecrivain.writerow(["MutationDate", "InitialCode", "TerminalCode", "TerminalName"])
    ecrivain.writerows(mutations)
    return httpx.Response(200, text=sortie.getvalue())


def test_pas_de_requete_future():
    def interdit(req):
        pytest.fail("Une requête à l'OFS avant la date de la fusion.")

    with client(interdit) as c, pytest.raises(BasculeBloquee):
        verifier_mutations(c, date(2026, 12, 30))


def test_les_dix_communes_initiales_sont_confirmees():
    def reponse(req):
        assert req.url.params["startPeriod"] == "01-01-2027"
        assert req.url.params["endPeriod"] == "02-01-2027"
        # La fusion d'une autre commune n'intervient pas dans la décision vaudoise.
        return reponse_mutations([*lignes(), ("01.01.2027", 999, 998, "Ailleurs")])

    with client(reponse) as c:
        verifier_mutations(c, date(2027, 1, 2))


@pytest.mark.parametrize("cas", ["vide", "partielle", "numero", "nom", "date", "en_plus"])
def test_les_mutations_qui_ne_correspondent_pas_bloquent(cas):
    mutations = lignes()
    if cas == "vide":
        mutations = []
    elif cas == "partielle":
        mutations.pop()
    elif cas == "numero":
        jour, initial, _, nom = mutations[0]
        mutations[0] = (jour, initial, 9999, nom)
    elif cas == "nom":
        jour, initial, terminal, _ = mutations[0]
        mutations[0] = (jour, initial, terminal, "Autre nom")
    elif cas == "date":
        _, initial, terminal, nom = mutations[0]
        mutations[0] = ("02.01.2027", initial, terminal, nom)
    elif cas == "en_plus":
        mutations.append(("01.01.2027", 999, 5940, "La Vallée de Joux"))
    with client(lambda req: reponse_mutations(mutations)) as c, pytest.raises(BasculeBloquee):
        verifier_mutations(c, date(2027, 1, 2))


def test_une_reponse_de_forme_inattendue_ne_vaut_pas_confirmation():
    with client(lambda req: httpx.Response(200, text="{}")) as c, pytest.raises(BasculeBloquee):
        verifier_mutations(c, date(2027, 1, 2))


def index():
    communes = [
        {"bfs": n, "nom": f"Autre {n}", "slug": f"autre-{n}", "anciens": []}
        for n in range(1, 291)
    ]
    for nouveau, (nom, slug, initiaux) in FUSIONS.items():
        communes.append({
            "bfs": nouveau,
            "nom": nom,
            "slug": slug,
            "anciens": [
                {"slug": ancien, "type": "Ancienne commune", "annee": 2027}
                for ofs, ancien in initiaux.items() if ofs != nouveau
            ],
        })
    return communes


def test_index_des_294_communes():
    verifier_index(index())


@pytest.mark.parametrize("cas", ["compte", "numero", "ancien", "doublon", "auto"])
def test_index_incorrect_bloque(cas):
    communes = index()
    if cas == "compte":
        communes.pop()
    elif cas == "numero":
        communes[-1]["bfs"] = 5436
    elif cas == "ancien":
        communes[-1]["anciens"].pop()
    elif cas == "doublon":
        communes[0]["slug"] = communes[1]["slug"]
    elif cas == "auto":
        communes[-1]["anciens"].append({"slug": "gimel", "type": "Ancienne commune", "annee": 2027})
    with pytest.raises(BasculeBloquee):
        verifier_index(communes)
