"""Point d'entrée de la version Windows installée (ZraNexus.exe, construit avec PyInstaller).

Sous-commandes :
  serveur      lance l'API + l'interface + le planificateur (exécutée par le service Windows « ZraNexus »)
  configurer   première installation : PostgreSQL embarqué, base, configuration, compte administrateur
  creer-admin  crée un compte administrateur
  sauvegarder  copie la base et les fichiers importés (plans, icônes) dans un dossier
  importer     remplace la base et les fichiers importés par ceux d'une sauvegarde

Données : %ProgramData%\\ZraNexus (configuration, base PostgreSQL, fichiers importés, journaux).
"""
import argparse
import logging
import logging.handlers
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

NOM_SERVICE_BASE = "ZraNexus-DB"
PORT_POSTGRES = 5433
PORT_DEFAUT = 8080
DONNEES_DEFAUT = Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "ZraNexus"
SID_ADMINISTRATEURS = "*S-1-5-32-544"
SID_SYSTEME = "*S-1-5-18"
SID_SERVICE_RESEAU = "*S-1-5-20"  # compte du service PostgreSQL (NT AUTHORITY\NetworkService)


def dossier_programme() -> Path:
    """Dossier d'installation (celui de ZraNexus.exe), ou du script en développement."""
    return Path(sys.executable).parent if getattr(sys, "frozen", False) else Path(__file__).resolve().parent


def dossier_ressources() -> Path:
    """Fichiers embarqués par PyInstaller (interface React)."""
    return Path(getattr(sys, "_MEIPASS", dossier_programme()))


def fichier_config(donnees: Path) -> Path:
    return donnees / "zranexus.env"


def lire_config(chemin: Path) -> dict:
    valeurs = {}
    for ligne in chemin.read_text(encoding="utf-8").splitlines():
        ligne = ligne.strip()
        if ligne and not ligne.startswith("#") and "=" in ligne:
            cle, valeur = ligne.split("=", 1)
            valeurs[cle.strip()] = valeur.strip()
    return valeurs


def charger_config(donnees: Path) -> dict:
    """Charge la configuration dans l'environnement, avant tout import de l'application."""
    chemin = fichier_config(donnees)
    if not chemin.exists():
        sys.exit(f"Configuration introuvable : {chemin}. Lancez d'abord « ZraNexus.exe configurer ».")
    valeurs = lire_config(chemin)
    os.environ.update(valeurs)
    interface = dossier_ressources() / "interface"
    if interface.is_dir():
        os.environ["ZRANEXUS_FRONTEND_DIR"] = str(interface)
    return valeurs


# Sorties des commandes Windows (sc, icacls…) : encodage de la console, jamais d'arrêt sur un caractère inattendu
# (sur un Windows français, « ÉTAT » de sc n'existe pas dans l'encodage ANSI et ferait planter le décodage).
def executer(commande, **options):
    """Lance un programme externe ; arrête tout avec un message clair en cas d'échec."""
    resultat = subprocess.run(commande, capture_output=True, text=True, encoding="oem", errors="replace", **options)
    if resultat.returncode != 0:
        sys.exit(f"Échec de : {' '.join(map(str, commande))}\n{resultat.stdout}\n{resultat.stderr}")
    return resultat.stdout


def restreindre_acces(chemin: Path, *comptes_supplementaires):
    """Accès réservé aux administrateurs et au système (la configuration contient des secrets)."""
    autorisations = [f"{sid}:(OI)(CI)F" for sid in (SID_ADMINISTRATEURS, SID_SYSTEME, *comptes_supplementaires)]
    commande = ["icacls", str(chemin), "/inheritance:r"]
    for a in autorisations:
        commande += ["/grant:r", a]
    executer(commande)


# ───────────────────────── PostgreSQL embarqué ─────────────────────────

def binaire_pg(pgsql: Path, nom: str) -> str:
    return str(pgsql / "bin" / f"{nom}.exe")


def fin_journal_postgres(pgdata: Path, lignes=15) -> str:
    """Dernières lignes du journal de PostgreSQL (dossier log du cluster), pour expliquer un échec de démarrage."""
    journaux = sorted((pgdata / "log").glob("*.log"), key=lambda f: f.stat().st_mtime) if (pgdata / "log").is_dir() else []
    if not journaux:
        return "(aucun journal PostgreSQL)"
    return "\n".join(journaux[-1].read_text(encoding="utf-8", errors="replace").splitlines()[-lignes:])


