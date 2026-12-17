from fastapi import APIRouter, Depends, HTTPException
import re
from typing import Optional

from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.equipement import Equipement
from app.models.position_topologie import PositionTopologie
from app.models.zone_topologie import ZoneTopologie
from app.auth.security import get_current_user

router = APIRouter(prefix="/api/topologie", tags=["topologie"])


class PositionIn(BaseModel):
    equipement_id: int
    x: float
    y: float


class PositionOut(PositionIn):
    class Config:
        from_attributes = True


@router.get("/positions", response_model=list[PositionOut])
def lister_positions(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    return db.query(PositionTopologie).all()


@router.put("/positions", response_model=list[PositionOut])
def enregistrer_positions(positions: list[PositionIn], db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Crée ou met à jour la position de plusieurs équipements en une requête."""
    if not positions:
        return []

    ids = {p.equipement_id for p in positions}
    existants = {e.id for e in db.query(Equipement.id).filter(Equipement.id.in_(ids)).all()}
    if existants != ids:
        raise HTTPException(status_code=404, detail="Équipement introuvable")

    lignes = {l.equipement_id: l for l in db.query(PositionTopologie).filter(PositionTopologie.equipement_id.in_(ids)).all()}
    for p in positions:
        ligne = lignes.get(p.equipement_id)
        if ligne:
            ligne.x, ligne.y = p.x, p.y
        else:
            db.add(PositionTopologie(equipement_id=p.equipement_id, x=p.x, y=p.y))
    db.commit()
    return db.query(PositionTopologie).filter(PositionTopologie.equipement_id.in_(ids)).all()


@router.delete("/positions/{equipement_id}")
def retirer_de_la_topologie(equipement_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Retire un équipement de la page Topologie (l'équipement et ses liaisons ne sont pas supprimés)."""
    ligne = db.query(PositionTopologie).filter(PositionTopologie.equipement_id == equipement_id).first()
    if ligne:
        db.delete(ligne)
        db.commit()
    return {"detail": "Équipement retiré de la topologie"}


# --- Zones : rectangles nommés pour regrouper un réseau sur la topologie ---------

COULEURS_ZONE = ("vert", "cyan", "bleu", "violet", "rose", "orange", "jaune", "gris", "rouge")


POLICES_ZONE = ("standard", "arial", "verdana", "georgia", "times", "courier", "trebuchet", "impact")


class ZoneIn(BaseModel):
    site_id: Optional[int] = None
    x: float
    y: float
    largeur: float = Field(default=260, ge=40, le=5000)
    hauteur: float = Field(default=180, ge=30, le=5000)
    libelle: Optional[str] = Field(default=None, max_length=100)
    couleur: str = "vert"
    taille_texte: int = Field(default=14, ge=8, le=72)
    police: str = "standard"
    couleur_texte: Optional[str] = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")


class ZoneModif(BaseModel):
    x: Optional[float] = None
    y: Optional[float] = None
    largeur: Optional[float] = Field(default=None, ge=40, le=5000)
    hauteur: Optional[float] = Field(default=None, ge=30, le=5000)
    libelle: Optional[str] = Field(default=None, max_length=100)
    couleur: Optional[str] = None
    taille_texte: Optional[int] = Field(default=None, ge=8, le=72)
    police: Optional[str] = None
    couleur_texte: Optional[str] = Field(default=None, pattern=r"^(#[0-9a-fA-F]{6})?$")  # "" : couleur automatique


class ZoneOut(ZoneIn):
    id: int

    class Config:
        from_attributes = True


def _verifier_couleur(couleur):
    # couleur proposée (« vert »…) ou couleur libre choisie au sélecteur (« #a3e635 »)
    if couleur is not None and couleur not in COULEURS_ZONE and not re.fullmatch(r"#[0-9a-fA-F]{6}", couleur):
        raise HTTPException(status_code=422, detail="Couleur de zone invalide")


def _verifier_police(police):
    if police is not None and police not in POLICES_ZONE:
        raise HTTPException(status_code=422, detail="Police inconnue")


@router.get("/zones", response_model=list[ZoneOut])
def lister_zones(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    return db.query(ZoneTopologie).order_by(ZoneTopologie.id).all()


@router.post("/zones", response_model=ZoneOut)
def creer_zone(zone_in: ZoneIn, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    _verifier_couleur(zone_in.couleur)
    _verifier_police(zone_in.police)
    zone = ZoneTopologie(**zone_in.model_dump())
    db.add(zone)
    db.commit()
    db.refresh(zone)
    return zone


@router.put("/zones/{zone_id}", response_model=ZoneOut)
def modifier_zone(zone_id: int, zone_in: ZoneModif, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    zone = db.query(ZoneTopologie).filter(ZoneTopologie.id == zone_id).first()
    if not zone:
        raise HTTPException(status_code=404, detail="Zone introuvable")
    donnees = zone_in.model_dump(exclude_unset=True)
    _verifier_couleur(donnees.get("couleur"))
    _verifier_police(donnees.get("police"))
    if donnees.get("couleur_texte") == "":
        donnees["couleur_texte"] = None
    for champ, valeur in donnees.items():
        setattr(zone, champ, valeur)
    db.commit()
    db.refresh(zone)
    return zone


@router.delete("/zones/{zone_id}")
def supprimer_zone(zone_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    zone = db.query(ZoneTopologie).filter(ZoneTopologie.id == zone_id).first()
    if not zone:
        raise HTTPException(status_code=404, detail="Zone introuvable")
    db.delete(zone)
    db.commit()
    return {"detail": "Zone supprimée"}
