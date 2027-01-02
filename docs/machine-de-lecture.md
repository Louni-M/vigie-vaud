# Machine de lecture : marche à suivre

Pour la personne qui tient le projet. La machine de lecture sonde et importe les sites des communes à la place du cron
(ADR 0023, glossaire : *Machine de lecture*, *Lecture des sites*). Ses unités systemd et son lanceur sont dans
`pipeline/machine/`. Ce document ne donne ni son nom, ni son adresse, ni son réseau : le dépôt est public.

Les commandes sont écrites pour Ubuntu 24.04. Celles marquées **machine** se lancent sur la machine, dans un shell de
root (`sudo -i`). Celles marquées **poste** se lancent depuis un clone du dépôt principal, avec `gh` connecté.

## 1. Installer

À faire une fois la PR fusionnée et la branche `cron` avancée à ce commit (README, « Branche cron »).

**Machine.** Le compte, les outils et les unités :

```bash
apt install git openssh-client curl
useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin vigie-lecture
curl -LsSf https://astral.sh/uv/install.sh | env UV_UNMANAGED_INSTALL=/usr/local/bin sh

d=$(mktemp -d) && git clone --depth 1 --branch cron https://github.com/Louni-M/vigie-vaud "$d/code"
cd "$d/code/pipeline/machine"
install -m 644 vigie-lecture.service vigie-lecture.timer vigie-rattrapage@.service /etc/systemd/system/
install -D -m 644 resolv.conf /etc/vigie-lecture/resolv.conf
systemctl daemon-reload
```

**Machine.** La clé de déploiement. Elle est créée en mémoire (`/run`) et n'est gardée que chiffrée :

```bash
mkdir -p -m 700 /etc/credstore.encrypted
d=$(mktemp -d /run/vigie-cle.XXXXXX)
ssh-keygen -q -t ed25519 -N '' -C vigie-lecture -f "$d/cle"
systemd-creds encrypt --name=cle-deploiement "$d/cle" /etc/credstore.encrypted/cle-deploiement
cat "$d/cle.pub"
rm -r "$d"
```

Ajouter la ligne affichée aux clés de déploiement du dépôt de données (`vigie-vaud-donnees`, Settings → Deploy keys), avec
« Allow write access ».

**Machine.** La clé des retraits, collée à l'invite depuis le gestionnaire de mots de passe (elle ne s'affiche pas) :

```bash
systemd-ask-password -n "RETRAITS_CLE :" \
  | systemd-creds encrypt --name=cle-retraits - /etc/credstore.encrypted/cle-retraits
```

Sans elle, les lectures tournent, mais une commune dont une Séance relue porte un retrait à empreinte ne s'importe plus.

Ne pas activer le minuteur avant la fin de la section 3.

## 2. Vérifier le bac à sable

Les tests du dépôt lisent le texte des unités ; seule cette vérification montre que systemd les applique.

**Machine.** Dans un premier terminal, un serveur d'essai qui écoute partout :

```bash
cd "$(mktemp -d)" && python3 -m http.server 8099 --bind 0.0.0.0
```

Dans un second, d'abord hors du bac à sable. Les trois adresses doivent répondre, sinon l'essai ne prouve rien :

```bash
locale=$(hostname -I | cut -d' ' -f1)
for a in 127.0.0.1 127.0.0.53 "$locale"; do curl -sS -m 4 -o /dev/null -w "$a répond\n" "http://$a:8099/"; done
```

Puis dans une copie de l'unité, qui ne change que la commande lancée :

