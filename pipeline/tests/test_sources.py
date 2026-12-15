"""Déclaration des sources (`sources.json`), lue par le cron à travers le schéma commun."""

import json
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

import pytest
from cas_partages import cas_partages
from pydantic import ValidationError

from schema import Conseil, lire_sources, niveau_de, nom_du_conseil

RACINE = Path(__file__).resolve().parents[2]


def test_sources_json_declare_les_sources_de_j0_la_dgmr_les_trains_la_meteo_les_incidents_et_les_trois_conseils():
    fichier = lire_sources(RACINE / "sources.json")

    # Les sources communales (`site-<n° OFS>`, bloc `site`) suivent : voir `test_declarations_sources.py`.
    assert [s.id for s in fichier.sources if s.site is None] == [
        "camac-permis",
        "dgmr-restrictions",
        "transport-departs",
        "open-meteo-prevision",
        "didok-gares",
        "swisstopo-fond",
        "swisstopo-recherche",
        "swisstopo-limites",
        "ucv-annuaire",
        "swisstopo-adresses",
        "swisstopo-lacs",
        "ofs-communes-historique",
        "polcant-incidents",
        "openparldata-vd",
        "openparldata-5586",
        "openparldata-5938",
    ]
    assert all(s.nom_court for s in fichier.sources)


def test_la_camac_la_dgmr_et_les_departs_couvrent_le_canton_et_chaque_conseil_communal_sa_commune():
    fichier = lire_sources(RACINE / "sources.json")

    couvertures = {s.id: s.couverture for s in fichier.sources if s.couverture is not None and s.site is None}
    assert {id: (c.communes, c.mode) for id, c in couvertures.items()} == {
        "camac-permis": ("canton", "api"),
        "dgmr-restrictions": ("canton", "api"),
        "transport-departs": ("canton", "api"),
        "openparldata-5586": ([5586], "api"),
        "openparldata-5938": ([5938], "api"),
    }


def test_les_trois_conseils_passent_par_le_cron_avec_l_attribution_d_openparldata():
    fichier = lire_sources(RACINE / "sources.json")

    conseils = {s.id: s for s in fichier.sources if s.conseil is not None and s.site is None}
    assert {id: (s.nom, s.nom_court) for id, s in conseils.items()} == {
        "openparldata-vd": ("Grand Conseil (OpenParlData)", "Grand Conseil"),
        "openparldata-5586": ("Conseil communal de Lausanne (OpenParlData)", "Conseil de Lausanne"),
        "openparldata-5938": ("Conseil communal d'Yverdon-les-Bains (OpenParlData)", "Conseil d'Yverdon"),
    }
    for s in conseils.values():
        assert s.voie_acces == "cron"
        assert s.fraicheur == "import"
        assert s.attribution.model_dump() == {
            "texte": "Source: OpenParlData.ch",
            "lien": "https://openparldata.ch",
            "licence": "CC BY 4.0",
        }
    assert {id: s.conseil.model_dump(exclude_none=True) for id, s in conseils.items()} == {
        "openparldata-vd": {"body_key": "VD", "donne": ["objets", "seances"], "groupe": 1965},
        "openparldata-5586": {"body_key": "5586", "donne": ["objets", "seances"]},
        # Yverdon ne donne que ses Séances : sa note de niveau renvoie à la page du conseil sur le site de la ville.
        "openparldata-5938": {
            "body_key": "5938",
            "donne": ["seances"],
            "page": "https://www.yverdon-les-bains.ch/vie-politique/conseil-communal",
        },
    }


