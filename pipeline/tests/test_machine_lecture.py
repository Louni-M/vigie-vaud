"""Une lecture de la machine de lecture (ADR 0023), observée par les fichiers qu'elle écrit dans le dépôt de données et
par les requêtes que reçoivent les sites. Les dépôts d'avant la bascule sont faits par un vrai passage du cron
(`_passer`). Le transport ne sert que les sites : une requête vers une API fait échouer le test.

Ni git ni systemd ne sont prouvés ici : voir `test_machine_git.py` et `test_machine_unites.py`.
"""

import json
from datetime import timedelta
from itertools import pairwise

import pytest
from faux_openparldata import HorlogeFactice
from faux_sites import REFUS, Page
from passage_sites import (
    BLONAY,
    PREVERENGES,
    SOURCES,
    T0,
    _lire,
    _lire_les_sites,
    _passer,
    _preverenges,
    _seance_fabriquee,
)
from test_rattrapage_cible import FEVRIER
from test_rattrapage_cible import _reseau as _reseau_du_rattrapage
from test_rattrapage_cible import _sources as _sources_du_rattrapage
from test_regles_du_robot import SOURCES_MEME_24, _meme_24, _soixante_seances_de_plus
from test_retraits import CLE, _retirer
from test_sondes_sites import _deux_communes, _sans_marqueur

from machine_lecture import LectureAbandonnee
from retraits import empreinte

J1 = T0 + timedelta(days=1)  # 7 h 17 à Lausanne, le lendemain
H3 = timedelta(hours=3)
LISTE = f"{PREVERENGES}/sitzung"
LISTE_BLONAY = f"{BLONAY}/seances"
ANLASS = f"{PREVERENGES}/_rte/anlass/6987193"  # la page de la Séance du 18 juin, dans la fenêtre
SEANCE = "5643/2026-06-18"
FICHIER_SEANCE = "conseils/5643/seances/2026-06-18.json"

# Un nom que le masquage ne voit pas (ni civilité ni mot déclencheur).
NOMME = "Préavis 7/2026 - Vente de la parcelle 412 à Jeanne Rochat"
CORRIGE = "Préavis 7/2026 - Vente de la parcelle 412 à [particulier]"


@pytest.fixture
def horloge():
    return HorlogeFactice(T0)


@pytest.fixture(autouse=True)
def sans_cle(monkeypatch):
    monkeypatch.delenv("RETRAITS_CLE", raising=False)


def _fichiers(depot):
    """Le contenu de chaque fichier du dépôt de données, par chemin."""
    return {p.relative_to(depot).as_posix(): p.read_bytes() for p in depot.rglob("*") if p.is_file()}


def _changes(depot, avant):
    apres = _fichiers(depot)
    return {chemin for chemin in avant.keys() | apres.keys() if avant.get(chemin) != apres.get(chemin)}


