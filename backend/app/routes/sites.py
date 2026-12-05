import os
import shutil
import uuid
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.site import Site
from app.models.permission import Permission
from app.schemas.site import SiteCreate, SiteUpdate, SiteOut, DemandeSuppressionSite
from app.auth.security import get_current_user
from app.routes.permissions import require_admin
from app.config import UPLOADS_DIR

router = APIRouter(prefix="/api/sites", tags=["sites"])
UPLOAD_DIR = os.path.join(UPLOADS_DIR, "plans")
os.makedirs(UPLOAD_DIR, exist_ok=True)


def sites_ids_autorises(db: Session, current_user) -> list[int]:
    permissions = db.query(Permission).filter(Permission.utilisateur_id == current_user.id).all()
    return [p.site_id for p in permissions]


def sites_en_alerte(db: Session) -> dict[int, int]:
    """{site_id: nb d'alertes non résolues}. Une alerte compte pour son site, ou pour le site de son équipement."""
    from app.models.alerte_zabbix import AlerteZabbix
    from app.models.equipement import Equipement

    equipements = {e.id: e.site_id for e in db.query(Equipement.id, Equipement.site_id).all()}
    comptes: dict[int, int] = {}
    for alerte in db.query(AlerteZabbix).filter(AlerteZabbix.resolue.is_(False)).all():
        site_id = alerte.site_id or equipements.get(alerte.equipement_id)
        if site_id:
            comptes[site_id] = comptes.get(site_id, 0) + 1
    return comptes


def sites_hors_service(db: Session) -> dict[int, int]:
    """{site_id: nb d'équipements indisponibles} (statut mis à jour par le ping automatique)."""
    from app.models.equipement import Equipement

    comptes: dict[int, int] = {}
    # seuls les équipements supervisés avec alertes comptent : un switch non manageable (sans IP)
    # n'est pas « hors service », un PC « suivi sans alerte » éteint non plus
    indisponibles = db.query(Equipement.site_id).filter(
        Equipement.statut == "indisponible",
        Equipement.adresse_ip.isnot(None),
        Equipement.adresse_ip != "",
        Equipement.mode_supervision == "alerte",
    )
    for (site_id,) in indisponibles.all():
        if site_id:
            comptes[site_id] = comptes.get(site_id, 0) + 1
    # un équipement qui répond mais dont un service surveillé (HTTP, FTP…) est tombé compte aussi
    from app.models.service_surveille import ServiceSurveille

    services_tombes = (
        db.query(Equipement.site_id, Equipement.id)
        .join(ServiceSurveille, ServiceSurveille.equipement_id == Equipement.id)
        .filter(ServiceSurveille.statut == "injoignable", Equipement.statut == "disponible", Equipement.mode_supervision == "alerte")
        .distinct()
    )
    for site_id, _ in services_tombes.all():
        if site_id:
            comptes[site_id] = comptes.get(site_id, 0) + 1
    return comptes


def sites_a_probleme(db: Session) -> set[int]:
    """Sites à problème : alerte Zabbix non résolue ou au moins un équipement indisponible."""
    return set(sites_en_alerte(db)) | set(sites_hors_service(db))


def sites_relies(db: Session) -> set[int]:
    """Ids des sites ayant au moins une liaison avec un équipement d'un autre site."""
    from app.models.equipement import Equipement
    from app.models.liaison_inter_site import LiaisonInterSite

    equipements = {e.id: e.site_id for e in db.query(Equipement.id, Equipement.site_id).all()}
    relies: set[int] = set()
    for l in db.query(LiaisonInterSite).all():
        a = equipements.get(l.equipement_source_id)
        b = equipements.get(l.equipement_destination_id)
        if a and b and a != b:
            relies.update((a, b))
    return relies


