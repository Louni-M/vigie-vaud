"""Préparation des communes : communes.json et communes-limites.json (#27)."""

import json
from datetime import date

import httpx
import pytest
from pyproj import Transformer
from shapely.geometry import Point, box

import communes
import reference
from communes import AnciensPerdus, HistoriqueSansVaud, HotelsHorsTerre
from faux_services import Commune, Etat, Monde, Mutation, carre, hotel, preparer

VERS_LV95 = Transformer.from_crs(4326, 2056, always_xy=True)

ASSENS = Commune(5511, "Assens", carre(2536000, 1162000))


def en_lv95(position: list[float]) -> tuple[float, float]:
    return VERS_LV95.transform(*position)


@pytest.mark.parametrize(
    ("nom", "slug"),
    [("Dompierre (VD)", "dompierre"), ("Blonay - Saint-Légier", "blonay-saint-legier"),
     ("Château-d'Oex", "chateau-d-oex"), ("Goumoëns", "goumoens"), ("Arzier-Le Muids", "arzier-le-muids")],
)
def test_le_slug_d_une_commune_ne_change_pas_puisqu_il_sert_d_adresse(tmp_path, nom, slug):
    monde = Monde(communes=[Commune(5511, nom, carre(2536000, 1162000))])

    [commune] = preparer(monde, tmp_path, [hotel(5511, nom, 2537000, 1163000)])

    assert commune["slug"] == slug


def test_changer_d_annee_de_reference_change_les_limites_lues_et_l_edition_ecrite(tmp_path, monkeypatch):
    monkeypatch.setattr(reference, "ANNEE", 2027)
    monkeypatch.setattr(reference, "EDITION_LACS", 2026)
    monde = Monde(communes=[ASSENS])

    preparer(monde, tmp_path, [hotel(5511, "Assens", 2537000, 1163000)], jusqu_au=date(2027, 1, 4))

    urls = [str(r.url) for r in monde.requetes]
    assert "https://data.geo.admin.ch/ch.swisstopo.swissboundaries3d/swissboundaries3d_2027-01/" \
        "swissboundaries3d_2027-01_2056_5728.gpkg.zip" in urls
    assert "https://data.geo.admin.ch/ch.swisstopo.swisstlmregio/swisstlmregio_2026/" \
        "swisstlmregio_2026_2056.gpkg.zip" in urls
    millesimes = json.loads((tmp_path / "millesimes.json").read_text(encoding="utf-8"))
    assert millesimes == {
        "swisstopo-limites": 2027,  # swissBOUNDARIES3D 2027-01
        "swisstopo-lacs": 2026,  # swissTLMRegio paraît à l'automne : son édition ne suit pas l'année de référence
        "ucv-annuaire": 2027,  # relus par l'outil d'initialisation à la fusion
        "swisstopo-adresses": 2027,
        "ofs-communes-historique": 2027,  # répertoire lu jusqu'au jour de la préparation
    }


def test_une_nouvelle_annee_de_reference_ne_reutilise_pas_les_fichiers_en_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(reference, "ANNEE", 2026)
    monkeypatch.setattr(reference, "EDITION_LACS", 2026)
    preparer(Monde(communes=[ASSENS]), tmp_path, [hotel(5511, "Assens", 2537000, 1163000)])
    monkeypatch.setattr(reference, "ANNEE", 2027)
    monkeypatch.setattr(reference, "EDITION_LACS", 2027)
    monde = Monde(communes=[ASSENS])

    preparer(monde, tmp_path, [hotel(5511, "Assens", 2537000, 1163000)])

    urls = [str(r.url) for r in monde.requetes]
    assert any("swissboundaries3d_2027-01" in u for u in urls)
    assert any("swisstlmregio_2027" in u for u in urls)


def test_l_hotel_de_ville_est_place_et_decrit_d_apres_le_csv(tmp_path):
    monde = Monde(communes=[ASSENS])

    [commune] = preparer(monde, tmp_path, [
        hotel(5511, "Assens", 2537000, 1163000, "Route de Saint-Germain 3, 1042 Assens", "adresse:333"),
    ])

    e, n = en_lv95(commune["hotel"])
    assert abs(e - 2537000) < 1 and abs(n - 1163000) < 1
    assert commune["adresse"] == "Route de Saint-Germain 3, 1042 Assens"