def attendre_postgres(pgsql: Path, port: int, pgdata: Path = None, delai=60):
    fin = time.time() + delai
    while time.time() < fin:
        if subprocess.run([binaire_pg(pgsql, "pg_isready"), "-h", "127.0.0.1", "-p", str(port)], capture_output=True).returncode == 0:
            return
        time.sleep(1)
    etat = subprocess.run(["sc", "query", NOM_SERVICE_BASE], capture_output=True, text=True, encoding="oem", errors="replace").stdout
    sys.exit(f"PostgreSQL ne répond pas sur le port {port}.\n{etat}\n{fin_journal_postgres(pgdata) if pgdata else ''}")


def psql(pgsql: Path, mdp_super: str, sql: str, base="postgres"):
    env = {**os.environ, "PGPASSWORD": mdp_super}
    return executer([binaire_pg(pgsql, "psql"), "-h", "127.0.0.1", "-p", str(PORT_POSTGRES), "-U", "postgres",
                     "-d", base, "-v", "ON_ERROR_STOP=1", "-q", "-c", sql], env=env)


def demarrer_postgres(pgsql: Path, pgdata: Path, en_service: bool):
    if en_service:
        if not service_demarre(NOM_SERVICE_BASE):
            executer(["sc", "start", NOM_SERVICE_BASE])
    else:
        # sortie non capturée : le serveur lancé par pg_ctl hérite des tuyaux et les garderait ouverts indéfiniment
        code = subprocess.run([binaire_pg(pgsql, "pg_ctl"), "start", "-D", str(pgdata), "-l", str(pgdata / "demarrage.log"), "-w"],
                              stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode
        if code != 0:
            sys.exit(f"PostgreSQL n'a pas démarré (voir {pgdata / 'demarrage.log'}).")
    attendre_postgres(pgsql, PORT_POSTGRES, pgdata)


def service_demarre(nom: str) -> bool:
    return "RUNNING" in subprocess.run(["sc", "query", nom], capture_output=True, text=True, encoding="oem", errors="replace").stdout


def service_existe(nom: str) -> bool:
    return subprocess.run(["sc", "query", nom], capture_output=True).returncode == 0


def assurer_service_base(pgsql: Path, pgdata: Path):
    """Enregistre le service PostgreSQL s'il n'existe pas (première installation ou réinstallation avec données conservées)."""
    if not service_existe(NOM_SERVICE_BASE):
        executer([binaire_pg(pgsql, "pg_ctl"), "register", "-N", NOM_SERVICE_BASE, "-D", str(pgdata), "-S", "auto", "-w"])


def initialiser_postgres(pgsql: Path, pgdata: Path, mdp_super: str):
    with tempfile.NamedTemporaryFile("w", delete=False, suffix=".txt", encoding="utf-8") as f:
        f.write(mdp_super)
        fichier_mdp = f.name
    try:
        executer([binaire_pg(pgsql, "initdb"), "-D", str(pgdata), "-U", "postgres", "-A", "scram-sha-256",
                  f"--pwfile={fichier_mdp}", "-E", "UTF8", "--locale=C"])
    finally:
        os.remove(fichier_mdp)
    with open(pgdata / "postgresql.conf", "a", encoding="utf-8") as conf:
        conf.write(
            f"\n# ZraNexus : base accessible uniquement depuis ce serveur\nlisten_addresses = '127.0.0.1'\nport = {PORT_POSTGRES}\n"
            "# Journal dans pgdata\\log (en service Windows, il irait sinon dans l'Observateur d'événements)\n"
            "logging_collector = on\nlog_directory = 'log'\nlog_rotation_size = 10MB\n"
        )


# ───────────────────────── Sous-commandes ─────────────────────────

def cmd_configurer(args):
    donnees = Path(args.donnees)
    pgsql = Path(args.pgsql) if args.pgsql else dossier_programme() / "pgsql"
    pgdata = donnees / "pgdata"
    config = fichier_config(donnees)
    for sous_dossier in ("uploads", "journaux"):
        (donnees / sous_dossier).mkdir(parents=True, exist_ok=True)

    if config.exists() and pgdata.exists():
        # Mise à jour : base et configuration conservées, on redémarre simplement PostgreSQL
        print("Installation existante détectée : données conservées.")
        valeurs = lire_config(config)
        if args.port:
            valeurs["ZRANEXUS_PORT"] = str(args.port)
            ecrire_config(config, valeurs)
        if args.service:
            assurer_service_base(pgsql, pgdata)
        demarrer_postgres(pgsql, pgdata, args.service)
        return

    mdp_super = secrets.token_urlsafe(24)
    mdp_app = secrets.token_urlsafe(24)
    print("Initialisation de PostgreSQL…")
    initialiser_postgres(pgsql, pgdata, mdp_super)

    if args.service:
        # installation réelle (droits administrateur) : secrets protégés, base accessible au compte du service PostgreSQL
        restreindre_acces(donnees)
        restreindre_acces(pgdata, SID_SERVICE_RESEAU)
        assurer_service_base(pgsql, pgdata)
    demarrer_postgres(pgsql, pgdata, args.service)

    print("Création de la base…")
    psql(pgsql, mdp_super, f"CREATE ROLE zranexus LOGIN PASSWORD '{mdp_app}';")
    psql(pgsql, mdp_super, "CREATE DATABASE zranexus OWNER zranexus ENCODING 'UTF8' TEMPLATE template0;")

    ecrire_config(config, {
        "DATABASE_URL": f"postgresql://zranexus:{mdp_app}@127.0.0.1:{PORT_POSTGRES}/zranexus",
        "ZRANEXUS_PG_SUPER_MDP": mdp_super,
        "SECRET_KEY": secrets.token_urlsafe(48),
        "ALGORITHM": "HS256",
        "ACCESS_TOKEN_EXPIRE_MINUTES": "60",
        "ZABBIX_WEBHOOK_SECRET": secrets.token_urlsafe(32),
        "SMTP_HOST": "",
        "SMTP_PORT": "587",
        "SMTP_USER": "",
        "SMTP_PASSWORD": "",
        "SMTP_FROM": "",
        "ZRANEXUS_PORT": str(args.port or PORT_DEFAUT),
        "ZRANEXUS_UPLOADS_DIR": str(donnees / "uploads"),
        "ZRANEXUS_PLANIFICATEUR_INTEGRE": "1",
    })

    if args.admin_fichier:
        # identifiant et mot de passe transmis par l'installateur dans un fichier temporaire (pas en ligne de commande)
        # utf-8-sig : Inno Setup (SaveStringsToUTF8File) écrit un BOM, qui se retrouverait sinon dans l'identifiant
        lignes = Path(args.admin_fichier).read_text(encoding="utf-8-sig").splitlines()
        Path(args.admin_fichier).unlink(missing_ok=True)
        if len(lignes) >= 2 and lignes[0].strip() and lignes[1]:
            charger_config(donnees)
            creer_admin(lignes[0].strip(), lignes[1])
    print("Configuration terminée.")


def ecrire_config(chemin: Path, valeurs: dict):
    entete = (
        "# Configuration de ZraNexus (générée à l'installation).\n"
        "# Après modification, redémarrez le service « ZraNexus ».\n"
        "# SMTP_* : serveur d'envoi des e-mails de notification (laisser SMTP_HOST vide pour désactiver).\n"
    )
    chemin.write_text(entete + "".join(f"{k}={v}\n" for k, v in valeurs.items()), encoding="utf-8")


def creer_admin(identifiant: str, mot_de_passe: str):
    import app.main  # noqa: F401 (crée les tables manquantes)
    from app.database import SessionLocal
    from app.models.user import User
    from app.auth.security import hash_password

    db = SessionLocal()
    try:
        if db.query(User).filter(User.identifiant == identifiant).first():
            print(f"Le compte « {identifiant} » existe déjà.")
            return
        db.add(User(identifiant=identifiant, mot_de_passe_hash=hash_password(mot_de_passe), role="admin"))
        db.commit()
        print(f"Compte administrateur « {identifiant} » créé.")
    finally:
        db.close()


def cmd_creer_admin(args):
    charger_config(Path(args.donnees))
    creer_admin(args.identifiant, args.mot_de_passe)


def cmd_serveur(args):
    donnees = Path(args.donnees)
    valeurs = charger_config(donnees)
    os.environ["ZRANEXUS_PLANIFICATEUR_INTEGRE"] = "1"

    gestionnaire = logging.handlers.RotatingFileHandler(donnees / "journaux" / "zranexus.log", maxBytes=5_000_000, backupCount=5, encoding="utf-8")
    logging.basicConfig(level=logging.INFO, handlers=[gestionnaire, logging.StreamHandler()],
                        format="%(asctime)s %(levelname)s %(name)s : %(message)s")

    import uvicorn
    from app.main import app

    port = int(valeurs.get("ZRANEXUS_PORT") or PORT_DEFAUT)
    logging.getLogger("zranexus").info("ZraNexus démarre sur le port %s", port)
    uvicorn.run(app, host=valeurs.get("ZRANEXUS_HOTE", "0.0.0.0"), port=port, log_config=None)


def cmd_sauvegarder(args):
    donnees = Path(args.donnees)
    valeurs = charger_config(donnees)
    pgsql = dossier_programme() / "pgsql"
    cible = Path(args.dossier)
    cible.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "PGPASSWORD": valeurs["ZRANEXUS_PG_SUPER_MDP"]}
    executer([binaire_pg(pgsql, "pg_dump"), "-h", "127.0.0.1", "-p", str(PORT_POSTGRES), "-U", "postgres",
              "-Fc", "-f", str(cible / "zranexus.dump"), "zranexus"], env=env)
    shutil.copytree(donnees / "uploads", cible / "uploads", dirs_exist_ok=True)
    print(f"Sauvegarde enregistrée dans {cible}")