def test_chaque_conseil_d_openparldata_a_une_sonde_legere_qui_lit_data():
    fichier = lire_sources(RACINE / "sources.json")

    sondes = {s.id: s.sonde for s in fichier.sources if s.conseil is not None and s.site is None}
    assert {id: (str(s.url), s.champs) for id, s in sondes.items()} == {
        "openparldata-vd": (
            "https://api.openparldata.ch/v1/affairs/?body_key=VD&limit=1&fields=id,number,title&client=vigie-vaud",
            ["id", "number", "title"],
        ),
        "openparldata-5586": (
            "https://api.openparldata.ch/v1/affairs/?body_key=5586&limit=1&fields=id,number,title&client=vigie-vaud",
            ["id", "number", "title"],
        ),
        "openparldata-5938": (
            "https://api.openparldata.ch/v1/meetings/?body_key=5938&limit=1&fields=id,begin_date&client=vigie-vaud",
            ["id", "begin_date"],
        ),
    }
    assert all(s.enregistrements == "data" and s.jamais_vide for s in sondes.values())


def test_la_dgmr_est_une_source_direct_du_canton_sans_rediffusion_avec_ses_limites():
    fichier = lire_sources(RACINE / "sources.json")

    (dgmr,) = [s for s in fichier.sources if s.id == "dgmr-restrictions"]
    assert (dgmr.nom, dgmr.nom_court) == ("Restrictions de circulation DGMR (MapServer/596 et 595)", "DGMR")
    assert dgmr.attribution.model_dump() == {
        "texte": "Géodonnées État de Vaud (DGMR)",
        "lien": "https://www.vd.ch/mobilite/loffre-de-mobilite-a-votre-disposition/transports-individuels-motorises-tim/"
        "restrictions-de-circulation-et-travaux",
        "licence": "Norme DCG 8401, sans rediffusion",
    }
    assert (dgmr.voie_acces, dgmr.fraicheur) == ("direct", "requete")
    assert dgmr.limites == "surtout les routes cantonales ; les routes communales n'y figurent pas toujours"


WMS = "https://www.ogc.vd.ch/public/services/OGC/wmsVD/MapServer/WMSServer"


def _demande_wms(couche: str, clause: str, nombre: int = 1) -> dict[str, str]:
    """La demande `GetFeatureInfo` d'une sonde du WMS : un seul pixel sur tout le canton, une seule entité, en GeoJSON
    (champs sous leurs alias dans `properties`), filtrée par une clause sur les noms des champs que le site filtre. Le
    WMS rend une réponse vide quand il refuse la clause : un champ renommé met donc la source en panne."""
    return {
        "SERVICE": "WMS",
        "VERSION": "1.3.0",
        "REQUEST": "GetFeatureInfo",
        "LAYERS": couche,
        "QUERY_LAYERS": couche,
        "STYLES": "",
        "CRS": "CRS:84",
        "BBOX": "5.9,46.1,7.3,47",
        "WIDTH": "1",
        "HEIGHT": "1",
        "I": "0",
        "J": "0",
        "INFO_FORMAT": "application/geo+json",
        "FEATURE_COUNT": str(nombre),
        "layerDefs": json.dumps({couche: clause}, separators=(",", ":"), ensure_ascii=False),
    }


def test_la_sonde_de_la_camac_lit_2000_dossiers_et_leurs_9_champs_sur_le_wms():
    """2000 dossiers, le plafond du WMS : une réponse plus courte dit que le plafond a baissé, et que le site, qui ne
    redécoupe que les réponses de 2000, tronquerait ses listes sans le savoir (ADR 0019)."""
    fichier = lire_sources(RACINE / "sources.json")

    (sonde,) = [s.sonde for s in fichier.sources if s.id == "camac-permis"]
    url = urlsplit(str(sonde.url))
    assert f"{url.scheme}://{url.netloc}{url.path}" == WMS
    assert dict(parse_qsl(url.query, keep_blank_values=True)) == _demande_wms(
        "vd.demande_permis_construire",
        "ETAT IS NOT NULL AND SUBSTRING(DATE_ENQUETE FROM 10 FOR 4) >= '2000' AND NO_CAMAC > 0",
        2000,
    )
    assert sonde.champs == [
        "N° CAMAC",
        "N° FAO",
        "Date enquête",
        "Nature",
        "Description",
        "Décision communale",
        "Date décision",
        "Avis d’enquête",
        "Statut demande",
    ]
    assert (sonde.delai, sonde.enregistrements, sonde.jamais_vide, sonde.au_moins) == (20, "features", True, 2000)


