---
name: Vigie Vaud
last_updated: 2026-12-14
---

# Vigie Vaud Strategy

## Purpose

Ce qui se passe dans une commune vaudoise est public, mais éparpillé entre des dizaines de sites, et chaque commune
le publie à sa façon : 300 sites, des plateformes diverses, des PDF. Personne ne peut le lire d'un seul coup.

## Positioning

Le local vaudois, ramené à la commune : chaque source, quel que soit son format, est rattachée aux communes qu'elle
concerne, avec les mêmes rubriques sous la même forme pour les 300 communes. Ce qui est propre au canton sans toucher
une commune vient ensuite ; le national et l'international restent dehors.

## Users

**Primary:** Le·la citoyen·ne curieux·se - revient régulièrement, chaque semaine par exemple, voir ce qui a changé
dans sa commune, pour en suivre la vie sans lire dix sites.

## Boundaries

- Ni national ni international : seul le local vaudois entre, communal d'abord, cantonal ensuite.
- Pas d'alertes par courriel ni de compte pour l'instant ; à revoir seulement si la courbe des fiches communes stagne.
- Vaud seul, en français seul, sans rien préparer pour d'autres cantons ou d'autres langues (ADR 0001).
- Ni publicité, ni prise de position, ni IA dans le MVP (ADR 0002 et 0003).

_Resist a change when:_ ce qu'il apporte ne se rattache ni à une commune vaudoise ni au canton, ou qu'il oblige à
garder quelque chose sur le visiteur.

## Key metrics

- **Communes couvertes** - couche par couche, la part des 300 communes qu'une source couvre ; on regarde la couche
  la plus faible. Page Sources par commune (`/couverture`), mesurée par les sondes du cron.
- **Sources en panne** - nombre de sources en panne et durée de leurs pannes ; issues « Panne : … » du dépôt de
  données.
- **Fiches communes vues** - pages vues sur `/commune/<slug>` par semaine, et nombre de communes distinctes ;
  GoatCounter. Lue comme une courbe : un plancher stable entre les pics tient lieu de retour, que GoatCounter ne
  distingue pas d'une première visite.
- **Fraîcheur** - délai entre la publication à la source et son apparition sur Vigie Vaud, rubrique par rubrique ;
  badges de fraîcheur.

## Tracks

### Nouvelles rubriques

Ajouter des sujets locaux pour tout le canton : presse, météo, radios, environnement. Cet axe passe en premier : une
rubrique de plus partout vaut mieux que deux villes de plus.

_Why it serves the approach:_ chaque rubrique ajoutée partout élargit ce que la fiche commune rassemble, pour les 300
communes à la fois.

### Couverture communale

Faire entrer les conseils communaux de chaque plateforme, puis les villes sur mesure, pour rapprocher chaque couche
des 300 communes.

_Why it serves the approach:_ « la même forme pour les 300 communes » n'est vrai que si la couche la plus faible
progresse.

### Fiabilité des sources

Sondes, Couverture, fraîcheur et reprise des pannes : ce qui est affiché reste juste et daté.

_Why it serves the approach:_ avec des centaines de sources inégales, la même forme partout ne tient que si les pannes
se voient et se réparent.

### Lecture de la carte

Sommaire, fiche commune, sujet choisi, téléphone : le coup d'œil hebdomadaire se fait en quelques secondes.

_Why it serves the approach:_ le·la citoyen·ne curieux·se revient pour voir ce qui a changé ; la carte doit le
montrer sans qu'il faille chercher.

## Brand

**One-liner:** Ce qui se passe dans votre commune.
