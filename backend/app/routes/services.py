from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth.security import get_current_user
from app.database import get_db
from app.models.equipement import Equipement
from app.models.service_surveille import ServiceSurveille
from app.services.supervision import verifier_port

router = APIRouter(tags=["services"])


class ServiceIn(BaseModel):
    nom: str = Field(min_length=1, max_length=50)
    port: int = Field(ge=1, le=65535)


def _format(service: ServiceSurveille) -> dict:
    return {
        "id": service.id,
        "equipement_id": service.equipement_id,
        "nom": service.nom,
        "port": service.port,
        "statut": service.statut,
        "temps_reponse_ms": service.temps_reponse_ms,
        "date_verification": service.date_verification,
        "date_changement": service.date_changement,
    }


def _tester(service: ServiceSurveille, ip):
    ok, temps = verifier_port(ip, service.port) if ip else (False, None)
    maintenant = datetime.utcnow()
    nouveau = "ok" if ok else "injoignable"
    if nouveau != service.statut:
        service.date_changement = maintenant
    service.statut, service.temps_reponse_ms, service.date_verification = nouveau, temps, maintenant


@router.get("/api/equipements/{equipement_id}/services")
def lister_services(equipement_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    services = db.query(ServiceSurveille).filter(ServiceSurveille.equipement_id == equipement_id).order_by(ServiceSurveille.port).all()
    return [_format(s) for s in services]


@router.post("/api/equipements/{equipement_id}/services")
def ajouter_service(equipement_id: int, service_in: ServiceIn, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    equipement = db.query(Equipement).filter(Equipement.id == equipement_id).first()
    if not equipement:
        raise HTTPException(status_code=404, detail="Équipement introuvable")
    if any(s.port == service_in.port for s in equipement.services):
        raise HTTPException(status_code=409, detail=f"Le port {service_in.port} est déjà surveillé sur cet équipement.")
    service = ServiceSurveille(equipement_id=equipement_id, nom=service_in.nom.strip(), port=service_in.port)
    db.add(service)
    _tester(service, equipement.adresse_ip)  # premier résultat tout de suite, sans attendre le cycle de 2 minutes
    db.commit()
    db.refresh(service)
    return _format(service)


@router.post("/api/services/{service_id}/tester")
def tester_service(service_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    service = db.query(ServiceSurveille).filter(ServiceSurveille.id == service_id).first()
    if not service:
        raise HTTPException(status_code=404, detail="Service introuvable")
    equipement = db.query(Equipement).filter(Equipement.id == service.equipement_id).first()
    _tester(service, equipement.adresse_ip if equipement else None)
    db.commit()
    return _format(service)


@router.delete("/api/services/{service_id}")
def supprimer_service(service_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    service = db.query(ServiceSurveille).filter(ServiceSurveille.id == service_id).first()
    if not service:
        raise HTTPException(status_code=404, detail="Service introuvable")
    db.delete(service)
    db.commit()
    return {"detail": "Service retiré"}
