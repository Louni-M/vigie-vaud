"""`etat-sites.json`, la mémoire de la machine de lecture (ADR 0023) : ce que le modèle accepte et écrit."""

import json

import pytest
from pydantic import ValidationError

from schema import EtatSites

MINIMAL = {
    "version": 1,
    "genere": "2026-10-23T05:17:00Z",
    "conseils": {"5643": "2026-10-23T05:17:00Z"},
    "derniere_lecture": "2026-10-23T05:17:00Z",
    "sources": {},
}


def test_un_etat_des_sites_se_relit_a_l_identique():
    etat = MINIMAL | {
        "premiers": {"5643": "2026-10-20T05:17:00Z"},
        "rattrapages": {"5643": "2026-10-21T05:17:00Z"},
        "sources": {
            "site-5643": {
                "etat": "disponible",
                "depuis": "2026-10-20T05:17:00Z",
                "derniere_sonde": "2026-10-23T05:17:00Z",
                "dernier_succes": "2026-10-23T05:17:00Z",
                "echecs_consecutifs": 0,
                "motif": None,
            }
        },
        "reseaux": {"195.65.10.0/24": {"depuis": "2026-10-23T05:17:00Z", "jusqu_a": None, "motif": "HTTP 429"}},
    }

    assert json.loads(EtatSites.model_validate(etat).model_dump_json()) == etat


def test_les_listes_vides_ne_sont_pas_ecrites():
    assert json.loads(EtatSites.model_validate(MINIMAL).model_dump_json()) == MINIMAL


@pytest.mark.parametrize(
    "donnees",
    [
        pytest.param({k: v for k, v in MINIMAL.items() if k != "derniere_lecture"}, id="sans dernière lecture"),
        pytest.param(MINIMAL | {"derniere_lecture": "2026-10-23T05:17:00"}, id="heure sans fuseau"),
        pytest.param(MINIMAL | {"version": 2}, id="autre version"),
        pytest.param(MINIMAL | {"machine": "x"}, id="clé inconnue"),
    ],
)
def test_un_etat_des_sites_invalide_est_refuse(donnees):
    with pytest.raises(ValidationError):
        EtatSites.model_validate(donnees)
