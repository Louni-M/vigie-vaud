"""Propriétés de l'import des Incidents (ADR 0021), tirées au hasard sur des suites de passages du cron.

Ce qui ne doit pas casser : aucun particulier nommé (ni dans le titre, ni dans le lien) et aucun avis de disparition
dans `incidents.json`. Chaque suite simule la police qui publie, corrige un titre ou retire un communiqué, et un flux
qui ne montre que ses derniers communiqués ; les passages s'enchaînent, l'archive de l'un étant celle du suivant. Le
stock de titres plante des noms (avec et sans civilité, en capitales, entre guillemets), des avis de disparition (par
le lien ou par le titre), des liens dont la fin garde un nom, des dates futures et hors fenêtre. Après chaque passage :

- état : une liste d'Incidents, un par `guid`, du plus récent au plus ancien ;
- transition : `trier(archive, flux, maintenant, retraits, corrections, vus)` ;
- préconditions : un communiqué écarté (`motif_d_ecart`), retiré (`retraits.json`), daté de plus d'un jour dans le
  futur ou hors fenêtre n'entre pas ;
- postconditions : chaque autre communiqué du flux est là, avec son titre, sa date, son lien et les communes de son
  titre, corrigées ; un Incident archivé reste s'il est sorti du flux par le bas, sort s'il en a été retiré plus haut ;
- invariants : aucun avis, aucun nom planté dans tout le fichier, rien hors fenêtre ; un second passage au même flux
  ne change rien ;
- vivacité : un Incident qui a passé ses 90 jours sort au passage suivant (en supposant que le cron passe).

Niveau : échantillonné (`TIRAGES` suites, graine fixe), pas exhaustif. `test_les_tirages_couvrent_chaque_branche`
montre que les suites passent par chaque branche de l'archive.
"""

from __future__ import annotations

import json
import random
import re
from collections import Counter
from datetime import UTC, datetime, timedelta

import pytest

from incidents import (
    AVANCE_MAX,
    FENETRE,
    VOCABULAIRE,
    Communique,
    cle,
    motif_d_ecart,
    nom_probable,
    numeros_ofs,
    trier,
)
from rattachement import COMMUNES_JSON, plier, rattacher
from schema import Correction, FichierIncidents, Incident, Retrait

GRAINE = 20261211
TIRAGES = 300
PASSAGES = 8
DEBUT = datetime(2026, 9, 1, 8, 0, tzinfo=UTC)

# Les noms plantés : jamais nulle part dans le fichier, en minuscules (titre et lien compris).
NOMS = ("dupont", "rochat", "favre")
TITRES = (
    "Accident de la circulation à Payerne",
    "Cambriolage dans un commerce à Aigle",
    "Manifestation en Ville de Lausanne",
    "Escroqueries : plusieurs interpellations dans le canton",
    "Accident mortel à Saint-Saphorin (Lavaux)",
    "Cambriolages sur La Côte",
    "Accident à Moudon : M. Jean Dupont blessé",  # civilité
    "Avez-vous vu Claire Rochat ?",  # avis, sans civilité
    "Agression à Yverdon-les-Bains : Paul FAVRE entendu",  # capitales
    "« Jean Dupont » interpellé à Nyon",  # guillemets
    "Décès de Paul Favre dans un accident à Bex",
    "Disparition de Jeanne Rochat à Aigle",  # avis par le titre
    "Fugue d'une adolescente à Payerne",  # avis par le titre
    "APPEL A TEMOIN",  # avis seulement si son lien le dit
)


def _lien(n: int, titre: str, h: random.Random) -> str:
    base = f"https://www.vd.ch/actualites/actualite/news/{n}-"
    tirage = h.random()
    if tirage < 0.08:
        return base + "avis-de-disparition"
    if tirage < 0.16:
        return base + "brigandage-m-jean-dupont-interpelle"  # la fin d'un ancien titre
    mots = re.findall(r"[a-z0-9]+", re.sub(r"['’]", "", plier(titre).lower()))
    return base + ("-".join(mots) or "x")


def _retraits(h: random.Random, ids: list[int]) -> dict[str, list[Retrait]]:
    retraits: dict[str, list[Retrait]] = {}
    for n in h.sample(ids, min(len(ids), h.randrange(0, 3))):
        cible = h.choice(("titre", "nom"))
        retraits[cle(f"news-{n}")] = [Retrait(element=cle(f"news-{n}"), cible=cible, texte="x", date=DEBUT.date())]
    return retraits