def cmd_importer(args):
    """Restaure une sauvegarde (zranexus.dump + uploads\\). Le service « ZraNexus » doit être arrêté."""
    donnees = Path(args.donnees)
    valeurs = charger_config(donnees)
    pgsql = dossier_programme() / "pgsql"
    source = Path(args.dossier)
    dump = source / "zranexus.dump"
    if not dump.exists():
        sys.exit(f"Fichier introuvable : {dump}")
    if service_demarre("ZraNexus"):
        sys.exit("Arrêtez d'abord le service « ZraNexus » (sc stop ZraNexus), puis relancez l'import.")
    if not args.confirmer:
        sys.exit("L'import REMPLACE toutes les données actuelles. Relancez avec --confirmer pour continuer.")

    mdp = valeurs["ZRANEXUS_PG_SUPER_MDP"]
    psql(pgsql, mdp, "DROP DATABASE IF EXISTS zranexus WITH (FORCE);")
    psql(pgsql, mdp, "CREATE DATABASE zranexus OWNER zranexus ENCODING 'UTF8' TEMPLATE template0;")
    env = {**os.environ, "PGPASSWORD": mdp}
    executer([binaire_pg(pgsql, "pg_restore"), "-h", "127.0.0.1", "-p", str(PORT_POSTGRES), "-U", "postgres",
              "-d", "zranexus", "--no-owner", "--role=zranexus", str(dump)], env=env)
    if (source / "uploads").is_dir():
        shutil.copytree(source / "uploads", donnees / "uploads", dirs_exist_ok=True)
    print("Import terminé. Redémarrez le service « ZraNexus » (sc start ZraNexus).")


