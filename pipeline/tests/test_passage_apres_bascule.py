"""Le passage du cron une fois les sites lus par la machine de lecture (ADR 0023) : il ne leur envoie plus aucune
requête, publie ce que la machine a écrit et tient toutes les issues, dont celle de l'arrêt.

La machine écrit d'abord par une vraie lecture (`_lire_les_sites`), puis le passage tourne (`_passer`), dans le même
dépôt de données. Le rebase entre leurs deux push est prouvé dans `test_machine_git.py`.
"""

import json
from datetime import timedelta

import pytest
from faux_openparldata import HorlogeFactice
from faux_sites import Page
from passage_sites import (
    PREVERENGES,
    T0,
    _lire,
    _lire_les_sites,
    _passer,
    _preverenges,
    _seance_fabriquee,
)
from test_cron import DEPOT_DONNEES, JETON, GitHubFactice, IssuesFactices
from test_issues_plateformes import _illisible, _issues, _repare
from test_sondes_sites import _deux_communes, _sans_marqueur

from cron import IssuesAffichees, IssuesGitHub

J1 = T0 + timedelta(days=1)
H3 = timedelta(hours=3)
M30 = timedelta(minutes=30)
LISTE = f"{PREVERENGES}/sitzung"
ANLASS = f"{PREVERENGES}/_rte/anlass/6987193"
FICHIER_SEANCE = "conseils/5643/seances/2026-06-18.json"


@pytest.fixture
def horloge():
    return HorlogeFactice(T0)


@pytest.fixture
def github():
    return GitHubFactice()


def _passer_github(depot, horloge, reseau, github, heure, **options):
    with github.client() as client:
        _passer(depot, horloge, reseau, heure=heure, issues=IssuesGitHub(client, DEPOT_DONNEES, JETON), **options)


def _arrets(issues):
    return [s for s in issues.signalements if s[0] in ("lecture_arretee", "lecture_de_retour")]


def _imports_i_web(issues):
    return [s for s in issues.signalements if s[1:3] == ("import-conseils", "i-web")]


def _sans_requete(reseau):
    """Vide le journal du faux réseau et le rend : il doit rester vide pendant les passages qui suivent."""
    reseau.journal.clear()
    return reseau.journal


def _rendre_illisible(depot):
    (depot / "etat-sites.json").write_text("{", encoding="utf-8")


# --- Ce que le passage publie ------------------------------------------------------------------------------------


