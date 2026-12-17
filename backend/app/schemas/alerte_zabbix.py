from pydantic import BaseModel
from typing import Optional
from datetime import datetime


class AlerteZabbixCreate(BaseModel):
    equipement_id: Optional[int] = None
    site_id: Optional[int] = None
    zabbix_hostid: Optional[str] = None  # {HOST.ID} dans le webhook : relie l'alerte à l'équipement importé
    gravite: str
    message: str


class AlerteZabbixOut(BaseModel):
    id: int
    equipement_id: Optional[int]
    site_id: Optional[int]
    gravite: str
    message: str
    resolue: bool
    date_creation: datetime
    date_resolution: Optional[datetime]
    serveur_zabbix_id: Optional[int]
    serveur_zabbix_nom: Optional[str] = None
    serveur_zabbix_ip: Optional[str] = None
    site_nom: Optional[str] = None
    site_ville: Optional[str] = None
    site_pays: Optional[str] = None
    serveur_site_nom: Optional[str] = None
    serveur_site_ville: Optional[str] = None
    serveur_site_pays: Optional[str] = None

    class Config:
        from_attributes = True