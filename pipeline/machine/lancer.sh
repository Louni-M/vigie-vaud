#!/bin/sh
# Ce que lancent les deux services de la machine de lecture, depuis le clone de la branche `cron` : clone frais du dépôt
# de données, installation du pipeline, puis une lecture (`machine_lecture.py`), ou le rattrapage de `VIGIE_CIBLE`.
# Aucune clé n'est affichée ni copiée.
set -eu

code=$(cd "$(dirname "$0")/../.." && pwd)
donnees=$(mktemp -d)/donnees
cle="$CREDENTIALS_DIRECTORY/cle-deploiement"
if [ ! -r "$cle" ]; then
    echo "Clé de déploiement absente : voir docs/machine-de-lecture.md" >&2
    exit 1
fi

# La clé est lue là où systemd la pose ; ni agent, ni configuration, ni clé d'hôte de la machine.
GIT_SSH_COMMAND="ssh -F /dev/null -i '$cle' -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes"
GIT_SSH_COMMAND="$GIT_SSH_COMMAND -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null"
GIT_SSH_COMMAND="$GIT_SSH_COMMAND -o UserKnownHostsFile='$code/pipeline/machine/known_hosts'"
export GIT_SSH_COMMAND
# Une identité fixe : git la tirerait sinon du compte et du nom de la machine, et le dépôt est public.
export GIT_AUTHOR_NAME="Vigie Vaud (machine de lecture)" GIT_AUTHOR_EMAIL="machine-de-lecture@vigie-vaud.invalid"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"

git clone --quiet --depth 1 git@github.com:Louni-M/vigie-vaud-donnees.git "$donnees"
uv sync --quiet --locked --no-dev --project "$code/pipeline"

# Après l'installation, qui n'en a pas besoin. Sans elle, relire un élément qui porte un retrait à empreinte met sa
# commune en échec (ADR 0023).
if [ -r "$CREDENTIALS_DIRECTORY/cle-retraits" ]; then
    RETRAITS_CLE=$(cat "$CREDENTIALS_DIRECTORY/cle-retraits")
    export RETRAITS_CLE
fi
set -- --depot "$donnees"
if [ -n "${VIGIE_CIBLE:-}" ]; then
    set -- "$@" --rattrapage-cible "$VIGIE_CIBLE"
fi
export PYTHONUNBUFFERED=1
exec uv run --no-sync --project "$code/pipeline" python "$code/pipeline/machine_lecture.py" "$@"
