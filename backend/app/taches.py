"""Tâches périodiques, sans dépendance à Celery.

Appelées par les tâches Celery (version Docker) ou par le planificateur intégré (version Windows installée).
"""
from datetime import datetime, timedelta

from sqlalchemy import or_

from app.database import SessionLocal
from app.models import site, type_equipement, equipement, historique_statut, liaison_inter_site, user, permission  # noqa: F401 (enregistre les modèles)
from app.models import interface_equipement, service_surveille  # noqa: F401
from concurrent.futures import ThreadPoolExecutor
from app.models.equipement import Equipement
from app.models.historique_statut import HistoriqueStatut
from app.models.journal_activite import JournalActivite
from app.services.reseau import pinger_ip
from app.services.supervision import tables_arp_des_sites, verifier_equipement, verifier_port
from app.models.serveur_zabbix import ServeurZabbix
from app.services.zabbix_api import disponibilite_hotes

RETENTION_JOURNAL_JOURS = 30


def disponibilites_zabbix(db, equipements) -> dict:
    """Disponibilité des équipements importés de Zabbix, lue par l'API : {equipement_id: True | False}.
    Absents du résultat (serveur sans API, API injoignable, hôte inconnu ou désactivé dans Zabbix) :
    ZraNexus les ping lui-même, la supervision ne s'arrête donc jamais."""
    par_serveur = {}
    for e in equipements:
        if e.zabbix_hostid and e.serveur_zabbix_id:
            par_serveur.setdefault(e.serveur_zabbix_id, []).append(e)
    resultat = {}
    for serveur_id, liste in par_serveur.items():
        serveur = db.get(ServeurZabbix, serveur_id)
        if not serveur or not serveur.api_configuree:
            continue
        try:
            etats = disponibilite_hotes(serveur.url_api, serveur.jeton_api, [e.zabbix_hostid for e in liste], serveur.verifier_tls)
        except Exception:
            continue  # Zabbix injoignable : repli sur le ping de ZraNexus
        for e in liste:
            etat = etats.get(str(e.zabbix_hostid))
            if etat is not None:
                resultat[e.id] = etat
    return resultat


def ping_tous_les_equipements():
    """Met à jour le statut (disponible / indisponible) de chaque équipement supervisé.
    Suit les changements d'adresse (DHCP) par nom d'hôte DNS ou par adresse MAC."""
    db = SessionLocal()
    try:
        equipements = (
            db.query(Equipement)
            .filter(Equipement.mode_supervision != "aucun")
            .filter(or_(Equipement.adresse_ip.isnot(None), Equipement.nom_hote.isnot(None), Equipement.adresse_mac.isnot(None)))
            .all()
        )
        # Tables ARP des routeurs « source ARP » (SNMP) : MAC des appareils de chaque site, même distants
        arp_par_site = tables_arp_des_sites(db)
        # Équipements importés de Zabbix : c'est Zabbix qui dit s'ils sont joignables
        vus_par_zabbix = disponibilites_zabbix(db, equipements)

        for equipement_obj in equipements:
            if equipement_obj.id in vus_par_zabbix:
                repond = vus_par_zabbix[equipement_obj.id]
                equipement_obj.disponibilite_par = "zabbix"
                equipement_obj.ip_repondante = equipement_obj.adresse_ip if repond else None
                nouveau_statut = "disponible" if repond else "indisponible"
                if nouveau_statut != equipement_obj.statut:
                    db.add(HistoriqueStatut(
                        equipement_id=equipement_obj.id,
                        ancien_statut=equipement_obj.statut,
                        nouveau_statut=nouveau_statut,
                    ))
                    equipement_obj.statut = nouveau_statut
                continue
            equipement_obj.disponibilite_par = "zranexus"
            try:
                repond, ip_actuelle, mac_vue = verifier_equipement(equipement_obj, arp_par_site.get(equipement_obj.site_id))
            except Exception:
                repond, ip_actuelle, mac_vue = False, equipement_obj.adresse_ip, None
            if not ip_actuelle and not equipement_obj.adresse_ip:
                continue  # MAC seule, pas encore vue dans une table ARP : reste « non supervisé »
            # Équipement à plusieurs adresses (routeur) : si la principale ne répond pas, ses adresses de secours
            # par ordre de priorité ; il est joignable si l'une d'elles répond
            ip_repondante = ip_actuelle if repond else None
            if not repond:
                for adresse in (equipement_obj.adresses_priorite or [])[1:]:
                    if pinger_ip(adresse["ip"]):
                        repond, ip_repondante = True, adresse["ip"]
                        break
            equipement_obj.ip_repondante = ip_repondante
            nouveau_statut = "disponible" if repond else "indisponible"
            if ip_actuelle and ip_actuelle != equipement_obj.adresse_ip and not equipement_obj.adresses_priorite:
                equipement_obj.adresse_ip = ip_actuelle  # nouvelle adresse attribuée par le DHCP (jamais pour un routeur à adresses fixes)
            if mac_vue and not equipement_obj.adresse_mac:
                equipement_obj.adresse_mac = mac_vue  # MAC apprise : permettra de le retrouver si son IP change

            if nouveau_statut != equipement_obj.statut:
                historique = HistoriqueStatut(
                    equipement_id=equipement_obj.id,
                    ancien_statut=equipement_obj.statut,
                    nouveau_statut=nouveau_statut,
                )
                db.add(historique)
                equipement_obj.statut = nouveau_statut

        # Services surveillés (ports HTTP, FTP…) des équipements qui répondent ;
        # équipement injoignable : ses services le sont aussi
        a_tester = []
        for equipement_obj in equipements:
            for service in equipement_obj.services:
                ip_service = equipement_obj.ip_repondante or equipement_obj.adresse_ip
                if equipement_obj.statut == "disponible" and ip_service:
                    a_tester.append((service, ip_service))
                else:
                    service.statut, service.temps_reponse_ms = "injoignable", None
        with ThreadPoolExecutor(max_workers=20) as pool:
            resultats = list(pool.map(lambda st: verifier_port(st[1], st[0].port), a_tester))
        maintenant = datetime.utcnow()
        for (service, _), (ok, temps) in zip(a_tester, resultats):
            nouveau = "ok" if ok else "injoignable"
            if nouveau != service.statut:
                service.date_changement = maintenant
            service.statut, service.temps_reponse_ms, service.date_verification = nouveau, temps, maintenant

        db.commit()
        return {"equipements_verifies": len(equipements), "services_verifies": len(a_tester)}
    finally:
        db.close()


def purger_journal_activite():
    """Supprime les entrées du journal d'activité plus anciennes que la durée de rétention."""
    db = SessionLocal()
    try:
        date_limite = datetime.utcnow() - timedelta(days=RETENTION_JOURNAL_JOURS)
        nb_supprimes = (
            db.query(JournalActivite)
            .filter(JournalActivite.date_creation < date_limite)
            .delete(synchronize_session=False)
        )
        db.commit()
        return {"entrees_supprimees": nb_supprimes}
    finally:
        db.close()
