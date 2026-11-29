from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import String, case, cast, func

from app.database import get_db
from app.models.equipement import Equipement
from app.models.alerte_zabbix import AlerteZabbix
from app.models.historique_statut import HistoriqueStatut
from app.models.liaison_inter_site import LiaisonInterSite
from app.models.position_topologie import PositionTopologie
from app.models.interface_equipement import InterfaceEquipement
from ipaddress import ip_address
from app.models.permission import Permission
from app.models.site import Site
from app.models.type_equipement import TypeEquipement
from app.schemas.equipement import EquipementCreate, EquipementUpdate, EquipementOut, ScanSnmpRequest
from app.schemas.historique_statut import HistoriqueStatutOut
from app.auth.security import get_current_user
from app.services.reseau import (
    pinger_ip,
    recuperer_mac,
    detecter_categorie_et_manageable,
    ping_detaille,
    normaliser_mac,
)
from app.services.notifications import evaluer_et_notifier, obtenir_config
from app.services.snmp import infos_snmp, table_arp_routeur
from app.services.supervision import ips_de_la_mac, mac_de, mode_par_defaut, resoudre_nom_hote, table_arp, tables_arp_des_sites
from app.models.equipement import StatutEquipement

router = APIRouter(prefix="/api/equipements", tags=["equipements"])


def sites_ids_autorises(db: Session, current_user) -> list[int]:
    permissions = db.query(Permission).filter(Permission.utilisateur_id == current_user.id).all()
    return [p.site_id for p in permissions]


LIBELLES_PAR_CATEGORIE = {
    "routeur": "Routeur",
    "switch": "Switch",
    "switch_l3": "Switch L3",
    "serveur": "Serveur",
    "pc": "PC",
    "parefeu": "Pare-feu",
    "camera_ip": "Caméra IP",
    "imprimante": "Imprimante",
}

SEUIL_CONFIANCE = 0.5


def trouver_ou_creer_type(db: Session, categorie: str) -> int:
    libelle = LIBELLES_PAR_CATEGORIE[categorie]
    type_existant = db.query(TypeEquipement).filter(TypeEquipement.libelle == libelle).first()
    if type_existant:
        return type_existant.id
    nouveau_type = TypeEquipement(libelle=libelle, icone="", est_type_inconnu=False)
    db.add(nouveau_type)
    db.commit()
    db.refresh(nouveau_type)
    return nouveau_type.id


def verifier_source_arp(ip, communaute):
    """Teste la lecture SNMP de la table ARP d'un équipement (routeur, pare-feu, switch L3) avant de l'enregistrer
    comme « source ARP »."""
    if not ip:
        raise HTTPException(status_code=422, detail="Un équipement source ARP doit avoir une adresse IP.")
    try:
        table = table_arp_routeur(ip, communaute)
    except Exception as erreur:
        raise HTTPException(
            status_code=422,
            detail=f"Lecture SNMP impossible sur {ip} : {erreur}. Sur un équipement Cisco : « snmp-server community {communaute} RO ».",
        )
    return len(table)


def mac_valide(mac):
    """Normalise une adresse MAC saisie à la main, ou refuse avec un message clair."""
    try:
        return normaliser_mac(mac)
    except ValueError:
        raise HTTPException(status_code=400, detail="Adresse MAC invalide (format attendu : AA:BB:CC:DD:EE:FF)")


