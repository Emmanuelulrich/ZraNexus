"""Terminal de diagnostic réseau (administrateurs) : ping, tracert, nslookup, comme dans l'invite de commandes.

Volontairement limité à ces commandes : un vrai interpréteur de commandes dans une page web donnerait le contrôle
du serveur à quiconque obtient un accès administrateur. Les commandes sont exécutées sans shell, avec des
arguments vérifiés un par un, et la sortie est envoyée ligne par ligne par WebSocket.
"""
import asyncio
import os
import re
import shlex
import subprocess
import threading

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from jose import JWTError, jwt

from app.auth.security import ALGORITHM, SECRET_KEY
from app.database import SessionLocal
from app.models.user import User

router = APIRouter(tags=["terminal"])

WINDOWS = os.name == "nt"
CIBLE_VALIDE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.\-:]{0,252}$")

AIDE = """Commandes disponibles :
  ping <adresse> [-n nombre] [-t] [-l taille] [-w délai_ms]
      -n  nombre de requêtes (4 par défaut)   -t  ping continu (Ctrl+C pour arrêter)
      -l  taille des paquets en octets          -w  délai d'attente de chaque réponse (ms)
  tracert <adresse> [-d] [-h sauts_max]
      -d  ne pas résoudre les noms             -h  nombre maximal de sauts (30 par défaut)
  nslookup <nom ou adresse> [serveur_dns]
  cls     efface l'écran
  help    affiche cette aide
Ctrl+C interrompt la commande en cours."""


class CommandeInvalide(ValueError):
    pass


def _cible(valeur: str) -> str:
    if not CIBLE_VALIDE.match(valeur or ""):
        raise CommandeInvalide(f"Adresse invalide : {valeur}")
    return valeur


def _nombre(options, nom, mini, maxi):
    try:
        valeur = int(options[nom])
    except (KeyError, ValueError):
        raise CommandeInvalide(f"L'option {nom} attend un nombre.")
    if not mini <= valeur <= maxi:
        raise CommandeInvalide(f"L'option {nom} doit être entre {mini} et {maxi}.")
    return valeur


def _lire_options(arguments, avec_valeur, sans_valeur):
    """Sépare les options (-n 4, -t…) de l'adresse, en refusant toute option inconnue."""
    options, positionnels = {}, []
    i = 0
    while i < len(arguments):
        a = arguments[i]
        if a.startswith("-") or (WINDOWS and a.startswith("/")):
            nom = "-" + a[1:].lower()
            if nom in sans_valeur:
                options[nom] = True
            elif nom in avec_valeur:
                if i + 1 >= len(arguments):
                    raise CommandeInvalide(f"L'option {a} attend une valeur.")
                options[nom] = arguments[i + 1]
                i += 1
            else:
                raise CommandeInvalide(f"Option non prise en charge : {a}")
        else:
            positionnels.append(a)
        i += 1
    return options, positionnels