def test_le_passage_publie_ce_que_la_machine_a_lu_sans_requete_aux_sites(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _passer(tmp_path, horloge, reseau)
    reseau.pages[ANLASS] = _seance_fabriquee("7100001", "Procès-verbal", [("1", "Appel"), ("2", "Budget 2027")])
    _lire_les_sites(tmp_path, horloge, reseau, heure=J1)
    journal = _sans_requete(reseau)

    _passer(tmp_path, horloge, reseau, heure=J1 + M30)

    assert journal == []
    seances = {s["cle"]: s for s in _lire(tmp_path, "conseils/5643/seances.json")["seances"]}
    assert seances["5643/2026-06-18"]["points"] == 2
    machine, cron = _lire(tmp_path, "etat-sites.json"), _lire(tmp_path, "etat-sources.json")
    assert cron["sources"]["site-5643"] == machine["sources"]["site-5643"]
    assert cron["genere"] == "2026-10-24T05:47:00Z"
    dates = _lire(tmp_path, "conseils/import.json")
    assert dates["conseils"]["5643"] == machine["conseils"]["5643"]
    assert dates["premiers"] == machine["premiers"]
    assert dates["conseils"]["5586"] > "2026-10-24"  # OpenParlData s'importe comme avant


def _relue_le_meme_jour(depot, horloge, reseau):
    """Une Séance changée, relue à la machine le jour même : plus aucun conseil d'OpenParlData n'est dû, et seule la
    phase des sites peut refaire les fichiers de lecture."""
    _lire_les_sites(depot, horloge, reseau)
    _passer(depot, horloge, reseau, heure=T0 + M30)
    reseau.pages[ANLASS] = _seance_fabriquee("7100001", "Procès-verbal", [("1", "Appel"), ("2", "Budget 2027")])
    _lire_les_sites(depot, horloge, reseau, heure=T0 + H3, rattrapage_cible="5643")


def test_une_lecture_du_meme_jour_refait_les_fichiers_de_lecture_et_passe_sa_date_de_rattrapage(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _relue_le_meme_jour(tmp_path, horloge, reseau)

    _passer(tmp_path, horloge, reseau, heure=T0 + H3 + M30)

    seances = {s["cle"]: s for s in _lire(tmp_path, "conseils/5643/seances.json")["seances"]}
    assert seances["5643/2026-06-18"]["points"] == 2
    dates, machine = _lire(tmp_path, "conseils/import.json"), _lire(tmp_path, "etat-sites.json")
    assert dates["conseils"]["5643"] == machine["conseils"]["5643"]
    assert dates["rattrapages"] == machine["rattrapages"]


def test_des_fichiers_de_lecture_qui_ne_se_refont_pas_gardent_les_anciennes_dates(tmp_path, horloge, capsys):
    reseau = _preverenges(horloge)
    _relue_le_meme_jour(tmp_path, horloge, reseau)
    avant = (tmp_path / "conseils/import.json").read_bytes()
    (tmp_path / FICHIER_SEANCE).write_text("{", encoding="utf-8")

    _passer(tmp_path, horloge, reseau, heure=T0 + H3 + M30)

    assert "Import des conseils en échec (sites des communes)" in capsys.readouterr().err
    assert (tmp_path / "conseils/import.json").read_bytes() == avant


def test_sans_la_machine_le_passage_lit_les_sites_comme_avant(tmp_path, horloge):
    reseau = _preverenges(horloge)

    issues = _passer(tmp_path, horloge, reseau)

    assert reseau.journal
    assert _arrets(issues) == []


def test_un_reseau_bloque_par_la_machine_passe_dans_l_etat_des_sources(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    reseau.pages[LISTE] = Page("", statut=429)
    _lire_les_sites(tmp_path, horloge, reseau, heure=J1)

    _passer(tmp_path, horloge, reseau, heure=J1 + M30)

    reseaux = _lire(tmp_path, "etat-sources.json")["reseaux"]
    assert list(reseaux) == ["195.65.10.0/24"]
    assert reseaux == _lire(tmp_path, "etat-sites.json")["reseaux"]


def test_une_date_d_import_ne_recule_jamais_et_le_premier_import_reste(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    _passer(tmp_path, horloge, reseau, heure=T0 + M30)
    dates = _lire(tmp_path, "conseils/import.json")
    dates["conseils"]["5643"] = "2026-10-23T12:00:00Z"
    dates["premiers"]["5643"] = "2026-10-01T05:17:00Z"
    dates["rattrapages"] = {"5643": "2026-10-02T05:17:00Z"}
    (tmp_path / "conseils/import.json").write_text(json.dumps(dates), encoding="utf-8")

    _passer(tmp_path, horloge, reseau, heure=T0 + H3)

    apres = _lire(tmp_path, "conseils/import.json")
    assert {c: apres[c] for c in ("conseils", "premiers", "rattrapages")} == {
        c: dates[c] for c in ("conseils", "premiers", "rattrapages")
    }


def test_un_passage_sans_rien_de_nouveau_ne_reecrit_aucun_fichier_des_conseils(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    _passer(tmp_path, horloge, reseau, heure=T0 + M30)
    avant = {p: p.read_bytes() for p in (tmp_path / "conseils").rglob("*.json")}

    _passer(tmp_path, horloge, reseau, heure=T0 + 2 * M30)

    assert {p: p.read_bytes() for p in (tmp_path / "conseils").rglob("*.json")} == avant


@pytest.mark.parametrize("cible", ["i-web", "5643"])
def test_le_rattrapage_cible_est_refuse_et_renvoie_a_la_machine(tmp_path, horloge, cible):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    journal = _sans_requete(reseau)
    avant = {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}

    with pytest.raises(ValueError, match=r"docs/machine-de-lecture\.md"):
        _passer(tmp_path, horloge, reseau, heure=T0 + M30, rattrapage_cible=cible)

    assert journal == []
    assert {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()} == avant


# --- L'issue d'arrêt ---------------------------------------------------------------------------------------------


def test_l_issue_d_arret_s_ouvre_une_fois_apres_24_h_et_se_ferme_a_la_lecture_suivante(tmp_path, horloge, github):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    _passer_github(tmp_path, horloge, reseau, github, T0 + M30)
    lectures = (tmp_path / "conseils/5643/seances.json").read_bytes()

    _passer_github(tmp_path, horloge, reseau, github, T0 + timedelta(hours=23))
    assert github.issues == []

    for heures in (25, 26, 72):
        _passer_github(tmp_path, horloge, reseau, github, T0 + timedelta(hours=heures))
    (issue,) = github.issues  # ni panne, ni import en échec : seulement l'arrêt
    assert (issue["title"], [e["name"] for e in issue["labels"]]) == ("Lecture des sites arrêtée", ["lecture-sites"])
    assert "depuis le 2026-10-23 à 05:17 UTC" in issue["body"]
    assert "`docs/machine-de-lecture.md`" in issue["body"]
    assert issue["commentaires"] == []
    assert _lire(tmp_path, "etat-sources.json")["sources"]["site-5643"]["etat"] == "disponible"
    assert (tmp_path / "conseils/5643/seances.json").read_bytes() == lectures

    reprise = T0 + timedelta(hours=73)
    _lire_les_sites(tmp_path, horloge, reseau, heure=reprise)
    _passer_github(tmp_path, horloge, reseau, github, reprise + M30)
    assert issue["state"] == "closed"
    assert issue["commentaires"] == ["La lecture des sites a repris : dernière lecture le 2026-10-26 à 06:17 UTC."]


def test_un_etat_des_sites_illisible_fige_tout_et_ouvre_l_issue_d_arret_sans_attendre(tmp_path, horloge, github):
    reseau, sources = _deux_communes(horloge)
    _illisible(reseau, LISTE)
    _lire_les_sites(tmp_path, horloge, reseau, sources)
    _passer_github(tmp_path, horloge, reseau, github, T0 + M30, sources=sources)
    (echec,) = _issues(github, "import-conseils")
    corps = echec["body"]
    etats, dates = _lire(tmp_path, "etat-sources.json")["sources"], _lire(tmp_path, "conseils/import.json")
    _rendre_illisible(tmp_path)
    journal = _sans_requete(reseau)

    _passer_github(tmp_path, horloge, reseau, github, T0 + 2 * M30, sources=sources)

    assert journal == []
    apres = _lire(tmp_path, "etat-sources.json")["sources"]
    assert {i: e for i, e in apres.items() if i.startswith("site-")} == {
        i: e for i, e in etats.items() if i.startswith("site-")
    }
    assert _lire(tmp_path, "conseils/import.json")["conseils"] == dates["conseils"]
    assert (echec["state"], echec["body"], echec["commentaires"]) == ("open", corps, [])
    (arret,) = _issues(github, "lecture-sites")
    assert "`etat-sites.json` ne se lit pas" in arret["body"]


def test_une_erreur_de_l_api_des_issues_n_empeche_pas_le_passage(tmp_path, horloge, github, capsys):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    github.hors_service = True

    _passer_github(tmp_path, horloge, reseau, github, T0 + timedelta(hours=25))

    assert _lire(tmp_path, "etat-sources.json")["genere"] == "2026-10-24T06:17:00Z"
    assert "5643" in _lire(tmp_path, "conseils/import.json")["conseils"]
    assert "Issue lecture-sites non mise à jour" in capsys.readouterr().err


def test_sans_push_l_arret_est_affiche(tmp_path, horloge, capsys):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)

    _passer(tmp_path, horloge, reseau, heure=T0 + timedelta(hours=25), issues=IssuesAffichees())

    assert "Lecture des sites arrêtée : Aucune lecture des sites des communes n'a abouti" in capsys.readouterr().out


# --- Les issues des plateformes, jugées à l'heure de la dernière lecture -------------------------------------------


def test_un_import_en_echec_se_juge_a_la_derniere_lecture(tmp_path, horloge, github):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    _illisible(reseau, LISTE)

    # Le lendemain à la même heure, un seul échec : la commune n'y est pas encore, même des heures plus tard.
    _lire_les_sites(tmp_path, horloge, reseau, heure=J1)
    _passer_github(tmp_path, horloge, reseau, github, J1 + 2 * H3)
    assert _issues(github, "import-conseils") == []

    _lire_les_sites(tmp_path, horloge, reseau, heure=J1 + H3)
    _passer_github(tmp_path, horloge, reseau, github, J1 + 2 * H3)
    (issue,) = _issues(github, "import-conseils")
    assert issue["title"] == "Import en échec : i-web"
    assert "- Site de Préverenges (dernier import réussi le 2026-10-23 à 05:17 UTC)" in issue["body"]
    assert "La machine de lecture réessaie l'import toutes les 3 heures ; son journal" in issue["body"]
    assert "`docs/machine-de-lecture.md`" in issue["body"]
    assert "journal du workflow" not in issue["body"]

    _repare(reseau, LISTE)
    _lire_les_sites(tmp_path, horloge, reseau, heure=J1 + 2 * H3)
    _passer_github(tmp_path, horloge, reseau, github, J1 + 2 * H3 + M30)
    assert issue["state"] == "closed"


def test_une_commune_jamais_importee_est_listee_meme_sans_etat_de_sonde(tmp_path, horloge):
    reseau, sources = _deux_communes(horloge)
    reseau.pages[f"{PREVERENGES}/robots.txt"] = Page(
        "User-agent: *\nCrawl-delay: 600\n", entetes={"Content-Type": "text/plain"}
    )
    _lire_les_sites(tmp_path, horloge, reseau, sources)

    issues = _passer(tmp_path, horloge, reseau, sources, heure=T0 + M30, issues=IssuesFactices())

    assert "site-5643" not in _lire(tmp_path, "etat-sources.json")["sources"]
    assert _imports_i_web(issues) == [
        ("plateforme_touchee", "import-conseils", "i-web", [("site-5643", "aucun import réussi")])
    ]


def test_deux_sondes_en_echec_de_la_machine_ouvrent_la_panne_et_son_retour_la_ferme(tmp_path, horloge, github):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    _sans_marqueur(reseau)
    for heure in (J1, J1 + H3):
        _lire_les_sites(tmp_path, horloge, reseau, heure=heure)
        _passer_github(tmp_path, horloge, reseau, github, heure + M30)
    (issue,) = _issues(github, "panne-source")
    assert issue["title"] == "Panne : i-web"
    assert "Site de Préverenges" in issue["body"]

    _repare(reseau, LISTE)
    _lire_les_sites(tmp_path, horloge, reseau, heure=J1 + 2 * H3)
    _passer_github(tmp_path, horloge, reseau, github, J1 + 2 * H3 + M30)
    assert issue["state"] == "closed"
