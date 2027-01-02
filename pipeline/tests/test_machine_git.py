"""La couche git de la machine de lecture (ADR 0023), contre un dépôt nu local : un seul commit par lecture, limité à
ses fichiers, et un push qui cohabite avec celui d'un passage du cron. Ni SSH ni clé de déploiement ne sont prouvés ici.
"""

import json
import re
from datetime import timedelta
from functools import partial

import pytest
from faux_depot import git
from faux_openparldata import HorlogeFactice
from passage_sites import (
    PREVERENGES,
    T0,
    _lire_les_sites,
    _passer,
    _preverenges,
    _seance_fabriquee,
)
from test_cron_git import _sources_vides

from cron import publier
from machine_lecture import main, publier_la_lecture

J1 = T0 + timedelta(days=1)
M30 = timedelta(minutes=30)
ANLASS = f"{PREVERENGES}/_rte/anlass/6987193"
FICHIER_SEANCE = "conseils/5643/seances/2026-06-18.json"


@pytest.fixture
def horloge():
    return HorlogeFactice(T0)


@pytest.fixture
def reseau(depot_nu, horloge):
    """Préverenges, déjà lue par la machine puis publiée par un passage : le dépôt nu est d'après la bascule."""
    reseau = _preverenges(horloge)
    _lecture(depot_nu.cloner("premiere", profondeur=1), horloge, reseau, T0)
    _un_passage(depot_nu.cloner("premier-passage"), horloge, reseau, T0 + M30)
    return reseau


def _lecture(clone, horloge, reseau, heure):
    etat = _lire_les_sites(clone, horloge, reseau, heure=heure)
    publier_la_lecture(clone, etat, None)


def _un_passage(clone, horloge, reseau, heure):
    _passer(clone, horloge, reseau, heure=heure, fin_de_phase=partial(publier, clone))


def _commits(depot_nu, motif):
    return [m for m in depot_nu.journal() if motif in m]


def test_une_lecture_fait_un_seul_commit_de_ses_seuls_fichiers(depot_nu, horloge, reseau):
    reseau.pages[ANLASS] = _seance_fabriquee("7100001", "Procès-verbal corrigé")
    avant = depot_nu.journal()
    clone = depot_nu.cloner("machine", profondeur=1)

    _lecture(clone, horloge, reseau, J1)

    assert depot_nu.journal() == ["Lecture des sites du 2026-10-24 05:17Z", *avant]
    changes = git(depot_nu.chemin, "diff", "--name-only", "main~1", "main").splitlines()
    assert changes == [FICHIER_SEANCE, "etat-sites.json"]
    assert git(clone, "status", "--porcelain") == ""


def test_la_premiere_lecture_n_ajoute_que_l_archive_de_la_commune(depot_nu, horloge):
    _lecture(depot_nu.cloner("machine", profondeur=1), horloge, _preverenges(horloge), T0)

    ajoutes = git(depot_nu.chemin, "diff", "--name-only", "main~1", "main").splitlines()
    permis = re.compile(r"etat-sites\.json|conseils/5643/(membres|(seances|objets)/[^/]+)\.json")
    assert FICHIER_SEANCE in ajoutes
    assert [c for c in ajoutes if not permis.fullmatch(c)] == []


def test_une_lecture_sans_changement_ne_committe_que_son_etat(depot_nu, horloge, reseau):
    _lecture(depot_nu.cloner("machine", profondeur=1), horloge, reseau, T0 + timedelta(hours=3))

    assert git(depot_nu.chemin, "diff", "--name-only", "main~1", "main").splitlines() == ["etat-sites.json"]