def test_la_premiere_lecture_importe_la_commune_due_et_reprend_ce_que_le_cron_savait(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _passer(tmp_path, horloge, reseau)
    cron = _lire(tmp_path, "conseils/import.json")
    avant = _fichiers(tmp_path)
    reseau.pages[ANLASS] = _seance_fabriquee("7100001", "Procès-verbal corrigé")
    reseau.journal.clear()

    _lire_les_sites(tmp_path, horloge, reseau, heure=J1)

    assert {r.user_agent.split(" ")[0] for r in reseau.journal} == {"VigieVaud-sonde", "VigieVaud-import"}
    assert _lire(tmp_path, FICHIER_SEANCE)["documents"][-1]["titre"] == "Procès-verbal corrigé"
    etat = _lire(tmp_path, "etat-sites.json")
    assert etat["derniere_lecture"] == etat["genere"] == "2026-10-24T05:17:00Z"
    assert set(etat["conseils"]) == {"5643"} and etat["conseils"]["5643"] > "2026-10-24T05:17:00Z"
    assert etat["premiers"] == cron["premiers"] == {"5643": cron["conseils"]["5643"]}
    assert etat["sources"]["site-5643"]["depuis"] == "2026-10-23T05:17:05Z"  # depuis la sonde du cron
    # Les fichiers du cron (états, dates, fichiers de lecture, schéma, OpenParlData) ne bougent pas.
    assert _changes(tmp_path, avant) == {"etat-sites.json", FICHIER_SEANCE}


def test_une_seconde_lecture_du_jour_ne_relit_rien_et_note_qu_elle_a_abouti(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    avant, dates = _fichiers(tmp_path), _lire(tmp_path, "etat-sites.json")["conseils"]
    reseau.journal.clear()

    _lire_les_sites(tmp_path, horloge, reseau, heure=T0 + H3)

    assert reseau.journal == []
    assert _changes(tmp_path, avant) == {"etat-sites.json"}
    etat = _lire(tmp_path, "etat-sites.json")
    assert (etat["derniere_lecture"], etat["conseils"]) == ("2026-10-23T08:17:00Z", dates)


def test_une_commune_qui_ne_repond_pas_n_empeche_pas_les_autres_et_suit_les_regles_de_panne(tmp_path, horloge):
    reseau, sources = _deux_communes(horloge)
    _sans_marqueur(reseau)

    _lire_les_sites(tmp_path, horloge, reseau, sources)

    etat = _lire(tmp_path, "etat-sites.json")
    assert set(etat["conseils"]) == {"5892"}
    assert (etat["sources"]["site-5643"]["etat"], etat["sources"]["site-5643"]["echecs_consecutifs"]) == ("disponible", 1)

    reseau.journal.clear()
    _lire_les_sites(tmp_path, horloge, reseau, sources, heure=T0 + H3)

    assert all(r.url.startswith(PREVERENGES) for r in reseau.journal)  # Blonay, déjà importée, n'est pas relue
    apres = _lire(tmp_path, "etat-sites.json")
    assert apres["sources"]["site-5643"]["etat"] == "en_panne"
    assert apres["conseils"] == etat["conseils"]


def test_une_lecture_ou_tout_echoue_va_au_bout_une_fois_la_bascule_faite(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    dates = _lire(tmp_path, "etat-sites.json")["conseils"]
    reseau.pages[LISTE] = REFUS

    _lire_les_sites(tmp_path, horloge, reseau, heure=J1)

    etat = _lire(tmp_path, "etat-sites.json")
    assert (etat["derniere_lecture"], etat["conseils"]) == ("2026-10-24T05:17:00Z", dates)
    assert list(etat["reseaux"]) == ["195.65.10.0/24"]


def test_une_premiere_lecture_sans_aucune_commune_importee_n_ecrit_rien(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _passer(tmp_path, horloge, reseau)
    avant = _fichiers(tmp_path)
    reseau.pages[LISTE] = REFUS

    with pytest.raises(LectureAbandonnee, match="le cron continue de lire les sites"):
        _lire_les_sites(tmp_path, horloge, reseau, heure=J1)

    assert _changes(tmp_path, avant) == set()


def test_deux_communes_d_un_meme_24_s_attendent_et_le_plafond_tient(tmp_path, horloge, capsys):
    reseau = _meme_24(horloge)
    _soixante_seances_de_plus(reseau)

    _lire_les_sites(tmp_path, horloge, reseau, SOURCES_MEME_24)

    heures = reseau.heures()
    assert min(b - a for a, b in pairwise(heures)) >= timedelta(seconds=5)
    assert sum(r.url.startswith(PREVERENGES) for r in reseau.journal) == 60
    assert "Import en échec : Conseil communal de Préverenges" in capsys.readouterr().err
    assert set(_lire(tmp_path, "etat-sites.json")["conseils"]) == {"5892"}


def test_un_reseau_bloque_est_teste_par_une_seule_sonde_a_la_lecture_suivante(tmp_path, horloge):
    reseau = _meme_24(horloge)
    _lire_les_sites(tmp_path, horloge, reseau, SOURCES_MEME_24)
    reseau.pages[LISTE] = Page("", statut=429)
    _lire_les_sites(tmp_path, horloge, reseau, SOURCES_MEME_24, heure=J1)
    assert list(_lire(tmp_path, "etat-sites.json")["reseaux"]) == ["195.65.10.0/24"]
    reseau.journal.clear()

    _lire_les_sites(tmp_path, horloge, reseau, SOURCES_MEME_24, heure=J1 + H3)

    assert [r.url for r in reseau.journal] == [f"{PREVERENGES}/robots.txt", LISTE]


def test_un_etat_illisible_repart_de_ce_que_le_cron_a_fusionne(tmp_path, horloge):
    reseau = _meme_24(horloge)
    _passer(tmp_path, horloge, reseau, SOURCES_MEME_24)
    etat_du_cron = _lire(tmp_path, "etat-sources.json")
    bloque = {"203.0.113.0/24": {"depuis": "2026-10-23T05:17:05Z", "jusqu_a": "2026-10-25T05:17:05Z", "motif": "HTTP 503"}}
    (tmp_path / "etat-sources.json").write_text(json.dumps(etat_du_cron | {"reseaux": bloque}), encoding="utf-8")
    (tmp_path / "etat-sites.json").write_text("{", encoding="utf-8")
    reseau.journal.clear()

    # Toutes les communes sont déjà importées ce jour : la bascule étant faite, le fichier est réécrit sans import.
    _lire_les_sites(tmp_path, horloge, reseau, SOURCES_MEME_24, heure=T0 + H3)

    assert reseau.journal == []
    etat, dates = _lire(tmp_path, "etat-sites.json"), _lire(tmp_path, "conseils/import.json")
    assert etat["conseils"] == {c: dates["conseils"][c] for c in ("5643", "5892")}
    assert etat["premiers"] == dates["premiers"]
    assert etat["reseaux"] == bloque


def test_une_erreur_imprevue_a_l_import_garde_les_dates_et_publie_l_etat_des_sondes(tmp_path, horloge, capsys):
    reseau = _preverenges(horloge)
    _lire_les_sites(tmp_path, horloge, reseau)
    avant = _lire(tmp_path, "etat-sites.json")
    (tmp_path / FICHIER_SEANCE).write_text("{", encoding="utf-8")

    _lire_les_sites(tmp_path, horloge, reseau, heure=J1)

    apres = _lire(tmp_path, "etat-sites.json")
    assert apres["conseils"] == avant["conseils"]
    assert apres["derniere_lecture"] == "2026-10-24T05:17:00Z"
    assert apres["sources"]["site-5643"]["derniere_sonde"] > "2026-10-24"
    sortie = capsys.readouterr().err
    assert "Import des sites en échec" in sortie and "Traceback" in sortie


# --- Retraits (ADR 0007 et 0023) ---------------------------------------------------------------------------------


def _avec_points(reseau, *titres):
    points = [(f"{i}", titre) for i, titre in enumerate(titres, start=1)]
    reseau.pages[ANLASS] = _seance_fabriquee("7100001", "Procès-verbal", points)


def _titres(depot):
    return [p["titre"] for p in _lire(depot, FICHIER_SEANCE)["ordre_du_jour"]]


def _retrait(cle=CLE, **champs):
    return {
        "element": SEANCE,
        "cible": "point:2",
        "empreinte": empreinte(NOMME, cle.encode("utf-8")),
        "texte": CORRIGE,
        "date": "2026-10-23",
    } | champs


def test_un_retrait_a_empreinte_suit_son_point_quand_la_source_en_insere_un(tmp_path, horloge, monkeypatch):
    monkeypatch.setenv("RETRAITS_CLE", CLE)
    reseau = _preverenges(horloge)
    _avec_points(reseau, "Appel", "Communications", NOMME)
    _retirer(tmp_path, _retrait())

    _lire_les_sites(tmp_path, horloge, reseau)

    assert _titres(tmp_path) == ["Appel", "Communications", CORRIGE]


def test_un_retrait_sans_empreinte_corrige_la_seance_lue_sans_la_cle(tmp_path, horloge):
    reseau = _preverenges(horloge)
    _avec_points(reseau, "Appel", NOMME)
    sans_empreinte = {c: v for c, v in _retrait().items() if c != "empreinte"}
    _retirer(tmp_path, sans_empreinte)

    _lire_les_sites(tmp_path, horloge, reseau)

    assert _titres(tmp_path) == ["Appel", CORRIGE]


@pytest.mark.parametrize("cle", [None, "une-autre-cle-de-test-0123456789abcdef0123456789"], ids=["absente", "fausse"])
def test_sans_la_bonne_cle_la_commune_du_retrait_echoue_sans_rien_ecrire_et_les_autres_sont_importees(
    tmp_path, horloge, monkeypatch, capsys, cle
):
    reseau, sources = _deux_communes(horloge)
    _avec_points(reseau, "Appel", NOMME)
    _retirer(tmp_path, _retrait())
    if cle:
        monkeypatch.setenv("RETRAITS_CLE", cle)

    _lire_les_sites(tmp_path, horloge, reseau, sources)

    assert set(_lire(tmp_path, "etat-sites.json")["conseils"]) == {"5892"}
    assert not (tmp_path / "conseils/5643").exists()
    sortie = capsys.readouterr()
    assert f"retrait non appliqué à {SEANCE}, « point:2 »" in sortie.err
    assert "Traceback" not in sortie.err
    assert "Rochat" not in sortie.out + sortie.err and CORRIGE not in sortie.out + sortie.err


@pytest.mark.parametrize("cause", ["clé fausse", "titre changé par la source"])
def test_un_autre_point_deja_au_texte_corrige_ne_cache_pas_un_retrait_sans_effet(tmp_path, horloge, monkeypatch, cause):
    """Le masquage produit lui-même des titres identiques (« Demande de naturalisation de [particulier] »)."""
    monkeypatch.setenv("RETRAITS_CLE", CLE if cause == "titre changé par la source" else f"autre-{CLE}")
    reseau, sources = _deux_communes(horloge)
    _avec_points(reseau, CORRIGE, NOMME if cause == "clé fausse" else f"{NOMME} (suite)")
    _retirer(tmp_path, _retrait())

    _lire_les_sites(tmp_path, horloge, reseau, sources)

    assert set(_lire(tmp_path, "etat-sites.json")["conseils"]) == {"5892"}
    assert not (tmp_path / "conseils/5643").exists()


def test_deux_retraits_au_meme_texte_n_empechent_pas_la_lecture(tmp_path, horloge, monkeypatch, capsys):
    monkeypatch.setenv("RETRAITS_CLE", CLE)
    autre = NOMME.replace("Rochat", "Favre")
    reseau = _preverenges(horloge)
    _avec_points(reseau, "Appel", NOMME, autre)
    _retirer(tmp_path, _retrait(), _retrait() | {"cible": "point:3", "empreinte": empreinte(autre, CLE.encode())})

    _lire_les_sites(tmp_path, horloge, reseau)

    assert _titres(tmp_path) == ["Appel", CORRIGE, CORRIGE]
    assert f"Texte corrigé à rendre distinct : {SEANCE}, cible « point:3 »" in capsys.readouterr().err


def test_un_retrait_sur_un_element_non_relu_est_laisse_au_cron(tmp_path, horloge, monkeypatch):
    monkeypatch.setenv("RETRAITS_CLE", CLE)
    reseau = _preverenges(horloge)
    _avec_points(reseau, "Appel", NOMME)
    _lire_les_sites(tmp_path, horloge, reseau)
    _retirer(tmp_path, _retrait())

    _lire_les_sites(tmp_path, horloge, reseau, heure=T0 + H3)  # la commune n'est pas due

    assert _titres(tmp_path) == ["Appel", NOMME]


@pytest.mark.parametrize("cause", ["retraits.json invalide", "clé trop courte"])
def test_des_retraits_inutilisables_arretent_la_lecture_avant_toute_requete(tmp_path, horloge, monkeypatch, cause):
    if cause == "clé trop courte":
        monkeypatch.setenv("RETRAITS_CLE", "courte")
    else:
        (tmp_path / "retraits.json").write_text('[{"element": "5643/2026-06-18"}]', encoding="utf-8")
    reseau, avant = _preverenges(horloge), _fichiers(tmp_path)

    with pytest.raises(ValueError):
        _lire_les_sites(tmp_path, horloge, reseau)

    assert (reseau.journal, _changes(tmp_path, avant)) == ([], set())


# --- Rattrapage ciblé (ADR 0010) ---------------------------------------------------------------------------------


def test_le_rattrapage_relit_tout_le_site_des_seules_communes_visees(tmp_path, horloge):
    reseau, sources = _reseau_du_rattrapage(horloge), _sources_du_rattrapage()
    _lire_les_sites(tmp_path, horloge, reseau, sources)
    avant = _lire(tmp_path, "etat-sites.json")
    assert not (tmp_path / "conseils/5643/seances/2026-02-05.json").exists()
    reseau.journal.clear()

    _lire_les_sites(tmp_path, horloge, reseau, sources, heure=T0 + H3, rattrapage_cible="5643")

    assert {r.url.split("/")[2] for r in reseau.journal} == {"www.preverenges.ch"}
    assert FEVRIER in [r.url for r in reseau.journal]
    assert _lire(tmp_path, "conseils/5643/seances/2026-02-05.json")["documents"]
    apres = _lire(tmp_path, "etat-sites.json")
    assert set(apres["rattrapages"]) == {"5643"}
    assert apres["derniere_lecture"] == avant["derniere_lecture"]
    assert apres["conseils"]["5892"] == avant["conseils"]["5892"]
    assert apres["sources"]["site-5892"] == avant["sources"]["site-5892"]


@pytest.mark.parametrize("contenu", [None, "{"], ids=["absent", "illisible"])
def test_un_rattrapage_sans_etat_des_sites_est_refuse_sans_requete(tmp_path, horloge, contenu):
    if contenu:
        (tmp_path / "etat-sites.json").write_text(contenu, encoding="utf-8")
    reseau, avant = _preverenges(horloge), _fichiers(tmp_path)

    with pytest.raises(LectureAbandonnee, match="Lancer d'abord une lecture ordinaire"):
        _lire_les_sites(tmp_path, horloge, reseau, rattrapage_cible="i-web")

    assert (reseau.journal, _changes(tmp_path, avant)) == ([], set())


def test_une_cible_inconnue_est_refusee_sans_requete(tmp_path, horloge):
    reseau = _preverenges(horloge)

    with pytest.raises(ValueError, match="n'est ni une plateforme ni le n° OFS"):
        _lire_les_sites(tmp_path, horloge, reseau, SOURCES, rattrapage_cible="5586")

    assert reseau.journal == []
