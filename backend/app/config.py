"""Réglages communs aux deux modes de déploiement.

- Docker : valeurs par défaut (dossier « uploads » relatif, interface servie par nginx, tâches par Celery).
- Version Windows installée : chemins absolus et options fournis par le fichier de configuration
  chargé par zranexus_serveur.py avant l'import de l'application.
"""
import os
from dotenv import load_dotenv

load_dotenv()

# Fichiers importés (plans de site, icônes des types) ; servis sous l'URL /uploads
UPLOADS_DIR = os.getenv("ZRANEXUS_UPLOADS_DIR", "uploads")

# Dossier du build React à servir directement par l'API (version installée, sans nginx)
FRONTEND_DIR = os.getenv("ZRANEXUS_FRONTEND_DIR") or None

# Ping des équipements et purge du journal exécutés dans le processus de l'API (sans Redis ni Celery)
PLANIFICATEUR_INTEGRE = os.getenv("ZRANEXUS_PLANIFICATEUR_INTEGRE") == "1"
