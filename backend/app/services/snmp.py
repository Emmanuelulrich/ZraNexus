"""Client SNMP v2c minimal (lecture seule) : lit la table ARP d'un routeur.

Le routeur de chaque site connaît l'adresse MAC de tous les appareils de son réseau (sa table ARP),
alors que le serveur ZraNexus ne voit que ceux de son propre réseau local. Implémenté sans dépendance
(encodage BER à la main) pour rester simple à embarquer dans l'installateur Windows.
"""
import random
import socket

from app.services.reseau import normaliser_mac

# ipNetToMediaPhysAddress (RFC 1213) : index = <ifIndex>.<a>.<b>.<c>.<d>, valeur = MAC (6 octets)
OID_ARP = "1.3.6.1.2.1.4.22.1.2"


# --- Encodage BER ----------------------------------------------------------

def _longueur(n: int) -> bytes:
    if n < 0x80:
        return bytes([n])
    octets = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(octets)]) + octets


def _tlv(etiquette: int, valeur: bytes) -> bytes:
    return bytes([etiquette]) + _longueur(len(valeur)) + valeur


def _entier(n: int) -> bytes:
    return _tlv(0x02, n.to_bytes(max(1, (n.bit_length() + 8) // 8), "big", signed=True))


def _oid(texte: str) -> bytes:
    nombres = [int(x) for x in texte.split(".")]
    corps = bytes([40 * nombres[0] + nombres[1]])
    for n in nombres[2:]:
        morceaux = [n & 0x7F]
        n >>= 7
        while n:
            morceaux.insert(0, 0x80 | (n & 0x7F))
            n >>= 7
        corps += bytes(morceaux)
    return _tlv(0x06, corps)


def _requete_getbulk(communaute: str, oid: str, id_requete: int, repetitions: int) -> bytes:
    liaison = _tlv(0x30, _oid(oid) + _tlv(0x05, b""))
    pdu = _tlv(0xA5, _entier(id_requete) + _entier(0) + _entier(repetitions) + _tlv(0x30, liaison))
    return _tlv(0x30, _entier(1) + _tlv(0x04, communaute.encode()) + pdu)


# --- Décodage BER ----------------------------------------------------------

def _lire(donnees: bytes, pos: int):
    """Retourne (etiquette, valeur, position_suivante)."""
    etiquette = donnees[pos]
    longueur = donnees[pos + 1]
    pos += 2
    if longueur & 0x80:
        nb = longueur & 0x7F
        longueur = int.from_bytes(donnees[pos:pos + nb], "big")
        pos += nb
    return etiquette, donnees[pos:pos + longueur], pos + longueur


def _elements(donnees: bytes):
    pos, resultat = 0, []
    while pos < len(donnees):
        etiquette, valeur, pos = _lire(donnees, pos)
        resultat.append((etiquette, valeur))
    return resultat


def _oid_texte(valeur: bytes) -> str:
    nombres = [valeur[0] // 40, valeur[0] % 40]
    n = 0
    for octet in valeur[1:]:
        n = (n << 7) | (octet & 0x7F)
        if not octet & 0x80:
            nombres.append(n)
            n = 0
    return ".".join(map(str, nombres))


def _reponse(donnees: bytes, id_attendu: int):
    """Liaisons [(oid, etiquette, valeur)] d'une réponse SNMP, ou lève une erreur."""
    _, message, _ = _lire(donnees, 0)
    _version, _communaute, (etiquette_pdu, pdu) = _elements(message)
    if etiquette_pdu != 0xA2:
        raise ValueError("réponse SNMP inattendue")
    (_, id_requete), (_, statut), _index, (_, liaisons) = _elements(pdu)
    if int.from_bytes(id_requete, "big", signed=True) != id_attendu:
        raise ValueError("réponse SNMP d'une autre requête")
    if int.from_bytes(statut, "big"):
        raise ValueError(f"erreur SNMP {int.from_bytes(statut, 'big')}")
    resultat = []
    for _, liaison in _elements(liaisons):
        (_, oid), (etiquette, valeur) = _elements(liaison)
        resultat.append((_oid_texte(oid), etiquette, valeur))
    return resultat


# --- Lecture d'une table ---------------------------------------------------

def parcourir(hote: str, communaute: str, oid_racine: str, port=161, delai=2.0, essais=2, max_lignes=5000):
    """Parcourt une table SNMP (GETBULK) : liste de (oid, etiquette, valeur) sous oid_racine."""
    resultat = []
    oid = oid_racine
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(delai)
        while len(resultat) < max_lignes:
            id_requete = random.randint(1, 2**31 - 1)
            requete = _requete_getbulk(communaute, oid, id_requete, 25)
            for essai in range(essais):
                try:
                    s.sendto(requete, (hote, port))
                    liaisons = _reponse(s.recv(65535), id_requete)
                    break
                except socket.timeout:
                    if essai == essais - 1:
                        raise TimeoutError(f"pas de réponse SNMP de {hote} (communauté ou accès SNMP à vérifier)")
            fin = False
            for oid_lu, etiquette, valeur in liaisons:
                # 0x80-0x82 : noSuchObject / noSuchInstance / endOfMibView
                if etiquette in (0x80, 0x81, 0x82) or not oid_lu.startswith(oid_racine + "."):
                    fin = True
                    break
                resultat.append((oid_lu, etiquette, valeur))
                oid = oid_lu
            if fin or not liaisons:
                break
    return resultat


def table_arp_routeur(hote: str, communaute: str) -> dict:
    """{ip: MAC} de la table ARP d'un routeur, lue en SNMP v2c."""
    table = {}
    for oid, etiquette, valeur in parcourir(hote, communaute, OID_ARP):
        if etiquette != 0x04 or len(valeur) != 6:
            continue
        ip = ".".join(oid.split(".")[-4:])
        mac = normaliser_mac(valeur.hex())
        if mac not in ("00:00:00:00:00:00", "FF:FF:FF:FF:FF:FF"):
            table[ip] = mac
    return table


# --- Description d'un équipement : nom, modèle, type, interfaces -----------
# (tables standard : valable pour un routeur, un pare-feu, un switch de niveau 2 ou 3…)

OID_SYSTEME = "1.3.6.1.2.1.1"            # .1.0 sysDescr, .5.0 sysName, .7.0 sysServices (couches réseau assurées)
OID_INTERFACES = "1.3.6.1.2.1.2.2.1"     # ifTable : .2 descr, .3 type, .5 vitesse, .6 MAC, .7 état admin, .8 état réel
OID_NOMS_INTERFACES = "1.3.6.1.2.1.31.1.1.1.1"   # ifName (nom court : Gi0/0)
OID_ALIAS_INTERFACES = "1.3.6.1.2.1.31.1.1.1.18"  # ifAlias (description saisie par l'administrateur)
OID_ADRESSES_IP = "1.3.6.1.2.1.4.20.1"   # ipAddrTable : index = IP ; .2 ifIndex, .3 masque

# Types d'interface (IANAifType) correspondant à un port physique : Ethernet, série, Wi-Fi…
# Les autres (loopback, tunnel, sous-interface VLAN, Null0, port-channel…) sont logiques.
TYPES_PHYSIQUES = {6, 7, 22, 23, 32, 62, 69, 71, 117}
ETATS = {1: "up", 2: "down", 3: "test", 5: "dormant", 6: "absent", 7: "down"}


def _valeur(etiquette: int, valeur: bytes):
    if etiquette == 0x02:
        return int.from_bytes(valeur, "big", signed=True) if valeur else 0
    if etiquette in (0x41, 0x42, 0x43, 0x46):  # Counter32, Gauge32, TimeTicks, Counter64
        return int.from_bytes(valeur, "big") if valeur else 0
    if etiquette == 0x40 and len(valeur) == 4:  # IpAddress
        return ".".join(str(o) for o in valeur)
    return valeur


def _texte(valeur) -> str:
    return valeur.decode("utf-8", "replace").strip() if isinstance(valeur, bytes) else str(valeur or "")


def _colonnes(lignes, racine: str) -> dict:
    """{(colonne, index): valeur} d'une table SNMP parcourue sous racine."""
    resultat = {}
    for oid, etiquette, valeur in lignes:
        colonne, _, index = oid[len(racine) + 1:].partition(".")
        resultat[(int(colonne), index)] = _valeur(etiquette, valeur)
    return resultat


# Mots de la description (sysDescr) qui trahissent le type, quand les couches annoncées ne suffisent pas
MOTS_PAREFEU = (
    "adaptive security appliance", "firepower", "fortigate", "fortios", "pfsense", "opnsense", "palo alto",
    "pan-os", "sophos", "check point", "checkpoint", "sonicwall", "watchguard", "firewall",
)
MOTS_SWITCH = (
    "switch", "catalyst", "c2960", "c3560", "c3650", "c3750", "c3850", "c9200", "c9300", "nexus", "nx-os",
    "vios_l2", "iosvl2", "procurve", "dgs-", "edgeswitch", "cbs350", "sg350",
)


def categorie_snmp(description, services) -> str | None:
    """routeur | switch_l3 | switch | parefeu, d'après la description et les couches annoncées (sysServices :
    bit 2 = niveau 2 commutation, bit 4 = niveau 3 routage). None si rien ne permet de trancher."""
    texte = (description or "").lower()
    services = services if isinstance(services, int) else 0
    couche2, couche3 = bool(services & 2), bool(services & 4)
    if any(m in texte for m in MOTS_PAREFEU):
        return "parefeu"
    if any(m in texte for m in MOTS_SWITCH) or (couche2 and not couche3):
        return "switch_l3" if couche3 else "switch"
    return "routeur" if couche3 else None


def infos_snmp(hote: str, communaute: str, port=161) -> dict:
    """Nom, description, type deviné et interfaces d'un équipement (une ligne par interface, ses IP regroupées)."""
    systeme = _colonnes(parcourir(hote, communaute, OID_SYSTEME, port=port), OID_SYSTEME)
    table = _colonnes(parcourir(hote, communaute, OID_INTERFACES, port=port), OID_INTERFACES)
    try:
        noms = {oid.rsplit(".", 1)[1]: _texte(v) for oid, _, v in parcourir(hote, communaute, OID_NOMS_INTERFACES, port=port)}
        alias = {oid.rsplit(".", 1)[1]: _texte(v) for oid, _, v in parcourir(hote, communaute, OID_ALIAS_INTERFACES, port=port)}
    except Exception:
        noms, alias = {}, {}  # IF-MIB étendue absente sur certains équipements anciens
    adresses = _colonnes(parcourir(hote, communaute, OID_ADRESSES_IP, port=port), OID_ADRESSES_IP)

    ip_par_interface: dict = {}
    for (colonne, ip), valeur in adresses.items():
        if colonne == 2:
            masque = adresses.get((3, ip))
            ip_par_interface.setdefault(str(valeur), []).append({"ip": ip, "masque": masque if isinstance(masque, str) else None})

    interfaces = []
    for index in sorted({i for (c, i) in table if c == 2}, key=lambda x: int(x)):
        type_if = table.get((3, index)) or 0
        mac = table.get((6, index))
        vitesse = table.get((5, index)) or 0
        interfaces.append({
            "if_index": int(index),
            "nom": noms.get(index) or _texte(table.get((2, index))),
            "description": alias.get(index) or None,
            "type_snmp": type_if,
            "physique": type_if in TYPES_PHYSIQUES,
            "mac": normaliser_mac(mac.hex()) if isinstance(mac, bytes) and len(mac) == 6 else None,
            "vitesse_mbps": round(vitesse / 1_000_000) if vitesse else None,
            "etat_admin": ETATS.get(table.get((7, index)), "inconnu"),
            "etat": ETATS.get(table.get((8, index)), "inconnu"),
            "adresses": ip_par_interface.get(index, []),
        })

    description = _texte(systeme.get((1, "0"))) or None
    return {
        "nom": _texte(systeme.get((5, "0"))) or None,
        "description": description,
        "categorie": categorie_snmp(description, systeme.get((7, "0"))),
        "interfaces": interfaces,
    }