def test_la_sonde_de_la_dgmr_lit_une_restriction_en_cours_et_ses_11_champs_sur_le_wms():
    fichier = lire_sources(RACINE / "sources.json")

    (sonde,) = [s.sonde for s in fichier.sources if s.id == "dgmr-restrictions"]
    url = urlsplit(str(sonde.url))
    assert f"{url.scheme}://{url.netloc}{url.path}" == WMS
    assert dict(parse_qsl(url.query, keep_blank_values=True)) == _demande_wms(
        "vd.circulation_restriction_actuelle", "OBJECTID > 0 AND DATE_DEBUT >= DATE '2000-01-01'"
    )
    assert sonde.champs == [
        "OBJECTID",
        "Nom / Description",
        "Restriction",
        "N° RHRC",
        "Date de début",
        "Date de fin",
        "Heure de début",
        "Heure de fin",
        "Fermeture durant le week-end",
        "Type travaux / manifestation",
        "Remarque",
    ]
    assert (sonde.delai, sonde.enregistrements, sonde.jamais_vide) == (20, "features", True)


def test_seules_la_dgmr_les_departs_et_la_police_declarent_des_limites():
    fichier = lire_sources(RACINE / "sources.json")

    assert [s.id for s in fichier.sources if s.limites is not None] == [
        "dgmr-restrictions",
        "transport-departs",
        "polcant-incidents",
    ]


def test_les_sondes_de_j0_lisent_toujours_features():
    fichier = lire_sources(RACINE / "sources.json")

    assert fichier.sources[0].sonde.enregistrements == "features"


def _source(**modifs):
    source = {
        "id": "exemple",
        "nom": "Exemple",
        "nom_court": "Ex.",
        "attribution": {"texte": "© Exemple", "lien": "https://exemple.ch", "licence": "CC BY 4.0"},
        "voie_acces": "direct",
        "fraicheur": "donnee",
        "couverture": {"communes": [5586, 5938], "mode": "scrape"},
    }
    return source | modifs


_COUVERTE = {"communes": [5555], "mode": "scrape"}


def _non_couverte(**modifs):
    """Une commune d'une plateforme retenue, non couverte : son site (la plateforme seule) et son attribution."""
    return _source(
        id="site-5555",
        voie_acces="cron",
        fraicheur="import",
        attribution={"texte": "Commune d'Exemple", "lien": "https://www.exemple-vd.ch/conseil", "licence": "LDA"},
        couverture={"communes": [5555], "mode": "non_couvert", "raison": "preavis_seuls"},
        site={"plateforme": "i-web"},
    ) | modifs


_PREAVIS = {"projet": "duillier25", "vue": "documentconseil", "noeud": 543, "taille": 60, "tri": "date_extid"}
_PROCES_VERBAUX = _PREAVIS | {"noeud": 720}


def _coreapi(coreapi):
    """Une commune Quicksite couverte, dont la page des Séances est remplie par `coreapi` : une recherche, ou une
    liste."""
    return _non_couverte(
        couverture=_COUVERTE,
        conseil={"body_key": "5555", "donne": ["preavis", "seances"]},
        site={
            "plateforme": "quicksite",
            "variante": "coreapi",
            "seances": "https://www.exemple-vd.ch/N543/preavis-municipaux.html",
            "coreapi": coreapi,
        },
    )


def _ecrire(tmp_path, sources):
    chemin = tmp_path / "sources.json"
    chemin.write_text(json.dumps({"$schema": "./schema/sources.schema.json", "sources": sources}), encoding="utf-8")
    return chemin