@router.get("/", response_model=list[SiteOut])
def list_sites(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    if current_user.role == "admin":
        return db.query(Site).all()
    ids_autorises = sites_ids_autorises(db, current_user)
    return db.query(Site).filter(Site.id.in_(ids_autorises)).all()


@router.post("/", response_model=SiteOut)
def create_site(site_in: SiteCreate, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    new_site = Site(**site_in.dict())
    db.add(new_site)
    db.commit()
    db.refresh(new_site)
    if current_user.role != "admin":
        # un délégué ne voit que ses sites : celui qu'il crée lui est attribué, sinon il disparaîtrait aussitôt
        db.add(Permission(utilisateur_id=current_user.id, site_id=new_site.id))
        db.commit()
    return new_site


@router.get("/stats")
def get_sites_stats(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    from sqlalchemy import func

    resultats = (
        db.query(Site.pays, Site.ville, func.count(Site.id).label("total"))
        .group_by(Site.pays, Site.ville)
        .all()
    )

    return [
        {"pays": pays, "ville": ville, "total": total}
        for pays, ville, total in resultats
    ]


@router.get("/pays")
def get_sites_par_pays(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Agrégation par pays pour le globe : centroïde des sites, total, présence d'alerte non résolue."""
    query = db.query(Site)
    if current_user.role != "admin":
        query = query.filter(Site.id.in_(sites_ids_autorises(db, current_user)))
    sites = query.all()

    from app.utils_pays import cle_pays

    par_pays: dict[str, dict] = {}
    ids_par_pays: dict[str, list[int]] = {}
    for site in sites:
        cle = cle_pays(site.pays)
        entree = par_pays.setdefault(
            cle,
            {"pays": site.pays.strip(), "nb_sites": 0, "lat_total": 0.0, "lng_total": 0.0, "nb_coords": 0, "a_alerte": False},
        )
        entree["nb_sites"] += 1
        if site.latitude is not None and site.longitude is not None:
            entree["lat_total"] += site.latitude
            entree["lng_total"] += site.longitude
            entree["nb_coords"] += 1
        ids_par_pays.setdefault(cle, []).append(site.id)

    a_probleme = sites_a_probleme(db)
    for pays, ids in ids_par_pays.items():
        par_pays[pays]["a_alerte"] = any(sid in a_probleme for sid in ids)

    resultat = []
    for entree in par_pays.values():
        nb_coords = entree["nb_coords"]
        resultat.append({
            "pays": entree["pays"],
            "nb_sites": entree["nb_sites"],
            "latitude": entree["lat_total"] / nb_coords if nb_coords else None,
            "longitude": entree["lng_total"] / nb_coords if nb_coords else None,
            "a_alerte": entree["a_alerte"],
        })
    return resultat


@router.get("/etat")
def get_etat_sites(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """État de chaque site pour les filtres et la mise en évidence.

    en_alerte : site à problème (alerte Zabbix en cours ou équipement indisponible).
    """
    query = db.query(Site)
    if current_user.role != "admin":
        query = query.filter(Site.id.in_(sites_ids_autorises(db, current_user)))
    alertes = sites_en_alerte(db)
    hors_service = sites_hors_service(db)
    relies = sites_relies(db)
    return [
        {
            "site_id": s.id,
            "en_alerte": s.id in alertes or s.id in hors_service,
            "nb_alertes": alertes.get(s.id, 0),
            "nb_hors_service": hors_service.get(s.id, 0),
            "relie": s.id in relies,
        }
        for s in query.all()
    ]


@router.get("/suppressions", response_model=list[SiteOut])
def lister_demandes_suppression(db: Session = Depends(get_db), admin=Depends(require_admin)):
    """Sites dont la suppression attend la validation d'un administrateur, les plus anciennes demandes d'abord."""
    return (
        db.query(Site)
        .filter(Site.suppression_demandee_le.isnot(None))
        .order_by(Site.suppression_demandee_le)
        .all()
    )


@router.get("/{site_id}", response_model=SiteOut)
def get_site(site_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    site = db.query(Site).filter(Site.id == site_id).first()
    if not site:
        raise HTTPException(status_code=404, detail="Site introuvable")

    if current_user.role != "admin" and site.id not in sites_ids_autorises(db, current_user):
        raise HTTPException(status_code=403, detail="Accès non autorisé à ce site")

    return site


@router.put("/{site_id}", response_model=SiteOut)
def update_site(site_id: int, site_in: SiteUpdate, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    site = db.query(Site).filter(Site.id == site_id).first()
    if not site:
        raise HTTPException(status_code=404, detail="Site introuvable")

    for field, value in site_in.dict(exclude_unset=True).items():
        setattr(site, field, value)

    db.commit()
    db.refresh(site)
    return site


def _site_ou_404(db: Session, site_id: int) -> Site:
    site = db.query(Site).filter(Site.id == site_id).first()
    if not site:
        raise HTTPException(status_code=404, detail="Site introuvable")
    return site


def supprimer_site_et_dependances(db: Session, site: Site) -> dict:
    """Supprime le site et tout ce qui en dépend : équipements (avec leurs liaisons, historique, interfaces…),
    zones de topologie et sites autorisés des délégués. Les alertes et serveurs Zabbix restent, détachés."""
    from app.models.alerte_zabbix import AlerteZabbix
    from app.models.equipement import Equipement
    from app.models.serveur_zabbix import ServeurZabbix
    from app.models.service_surveille import ServiceSurveille
    from app.models.zone_topologie import ZoneTopologie
    from app.routes.equipements import supprimer_dependances

    ids_equipements = [e.id for e in db.query(Equipement.id).filter(Equipement.site_id == site.id).all()]
    nb_liaisons = 0
    for equipement_id in ids_equipements:
        nb_liaisons += supprimer_dependances(db, equipement_id)
    if ids_equipements:
        db.query(ServiceSurveille).filter(ServiceSurveille.equipement_id.in_(ids_equipements)).delete(synchronize_session=False)
        db.query(ServeurZabbix).filter(ServeurZabbix.equipement_id.in_(ids_equipements)).update(
            {ServeurZabbix.equipement_id: None}, synchronize_session=False
        )
        db.query(Equipement).filter(Equipement.id.in_(ids_equipements)).delete(synchronize_session=False)

    db.query(ZoneTopologie).filter(ZoneTopologie.site_id == site.id).delete(synchronize_session=False)
    db.query(Permission).filter(Permission.site_id == site.id).delete(synchronize_session=False)
    db.query(AlerteZabbix).filter(AlerteZabbix.site_id == site.id).update({AlerteZabbix.site_id: None}, synchronize_session=False)
    db.query(ServeurZabbix).filter(ServeurZabbix.site_id == site.id).update({ServeurZabbix.site_id: None}, synchronize_session=False)
    db.delete(site)
    db.commit()
    return {"equipements_supprimes": len(ids_equipements), "liaisons_supprimees": nb_liaisons}


@router.post("/{site_id}/demande-suppression", response_model=SiteOut)
def demander_suppression_site(
    site_id: int,
    demande: DemandeSuppressionSite,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Un délégué ne supprime pas un site : il en fait la demande, qu'un administrateur valide ou refuse."""
    site = _site_ou_404(db, site_id)
    if current_user.role != "admin" and site.id not in sites_ids_autorises(db, current_user):
        raise HTTPException(status_code=403, detail="Accès non autorisé à ce site")
    if site.suppression_demandee_le:
        raise HTTPException(status_code=409, detail=f"Suppression déjà demandée par {site.suppression_demandee_par}")

    site.suppression_demandee_par = current_user.identifiant
    site.suppression_demandee_le = datetime.utcnow()
    site.suppression_motif = (demande.motif or "").strip()[:500] or None
    db.commit()
    db.refresh(site)
    return site


@router.delete("/{site_id}/demande-suppression", response_model=SiteOut)
def annuler_demande_suppression_site(site_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Refus par un administrateur, ou retrait de sa propre demande par le délégué qui l'a faite."""
    site = _site_ou_404(db, site_id)
    if not site.suppression_demandee_le:
        raise HTTPException(status_code=404, detail="Aucune demande de suppression pour ce site")
    if current_user.role != "admin" and site.suppression_demandee_par != current_user.identifiant:
        raise HTTPException(status_code=403, detail="Seul un administrateur peut refuser cette demande")

    site.suppression_demandee_par = None
    site.suppression_demandee_le = None
    site.suppression_motif = None
    db.commit()
    db.refresh(site)
    return site


@router.delete("/{site_id}")
def delete_site(site_id: int, db: Session = Depends(get_db), admin=Depends(require_admin)):
    """Suppression définitive : réservée à l'administrateur (c'est ainsi qu'il valide une demande)."""
    site = _site_ou_404(db, site_id)
    resultat = supprimer_site_et_dependances(db, site)
    return {"detail": "Site supprimé", **resultat}


@router.post("/{site_id}/plan")
def upload_plan_site(
    site_id: int,
    fichier: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    site = db.query(Site).filter(Site.id == site_id).first()
    if not site:
        raise HTTPException(status_code=404, detail="Site introuvable")

    if current_user.role != "admin" and site.id not in sites_ids_autorises(db, current_user):
        raise HTTPException(status_code=403, detail="Accès non autorisé à ce site")

    extension = os.path.splitext(fichier.filename)[1]
    nom_fichier = f"site_{site_id}_{uuid.uuid4().hex}{extension}"
    chemin_disque = os.path.join(UPLOAD_DIR, nom_fichier)

    with open(chemin_disque, "wb") as f:
        shutil.copyfileobj(fichier.file, f)

    site.plan_origine = f"/uploads/plans/{nom_fichier}"
    db.commit()
    db.refresh(site)

    return {"plan_origine": site.plan_origine}