```bash
cat > /etc/vigie-lecture/essai.sh <<'FIN'
for a in 127.0.0.1 127.0.0.53 "$LOCALE"; do
  if curl -s -m 4 -o /dev/null "http://$a:8099/"; then echo "ÉCHEC : $a répond"; else echo "bien : $a fermé"; fi
done
if python3 -c "import socket; socket.socket(socket.AF_UNIX).connect('/run/dbus/system_bus_socket')" 2>/dev/null
then echo "ÉCHEC : D-Bus répond"; else echo "bien : D-Bus fermé"; fi
git clone --quiet --depth 1 --branch cron https://github.com/Louni-M/vigie-vaud /tmp/code \
  && echo "bien : Internet et le résolveur répondent" || echo "ÉCHEC : pas d'accès à GitHub"
export GIT_SSH_COMMAND="ssh -F /dev/null -i '$CREDENTIALS_DIRECTORY/cle-deploiement' -o IdentitiesOnly=yes \
  -o IdentityAgent=none -o BatchMode=yes -o UserKnownHostsFile=/tmp/code/pipeline/machine/known_hosts"
# Push à blanc : rien n'est envoyé, mais GitHub le refuse à une clé qui n'a que le droit de lecture.
git -C /tmp/code push --dry-run --quiet git@github.com:Louni-M/vigie-vaud-donnees.git HEAD:refs/heads/essai-acces \
  && echo "bien : la clé de déploiement peut écrire dans le dépôt de données" \
  || echo "ÉCHEC : clé de déploiement refusée, ou sans le droit d'écriture"
FIN
chmod 644 /etc/vigie-lecture/essai.sh
sed -e 's|^ExecStart=.*|ExecStart=/bin/sh /etc/vigie-lecture/essai.sh|' -e "s|^Type=oneshot|&\nEnvironment=LOCALE=$locale|" \
  /etc/systemd/system/vigie-lecture.service > /run/systemd/system/vigie-essai.service
systemctl daemon-reload
systemctl start vigie-essai.service
journalctl -u vigie-essai.service -o cat -n 20
systemd-analyze security --no-pager vigie-lecture.service | tail -1
```

Six lignes « bien » et aucun « ÉCHEC ». La dernière commande donne la note d'exposition de l'unité, sur 10 : plus elle est
basse, mieux c'est. Un « ÉCHEC » se corrige avant d'aller plus loin. Ensuite, arrêter le serveur d'essai (Ctrl-C) et
tout effacer :

```bash
rm /run/systemd/system/vigie-essai.service /etc/vigie-lecture/essai.sh && systemctl daemon-reload
```

## 3. Première lecture

Elle fait la bascule. Un passage du cron parti juste avant lirait les mêmes sites en même temps qu'elle, ce que
l'ADR 0006 interdit : le cron est donc mis en pause. La faire l'après-midi, quand seules les communes en échec restent à
importer. Si toutes ont été importées ce jour-là, rien n'est à lire, et la lecture le dit sans basculer : attendre le
lendemain, entre 7 h et le premier passage du cron.

1. **Poste.** Mettre le cron en pause, puis attendre que les deux listes soient vides :

   ```bash
   gh workflow disable cron.yml -R Louni-M/vigie-vaud-donnees
   gh run list -R Louni-M/vigie-vaud-donnees --workflow cron.yml --status in_progress
   gh run list -R Louni-M/vigie-vaud-donnees --workflow cron.yml --status queued
   ```

2. **Machine.** Lancer la lecture et suivre son journal :

   ```bash
   systemctl start --no-block vigie-lecture.service
   journalctl -fu vigie-lecture.service
   ```

3. **Poste.** Regarder la date d'import de chaque commune, les plus anciennes d'abord. Celles d'i-web et de Vevey doivent
   porter la date du jour :

   ```bash
   gh api -H "Accept: application/vnd.github.raw+json" \
     repos/Louni-M/vigie-vaud-donnees/contents/etat-sites.json > /tmp/etat-sites.json
   jq -r --slurpfile s sources.json '.conseils as $d | $s[0].sources[] | select(.site and .conseil)
     | "\($d[.conseil.body_key] // "jamais")  \(.site.plateforme)  \(.nom)"' /tmp/etat-sites.json | sort
   ```

   - Elles y sont : activer le minuteur, sur la **machine** : `systemctl enable --now vigie-lecture.timer`.
   - Elles n'y sont pas : lire le journal, puis supprimer `etat-sites.json` du dépôt de données, s'il existe. Le cron
     lira de nouveau les sites.

4. **Poste.** Dans tous les cas, même après un échec, remettre le cron en marche :

   ```bash
   gh workflow enable cron.yml -R Louni-M/vigie-vaud-donnees
   ```

   Oublié, le site affiche « surveillance interrompue » au bout de 8 h. Au passage suivant, les mêmes dates doivent être
   dans `conseils/import.json`.

Refaire ces quatre étapes à chaque nouvel essai.

## 4. Au quotidien

**Machine.**

```bash
systemctl list-timers vigie-lecture.timer          # la prochaine lecture et la dernière
journalctl -u vigie-lecture.service --since today  # les causes d'échec sont ici
```

