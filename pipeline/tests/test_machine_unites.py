"""Les fichiers posés sur la machine de lecture (`pipeline/machine/`, ADR 0023) : ce que les unités systemd lancent,
quand, et le bac à sable qui les entoure.

Ces tests lisent le texte des unités, et `systemd-analyze` les relit là où il existe (la CI, sur la version d'Ubuntu de
la machine). Ils attrapent une directive retirée ou mal écrite. Que systemd les applique se vérifie sur la machine :
docs/machine-de-lecture.md. Le lanceur, lui, est exécuté avec de faux `git` et `uv`.
"""

import ipaddress
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

MACHINE = Path(__file__).resolve().parents[1] / "machine"
DEPOT = json.loads((MACHINE.parents[1] / "config.json").read_text(encoding="utf-8"))["depot"]
LECTURE, RATTRAPAGE = "vigie-lecture.service", "vigie-rattrapage@.service"
SERVICES = pytest.mark.parametrize("service", [LECTURE, RATTRAPAGE])
RESOLVEURS = ["9.9.9.9", "149.112.112.112"]


def _directives(fichier):
    """Les valeurs de chaque directive d'une unité, dans l'ordre, sans les commentaires."""
    lues = {}
    for ligne in (MACHINE / fichier).read_text(encoding="utf-8").splitlines():
        if "=" in ligne and not ligne.startswith("#"):
            cle, valeur = ligne.split("=", 1)
            lues.setdefault(cle, []).append(valeur)
    return lues


def _bac_a_sable(fichier):
    return (MACHINE / fichier).read_text(encoding="utf-8").split("# --- Bac à sable", 1)[1]


def _interdits(service):
    return [ipaddress.ip_network(r) for v in _directives(service)["IPAddressDeny"] for r in v.split()]


@SERVICES
def test_le_code_vient_de_la_branche_cron_du_depot_principal(service):
    (commande,) = _directives(service)["ExecStart"]

    assert f"git clone --quiet --depth 1 --branch cron {DEPOT} /tmp/code && " in commande
    assert commande.endswith("exec /bin/sh /tmp/code/pipeline/machine/lancer.sh'")


@SERVICES
def test_le_service_tourne_sans_droit_et_n_ecrit_que_chez_lui(service):
    directives = _directives(service)
    attendues = {
        "User": ["vigie-lecture"],
        "NoNewPrivileges": ["yes"],
        "CapabilityBoundingSet": [""],
        "AmbientCapabilities": [""],
        "ProtectSystem": ["strict"],
        "ProtectHome": ["yes"],
        "PrivateTmp": ["yes"],
        "PrivateDevices": ["yes"],
        "ProtectProc": ["invisible"],
        "ProtectKernelTunables": ["yes"],
        "ProtectKernelModules": ["yes"],
        "ProtectKernelLogs": ["yes"],
        "ProtectControlGroups": ["yes"],
        "RestrictNamespaces": ["yes"],
        "SystemCallArchitectures": ["native"],
        "SystemCallFilter": ["@system-service", "~io_uring_setup"],
        "LoadCredentialEncrypted": ["cle-deploiement", "cle-retraits"],
    }

    assert {d: directives.get(d) for d in attendues} == attendues
    assert not directives.keys() & {"ReadWritePaths", "SupplementaryGroups", "LoadCredential", "SetCredential"}


@SERVICES
def test_le_service_joint_internet_mais_ni_la_machine_ni_son_reseau(service):
    directives, interdits = _directives(service), _interdits(service)
    locales = (
        "0.0.0.0 127.0.0.1 127.0.0.53 10.0.0.1 172.17.0.1 192.168.1.1 100.64.0.1 169.254.169.254 224.0.0.251 "
        "255.255.255.255 ::1 fe80::1 fd00::1 ff02::1"
    )

    def interdite(adresse):
        return any(ipaddress.ip_address(adresse) in r for r in interdits)

    assert [a for a in locales.split() if not interdite(a)] == []
    assert [a for a in [*RESOLVEURS, "140.82.121.4"] if interdite(a)] == []
    assert directives["RestrictAddressFamilies"] == ["AF_INET AF_NETLINK"]  # ni AF_UNIX ni AF_INET6
    assert "IPAddressAllow" not in directives
    assert directives["BindReadOnlyPaths"] == ["/etc/vigie-lecture/resolv.conf:/etc/resolv.conf"]


def test_le_resolv_conf_nomme_le_resolveur_public():
    texte = (MACHINE / "resolv.conf").read_text(encoding="utf-8")

    assert re.findall(r"^nameserver (\S+)$", texte, re.MULTILINE) == RESOLVEURS


def test_les_deux_services_ont_le_meme_bac_a_sable():
    assert _bac_a_sable(LECTURE) == _bac_a_sable(RATTRAPAGE)


def test_un_verrou_separe_la_lecture_et_le_rattrapage():
    (lecture,), (rattrapage,) = _directives(LECTURE)["ExecStart"], _directives(RATTRAPAGE)["ExecStart"]

    # La lecture renonce sans erreur si le verrou est pris ; le rattrapage attend.
    assert lecture.startswith("/usr/bin/flock --nonblock --conflict-exit-code 0 /var/lib/vigie-lecture/verrou /bin/sh")
    assert rattrapage.startswith("/usr/bin/flock /var/lib/vigie-lecture/verrou /bin/sh")
    assert _directives(LECTURE)["TimeoutStartSec"] == ["150min"]
    assert _directives(RATTRAPAGE)["TimeoutStartSec"] == ["6h"]


