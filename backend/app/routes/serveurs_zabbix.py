from concurrent.futures import ThreadPoolExecutor
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.serveur_zabbix import ServeurZabbix
from app.models.site import Site
from app.models.equipement import Equipement, StatutEquipement
from app.models.type_equipement import TypeEquipement
from app.schemas.serveur_zabbix import ServeurZabbixCreate, ServeurZabbixUpdate, ServeurZabbixOut
from app.routes.permissions import require_admin
from app.services.reseau import pinger_ip, normaliser_mac
from app.services.supervision import mode_par_defaut, resoudre_nom_hote
from app.services.zabbix_api import ErreurZabbix, appeler, lister_hotes, version_api, _version_tuple

router = APIRouter(prefix="/api/serveurs-zabbix", tags=["serveurs-zabbix"])

LIBELLE_TYPE_SERVEUR_ZABBIX = "Serveur Zabbix"


def _mac_valide(mac):
    try:
        return normaliser_mac(mac)
    except ValueError:
        raise HTTPException(status_code=400, detail="Adresse MAC invalide (format attendu : AA:BB:CC:DD:EE:FF)")


def _id_type_serveur_zabbix(db: Session) -> int:
    type_existant = db.query(TypeEquipement).filter(TypeEquipement.libelle == LIBELLE_TYPE_SERVEUR_ZABBIX).first()
    if type_existant:
        return type_existant.id
    nouveau_type = TypeEquipement(libelle=LIBELLE_TYPE_SERVEUR_ZABBIX, icone="", est_type_inconnu=False)
    db.add(nouveau_type)
    db.flush()
    return nouveau_type.id


def _synchroniser_equipement(db: Session, serveur: ServeurZabbix):
    """Crée (ou met à jour) l'équipement qui représente le serveur sur la carte,
    avec un ping immédiat pour connaître son statut."""
    if serveur.site_id is None:
        return

    statut = StatutEquipement.disponible if pinger_ip(serveur.adresse_ip) else StatutEquipement.indisponible

    equipement = None
    if serveur.equipement_id:
        equipement = db.query(Equipement).filter(Equipement.id == serveur.equipement_id).first()

    if equipement is None:
        equipement = Equipement(
            site_id=serveur.site_id,
            type_id=_id_type_serveur_zabbix(db),
            nom=serveur.nom,
            adresse_ip=serveur.adresse_ip,
            adresse_mac=serveur.adresse_mac,
            statut=statut,
            type_detecte_auto=False,
        )
        db.add(equipement)
        db.flush()
        serveur.equipement_id = equipement.id
    else:
        equipement.site_id = serveur.site_id
        equipement.nom = serveur.nom
        equipement.adresse_ip = serveur.adresse_ip
        equipement.adresse_mac = serveur.adresse_mac
        equipement.statut = statut


@router.get("/", response_model=list[ServeurZabbixOut])
def lister_serveurs(db: Session = Depends(get_db), admin=Depends(require_admin)):
    return db.query(ServeurZabbix).all()


@router.post("/", response_model=ServeurZabbixOut)
def creer_serveur(serveur_in: ServeurZabbixCreate, db: Session = Depends(get_db), admin=Depends(require_admin)):
    site = db.query(Site).filter(Site.id == serveur_in.site_id).first()
    if not site:
        raise HTTPException(status_code=404, detail="Site introuvable")

    adresse_ip = serveur_in.adresse_ip.strip()
    if db.query(ServeurZabbix).filter(ServeurZabbix.adresse_ip == adresse_ip).first():
        raise HTTPException(status_code=400, detail="Un serveur Zabbix avec cette adresse IP existe déjà")

    nouveau = ServeurZabbix(
        nom=serveur_in.nom,
        adresse_ip=adresse_ip,
        adresse_mac=_mac_valide(serveur_in.adresse_mac),
        site_id=serveur_in.site_id,
        description=serveur_in.description,
        url_api=(serveur_in.url_api or "").strip() or None,
        jeton_api=(serveur_in.jeton_api or "").strip() or None,
        verifier_tls=serveur_in.verifier_tls,
    )
    db.add(nouveau)
    db.flush()
    _synchroniser_equipement(db, nouveau)
    db.commit()
    db.refresh(nouveau)
    return nouveau


