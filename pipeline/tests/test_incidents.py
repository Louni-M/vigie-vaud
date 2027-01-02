"""Incidents (ADR 0021) : lecture du flux de la police cantonale, avis de disparition écartés, masquage, rattachement
par le titre, fenêtre de 90 jours, écriture de `incidents.json`."""

import json
import re
from datetime import UTC, datetime, timedelta
from email.utils import format_datetime
from pathlib import Path

import httpx
import pytest

import incidents
from incidents import (
    FENETRE,
    FICHIER_INCIDENTS,
    FLUX,
    MAX_OCTETS,
    ArchiveIllisible,
    Communique,
    FluxIllisible,
    est_avis_de_disparition,
    importer,
    importer_les_incidents,
    lire_archive,
    lire_flux,
    motif_d_ecart,
    nom_probable,
    non_repris,
    sans_entites,
    trier,
)
from rattachement import plier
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


def lien_de(id_: str, titre: str) -> str:
    """Le lien que vd.ch donne à un communiqué : son numéro, puis son titre plié, sans apostrophes, en mots liés."""
    mots = re.findall(r"[a-z0-9]+", re.sub(r"['’]", "", plier(titre).lower()))
    numero = id_.removeprefix("news-")
    numero = numero if numero.isdigit() else "".join(str(ord(c)) for c in numero)[:9]
    return f"https://www.vd.ch/actualites/actualite/news/{numero}-{'-'.join(mots) or 'x'}"


def flux(*elements: str) -> bytes:
    return ("<rss version='2.0'><channel><title>t</title>" + "".join(elements) + "</channel></rss>").encode()


def element(
    id_: str,
    titre: str,
    date: str = "Mon, 07 Dec 2026 17:14:30 +0100",
    lien: str | None = None,
    description: str = "texte",
) -> str:
    lien = lien or lien_de(id_, titre)
    return (
        f"<item><guid isPermaLink='false'>{id_}</guid><pubDate>{date}</pubDate><title>{titre}</title>"
        f"<link>{lien}</link><description>{description}</description></item>"
    )


def communique(id_: str, titre: str, jours: float = 1, lien: str | None = None) -> Communique:
    return Communique(id=id_, titre=titre, date=MAINTENANT - timedelta(days=jours), lien=lien or lien_de(id_, titre))


# --- Lecture du flux -------------------------------------------------------------------------------------------


def test_le_flux_releve_donne_30_communiques_lisibles():
    lecture = lire_flux(ECHANTILLON.read_bytes())
    assert len(lecture.communiques) == 30 and lecture.illisibles == 0
    premier = lecture.communiques[0]
    assert premier.id == "news-26881"
    assert premier.date == datetime(2026, 12, 11, 8, 6, 26, tzinfo=UTC)
    assert premier.lien.startswith("https://www.vd.ch/actualites/actualite/news/26881-")


@pytest.mark.parametrize("contenu", [b"pas du xml", b"<html><body>404</body></html>", b""])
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
    assert DISPARITION not in {i.id for i in importer({}, lecture.communiques, MAINTENANT)}


@pytest.mark.parametrize(
    ("titre", "lien"),
    [
        ("APPEL A TEMOIN", "https://www.vd.ch/actualites/actualite/news/26858-avis-de-disparition"),
        ("Disparition de Paul Exemple, 15 ans", None),
        ("Jeune femme disparue à Payerne", None),
        ("Personne disparue depuis lundi", None),
        ("Avis de recherche : Paul Exemple", None),
        ("Personne recherchée à Moudon", None),
        ("DISPARITION INQUIÉTANTE", None),
        ("Appel à témoins", "https://www.vd.ch/actualites/actualite/news/1-recherche-de-personne"),
    ],
)
def test_un_avis_de_disparition_ou_de_recherche_est_reconnu(titre, lien):
    assert est_avis_de_disparition(titre, lien or "https://www.vd.ch/actualites/actualite/news/1-x")


@pytest.mark.parametrize(
    "titre",
    [
        "Accident de la circulation à Payerne – Appel à témoins",
        "Cambriolages sur La Côte : 5 suspects interpellés",
        "Accident mortel de la circulation à Aigle",
    ],
)
def test_un_appel_a_temoins_d_accident_reste_un_incident(titre):
    assert not est_avis_de_disparition(titre, "https://www.vd.ch/actualites/actualite/news/1-accident")


def test_un_avis_de_disparition_n_entre_jamais_et_sort_de_l_archive():
    archive = {i.id: i for i in importer({}, [communique("news-9", "Accident à Payerne")], MAINTENANT)}
    # Le même guid devient un avis (titre changé par la source) : il sort de l'archive.
    apres = importer(archive, [communique("news-9", "Disparition de Paul Exemple")], MAINTENANT)
    assert apres == []
    # Un avis déjà dans l'archive (écrit par une version antérieure) en sort aussi, même absent du flux.
    vieil_avis = importer({}, [communique("news-8", "Accident à Payerne")], MAINTENANT)[0]
    vieil_avis = vieil_avis.model_copy(update={"titre": "Disparition de Paul Exemple"})
    assert importer({"news-8": vieil_avis}, [], MAINTENANT) == []