**Rattrapage ciblé** (ADR 0010), pour une plateforme ou pour le n° OFS d'une commune scrapée. S'il y a une lecture en
cours, il attend sa fin ; une lecture qui sonne pendant qu'il tourne est sautée :

```bash
systemctl start --no-block vigie-rattrapage@i-web
journalctl -fu 'vigie-rattrapage@*'
```

**Unités changées dans le dépôt** : le lanceur et le pipeline suivent la branche `cron` tout seuls, mais pas les trois
unités ni `resolv.conf`. Après une fusion qui les touche, refaire le `git clone`, les deux `install` et le
`daemon-reload` de la section 1, puis la section 2.

## 5. L'issue « Lecture des sites arrêtée » s'est ouverte

Aucune lecture n'a abouti depuis plus de 24 h. Rien n'est effacé, et aucune commune n'est en panne. Dans l'ordre :

1. La machine est-elle allumée et reliée à Internet ?
2. `systemctl status vigie-lecture.timer vigie-lecture.service` : minuteur actif, dernière lecture en échec ou non ?
3. `journalctl -u vigie-lecture.service -n 100` :
   - « Clé de déploiement absente » ou `Permission denied (publickey)` : refaire la clé (section 1) ;
   - « l'historique du dépôt de données a été réécrit » ou « retraits.json a changé » : normal pendant un retrait, la
     lecture suivante repart bien ;
   - arrêt au bout de 150 minutes : un site très lent, ou trop de communes à lire.
4. Si l'issue dit que `etat-sites.json` ne se lit pas, la lecture suivante le réécrit. Pour ne pas attendre :
   `systemctl start --no-block vigie-lecture.service`.

Le cron ferme l'issue au premier passage qui suit une lecture aboutie.

## 6. Arrêter et reprendre

**Machine.** Pour une pause, par exemple pendant un retrait (`docs/retrait.md`) :

```bash
systemctl stop vigie-lecture.timer
systemctl is-active vigie-lecture.service 'vigie-rattrapage@*'   # attendre : « activating » = une lecture tourne encore
```

Reprendre : `systemctl start vigie-lecture.timer`. Un minuteur arrêté repart au redémarrage de la machine ; pour un arrêt
durable, `systemctl disable --now vigie-lecture.timer`.

## 7. Une clé est compromise

Une clé de déploiement volée permet d'écrire dans tout le dépôt de données, workflows compris. Un workflow déjà poussé
tournerait encore après la suppression de la clé : arrêter GitHub Actions d'abord.

1. Dépôt de données, Settings → Actions → General : « Disable actions ». Annuler les exécutions en cours. Sur la
   machine, `systemctl disable --now vigie-lecture.timer` et arrêter toute lecture en cours.
2. Settings → Deploy keys : supprimer la clé.
3. Relire toutes les branches, `.github/workflows/` et l'historique depuis la dernière lecture sûre. Restaurer depuis un
   clone si besoin.
4. Sur la machine, vider ce qui survit d'une lecture à l'autre :
   `rm -rf /var/lib/vigie-lecture /var/cache/vigie-lecture`.
5. Changer `RETRAITS_CLE` et recalculer les empreintes (`docs/retrait.md`, étape 2), puis recréer les deux clés de la
   machine (section 1).
6. Réactiver GitHub Actions, puis le minuteur.

## 8. Retirer

1. **Machine.** `systemctl disable --now vigie-lecture.timer`, et attendre la fin d'une lecture en cours (section 6).
2. Supprimer la clé de déploiement du dépôt de données.
3. Supprimer `etat-sites.json` du dépôt de données : le cron relit les sites au passage suivant. Fermer à la main
   l'issue « Lecture des sites arrêtée » si elle est ouverte : le cron ne la suit plus.
4. **Machine.** Effacer le reste :

   ```bash
   rm /etc/credstore.encrypted/cle-deploiement /etc/credstore.encrypted/cle-retraits
   rm /etc/systemd/system/vigie-lecture.service /etc/systemd/system/vigie-lecture.timer \
      /etc/systemd/system/vigie-rattrapage@.service
   rm -r /etc/vigie-lecture /var/lib/vigie-lecture /var/cache/vigie-lecture
   systemctl daemon-reload
   userdel vigie-lecture
   ```

   uv reste dans `/usr/local/bin` : l'effacer (`uv`, `uvx`) s'il ne sert à rien d'autre.
