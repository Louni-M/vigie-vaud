"""Incidents (ADR 0021) : lecture du flux de la police cantonale, avis de disparition écartés, masquage, rattachement
par le titre, fenêtre de 90 jours, écriture de `incidents.json`."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest

from incidents import (
    FENETRE,
    FICHIER_INCIDENTS,
    FLUX,
    Communique,
    FluxIllisible,
    est_avis_de_disparition,
    importer,
    importer_les_incidents,
    lire_archive,
    lire_flux,
)
from schema import Correction, FichierIncidents, Retrait

ECHANTILLON = Path(__file__).parent / "echantillon-polcant" / "flux.xml"
MAINTENANT = datetime(2026, 12, 11, 9, 0, tzinfo=UTC)

# Le jeu annoté : pour chacun des 30 communiqués du flux relevé le 11 décembre 2026, les communes que son titre
# nomme, lues à la main. « Les Plans-sur-Bex » est un hameau de Bex, pas une commune : limite connue (ADR 0021).
ATTENDU = {
    "news-26881": [],  # supporters fribourgeois
    "news-26871": [5707],  # Chavannes-de-Bogis, pas une autre Chavannes
    "news-26868": [],  # campagne de prévention
    "news-26860": [5611],  # Savigny, « sur la route de Lutry » n'est pas Lutry
    "news-26842": [5586],  # Ville de Lausanne
    "news-26834": [],
    "news-26829": [],  # « dans le canton »
    "news-26823": [5586],
    "news-26822": [5822],  # Payerne
    "news-26793": [5678],  # Moudon
    "news-26777": [5607],  # Puidoux
    "news-26771": [],  # autoroutes
    "news-26762": [],
    "news-26750": [],  # « dans le canton de Vaud »
    "news-26749": [5402],  # Bex ; « valaisanne » n'est pas une commune
    "news-26725": [],
    "news-26724": [],  # « lausannois » n'est pas Lausanne
    "news-26723": [],  # « La Côte » est une région
    "news-26718": [],
    "news-26717": [5712],  # Coppet
    "news-26711": [5586],  # Lausanne Marathon
    "news-26706": [5586],  # prison du Bois-Mermet de Lausanne
    "news-26705": [],
    "news-26701": [],  # Les Plans-sur-Bex : hameau, limite connue
    "news-26697": [5482],  # Eclépens
    "news-26696": [5401],  # Aigle
    "news-26693": [5492],  # Montricher
    "news-26677": [5938],  # Yverdon-les-Bains
    "news-26674": [5610],  # Saint-Saphorin (Lavaux)
}
DISPARITION = "news-26858"


def flux(*elements: str) -> bytes:
    return (
        "<rss version='2.0'><channel><title>t</title>"
        + "".join(elements)
        + "</channel></rss>"
    ).encode()


def element(
    id_: str,
    titre: str,
    date: str = "Mon, 07 Dec 2026 17:14:30 +0100",
    lien: str | None = None,
    description: str = "texte",
) -> str:
    lien = lien or f"https://www.vd.ch/actualites/actualite/news/{id_}-x"
    return (
        f"<item><guid isPermaLink='false'>{id_}</guid><pubDate>{date}</pubDate><title>{titre}</title>"
        f"<link>{lien}</link><description>{description}</description></item>"
    )


def communique(
    id_: str, titre: str, jours: float = 1, lien: str | None = None
) -> Communique:
    return Communique(
        id=id_,
        titre=titre,
        date=MAINTENANT - timedelta(days=jours),
        lien=lien or f"https://www.vd.ch/actualites/actualite/news/{id_}-x",
    )


# --- Lecture du flux -------------------------------------------------------------------------------------------


def test_le_flux_releve_donne_30_communiques_lisibles():
    lecture = lire_flux(ECHANTILLON.read_bytes())
    assert len(lecture.communiques) == 30 and lecture.illisibles == 0
    premier = lecture.communiques[0]
    assert premier.id == "news-26881"
    assert premier.date == datetime(2026, 12, 11, 8, 6, 26, tzinfo=UTC)
    assert premier.lien.startswith("https://www.vd.ch/actualites/actualite/news/26881-")


@pytest.mark.parametrize(
    "contenu", [b"pas du xml", b"<html><body>404</body></html>", b""]
)
def test_un_flux_illisible_ou_sans_canal_leve(contenu):
    with pytest.raises(FluxIllisible):
        lire_flux(contenu)


def test_un_element_sans_guid_titre_date_ou_lien_est_compte_pas_lu():
    lecture = lire_flux(
        flux(
            element("news-1", "Accident à Payerne"),
            element("", "Sans guid"),
            element("news-2", ""),
            element("news-3", "Date fausse", date="hier soir"),
            element("news-4", "Lien faux", lien="javascript:alert(1)"),
            element("news 5", "Guid avec espace"),
        )
    )
    assert [c.id for c in lecture.communiques] == ["news-1"]
    assert lecture.illisibles == 5


# --- Rattachement par le titre : le jeu annoté -----------------------------------------------------------------


def test_le_jeu_annote_aucune_commune_fausse_aucune_manquee():
    lecture = lire_flux(ECHANTILLON.read_bytes())
    incidents = {i.id: i for i in importer({}, lecture.communiques, MAINTENANT)}
    assert set(incidents) == set(ATTENDU)
    trouve = {id_: i.communes for id_, i in incidents.items()}
    assert trouve == ATTENDU


# --- Avis de disparition : jamais écrits -----------------------------------------------------------------------


def test_l_avis_de_disparition_du_flux_releve_n_est_pas_garde():
    lecture = lire_flux(ECHANTILLON.read_bytes())
    assert any(c.id == DISPARITION for c in lecture.communiques)
    assert DISPARITION not in {
        i.id for i in importer({}, lecture.communiques, MAINTENANT)
    }


@pytest.mark.parametrize(
    ("titre", "lien"),
    [
        (
            "APPEL A TEMOIN",
            "https://www.vd.ch/actualites/actualite/news/26858-avis-de-disparition",
        ),
        ("Disparition de Paul Exemple, 15 ans", None),
        ("Jeune femme disparue à Payerne", None),
        ("Personne disparue depuis lundi", None),
        ("Avis de recherche : Paul Exemple", None),
        ("Personne recherchée à Moudon", None),
        ("DISPARITION INQUIÉTANTE", None),
        (
            "Appel à témoins",
            "https://www.vd.ch/actualites/actualite/news/1-recherche-de-personne",
        ),
    ],
)
def test_un_avis_de_disparition_ou_de_recherche_est_reconnu(titre, lien):
    assert est_avis_de_disparition(
        titre, lien or "https://www.vd.ch/actualites/actualite/news/1-x"
    )


@pytest.mark.parametrize(
    "titre",
    [
        "Accident de la circulation à Payerne – Appel à témoins",
        "Cambriolages sur La Côte : 5 suspects interpellés",
        "Accident mortel de la circulation à Aigle",
    ],
)
def test_un_appel_a_temoins_d_accident_reste_un_incident(titre):
    assert not est_avis_de_disparition(
        titre, "https://www.vd.ch/actualites/actualite/news/1-accident"
    )


def test_un_avis_de_disparition_n_entre_jamais_et_sort_de_l_archive():
    archive = {
        i.id: i
        for i in importer({}, [communique("news-9", "Accident à Payerne")], MAINTENANT)
    }
    # Le même guid devient un avis (titre changé par la source) : il sort de l'archive.
    apres = importer(
        archive, [communique("news-9", "Disparition de Paul Exemple")], MAINTENANT
    )
    assert apres == []
    # Un avis déjà dans l'archive (écrit par une version antérieure) en sort aussi, même absent du flux.
    vieil_avis = importer({}, [communique("news-8", "Accident à Payerne")], MAINTENANT)[
        0
    ]
    vieil_avis = vieil_avis.model_copy(update={"titre": "Disparition de Paul Exemple"})
    assert importer({"news-8": vieil_avis}, [], MAINTENANT) == []


# --- Masquage, texte jamais gardé ------------------------------------------------------------------------------


def test_le_titre_est_masque_et_rattache_apres_masquage():
    [i] = importer(
        {},
        [communique("news-1", "Accident à Payerne : M. Paul Exemple blessé")],
        MAINTENANT,
    )
    assert "Exemple" not in i.titre and "[particulier]" in i.titre
    assert i.communes == [5822]


def test_le_texte_du_communique_n_est_jamais_ecrit(tmp_path):
    contenu = flux(
        element("news-1", "Accident à Payerne", description="SECRET-DU-COMMUNIQUE")
    )
    client = httpx.Client(
        transport=httpx.MockTransport(lambda r: httpx.Response(200, content=contenu))
    )
    importer_les_incidents(tmp_path, client, MAINTENANT)
    ecrit = (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8")
    assert "SECRET" not in ecrit and "Payerne" in ecrit


# --- Fenêtre de 90 jours, ordre, doublons ----------------------------------------------------------------------


def test_la_fenetre_garde_90_jours_et_rien_de_plus_vieux():
    dedans, limite, dehors = (
        communique("a", "A", 10),
        communique("b", "B", FENETRE.days),
        communique("c", "C", 91),
    )
    garde = importer({}, [dedans, limite, dehors], MAINTENANT)
    assert [i.id for i in garde] == ["a", "b"]
    # Le passage suivant, 2 jours plus tard : « b » sort, même absent du flux.
    archive = {i.id: i for i in garde}
    assert [i.id for i in importer(archive, [], MAINTENANT + timedelta(days=2))] == [
        "a"
    ]


def test_ce_qui_sort_du_flux_reste_dans_l_archive_tant_qu_il_est_dans_la_fenetre():
    archive = {
        i.id: i
        for i in importer({}, [communique("vieux", "Accident à Aigle", 40)], MAINTENANT)
    }
    garde = importer(archive, [communique("neuf", "Accident à Payerne", 1)], MAINTENANT)
    assert [i.id for i in garde] == ["neuf", "vieux"]


def test_un_communique_relu_remplace_l_incident_du_meme_guid():
    archive = {
        i.id: i for i in importer({}, [communique("x", "Accident à Aigle")], MAINTENANT)
    }
    [i] = importer(archive, [communique("x", "Accident mortel à Aigle")], MAINTENANT)
    assert i.titre == "Accident mortel à Aigle"


# --- Le passage : écriture, échecs, idempotence ----------------------------------------------------------------


def client_qui_rend(reponse: httpx.Response | Exception) -> httpx.Client:
    def repondre(requete: httpx.Request) -> httpx.Response:
        assert str(requete.url) == FLUX
        assert "VigieVaud" in requete.headers["User-Agent"]
        if isinstance(reponse, Exception):
            raise reponse
        return reponse

    return httpx.Client(transport=httpx.MockTransport(repondre))


def test_le_passage_ecrit_incidents_json_puis_ne_reecrit_rien_au_meme_flux(tmp_path):
    client = client_qui_rend(httpx.Response(200, content=ECHANTILLON.read_bytes()))
    bilan = importer_les_incidents(tmp_path, client, MAINTENANT)
    assert (
        bilan.motif is None
        and bilan.ecrit
        and bilan.incidents == 29
        and bilan.rattaches == 16
    )
    fichier = FichierIncidents.model_validate_json(
        (tmp_path / FICHIER_INCIDENTS).read_bytes()
    )
    assert fichier.version == 1 and fichier.genere == MAINTENANT
    assert [i.date for i in fichier.incidents] == sorted(
        (i.date for i in fichier.incidents), reverse=True
    )
    avant = (tmp_path / FICHIER_INCIDENTS).read_bytes()
    encore = importer_les_incidents(tmp_path, client, MAINTENANT + timedelta(hours=3))
    assert encore.motif is None and not encore.ecrit
    assert (tmp_path / FICHIER_INCIDENTS).read_bytes() == avant


@pytest.mark.parametrize(
    ("reponse", "motif"),
    [
        (httpx.Response(503), "HTTP 503"),
        (httpx.Response(200, content=b"<html>maintenance</html>"), "canal absent"),
        (httpx.Response(200, content=b"pas du xml"), "flux illisible"),
        (httpx.Response(200, content=flux()), "flux vide"),
        (httpx.ReadTimeout("lent"), "délai dépassé"),
        (httpx.ConnectError("refus"), "connexion impossible"),
    ],
)
def test_un_echec_ne_touche_pas_au_fichier(tmp_path, reponse, motif):
    (tmp_path / FICHIER_INCIDENTS).write_text("existant", encoding="utf-8")
    bilan = importer_les_incidents(tmp_path, client_qui_rend(reponse), MAINTENANT)
    assert bilan.motif == motif and not bilan.ecrit
    assert (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8") == "existant"


def test_une_archive_illisible_repart_de_zero(tmp_path):
    (tmp_path / FICHIER_INCIDENTS).write_text(
        json.dumps({"version": 2, "incidents": []}), encoding="utf-8"
    )
    assert lire_archive(tmp_path) == {}


# --- Retraits et corrections (ADR 0007, ADR 0016) : sous la clé `polcant/<guid>` ---------------------------------


def ecrire_json(depot: Path, nom: str, contenu: object) -> None:
    (depot / nom).write_text(json.dumps(contenu, ensure_ascii=False), encoding="utf-8")


RETRAIT_PAYERNE = {
    "element": "polcant/news-26822",
    "cible": "titre",
    "texte": "Accident de la circulation dans la Broye",
    "date": "2026-12-11",
}


def test_un_retrait_remplace_le_titre_et_tient_quand_le_flux_redonne_l_original(
    tmp_path,
):
    ecrire_json(tmp_path, "retraits.json", [RETRAIT_PAYERNE])
    client = client_qui_rend(httpx.Response(200, content=ECHANTILLON.read_bytes()))
    for heure in (
        0,
        3,
    ):  # le communiqué reste dans le flux : chaque passage relit son titre d'origine
        bilan = importer_les_incidents(
            tmp_path, client, MAINTENANT + timedelta(hours=heure)
        )
        assert bilan.motif is None
        texte = (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8")
        assert "Accident de la circulation à Payerne" not in texte
        incidents = {
            i.id: i for i in FichierIncidents.model_validate_json(texte).incidents
        }
        assert (
            incidents["news-26822"].titre == "Accident de la circulation dans la Broye"
        )
        # Rattaché d'après le titre corrigé, qui ne nomme plus Payerne.
        assert incidents["news-26822"].communes == []


def test_un_retrait_vaut_aussi_pour_un_incident_sorti_du_flux():
    [ancien] = importer({}, [communique("news-1", "Bagarre à Aigle")], MAINTENANT)
    retraits = {
        "polcant/news-1": [
            Retrait.model_validate(
                {
                    **RETRAIT_PAYERNE,
                    "element": "polcant/news-1",
                    "texte": "Bagarre à Aigle (titre corrigé)",
                }
            )
        ]
    }
    [i] = importer({"news-1": ancien}, [], MAINTENANT, retraits=retraits)
    assert i.titre == "Bagarre à Aigle (titre corrigé)" and i.communes == [5401]


def test_le_texte_d_un_retrait_est_masque_comme_un_titre():
    retrait = Retrait.model_validate(
        {
            **RETRAIT_PAYERNE,
            "element": "polcant/x",
            "texte": "Bagarre : M. Jean Dupont interpellé",
        }
    )
    [i] = importer(
        {}, [communique("x", "Bagarre")], MAINTENANT, retraits={"polcant/x": [retrait]}
    )
    assert "Dupont" not in i.titre


def test_un_retrait_d_une_autre_cible_est_sans_effet_et_signale(capsys):
    retrait = Retrait.model_validate(
        {**RETRAIT_PAYERNE, "element": "polcant/x", "cible": "nom"}
    )
    [i] = importer(
        {},
        [communique("x", "Accident à Aigle")],
        MAINTENANT,
        retraits={"polcant/x": [retrait]},
    )
    assert i.titre == "Accident à Aigle"
    assert "Retrait sans effet : polcant/x" in capsys.readouterr().err


def test_une_correction_retire_et_ajoute_des_communes_puis_se_defait():
    plans = communique(
        "news-26701", "Accident de la circulation aux Plans-sur-Bex et à Aigle"
    )
    correction = Correction(
        objet="polcant/news-26701",
        ajouter=[5402, 5402],
        retirer=[5401],
        note="hameau de Bex",
    )
    [i] = importer(
        {}, [plans], MAINTENANT, corrections={"polcant/news-26701": correction}
    )
    assert i.communes == [5402]
    # La correction retirée du fichier : l'Incident déjà gardé reprend les communes de son titre.
    [j] = importer({i.id: i}, [], MAINTENANT)
    assert j.communes == [5401]


def test_une_cle_d_un_autre_incident_ne_change_rien():
    correction = Correction(objet="polcant/autre", ajouter=[5402], note="n")
    [i] = importer(
        {},
        [communique("x", "Accident à Aigle")],
        MAINTENANT,
        corrections={"polcant/autre": correction},
    )
    assert i.communes == [5401]


@pytest.mark.parametrize("nom", ["retraits.json", "corrections.json"])
def test_un_fichier_de_retraits_ou_de_corrections_invalide_ne_touche_a_rien(
    tmp_path, nom
):
    (tmp_path / FICHIER_INCIDENTS).write_text("existant", encoding="utf-8")
    ecrire_json(tmp_path, nom, [{"element": "pas une clé"}])
    bilan = importer_les_incidents(
        tmp_path,
        client_qui_rend(httpx.Response(200, content=ECHANTILLON.read_bytes())),
        MAINTENANT,
    )
    assert bilan.motif == f"{nom} invalide" and not bilan.ecrit
    assert (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8") == "existant"