# --- Masquage, texte jamais gardé ------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "titre",
    [
        "Accident à Payerne : M. Paul Exemple blessé",  # le masquage le changerait
        "Avez-vous vu Jean Dupont ?",
        "Jean DUPONT interpellé à Nyon",
        "DUPONT Jean interpellé à Nyon",
        "J. Dupont blessé à Bex",
        "Accident à Bex : Marie von Arx blessée",
        "« Jean Dupont » interpellé à Nyon",  # entre guillemets
        "Les Jean Dupont cambriolés à Aigle",  # après un article
        "Lausanne Jean Dupont interpellé",  # après une commune
        "Décès de Paul Martin dans un accident à Bex",
        "Hommage au sergent Dupont",  # un nom seul après un grade
        "Appel à témoins : Dupont, 82 ans, introuvable",  # un nom seul suivi d'un âge
        "Accident à Bex : Dupont, 82 ans, blessé",  # l'âge seul, sans autre mot d'avis
        "Accident à Bex : Lucas (16 ans) blessé",  # l'âge entre parenthèses
        "Accident à Bex : Dupont, âgé de 82 ans, blessé",
        "Pierre Moudon blessé à Bex",  # un nom de famille qui est aussi une commune
        "Une Marie Dupont blessée à Aigle",  # après un article indéfini
    ],
)
def test_un_titre_qui_nomme_une_personne_n_est_jamais_ecrit_ni_son_lien(tmp_path, titre):
    client = client_qui_rend(
        httpx.Response(200, content=flux(element("news-1", titre), element("news-2", "Accident à Aigle")))
    )
    bilan = importer_les_incidents(tmp_path, client, MAINTENANT)
    assert set(bilan.ecartes) == {"news-1"}  # « nom », ou « avis » pour « Avez-vous vu … »
    ecrit = (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8").lower()
    assert "dupont" not in ecrit and "exemple" not in ecrit and "arx" not in ecrit and "martin" not in ecrit


@pytest.mark.parametrize(
    "titre",
    [
        "Ville de Lausanne : manifestation",
        "Lausanne Marathon 2026",
        "Cambriolages sur La Côte",
        "« Via Sicura » : délit à Savigny",
        "Les Plans-sur-Bex : chute en montagne",
        "Accident mortel à Saint-Saphorin (Lavaux)",
        # La ponctuation sépare deux groupes de mots (tour 3 du juge).

        "Accident sur la A9 : Deux blessés",
        "Autoroute A1 : accident entre Morges et Aubonne",
        # Des entités connues, et un mot à chiffre (une route) qui n'est pas un nom.
        "Noyade dans le Lac Léman à Vevey",
        "Montreux Jazz Festival : bilan sécuritaire",
        "Paléo Festival Nyon : bilan",
        "Tour de Romandie : restrictions de circulation",
        "Fête des Vignerons : dispositif de sécurité",
        "Giron des Jeunesses à Savigny : bilan",
        "Black Friday : attention aux arnaques",
        "Marchés de Noël : dispositif de sécurité",
        # « Retrouvé » après une chose ou un animal n'est pas un avis.
        "Voiture volée retrouvée à Nyon",
        "Un Grand Tétras retrouvé blessé à Bassins",
        # Le lien que vd.ch tire d'un titre à « Œ » ou à apostrophe.
        "Incendie à Château-d'Œx",
        # Une commune suivie d'un nombre d'années n'est pas un nom suivi d'un âge.
        "Morges, 10 ans de prévention routière",
        # Tour 6 : des lieux que la liste nourrie de l'archive connaît.
        "Accident à Villars-sur-Ollon – Appel à témoins",
        "Corps retrouvé dans le lac à Lutry",
        "Coupe du Monde de ski aux Diablerets : dispositif",
        "Football : débordements après le match Lausanne-Sport – Servette FC",
        "Décès d'une personne détenue à la prison du Bois-Mermet de Lausanne",
        "Tour de France : passage dans le canton de Vaud",
        # Tour 4 du juge : des tournures ordinaires de la police.
        "Un homme retrouvé sans vie à Orbe",
        "Braquage d'une bijouterie à Vevey : deux auteurs recherchés",
        "Un automobiliste recherché après un délit de fuite à Pully",
        "Vallée de Joux : un skieur blessé",
        "Collision à la Vallée de Joux",
        "Nouvel An : nuit calme dans le canton",
        "Tempête Ciara : nombreuses interventions dans le canton",
        "Comptoir Suisse : dispositif de circulation",
        "Opération Nez Rouge : bilan des fêtes",
        "Accident sur la Route Cantonale entre Bière et Gimel",
        "Le Père Noël escorté par la police à Morges",
        "Incendie au Centre Hospitalier Universitaire Vaudois",
        "Journée Portes Ouvertes de la Gendarmerie à Lausanne",
    ],
)
def test_une_commune_un_lieu_ou_une_entite_ne_passent_pas_pour_un_nom(titre):
    assert motif_d_ecart(titre, lien_de("news-1", titre)) is None


@pytest.mark.parametrize(
    "titre",
    [
        # Un lieu ou un nom que la liste n'a pas : la règle est fermée, le communiqué est retenu (et repris par la
        # propriétaire, par son `guid`, s'il ne nomme personne).
        "Incendie chez Thévenaz-Leduc à Ecublens",  # une entreprise au nom de personnes, dans l'archive
        "Un motocycliste perd la vie sur la route Blanche",  # « Blanche » est aussi un prénom
        "Hockey : dispositif pour le match du HC Ajoie",
        # Tour 5 du juge, des titres que la règle n'avait jamais vus : retenus.
        "Recherche de témoins après un accident à Pully",
        "Connaissez-vous le 117 ?",
        "Fête Nationale : bilan de la Police cantonale",
        "Incendie au Château de Chillon rapidement maîtrisé",
        "Accident mortel au Col du Pillon",
        "Grand Prix de Lausanne : routes fermées dimanche",
        "Balélec Festival : bilan",
        "Police Population : nouvelle séance d'information",
        "Un agent Securitas agressé à Lausanne",
    ],
)
def test_un_mot_a_majuscule_inconnu_retient_le_communique(titre):
    assert motif_d_ecart(titre, lien_de("news-1", titre)) == "nom"


@pytest.mark.parametrize(
    "titre",
    [
        # Tour 5 du juge, des titres que la règle n'avait jamais vus : gardés.
        "Deux personnes retrouvées sans vie à Vevey",
        "Drame à Orbe : un homme retrouvé sans vie",
        "La police recherche des témoins après un accident à Nyon",
        "La police retrouve le butin d'un cambriolage à Morges",
        "Chien égaré à Nyon : son propriétaire est retrouvé",
        "Piéton, 82 ans, renversé à Lausanne",
        "Police Riviera et Police cantonale : contrôle commun à Vevey",
        "Suisse Romande : coup de filet contre des cambrioleurs",
        "ACCIDENT DE LA CIRCULATION A PAYERNE",
        # Tour 7 du juge, des corps retrouvés de l'archive de vd.ch : gardés, où que soient les mots.
        "Homme sans vie retrouvé dans la Thièle à Yverdon-les-Bains",
        "Une femme décédée retrouvée dans un incendie à Vevey",
        "Corps sans vie d’un homme retrouvé à Roche",
        "Accident de baignade à Montreux – la personne a été retrouvée, décédée",
        # Une phrase qui s'ouvre, un mot en fin de phrase : pas des noms.
        "Homme agressé par arme blanche à Yverdon-les-Bains. Suspect appréhendé",
        "Vallorbe : quatrième suspect interpellé en France.",
        "Décès d’une personne détenue au Pénitencier de Bochuz",
        "Décès d’une personne détenue à la Prison de la Croisée",
        "Prévention routière contre l’alcool au volant : « Vision troublée ? Amendes salées ! »",
    ],
)
def test_un_participe_seul_ou_une_personne_retrouvee_sans_vie_ne_sont_pas_des_avis(titre):
    assert motif_d_ecart(titre, lien_de("news-1", titre)) is None


@pytest.mark.parametrize(
    "titre",
    [
        # Tour 5 du juge : des noms dans des tournures que la règle n'avait jamais vues.
        "Thomas (né en 2010) absent depuis mardi à Gland",
        "Anne-Marie n'a plus donné signe de vie depuis samedi",
        "Pierre de la Harpe interpellé à Rolle",
        "Sophie, âgée d'environ 30 ans, n'a pas réapparu depuis lundi",
        "Kevin interpellé après une course-poursuite à Bex",
        "Un homme prénommé Daniel n'a pas réapparu à Morges",
        "Où est Thomas ?",
        "DUPONT interpellé à Aigle",
        "Le dénommé Rochat condamné pour l'incendie de Nyon",
        "Décès du policier Martin en service",
        "Décès d'Olivier à Bex",  # un nom après une élision
        "Accident à Bex : jean-Marc blessé",  # une capitale au milieu d'un mot
        # Tour 6 du juge : une commune qui sert de nom.
        "Forel interpellé à Bex",
        "Constantine Roche retrouvée à Rolle",
        "Accident à Bex : Constantine Roche à l'hôpital",  # deux communes côte à côte, sans rien d'autre
        # Tour 7 du juge : un mot des listes qui sert de nom, après un grade, avant un âge.
        "Auberson interpellé à Sainte-Croix",
        "Le gendarme Forclaz honoré à Aigle",
        "Décès de l'adjudant Bellerive",
        "Morat condamné pour escroquerie à Nyon",
        "Le président Morat reçu à Lausanne",
        "Brent Sion arrêté à Lausanne",
        "Mai Dole condamnée pour escroquerie",
        "France interpellée à Bex",
        "Accident à Bex : Glion Chailly, 82 ans, blessé",
        "Accident à Bex : Chailly, 82 ans, blessé",
        "Forclaz honoré à Aigle",
        "Incendie à Bex, Durant blessé",  # un mot de la liste, pas en tête de phrase
        # Les limites des règles d'avant (tour 4) : fermées.
        "Villeneuve Jacques interpellé à Aigle",
        "Blonay Marie interpellée",
        "Hommage à Dupont",
        "Le chauffard Dupont condamné",
        "Léa retrouvée",
        "Léa retrouvée sans vie",
        "Aide à la localisation d'un septuagénaire à Montreux",
        "Photo : connaissez-vous cet homme ?",
    ],
)
def test_un_nom_dans_une_tournure_jamais_vue_n_est_jamais_ecrit(titre):
    assert motif_d_ecart(titre, lien_de("news-1", titre)) is not None


@pytest.mark.parametrize(
    "titre",
    [
        # Limite connue, acceptée par la propriétaire (ADR 0021) : un avis sans nom, sans mot de la liste et sans le
        # lien d'un avis ; la règle ne le voit pas. Ce test change de sens le jour où une règle le voit.
        "Personne vulnérable égarée à Nyon : appel à la population",
        "Un pensionnaire de 79 ans s'est éloigné de son EMS à Rolle",
        "Une septuagénaire n'est pas revenue de sa promenade à Leysin – appel à la population",
    ],
)
def test_limite_connue_un_avis_sans_nom_ni_tournure_connue_passe(titre):
    assert motif_d_ecart(titre, lien_de("news-1", titre)) is None


def test_la_proprietaire_reprend_un_communique_retenu_par_son_guid_jamais_un_avis():
    retenu = communique("news-1", "Incendie au Château de Chillon", 1)
    avis = communique("news-2", "Un adolescent recherché à Nyon", 1)
    masque = communique("news-3", "Témoins : appelez le 021 644 44 44", 1)
    flux_ = [retenu, avis, masque]
    assert trier({}, flux_, MAINTENANT).ecartes == {"news-1": "nom", "news-2": "avis", "news-3": "nom"}
    corrections = {
        f"polcant/{c.id}": Correction(objet=f"polcant/{c.id}", reprendre=True, note="lu") for c in flux_
    }
    tri = trier({}, flux_, MAINTENANT, None, None, corrections)
    assert [i.id for i in tri.incidents] == ["news-1"]
    assert tri.ecartes == {"news-2": "avis", "news-3": "nom"}
    # Sorti du flux, il reste tant que la reprise est là ; reprise retirée du fichier, il sort au passage suivant.
    archive = {i.id: i for i in tri.incidents}
    assert [i.id for i in trier(archive, [], MAINTENANT, None, None, corrections).incidents] == ["news-1"]
    assert trier(archive, [], MAINTENANT).incidents == []


@pytest.mark.parametrize(
    ("titre", "lien"),
    [
        ("ADOLESCENTE RECHERCHEE A NYON", "https://www.vd.ch/actualites/actualite/news/1-appel"),
        ("APPEL A TEMOIN", "https://www.vd.ch/actualites/actualite/news/1-un-adolescent-recherche"),
        # Un corps retrouvé reste un avis quand son lien ou ses mots le disent.
        ("Homme retrouvé sans vie à Nyon", "https://www.vd.ch/actualites/actualite/news/1-disparition-inquietante"),
        ("Disparition à Bex : la personne retrouvée sans vie", "https://www.vd.ch/actualites/actualite/news/1-appel"),
        ("Avril, 14 ans, n'a pas été revue depuis lundi à Nyon", "https://www.vd.ch/actualites/actualite/news/1-appel"),
        ("Glion Chailly, 82 ans, a regagné son domicile", "https://www.vd.ch/actualites/actualite/news/1-appel"),
    ],
)
def test_un_avis_sans_accents_titre_en_capitales_ou_lien_seul_est_reconnu(titre, lien):
    assert est_avis_de_disparition(titre, lien)


@pytest.mark.parametrize(
    "titre",
    [
        "Fugue d'une adolescente à Payerne",
        "Un adolescent fugueur recherché",
        "Personne retrouvée saine et sauve à Bex",
        "Une femme portée manquante à Aigle",
        "Avez-vous vu cet homme ?",
        "Sans nouvelles d'un randonneur",
        "Il n'a plus donné de nouvelles depuis lundi",
        "Léa, 14 ans, n'est pas rentrée à son domicile de Nyon",
        "Qui a vu Léa ?",
        "Un adolescent introuvable depuis lundi",
        "Un adolescent recherché",
        # Tour 4 du juge : un départ ou un retour, sans les mots de la liste d'avant.
        "Lucas (16 ans) a quitté son domicile de Renens",
        "Jean-Pierre a été vu pour la dernière fois à Bex",
        "Un octogénaire de Pully a quitté son domicile – Appel à témoins",
        "Appel à témoins : une adolescente de 15 ans a quitté son foyer à Lausanne",
        "Une résidente d'un EMS de Morges n'a pas regagné son établissement",
        "Inquiétude pour un homme de 82 ans à Vevey",
        "L'adolescente de Gland est rentrée chez elle",
    ],
)
def test_un_avis_formule_autrement_est_reconnu_par_son_titre_seul(titre):
    assert est_avis_de_disparition(titre, "https://www.vd.ch/actualites/actualite/news/1-x")


@pytest.mark.parametrize("titre", ["Témoins : appelez le 021 644 44 44", "Contact : police@vd.ch"])
def test_un_titre_que_le_masquage_changerait_est_ecarte_meme_sans_nom(titre):
    # Des coordonnées, que le masquage remplace, sans deux mots à majuscule de suite.
    assert motif_d_ecart(titre, lien_de("news-1", titre)) == "nom"


def test_un_incident_archive_date_dans_le_futur_sort():
    [futur] = importer({}, [communique("news-1", "Accident à Nyon", -0.5)], MAINTENANT)
    futur = futur.model_copy(update={"date": MAINTENANT + timedelta(days=3)})
    assert importer({"news-1": futur}, [], MAINTENANT) == []


def test_le_guid_d_un_element_illisible_compte_comme_vu():
    lecture = lire_flux(
        flux(element("news-7", "Accident à Aigle", date="pas une date"), element("news-8", "Vol à Bex"))
    )
    assert [c.id for c in lecture.communiques] == ["news-8"]
    assert lecture.illisibles == 1 and lecture.vus == {"news-7", "news-8"}


def test_un_lien_dont_la_fin_n_est_pas_tiree_du_titre_est_ecarte():
    # Le titre a changé depuis la première publication : la fin du lien garde l'ancien, qui peut nommer quelqu'un.
    ancien = "https://www.vd.ch/actualites/actualite/news/2-brigandage-a-renens-m-jean-dupont-interpelle"
    assert motif_d_ecart("Brigandage à Renens : un homme interpellé", ancien) == "lien"
    assert motif_d_ecart("Brigandage à Renens", "https://example.org/news/2-brigandage-a-renens") == "lien"
    assert motif_d_ecart("Brigandage à Renens", "https://www.vd.ch/actualites/news/2") == "lien"


def test_le_texte_du_communique_n_est_jamais_ecrit(tmp_path):
    contenu = flux(element("news-1", "Accident à Payerne", description="SECRET-DU-COMMUNIQUE"))
    client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=contenu)))
    importer_les_incidents(tmp_path, client, MAINTENANT)
    ecrit = (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8")
    assert "SECRET" not in ecrit and "Payerne" in ecrit


# --- Fenêtre de 90 jours, ordre, doublons ----------------------------------------------------------------------


def test_la_fenetre_garde_90_jours_et_rien_de_plus_vieux():
    dedans, limite, dehors = (communique("a", "Vol à Bex", 10), communique("b", "Vol à Nyon", FENETRE.days),
                              communique("c", "Vol à Aigle", 91))
    garde = importer({}, [dedans, limite, dehors], MAINTENANT)
    assert [i.id for i in garde] == ["a", "b"]
    # Le passage suivant, 2 jours plus tard : « b » sort, même absent du flux.
    archive = {i.id: i for i in garde}
    assert [i.id for i in importer(archive, [], MAINTENANT + timedelta(days=2))] == ["a"]


def test_ce_qui_sort_du_flux_reste_dans_l_archive_tant_qu_il_est_dans_la_fenetre():
    archive = {i.id: i for i in importer({}, [communique("vieux", "Accident à Aigle", 40)], MAINTENANT)}
    garde = importer(archive, [communique("neuf", "Accident à Payerne", 1)], MAINTENANT)
    assert [i.id for i in garde] == ["neuf", "vieux"]


def test_un_communique_relu_remplace_l_incident_du_meme_guid():
    archive = {i.id: i for i in importer({}, [communique("x", "Accident à Aigle")], MAINTENANT)}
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


@pytest.mark.parametrize(
    ("titre", "lien"),
    [
        ("Incendie à Château-d'Œx", "chateau-d-oex"),  # apostrophe en tiret
        ("Incendie à Château-d'Œx", "chateau-doex"),  # apostrophe retirée
        ("Fausse manœuvre à Bex", "fausse-manoeuvre-a-bex"),
        ("Fausse manœuvre à Bex", "fausse-manuvre-a-bex"),
        ("Fausse manœuvre à Bex", "fausse-manouvre-a-bex"),
    ],
)
def test_un_lien_tire_d_un_titre_a_ligature_ou_apostrophe_suit_le_titre(titre, lien):
    assert motif_d_ecart(titre, f"https://www.vd.ch/actualites/actualite/news/12345-{lien}") is None


def test_seuls_les_motifs_qui_pourraient_nommer_quelqu_un_comptent_comme_non_repris():
    ecartes = {"a": "avis", "b": "nom", "c": "lien", "d": "retrait", "e": "date", "f": "schéma"}
    assert non_repris(ecartes) == 3


def test_le_fichier_dit_combien_de_communiques_lus_ne_sont_pas_repris(tmp_path):
    client = client_qui_rend(
        httpx.Response(
            200,
            content=flux(
                element("news-1", "Disparition de Paul Martin"),
                element("news-2", "Décès de Paul Martin à Bex"),
                element("news-3", "Accident à Aigle"),
            ),
        )
    )
    importer_les_incidents(tmp_path, client, MAINTENANT)
    fichier = FichierIncidents.model_validate_json((tmp_path / FICHIER_INCIDENTS).read_bytes())
    assert (fichier.lus, fichier.non_repris, len(fichier.incidents)) == (3, 2, 1)
    assert "martin" not in (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8").lower()
    # Le même flux sans l'avis : la liste ne change pas, les nombres si ; le fichier est réécrit.
    client = client_qui_rend(
        httpx.Response(200, content=flux(element("news-2", "Décès de Paul Martin à Bex"), element("news-3", "Accident à Aigle")))
    )
    assert importer_les_incidents(tmp_path, client, MAINTENANT).ecrit
    fichier = FichierIncidents.model_validate_json((tmp_path / FICHIER_INCIDENTS).read_bytes())
    assert (fichier.lus, fichier.non_repris) == (2, 1)


def test_le_passage_ecrit_incidents_json_puis_ne_reecrit_rien_au_meme_flux(tmp_path):
    client = client_qui_rend(httpx.Response(200, content=ECHANTILLON.read_bytes()))
    bilan = importer_les_incidents(tmp_path, client, MAINTENANT)
    assert bilan.motif is None and bilan.ecrit and bilan.incidents == 29 and bilan.rattaches == 16
    fichier = FichierIncidents.model_validate_json((tmp_path / FICHIER_INCIDENTS).read_bytes())
    assert fichier.version == 1 and fichier.genere == MAINTENANT
    assert (fichier.lus, fichier.non_repris) == (30, 1)
    assert bilan.ecartes == {"news-26858": "avis"}
    assert [i.date for i in fichier.incidents] == sorted((i.date for i in fichier.incidents), reverse=True)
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


@pytest.mark.parametrize("contenu", ["existant", json.dumps({"version": 2, "incidents": []})])
def test_une_archive_illisible_n_est_pas_ecrasee(tmp_path, contenu):
    """Tronquée ou d'une autre version : l'écraser perdrait les Incidents sortis du flux."""
    (tmp_path / FICHIER_INCIDENTS).write_text(contenu, encoding="utf-8")
    client = client_qui_rend(httpx.Response(200, content=ECHANTILLON.read_bytes()))
    bilan = importer_les_incidents(tmp_path, client, MAINTENANT)
    assert bilan.motif == "incidents.json illisible" and not bilan.ecrit
    assert (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8") == contenu
    with pytest.raises(ArchiveIllisible):
        lire_archive(tmp_path)


def test_un_communique_retire_du_flux_sort_mais_pas_ce_qui_en_sort_par_le_bas():
    flux1 = [
        communique("news-5", "Accident à Aigle", 1),
        communique("news-4", "Accident à Bex", 10),
        communique("news-3", "Accident à Nyon", 40),
    ]
    archive = {i.id: i for i in importer({}, flux1, MAINTENANT)}
    # La police retire news-4, plus récent que le plus ancien communiqué du flux (news-2) : il sort. news-3, plus
    # ancien, est sorti par le bas (le flux ne garde que ses derniers communiqués) : il reste.
    flux2 = [
        communique("news-6", "Accident à Rolle", 0.5),
        communique("news-5", "Accident à Aigle", 1),
        communique("news-2", "Accident à Morges", 30),
    ]
    tri = trier(archive, flux2, MAINTENANT)
    assert [i.id for i in tri.incidents] == ["news-6", "news-5", "news-2", "news-3"]
    # Un élément devenu illisible reste dans le flux (`vus`) : son Incident n'est pas pris pour retiré.
    tri = trier(archive, flux2, MAINTENANT, vus={"news-6", "news-5", "news-4", "news-2"})
    assert [i.id for i in tri.incidents] == ["news-6", "news-5", "news-4", "news-2", "news-3"]


def test_un_communique_date_de_plus_d_un_jour_dans_le_futur_n_est_pas_lu():
    futur = communique("news-1", "Accident à Nyon", -3)
    demain = communique("news-2", "Accident à Bex", -0.5)  # horloge du serveur un peu en avance : lu
    tri = trier({}, [futur, demain], MAINTENANT)
    assert [i.id for i in tri.incidents] == ["news-2"] and tri.ecartes == {"news-1": "date"}


def test_un_titre_trop_long_une_fois_lu_ne_casse_pas_le_passage(tmp_path):
    titre = ("M. Al " * 60)[:299]  # le masquage l'allongerait au-delà de 300 caractères
    client = client_qui_rend(
        httpx.Response(200, content=flux(element("news-1", titre), element("news-2", "Accident à Aigle")))
    )
    bilan = importer_les_incidents(tmp_path, client, MAINTENANT)
    assert bilan.motif is None and bilan.incidents == 1 and bilan.ecartes == {"news-1": "nom"}


def test_une_reponse_trop_lourde_est_coupee_en_cours_de_lecture(tmp_path):
    lus = []

    def morceaux():
        for _ in range(100):
            lus.append(1)
            yield b"x" * 100_000

    client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=morceaux())))
    assert importer_les_incidents(tmp_path, client, MAINTENANT).motif == "réponse trop lourde"
    assert len(lus) <= MAX_OCTETS // 100_000 + 1