def test_une_commune_absente_du_csv_passe_en_repli_sur_la_terre_ferme_avec_un_avertissement(tmp_path, capsys):
    # Une commune née d'une fusion au 1ᵉʳ janvier, riveraine : seule sa bande nord est en terre ferme.
    nouvelle = Commune(5999, "Nouvelle-Riveraine", carre(2540000, 1150000))
    leman = box(2530000, 1140000, 2550000, 1151800)
    monde = Monde(communes=[ASSENS, nouvelle], lacs=[leman])

    communes = preparer(monde, tmp_path, [hotel(5511, "Assens", 2537000, 1163000, "Grand-Rue 1, 1042 Assens", "manuel")])

    riveraine = next(c for c in communes if c["bfs"] == 5999)
    assert riveraine["adresse"] == ""
    position = Point(en_lv95(riveraine["hotel"]))
    assert nouvelle.limites.contains(position) and not leman.intersects(position)
    assert "Nouvelle-Riveraine (5999)" in capsys.readouterr().err


def test_un_hotel_de_ville_dans_le_lac_ou_hors_de_sa_commune_arrete_la_preparation(tmp_path):
    pully = Commune(5590, "Pully", carre(2540000, 1150000))
    leman = box(2530000, 1140000, 2550000, 1151800)
    monde = Monde(communes=[ASSENS, pully], lacs=[leman])

    with pytest.raises(HotelsHorsTerre) as erreur:
        preparer(monde, tmp_path, [
            hotel(5511, "Assens", 2540500, 1163000, "Grand-Rue 1, 1042 Assens", "manuel"),  # chez la voisine
            hotel(5590, "Pully", 2541000, 1151000, "Avenue du Lac 1, 1009 Pully", "adresse:1"),  # dans le Léman
        ])

    assert "Assens (5511)" in str(erreur.value) and "Pully (5590)" in str(erreur.value)
    assert not (tmp_path / "static" / "communes.json").exists()


def test_le_cadre_d_une_commune_riveraine_est_sa_partie_terrestre_et_la_bbox_garde_le_lac(tmp_path):
    # Pully s'étend sur 2 km, dont les 1800 m du sud dans le Léman.
    pully = Commune(5590, "Pully", carre(2540000, 1150000))
    leman = box(2530000, 1140000, 2550000, 1151800)
    monde = Monde(communes=[pully], lacs=[leman])

    [commune] = preparer(monde, tmp_path, [hotel(5590, "Pully", 2541000, 1151900, "Avenue 1, 1009 Pully", "adresse:1")])

    ouest, sud, est, nord = commune["bbox"]
    assert en_lv95([ouest, sud]) == pytest.approx((2540000, 1150000), abs=50)
    assert en_lv95([est, nord]) == pytest.approx((2542000, 1152000), abs=50)
    ouest, sud, est, nord = commune["cadre"]
    assert en_lv95([ouest, sud]) == pytest.approx((2540000, 1151800), abs=50)
    assert en_lv95([est, nord]) == pytest.approx((2542000, 1152000), abs=50)


def _historique_vaudois() -> Monde:
    """Quelques fusions et changements de nom tirés du répertoire historisé de l'OFS."""
    bel = Commune(5613, "Bourg-en-Lavaux", carre(2546000, 1148000))
    yverdon = Commune(5938, "Yverdon-les-Bains", carre(2538000, 1180000))
    hautemorges = Commune(5656, "Hautemorges", carre(2520000, 1158000))
    return Monde(
        communes=[bel, yverdon, hautemorges, ASSENS],
        mutations=[
            # Réforme des districts de 2006 : même commune, même nom, nouvel état.
            Mutation("01.01.2006", [Etat(1, 5604, "Cully")], Etat(11, 5604, "Cully"), 24, 24),
            Mutation("01.01.2006", [Etat(2, 5606, "Epesses")], Etat(12, 5606, "Epesses"), 24, 24),
            Mutation("01.07.2011", [Etat(11, 5604, "Cully"), Etat(12, 5606, "Epesses"),
                                    Etat(3, 5612, "Villette (Lavaux)")], Etat(13, 5613, "Bourg-en-Lavaux")),
            # Changement de nom, puis fusion qui garde le nom et le n° OFS.
            Mutation("01.01.1982", [Etat(20, 5938, "Yverdon")], Etat(21, 5938, "Yverdon-les-Bains"), 23, 23),
            Mutation("01.07.2011", [Etat(21, 5938, "Yverdon-les-Bains"), Etat(22, 5926, "Gressy")],
                     Etat(23, 5938, "Yverdon-les-Bains")),
            # Fusions en chaîne : Bussy-Chardonney disparaît à son tour dans Hautemorges.
            Mutation("01.04.1961", [Etat(30, 5625, "Bussy-sur-Morges"), Etat(31, 5626, "Chardonney-sur-Morges")],
                     Etat(32, 5625, "Bussy-Chardonney")),
            Mutation("01.07.2021", [Etat(32, 5625, "Bussy-Chardonney"), Etat(33, 5628, "Pampigny")],
                     Etat(34, 5656, "Hautemorges")),
            # Une fusion dans un autre canton.
            Mutation("01.01.2017", [Etat(40, 2001, "Ailleurs-Dessus"), Etat(41, 2002, "Ailleurs-Dessous")],
                     Etat(42, 2003, "Ailleurs")),
        ],
    )