def test_une_source_couvrant_une_liste_de_communes_est_lue(tmp_path):
    fichier = lire_sources(_ecrire(tmp_path, [_source()]))

    assert fichier.sources[0].couverture.communes == [5586, 5938]
    assert fichier.sources[0].sonde is None


def test_une_source_sans_couverture_qui_donne_un_conseil_est_lue(tmp_path):
    sans_couverture = {k: v for k, v in _source().items() if k != "couverture"}
    conseil = sans_couverture | {"fraicheur": "import", "conseil": {"body_key": "VD", "donne": ["objets", "seances"]}}

    (source,) = lire_sources(_ecrire(tmp_path, [conseil])).sources

    assert source.couverture is None
    assert source.conseil.groupe is None


@pytest.mark.parametrize(
    "raison", ["preavis_seuls", "rien_en_ligne", "demande_commune", "refus_robots", "nouveau_site", "forme_non_lue"]
)
def test_une_commune_non_couverte_a_sa_raison_et_ni_conseil_ni_sonde(tmp_path, raison):
    declaree = _non_couverte(couverture={"communes": [5555], "mode": "non_couvert", "raison": raison})

    (source,) = lire_sources(_ecrire(tmp_path, [declaree])).sources

    assert (source.couverture.mode, source.couverture.raison) == ("non_couvert", raison)
    assert (source.conseil, source.sonde, source.site.plateforme) == (None, None, "i-web")


@pytest.mark.parametrize(
    ("coreapi", "noeuds"),
    [
        pytest.param(_PREAVIS, [543], id="une recherche"),
        pytest.param([_PREAVIS, _PROCES_VERBAUX], [543, 720], id="préavis et procès-verbaux séparés"),
    ],
)
def test_une_commune_quicksite_declare_une_recherche_coreapi_ou_la_liste_de_ses_recherches(tmp_path, coreapi, noeuds):
    (source,) = lire_sources(_ecrire(tmp_path, [_coreapi(coreapi)])).sources

    assert [c.noeud for c in source.site.recherches] == noeuds


@pytest.mark.parametrize(
    "sources",
    [
        pytest.param([_source(id="Camac_Permis")], id="id hors kebab-case"),
        pytest.param([_source(), _source()], id="id en double"),
        pytest.param([_source(voie_acces="proxy")], id="voie d'accès inconnue"),
        pytest.param([_source(fraicheur="hier")], id="sorte de fraîcheur inconnue"),
        pytest.param([_source(couverture={"communes": "suisse", "mode": "api"})], id="couverture inconnue"),
        pytest.param([_source(couverture={"communes": [], "mode": "api"})], id="liste de communes vide"),
        pytest.param([_source(inconnu=1)], id="champ inconnu"),
        pytest.param([{k: v for k, v in _source().items() if k != "nom_court"}], id="sans nom_court"),
        pytest.param([_source(attribution={"texte": "x", "lien": "exemple.ch", "licence": "x"})], id="lien sans https"),
        pytest.param([_source(sonde={"url": "https://exemple.ch", "delai": 0})], id="délai de sonde nul"),
        pytest.param([_source(conseil={"body_key": "VD", "donne": []})], id="conseil qui ne donne rien"),
        pytest.param([_source(conseil={"body_key": "VD", "donne": ["votes"]})], id="conseil qui donne l'inconnu"),
        pytest.param([_source(conseil={"donne": ["objets"]})], id="conseil sans body_key"),
        pytest.param([_source(limites="")], id="limites vides"),
        pytest.param([_source(couverture={"communes": [5555], "mode": "non_couvert"})], id="non couverte sans raison"),
        pytest.param(
            [_source(couverture={"communes": [5555], "mode": "scrape", "raison": "rien_en_ligne"})],
            id="raison d'une commune couverte",
        ),
        pytest.param(
            [_source(couverture={"communes": [5555], "mode": "non_couvert", "raison": "pas_envie"})],
            id="raison hors de la liste",
        ),
        pytest.param([_non_couverte(conseil={"body_key": "5555", "donne": ["seances"]})], id="non couverte avec conseil"),
        pytest.param([_non_couverte(sonde={"url": "https://www.exemple-vd.ch", "delai": 10})], id="non couverte sondée"),
        pytest.param(
            [_non_couverte(conseil={"body_key": "5555", "donne": ["seances"]}, couverture=_COUVERTE)],
            id="conseil scrapé sans variante ni page des Séances",
        ),
        pytest.param([_coreapi([_PREAVIS])], id="liste d'une seule recherche coreapi"),
        pytest.param([_coreapi([_PREAVIS, _PREAVIS | {"tri": "date_extid"}])], id="deux recherches d'un même nœud"),
    ],
)
def test_une_declaration_invalide_est_refusee(tmp_path, sources):
    with pytest.raises(ValidationError):
        lire_sources(_ecrire(tmp_path, sources))