def _corrections(h: random.Random, ids: list[int]) -> dict[str, Correction]:
    return {
        cle(f"news-{n}"): Correction(
            objet=cle(f"news-{n}"),
            retirer=h.sample([5822, 5401, 5586], h.randrange(0, 2)),
            ajouter=h.sample([5402, 5822, 5938, 9999], h.randrange(0, 3)),  # 9999 : inconnue du site
            note="tirage",
        )
        for n in h.sample(ids, min(len(ids), h.randrange(0, 3)))
    }


def _communes(titre: str, correction: Correction | None) -> list[int]:
    """Les communes qu'un Incident gardé doit avoir, d'après la règle écrite dans l'ADR 0021."""
    communes = [x.ofs for x in rattacher(titre, "titre")]
    if correction is not None:
        communes = [o for o in communes if o not in correction.retirer]
        communes += [o for o in dict.fromkeys(correction.ajouter) if o not in communes and o in numeros_ofs()]
    return communes


def _verifier(avant, flux, vus, maintenant, retraits, corrections, resultat, branches: Counter) -> None:
    limite, futur = maintenant - FENETRE, maintenant + AVANCE_MAX
    par_id = {i.id: i for i in resultat}
    # État : un Incident par guid, du plus récent au plus ancien.
    assert len(par_id) == len(resultat), "guid en double"
    assert resultat == sorted(resultat, key=lambda i: (i.date, i.id), reverse=True), "ordre"
    # Ce qui ne doit pas casser, sur tout le fichier tel qu'il serait écrit : ni avis, ni nom planté.
    texte = FichierIncidents(version=1, genere=maintenant, incidents=resultat).model_dump_json().lower()
    assert not any(nom in texte for nom in NOMS), "nom planté dans le fichier"
    for i in resultat:
        assert motif_d_ecart(i.titre, i.lien) is None, f"communiqué à écarter gardé : {i.id}"
        assert limite <= i.date <= futur, f"hors fenêtre : {i.id}"
        assert cle(i.id) not in retraits, f"Incident retiré gardé : {i.id}"
        assert i.communes == _communes(i.titre, corrections.get(cle(i.id))), f"communes : {i.id}"
    # Le flux : le dernier communiqué de chaque guid décide.
    dernier = {c.id: c for c in flux}
    for c in dernier.values():
        if motif_d_ecart(c.titre, c.lien) or c.date > futur or cle(c.id) in retraits or c.date < limite:
            assert c.id not in par_id or (c.date < limite and par_id[c.id].date >= limite), f"gardé : {c.id}"
            branches["flux écarté"] += 1
        else:
            assert c.id in par_id, f"communiqué gardable perdu : {c.id}"
            assert (par_id[c.id].titre, par_id[c.id].date, par_id[c.id].lien) == (c.titre, c.date, c.lien), c.id
            branches["flux gardé"] += 1
    # L'archive : ce qui n'est plus dans le flux.
    plus_ancien = min((c.date for c in flux), default=None)
    for i in avant.values():
        if i.id in dernier:
            continue
        retire = plus_ancien is not None and i.date > plus_ancien and i.id not in vus
        if retire:
            assert i.id not in par_id, f"Incident retiré du flux gardé : {i.id}"
            branches["archive retirée du flux"] += 1
        elif not (limite <= i.date <= futur) or cle(i.id) in retraits:
            assert i.id not in par_id, f"Incident archivé pas sorti : {i.id}"
            branches["archive sortie (fenêtre ou retrait)"] += 1
        else:
            assert i.id in par_id, f"Incident sorti du flux par le bas perdu : {i.id}"
            assert (par_id[i.id].titre, par_id[i.id].date, par_id[i.id].lien) == (i.titre, i.date, i.lien), i.id
            branches["archive gardée"] += 1
    # Idempotence : relire le même flux au même instant ne change rien (aucun commit).
    encore = trier(par_id, flux, maintenant, None, retraits, corrections, vus).incidents
    assert encore == resultat, "un second passage au même flux change le fichier"