def test_chaque_commune_porte_ses_anciennes_communes_et_ses_anciens_noms(tmp_path):
    communes = preparer(_historique_vaudois(), tmp_path, [
        hotel(5613, "Bourg-en-Lavaux", 2547000, 1149000),
        hotel(5938, "Yverdon-les-Bains", 2539000, 1181000),
        hotel(5656, "Hautemorges", 2521000, 1159000),
        hotel(5511, "Assens", 2537000, 1163000),
    ])

    anciens = {c["nom"]: c["anciens"] for c in communes}
    assert anciens["Bourg-en-Lavaux"] == [
        {"nom": "Cully", "slug": "cully", "type": "Ancienne commune", "annee": 2011},
        {"nom": "Epesses", "slug": "epesses", "type": "Ancienne commune", "annee": 2011},
        {"nom": "Villette (Lavaux)", "slug": "villette-lavaux", "type": "Ancienne commune", "annee": 2011},
    ]
    assert anciens["Yverdon-les-Bains"] == [
        {"nom": "Gressy", "slug": "gressy", "type": "Ancienne commune", "annee": 2011},
        {"nom": "Yverdon", "slug": "yverdon", "type": "Ancien nom", "annee": 1982},
    ]
    assert anciens["Hautemorges"] == [
        {"nom": "Bussy-Chardonney", "slug": "bussy-chardonney", "type": "Ancienne commune", "annee": 2021},
        {"nom": "Bussy-sur-Morges", "slug": "bussy-sur-morges", "type": "Ancienne commune", "annee": 1961},
        {"nom": "Chardonney-sur-Morges", "slug": "chardonney-sur-morges", "type": "Ancienne commune", "annee": 1961},
        {"nom": "Pampigny", "slug": "pampigny", "type": "Ancienne commune", "annee": 2021},
    ]
    assert anciens["Assens"] == []


@pytest.mark.parametrize("partiel", [False, True], ids=["en-tête seul", "mutations d'un autre canton seulement"])
def test_un_repertoire_historise_sans_ancien_nom_vaudois_n_efface_pas_les_anciens_noms(tmp_path, partiel):
    monde = _historique_vaudois()
    hotels = [hotel(5613, "Bourg-en-Lavaux", 2547000, 1149000)]
    preparer(monde, tmp_path, hotels)
    avant = {f.name: f.read_bytes() for f in (tmp_path / "static").iterdir()}
    monde.mutations = monde.mutations[-1:] if partiel else []
    assert all(m.terminal.nom == "Ailleurs" for m in monde.mutations)

    with pytest.raises(HistoriqueSansVaud, match="aucun ancien nom vaudois depuis 1960"):
        preparer(monde, tmp_path, hotels)

    assert {f.name: f.read_bytes() for f in (tmp_path / "static").iterdir()} == avant


def _lancer(monde, dossier, **options):
    with httpx.Client(transport=monde.transport()) as client:
        communes.preparer(
            client,
            dossier / "hotels-de-ville.csv",
            dossier / "static",
            dossier / "millesimes.json",
            cache=dossier / "cache",
            jusqu_au=date(2026, 10, 15),
            **options,
        )


