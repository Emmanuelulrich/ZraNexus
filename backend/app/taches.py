"""Tâches périodiques, sans dépendance à Celery.

Appelées par les tâches Celery (version Docker) ou par le planificateur intégré (version Windows installée).
"""
from datetime import datetime, timedelta

from icmplib import ping as icmp_ping

from app.database import SessionLocal
from app.models import site, type_equipement, equipement, historique_statut, liaison_inter_site, user, permission  # noqa: F401 (enregistre les modèles)
from app.models.equipement import Equipement
from app.models.historique_statut import HistoriqueStatut
from app.models.journal_activite import JournalActivite

RETENTION_JOURNAL_JOURS = 30


def ping_tous_les_equipements():
    """Met à jour le statut (disponible / indisponible) de chaque équipement ayant une IP."""
    db = SessionLocal()
    try:
        equipements = db.query(Equipement).filter(Equipement.adresse_ip.isnot(None)).all()

        for equipement_obj in equipements:
            try:
                resultat = icmp_ping(equipement_obj.adresse_ip, count=2, timeout=1, privileged=False)
                nouveau_statut = "disponible" if resultat.is_alive else "indisponible"
            except Exception:
                nouveau_statut = "indisponible"

            if nouveau_statut != equipement_obj.statut:
                historique = HistoriqueStatut(
                    equipement_id=equipement_obj.id,
                    ancien_statut=equipement_obj.statut,
                    nouveau_statut=nouveau_statut,
                )
                db.add(historique)
                equipement_obj.statut = nouveau_statut

        db.commit()
        return {"equipements_verifies": len(equipements)}
    finally:
        db.close()


def purger_journal_activite():
    """Supprime les entrées du journal d'activité plus anciennes que la durée de rétention."""
    db = SessionLocal()
    try:
        date_limite = datetime.utcnow() - timedelta(days=RETENTION_JOURNAL_JOURS)
        nb_supprimes = (
            db.query(JournalActivite)
            .filter(JournalActivite.date_creation < date_limite)
            .delete(synchronize_session=False)
        )
        db.commit()
        return {"entrees_supprimees": nb_supprimes}
    finally:
        db.close()
