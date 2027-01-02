# Trois voies d'accès aux données, sans serveur

Le site n'a pas de serveur. Chaque source passe par l'une de trois voies d'accès (une quatrième, Préparée, s'y est ajoutée
depuis : voir l'amendement) :

1. **Direct**, la voie par défaut : le navigateur appelle la source dès qu'elle le permet (CORS ouvert, pas de
   clé). Pas d'infrastructure, des données toujours à jour, et rien n'est rediffusé. Pour les permis, la norme
   DCG 8401 interdit d'ailleurs la rediffusion des données CAMAC sans autorisation.
2. **Cron** : un workflow GitHub Actions (Python + uv, dans `pipeline/`, toutes les 30 min) pour les flux RSS et
   les scrapers. Il écrit du JSON dans le dépôt de données (voir ADR-0005).
3. **Worker** : un Worker Cloudflare (offre gratuite), seulement en phase 2, pour relayer les API temps réel à
   clé ou sans CORS (DATEX II, GTFS-RT, SIRI-SX), avec un cache commun à tous les visiteurs.

## Conséquences

On ne passe à un vrai serveur que si des alertes ou une recherche plein texte deviennent nécessaires.

## Amendement : les sites communaux hors de GitHub Actions (janvier 2027)

La voie Cron n'est plus un seul workflow. Les sites des communes sont lus par la machine de lecture, un ordinateur du
projet en Suisse, parce que plusieurs d'entre eux ne répondent pas à GitHub Actions (ADR 0023). Ils gardent la voie
d'accès Cron : leurs données passent toujours par le dépôt de données et par le passage du cron qui le publie. Le site
reste sans serveur : la machine ne répond à aucun visiteur.

## Amendement : la voie Préparée

Une quatrième voie s'est ajoutée depuis cette décision, pour les sources qui changent rarement : **Préparée**, une source
transformée une fois en fichier, versionné et publié avec le site (limites des communes, hôtels de ville, Gares de
Didok). Elle ne demande pas non plus de serveur. Le glossaire (*Voie d'accès*) tient la liste à jour.