def test_le_rattrapage_recoit_sa_cible_telle_quelle():
    directives = _directives(RATTRAPAGE)

    assert "VIGIE_CIBLE=%i" in directives["Environment"]
    assert not any("%I" in v for valeurs in directives.values() for v in valeurs)


def test_le_minuteur_sonne_toutes_les_3_heures_a_lausanne_et_rattrape_une_heure_manquee():
    directives = _directives("vigie-lecture.timer")

    # 1 h 20, 4 h 20, 7 h 20… : celle de 7 h 20 est la première après 7 h, l'heure de l'import du jour.
    assert directives["OnCalendar"] == ["*-*-* 01/3:20:00 Europe/Zurich"]
    assert directives["Persistent"] == ["true"]


def test_rien_ne_nomme_la_machine_ni_son_reseau():
    permises = {str(r.network_address) for s in (LECTURE, RATTRAPAGE) for r in _interdits(s)} | set(RESOLVEURS)
    for fichier in MACHINE.iterdir():
        texte = fichier.read_text(encoding="utf-8")
        assert "/home/" not in texte, fichier.name
        assert set(re.findall(r"\b\d{1,3}(?:\.\d{1,3}){3}\b", texte)) <= permises, fichier.name


@pytest.mark.skipif(shutil.which("systemd-analyze") is None, reason="systemd absent")
def test_systemd_accepte_les_unites():
    unites = [str(MACHINE / f) for f in (LECTURE, RATTRAPAGE, "vigie-lecture.timer")]

    lu = subprocess.run(
        ["systemd-analyze", "verify", "--man=no", "--recursive-errors=no", *unites],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
    )

    assert [ligne for ligne in lu.stderr.splitlines() if "vigie-" in ligne] == []
    assert lu.returncode == 0, lu.stderr


# --- Le lanceur ----------------------------------------------------------------------------------------------------

FAUX = """#!/bin/sh
{{ echo "{nom} $*"; env | grep -E '^(GIT_|RETRAITS_CLE=)' | sort; echo; }} >> "$JOURNAL"
"""


@pytest.fixture
def lancer(tmp_path):
    """Lance `lancer.sh` avec de faux `git` et `uv` et les clés données ; rend le processus et les appels notés."""
    if os.name == "nt":
        pytest.skip("le lanceur ne tourne que sous Linux")
    faux, cles, journal = tmp_path / "bin", tmp_path / "cles", tmp_path / "journal"
    faux.mkdir()
    cles.mkdir()
    for nom in ("git", "uv"):
        (faux / nom).write_text(FAUX.format(nom=nom), encoding="utf-8")
        (faux / nom).chmod(0o755)

    def lance(secrets, **environ):
        for nom, contenu in secrets.items():
            (cles / nom).write_text(contenu, encoding="utf-8")
        environnement = {
            "PATH": f"{faux}:/usr/bin:/bin",
            "TMPDIR": str(tmp_path),
            "JOURNAL": str(journal),
            "CREDENTIALS_DIRECTORY": str(cles),
        }
        fini = subprocess.run(
            ["/bin/sh", str(MACHINE / "lancer.sh")],
            check=False,
            env=environnement | environ,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=30,
        )
        appels = journal.read_text(encoding="utf-8").split("\n\n")[:-1] if journal.exists() else []
        return fini, appels

    return lance


def test_le_lanceur_clone_installe_puis_lit_sans_montrer_de_cle(lancer):
    fini, appels = lancer({"cle-deploiement": "CLE-SSH", "cle-retraits": "CLE-RETRAITS\n"})

    assert (fini.returncode, fini.stdout, fini.stderr) == (0, "", "")
    clone, installation, lecture = appels
    assert clone.startswith("git clone --quiet --depth 1 git@github.com:Louni-M/vigie-vaud-donnees.git ")
    assert installation.startswith("uv sync --quiet --locked --no-dev --project ")
    assert re.match(r"uv run --no-sync --project \S+ python \S+/pipeline/machine_lecture\.py --depot \S+/donnees\n", lecture)
    # La clé des retraits ne va qu'à la lecture, par l'environnement ; celle de déploiement reste dans son fichier.
    assert "RETRAITS_CLE" not in clone + installation
    assert "RETRAITS_CLE=CLE-RETRAITS" in lecture.splitlines()
    assert "CLE-SSH" not in "".join(appels)
    for variable in ("AUTHOR_NAME", "AUTHOR_EMAIL", "COMMITTER_NAME", "COMMITTER_EMAIL"):
        assert f"GIT_{variable}=" in lecture
    for option in ("IdentitiesOnly=yes", "IdentityAgent=none", "StrictHostKeyChecking=yes", "machine/known_hosts"):
        assert option in clone


def test_sans_la_cle_des_retraits_la_lecture_part_quand_meme(lancer):
    fini, appels = lancer({"cle-deploiement": "CLE-SSH"})

    assert fini.returncode == 0
    assert len(appels) == 3
    assert "RETRAITS_CLE" not in "".join(appels)


def test_le_lanceur_passe_la_cible_du_rattrapage(lancer):
    _, appels = lancer({"cle-deploiement": "CLE-SSH"}, VIGIE_CIBLE="i-web")

    assert appels[-1].splitlines()[0].endswith("/donnees --rattrapage-cible i-web")


def test_sans_la_cle_de_deploiement_rien_ne_part(lancer):
    fini, appels = lancer({})

    assert (fini.returncode, appels) == (1, [])
    assert "Clé de déploiement absente" in fini.stderr