@router.get("/", response_model=list[EquipementOut])
def list_equipements(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    if current_user.role == "admin":
        return db.query(Equipement).all()
    ids_autorises = sites_ids_autorises(db, current_user)
    return db.query(Equipement).filter(Equipement.site_id.in_(ids_autorises)).all()


@router.post("/", response_model=EquipementOut)
def create_equipement(equipement_in: EquipementCreate, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    donnees = equipement_in.dict()

    donnees["adresse_mac"] = mac_valide(donnees.get("adresse_mac"))
    donnees["adresse_ip"] = (donnees.get("adresse_ip") or "").strip() or None
    donnees["nom_hote"] = (donnees.get("nom_hote") or "").strip() or None
    if donnees["nom_hote"]:
        # Équipement en DHCP suivi par son nom : son IP du moment est donnée par le DNS
        ip_dns = resoudre_nom_hote(donnees["nom_hote"])
        if not ip_dns and not donnees["adresse_ip"]:
            raise HTTPException(status_code=422, detail=f"Le nom d'hôte « {donnees['nom_hote']} » est introuvable dans le DNS. Vérifie le nom ou saisis aussi l'adresse IP.")
        donnees["adresse_ip"] = ip_dns or donnees["adresse_ip"]
    # Plus de création automatique par scan : l'équipement s'ajoute avec son IP ou sa MAC
    # (seul un équipement non manageable, ex. switch sans IP, peut n'avoir ni l'une ni l'autre)
    if not donnees["adresse_ip"] and not donnees["adresse_mac"] and donnees.get("manageable") is not False:
        raise HTTPException(status_code=422, detail="Indique l'adresse IP ou l'adresse MAC de l'équipement.")
    if not donnees["adresse_ip"] and donnees["adresse_mac"]:
        # MAC seule : l'IP est cherchée dans la table ARP du routeur du site (SNMP) ou du serveur
        arp = tables_arp_des_sites(db, donnees["site_id"]).get(donnees["site_id"], {})
        arp.update(table_arp())
        donnees["adresse_ip"] = next(iter(ips_de_la_mac(donnees["adresse_mac"], arp)), None)
    donnees["snmp_communaute"] = (donnees.get("snmp_communaute") or "").strip() or None
    if donnees["snmp_communaute"]:
        verifier_source_arp(donnees["adresse_ip"], donnees["snmp_communaute"])
    # Case « manageable » du formulaire : le choix de l'administrateur prime sur la détection automatique
    choix_manageable = donnees.get("manageable")

    if donnees.get("adresse_ip") and donnees.get("mode_supervision") != "aucun":
        # Le statut est déterminé automatiquement : le ping répond = disponible, sinon indisponible
        est_disponible = pinger_ip(donnees["adresse_ip"])
        donnees["statut"] = StatutEquipement.disponible if est_disponible else StatutEquipement.indisponible

        if est_disponible and not donnees.get("adresse_mac"):
            # MAC : table ARP du serveur (même réseau local), sinon celle du routeur du site (SNMP)
            mac = recuperer_mac(donnees["adresse_ip"]) or mac_de(
                donnees["adresse_ip"], tables_arp_des_sites(db, donnees["site_id"]).get(donnees["site_id"])
            )
            if mac:
                donnees["adresse_mac"] = mac

        if est_disponible:
            # "manageable" (CLI/interface web trouvée) est testé à chaque fois ; le type déduit des
            # ports n'est retenu que si l'administrateur n'a pas déjà choisi un type lui-même.
            categorie, confiance, manageable = detecter_categorie_et_manageable(donnees["adresse_ip"])
            if choix_manageable is None:
                donnees["manageable"] = manageable
            if not donnees.get("type_id"):
                donnees["niveau_confiance_type"] = confiance
                if categorie and confiance >= SEUIL_CONFIANCE:
                    donnees["type_id"] = trouver_ou_creer_type(db, categorie)
                    donnees["type_detecte_auto"] = True
    else:
        # Sans adresse IP (ex. switch non manageable) ou mode « aucun » : équipement « non supervisé », jamais pingé.
        # Il n'est pas marqué indisponible : il ne doit ni rendre son site « à problème » ni rougir ses liaisons.
        donnees["statut"] = StatutEquipement.disponible

    if not donnees.get("mode_supervision"):
        # Par défaut : les postes de travail (PC…) sont suivis sans alerte, le reste avec alertes
        type_eq = db.query(TypeEquipement).filter(TypeEquipement.id == donnees.get("type_id")).first() if donnees.get("type_id") else None
        donnees["mode_supervision"] = mode_par_defaut(type_eq.libelle if type_eq else None)

    new_equipement = Equipement(**donnees)
    db.add(new_equipement)
    db.commit()
    db.refresh(new_equipement)
    return new_equipement


def _texte_statut(valeur):
    valeur = getattr(valeur, "value", valeur)
    return str(valeur).replace("StatutEquipement.", "") if valeur else None


@router.get("/evenements")
def evenements_recents(limite: int = 20, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Derniers changements d'état (fil d'activité du tableau de bord) et, pour chaque équipement actuellement
    indisponible, la date depuis laquelle il l'est."""
    limite = max(1, min(limite, 100))
    requete = (
        db.query(HistoriqueStatut, Equipement.nom, Equipement.site_id, Site.nom)
        .join(Equipement, Equipement.id == HistoriqueStatut.equipement_id)
        .outerjoin(Site, Site.id == Equipement.site_id)
    )
    if current_user.role != "admin":
        requete = requete.filter(Equipement.site_id.in_(sites_ids_autorises(db, current_user)))
    lignes = requete.order_by(HistoriqueStatut.date_changement.desc(), HistoriqueStatut.id.desc()).limit(limite).all()

    sous_requete = (
        db.query(HistoriqueStatut.equipement_id, func.max(HistoriqueStatut.date_changement).label("depuis"))
        .filter(HistoriqueStatut.nouveau_statut == "indisponible")
        .group_by(HistoriqueStatut.equipement_id)
        .subquery()
    )
    depuis = (
        db.query(Equipement.id, sous_requete.c.depuis)
        .join(sous_requete, sous_requete.c.equipement_id == Equipement.id)
        .filter(Equipement.statut == StatutEquipement.indisponible)
        .all()
    )
    return {
        "evenements": [
            {
                "date": h.date_changement,
                "equipement_id": h.equipement_id,
                "equipement": nom,
                "site_id": site_id,
                "site": site_nom,
                "ancien_statut": _texte_statut(h.ancien_statut),
                "nouveau_statut": _texte_statut(h.nouveau_statut),
            }
            for h, nom, site_id, site_nom in lignes
        ],
        "indisponibles_depuis": {str(eid): date for eid, date in depuis},
    }


@router.get("/tendances")
def tendances(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Disponibilité heure par heure sur 24 h (équipements supervisés avec alertes) et pannes par jour sur 7 jours,
    reconstituées à partir de l'historique des changements d'état."""
    from datetime import datetime, timedelta, timezone

    maintenant = datetime.now(timezone.utc)
    equipements = db.query(Equipement.id, Equipement.statut).filter(
        Equipement.mode_supervision == "alerte", Equipement.adresse_ip.isnot(None), Equipement.adresse_ip != ""
    )
    historique = db.query(HistoriqueStatut).filter(HistoriqueStatut.date_changement >= maintenant - timedelta(days=7))
    if current_user.role != "admin":
        autorises = sites_ids_autorises(db, current_user)
        equipements = equipements.filter(Equipement.site_id.in_(autorises))
        historique = historique.join(Equipement, Equipement.id == HistoriqueStatut.equipement_id).filter(Equipement.site_id.in_(autorises))
    etat_actuel = {eid: _texte_statut(statut) for eid, statut in equipements.all()}

    def a_utc(d):
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)

    evenements = sorted(
        ((a_utc(h.date_changement), h.equipement_id, _texte_statut(h.ancien_statut), _texte_statut(h.nouveau_statut)) for h in historique.all()),
        key=lambda e: e[0],
    )
    par_equipement: dict = {}
    for ev in evenements:
        par_equipement.setdefault(ev[1], []).append(ev)

    def etat_a(eid, instant):
        # état à un instant passé : l'« ancien état » du premier changement survenu après cet instant
        for date, _, ancien, _nouveau in par_equipement.get(eid, []):
            if date > instant:
                return ancien or etat_actuel[eid]
        return etat_actuel[eid]

    disponibilite = []
    debut = maintenant.replace(minute=0, second=0, microsecond=0) - timedelta(hours=23)
    for i in range(24):
        instant = min(debut + timedelta(hours=i), maintenant) if i < 23 else maintenant
        etats = [etat_a(eid, instant) for eid in etat_actuel]
        disponibilite.append({
            "heure": instant,
            "taux": round(100 * sum(e != "indisponible" for e in etats) / len(etats), 1) if etats else None,
        })

    jours = [(maintenant - timedelta(days=6 - i)).date() for i in range(7)]
    pannes = {j: 0 for j in jours}
    retablissements = {j: 0 for j in jours}
    for date, eid, _ancien, nouveau in evenements:
        if eid not in etat_actuel or date.date() not in pannes:
            continue
        if nouveau == "indisponible":
            pannes[date.date()] += 1
        elif nouveau == "disponible":
            retablissements[date.date()] += 1
    return {
        "disponibilite_24h": disponibilite,
        "incidents_7j": [{"jour": j.isoformat(), "pannes": pannes[j], "retablissements": retablissements[j]} for j in jours],
    }


@router.get("/stats")
def get_equipements_stats(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    base_filtre = None
    if current_user.role != "admin":
        ids_autorises = sites_ids_autorises(db, current_user)
        base_filtre = Equipement.site_id.in_(ids_autorises)

    def appliquer_filtre(q):
        return q.filter(base_filtre) if base_filtre is not None else q

    # Les équipements non supervisés (sans IP ou mode « aucun ») forment leur propre catégorie ;
    # un équipement « suivi sans alerte » qui ne répond pas est « hors ligne », pas en panne
    statut_affiche = case(
        (Equipement.adresse_ip.is_(None), "non supervisé"),
        (Equipement.adresse_ip == "", "non supervisé"),
        (Equipement.mode_supervision == "aucun", "non supervisé"),
        ((Equipement.mode_supervision == "suivi") & (Equipement.statut == StatutEquipement.indisponible), "hors ligne"),
        else_=cast(Equipement.statut, String),
    )
    par_statut = appliquer_filtre(
        db.query(statut_affiche.label("statut"), func.count(Equipement.id).label("total"))
        .group_by(statut_affiche)
    ).all()

    par_type = appliquer_filtre(
        db.query(TypeEquipement.libelle, func.count(Equipement.id).label("total"))
        .outerjoin(TypeEquipement, Equipement.type_id == TypeEquipement.id)
        .group_by(TypeEquipement.libelle)
    ).all()

    par_site = appliquer_filtre(
        db.query(Site.nom, func.count(Equipement.id).label("total"))
        .join(Site, Equipement.site_id == Site.id)
        .group_by(Site.nom)
    ).all()

    return {
        "par_statut": [{"statut": s, "total": t} for s, t in par_statut],
        "par_type": [{"type": libelle or "Type inconnu", "total": t} for libelle, t in par_type],
        "par_site": [{"site": nom, "total": t} for nom, t in par_site],
    }


@router.get("/{equipement_id}", response_model=EquipementOut)
def get_equipement(equipement_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    equipement = db.query(Equipement).filter(Equipement.id == equipement_id).first()
    if not equipement:
        raise HTTPException(status_code=404, detail="Équipement introuvable")

    if current_user.role != "admin" and equipement.site_id not in sites_ids_autorises(db, current_user):
        raise HTTPException(status_code=403, detail="Accès non autorisé à cet équipement")

    return equipement


@router.put("/{equipement_id}", response_model=EquipementOut)
def update_equipement(equipement_id: int, equipement_in: EquipementUpdate, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    equipement = db.query(Equipement).filter(Equipement.id == equipement_id).first()
    if not equipement:
        raise HTTPException(status_code=404, detail="Équipement introuvable")

    donnees = equipement_in.dict(exclude_unset=True)

    # Le statut est déterminé automatiquement par ping : il ne peut pas être modifié à la main
    donnees.pop("statut", None)

    if "adresse_mac" in donnees:
        donnees["adresse_mac"] = mac_valide(donnees["adresse_mac"])
    if "adresse_ip" in donnees:
        donnees["adresse_ip"] = (donnees["adresse_ip"] or "").strip() or None
    if "nom_hote" in donnees:
        donnees["nom_hote"] = (donnees["nom_hote"] or "").strip() or None
        if donnees["nom_hote"] and donnees["nom_hote"] != equipement.nom_hote:
            ip_dns = resoudre_nom_hote(donnees["nom_hote"])
            if not ip_dns and not donnees.get("adresse_ip", equipement.adresse_ip):
                raise HTTPException(status_code=422, detail=f"Le nom d'hôte « {donnees['nom_hote']} » est introuvable dans le DNS. Vérifie le nom ou saisis aussi l'adresse IP.")
            if ip_dns:
                donnees["adresse_ip"] = ip_dns
    if donnees.get("mode_supervision") is None:
        donnees.pop("mode_supervision", None)
    if "snmp_communaute" in donnees:
        if donnees["snmp_communaute"] is None:
            donnees.pop("snmp_communaute")  # non envoyée : communauté actuelle conservée
        else:
            donnees["snmp_communaute"] = donnees["snmp_communaute"].strip() or None  # "" : source ARP retirée
            if donnees["snmp_communaute"]:
                verifier_source_arp(donnees.get("adresse_ip", equipement.adresse_ip), donnees["snmp_communaute"])
    ancien_mode = equipement.mode_supervision

    # Case « manageable » du formulaire : le choix de l'administrateur prime sur la détection automatique
    choix_manageable = "manageable" in donnees

    ancien_statut = equipement.statut
    ancienne_ip = equipement.adresse_ip
    ancien_type_id = equipement.type_id

    for field, value in donnees.items():
        setattr(equipement, field, value)

    # Si l'administrateur choisit lui-même un autre type, ce n'est plus une détection automatique
    if "type_id" in donnees and donnees["type_id"] != ancien_type_id and "type_detecte_auto" not in donnees:
        equipement.type_detecte_auto = False

    nouveau_statut = ancien_statut

    # Si l'adresse IP change (ou si la supervision est réactivée), le statut (et le type s'il est vide)
    # sont recalculés tout de suite
    ip_changee = "adresse_ip" in donnees and donnees["adresse_ip"] != ancienne_ip
    supervision_reactivee = ancien_mode == "aucun" and equipement.mode_supervision != "aucun"
    if equipement.mode_supervision == "aucun":
        nouveau_statut = StatutEquipement.disponible  # non supervisé : jamais « en panne »
        equipement.statut = nouveau_statut
    elif ip_changee or supervision_reactivee:
        donnees["adresse_ip"] = equipement.adresse_ip
        if not donnees["adresse_ip"]:
            nouveau_statut = StatutEquipement.disponible  # IP retirée : non supervisé (voir create_equipement)
        elif pinger_ip(donnees["adresse_ip"]):
            nouveau_statut = StatutEquipement.disponible
        else:
            nouveau_statut = StatutEquipement.indisponible
        equipement.statut = nouveau_statut

        if nouveau_statut == StatutEquipement.disponible and donnees["adresse_ip"]:
            categorie, confiance, manageable = detecter_categorie_et_manageable(donnees["adresse_ip"])
            if not choix_manageable:
                equipement.manageable = manageable
            if not equipement.type_id:
                equipement.niveau_confiance_type = confiance
                if categorie and confiance >= SEUIL_CONFIANCE:
                    equipement.type_id = trouver_ou_creer_type(db, categorie)
                    equipement.type_detecte_auto = True
        elif not choix_manageable:
            equipement.manageable = None

    if equipement.manageable and not equipement.adresse_ip and not equipement.adresse_mac:
        db.rollback()
        raise HTTPException(status_code=422, detail="Un équipement manageable doit avoir une adresse IP ou MAC.")

    passage_indisponible = (
        nouveau_statut != ancien_statut
        and nouveau_statut == StatutEquipement.indisponible
        and equipement.mode_supervision == "alerte"  # « suivi sans alerte » : hors ligne, pas de notification
    )

    if nouveau_statut != ancien_statut:
        historique = HistoriqueStatut(
            equipement_id=equipement.id,
            ancien_statut=ancien_statut,
            nouveau_statut=nouveau_statut,
        )
        db.add(historique)

    db.commit()
    db.refresh(equipement)

    if passage_indisponible:
        config = obtenir_config(db)
        evaluer_et_notifier(
            db,
            gravite=config.gravite_indisponibilite,
            message=f"L'équipement {equipement.nom} est passé indisponible.",
            equipement=equipement,
        )

    return equipement


def adresses_par_priorite(infos: dict, ip_scannee: str) -> list:
    """Toutes les IP d'un appareil, dans l'ordre proposé : l'IP scannée, puis les interfaces actives, les loopbacks,
    et enfin les interfaces sans lien."""
    adresses = []
    for i in infos["interfaces"]:
        for a in i["adresses"]:
            rang = 0 if a["ip"] == ip_scannee else 1 if i["physique"] and i["etat"] == "up" else 2 if not i["physique"] else 3
            adresses.append({"ip": a["ip"], "interface": i["nom"], "etat": i["etat"], "rang": rang})
    if not any(a["ip"] == ip_scannee for a in adresses):
        adresses.append({"ip": ip_scannee, "interface": None, "etat": "up", "rang": 0})
    adresses.sort(key=lambda a: a["rang"])
    return [{k: v for k, v in a.items() if k != "rang"} for a in adresses]


class PrioriteAdresses(BaseModel):
    adresses: list[str]


def _resume(eq):
    return {"id": eq.id, "nom": eq.nom, "site_id": eq.site_id, "adresse_ip": eq.adresse_ip}


@router.post("/scan-snmp")
def scanner_snmp(scan_in: ScanSnmpRequest, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Lit un équipement en SNMP (appareil, pare-feu, switch L2/L3…) : son nom, son type et ses interfaces, en une seule
    fiche quel que soit le nombre de ports adressés.
    enregistrer=False : aperçu ; enregistrer=True : crée/met à jour l'équipement et fusionne les doublons choisis."""
    ip = scan_in.adresse_ip.strip()
    communaute = scan_in.communaute.strip()
    try:
        ip_address(ip)
    except ValueError:
        raise HTTPException(status_code=400, detail="Adresse IP invalide.")
    try:
        infos = infos_snmp(ip, communaute)
    except Exception as erreur:
        raise HTTPException(
            status_code=422,
            detail=f"Lecture SNMP impossible sur {ip} : {erreur}. Sur un équipement Cisco : « snmp-server community {communaute} RO ».",
        )

    interface_de_ip = {a["ip"]: i["nom"] for i in infos["interfaces"] for a in i["adresses"]}
    adresses = adresses_par_priorite(infos, ip)
    ips_appareil = set(interface_de_ip) | {ip}
    candidats = db.query(Equipement).filter(Equipement.adresse_ip.in_(ips_appareil)).all()
    # Déjà enregistré : celui qui porte l'IP scannée sur ce site, sinon celui déjà lu en SNMP
    existant = next((e for e in candidats if e.adresse_ip == ip and e.site_id == scan_in.site_id), None) or next(
        (e for e in candidats if e.snmp_communaute), None
    )
    # Les autres sont des « faux équipements » : une autre interface de ce même appareil
    doublons = [e for e in candidats if e is not existant]

    if not scan_in.enregistrer:
        return {
            "appareil": infos,
            "adresses_proposees": adresses,
            "existant": _resume(existant) if existant else None,
            "doublons": [
                {
                    **_resume(e),
                    "interface": interface_de_ip.get(e.adresse_ip),
                    "nb_liaisons": db.query(LiaisonInterSite)
                    .filter((LiaisonInterSite.equipement_source_id == e.id) | (LiaisonInterSite.equipement_destination_id == e.id))
                    .count(),
                }
                for e in doublons
            ],
        }

    # Type confirmé (ou corrigé) par l'administrateur dans l'aperçu, sinon celui deviné
    categorie = scan_in.categorie if scan_in.categorie in LIBELLES_PAR_CATEGORIE else infos["categorie"]
    if existant:
        appareil = existant
        premier_scan = not db.query(InterfaceEquipement).filter(InterfaceEquipement.equipement_id == appareil.id).count()
        appareil.snmp_communaute = communaute
        appareil.manageable = True
        if infos["nom"] and appareil.nom.startswith("Equipement "):
            appareil.nom = infos["nom"]  # nom générique d'un ancien scan : remplacé par son vrai nom
        # type : celui choisi dans l'aperçu ; le type deviné ne remplace pas un type déjà renseigné
        if categorie and (scan_in.categorie in LIBELLES_PAR_CATEGORIE or not appareil.type_id):
            appareil.type_id = trouver_ou_creer_type(db, categorie)
            appareil.type_detecte_auto = False
        if premier_scan and interface_de_ip.get(appareil.adresse_ip):
            # ses liaisons existantes partaient de l'interface qui porte son IP
            interface = interface_de_ip[appareil.adresse_ip]
            for liaison in db.query(LiaisonInterSite).filter(LiaisonInterSite.equipement_source_id == appareil.id, LiaisonInterSite.interface_source.is_(None)):
                liaison.interface_source = interface
            for liaison in db.query(LiaisonInterSite).filter(LiaisonInterSite.equipement_destination_id == appareil.id, LiaisonInterSite.interface_destination.is_(None)):
                liaison.interface_destination = interface
    else:
        appareil = Equipement(
            site_id=scan_in.site_id,
            nom=infos["nom"] or f"{LIBELLES_PAR_CATEGORIE.get(categorie, 'Equipement')} {ip}",
            adresse_ip=ip,
            adresse_mac=next((i["mac"] for i in infos["interfaces"] if i["nom"] == interface_de_ip.get(ip)), None),
            type_id=trouver_ou_creer_type(db, categorie) if categorie else None,
            type_detecte_auto=False,
            manageable=True,
            mode_supervision="alerte",
            snmp_communaute=communaute,
            statut=StatutEquipement.disponible,  # il vient de répondre en SNMP
        )
        db.add(appareil)
        db.flush()

    # Adresses par priorité : ordre choisi dans l'aperçu (sinon ordre proposé) ; la 1re devient l'adresse principale
    par_ip = {a["ip"]: a for a in adresses}
    choisies = [par_ip[x] for x in (scan_in.adresses_priorite or []) if x in par_ip]
    ordre = choisies + [a for a in adresses if a not in choisies]
    if ordre:
        appareil.adresses_priorite = [{"ip": a["ip"], "interface": a["interface"]} for a in ordre]
        appareil.adresse_ip = ordre[0]["ip"]

    db.query(InterfaceEquipement).filter(InterfaceEquipement.equipement_id == appareil.id).delete(synchronize_session=False)
    for i in infos["interfaces"]:
        db.add(InterfaceEquipement(
            equipement_id=appareil.id, if_index=i["if_index"], nom=i["nom"][:100], description=(i["description"] or None),
            physique=i["physique"], adresse_mac=i["mac"], vitesse_mbps=i["vitesse_mbps"],
            etat_admin=i["etat_admin"], etat=i["etat"], adresses=i["adresses"],
        ))

    # Fusion : les liaisons d'un doublon passent sur l'appareil, en précisant l'interface concernée
    fusionnes = 0
    for doublon in doublons:
        if doublon.id not in scan_in.fusionner_ids:
            continue
        interface = interface_de_ip.get(doublon.adresse_ip)
        for liaison in db.query(LiaisonInterSite).filter(
            (LiaisonInterSite.equipement_source_id == doublon.id) | (LiaisonInterSite.equipement_destination_id == doublon.id)
        ).all():
            if liaison.equipement_source_id == doublon.id:
                liaison.equipement_source_id = appareil.id
                liaison.interface_source = liaison.interface_source or interface
            if liaison.equipement_destination_id == doublon.id:
                liaison.equipement_destination_id = appareil.id
                liaison.interface_destination = liaison.interface_destination or interface
            if liaison.equipement_source_id == liaison.equipement_destination_id:
                db.delete(liaison)  # liaison entre deux interfaces du même appareil : n'a plus de sens
        db.flush()
        supprimer_dependances(db, doublon.id)
        db.delete(doublon)
        fusionnes += 1

    db.commit()
    db.refresh(appareil)
    return {"equipement": EquipementOut.model_validate(appareil), "interfaces": len(infos["interfaces"]), "fusionnes": fusionnes}


@router.put("/{equipement_id}/adresses-priorite", response_model=EquipementOut)
def modifier_priorite_adresses(equipement_id: int, priorite_in: PrioriteAdresses, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Change l'ordre de priorité des adresses d'un équipement : la première devient son adresse principale."""
    equipement = db.query(Equipement).filter(Equipement.id == equipement_id).first()
    if not equipement:
        raise HTTPException(status_code=404, detail="Équipement introuvable")
    connues = {a["ip"]: a for a in (equipement.adresses_priorite or [])}
    if not connues or set(priorite_in.adresses) != set(connues):
        raise HTTPException(status_code=422, detail="La liste doit contenir exactement les adresses de l'équipement (relance un scan SNMP si elles ont changé).")
    equipement.adresses_priorite = [connues[ip] for ip in priorite_in.adresses]
    equipement.adresse_ip = priorite_in.adresses[0]
    db.commit()
    db.refresh(equipement)
    return equipement


@router.get("/{equipement_id}/interfaces")
def get_interfaces(equipement_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    return (
        db.query(InterfaceEquipement)
        .filter(InterfaceEquipement.equipement_id == equipement_id)
        .order_by(InterfaceEquipement.physique.desc(), InterfaceEquipement.if_index)
        .all()
    )


@router.get("/{equipement_id}/historique", response_model=list[HistoriqueStatutOut])
def get_historique_equipement(equipement_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    equipement = db.query(Equipement).filter(Equipement.id == equipement_id).first()
    if not equipement:
        raise HTTPException(status_code=404, detail="Équipement introuvable")

    return (
        db.query(HistoriqueStatut)
        .filter(HistoriqueStatut.equipement_id == equipement_id)
        .order_by(HistoriqueStatut.date_changement.desc())
        .all()
    )


@router.delete("/{equipement_id}")
def delete_equipement(equipement_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    equipement = db.query(Equipement).filter(Equipement.id == equipement_id).first()
    if not equipement:
        raise HTTPException(status_code=404, detail="Équipement introuvable")

    nb_liaisons = supprimer_dependances(db, equipement_id)
    db.delete(equipement)
    db.commit()
    return {"detail": "Équipement supprimé", "liaisons_supprimees": nb_liaisons}


def supprimer_dependances(db: Session, equipement_id: int) -> int:
    """Supprime ce qui dépend d'un équipement (liaisons, historique, position, interfaces) ; les alertes restent
    (trace) mais sont détachées. Retourne le nombre de liaisons supprimées."""
    nb_liaisons = (
        db.query(LiaisonInterSite)
        .filter((LiaisonInterSite.equipement_source_id == equipement_id) | (LiaisonInterSite.equipement_destination_id == equipement_id))
        .delete(synchronize_session=False)
    )
    db.query(HistoriqueStatut).filter(HistoriqueStatut.equipement_id == equipement_id).delete(synchronize_session=False)
    db.query(PositionTopologie).filter(PositionTopologie.equipement_id == equipement_id).delete(synchronize_session=False)
    db.query(AlerteZabbix).filter(AlerteZabbix.equipement_id == equipement_id).update({AlerteZabbix.equipement_id: None}, synchronize_session=False)
    db.query(InterfaceEquipement).filter(InterfaceEquipement.equipement_id == equipement_id).delete(synchronize_session=False)
    return nb_liaisons


@router.post("/{equipement_id}/ping")
def ping_equipement(equipement_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    equipement = db.query(Equipement).filter(Equipement.id == equipement_id).first()
    if not equipement:
        raise HTTPException(status_code=404, detail="Équipement introuvable")
    if not equipement.adresse_ip:
        raise HTTPException(status_code=400, detail="Cet équipement n'a pas d'adresse IP")

    resultat = ping_detaille(equipement.adresse_ip)
    return resultat
