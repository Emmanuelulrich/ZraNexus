from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String

from app.database import Base


class ServiceSurveille(Base):
    """Service réseau d'un équipement dont on vérifie qu'il répond (port TCP : HTTP, FTP, SSH…)."""

    __tablename__ = "services_surveilles"

    id = Column(Integer, primary_key=True, index=True)
    equipement_id = Column(Integer, ForeignKey("equipements.id", ondelete="CASCADE"), nullable=False, index=True)
    nom = Column(String(50), nullable=False)
    port = Column(Integer, nullable=False)
    statut = Column(String(15), default="inconnu")  # ok | injoignable | inconnu (pas encore vérifié)
    temps_reponse_ms = Column(Integer, nullable=True)
    date_verification = Column(DateTime, nullable=True)
    date_changement = Column(DateTime, default=datetime.utcnow)