def construire_commande(texte: str) -> list:
    """Traduit la ligne tapée en commande système (syntaxe de Windows, adaptée si le serveur est sous Linux)."""
    try:
        morceaux = shlex.split(texte, posix=True)
    except ValueError:
        raise CommandeInvalide("Guillemets non fermés.")
    if not morceaux:
        return []
    nom, arguments = morceaux[0].lower(), morceaux[1:]

    if nom == "ping":
        options, positionnels = _lire_options(arguments, {"-n", "-l", "-w"}, {"-t", "-4"})
        if len(positionnels) != 1:
            raise CommandeInvalide("Utilisation : ping <adresse> [-n nombre] [-t] [-l taille] [-w délai_ms]")
        cible = _cible(positionnels[0])
        nombre = None if "-t" in options else (_nombre(options, "-n", 1, 1000) if "-n" in options else 4)
        if WINDOWS:
            argv = ["ping", "-t"] if nombre is None else ["ping", "-n", str(nombre)]
            if "-l" in options:
                argv += ["-l", str(_nombre(options, "-l", 0, 65500))]
            if "-w" in options:
                argv += ["-w", str(_nombre(options, "-w", 1, 60000))]
            if "-4" in options:
                argv.append("-4")
        else:
            argv = ["ping"] + ([] if nombre is None else ["-c", str(nombre)])
            if "-l" in options:
                argv += ["-s", str(_nombre(options, "-l", 0, 65500))]
            if "-w" in options:
                argv += ["-W", str(max(1, _nombre(options, "-w", 1, 60000) // 1000))]
        return argv + [cible]

    if nom in ("tracert", "traceroute"):
        options, positionnels = _lire_options(arguments, {"-h"}, {"-d"})
        if len(positionnels) != 1:
            raise CommandeInvalide("Utilisation : tracert <adresse> [-d] [-h sauts_max]")
        cible = _cible(positionnels[0])
        sauts = str(_nombre(options, "-h", 1, 255)) if "-h" in options else None
        if WINDOWS:
            return ["tracert"] + (["-d"] if "-d" in options else []) + (["-h", sauts] if sauts else []) + [cible]
        return ["traceroute"] + (["-n"] if "-d" in options else []) + (["-m", sauts] if sauts else []) + [cible]

    if nom == "nslookup":
        options, positionnels = _lire_options(arguments, set(), set())
        if not 1 <= len(positionnels) <= 2:
            raise CommandeInvalide("Utilisation : nslookup <nom ou adresse> [serveur_dns]")
        return ["nslookup"] + [_cible(p) for p in positionnels]

    raise CommandeInvalide(
        f"'{morceaux[0]}' n'est pas une commande disponible dans ce terminal. Tapez help pour la liste des commandes."
    )


def _administrateur(token: str):
    try:
        identifiant = jwt.decode(token or "", SECRET_KEY, algorithms=[ALGORITHM]).get("sub")
    except JWTError:
        return None
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.identifiant == identifiant).first()
        return user if user and user.role == "admin" else None
    finally:
        db.close()


@router.websocket("/api/terminal")
async def terminal(websocket: WebSocket, token: str = ""):
    await websocket.accept()
    if not _administrateur(token):
        await websocket.send_json({"type": "sortie", "texte": "Accès refusé : terminal réservé aux administrateurs."})
        await websocket.close(code=4403)
        return

    boucle = asyncio.get_running_loop()
    file_sortie: asyncio.Queue = asyncio.Queue()
    processus = None

    def lire(proc):
        # lecture bloquante dans un thread : fonctionne quelle que soit la boucle asyncio (Windows ou Linux)
        for ligne in iter(proc.stdout.readline, b""):
            texte = ligne.decode("oem" if WINDOWS else "utf-8", errors="replace").rstrip("\r\n")
            boucle.call_soon_threadsafe(file_sortie.put_nowait, ("sortie", texte))
        boucle.call_soon_threadsafe(file_sortie.put_nowait, ("fin", proc.wait()))

    async def envoyer_sorties():
        while True:
            genre, valeur = await file_sortie.get()
            if genre == "sortie":
                await websocket.send_json({"type": "sortie", "texte": valeur})
            else:
                await websocket.send_json({"type": "fin", "code": valeur})

    envoi = asyncio.create_task(envoyer_sorties())
    try:
        while True:
            message = await websocket.receive_json()
            if message.get("type") == "stop":
                if processus and processus.poll() is None:
                    processus.terminate()
                    await file_sortie.put(("sortie", "^C"))
                continue
            if message.get("type") != "commande":
                continue
            if processus and processus.poll() is None:
                await websocket.send_json({"type": "sortie", "texte": "Une commande est déjà en cours (Ctrl+C pour l'arrêter)."})
                continue
            texte = (message.get("texte") or "").strip()
            if texte.lower() in ("help", "aide", "?"):
                await websocket.send_json({"type": "sortie", "texte": AIDE})
                await websocket.send_json({"type": "fin", "code": 0})
                continue
            try:
                argv = construire_commande(texte)
            except CommandeInvalide as erreur:
                await websocket.send_json({"type": "sortie", "texte": str(erreur)})
                await websocket.send_json({"type": "fin", "code": 1})
                continue
            if not argv:
                await websocket.send_json({"type": "fin", "code": 0})
                continue
            try:
                processus = subprocess.Popen(
                    argv,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    stdin=subprocess.DEVNULL,
                    creationflags=subprocess.CREATE_NO_WINDOW if WINDOWS else 0,
                )
            except FileNotFoundError:
                await websocket.send_json({"type": "sortie", "texte": f"La commande {argv[0]} n'est pas installée sur le serveur."})
                await websocket.send_json({"type": "fin", "code": 1})
                continue
            threading.Thread(target=lire, args=(processus,), daemon=True).start()
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        envoi.cancel()
        if processus and processus.poll() is None:
            processus.kill()
