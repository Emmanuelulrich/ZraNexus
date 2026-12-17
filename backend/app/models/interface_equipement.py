from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, JSON, String

from app.database import Base


class InterfaceEquipement(Base):
    """Interface d'un routeur (ou switch manageable) lue en SNMP lors du scan du routeur."""

    __tablename__ = "interfaces_equipement"

    id = Column(Integer, primary_key=True, index=True)
    equipement_id = Column(Integer, ForeignKey("equipements.id", ondelete="CASCADE"), nullable=False, index=True)
    if_index = Column(Integer, nullable=False)
    nom = Column(String(100), nullable=False)
    description = Column(String(255), nullable=True)
    physique = Column(Boolean, default=True)
    adresse_mac = Column(String(17), nullable=True)
    vitesse_mbps = Column(Integer, nullable=True)
    etat_admin = Column(String(10), nullable=True)  # up : activée ; down : désactivée (shutdown)
    etat = Column(String(10), nullable=True)        # up : lien actif ; down : pas de lien
    adresses = Column(JSON, nullable=True)          # [{"ip": ..., "masque": ...}]
    date_lecture = Column(DateTime, default=datetime.utcnow)