@router.put("/{serveur_id}", response_model=ServeurZabbixOut)
def modifier_serveur(serveur_id: int, serveur_in: ServeurZabbixUpdate, db: Session = Depends(get_db), admin=Depends(require_admin)):
    serveur = db.query(ServeurZabbix).filter(ServeurZabbix.id == serveur_id).first()
    if not serveur:
        raise HTTPException(status_code=404, detail="Serveur introuvable")

    donnees = serveur_in.dict(exclude_unset=True)

    if "nom" in donnees:
        nom = (donnees["nom"] or "").strip()
        if not nom:
            raise HTTPException(status_code=400, detail="Le nom du serveur est obligatoire")
        donnees["nom"] = nom
    if "adresse_ip" in donnees:
        nouvelle_ip = (donnees["adresse_ip"] or "").strip()
        if not nouvelle_ip:
            raise HTTPException(status_code=400, detail="L'adresse IP est obligatoire")
        doublon = (
            db.query(ServeurZabbix)
            .filter(ServeurZabbix.adresse_ip == nouvelle_ip, ServeurZabbix.id != serveur.id)
            .first()
        )
        if doublon:
            raise HTTPException(status_code=400, detail="Un serveur Zabbix avec cette adresse IP existe déjà")
        donnees["adresse_ip"] = nouvelle_ip
        # L'URL de l'API proposée par défaut contient l'ancienne IP : on la suit si elle n'est pas modifiée ici
        ancienne_ip = serveur.adresse_ip
        if (
            nouvelle_ip != ancienne_ip
            and "url_api" not in donnees
            and serveur.url_api
            and f"//{ancienne_ip}" in serveur.url_api
        ):
            donnees["url_api"] = serveur.url_api.replace(f"//{ancienne_ip}", f"//{nouvelle_ip}", 1)

    if "site_id" in donnees and donnees["site_id"] is not None:
        if not db.query(Site).filter(Site.id == donnees["site_id"]).first():
            raise HTTPException(status_code=404, detail="Site introuvable")
    if "adresse_mac" in donnees:
        donnees["adresse_mac"] = _mac_valide(donnees["adresse_mac"])
    if "url_api" in donnees:
        donnees["url_api"] = (donnees["url_api"] or "").strip() or None
    if "jeton_api" in donnees:
        if donnees["jeton_api"] is None:
            donnees.pop("jeton_api")  # non modifié : jeton actuel conservé
        else:
            donnees["jeton_api"] = donnees["jeton_api"].strip() or None
    if donnees.get("verifier_tls") is None:
        donnees.pop("verifier_tls", None)

    for champ, valeur in donnees.items():
        setattr(serveur, champ, valeur)

    _synchroniser_equipement(db, serveur)
    db.commit()
    db.refresh(serveur)
    return serveur


@router.delete("/{serveur_id}")
def supprimer_serveur(serveur_id: int, db: Session = Depends(get_db), admin=Depends(require_admin)):
    serveur = db.query(ServeurZabbix).filter(ServeurZabbix.id == serveur_id).first()
    if not serveur:
        raise HTTPException(status_code=404, detail="Serveur introuvable")

    equipement_id = serveur.equipement_id
    db.delete(serveur)
    db.commit()

    # L'équipement qui représentait le serveur sur la carte disparaît aussi (si aucune alerte ne s'y rattache)
    if equipement_id:
        try:
            equipement = db.query(Equipement).filter(Equipement.id == equipement_id).first()
            if equipement:
                db.delete(equipement)
                db.commit()
        except Exception:
            db.rollback()

    return {"message": "Serveur supprimé"}


# --- Liste des hôtes du serveur Zabbix (API) et import dans ZraNexus ----------

def _serveur_avec_api(db: Session, serveur_id: int) -> ServeurZabbix:
    serveur = db.query(ServeurZabbix).filter(ServeurZabbix.id == serveur_id).first()
    if not serveur:
        raise HTTPException(status_code=404, detail="Serveur introuvable")
    if not serveur.api_configuree:
        raise HTTPException(status_code=422, detail="Renseigne d'abord l'adresse de l'API et le jeton d'API de ce serveur Zabbix.")
    return serveur


def _hotes(serveur: ServeurZabbix) -> list:
    try:
        hotes = lister_hotes(serveur.url_api, serveur.jeton_api, serveur.verifier_tls)
    except ErreurZabbix as erreur:
        raise HTTPException(status_code=502, detail=f"API Zabbix : {erreur}")
    for hote in hotes:
        if hote["boucle_locale"]:
            hote["adresse_ip"] = serveur.adresse_ip  # surveillé via 127.0.0.1 : c'est le serveur Zabbix lui-même
    return hotes


def _equipement_correspondant(db: Session, serveur: ServeurZabbix, hote: dict):
    """Équipement ZraNexus qui correspond à l'hôte : déjà importé (même hostid), sinon même adresse IP."""
    equipement = (
        db.query(Equipement)
        .filter(Equipement.zabbix_hostid == hote["hostid"], Equipement.serveur_zabbix_id == serveur.id)
        .first()
    )
    if not equipement and hote["adresse_ip"]:
        equipement = db.query(Equipement).filter(Equipement.adresse_ip == hote["adresse_ip"]).first()
    return equipement


