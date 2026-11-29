# Recette PyInstaller de ZraNexus.exe (lancée par construire.ps1, depuis ce dossier).
# Mode « dossier » (onedir) : démarrage rapide, adapté à un service Windows.
import os

RACINE = os.path.abspath(os.path.join(SPECPATH, "..", ".."))
BACKEND = os.path.join(RACINE, "backend")
INTERFACE = os.path.join(RACINE, "frontend", "dist")

a = Analysis(
    [os.path.join(BACKEND, "zranexus_windows.py")],
    pathex=[BACKEND],
    datas=[(INTERFACE, "interface")],
    hiddenimports=[
        "passlib.handlers.bcrypt",
        "email_validator",
        "multipart",
        "psycopg2",
        # terminal de diagnostic (WebSocket) : uvicorn charge son implémentation par son nom
        "uvicorn.protocols.websockets.websockets_impl",
        "uvicorn.protocols.websockets.auto",
    ],
    # Version installée : ni Celery ni Redis (planificateur intégré)
    excludes=["celery", "kombu", "billiard", "redis", "app.tasks", "app.celery_app", "tkinter"],
    noarchive=False,
)
# Runtime C universel (UCRT) : fourni par Windows 10/11 et Server 2016+. Ne pas l'embarquer
# (PyInstaller peut sinon en ramasser une copie étrangère trouvée dans le PATH, ex. celle d'un JRE).
a.binaries = [b for b in a.binaries if not os.path.basename(b[0]).lower().startswith(("ucrtbase", "api-ms-win-"))]

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="ZraNexus",
    icon=os.path.join(RACINE, "zranexus.ico"),
    console=True,
    upx=False,
)
coll = COLLECT(exe, a.binaries, a.datas, name="ZraNexus", upx=False)
