from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.equipement import Equipement
from app.models.liaison_inter_site import LiaisonInterSite
from app.schemas.liaison_inter_site import (
    LiaisonInterSiteCreate,
    LiaisonInterSiteUpdate,
    LiaisonInterSiteOut,
)
from app.auth.security import get_current_user

router = APIRouter(prefix="/api/liaisons", tags=["liaisons"])


def _nettoyer(donnees: dict) -> dict:
    """Chaînes vides -> None, espaces retirés."""
    propre = {}
    for cle, valeur in donnees.items():
        if isinstance(valeur, str):
            valeur = valeur.strip() or None
        propre[cle] = valeur
    return propre


@router.get("/", response_model=list[LiaisonInterSiteOut])
def list_liaisons(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    return db.query(LiaisonInterSite).all()


@router.post("/", response_model=LiaisonInterSiteOut)
def create_liaison(liaison_in: LiaisonInterSiteCreate, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    donnees = _nettoyer(liaison_in.model_dump())

    if donnees["equipement_source_id"] == donnees["equipement_destination_id"]:
        raise HTTPException(status_code=400, detail="Une liaison doit relier deux équipements différents")

    ids = {donnees["equipement_source_id"], donnees["equipement_destination_id"]}
    if db.query(Equipement).filter(Equipement.id.in_(ids)).count() != 2:
        raise HTTPException(status_code=404, detail="Équipement introuvable")

    new_liaison = LiaisonInterSite(**donnees)
    db.add(new_liaison)
    db.commit()
    db.refresh(new_liaison)
    return new_liaison


def _contexte_liaisons(db: Session, current_user):
    """Sites visibles par l'utilisateur et équipements indexés (les non-admin ne voient que leurs sites)."""
    from app.models.site import Site
    from app.routes.sites import sites_ids_autorises

    requete = db.query(Site)
    if current_user.role != "admin":
        requete = requete.filter(Site.id.in_(sites_ids_autorises(db, current_user)))
    sites = {s.id: s for s in requete.all()}
    equipements = {e.id: e for e in db.query(Equipement).all()}
    return sites, equipements


@router.get("/inter-pays")
def get_liaisons_inter_pays(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Liaisons agrégées entre pays différents (pour le globe), regroupées par paire de pays + catégorie."""
    from app.utils_pays import cle_pays

    sites, equipements = _contexte_liaisons(db, current_user)

    groupes: dict[tuple, dict] = {}
    for liaison in db.query(LiaisonInterSite).all():
        eq_src = equipements.get(liaison.equipement_source_id)
        eq_dst = equipements.get(liaison.equipement_destination_id)
        if not eq_src or not eq_dst:
            continue
        site_src = sites.get(eq_src.site_id)
        site_dst = sites.get(eq_dst.site_id)
        if not site_src or not site_dst or cle_pays(site_src.pays) == cle_pays(site_dst.pays):
            continue

        pays_a, pays_b = sorted([site_src.pays.strip(), site_dst.pays.strip()], key=cle_pays)
        categorie = liaison.categorie or "inconnu"
        cle = (cle_pays(pays_a), cle_pays(pays_b), categorie)
        groupes.setdefault(cle, {"pays_a": pays_a, "pays_b": pays_b, "categorie": categorie, "nb_liaisons": 0})
        groupes[cle]["nb_liaisons"] += 1

    return list(groupes.values())


@router.get("/inter-pays/detail")
def get_detail_liaisons_inter_pays(
    pays_a: str,
    pays_b: str,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Fiche complète des liaisons entre deux pays (cliquées sur le globe)."""
    from app.utils_pays import cle_pays

    sites, equipements = _contexte_liaisons(db, current_user)
    voulus = {cle_pays(pays_a), cle_pays(pays_b)}

    resultat = []
    for l in db.query(LiaisonInterSite).all():
        eq_src = equipements.get(l.equipement_source_id)
        eq_dst = equipements.get(l.equipement_destination_id)
        if not eq_src or not eq_dst:
            continue
        site_src = sites.get(eq_src.site_id)
        site_dst = sites.get(eq_dst.site_id)
        if not site_src or not site_dst:
            continue
        if {cle_pays(site_src.pays), cle_pays(site_dst.pays)} != voulus or len(voulus) != 2:
            continue
        resultat.append({
            "id": l.id,
            "categorie": l.categorie or "inconnu",
            "type_liaison": l.type_liaison,
            "debit": l.debit,
            "sous_reseau": l.sous_reseau,
            "description": l.description,
            "site_source": f"{site_src.nom} ({site_src.ville}, {site_src.pays})",
            "equipement_source": eq_src.nom,
            "interface_source": l.interface_source,
            "site_destination": f"{site_dst.nom} ({site_dst.ville}, {site_dst.pays})",
            "equipement_destination": eq_dst.nom,
            "interface_destination": l.interface_destination,
        })
    return resultat


@router.get("/intra-pays/{pays}")
def get_liaisons_intra_pays(pays: str, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Liaisons entre sites d'un même pays."""
    from app.utils_pays import cle_pays

    sites, equipements = _contexte_liaisons(db, current_user)
    sites_du_pays = {i: s for i, s in sites.items() if cle_pays(s.pays) == cle_pays(pays)}

    resultat = []
    for liaison in db.query(LiaisonInterSite).all():
        eq_src = equipements.get(liaison.equipement_source_id)
        eq_dst = equipements.get(liaison.equipement_destination_id)
        if not eq_src or not eq_dst:
            continue
        site_src = sites_du_pays.get(eq_src.site_id)
        site_dst = sites_du_pays.get(eq_dst.site_id)
        if not site_src or not site_dst or site_src.id == site_dst.id:
            continue
        resultat.append({
            "site_source_id": site_src.id,
            "site_source_nom": site_src.nom,
            "site_destination_id": site_dst.id,
            "site_destination_nom": site_dst.nom,
            "categorie": liaison.categorie or "inconnu",
            "type_liaison": liaison.type_liaison,
        })
    return resultat


@router.get("/{liaison_id}", response_model=LiaisonInterSiteOut)
def get_liaison(liaison_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    liaison = db.query(LiaisonInterSite).filter(LiaisonInterSite.id == liaison_id).first()
    if not liaison:
        raise HTTPException(status_code=404, detail="Liaison introuvable")
    return liaison


@router.put("/{liaison_id}", response_model=LiaisonInterSiteOut)
def update_liaison(liaison_id: int, liaison_in: LiaisonInterSiteUpdate, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    liaison = db.query(LiaisonInterSite).filter(LiaisonInterSite.id == liaison_id).first()
    if not liaison:
        raise HTTPException(status_code=404, detail="Liaison introuvable")

    for cle, valeur in _nettoyer(liaison_in.model_dump(exclude_unset=True)).items():
        setattr(liaison, cle, valeur)

    db.commit()
    db.refresh(liaison)
    return liaison


@router.delete("/{liaison_id}")
def delete_liaison(liaison_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    liaison = db.query(LiaisonInterSite).filter(LiaisonInterSite.id == liaison_id).first()
    if not liaison:
        raise HTTPException(status_code=404, detail="Liaison introuvable")

    db.delete(liaison)
    db.commit()
    return {"detail": "Liaison supprimée"}
