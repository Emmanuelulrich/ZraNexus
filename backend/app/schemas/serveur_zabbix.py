from pydantic import BaseModel
from typing import Optional


class ServeurZabbixCreate(BaseModel):
    nom: str
    adresse_ip: str
    adresse_mac: Optional[str] = None
    site_id: int
    description: Optional[str] = None
    url_api: Optional[str] = None
    jeton_api: Optional[str] = None
    verifier_tls: bool = True


class ServeurZabbixUpdate(BaseModel):
    nom: Optional[str] = None
    adresse_ip: Optional[str] = None
    adresse_mac: Optional[str] = None
    site_id: Optional[int] = None
    description: Optional[str] = None
    url_api: Optional[str] = None
    jeton_api: Optional[str] = None  # non envoyé ou null : jeton actuel conservé ; "" : jeton retiré
    verifier_tls: Optional[bool] = None


class ServeurZabbixOut(BaseModel):
    id: int
    nom: str
    adresse_ip: str
    adresse_mac: Optional[str] = None
    site_id: Optional[int] = None
    equipement_id: Optional[int] = None
    description: Optional[str] = None
    url_api: Optional[str] = None
    verifier_tls: bool = True
    api_configuree: bool = False

    class Config:
        from_attributes = True
