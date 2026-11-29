from sqlalchemy import Column, Integer, String, Float, Boolean, ForeignKey, Enum, JSON
from sqlalchemy.orm import relationship
from app.database import Base
import enum


class ModeConnexion(str, enum.Enum):
    filaire = "filaire"
    wifi = "wifi"


class StatutEquipement(str, enum.Enum):
    disponible = "disponible"
    indisponible = "indisponible"
class PrioriteEquipement(str, enum.Enum):
    basse = "basse"
    normale = "normale"
    haute = "haute"
    critique = "critique"    


class Equipement(Base):
    __tablename__ = "equipements"

    id = Column(Integer, primary_key=True, index=True)
    site_id = Column(Integer, ForeignKey("sites.id"), nullable=False)
    type_id = Column(Integer, ForeignKey("types_equipement.id"), nullable=True)
    nom = Column(String(100), nullable=False)
    adresse_ip = Column(String(45), nullable=True)
    adresse_mac = Column(String(17), nullable=True)
    mode_connexion = Column(Enum(ModeConnexion), nullable=True)
    type_detecte_auto = Column(Boolean, default=False)
    niveau_confiance_type = Column(Float, nullable=True)
    statut = Column(Enum(StatutEquipement), default=StatutEquipement.disponible)
    # True : un CLI (SSH/Telnet) ou une interface web a été trouvé, l'équipement peut être configuré.
    # False : équipement disponible mais aucun de ces accès trouvé (switch non managé, caméra sans
    # interface, etc.). None : pas encore testé (pas d'IP, ou équipement indisponible).
    manageable = Column(Boolean, nullable=True)
    # "alerte" | "suivi" (hors ligne sans alerte, ex. PC) | "aucun" (non supervisé) : voir services/supervision.py
    mode_supervision = Column(String(10), nullable=False, default="alerte", server_default="alerte")
    # Nom DNS (ex. PC-COMPTA-01) : si renseigné, l'IP est relue à chaque ping (équipement en DHCP)
    nom_hote = Column(String(255), nullable=True)
    # Communauté SNMP (lecture seule) d'un routeur du site : sa table ARP donne la MAC des appareils du site
    snmp_communaute = Column(String(100), nullable=True)
    # Hôte Zabbix correspondant (importé depuis l'API Zabbix) : relie aussi les alertes à l'équipement
    # Adresses d'un équipement à plusieurs IP (routeur…) par priorité : [{"ip", "interface"}].
    # La première est l'adresse principale (adresse_ip) ; les suivantes servent de secours pour le joindre.
    adresses_priorite = Column(JSON, nullable=True)
    ip_repondante = Column(String(45), nullable=True)  # adresse qui a répondu au dernier ping (secours si ≠ adresse_ip)
    zabbix_hostid = Column(String(20), nullable=True, index=True)
    # Qui a jugé la disponibilité au dernier cycle : « zabbix » (équipement importé, API joignable) ou « zranexus » (ping)
    disponibilite_par = Column(String(10), nullable=True)
    serveur_zabbix_id = Column(Integer, nullable=True)

    # Services surveillés (ports HTTP, FTP…) : supprimés avec l'équipement
    services = relationship("ServiceSurveille", cascade="all, delete-orphan", passive_deletes=True, lazy="selectin")

    @property
    def source_arp(self) -> bool:
        return bool(self.snmp_communaute)

    @property
    def services_injoignables(self) -> int:
        return sum(1 for s in self.services if s.statut == "injoignable")
    priorite = Column(Enum(PrioriteEquipement), default=PrioriteEquipement.normale)
    position_sur_plan = Column(JSON, nullable=True)
    portee_wifi_metres = Column(Float, nullable=True)
    portee_wifi_affichee_metres = Column(Float, nullable=True)


# Modèle cible de la relation « services » : chargé avec Equipement, quel que soit le point d'entrée
from app.models import service_surveille  # noqa: E402,F401
