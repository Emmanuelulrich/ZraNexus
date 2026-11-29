"""Client de l'API Zabbix (JSON-RPC) : lecture de la liste des hôtes supervisés par un serveur Zabbix.

Authentification par jeton d'API (Zabbix ≥ 5.4 : Utilisateurs → Jetons d'API). Le jeton passe dans l'en-tête
« Authorization: Bearer » à partir de Zabbix 6.4, dans le champ « auth » de la requête avant.
"""
import json
import re
import ssl
import urllib.error
import urllib.request

DELAI = 15


class ErreurZabbix(Exception):
    pass


def url_api(url: str) -> str:
    """Accepte l'adresse de l'interface web (http://10.0.0.5/zabbix) ou directement celle de l'API."""
    url = (url or "").strip().rstrip("/")
    if not re.match(r"^https?://", url, re.I):
        url = "http://" + url
    return url if url.endswith("api_jsonrpc.php") else url + "/api_jsonrpc.php"


def _version_tuple(version: str):
    return tuple(int(x) for x in re.findall(r"\d+", version or "0")[:2]) or (0, 0)


def appeler(url: str, methode: str, params, jeton=None, version=(7, 0), verifier_tls=True):
    corps = {"jsonrpc": "2.0", "method": methode, "params": params, "id": 1}
    entetes = {"Content-Type": "application/json-rpc"}
    if jeton:
        if version >= (6, 4):
            entetes["Authorization"] = f"Bearer {jeton}"
        else:
            corps["auth"] = jeton
    requete = urllib.request.Request(url_api(url), data=json.dumps(corps).encode(), headers=entetes, method="POST")
    contexte = None if verifier_tls else ssl._create_unverified_context()
    try:
        with urllib.request.urlopen(requete, timeout=DELAI, context=contexte) as reponse:
            donnees = json.loads(reponse.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise ErreurZabbix(f"le serveur a répondu {e.code} : vérifie l'adresse de l'API ({url_api(url)})")
    except urllib.error.URLError as e:
        raise ErreurZabbix(f"serveur injoignable ({e.reason})")
    except (TimeoutError, OSError) as e:
        raise ErreurZabbix(f"serveur injoignable ({e})")
    except ValueError:
        raise ErreurZabbix(f"réponse illisible : est-ce bien l'API Zabbix ({url_api(url)}) ?")
    if "error" in donnees:
        erreur = donnees["error"]
        texte = f"{erreur.get('message', '')} {erreur.get('data', '')}".strip()
        if "not authorized" in texte.lower() or "session terminated" in texte.lower() or "re-login" in texte.lower():
            raise ErreurZabbix("jeton d'API refusé (vérifie le jeton, sa date d'expiration et les droits de l'utilisateur)")
        raise ErreurZabbix(texte or "erreur de l'API Zabbix")
    return donnees.get("result")


def version_api(url: str, verifier_tls=True) -> str:
    return appeler(url, "apiinfo.version", {}, verifier_tls=verifier_tls)


# Mots-clés (modèles, groupes, inventaire, nom) -> catégorie ZraNexus ; le premier qui correspond l'emporte
REGLES_TYPE = [
    ("parefeu", ("fortigate", "fortinet", "pfsense", "opnsense", "firewall", "pare-feu", "palo alto", "sophos",
                 "check point", "checkpoint", "sonicwall", "asav", "cisco asa", "firepower")),
    ("switch", ("switch", "catalyst", "commutateur", "procurve", "comware", "nexus", "dgs-", "netgear")),
    ("routeur", ("router", "routeur", "cisco ios", "mikrotik", "juniper", "vyos", "edgerouter")),
    ("imprimante", ("printer", "imprimante", "laserjet", "kyocera", "ricoh", "xerox")),
    ("camera_ip", ("camera", "caméra", "hikvision", "dahua", "axis", "nvr", "dvr")),
    ("serveur", ("server", "serveur", "linux", "vmware", "esxi", "hyper-v", "proxmox", "zabbix", "nas", "synology",
                 "database", "mysql", "postgresql", "apache", "nginx")),
    ("pc", ("windows 10", "windows 11", "workstation", "desktop", "laptop", "poste", " pc", "pc-", "ordinateur")),
]


def deviner_categorie(hote: dict):
    """Catégorie d'un hôte Zabbix d'après ses modèles (ex. « Cisco IOS by SNMP »), ses groupes, son inventaire
    et son nom. None si rien ne permet de trancher (l'administrateur choisit)."""
    morceaux = [t.get("name", "") for t in hote.get("parentTemplates") or []]
    morceaux += [g.get("name", "") for g in (hote.get("hostgroups") or hote.get("groups") or [])]
    inventaire = hote.get("inventory") or {}
    if isinstance(inventaire, dict):
        morceaux += [inventaire.get(c, "") or "" for c in ("type", "type_full", "os", "hardware")]
    morceaux.append(" " + (hote.get("name") or hote.get("host") or ""))
    texte = " | ".join(morceaux).lower()
    # « Windows by Zabbix agent » sur un Windows Server : serveur, sinon poste de travail
    if "windows" in texte and "server" not in texte and "serveur" not in texte:
        return "pc"
    for categorie, mots in REGLES_TYPE:
        if any(m in texte for m in mots):
            return categorie
    return None


def _interface_principale(interfaces):
    """Interface de l'hôte utilisée pour le joindre : principale, agent (1) puis SNMP (2) puis autre."""
    if not interfaces:
        return None
    principales = [i for i in interfaces if str(i.get("main")) == "1"] or interfaces
    principales.sort(key=lambda i: {"1": 0, "2": 1}.get(str(i.get("type")), 2))
    return principales[0]


def lister_hotes(url: str, jeton: str, verifier_tls=True) -> list:
    version = _version_tuple(version_api(url, verifier_tls))
    params = {
        "output": ["hostid", "host", "name", "status"],
        "selectInterfaces": ["ip", "dns", "useip", "type", "main"],
        "selectParentTemplates": ["name"],
        "selectInventory": ["type", "type_full", "os", "hardware", "macaddress_a"],
    }
    params["selectHostGroups" if version >= (6, 2) else "selectGroups"] = ["name"]
    hotes = appeler(url, "host.get", params, jeton=jeton, version=version, verifier_tls=verifier_tls) or []

    resultat = []
    for h in hotes:
        interface = _interface_principale(h.get("interfaces"))
        interface = interface or {}
        # useip=0 : Zabbix joint l'hôte par son nom DNS ; 127.0.0.1 : le serveur Zabbix lui-même (adresse à préciser)
        ip = interface.get("ip") if str(interface.get("useip", "1")) == "1" or not interface.get("dns") else None
        boucle_locale = ip in ("127.0.0.1", "::1")  # l'hôte est la machine du serveur Zabbix elle-même
        if boucle_locale or ip in ("0.0.0.0", ""):
            ip = None
        inventaire = h.get("inventory") if isinstance(h.get("inventory"), dict) else {}
        resultat.append({
            "hostid": str(h.get("hostid")),
            "nom": h.get("name") or h.get("host"),
            "nom_technique": h.get("host"),
            "adresse_ip": ip,
            "boucle_locale": boucle_locale,
            "dns": interface.get("dns") or None,
            "adresse_mac": (inventaire.get("macaddress_a") or "").strip() or None,
            "groupes": [g.get("name") for g in (h.get("hostgroups") or h.get("groups") or [])],
            "modeles": [t.get("name") for t in h.get("parentTemplates") or []],
            "active": str(h.get("status")) == "0",
            "categorie": deviner_categorie(h),
        })
    resultat.sort(key=lambda x: (x["nom"] or "").lower())
    return resultat


FRAICHEUR_PING = 10 * 60  # au-delà, la dernière valeur du ping Zabbix est jugée trop ancienne


def disponibilite_hotes(url: str, jeton: str, hostids: list, verifier_tls=True) -> dict:
    """Disponibilité de chaque hôte vue par Zabbix : {hostid: True (joignable) | False (injoignable) | None (inconnu)}.

    1. Ping de Zabbix (élément « icmpping », présent dans les modèles réseau comme « Cisco IOS by SNMP »),
       s'il a été relevé récemment ;
    2. sinon, état des interfaces de l'hôte (pastille ZBX / SNMP / IPMI / JMX : 1 disponible, 2 indisponible).
    Un hôte désactivé dans Zabbix est « inconnu » : ZraNexus le surveille alors lui-même."""
    import time

    hostids = [str(h) for h in hostids if h]
    if not hostids:
        return {}
    version = _version_tuple(version_api(url, verifier_tls))
    hotes = appeler(url, "host.get", {
        "output": ["hostid", "status"],
        "hostids": hostids,
        "selectInterfaces": ["type", "available", "main"],
    }, jeton=jeton, version=version, verifier_tls=verifier_tls) or []
    pings = appeler(url, "item.get", {
        "output": ["hostid", "lastvalue", "lastclock"],
        "hostids": hostids,
        "filter": {"key_": "icmpping"},
        "monitored": True,
    }, jeton=jeton, version=version, verifier_tls=verifier_tls) or []

    maintenant = time.time()
    ping_par_hote = {}
    for item in pings:
        horodatage = int(item.get("lastclock") or 0)
        if horodatage and maintenant - horodatage <= FRAICHEUR_PING:
            ping_par_hote[str(item["hostid"])] = str(item.get("lastvalue")) == "1"

    resultat = {}
    for h in hotes:
        hostid = str(h.get("hostid"))
        if str(h.get("status")) != "0":
            resultat[hostid] = None  # hôte désactivé dans Zabbix
            continue
        if hostid in ping_par_hote:
            resultat[hostid] = ping_par_hote[hostid]
            continue
        etats = [str(i.get("available")) for i in h.get("interfaces") or []]
        if "1" in etats:
            resultat[hostid] = True
        elif "2" in etats:
            resultat[hostid] = False
        else:
            resultat[hostid] = None  # pas encore interrogé par Zabbix
    return resultat
