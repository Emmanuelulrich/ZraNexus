from sqlalchemy import Column, Float, ForeignKey, Integer, String

from app.database import Base


class ZoneTopologie(Base):
    """Rectangle coloré avec un nom, dessiné par l'administrateur sur la topologie pour regrouper un réseau
    (ex. « 192.168.8.0/24 »). site_id : site affiché quand la zone a été créée (vide = visible partout)."""

    __tablename__ = "zones_topologie"

    id = Column(Integer, primary_key=True, index=True)
    site_id = Column(Integer, ForeignKey("sites.id", ondelete="CASCADE"), nullable=True, index=True)
    x = Column(Float, nullable=False)
    y = Column(Float, nullable=False)
    largeur = Column(Float, nullable=False, default=260)
    hauteur = Column(Float, nullable=False, default=180)
    libelle = Column(String(100), nullable=True)
    couleur = Column(String(20), nullable=False, default="vert")
    # Étiquette : taille (px), police et couleur du texte (vide = assortie à la zone)
    taille_texte = Column(Integer, nullable=False, default=14, server_default="14")
    police = Column(String(30), nullable=False, default="standard", server_default="standard")
    couleur_texte = Column(String(7), nullable=True)