def _avec_reseaux(tmp_path, reseaux):
    chemin = tmp_path / "sources.json"
    chemin.write_text(json.dumps({"reseaux": reseaux, "sources": [_source()]}), encoding="utf-8")
    return chemin


def test_un_reseau_ralenti_a_la_main_est_un_24_et_son_intervalle(tmp_path):
    fichier = lire_sources(_avec_reseaux(tmp_path, [{"reseau": "195.65.10.0/24", "intervalle": 15}]))

    assert [(r.reseau, r.intervalle) for r in fichier.reseaux] == [("195.65.10.0/24", 15)]
    assert lire_sources(_ecrire(tmp_path, [_source()])).reseaux == []


@pytest.mark.parametrize(
    "reseaux",
    [
        pytest.param([{"reseau": "195.65.10.20/24", "intervalle": 15}], id="adresse au lieu du réseau"),
        pytest.param([{"reseau": "195.65.0.0/16", "intervalle": 15}], id="pas un /24"),
        pytest.param([{"reseau": "195.65.10.0/24", "intervalle": 5}], id="pas plus lent que 5 s"),
        pytest.param([{"reseau": "195.65.10.0/24", "intervalle": 15}] * 2, id="réseau en double"),
    ],
)
def test_un_reseau_ralenti_invalide_est_refuse(tmp_path, reseaux):
    with pytest.raises(ValidationError):
        lire_sources(_avec_reseaux(tmp_path, reseaux))


@pytest.mark.parametrize(
    ("body_key", "cle", "commune"),
    [("VD", "vd", None), ("5586", "5586", 5586), ("5938", "5938", 5938)],
)
def test_la_cle_et_la_commune_d_un_conseil_se_tirent_de_son_body_key(body_key, cle, commune):
    conseil = Conseil(body_key=body_key, donne=["objets"])

    assert (conseil.cle, conseil.commune) == (cle, commune)


# Les cas de `cas-partages/nom-du-conseil.json`, que lit aussi `nomDuConseil` du site : le nom de l'index est celui que
# le site affiche ailleurs.
@pytest.mark.parametrize(("nom_source", "nom"), [(c["nom_source"], c["nom"]) for c in cas_partages("nom-du-conseil")])
def test_le_nom_d_un_conseil_est_celui_de_sa_source_sans_la_mention_finale_entre_parentheses(nom_source, nom):
    assert nom_du_conseil(nom_source) == nom


# Les cas de `cas-partages/niveaux.json`, que lit aussi `niveauDe` du site : ce que donne un conseil, dans n'importe
# quel ordre, est l'un des trois niveaux (`null` : aucun).
@pytest.mark.parametrize(("donne", "attendu"), [(c["donne"], c["niveau"]) for c in cas_partages("niveaux")])
def test_le_niveau_d_un_conseil_se_lit_dans_ce_qu_il_donne(donne, attendu):
    niveau = niveau_de(donne)

    assert (None if niveau is None else {"libelle": niveau.libelle, "objets": niveau.objets}) == attendu