@router.post("/{serveur_id}/tester-api")
def tester_api(serveur_id: int, db: Session = Depends(get_db), admin=Depends(require_admin)):
    serveur = _serveur_avec_api(db, serveur_id)
    try:
        version = version_api(serveur.url_api, serveur.verifier_tls)
        nombre = appeler(
            serveur.url_api, "host.get", {"countOutput": True}, jeton=serveur.jeton_api,
            version=_version_tuple(version), verifier_tls=serveur.verifier_tls,
        )
    except ErreurZabbix as erreur:
        raise HTTPException(status_code=502, detail=f"API Zabbix : {erreur}")
    return {"version": version, "nb_hotes": int(nombre or 0)}


@router.get("/{serveur_id}/hotes")
def lister_hotes_zabbix(serveur_id: int, db: Session = Depends(get_db), admin=Depends(require_admin)):
    serveur = _serveur_avec_api(db, serveur_id)
    resultat = []
    for hote in _hotes(serveur):
        equipement = _equipement_correspondant(db, serveur, hote)
        resultat.append({
            **hote,
            "equipement": {"id": equipement.id, "nom": equipement.nom, "site_id": equipement.site_id,
                           "importe": equipement.zabbix_hostid == hote["hostid"]} if equipement else None,
        })
    return resultat


class HoteAImporter(BaseModel):
    hostid: str
    site_id: int
    categorie: Optional[str] = None


class ImportHotes(BaseModel):
    hotes: list[HoteAImporter]


@router.post("/{serveur_id}/importer")
def importer_hotes(serveur_id: int, import_in: ImportHotes, db: Session = Depends(get_db), admin=Depends(require_admin)):
    """Crée dans ZraNexus les hôtes Zabbix choisis (sans les placer : l'administrateur les dispose ensuite sur la
    topologie ou le plan). Un hôte dont l'IP est déjà connue est relié à l'équipement existant, sans doublon."""
    from app.routes.equipements import LIBELLES_PAR_CATEGORIE, trouver_ou_creer_type

    serveur = _serveur_avec_api(db, serveur_id)
    par_hostid = {h["hostid"]: h for h in _hotes(serveur)}  # données relues côté serveur, pas reçues du navigateur
    sites_valides = {s.id for s in db.query(Site.id).all()}

    crees, relies, ignores = [], [], []
    for choix in import_in.hotes:
        hote = par_hostid.get(choix.hostid)
        if not hote:
            ignores.append({"hostid": choix.hostid, "raison": "hôte introuvable dans Zabbix"})
            continue
        if choix.site_id not in sites_valides:
            ignores.append({"hostid": choix.hostid, "nom": hote["nom"], "raison": "site introuvable"})
            continue
        existant = _equipement_correspondant(db, serveur, hote)
        if existant:
            if existant.zabbix_hostid == hote["hostid"] and existant.serveur_zabbix_id == serveur.id:
                ignores.append({"hostid": choix.hostid, "nom": hote["nom"], "raison": "déjà importé"})
            else:
                existant.zabbix_hostid, existant.serveur_zabbix_id = hote["hostid"], serveur.id
                relies.append(existant.nom)
            continue

        ip = hote["adresse_ip"] or (resoudre_nom_hote(hote["dns"]) if hote["dns"] else None)
        if ip and ip.startswith("127."):
            ip = None  # nom DNS qui désigne la machine elle-même : inutilisable depuis ZraNexus
        mac = None
        try:
            mac = normaliser_mac(hote["adresse_mac"])
        except ValueError:
            pass
        if not ip and not mac:
            ignores.append({"hostid": choix.hostid, "nom": hote["nom"], "raison": "ni adresse IP ni MAC dans Zabbix"})
            continue
        categorie = choix.categorie if choix.categorie in LIBELLES_PAR_CATEGORIE else hote["categorie"]
        equipement = Equipement(
            site_id=choix.site_id,
            nom=hote["nom"][:100],
            adresse_ip=ip,
            adresse_mac=mac,
            nom_hote=hote["dns"] if not hote["adresse_ip"] else None,
            type_id=trouver_ou_creer_type(db, categorie) if categorie else None,
            type_detecte_auto=False,
            mode_supervision=mode_par_defaut(LIBELLES_PAR_CATEGORIE.get(categorie)),
            statut=StatutEquipement.disponible,
            zabbix_hostid=hote["hostid"],
            serveur_zabbix_id=serveur.id,
        )
        db.add(equipement)
        crees.append(equipement)

    db.flush()
    # Statut immédiat (ping en parallèle) ; ensuite le ping automatique prend le relais toutes les 2 minutes
    avec_ip = [e for e in crees if e.adresse_ip]
    with ThreadPoolExecutor(max_workers=20) as pool:
        for equipement, repond in zip(avec_ip, pool.map(lambda e: pinger_ip(e.adresse_ip), avec_ip)):
            equipement.statut = StatutEquipement.disponible if repond else StatutEquipement.indisponible
    db.commit()
    return {"crees": [e.nom for e in crees], "relies": relies, "ignores": ignores}
