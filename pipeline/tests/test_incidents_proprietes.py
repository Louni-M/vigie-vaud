"""Propriétés de l'import des Incidents (ADR 0021), tirées au hasard sur des suites de passages du cron.

Ce qui ne doit pas casser : aucun particulier nommé et aucun avis de disparition dans `incidents.json`. Chaque suite
enchaîne des passages, l'archive de l'un étant celle du suivant, avec des flux tirés d'un petit stock : avis de
disparition (par le lien ou par le titre), noms précédés d'une civilité, `guid` repris d'un passage à l'autre, dates
dans et hors de la fenêtre, retraits et corrections. Après chaque passage :

- état : une liste d'Incidents, un par `guid`, du plus récent au plus ancien ;
- transition : `importer(archive, flux, maintenant, retraits, corrections)` ;
- préconditions : un communiqué hors fenêtre n'entre pas ; un avis de disparition n'entre jamais ;
- postconditions : chaque communiqué gardable du flux est là, avec le titre masqué du flux (ou celui de son retrait)
  et les communes de ce titre, corrigées ;
- invariants : aucun avis de disparition, aucun nom planté, titres déjà masqués, rien hors fenêtre ; un second
  passage au même flux ne change rien ;
- vivacité : un Incident qui a passé ses 90 jours sort au passage suivant (en supposant que le cron passe).

Niveau : échantillonné (`TIRAGES` suites, graine fixe), pas exhaustif.
"""

from __future__ import annotations

import random
from datetime import UTC, datetime, timedelta

import pytest

from incidents import FENETRE, Communique, cle, est_avis_de_disparition, importer
from masquage import masquer
from rattachement import rattacher
from schema import Correction, Incident, Retrait

GRAINE = 20261211
TIRAGES = 300
PASSAGES = 6
DEBUT = datetime(2026, 9, 1, 8, 0, tzinfo=UTC)

# Les noms plantés : jamais dans un titre gardé. Chacun suit une civilité, que le masquage reconnaît.
NOMS = ("Dupont", "Rochat", "Favre")
TITRES = (
    "Accident de la circulation à Payerne",
    "Cambriolage dans un commerce à Aigle",
    "Manifestation en Ville de Lausanne",
    "Escroqueries : plusieurs interpellations dans le canton",
    "Accident à Moudon : M. Jean Dupont blessé",
    "Interpellation de Mme Claire Rochat à Bex",
    "Agression à Yverdon-les-Bains, M. Paul Favre entendu",
    "Appel à témoins : accident de la circulation à Coppet",
    "Disparition de Jeanne Rochat à Aigle",  # avis par le titre
    "Avis de recherche à Payerne",  # avis par le titre
    "Personnes recherchées après un vol à Moudon",  # avis par le titre
    "APPEL A TEMOIN",  # avis seulement si son lien le dit
)
LIENS = (
    "https://www.vd.ch/actualites/actualite/news/{n}-communique",
    "https://www.vd.ch/actualites/actualite/news/{n}-avis-de-disparition",
    "https://www.vd.ch/actualites/actualite/news/{n}-personne-recherchee",
)


def _communique(h: random.Random, maintenant: datetime) -> Communique:
    n = h.randrange(1, 13)  # peu de guid : un même guid revient d'un passage à l'autre, et dans un même flux
    lien = h.choice(LIENS[:1] * 4 + LIENS[1:])
    return Communique(
        id=f"news-{n}",
        titre=h.choice(TITRES),
        # De 10 jours dans le futur (horloge du serveur en avance) à 120 jours avant : dans et hors de la fenêtre.
        date=maintenant - timedelta(days=h.uniform(-10, 120)),
        lien=lien.format(n=n),
    )


def _retraits(h: random.Random) -> dict[str, list[Retrait]]:
    retraits: dict[str, list[Retrait]] = {}
    for n in h.sample(range(1, 13), h.randrange(0, 3)):
        cible = h.choice(("titre", "titre", "nom"))
        texte = h.choice(("Accident à Moudon : [particulier] blessé", "Interpellation de M. Paul Favre à Bex"))
        retraits[cle(f"news-{n}")] = [
            Retrait(element=cle(f"news-{n}"), cible=cible, texte=texte, date=DEBUT.date())
        ]
    return retraits


def _corrections(h: random.Random) -> dict[str, Correction]:
    return {
        cle(f"news-{n}"): Correction(
            objet=cle(f"news-{n}"),
            retirer=h.sample([5822, 5401, 5586], h.randrange(0, 2)),
            ajouter=h.sample([5402, 5822, 5938], h.randrange(0, 3)),
            note="tirage",
        )
        for n in h.sample(range(1, 13), h.randrange(0, 3))
    }