def main():
    # Sortie redirigée vers installation.log : un caractère non représentable ne doit jamais faire échouer l'installation
    for flux in (sys.stdout, sys.stderr):
        if flux and hasattr(flux, "reconfigure"):
            flux.reconfigure(errors="replace")
    analyseur = argparse.ArgumentParser(prog="ZraNexus", description="Serveur de cartographie réseau ZraNexus")
    analyseur.add_argument("--donnees", default=str(DONNEES_DEFAUT), help="dossier des données (défaut : %(default)s)")
    sous = analyseur.add_subparsers(dest="commande")

    sous.add_parser("serveur", help="lance le serveur (commande par défaut)")

    c = sous.add_parser("configurer", help="première installation")
    c.add_argument("--pgsql", help="dossier des binaires PostgreSQL (défaut : pgsql à côté de l'exécutable)")
    c.add_argument("--port", type=int, help=f"port web (défaut : {PORT_DEFAUT})")
    c.add_argument("--admin-fichier", help="fichier temporaire : identifiant puis mot de passe de l'administrateur")
    c.add_argument("--service", action="store_true", help="enregistre PostgreSQL comme service Windows")

    c = sous.add_parser("creer-admin", help="crée un compte administrateur")
    c.add_argument("identifiant")
    c.add_argument("mot_de_passe")

    c = sous.add_parser("sauvegarder", help="sauvegarde la base et les fichiers importés")
    c.add_argument("dossier")

    c = sous.add_parser("importer", help="remplace les données par une sauvegarde")
    c.add_argument("dossier")
    c.add_argument("--confirmer", action="store_true")

    args = analyseur.parse_args()
    commandes = {
        None: cmd_serveur, "serveur": cmd_serveur, "configurer": cmd_configurer, "creer-admin": cmd_creer_admin,
        "sauvegarder": cmd_sauvegarder, "importer": cmd_importer,
    }
    commandes[args.commande](args)


if __name__ == "__main__":
    main()