@pytest.mark.parametrize("premier", ["passage", "machine"])
def test_une_lecture_et_un_passage_partis_du_meme_commit_poussent_tous_les_deux(depot_nu, horloge, reseau, premier):
    reseau.pages[ANLASS] = _seance_fabriquee("7100001", "Procès-verbal corrigé")
    machine, cron = depot_nu.cloner("machine", profondeur=1), depot_nu.cloner("cron")

    def lire():
        _lecture(machine, horloge, reseau, J1)

    def passer():
        _un_passage(cron, horloge, reseau, J1 + M30)

    for etape in (passer, lire) if premier == "passage" else (lire, passer):
        etape()

    assert len(_commits(depot_nu, "Lecture des sites du 2026-10-24")) == 1
    assert len(_commits(depot_nu, "Passage du cron du 2026-10-24 05:47Z : sondes")) == 1
    assert json.loads(depot_nu.fichier("etat-sites.json"))["derniere_lecture"] == "2026-10-24T05:17:00Z"
    assert json.loads(depot_nu.fichier("etat-sources.json"))["genere"] == "2026-10-24T05:47:00Z"
    assert "Procès-verbal corrigé" in depot_nu.fichier(FICHIER_SEANCE)


def test_une_lecture_commencee_avant_une_purge_ne_repousse_rien(depot_nu, horloge, reseau):
    reseau.pages[ANLASS] = _seance_fabriquee("7100001", "Un titre à retirer")
    clone = depot_nu.cloner("machine", profondeur=1)
    etat = _lire_les_sites(clone, horloge, reseau, heure=J1)
    depot_nu.reecrire(FICHIER_SEANCE, "{}\n")

    with pytest.raises(SystemExit, match="historique du dépôt de données a été réécrit"):
        publier_la_lecture(clone, etat, None)

    assert depot_nu.journal() == ["Historique purgé"]


def test_un_retrait_ajoute_pendant_la_lecture_arrete_le_push(depot_nu, horloge, reseau):
    reseau.pages[ANLASS] = _seance_fabriquee("7100001", "Un titre à retirer")
    clone = depot_nu.cloner("machine", profondeur=1)
    etat = _lire_les_sites(clone, horloge, reseau, heure=J1)
    depot_nu.pousser_depuis(depot_nu.cloner("personne"), "retraits.json", "[]\n", "Un retrait")

    with pytest.raises(SystemExit, match="retraits.json a changé"):
        publier_la_lecture(clone, etat, None)

    assert depot_nu.journal()[0] == "Un retrait"
    assert "Un titre à retirer" not in depot_nu.fichier(FICHIER_SEANCE)


# --- Point d'entrée, avec un `sources.json` sans source : aucune requête -------------------------------------------


def _main(clone, tmp_path, *options):
    main(["--depot", str(clone), "--sources", str(_sources_vides(tmp_path)), *options])


def test_le_point_d_entree_committe_et_pousse(depot_nu, horloge, reseau, tmp_path):
    _main(depot_nu.cloner("machine", profondeur=1), tmp_path)

    assert depot_nu.journal()[0].startswith("Lecture des sites du ")


def test_sans_push_le_point_d_entree_committe_sans_pousser(depot_nu, horloge, reseau, tmp_path, capsys):
    clone, avant = depot_nu.cloner("machine", profondeur=1), depot_nu.journal()

    _main(clone, tmp_path, "--sans-push")

    assert git(clone, "log", "--format=%s", "-1").startswith("Lecture des sites du ")
    assert depot_nu.journal() == avant
    assert "Commit fait, sans push (--sans-push)." in capsys.readouterr().out


def test_une_lecture_abandonnee_sort_en_erreur_sans_commit(depot_nu, tmp_path):
    clone = depot_nu.cloner("machine", profondeur=1)

    with pytest.raises(SystemExit, match="Première lecture sans aucune commune importée"):
        _main(clone, tmp_path)

    assert depot_nu.journal() == ["Amorce"]
    assert git(clone, "status", "--porcelain") == ""


def test_le_commit_d_un_rattrapage_dit_sa_cible(depot_nu, horloge, reseau):
    clone = depot_nu.cloner("machine", profondeur=1)
    etat = _lire_les_sites(clone, horloge, reseau, heure=T0 + timedelta(hours=3), rattrapage_cible="5643")

    publier_la_lecture(clone, etat, "5643")

    assert depot_nu.journal()[0] == "Rattrapage ciblé du 2026-10-23 08:17Z : 5643"