def _attendu(c: Communique, retraits, corrections) -> tuple[str, list[int]]:
    """Le titre et les communes qu'un communiqué gardé doit avoir, d'après la règle écrite dans l'ADR 0021."""
    titre = masquer(c.titre)
    for r in retraits.get(cle(c.id), ()):
        if r.cible == "titre":
            titre = masquer(r.texte)
    communes = [x.ofs for x in rattacher(titre, "titre")]
    correction = corrections.get(cle(c.id))
    if correction is not None:
        communes = [o for o in communes if o not in correction.retirer]
        communes += [o for o in dict.fromkeys(correction.ajouter) if o not in communes]
    return titre, communes


def _verifier(
    avant: dict[str, Incident],
    flux: list[Communique],
    maintenant: datetime,
    retraits,
    corrections,
    resultat: list[Incident],
) -> None:
    limite = maintenant - FENETRE
    par_id = {i.id: i for i in resultat}
    # État : un Incident par guid, du plus récent au plus ancien.
    assert len(par_id) == len(resultat), "guid en double"
    assert resultat == sorted(resultat, key=lambda i: (i.date, i.id), reverse=True), "ordre"
    for i in resultat:
        # Ce qui ne doit pas casser : ni avis de disparition, ni nom planté.
        assert not est_avis_de_disparition(i.titre, i.lien), f"avis de disparition gardé : {i.id}"
        assert not any(nom in i.titre for nom in NOMS), f"nom gardé : {i.titre}"
        assert masquer(i.titre) == i.titre, f"titre non masqué : {i.titre}"
        assert i.date >= limite, f"hors fenêtre : {i.id}"
    # Le dernier communiqué du flux pour chaque guid décide (le flux le remplace dans l'ordre où il vient).
    dernier: dict[str, Communique] = {}
    for c in flux:
        dernier[c.id] = c
    for c in dernier.values():
        if est_avis_de_disparition(c.titre, c.lien):
            assert c.id not in par_id, f"avis du flux gardé : {c.id}"
        elif c.date >= limite:
            assert c.id in par_id, f"communiqué gardable perdu : {c.id}"
            i = par_id[c.id]
            assert (i.titre, i.communes) == _attendu(c, retraits, corrections), f"titre ou communes : {c.id}"
            assert (i.date, i.lien) == (c.date, c.lien), f"date ou lien : {c.id}"
        else:
            # Hors fenêtre dans le flux : un Incident archivé du même guid ne peut pas y être resté non plus.
            assert c.id not in par_id or par_id[c.id].date >= limite
    # L'archive : ce qui n'est pas dans le flux reste tant qu'il est dans la fenêtre, et sort après (vivacité).
    for i in avant.values():
        if i.id in dernier:
            continue
        if i.date >= limite and not est_avis_de_disparition(i.titre, i.lien):
            assert i.id in par_id, f"Incident archivé perdu : {i.id}"
            assert par_id[i.id].date == i.date and par_id[i.id].lien == i.lien
            archive = Communique(id=i.id, titre=i.titre, date=i.date, lien=i.lien)
            assert (par_id[i.id].titre, par_id[i.id].communes) == _attendu(archive, retraits, corrections), i.id
        else:
            assert i.id not in par_id, f"Incident archivé pas sorti : {i.id}"
    # Idempotence : relire le même flux au même instant ne change rien (aucun commit).
    encore = importer({i.id: i for i in resultat}, flux, maintenant, None, retraits, corrections)
    assert encore == resultat, "un second passage au même flux change le fichier"


@pytest.mark.parametrize("tirage", range(TIRAGES))
def test_les_proprietes_tiennent_sur_une_suite_de_passages(tirage):
    h = random.Random(GRAINE + tirage)
    archive: dict[str, Incident] = {}
    maintenant = DEBUT
    retraits = _retraits(h)
    corrections = _corrections(h)
    for _ in range(PASSAGES):
        maintenant += timedelta(days=h.choice((0.2, 1, 7, 30, 95)))
        if h.random() < 0.3:  # un retrait ou une correction écrits entre deux passages
            retraits = _retraits(h)
            corrections = _corrections(h)
        flux = [_communique(h, maintenant) for _ in range(h.randrange(0, 8))]
        resultat = importer(archive, flux, maintenant, None, retraits, corrections)
        _verifier(archive, flux, maintenant, retraits, corrections, resultat)
        archive = {i.id: i for i in resultat}
