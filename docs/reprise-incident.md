# Reprise d'un Incident retenu : marche à suivre

Pour la personne qui tient le projet, quand la liste des Incidents dit « N non repris » (ADR-0021, glossaire :
*Incident*). La règle des noms est fermée : un titre qui a un mot à majuscule qu'elle ne connaît pas (un lieu, une
marque, un nom) n'est pas écrit. Un communiqué retenu à tort se reprend à la main, par son `guid`. Un avis de
disparition ne se reprend jamais.

## 1. Trouver le communiqué retenu

Chaque passage du cron qui importe les Incidents (tous, sauf un rattrapage ciblé) écrit dans le journal de son action (onglet *Actions* du dépôt de **données**,
`vigie-vaud-donnees`, workflow « Cron », étape « Passage du cron ») une ligne par communiqué écarté, avec son motif et
jamais son titre :

```
Incidents : news-27012 écarté (nom)
```

Seul le motif `nom` se reprend. `avis` (un avis de disparition), `lien` (un lien qui ne vient pas du titre),
`date`, `retrait` et `schéma` ne se reprennent pas.

## 2. Lire le communiqué sur vd.ch

Le numéro du `guid` est celui de l'adresse : chercher `news-27012` dans le flux
(`https://www.vd.ch/djes/polcant/flux.rss`) ou ouvrir la liste des communiqués
(`https://www.vd.ch/djes/polcant/communiques-de-presse`). Lire le titre et la fin du lien :

- un lieu, un événement, une marque (« Accident au col du Marchairuz ») : il se reprend ;
- un prénom, un nom, une initiale, même d'une entreprise (« Incendie chez Dupont SA ») : il ne se reprend pas, la
  règle a raison.

Dans le doute, ne pas reprendre : le communiqué reste lisible sur vd.ch.

## 3. Écrire la reprise dans `corrections.json`

Dans le dépôt de données, à la racine, ajouter une entrée (le fichier est une liste ; le créer avec `[]` s'il
n'existe pas) :

```json
{
  "objet": "polcant/news-27012",
  "reprendre": true,
  "note": "lu sur vd.ch le 14 décembre 2026 : le col du Marchairuz, aucun nom"
}
```

La note dit ce qui a été lu, jamais le titre entier ni un nom. Commiter dans le dépôt de données. Le passage
suivant du cron écrit l'Incident ; la ligne « non repris » du volet compte un communiqué de moins.

## 4. Défaire une reprise

Retirer l'entrée de `corrections.json` : l'Incident sort du fichier au passage suivant. Pour retirer un Incident
publié qui nomme quelqu'un, suivre `docs/retrait.md`.

## 5. Ajouter le mot à la règle

Une reprise vaut pour un communiqué. Si le même lieu revient (une localité, un col, une salle), l'ajouter à
`LIEUX` ou à `VOCABULAIRE` dans `pipeline/incidents.py`, jamais un prénom ni un nom de famille, et ajouter le titre
à `pipeline/tests/echantillon-polcant/archive-titres.tsv` : le test de la cible (au plus un communiqué ordinaire
sur dix retenu) le garde.
