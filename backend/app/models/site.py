from sqlalchemy import Column, Integer, String, Float, DateTime
from app.database import Base


class Site(Base):
    __tablename__ = "sites"

    id = Column(Integer, primary_key=True, index=True)
    nom = Column(String(100), nullable=False)
    pays = Column(String(100), nullable=False)
    ville = Column(String(100), nullable=False)
    quartier = Column(String(100), nullable=True)
    rue = Column(String(150), nullable=True)  # facultatif : rue, avenue ou boulevard du site
    repere = Column(String(150), nullable=True)
    plan_origine = Column(String(255), nullable=True)
    plan_modelise = Column(String(255), nullable=True)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    largeur_plan_metres = Column(Float, nullable=True)
    # Demande de suppression d'un délégué, en attente de validation par un administrateur
    suppression_demandee_par = Column(String(50), nullable=True)
    suppression_demandee_le = Column(DateTime, nullable=True)
    suppression_motif = Column(String(500), nullable=True)