def test_un_repertoire_historise_partiel_ne_retire_pas_d_ancien_nom_sans_accord(tmp_path):
    monde = _historique_vaudois()
    preparer(monde, tmp_path, [hotel(5613, "Bourg-en-Lavaux", 2547000, 1149000)])
    index = tmp_path / "static" / "communes.json"
    avant = index.read_bytes()
    complet = monde.mutations
    monde.mutations = [m for m in complet if m.terminal.nom == "Yverdon-les-Bains"]

    with pytest.raises(AnciensPerdus, match="Cully, Epesses.*--accepter-pertes"):
        _lancer(monde, tmp_path)
    assert index.read_bytes() == avant

    _lancer(monde, tmp_path, accepter_pertes=True)
    anciens = [a["nom"] for c in json.loads(index.read_text(encoding="utf-8")) for a in c["anciens"]]
    assert anciens == ["Gressy", "Yverdon"]


def test_une_fusion_absente_de_l_historique_ne_fait_pas_disparaitre_une_commune(tmp_path):
    monde = _historique_vaudois()
    preparer(monde, tmp_path, [])
    index = tmp_path / "static" / "communes.json"
    avant = index.read_bytes()
    # Les nouvelles limites ne donnent plus Assens. L'OFS donne encore toutes les anciennes mutations, sauf la dernière.
    monde.communes.remove(ASSENS)
    (tmp_path / "cache").rename(tmp_path / "ancien-cache")

    with pytest.raises(AnciensPerdus, match="Assens"):
        _lancer(monde, tmp_path)
    assert index.read_bytes() == avant


def test_une_fusion_qui_deplace_les_anciens_noms_ne_les_perd_pas(tmp_path):
    monde = _historique_vaudois()
    preparer(monde, tmp_path, [hotel(5613, "Bourg-en-Lavaux", 2547000, 1149000)])
    # Hautemorges fusionne dans une commune qui reprend le nom d'une ancienne, Pampigny : tout se retrouve.
    monde.communes[2] = Commune(5999, "Pampigny", monde.communes[2].limites)
    monde.mutations.append(Mutation("01.01.2026", [Etat(34, 5656, "Hautemorges")], Etat(35, 5999, "Pampigny")))
    (tmp_path / "cache").rename(tmp_path / "ancien-cache")

    _lancer(monde, tmp_path)

    lues = json.loads((tmp_path / "static" / "communes.json").read_text(encoding="utf-8"))
    (pampigny,) = [c for c in lues if c["nom"] == "Pampigny"]
    assert "Hautemorges" in [a["nom"] for a in pampigny["anciens"]]


def test_les_quatre_fusions_de_2027_conservent_les_anciens_slugs(tmp_path, monkeypatch):
    # Fiches OFS 4006 à 4009, approuvées pour le 01.01.2027 (pas encore dans l'API effective au 30.12.2026).
    monkeypatch.setattr(reference, "ANNEE", 2027)
    monde = Monde(
        communes=[
            Commune(5940, "La Vallée de Joux", carre(2506000, 1162000)),
            Commune(5941, "Mathod-Suscévaz", carre(2533000, 1179000)),
            Commune(5675, "Lucens", carre(2554000, 1172000)),
            Commune(5428, "Gimel", carre(2513000, 1151000)),
        ],
        mutations=[
            Mutation("01.01.2027", [Etat(14821, 5669, "Curtilles"), Etat(16073, 5675, "Lucens")],
                     Etat(16676, 5675, "Lucens")),
            Mutation("01.01.2027", [Etat(14646, 5872, "Le Chenit"), Etat(14648, 5873, "Le Lieu"),
                                    Etat(14654, 5871, "L'Abbaye")], Etat(16677, 5940, "La Vallée de Joux")),
            Mutation("01.01.2027", [Etat(14583, 5437, "Saubraz"), Etat(14586, 5436, "Saint-Oyens"),
                                    Etat(14730, 5428, "Gimel")], Etat(16678, 5428, "Gimel")),
            Mutation("01.01.2027", [Etat(14634, 5919, "Mathod"), Etat(14899, 5930, "Suscévaz")],
                     Etat(16679, 5941, "Mathod-Suscévaz")),
        ],
    )
    index = preparer(monde, tmp_path, [], jusqu_au=date(2027, 1, 1))
    assert {c["slug"]: {a["slug"] for a in c["anciens"]} for c in index} == {
        "la-vallee-de-joux": {"l-abbaye", "le-chenit", "le-lieu"},
        "mathod-suscevaz": {"mathod", "suscevaz"},
        "lucens": {"curtilles"},
        "gimel": {"saubraz", "saint-oyens"},
    }
    assert all(a["annee"] == 2027 and a["type"] == "Ancienne commune" for c in index for a in c["anciens"])
