from pydantic import BaseModel
from typing import Literal, Optional
from app.models.equipement import ModeConnexion, StatutEquipement, PrioriteEquipement


class PositionSurPlan(BaseModel):
    x: float
    y: float


class EquipementBase(BaseModel):
    site_id: int
    type_id: Optional[int] = None
    nom: str
    adresse_ip: Optional[str] = None
    adresse_mac: Optional[str] = None
    mode_connexion: Optional[ModeConnexion] = None
    type_detecte_auto: Optional[bool] = False
    niveau_confiance_type: Optional[float] = None
    statut: Optional[StatutEquipement] = StatutEquipement.disponible
    manageable: Optional[bool] = None
    mode_supervision: Optional[Literal["alerte", "suivi", "aucun"]] = None
    nom_hote: Optional[str] = None
    priorite: Optional[PrioriteEquipement] = PrioriteEquipement.normale
    position_sur_plan: Optional[PositionSurPlan] = None
    portee_wifi_metres: Optional[float] = None
    portee_wifi_affichee_metres: Optional[float] = None


class EquipementCreate(EquipementBase):
    # Jamais renvoyée par l'API (voir EquipementOut.source_arp)
    snmp_communaute: Optional[str] = None


class EquipementUpdate(BaseModel):
    site_id: Optional[int] = None
    type_id: Optional[int] = None
    nom: Optional[str] = None
    adresse_ip: Optional[str] = None
    adresse_mac: Optional[str] = None
    mode_connexion: Optional[ModeConnexion] = None
    type_detecte_auto: Optional[bool] = None
    niveau_confiance_type: Optional[float] = None
    statut: Optional[StatutEquipement] = None
    manageable: Optional[bool] = None
    mode_supervision: Optional[Literal["alerte", "suivi", "aucun"]] = None
    nom_hote: Optional[str] = None
    snmp_communaute: Optional[str] = None  # "" : ne plus utiliser ce routeur comme source ARP
    priorite: Optional[PrioriteEquipement] = None
    position_sur_plan: Optional[PositionSurPlan] = None
    portee_wifi_metres: Optional[float] = None
    portee_wifi_affichee_metres: Optional[float] = None


class EquipementOut(EquipementBase):
    id: int
    source_arp: bool = False
    services_injoignables: int = 0
    adresses_priorite: Optional[list] = None
    ip_repondante: Optional[str] = None
    zabbix_hostid: Optional[str] = None
    disponibilite_par: Optional[str] = None  # « zabbix » : état repris de Zabbix ; « zranexus » : ping de ZraNexus

    class Config:
        from_attributes = True


class ScanSnmpRequest(BaseModel):
    site_id: int
    adresse_ip: str
    communaute: str
    categorie: Optional[str] = None  # routeur | switch_l3 | switch | parefeu… (vide : type deviné)
    adresses_priorite: Optional[list[str]] = None  # IP de l'appareil dans l'ordre choisi ; la 1re devient l'adresse principale
    enregistrer: bool = False
    fusionner_ids: list[int] = []