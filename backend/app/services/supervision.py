"""Suivi des équipements dont l'adresse IP peut changer (DHCP) et mode de supervision.

Mode de supervision d'un équipement :
- "alerte" : pingé ; indisponible = panne (site « à problème », liaisons rouges, notifications).
- "suivi"  : pingé ; ne répond pas = simplement « hors ligne » (ex. PC éteint), sans alerte.
- "aucun"  : jamais pingé (« non supervisé »), comme un équipement sans adresse IP.
"""
import os
import re
import socket
import subprocess
from concurrent.futures import ThreadPoolExecutor

from app.services.reseau import pinger_ip
from app.services.snmp import table_arp_routeur

MODES_SUPERVISION = ("alerte", "suivi", "aucun")

# Types d'équipement considérés comme des postes de travail : suivis sans alerte par défaut
MOTS_POSTE = ("pc", "ordinateur", "poste", "laptop", "portable", "desktop", "workstation")


def est_type_poste(libelle) -> bool:
    mots = re.split(r"[^a-z0-9]+", (libelle or "").lower())
    return any(m in MOTS_POSTE for m in mots)


def mode_par_defaut(libelle_type) -> str:
    return "suivi" if est_type_poste(libelle_type) else "alerte"


def resoudre_nom_hote(nom_hote):
    """IP actuelle d'un nom d'hôte DNS (ex. PC-COMPTA-01), ou None s'il n'est pas résolu."""
    nom_hote = (nom_hote or "").strip()
    if not nom_hote:
        return None
    try:
        return socket.gethostbyname(nom_hote)
    except (OSError, UnicodeError):
        return None


_MOTIF_LIGNE_ARP = re.compile(r"(\d{1,3}(?:\.\d{1,3}){3})\D+?(([0-9A-Fa-f]{2}[-:]){5}[0-9A-Fa-f]{2})")


def table_arp() -> dict:
    """{ip: MAC} de la table ARP de la machine qui exécute le logiciel.
    Ne contient que les équipements du même réseau local que le serveur."""
    table = {}
    try:
        if os.path.exists("/proc/net/arp"):
            with open("/proc/net/arp", encoding="ascii", errors="ignore") as fichier:
                lignes = fichier.read().splitlines()[1:]
            for ligne in lignes:
                colonnes = ligne.split()
                if len(colonnes) >= 4 and colonnes[3] != "00:00:00:00:00:00":
                    table[colonnes[0]] = colonnes[3].upper()
        else:
            sortie = subprocess.run(["arp", "-a"], capture_output=True, text=True, timeout=3).stdout
            for ip, mac, _ in _MOTIF_LIGNE_ARP.findall(sortie):
                mac = mac.replace("-", ":").upper()
                if mac not in ("FF:FF:FF:FF:FF:FF", "00:00:00:00:00:00"):
                    table[ip] = mac
    except Exception:
        pass
    return table


def verifier_port(ip: str, port: int, delai=3.0):
    """Le service répond-il (connexion TCP acceptée) ? Retourne (ok, temps_ms)."""
    import time

    debut = time.perf_counter()
    try:
        with socket.create_connection((ip, port), timeout=delai):
            return True, round((time.perf_counter() - debut) * 1000)
    except OSError:
        return False, None


def ips_de_la_mac(mac, arp: dict) -> list:
    # un routeur garde parfois l'ancienne entrée (délai d'expiration ARP) : il peut y avoir plusieurs IP
    return [ip for ip, mac_arp in arp.items() if mac_arp == mac]


def tables_arp_des_sites(db, site_id=None) -> dict:
    """{site_id: {ip: MAC}} lue en SNMP sur les routeurs déclarés « source ARP » (un site peut en avoir plusieurs).
    Un routeur injoignable est ignoré : son site retombe sur la table ARP locale du serveur."""
    from app.models.equipement import Equipement

    requete = db.query(Equipement).filter(Equipement.snmp_communaute.isnot(None), Equipement.adresse_ip.isnot(None))
    if site_id is not None:
        requete = requete.filter(Equipement.site_id == site_id)
    sources = [(r.site_id, r.adresse_ip, r.snmp_communaute) for r in requete.all()]

    def lire(source):
        site, ip, communaute = source
        try:
            return site, table_arp_routeur(ip, communaute)
        except Exception as erreur:
            print(f"[source ARP] lecture SNMP impossible sur {ip} : {erreur}")
            return site, {}

    tables: dict = {}
    if sources:
        with ThreadPoolExecutor(max_workers=8) as pool:
            for site, table in pool.map(lire, sources):
                tables.setdefault(site, {}).update(table)
    return tables


def mac_de(ip, arp_site=None):
    """MAC d'une IP : table ARP du routeur du site, sinon celle du serveur (même réseau local)."""
    if not ip:
        return None
    return (arp_site or {}).get(ip) or table_arp().get(ip)


def verifier_equipement(equipement, arp_site=None):
    """Ping l'équipement en suivant ses changements d'adresse. Retourne (repond, ip_actuelle, mac_vue).

    - nom d'hôte renseigné : l'IP est celle que donne le DNS au moment du ping ;
    - MAC connue : une IP reprise par un autre appareil n'est pas prise pour l'équipement, et sa nouvelle
      IP est retrouvée grâce à sa MAC dans la table ARP du routeur du site (SNMP) ou du serveur ;
    - mac_vue : MAC lue pour l'IP qui répond (sert à l'apprendre si l'équipement n'en a pas encore).
    """
    ip = equipement.adresse_ip
    if equipement.nom_hote:
        ip_dns = resoudre_nom_hote(equipement.nom_hote)
        if ip_dns:
            ip = ip_dns
        elif not equipement.adresse_mac:
            return False, ip, None  # nom inconnu du DNS et pas de MAC pour le retrouver
    if not ip and not equipement.adresse_mac:
        return False, None, None

    repond = pinger_ip(ip) if ip else False
    # table ARP du serveur lue après le ping (à jour pour l'IP pingée) ;
    # celle du routeur du site fait foi pour les appareils distants
    arp = table_arp()
    arp.update(arp_site or {})
    mac = equipement.adresse_mac

    if repond and mac and arp.get(ip) and arp[ip] != mac:
        repond = False  # l'IP a été attribuée à un autre appareil (DHCP)
    if not repond and mac:
        for autre_ip in ips_de_la_mac(mac, arp):
            if autre_ip != ip and pinger_ip(autre_ip):
                return True, autre_ip, mac
    return repond, ip, (arp.get(ip) if repond else None)
