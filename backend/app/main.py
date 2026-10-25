import os

from fastapi import FastAPI, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from jose import jwt, JWTError
from sqlalchemy import text

from app.database import Base, engine, SessionLocal
from app.models import user
from app.models import site, type_equipement, equipement, historique_statut, liaison_inter_site
from app.models import permission
from app.models import alerte_zabbix
from app.models import serveur_zabbix
from app.models import config_notification
from app.models import journal_activite
from app.models import position_topologie
from app.routes import auth, users, sites, type_equipements, equipements, liaisons, permissions, alertes, serveurs_zabbix, config_notifications, topologie, journal_activite as journal_activite_routes
from app.auth.security import SECRET_KEY, ALGORITHM
from app.models.journal_activite import JournalActivite
from app.config import UPLOADS_DIR, FRONTEND_DIR, PLANIFICATEUR_INTEGRE
from app import planificateur

# Seuls les appels à l'API sont journalisés (pas les fichiers de l'interface quand l'API la sert elle-même)
PREFIXES_JOURNALISES = ("/api/", "/auth/", "/users/", "/uploads/")

Base.metadata.create_all(bind=engine)

# Mise à jour automatique de la table serveurs_zabbix (nouvelles colonnes : MAC, site, équipement lié)
# sans toucher aux données existantes. Sans effet si les colonnes existent déjà.
if engine.dialect.name == "postgresql":
    try:
        with engine.begin() as connexion:
            connexion.execute(text("ALTER TABLE serveurs_zabbix ADD COLUMN IF NOT EXISTS adresse_mac VARCHAR(17)"))
            connexion.execute(text("ALTER TABLE serveurs_zabbix ADD COLUMN IF NOT EXISTS site_id INTEGER REFERENCES sites(id)"))
            connexion.execute(text("ALTER TABLE serveurs_zabbix ADD COLUMN IF NOT EXISTS equipement_id INTEGER REFERENCES equipements(id) ON DELETE SET NULL"))
    except Exception as erreur_migration:
        print(f"[migration serveurs_zabbix] ignorée : {erreur_migration}")

# Mise à jour automatique de la table liaisons_inter_site (interfaces, débit, sous-réseau)
if engine.dialect.name == "postgresql":
    try:
        with engine.begin() as connexion:
            connexion.execute(text("ALTER TABLE liaisons_inter_site ADD COLUMN IF NOT EXISTS interface_source VARCHAR(50)"))
            connexion.execute(text("ALTER TABLE liaisons_inter_site ADD COLUMN IF NOT EXISTS interface_destination VARCHAR(50)"))
            connexion.execute(text("ALTER TABLE liaisons_inter_site ADD COLUMN IF NOT EXISTS debit VARCHAR(30)"))
            connexion.execute(text("ALTER TABLE liaisons_inter_site ADD COLUMN IF NOT EXISTS sous_reseau VARCHAR(45)"))
    except Exception as erreur_migration:
        print(f"[migration liaisons_inter_site] ignorée : {erreur_migration}")

# Mise à jour automatique de la table equipements (manageable : CLI/interface web trouvés ou non)
if engine.dialect.name == "postgresql":
    try:
        with engine.begin() as connexion:
            connexion.execute(text("ALTER TABLE equipements ADD COLUMN IF NOT EXISTS manageable BOOLEAN"))
    except Exception as erreur_migration:
        print(f"[migration equipements] ignorée : {erreur_migration}")

app = FastAPI(title="ZraNexus API")
os.makedirs(UPLOADS_DIR, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=UPLOADS_DIR), name="uploads")

if PLANIFICATEUR_INTEGRE:
    @app.on_event("startup")
    def demarrer_planificateur():
        planificateur.demarrer()

    @app.on_event("shutdown")
    def arreter_planificateur():
        planificateur.arreter()

app.add_middleware(
    CORSMiddleware,
  allow_origins=[
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8081",
    "http://127.0.0.1:8081",
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    "http://10.243.22.183:8080",
    "http://localhost:8082",
    "http://127.0.0.1:8082",
    "http://10.243.22.183:8082",
],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class JournalActiviteMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)

        if request.method == "OPTIONS" or not request.url.path.startswith(PREFIXES_JOURNALISES):
            return response

        try:
            identifiant = None
            auth_header = request.headers.get("authorization")
            if auth_header and auth_header.lower().startswith("bearer "):
                token = auth_header.split(" ", 1)[1]
                try:
                    payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
                    identifiant = payload.get("sub")
                except JWTError:
                    identifiant = None

            db = SessionLocal()
            try:
                entree = JournalActivite(
                    utilisateur_identifiant=identifiant,
                    methode=request.method,
                    chemin=request.url.path,
                    adresse_ip=request.client.host if request.client else None,
                    code_statut=response.status_code,
                )
                db.add(entree)
                db.commit()
            finally:
                db.close()
        except Exception:
            pass

        return response


app.add_middleware(JournalActiviteMiddleware)

app.include_router(auth.router)
app.include_router(users.router)
app.include_router(sites.router)
app.include_router(type_equipements.router)
app.include_router(equipements.router)
app.include_router(liaisons.router)
app.include_router(topologie.router)
app.include_router(permissions.router)
app.include_router(alertes.router)
app.include_router(serveurs_zabbix.router)
app.include_router(config_notifications.router)
app.include_router(journal_activite_routes.router)


@app.get("/health")
def health_check():
    return {"status": "ok"}


if FRONTEND_DIR:
    # Version installée : l'API sert aussi l'interface React (remplace nginx).
    # Fichiers du build tels quels, et index.html pour toutes les routes de l'application (/carte, /topologie…).
    from fastapi.responses import FileResponse

    INDEX_HTML = os.path.join(FRONTEND_DIR, "index.html")
    RACINE_FRONTEND = os.path.realpath(FRONTEND_DIR)

    @app.get("/{chemin:path}", include_in_schema=False)
    def servir_interface(chemin: str):
        if f"/{chemin}".startswith(PREFIXES_JOURNALISES):
            raise HTTPException(status_code=404, detail="Introuvable")  # API inconnue : pas de page HTML
        fichier = os.path.realpath(os.path.join(RACINE_FRONTEND, chemin))
        if chemin and fichier.startswith(RACINE_FRONTEND + os.sep) and os.path.isfile(fichier):
            return FileResponse(fichier)
        return FileResponse(INDEX_HTML)
else:
    @app.get("/")
    def read_root():
        return {"message": "ZraNexus API en ligne"}