# --- Retraits et corrections (ADR 0007, ADR 0016) : sous la clé `polcant/<guid>` ---------------------------------


def ecrire_json(depot: Path, nom: str, contenu: object) -> None:
    (depot / nom).write_text(json.dumps(contenu, ensure_ascii=False), encoding="utf-8")


RETRAIT_PAYERNE = {
    "element": "polcant/news-26822",
    "cible": "titre",
    "texte": "Accident de la circulation dans la Broye",
    "date": "2026-12-11",
}


def test_un_retrait_retire_l_incident_et_tient_quand_le_flux_le_redonne(tmp_path):
    ecrire_json(tmp_path, "retraits.json", [RETRAIT_PAYERNE])
    client = client_qui_rend(httpx.Response(200, content=ECHANTILLON.read_bytes()))
    for heure in (0, 3):  # le communiqué reste dans le flux : chaque passage le relit
        bilan = importer_les_incidents(tmp_path, client, MAINTENANT + timedelta(hours=heure))
        assert bilan.motif is None and bilan.ecartes["news-26822"] == "retrait"
        texte = (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8")
        assert "news-26822" not in texte and "payerne" not in texte.lower().split("news-26793")[0]


@pytest.mark.parametrize("cible", ["titre", "nom", "point:1"])
def test_un_retrait_retire_aussi_un_incident_sorti_du_flux_quelle_que_soit_sa_cible(cible):
    archive = {i.id: i for i in importer({}, [communique("news-1", "Bagarre à Aigle")], MAINTENANT)}
    retrait = Retrait.model_validate({**RETRAIT_PAYERNE, "element": "polcant/news-1", "cible": cible})
    tri = trier(archive, [communique("news-2", "Vol à Bex")], MAINTENANT, retraits={"polcant/news-1": [retrait]})
    assert [i.id for i in tri.incidents] == ["news-2"] and tri.ecartes == {"news-1": "retrait"}


def test_une_correction_n_ajoute_qu_une_commune_que_le_site_connait():
    correction = Correction(objet="polcant/news-1", ajouter=[9999, 5402], note="n")
    [i] = importer(
        {}, [communique("news-1", "Accident à Aigle")], MAINTENANT, corrections={"polcant/news-1": correction}
    )
    assert i.communes == [5401, 5402]


def test_une_correction_retire_et_ajoute_des_communes_puis_se_defait():
    plans = communique("news-26701", "Accident de la circulation aux Plans-sur-Bex et à Aigle")
    correction = Correction(objet="polcant/news-26701", ajouter=[5402, 5402], retirer=[5401], note="hameau de Bex")
    [i] = importer({}, [plans], MAINTENANT, corrections={"polcant/news-26701": correction})
    assert i.communes == [5402]
    # La correction retirée du fichier : l'Incident déjà gardé reprend les communes de son titre.
    [j] = importer({i.id: i}, [], MAINTENANT)
    assert j.communes == [5401]


def test_une_cle_d_un_autre_incident_ne_change_rien():
    correction = Correction(objet="polcant/autre", ajouter=[5402], note="n")
    [i] = importer({}, [communique("x", "Accident à Aigle")], MAINTENANT, corrections={"polcant/autre": correction})
    assert i.communes == [5401]


@pytest.mark.parametrize("nom", ["retraits.json", "corrections.json"])
def test_un_fichier_de_retraits_ou_de_corrections_invalide_ne_touche_a_rien(tmp_path, nom):
    (tmp_path / FICHIER_INCIDENTS).write_text("existant", encoding="utf-8")
    ecrire_json(tmp_path, nom, [{"element": "pas une clé"}])
    bilan = importer_les_incidents(
        tmp_path, client_qui_rend(httpx.Response(200, content=ECHANTILLON.read_bytes())), MAINTENANT
    )
    assert bilan.motif == f"{nom} invalide" and not bilan.ecrit
    assert (tmp_path / FICHIER_INCIDENTS).read_text(encoding="utf-8") == "existant"


@pytest.mark.parametrize(
    ("titre", "attendu"),
    [
        ("Paléo Festival Nyon : bilan", "entité Nyon : bilan"),  # l'entité lue n'est pas relue par « Festival »
        ("Accident à la Vallée de Joux", "Accident à la entité"),
        ("Tempête Ciara : dégâts à Bex", "entité : dégâts à Bex"),
        ("Jean Dupont blessé", "Jean Dupont blessé"),
    ],
)
def test_les_entites_sont_masquees_une_seule_fois(titre: str, attendu: str) -> None:
    assert sans_entites(titre) == attendu


ARCHIVE = Path(__file__).parent / "echantillon-polcant" / "archive-titres.tsv"


def test_sur_l_archive_la_regle_des_noms_retient_au_plus_un_communique_ordinaire_sur_dix():
    """Les titres ordinaires (ni avis, ni nom) de 84 pages de l'archive de vd.ch, juillet 2021 à décembre 2026, lus
    le 11 décembre 2026. Les listes en ont été écrites : ce test garde ce qu'elles savent (au plus un communiqué
    ordinaire sur dix retenu), il ne mesure pas un titre jamais lu. Mesuré sur des titres que les listes n'avaient pas
    lus : 4 retenus sur 49 (août à décembre 2026), 19 sur 114 (avril à décembre 2022, tour 7 du juge), 28 sur 120
    (novembre 2020 à juillet 2021, pages 85 à 96, jamais lues ni ajoutées ici)."""
    titres = [ligne.split("\t", 1)[1] for ligne in ARCHIVE.read_text(encoding="utf-8").splitlines() if ligne]
    assert len(titres) >= 500
    retenus = [t for t in titres if motif_d_ecart(t, lien_de("news-1", t)) is not None]
    assert len(retenus) * 10 <= len(titres), retenus[:20]


@pytest.mark.parametrize(
    "titre",
    [
        # Tour 6 du juge : une commune comme la police l'écrit, une localité, un trajet, des caractères de saisie.
        "Accident mortel de la circulation à St-Cergue",
        "Un homme gravement blessé à Ste-Croix",
        "Accident grave de la circulation au Mont-sur-Lausanne",
        "« Via Sicura » : un délit de chauffard relevé sur la Commune du Chenit",
        "Panne du réseau téléphonique dans la Commune de Blonay-St-Légier",
        "Accident de travail aux Diablerets",
        "Accident mortel de la circulation à L'Etivaz",
        "Accident de travail dans la Grande Eau à Vers-l‘Eglise",
        "\u200bTour de Romandie : perturbations",
        "Villeneuve, accident mortel sur la ligne CFF Villeneuve – Roche.",
        "Accident mortel sur la semi-autoroute A9b Essert-Pittet/Vallorbe",
        "Débordements lors du match de Super League Lausanne-Sport – FC Servette",
    ],
)
def test_une_commune_ecrite_comme_la_police_une_localite_ou_un_trajet_sont_connus(titre):
    assert not nom_probable(titre)


@pytest.mark.parametrize(
    "titre",
    [
        "Homme sans vie retrouvé dans la Thièle à Yverdon-les-Bains",
        "Accident de baignade à Montreux – la personne a été retrouvée, décédée",
    ],
)
def test_un_corps_retrouve_n_est_pas_un_avis_meme_quand_le_lien_n_a_plus_ses_mots(titre):
    assert not est_avis_de_disparition(titre, "https://www.vd.ch/actualites/actualite/news/1-appel-a-temoins")


def test_la_commande_locale_applique_un_retrait_et_le_dit_sans_le_titre(tmp_path, monkeypatch, capsys):
    """La vérification de `docs/retrait.md`, étape 3 : l'import des conseils ne touche pas `incidents.json`."""
    retrait = {"element": "polcant/news-1", "cible": "titre", "texte": "-", "date": "2027-01-02"}
    (tmp_path / "retraits.json").write_text(json.dumps([retrait]), encoding="utf-8")
    hier = format_datetime(datetime.now(UTC) - timedelta(days=1))
    contenu = flux(element("news-1", "Accident à Aigle", hier), element("news-2", "Accident à Bex", hier))
    monkeypatch.setattr(incidents, "telecharger", lambda client: contenu)

    incidents.main(["--depot", str(tmp_path)])

    sortie = capsys.readouterr().out
    assert "polcant/news-1 : retrait" in sortie and "Aigle" not in sortie
    assert set(lire_archive(tmp_path)) == {"news-2"}


def test_la_commande_locale_echoue_quand_rien_n_est_ecrit(tmp_path, monkeypatch):
    monkeypatch.setattr(incidents, "telecharger", lambda client: b"<rss><channel></channel></rss>")
    with pytest.raises(SystemExit, match="flux vide"):
        incidents.main(["--depot", str(tmp_path)])
    assert not (tmp_path / FICHIER_INCIDENTS).exists()
