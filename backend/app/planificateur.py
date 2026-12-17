"""Planificateur intégré (version Windows installée) : remplace Celery beat + worker + Redis.

Même calendrier que celery_app.beat_schedule : ping toutes les 2 minutes, purge du journal chaque jour à 3 h.
"""
import logging
import threading
from datetime import datetime, timedelta

from app import taches

journal = logging.getLogger("zranexus.planificateur")

INTERVALLE_PING_SECONDES = 120
HEURE_PURGE = 3

_arret = threading.Event()


def _executer(nom, fonction):
    try:
        resultat = fonction()
        journal.info("%s : %s", nom, resultat)
    except Exception:
        journal.exception("%s : échec", nom)


def _boucle_ping():
    while not _arret.is_set():
        _executer("ping des équipements", taches.ping_tous_les_equipements)
        _arret.wait(INTERVALLE_PING_SECONDES)


def _prochaine_purge(maintenant):
    cible = maintenant.replace(hour=HEURE_PURGE, minute=0, second=0, microsecond=0)
    return cible if cible > maintenant else cible + timedelta(days=1)


def _boucle_purge():
    while not _arret.is_set():
        attente = (_prochaine_purge(datetime.now()) - datetime.now()).total_seconds()
        if _arret.wait(attente):
            break
        _executer("purge du journal", taches.purger_journal_activite)


def demarrer():
    _arret.clear()
    for cible, nom in ((_boucle_ping, "zranexus-ping"), (_boucle_purge, "zranexus-purge")):
        threading.Thread(target=cible, name=nom, daemon=True).start()
    journal.info("planificateur intégré démarré (ping toutes les %s s, purge à %s h)", INTERVALLE_PING_SECONDES, HEURE_PURGE)


def arreter():
    _arret.set()