def _suite(tirage: int, branches: Counter) -> None:
    """Une suite de passages : la police publie, corrige un titre ou retire ; le flux montre ses derniers communiqués."""
    h = random.Random(GRAINE + tirage)
    publies: dict[int, Communique] = {}  # ce que la police montre, par n°
    archive: dict[str, Incident] = {}
    maintenant = DEBUT
    prochain = 1
    retraits: dict[str, list[Retrait]] = {}
    corrections: dict[str, Correction] = {}
    for _ in range(PASSAGES):
        maintenant += timedelta(days=h.choice((0.2, 1, 3, 7, 30, 95)))
        for _ in range(h.randrange(0, 4)):  # nouveaux communiqués, dont certains datés dans le futur
            titre = h.choice(TITRES)
            date = maintenant - timedelta(days=h.uniform(-3, 2))
            publies[prochain] = Communique(f"news-{prochain}", titre, date, _lien(prochain, titre, h))
            prochain += 1
        if publies and h.random() < 0.3:  # un titre corrigé par la police : même guid, même lien
            n = h.choice(list(publies))
            publies[n] = Communique(publies[n].id, h.choice(TITRES), publies[n].date, publies[n].lien)
        if len(publies) > 2 and h.random() < 0.3:  # un communiqué retiré par la police
            del publies[h.choice(sorted(publies)[1:])]
        if h.random() < 0.3:  # un retrait ou une correction écrits entre deux passages
            retraits = _retraits(h, list(range(1, prochain)))
            corrections = _corrections(h, list(range(1, prochain)))
        taille = h.randrange(2, 7)
        flux = sorted(publies.values(), key=lambda c: c.date, reverse=True)[:taille]
        vus = {c.id for c in flux}
        if h.random() < 0.15 and publies:  # un élément devenu illisible : son guid reste dans le flux
            vus.add(h.choice(list(publies.values())).id)
        resultat = trier(archive, flux, maintenant, None, retraits, corrections, vus).incidents
        _verifier(archive, flux, vus, maintenant, retraits, corrections, resultat, branches)
        archive = {i.id: i for i in resultat}


@pytest.mark.parametrize("tirage", range(TIRAGES))
def test_les_proprietes_tiennent_sur_une_suite_de_passages(tirage):
    _suite(tirage, Counter())


def test_les_tirages_couvrent_chaque_branche():
    branches: Counter = Counter()
    for tirage in range(TIRAGES):
        _suite(tirage, branches)
    print(json.dumps(branches, ensure_ascii=False))
    for branche in (
        "flux gardé",
        "flux écarté",
        "archive gardée",
        "archive retirée du flux",
        "archive sortie (fenêtre ou retrait)",
    ):
        assert branches[branche] >= 20, (branche, branches)


# --- La règle fermée des noms (tour 5 du juge) ----------------------------------------------------------------------
# Propriété : un titre fait de mots connus (communes, `VOCABULAIRE`, en minuscules, à majuscule ou en capitales) et
# d'un mot à majuscule tiré au hasard hors de ces listes (un prénom, un nom, en capitales ou en initiale), à n'importe
# quelle place, n'est jamais écrit ; sans ce mot, `nom_probable` ne le retient pas. Échantillonné, graine fixe.

_LETTRES = "abcdefghijklmnopqrstuvwxyzéèï"


def _lien_tire_du(titre: str) -> str:
    plie = re.sub(r"['’]", "", plier(titre).lower())
    return "https://www.vd.ch/actualites/actualite/news/1-" + "-".join(re.findall(r"[a-z0-9]+", plie))


def _titres_connus_et_inconnu(n: int) -> list[tuple[str, str]]:
    h = random.Random(GRAINE + 5)
    communes = [c["nom"].split(" (")[0] for c in json.loads(COMMUNES_JSON.read_text(encoding="utf-8"))]
    connus_plies = set(VOCABULAIRE) | {re.sub(r"['’]", "", plier(c).lower()) for c in communes}
    mots = sorted(VOCABULAIRE)
    paires = []
    while len(paires) < n:
        titre = []
        # Chaque mot suivi d'une virgule : deux mots connus collés peuvent faire un nom (« Forel interpellé »,
        # « gendarme Forclaz »), que la règle retient, et ce test ne parle que du mot inconnu.
        for _ in range(h.randrange(1, 8)):
            if h.random() < 0.25:
                titre.append(f"à {h.choice(communes)},")
            else:
                mot = h.choice(mots)
                forme = h.random()
                titre.append(f"{mot.upper() if forme < 0.1 else mot.capitalize() if forme < 0.5 else mot},")
        inconnu = "".join(h.choice(_LETTRES) for _ in range(h.randrange(3, 10)))
        if plier(inconnu) in connus_plies:
            continue
        forme = h.random()
        inconnu = inconnu.upper() if forme < 0.2 else f"{inconnu[0].upper()}." if forme < 0.3 else inconnu.capitalize()
        avec = list(titre)
        avec.insert(h.randrange(len(titre) + 1), inconnu)
        paires.append((" ".join(titre), " ".join(avec)))
    return paires


@pytest.mark.parametrize(("connu", "avec_un_inconnu"), _titres_connus_et_inconnu(400))
def test_un_mot_a_majuscule_inconnu_n_est_jamais_ecrit(connu, avec_un_inconnu):
    assert motif_d_ecart(avec_un_inconnu, _lien_tire_du(avec_un_inconnu)) is not None
    assert not nom_probable(connu)  # le masquage (ADR 0007) peut encore le retenir, pas la règle des noms
