import { useEffect, useState, useRef } from "react";
import { MapContainer, TileLayer, LayersControl, ZoomControl, Marker, Popup, Polyline, Circle, useMapEvents, useMap } from "react-leaflet";
import L from "leaflet";
import api from "../services/api";
import LegendeLiaisons from "../components/LegendeLiaisons";
import NiveauxZoom from "../components/NiveauxZoom";
import { NIVEAUX_ZOOM } from "../utils/niveauxZoom";
import { estHorsService, etatEquipement, ETATS_EQUIPEMENT, MODES_SUPERVISION, modeParDefaut } from "../utils/statutEquipement";
import ScanSnmp from "../components/ScanSnmp";
import { Icone } from "../components/Icones";
import "./networkmap.css";

// Fiches et bulles : la carte se décale pour qu'elles ne s'ouvrent jamais sous la barre d'outils (à gauche) ni la recherche (en haut)
L.Popup.prototype.options.autoPanPaddingTopLeft = L.point(80, 70);
import TraitLiaisonCarte from "../components/TraitLiaisonCarte";
import { TYPES_LIAISON, libelleLiaison, categorieLiaison, LIBELLE_CATEGORIE } from "../utils/liaisonTypes";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { memePays } from "../utils/pays";
import { analyserCoordonnees, geocoderAdresse, geocoderInverse } from "../utils/geocodage";
import FormulaireSite from "../components/FormulaireSite";
import { descriptionServeur, libelleProbleme, trierProblemesEnTete } from "../utils/alertes";
import MemoireFondCarte from "../components/MemoireFondCarte";
import { lireFondCarte } from "../utils/fondCarte";

const CLE_FOND = "zn-fond-carte-pays";
const SEUIL_ZOOM_EQUIPEMENT = 15;
const API_URL = import.meta.env.VITE_API_URL || ""; // vide = même origine (nginx relaie /uploads)

function SelecteurPosition({ onSelect }) {
  useMapEvents({
    click(e) {
      onSelect(e.latlng);
    },
  });
  return null;
}

function TraqueurZoom({ onZoomChange }) {
  useMapEvents({
    zoomend: (e) => {
      onZoomChange(e.target.getZoom());
    },
  });
  return null;
}

// Recentre la carte (animation) quand "cible" change : { lat, lng, zoom } ou { bounds: [[lat, lng], …] }
function ControleurVue({ cible }) {
  const map = useMap();
  useEffect(() => {
    if (cible?.bounds) {
      map.flyToBounds(cible.bounds, { paddingTopLeft: [260, 130], paddingBottomRight: [80, 80], maxZoom: 15, duration: 1.2 });
    } else if (cible) {
      map.flyTo([cible.lat, cible.lng], cible.zoom || 17, { duration: 1.2 });
    }
  }, [cible, map]);
  return null;
}

// Lien Google Maps : ouvre l'itinéraire vers le site (appli Google Maps sur téléphone), sans clé API
function lienItineraire(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

// Copie dans le presse-papiers. Sur une page en http (non sécurisée), navigator.clipboard n'existe pas :
// on utilise donc une méthode de secours.
async function copierTexte(texte) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texte);
      return true;
    }
  } catch (e) {
    // on tente la méthode de secours ci-dessous
  }
  try {
    const zone = document.createElement("textarea");
    zone.value = texte;
    zone.style.position = "fixed";
    zone.style.opacity = "0";
    document.body.appendChild(zone);
    zone.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(zone);
    return ok;
  } catch (e) {
    return false;
  }
}

// Recalcule la taille de la carte quand la hauteur disponible change
function ControleurTaille({ dep }) {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 150);
    return () => clearTimeout(t);
  }, [dep, map]);
  return null;
}

function messageApi(err, defaut) {
  const detail = err?.response?.data?.detail;
  return typeof detail === "string" ? detail : defaut;
}

// Prépare les données d'un équipement pour l'API : chaînes vides -> null, nombres convertis.
// Le statut n'est jamais envoyé : il est déterminé automatiquement par ping.
function nettoyerEquipement(form) {
  const propre = { ...form };
  ["adresse_ip", "adresse_mac"].forEach((champ) => {
    const valeur = (propre[champ] || "").toString().trim();
    propre[champ] = valeur === "" ? null : valeur;
  });
  if (propre.portee_wifi_metres === "" || propre.portee_wifi_metres === undefined || propre.portee_wifi_metres === null) {
    propre.portee_wifi_metres = null;
  } else {
    propre.portee_wifi_metres = parseFloat(propre.portee_wifi_metres);
  }
  delete propre.statut;
  return propre;
}

function nettoyerMac(texte) {
  return (texte || "").toLowerCase().replace(/[^0-9a-f]/g, "");
}

// Recherche parmi les sites et équipements déjà chargés : nom, adresse IP ou adresse MAC
function rechercherLocal(requete, sites, equipements) {
  const q = normaliser(requete);
  const brut = (requete || "").trim();
  const qMac = nettoyerMac(requete);
  if (!q) return [];

  const resSites = sites
    .filter((s) => [s.nom, s.ville, s.quartier, s.pays].some((v) => normaliser(v).includes(q)))
    .map((s) => ({
      genre: "site",
      id: s.id,
      titre: s.nom,
      detail: [s.quartier, s.ville].filter(Boolean).join(", "),
    }));

  const resEquipements = equipements
    .filter(
      (eq) =>
        normaliser(eq.nom).includes(q) ||
        (eq.adresse_ip || "").includes(brut) ||
        (qMac.length >= 4 && nettoyerMac(eq.adresse_mac).includes(qMac))
    )
    .map((eq) => ({
      genre: "equipement",
      id: eq.id,
      titre: eq.nom,
      detail: [eq.adresse_ip, eq.adresse_mac].filter(Boolean).join(" · "),
    }));

  return [...resSites, ...resEquipements].slice(0, 12);
}

// Recherche de lieux (adresses, quartiers, entreprises, restaurants...) via Nominatim (OpenStreetMap)
async function chercherLieux(requete) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=fr&q=${encodeURIComponent(requete)}`;
  const res = await fetch(url);
  const data = await res.json();
  return data.map((d) => ({
    nom: d.display_name,
    lat: parseFloat(d.lat),
    lng: parseFloat(d.lon),
  }));
}

// Contenu de la fenêtre d'une liaison (type, catégorie, interfaces, débit, sous-réseau)
function DetailsLiaison({ liaison, titre, sousTitre, onSupprimer }) {
  const categorie = categorieLiaison(liaison.type_liaison);
  return (
    <div style={{ minWidth: "210px" }}>
      <strong>{titre}</strong>
      {sousTitre && (
        <>
          <br />
          <span style={{ color: "#555" }}>{sousTitre}</span>
        </>
      )}
      <br />
      Type : {libelleLiaison(liaison.type_liaison)}
      {categorie ? ` (${LIBELLE_CATEGORIE[categorie].toLowerCase()})` : ""}
      {(liaison.interface_source || liaison.interface_destination) && (
        <>
          <br />
          Interfaces : {liaison.interface_source || "?"} ↔ {liaison.interface_destination || "?"}
        </>
      )}
      {liaison.debit && (
        <>
          <br />
          Débit : {liaison.debit}
        </>
      )}
      {liaison.sous_reseau && (
        <>
          <br />
          Sous-réseau : {liaison.sous_reseau}
        </>
      )}
      {liaison.description && (
        <>
          <br />
          {liaison.description}
        </>
      )}
      <br />
      <button onClick={onSupprimer} style={{ marginTop: "6px", color: "red" }}>
        Supprimer la liaison
      </button>
    </div>
  );
}

function graviteInfo(alertes) {
  const ordre = { catastrophe: 5, disaster: 5, elevee: 4, "élevée": 4, high: 4, moyenne: 3, average: 3, avertissement: 2, warning: 2, information: 1 };
  const couleurs = { catastrophe: "#8e0000", disaster: "#8e0000", elevee: "#e74c3c", "élevée": "#e74c3c", high: "#e74c3c", moyenne: "#f39c12", average: "#f39c12", avertissement: "#f1c40f", warning: "#f1c40f", information: "#3498db" };

  let meilleureCle = null;
  let meilleurScore = 0;

  alertes.forEach((a) => {
    const cle = (a.gravite || "").toLowerCase().trim();
    const score = ordre[cle] ?? 1;
    if (score > meilleurScore) {
      meilleurScore = score;
      meilleureCle = cle;
    }
  });

  return {
    couleur: couleurs[meilleureCle] || "#e74c3c",
    score: meilleurScore || 1,
  };
}

function normaliser(texte) {
  return (texte || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}


function categorieType(libelle) {
  const t = normaliser(libelle);
  if (t.includes("nvr")) return "nvr";
  if (t.includes("camera")) return "camera_ip";
  if (t.includes("dvr")) return "dvr";
  if (t.includes("controleur wifi") || t.includes("controleur wi-fi") || (t.includes("controleur") && t.includes("wifi"))) return "controleur_wifi";
  if (t.includes("routeur wifi") || t.includes("routeur wi-fi") || (t.includes("routeur") && t.includes("wifi"))) return "routeur_wifi";
  if (t.includes("point d'acces") || t.includes("point acces") || t.includes("access point")) return "point_acces";
  if (t.includes("repeteur") || t.includes("repeater") || t.includes("extender")) return "repeteur";
  if (t.includes("antenne")) return "antenne";
  if (t.includes("camera") || t.includes("cctv") || t.includes("videosurveillance")) return "camera";
  if (t.includes("telephone ip") || t.includes("telephone") || t.includes("ip phone") || t.includes("voip")) return "telephone_ip";
  if (t.includes("controleur d'acces") || t.includes("controleur acces") || t.includes("access control")) return "controleur_acces";
  if (t.includes("lecteur de badge") || t.includes("lecteur badge") || t.includes("badge reader")) return "lecteur_badge";
  if (t.includes("passerelle") || t.includes("gateway")) return "passerelle";
  if (t.includes("modem")) return "modem";
  if (t.includes("cloud") || t.includes("nuage")) return "cloud";
  if (t.includes("imprimante") || t.includes("printer")) return "imprimante";
  if (t.includes("routeur") || t.includes("router")) return "routeur";
  if (t.includes("switch") || t.includes("commutateur")) return "switch";
  if (t.includes("serveur") || t.includes("server")) return "serveur";
  if (t.includes("pc") || t.includes("ordinateur") || t.includes("poste")) return "pc";
  if (t.includes("pare-feu") || t.includes("parefeu") || t.includes("firewall")) return "parefeu";
  return "defaut";
}
// Icônes PNG (dossier frontend/public/icons/) associées à chaque catégorie détectée par categorieType()
const ICONES_PAR_CATEGORIE = {
    nvr: "/icons/nvr.png",
  dvr: "/icons/dvr.png",
  controleur_wifi: "/icons/controleur_wifi.png",
  camera_ip: "/icons/camera_ip.png",
  routeur: "/icons/routeur.png",
  routeur_wifi: "/icons/routeur_wifi.png",
  point_acces: "/icons/point_acces.png",
  repeteur: "/icons/repeteur.png",
  antenne: "/icons/antenne.png",
  camera: "/icons/camera_ip.png",
  telephone_ip: "/icons/telephone_ip.png",
  controleur_acces: "/icons/controleur_acces.png",
  lecteur_badge: "/icons/lecteur_badge.png",
  passerelle: "/icons/passerelle.png",
  modem: "/icons/modem.png",
  cloud: "/icons/cloud.png",
  imprimante: "/icons/imprimante.png",
  switch: "/icons/switch.png",
  serveur: "/icons/serveur.png",
  pc: "/icons/pc.png",
  parefeu: "/icons/parefeu.png",
  defaut: "/icons/type_inconnu.png",
};

function creerIconeEquipement(etat, alertesEq, typeLibelle, iconePersonnalisee, manageable) {
  const aUneAlerte = alertesEq.length > 0;
  const couleurFond = ETATS_EQUIPEMENT[etat].couleur;
  const info = aUneAlerte ? graviteInfo(alertesEq) : null;
  const couleurOnde = info ? info.couleur : couleurFond;
  const epaisseurHalo = info ? 2 + info.score * 2 : 2;
  const bordure = aUneAlerte ? `3px solid ${couleurOnde}` : "2px solid white";
  const anneauPulsation = aUneAlerte
    ? `<div class="anneau-pulsation" style="border-color:${couleurOnde}; border-width:${epaisseurHalo}px; width:22px; height:22px; margin-top:-11px; margin-left:-11px;"></div>`
    : "";

  let urlIcone;
  if (iconePersonnalisee) {
    urlIcone = `${API_URL}${iconePersonnalisee}`;
  } else {
    const categorie = categorieType(typeLibelle);
    urlIcone = ICONES_PAR_CATEGORIE[categorie] || ICONES_PAR_CATEGORIE.defaut;
  }
  const contenuPictogramme = `<img src="${urlIcone}" style="width:16px; height:16px; object-fit:contain; border-radius:3px;" />`;

  // Cadenas ouvert : équipement disponible, sans CLI ni interface web trouvés (non manageable)
  const cadenasNonManageable = manageable === false
    ? `<div title="Aucune interface de configuration trouvée (CLI ou web)" style="
        position:absolute; top:-4px; right:-4px; width:12px; height:12px;
        background:#f39c12; border-radius:50%; border:1.5px solid white;
        display:flex; align-items:center; justify-content:center; font-size:8px; line-height:1;
      ">🔓</div>`
    : "";

  return L.divIcon({
    className: "",
    html: `<div style="position:relative; width:22px; height:22px;">
      ${anneauPulsation}
      <div style="
        position:relative;
        background:${couleurFond};
        width:22px;
        height:22px;
        border-radius:50%;
        border:${bordure};
        box-shadow:0 0 3px rgba(0,0,0,0.5);
        display:flex;
        align-items:center;
        justify-content:center;
      ">
        ${contenuPictogramme}
      </div>
      ${cadenasNonManageable}
    </div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

// Marqueur de site : divIcon en HTML/CSS (aucune image), pour éviter l'icône par défaut de Leaflet
// dont les fichiers PNG ne sont pas retrouvés une fois l'application compilée.
function creerIconeSite(alertesSite, aEquipementHS = false) {
  const aUneAlerte = alertesSite.length > 0 || aEquipementHS;
  // Sans alerte Zabbix, un équipement indisponible suffit à marquer le site en rouge
  const info = alertesSite.length > 0 ? graviteInfo(alertesSite) : aEquipementHS ? { couleur: "#e74c3c", score: 2 } : null;
  const couleur = info ? info.couleur : "#2980b9";
  const anneauPulsation = aUneAlerte
    ? `<div class="anneau-pulsation" style="border-color:${info.couleur}; border-width:${2 + info.score * 2}px; width:22px; height:22px; margin-top:-11px; margin-left:-11px;"></div>`
    : "";
  return L.divIcon({
    className: "",
    html: `<div style="position:relative; width:22px; height:22px;">
      ${anneauPulsation}
      <div style="
        position:relative;
        background:${couleur};
        width:22px;
        height:22px;
        border-radius:50% 50% 50% 0;
        transform:rotate(-45deg);
        border:2px solid white;
        box-shadow:0 0 4px rgba(0,0,0,0.6);
      ">
        <div style="position:absolute; top:50%; left:50%; width:8px; height:8px; margin:-4px 0 0 -4px; background:white; border-radius:50%;"></div>
      </div>
    </div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 22],
  });
}

// Marqueur rouge « site à problème » (forme différente du marqueur normal), utilisé avec le filtre « Sites à problème »
function creerIconeSiteProbleme(alertesSite) {
  const info = alertesSite.length > 0 ? graviteInfo(alertesSite) : { couleur: "#e74c3c", score: 3 };
  return L.divIcon({
    className: "",
    html: `<div style="position:relative; width:30px; height:30px;">
      <div class="anneau-pulsation" style="border-color:${info.couleur}; border-width:${2 + info.score * 2}px; width:30px; height:30px; margin-top:-15px; margin-left:-15px;"></div>
      <div style="position:relative; width:30px; height:30px; background:#c0392b; border:3px solid white; border-radius:6px; box-shadow:0 0 6px rgba(0,0,0,0.7); color:white; font-weight:bold; font-size:18px; line-height:24px; text-align:center;">!</div>
    </div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

// Marqueur temporaire du lieu trouvé par la recherche (rouge, sans image)
function creerIconeRecherche() {
  return L.divIcon({
    className: "",
    html: `<div style="position:relative; width:22px; height:22px;">
      <div style="
        position:relative;
        background:#c0392b;
        width:22px;
        height:22px;
        border-radius:50% 50% 50% 0;
        transform:rotate(-45deg);
        border:2px solid white;
        box-shadow:0 0 4px rgba(0,0,0,0.6);
      ">
        <div style="position:absolute; top:50%; left:50%; width:8px; height:8px; margin:-4px 0 0 -4px; background:white; border-radius:50%;"></div>
      </div>
    </div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 22],
  });
}

function decalerPosition(lat, lng, index, total) {
  const rayon = 0.003;
  const angle = (2 * Math.PI * index) / Math.max(total, 1);
  return [lat + rayon * Math.sin(angle), lng + rayon * Math.cos(angle)];
}

function calculerPositionsEquipements(sites, equipements) {
  const positions = {};
  sites
    .filter((s) => s.latitude && s.longitude)
    .forEach((site) => {
      const equipementsDuSite = equipements.filter((eq) => eq.site_id === site.id);
      equipementsDuSite.forEach((eq, index) => {
        positions[eq.id] = decalerPosition(site.latitude, site.longitude, index, equipementsDuSite.length);
      });
    });
  return positions;
}

function NetworkMap() {
  const [fond] = useState(() => lireFondCarte(CLE_FOND, "Plan (rues, quartiers, commerces)"));
  const navigate = useNavigate();
  const { pays: paysUrl } = useParams(); // présent quand on arrive depuis le globe (/carte/:pays)
  const [searchParams] = useSearchParams();
  const siteUrl = searchParams.get("site"); // site à centrer (bouton « Position » du globe)
  const siteCentre = useRef(false);
  const [sites, setSites] = useState([]);
  const [tousLesSites, setTousLesSites] = useState([]); // y compris hors du pays affiché (bout distant des liaisons)
  const [equipements, setEquipements] = useState([]);
  const [types, setTypes] = useState([]);
  const [liaisons, setLiaisons] = useState([]);
  const [alertes, setAlertes] = useState([]);
  const [erreur, setErreur] = useState("");
  const [zoomActuel, setZoomActuel] = useState(12);

  const [afficherFormulaireSite, setAfficherFormulaireSite] = useState(false);
  const [positionNouveauSite, setPositionNouveauSite] = useState(null); // point cliqué pendant la création d'un site
  const [pointPropose, setPointPropose] = useState(null); // clic sur la carte : bulle « Créer un site ici »

  const [afficherFormulaireEquipement, setAfficherFormulaireEquipement] = useState(false);
  const [siteSelectionne, setSiteSelectionne] = useState(null);
  const [nouveauType, setNouveauType] = useState("");
  const [formEquipement, setFormEquipement] = useState({
  nom: "",
  adresse_ip: "",
  adresse_mac: "",
  type_id: "",
  mode_supervision: "alerte",
  nom_hote: "",
});

  const [afficherHistorique, setAfficherHistorique] = useState(false);
  const [historiqueEquipement, setHistoriqueEquipement] = useState([]);
  const [equipementSelectionne, setEquipementSelectionne] = useState(null);

  const [afficherModifSite, setAfficherModifSite] = useState(false);
  const [siteEnModification, setSiteEnModification] = useState(null);
  const [formModifSite, setFormModifSite] = useState({ nom: "", pays: "", ville: "", quartier: "", rue: "", repere: "" });

  const [afficherModifEquipement, setAfficherModifEquipement] = useState(false);
  const [equipementEnModification, setEquipementEnModification] = useState(null);
  const [formModifEquipement, setFormModifEquipement] = useState({ nom: "", adresse_ip: "", adresse_mac: "", type_id: "", priorite: "normale" });

  const [afficherAlertes, setAfficherAlertes] = useState(false);
  const [afficherFiltres, setAfficherFiltres] = useState(false);
const [filtreType, setFiltreType] = useState("");
const [filtreSite, setFiltreSite] = useState("");
const [filtreStatut, setFiltreStatut] = useState("");
const [filtreManageable, setFiltreManageable] = useState("");
const [filtreStatutSite, setFiltreStatutSite] = useState(""); // "" | probleme | relies | isoles
const [filtreVille, setFiltreVille] = useState("");
const [etatSites, setEtatSites] = useState({});
  const [resultatPing, setResultatPing] = useState({});
const [pingEnCours, setPingEnCours] = useState(null);
const [afficherFormulaireScan, setAfficherFormulaireScan] = useState(false);
  const [afficherFormulaireLiaison, setAfficherFormulaireLiaison] = useState(false);
  const [formLiaison, setFormLiaison] = useState({
    equipement_source_id: "",
    equipement_destination_id: "",
    type_liaison: "",
    interface_source: "",
    interface_destination: "",
    debit: "",
    sous_reseau: "",
    description: "",
  });
   const [afficherUniquementSites, setAfficherUniquementSites] = useState(false);
   const [afficherCouvertureWifi, setAfficherCouvertureWifi] = useState(false);
   const [pleinEcran, setPleinEcran] = useState(false);
   const mapWrapperRef = useRef(null);

   const [requeteRecherche, setRequeteRecherche] = useState("");
   const [resultatsRecherche, setResultatsRecherche] = useState([]);
   const [messageRecherche, setMessageRecherche] = useState("");
   const [lieuRecherche, setLieuRecherche] = useState(null);
   const [cibleVue, setCibleVue] = useState(null);
  const [carte, setCarte] = useState(null); // instance Leaflet, pour la barre de niveaux de zoom
   const [messageCopie, setMessageCopie] = useState("");
   const [lieuxChargement, setLieuxChargement] = useState(false);
   const [hauteurCarte, setHauteurCarte] = useState(null);
   const conteneurRef = useRef(null);
   const refsMarqueurs = useRef({});

  const token = localStorage.getItem("token");
  const headers = { Authorization: `Bearer ${token}` };

  // Rôle de l'utilisateur : un délégué demande la suppression d'un site, l'administrateur la valide
  const [utilisateur, setUtilisateur] = useState(null);
  useEffect(() => {
    api.get("/users/me", { headers }).then((r) => setUtilisateur(r.data)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const estAdmin = utilisateur?.role === "admin";

  const chargerDonnees = async () => {
    try {
      const [sitesRes, equipementsRes, typesRes, liaisonsRes, alertesRes, etatRes] = await Promise.all([
        api.get("/api/sites", { headers }),
        api.get("/api/equipements", { headers }),
        api.get("/api/type-equipements", { headers }),
        api.get("/api/liaisons/", { headers }),
        api.get("/api/alertes", { headers }),
        api.get("/api/sites/etat", { headers }),
      ]);
      setEtatSites(Object.fromEntries(etatRes.data.map((e) => [e.site_id, e])));
      setSites(paysUrl ? sitesRes.data.filter((s) => memePays(s.pays, paysUrl)) : sitesRes.data);
      setTousLesSites(sitesRes.data);
      setEquipements(equipementsRes.data);
      setTypes(typesRes.data);
      setLiaisons(liaisonsRes.data);
      setAlertes(alertesRes.data);
    } catch (err) {
      setErreur("Impossible de charger les données.");
    }
  };

  useEffect(() => {
    chargerDonnees();
    // Les statuts (mis à jour par le ping automatique) sont rechargés toutes les 30 secondes
    const minuteur = setInterval(chargerDonnees, 30000);
    return () => clearInterval(minuteur);
  }, []);

  // La carte occupe exactement la hauteur restante sous la barre de navigation
  useEffect(() => {
    const ajusterHauteur = () => {
      if (!conteneurRef.current) return;
      const haut = conteneurRef.current.getBoundingClientRect().top + window.scrollY;
      setHauteurCarte(Math.max(420, window.innerHeight - haut));
    };
    ajusterHauteur();
    window.addEventListener("resize", ajusterHauteur);
    return () => window.removeEventListener("resize", ajusterHauteur);
  }, []);
  
  useEffect(() => {
    const handler = () => setPleinEcran(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  const basculerPleinEcran = () => {
    if (!document.fullscreenElement) {
      mapWrapperRef.current.requestFullscreen().catch((err) => {
        console.error("Erreur plein écran :", err);
        setErreur("Impossible d'activer le plein écran : " + err.message);
      });
    } else {
      document.exitFullscreen();
    }
  };

  const choisirInterne = (res) => {
    let position = null;
    let cle = "";
    if (res.genre === "site") {
      const site = sites.find((s) => s.id === res.id);
      if (site && site.latitude && site.longitude) position = [site.latitude, site.longitude];
      cle = `site-${res.id}`;
    } else {
      // On lève les filtres qui pourraient masquer l'équipement recherché
      setAfficherUniquementSites(false);
      setFiltreType("");
      setFiltreSite("");
      setFiltreStatut("");
      setFiltreManageable("");
      position = positionsEquipements[res.id] || null;
      cle = `eq-${res.id}`;
    }
    if (!position) {
      setMessageRecherche("Cet élément n'a pas de position sur la carte (site sans coordonnées).");
      return;
    }
    setMessageRecherche("");
    setCibleVue({ lat: position[0], lng: position[1], zoom: res.genre === "site" ? 17 : 18 });
    setRequeteRecherche("");
    setTimeout(() => {
      const marqueur = refsMarqueurs.current[cle];
      if (marqueur) marqueur.openPopup();
    }, 1500);
  };

  // Recherche locale (sites/équipements) instantanée + recherche de lieux (Nominatim) après une pause de frappe
  useEffect(() => {
    const requete = requeteRecherche.trim();
    const coord = analyserCoordonnees(requete);
    if (coord) {
      // Recherche par coordonnées GPS : on propose directement le point (adresse retrouvée si possible)
      setResultatsRecherche([{ nom: `📍 Coordonnées GPS : ${coord.lat}, ${coord.lng}`, lat: coord.lat, lng: coord.lng }]);
      setLieuxChargement(false);
      let annuleGps = false;
      geocoderInverse(coord.lat, coord.lng)
        .then((l) => {
          if (!annuleGps) setResultatsRecherche([{ nom: `📍 ${coord.lat}, ${coord.lng} : ${[l.quartier, l.ville, l.pays].filter(Boolean).join(", ")}`, lat: coord.lat, lng: coord.lng }]);
        })
        .catch(() => {});
      return () => {
        annuleGps = true;
      };
    }
    const ressembleIpOuMac = /^[0-9a-f:.\-]+$/i.test(requete) && /\d/.test(requete);
    if (requete.length < 3 || ressembleIpOuMac) {
      setResultatsRecherche([]);
      setLieuxChargement(false);
      return;
    }
    setLieuxChargement(true);
    let annule = false;
    const minuteur = setTimeout(async () => {
      try {
        const lieux = await chercherLieux(requete);
        if (!annule) setResultatsRecherche(lieux);
      } catch (err) {
        if (!annule) setMessageRecherche("Lieux : recherche impossible, vérifie la connexion Internet.");
      } finally {
        if (!annule) setLieuxChargement(false);
      }
    }, 450);
    return () => {
      annule = true;
      clearTimeout(minuteur);
    };
  }, [requeteRecherche]); // eslint-disable-line react-hooks/exhaustive-deps

  // Entrée : ouvre le premier résultat (site/équipement en priorité, sinon premier lieu)
  const lancerRecherche = (e) => {
    e.preventDefault();
    if (resultatsInternes.length > 0) {
      choisirInterne(resultatsInternes[0]);
    } else if (resultatsRecherche.length > 0) {
      choisirLieu(resultatsRecherche[0]);
    }
  };

  const choisirLieu = (lieu) => {
    setLieuRecherche(lieu);
    setCibleVue({ lat: lieu.lat, lng: lieu.lng, zoom: 17 });
    setResultatsRecherche([]);
    setMessageRecherche("");
  };

  const effacerRecherche = () => {
    setRequeteRecherche("");
    setResultatsRecherche([]);
    setLieuxChargement(false);
    setMessageRecherche("");
    setLieuRecherche(null);
  };

  const copierCoordonnees = async (lat, lng) => {
    const ok = await copierTexte(`${lat}, ${lng}`);
    setMessageCopie(ok ? "Coordonnées copiées ✔" : "Copie impossible sur cet appareil");
    setTimeout(() => setMessageCopie(""), 2500);
  };

  useEffect(() => {
    if (!siteUrl || siteCentre.current || sites.length === 0) return;
    const cible = sites.find((x) => String(x.id) === siteUrl);
    if (!cible || !cible.latitude || !cible.longitude) return;
    siteCentre.current = true;
    setCibleVue({ lat: cible.latitude, lng: cible.longitude, zoom: 16 });
    setTimeout(() => refsMarqueurs.current[`site-${cible.id}`]?.openPopup(), 1200);
  }, [sites, siteUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Arrivée par « Voir la carte du pays » (sans site précis) : cadrage sur tous les sites du pays
  useEffect(() => {
    if (!paysUrl || siteUrl || siteCentre.current || sites.length === 0) return;
    const points = sites.filter((s) => s.latitude && s.longitude).map((s) => [s.latitude, s.longitude]);
    if (points.length === 0) return;
    siteCentre.current = true;
    if (points.length === 1) setCibleVue({ lat: points[0][0], lng: points[0][1], zoom: 14 });
    else setCibleVue({ bounds: points });
  }, [sites, paysUrl, siteUrl]);

  const alertesActives = alertes.filter((a) => !a.resolue);

  const alertesDuSite = (siteId) => alertesActives.filter((a) => a.site_id === siteId);

  // Fiche d'intervention (PDF) d'un site
  // jsPDF et qrcode ne sont chargés qu'au premier usage (ils alourdiraient sinon toute l'application)
  const ficheIntervention = () => import("../utils/ficheIntervention");
  const telechargerFiche = async (site) => {
    setMessageCopie("Préparation de la fiche d'intervention…");
    try {
      const { genererFicheIntervention } = await ficheIntervention();
      const { carteIncluse } = await genererFicheIntervention(site);
      setMessageCopie(carteIncluse ? "Fiche d'intervention téléchargée ✔" : "Fiche téléchargée ✔ (sans carte : fond de carte inaccessible)");
    } catch {
      setMessageCopie("La fiche n'a pas pu être générée. Réessaie dans un instant.");
    }
    setTimeout(() => setMessageCopie(""), 3500);
  };

  const alertesDeLEquipement = (equipementId) => alertesActives.filter((a) => a.equipement_id === equipementId);

  const positionsEquipements = calculerPositionsEquipements(sites, equipements);
  // Barre de zoom : vise le pays affiché (tous ses sites placés), pas seulement le centre de l'écran
  const cibleZoom = {
    nom: paysUrl || "tous les sites",
    points: sites.filter((s) => s.latitude != null && s.longitude != null).map((s) => [s.latitude, s.longitude]),
  };
  const villesDisponibles = [...new Set(sites.map((s) => s.ville).filter(Boolean))].sort();
  const sitesAffiches = sites.filter((site) => {
    const e = etatSites[site.id] || {};
    if (filtreVille && site.ville !== filtreVille) return false;
    if (filtreStatutSite === "probleme") return !!e.en_alerte;
    if (filtreStatutSite === "relies") return !!e.relie;
    if (filtreStatutSite === "isoles") return !e.relie;
    return true;
  });
  const equipementsFiltres = equipements.filter((eq) => {
  if (filtreType && eq.type_id !== parseInt(filtreType)) return false;
  if (filtreSite && eq.site_id !== parseInt(filtreSite)) return false;
  if (filtreStatut && etatEquipement(eq) !== filtreStatut) return false;
  if (filtreManageable === "oui" && eq.manageable !== true) return false;
  if (filtreManageable === "non" && eq.manageable !== false) return false;
  return true;
});

  const libelleDuType = (typeId) => {
    const t = types.find((ty) => ty.id === typeId);
    return t ? t.libelle : "";
  };
  
  const iconeDuType = (typeId) => {
    const t = types.find((ty) => ty.id === typeId);
    return t ? t.icone : null;
  };
const lancerPing = async (equipement) => {
  setPingEnCours(equipement.id);
  try {
    const res = await api.post(`/api/equipements/${equipement.id}/ping`, {}, { headers });
    setResultatPing({ ...resultatPing, [equipement.id]: res.data });
  } catch (err) {
    setErreur("Erreur lors du ping.");
  } finally {
    setPingEnCours(null);
  }
};
  const resoudreAlerte = async (alerteId) => {
    try {
      await api.put(`/api/alertes/${alerteId}/resoudre`, {}, { headers });
      chargerDonnees();
    } catch (err) {
      setErreur("Erreur lors de la résolution de l'alerte.");
    }
  };

  // Clic sur la carte : déplace le point si le formulaire est ouvert, sinon propose de créer un site à cet endroit
  const handleMapClick = (latlng) => {
    const point = { lat: latlng.lat, lng: latlng.lng };
    if (afficherFormulaireSite) setPositionNouveauSite(point);
    else setPointPropose(point);
  };

  const creerSiteIci = () => {
    setPositionNouveauSite(pointPropose);
    setPointPropose(null);
    setAfficherFormulaireSite(true);
  };

  const ouvrirCreationSite = () => {
    setPositionNouveauSite(null);
    setAfficherFormulaireSite(true);
  };

  const fermerCreationSite = () => {
    setAfficherFormulaireSite(false);
    setPositionNouveauSite(null);
  };

  const ouvrirFormulaireEquipement = (site) => {
    setSiteSelectionne(site);
    setAfficherFormulaireEquipement(true);
  };

  const handleChangeEquipement = (e) => {
    const suite = { ...formEquipement, [e.target.name]: e.target.value };
    // Le mode de supervision suit le type choisi (PC : suivi sans alerte)
    if (e.target.name === "type_id") suite.mode_supervision = modeParDefaut(types.find((t) => String(t.id) === e.target.value)?.libelle);
    setFormEquipement(suite);
  };

  const handleSubmitEquipement = async (e) => {
    e.preventDefault();
    try {
      let typeIdFinal = formEquipement.type_id;

      if (typeIdFinal === "__nouveau__") {
        const typeRes = await api.post(
          "/api/type-equipements",
          { libelle: nouveauType, icone: "", est_type_inconnu: false },
          { headers }
        );
        typeIdFinal = typeRes.data.id;
      }

      await api.post(
        "/api/equipements",
        {
          ...nettoyerEquipement(formEquipement),
          snmp_communaute: (formEquipement.snmp_communaute || "").trim() || null,
          site_id: siteSelectionne.id,
          type_id: typeIdFinal ? parseInt(typeIdFinal) : null,
        },
        { headers }
      );

      setAfficherFormulaireEquipement(false);
      setFormEquipement({ nom: "", adresse_ip: "", adresse_mac: "", type_id: "", mode_supervision: "alerte", nom_hote: "" });
      setNouveauType("");
      setSiteSelectionne(null);
      chargerDonnees();
    } catch (err) {
      setErreur(messageApi(err, "Erreur lors de la création de l'équipement."));
    }
  };

  const supprimerEquipement = async (equipement) => {
    if (!window.confirm(`Supprimer l'équipement "${equipement.nom}" ?`)) return;
    try {
      await api.delete(`/api/equipements/${equipement.id}`, { headers });
      chargerDonnees();
    } catch (err) {
      setErreur("Erreur lors de la suppression.");
    }
  };

  const voirHistorique = async (equipement) => {
    try {
      const res = await api.get(`/api/equipements/${equipement.id}/historique`, { headers });
      setHistoriqueEquipement(res.data);
      setEquipementSelectionne(equipement);
      setAfficherHistorique(true);
    } catch (err) {
      setErreur("Erreur lors du chargement de l'historique.");
    }
  };

  const supprimerSite = async (site) => {
    const nbEquipements = equipements.filter((eq) => eq.site_id === site.id).length;
    const detail = nbEquipements ? `\n\nSes ${nbEquipements} équipement(s) et leurs liaisons seront aussi supprimés.` : "";
    if (!window.confirm(`Supprimer définitivement le site "${site.nom}" ?${detail}`)) return;
    try {
      await api.delete(`/api/sites/${site.id}`, { headers });
      chargerDonnees();
    } catch (err) {
      setErreur(err.response?.data?.detail || "Erreur lors de la suppression du site.");
    }
  };

  const demanderSuppressionSite = async (site) => {
    const motif = window.prompt(
      `Demander la suppression du site "${site.nom}" ?\nUn administrateur devra la valider.\n\nMotif (facultatif) :`,
      ""
    );
    if (motif === null) return;
    try {
      await api.post(`/api/sites/${site.id}/demande-suppression`, { motif }, { headers });
      chargerDonnees();
    } catch (err) {
      setErreur(err.response?.data?.detail || "Erreur lors de la demande de suppression.");
    }
  };

  const annulerDemandeSuppressionSite = async (site) => {
    const question = estAdmin ? `Refuser la suppression du site "${site.nom}" ?` : "Retirer votre demande de suppression ?";
    if (!window.confirm(question)) return;
    try {
      await api.delete(`/api/sites/${site.id}/demande-suppression`, { headers });
      chargerDonnees();
    } catch (err) {
      setErreur(err.response?.data?.detail || "Erreur lors de l'annulation de la demande.");
    }
  };

  const ouvrirModifSite = (site) => {
    setSiteEnModification(site);
    setFormModifSite({ nom: site.nom, pays: site.pays, ville: site.ville, quartier: site.quartier || "", rue: site.rue || "", repere: site.repere || "" });
    setAfficherModifSite(true);
  };

  const handleChangeModifSite = (e) => {
    setFormModifSite({ ...formModifSite, [e.target.name]: e.target.value });
  };

  const handleSubmitModifSite = async (e) => {
    e.preventDefault();
    try {
      const { quartier, ville, pays, rue } = formModifSite;
      // rue inconnue d'OpenStreetMap : on retombe sur la position du quartier
      const position = await geocoderAdresse(quartier, ville, pays, rue).catch(() => (rue ? geocoderAdresse(quartier, ville, pays) : Promise.reject()));
      await api.put(
        `/api/sites/${siteEnModification.id}`,
        { ...formModifSite, latitude: position.lat, longitude: position.lng },
        { headers }
      );
      setAfficherModifSite(false);
      setSiteEnModification(null);
      chargerDonnees();
    } catch (err) {
      setErreur("Adresse introuvable : vérifie le quartier/ville/pays saisis.");
    }
  };

  const ouvrirModifEquipement = (equipement) => {
    setEquipementEnModification(equipement);
    setFormModifEquipement({
      nom: equipement.nom,
      adresse_ip: equipement.adresse_ip || "",
      adresse_mac: equipement.adresse_mac || "",
      type_id: equipement.type_id || "",
      priorite: equipement.priorite || "normale",
      portee_wifi_metres: equipement.portee_wifi_metres || "",
      mode_supervision: equipement.mode_supervision || "alerte",
      nom_hote: equipement.nom_hote || "",
      source_arp: !!equipement.source_arp,
      snmp_communaute: "",
    });
    setAfficherModifEquipement(true);
  };

  const handleChangeModifEquipement = (e) => {
    setFormModifEquipement({ ...formModifEquipement, [e.target.name]: e.target.value });
  };

  const handleSubmitModifEquipement = async (e) => {
    e.preventDefault();
    try {
      await api.put(
        `/api/equipements/${equipementEnModification.id}`,
        {
          ...nettoyerEquipement(formModifEquipement),
          type_id: formModifEquipement.type_id ? parseInt(formModifEquipement.type_id) : null,
          // communauté SNMP : nouvelle valeur, "" pour retirer la source ARP, null pour garder l'actuelle
          snmp_communaute: formModifEquipement.source_arp
            ? (formModifEquipement.snmp_communaute || "").trim() || null
            : equipementEnModification.source_arp ? "" : null,
        },
        { headers }
      );
      setAfficherModifEquipement(false);
      setEquipementEnModification(null);
      chargerDonnees();
    } catch (err) {
      setErreur(messageApi(err, "Erreur lors de la modification de l'équipement."));
    }
  };

  const handleChangeLiaison = (e) => {
    setFormLiaison({ ...formLiaison, [e.target.name]: e.target.value });
  };
  const handleSubmitLiaison = async (e) => {
    e.preventDefault();
    try {
      await api.post(
        "/api/liaisons/",
        {
          equipement_source_id: parseInt(formLiaison.equipement_source_id),
          equipement_destination_id: parseInt(formLiaison.equipement_destination_id),
          type_liaison: formLiaison.type_liaison || null,
          interface_source: formLiaison.interface_source || null,
          interface_destination: formLiaison.interface_destination || null,
          debit: formLiaison.debit || null,
          sous_reseau: formLiaison.sous_reseau || null,
          description: formLiaison.description || null,
        },
        { headers }
      );
      setAfficherFormulaireLiaison(false);
      setFormLiaison({ equipement_source_id: "", equipement_destination_id: "", type_liaison: "", interface_source: "", interface_destination: "", debit: "", sous_reseau: "", description: "" });
      chargerDonnees();
    } catch (err) {
      const detail = err?.response?.data?.detail;
      setErreur(typeof detail === "string" ? detail : "Erreur lors de la création de la liaison.");
    }
  };

  const supprimerLiaison = async (liaison) => {
    if (!window.confirm("Supprimer cette liaison ?")) return;
    try {
      await api.delete(`/api/liaisons/${liaison.id}`, { headers });
      chargerDonnees();
    } catch (err) {
      setErreur("Erreur lors de la suppression de la liaison.");
    }
  };

  const resultatsInternes = rechercherLocal(requeteRecherche, sites, equipements);
  const centreDefaut = [4.0511, 9.7679];

  return (
    <div ref={conteneurRef} style={{ height: hauteurCarte ?? "100vh", width: "100%", position: "relative" }}>
      <style>{`
        .anneau-pulsation {
          position: absolute;
          top: 50%;
          left: 50%;
          border-radius: 50%;
          border-style: solid;
          animation: pulsation-onde 1.5s ease-out infinite;
          pointer-events: none;
        }
        @keyframes pulsation-onde {
          0% { transform: scale(1); opacity: 0.8; }
          100% { transform: scale(2.8); opacity: 0; }
        }
          .carte-amelioree {
  filter: contrast(1.1) saturate(1.2) brightness(1.02);
}
      `}</style>
      {/* Barre d'outils : colonne d'icônes compacte (nom au survol) pour laisser la carte visible */}
      <nav className="nm-outils" aria-label="Outils de la carte">
        {paysUrl && (
          <button className="nm-outil" data-libelle="Retour à la carte du monde" aria-label="Retour à la carte du monde" onClick={() => navigate("/carte")}>
            <Icone nom="monde" taille={20} />
          </button>
        )}
        <button className="nm-outil" data-libelle="Topologie générale" aria-label="Topologie générale" onClick={() => navigate("/topologie?general=1")}>
          <Icone nom="topologie" taille={20} />
        </button>
        <span className="nm-outils-sep" />
        <button
          className={`nm-outil vert${afficherFormulaireSite ? " actif" : ""}`}
          data-libelle={afficherFormulaireSite ? "Annuler le nouveau site" : "Nouveau site"}
          aria-label={afficherFormulaireSite ? "Annuler le nouveau site" : "Nouveau site"}
          onClick={afficherFormulaireSite ? fermerCreationSite : ouvrirCreationSite}
        >
          <Icone nom={afficherFormulaireSite ? "fermer" : "ajoutLieu"} taille={20} />
        </button>
        <button className={`nm-outil${afficherFormulaireLiaison ? " actif" : ""}`} data-libelle="Nouvelle liaison" aria-label="Nouvelle liaison" onClick={() => setAfficherFormulaireLiaison(true)}>
          <Icone nom="lien" taille={20} />
        </button>
        <button className={`nm-outil${afficherFormulaireScan ? " actif" : ""}`} data-libelle="Scanner un équipement (SNMP)" aria-label="Scanner un équipement (SNMP)" onClick={() => setAfficherFormulaireScan(true)}>
          <Icone nom="radar" taille={20} />
        </button>
        <button className={`nm-outil${afficherFiltres ? " actif" : ""}`} data-libelle="Filtres" aria-label="Filtres" onClick={() => setAfficherFiltres(true)}>
          <Icone nom="filtre" taille={20} />
        </button>
        <span className="nm-outils-sep" />
        <button
          className={`nm-outil${pleinEcran ? " actif" : ""}`}
          data-libelle={pleinEcran ? "Quitter le plein écran" : "Plein écran"}
          aria-label={pleinEcran ? "Quitter le plein écran" : "Plein écran"}
          onClick={basculerPleinEcran}
        >
          <Icone nom={pleinEcran ? "reduire" : "agrandir"} taille={20} />
        </button>
      </nav>

      {erreur && (
        <p
          onClick={() => setErreur("")}
          title="Cliquer pour fermer"
          style={{ color: "#c0392b", background: "white", padding: "8px 14px", borderRadius: "8px", boxShadow: "0 2px 6px rgba(0,0,0,0.3)", position: "absolute", zIndex: 1100, bottom: 70, left: "50%", transform: "translateX(-50%)", cursor: "pointer", fontSize: "13px" }}
        >
          {erreur}
        </p>
      )}
      {alertesActives.length > 0 && (
        <button
          onClick={() => setAfficherAlertes(true)}
          style={{
            position: "absolute",
            top: 10,
            right: 20,
            zIndex: 1000,
            background: "#e74c3c",
            color: "white",
            border: "none",
            borderRadius: "20px",
            padding: "8px 16px",
            fontWeight: "bold",
            boxShadow: "0 2px 6px rgba(0,0,0,0.3)",
          }}
        >
          🔔 {alertesActives.length} alerte{alertesActives.length > 1 ? "s" : ""} active{alertesActives.length > 1 ? "s" : ""}
        </button>
      )}

      {afficherAlertes && (
        <div style={panneauStyle}>
          <h3>Alertes actives</h3>
          {alertesActives.length === 0 && <p style={{ fontSize: "13px" }}>Aucune alerte active.</p>}
          <ul style={{ paddingLeft: "0", listStyle: "none", fontSize: "13px", maxHeight: "300px", overflowY: "auto" }}>
            {alertesActives.map((a) => {
              const site = sites.find((s) => s.id === a.site_id);
              const equipement = equipements.find((e) => e.id === a.equipement_id);
              return (
                <li key={a.id} style={{ marginBottom: "10px", borderLeft: "3px solid #e74c3c", paddingLeft: "8px" }}>
                  <strong>{a.gravite}</strong> : {a.message}
                  <br />
                  <span style={{ color: "#777" }}>
                    {equipement ? `Équipement : ${equipement.nom}` : site ? `Site : ${site.nom}` : ""}
                  </span>
                  <br />
                  <span style={{ fontSize: "12px", color: "#888" }}>
                    {descriptionServeur(a)}
                  </span>
                  <br />
                  <span style={{ color: "#777" }}>{new Date(a.date_creation).toLocaleString()}</span>
                  <br />
                  <button onClick={() => resoudreAlerte(a.id)} style={{ marginTop: "4px" }}>
                    Marquer comme résolue
                  </button>
                </li>
              );
            })}
          </ul>
          <button onClick={() => setAfficherAlertes(false)} style={boutonStyle}>Fermer</button>
        </div>
      )}
      {afficherFiltres && (
        <div style={{ ...panneauStyle, width: 340, maxHeight: "calc(100% - 40px)", display: "flex", flexDirection: "column", padding: 18 }} className="nm-filtres">
          <div className="nm-filtres-entete">
            <h3>Filtres</h3>
            <button className="nm-fermer" onClick={() => setAfficherFiltres(false)} title="Fermer">
              <Icone nom="fermer" taille={18} />
            </button>
          </div>
          <select value={filtreVille} onChange={(e) => setFiltreVille(e.target.value)}>
            <option value="">Toutes les villes</option>
            {villesDisponibles.map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
          <select value={filtreStatutSite} onChange={(e) => setFiltreStatutSite(e.target.value)}>
            <option value="">Tous les sites</option>
            <option value="probleme">Sites à problème</option>
            <option value="relies">Sites reliés entre eux</option>
            <option value="isoles">Sites non connectés</option>
          </select>
          <div className="nm-filtres-titre">
            <span>{sitesAffiches.length} site(s) sur {sites.length}</span>
            {(filtreVille || filtreStatutSite) && (
              <button onClick={() => { setFiltreVille(""); setFiltreStatutSite(""); }}>Réinitialiser</button>
            )}
          </div>

          {/* Sites retenus : à problème en rouge et en tête ; Position zoome sur le site et ouvre sa fiche */}
          <div className="nm-liste-sites">
            {sitesAffiches.length === 0 && <p className="nm-vide">Aucun site ne correspond à ces filtres.</p>}
            {trierProblemesEnTete(sitesAffiches, etatSites).map((site) => {
              const e = etatSites[site.id] || {};
              return (
                <div key={site.id} className={`nm-site${e.en_alerte ? " alerte" : ""}`}>
                  <div className="nm-site-nom">{site.nom}</div>
                  {e.en_alerte && <span className="nm-site-badge">{libelleProbleme(e)}</span>}
                  <div className="nm-site-lieu">{[site.rue, site.quartier, site.ville].filter(Boolean).join(" · ")}</div>
                  <div className="nm-site-actions">
                    <button
                      className="principal"
                      disabled={site.latitude == null || site.longitude == null}
                      title={site.latitude == null ? "Ce site n'a pas de coordonnées" : "Zoomer sur le site et ouvrir sa fiche"}
                      onClick={() => {
                        setCibleVue({ lat: site.latitude, lng: site.longitude, zoom: 17 });
                        setTimeout(() => refsMarqueurs.current[`site-${site.id}`]?.openPopup(), 1300);
                      }}
                    >
                      <Icone nom="localisation" taille={14} /> Position
                    </button>
                    <button onClick={() => navigate(`/topologie?site=${site.id}`)}>
                      <Icone nom="topologie" taille={14} /> Topologie
                    </button>
                    <button onClick={() => telechargerFiche(site)} title="Fiche d'intervention (PDF)">
                      <Icone nom="journal" taille={14} /> Fiche
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {afficherFormulaireScan && (
        <ScanSnmp sites={sites} siteParDefaut={siteSelectionne?.id} onFermer={() => setAfficherFormulaireScan(false)} onEnregistre={() => chargerDonnees()} />
      )}
      {afficherFormulaireLiaison && (
        <div style={{ ...panneauStyle, maxHeight: "85vh", overflowY: "auto" }}>
          <h3>Nouvelle liaison</h3>
          <p style={{ fontSize: "12px", color: "#555" }}>
            Choisis les deux équipements précis reliés par cette liaison.
          </p>
          <form onSubmit={handleSubmitLiaison}>
            <select name="equipement_source_id" value={formLiaison.equipement_source_id} onChange={handleChangeLiaison} required style={inputStyle}>
              <option value="">Équipement source…</option>
              {equipements.map((eq) => {
                const site = tousLesSites.find((s) => s.id === eq.site_id);
                return (
                  <option key={eq.id} value={eq.id}>
                    {eq.nom} ({site ? (paysUrl && !memePays(site.pays, paysUrl) ? `${site.nom}, ${site.pays}` : site.nom) : "sans site"})
                  </option>
                );
              })}
            </select>
            <select name="equipement_destination_id" value={formLiaison.equipement_destination_id} onChange={handleChangeLiaison} required style={inputStyle}>
              <option value="">Équipement destination…</option>
              {equipements.map((eq) => {
                const site = tousLesSites.find((s) => s.id === eq.site_id);
                return (
                  <option key={eq.id} value={eq.id}>
                    {eq.nom} ({site ? (paysUrl && !memePays(site.pays, paysUrl) ? `${site.nom}, ${site.pays}` : site.nom) : "sans site"})
                  </option>
                );
              })}
            </select>
            <select name="type_liaison" value={formLiaison.type_liaison} onChange={handleChangeLiaison} required style={inputStyle}>
              <option value="">Type de connexion…</option>
              {["filaire", "sans_fil"].map((cat) => (
                <optgroup key={cat} label={LIBELLE_CATEGORIE[cat]}>
                  {Object.entries(TYPES_LIAISON)
                    .filter(([, t]) => t.categorie === cat)
                    .map(([cle, t]) => (
                      <option key={cle} value={cle}>
                        {t.label}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <input name="interface_source" placeholder="Interface source (ex: e0/0)" value={formLiaison.interface_source} onChange={handleChangeLiaison} style={inputStyle} />
            <input name="interface_destination" placeholder="Interface destination (ex: e0/1)" value={formLiaison.interface_destination} onChange={handleChangeLiaison} style={inputStyle} />
            <input name="debit" placeholder="Débit (ex: 1 Gbit/s), optionnel" value={formLiaison.debit} onChange={handleChangeLiaison} style={inputStyle} />
            <input name="sous_reseau" placeholder="Sous-réseau (ex: 10.0.0.0/30), optionnel" value={formLiaison.sous_reseau} onChange={handleChangeLiaison} style={inputStyle} />
            <input name="description" placeholder="Description (optionnel)" value={formLiaison.description} onChange={handleChangeLiaison} style={inputStyle} />
            <button type="submit" style={boutonStyle}>Créer la liaison</button>
            <button type="button" onClick={() => setAfficherFormulaireLiaison(false)} style={boutonStyle}>Annuler</button>
          </form>
        </div>
      )}

      {afficherFormulaireSite && (
        <div style={{ ...panneauStyle, maxHeight: "85vh", overflowY: "auto", width: 340 }}>
          <FormulaireSite
            position={positionNouveauSite}
            paysParDefaut={paysUrl || ""}
            onCree={() => {
              fermerCreationSite();
              chargerDonnees();
            }}
            onAnnuler={fermerCreationSite}
          />
        </div>
      )}

      {afficherFormulaireEquipement && (
        <div style={panneauStyle}>
          <h3>Nouvel équipement</h3>
          <p style={{ fontSize: "12px", color: "#555" }}>Site : {siteSelectionne?.nom}</p>
          <form onSubmit={handleSubmitEquipement}>
            <input name="nom" placeholder="Nom de l'équipement" value={formEquipement.nom} onChange={handleChangeEquipement} required style={inputStyle} />
            <input name="adresse_ip" placeholder="Adresse IP (le statut est déterminé par ping)" value={formEquipement.adresse_ip} onChange={handleChangeEquipement} style={inputStyle} />
            <input name="adresse_mac" placeholder="Adresse MAC (optionnel)" value={formEquipement.adresse_mac} onChange={handleChangeEquipement} style={inputStyle} />
            <input name="nom_hote" placeholder="Nom d'hôte DNS (facultatif, ex. PC-COMPTA-01)" title="Pour un équipement en DHCP : son adresse IP est relue dans le DNS à chaque vérification." value={formEquipement.nom_hote || ""} onChange={handleChangeEquipement} style={inputStyle} />
            <input name="snmp_communaute" placeholder="Communauté SNMP (facultatif : source ARP)" title="Routeur, pare-feu ou switch L3 dont la table ARP donne la MAC des appareils du site (SNMP en lecture seule)." value={formEquipement.snmp_communaute || ""} onChange={handleChangeEquipement} autoComplete="off" style={inputStyle} />
            <select name="mode_supervision" value={formEquipement.mode_supervision || "alerte"} onChange={handleChangeEquipement} style={inputStyle} title={MODES_SUPERVISION[formEquipement.mode_supervision || "alerte"].aide}>
              {Object.entries(MODES_SUPERVISION).map(([cle, m]) => (
                <option key={cle} value={cle}>{m.libelle}</option>
              ))}
            </select>
            <select name="type_id" value={formEquipement.type_id} onChange={handleChangeEquipement} style={inputStyle}>
              <option value="">Type d'équipement…</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>{t.libelle}</option>
              ))}
              <option value="__nouveau__">+ Nouveau type...</option>
            </select>
            {formEquipement.type_id === "__nouveau__" && (
              <input
                placeholder="Nom du nouveau type (ex: Switch)"
                value={nouveauType}
                onChange={(e) => setNouveauType(e.target.value)}
                style={inputStyle}
              />
            )}
            <select name="priorite" value={formEquipement.priorite || "normale"} onChange={handleChangeEquipement} style={inputStyle}>
              <option value="basse">Priorité basse</option>
              <option value="normale">Priorité normale</option>
              <option value="haute">Priorité haute</option>
              <option value="critique">Priorité critique</option>
            </select>
            <input name="portee_wifi_metres" type="number" placeholder="Portée Wi-Fi en mètres (optionnel)" value={formEquipement.portee_wifi_metres || ""} onChange={handleChangeEquipement} style={inputStyle} />
           <button type="submit" style={boutonStyle}>Créer l'équipement</button>
<button type="button" onClick={() => setAfficherFormulaireEquipement(false)} style={boutonStyle}>Annuler</button>
</form>
</div>
)}


      {afficherHistorique && (
        <div style={panneauStyle}>
          <h3>Historique : {equipementSelectionne?.nom}</h3>
          {historiqueEquipement.length === 0 && <p style={{ fontSize: "13px" }}>Aucun changement enregistré.</p>}
          <ul style={{ paddingLeft: "16px", fontSize: "13px", maxHeight: "300px", overflowY: "auto" }}>
            {historiqueEquipement.map((h) => (
              <li key={h.id} style={{ marginBottom: "8px" }}>
                {h.ancien_statut} → {h.nouveau_statut}
                <br />
                <span style={{ color: "#777" }}>{new Date(h.date_changement).toLocaleString()}</span>
              </li>
            ))}
          </ul>
          <button onClick={() => setAfficherHistorique(false)} style={boutonStyle}>Fermer</button>
        </div>
      )}

      {afficherModifSite && (
        <div style={panneauStyle}>
          <h3>Modifier le site</h3>
          <p style={{ fontSize: "12px", color: "#555" }}>
            La position sera recalculée automatiquement selon le quartier/ville/pays.
          </p>
          <form onSubmit={handleSubmitModifSite}>
            <input name="nom" placeholder="Nom du site" value={formModifSite.nom} onChange={handleChangeModifSite} required style={inputStyle} />
            <input name="pays" placeholder="Pays" value={formModifSite.pays} onChange={handleChangeModifSite} required style={inputStyle} />
            <input name="ville" placeholder="Ville" value={formModifSite.ville} onChange={handleChangeModifSite} required style={inputStyle} />
            <input name="quartier" placeholder="Quartier (optionnel)" value={formModifSite.quartier} onChange={handleChangeModifSite} style={inputStyle} />
            <input name="rue" placeholder="Rue (optionnel)" value={formModifSite.rue} onChange={handleChangeModifSite} style={inputStyle} />
            <input name="repere" placeholder="Repère à proximité (optionnel)" value={formModifSite.repere} onChange={handleChangeModifSite} style={inputStyle} />
            <button type="submit" style={boutonStyle}>Enregistrer</button>
            <button type="button" onClick={() => setAfficherModifSite(false)} style={boutonStyle}>Annuler</button>
          </form>
        </div>
      )}

      {afficherModifEquipement && (
        <div style={panneauStyle}>
          <h3>Modifier l'équipement</h3>
          <form onSubmit={handleSubmitModifEquipement}>
            <input name="nom" placeholder="Nom de l'équipement" value={formModifEquipement.nom} onChange={handleChangeModifEquipement} required style={inputStyle} />
            <input name="adresse_ip" placeholder="Adresse IP (le statut est recalculé si elle change)" value={formModifEquipement.adresse_ip} onChange={handleChangeModifEquipement} style={inputStyle} />
            <input name="adresse_mac" placeholder="Adresse MAC (optionnel)" value={formModifEquipement.adresse_mac} onChange={handleChangeModifEquipement} style={inputStyle} />
            <input name="nom_hote" placeholder="Nom d'hôte DNS (facultatif, ex. PC-COMPTA-01)" title="Pour un équipement en DHCP : son adresse IP est relue dans le DNS à chaque vérification." value={formModifEquipement.nom_hote || ""} onChange={handleChangeModifEquipement} style={inputStyle} />
            <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, margin: "2px 0 6px" }}>
              <input type="checkbox" checked={!!formModifEquipement.source_arp} onChange={(e) => setFormModifEquipement({ ...formModifEquipement, source_arp: e.target.checked })} />
              Source ARP (SNMP)
            </label>
            {formModifEquipement.source_arp && (
              <input name="snmp_communaute" placeholder={equipementEnModification?.source_arp ? "Communauté SNMP (vide = garder l'actuelle)" : "Communauté SNMP en lecture seule"} required={!equipementEnModification?.source_arp} value={formModifEquipement.snmp_communaute || ""} onChange={handleChangeModifEquipement} autoComplete="off" style={inputStyle} />
            )}
            <select name="mode_supervision" value={formModifEquipement.mode_supervision || "alerte"} onChange={handleChangeModifEquipement} style={inputStyle} title={MODES_SUPERVISION[formModifEquipement.mode_supervision || "alerte"].aide}>
              {Object.entries(MODES_SUPERVISION).map(([cle, m]) => (
                <option key={cle} value={cle}>{m.libelle}</option>
              ))}
            </select>
            <select name="type_id" value={formModifEquipement.type_id} onChange={handleChangeModifEquipement} style={inputStyle}>
              <option value="">Type d'équipement…</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>{t.libelle}</option>
              ))}
            </select>
            <select name="priorite" value={formModifEquipement.priorite || "normale"} onChange={handleChangeModifEquipement} style={inputStyle}>
              <option value="basse">Priorité basse</option>
              <option value="normale">Priorité normale</option>
              <option value="haute">Priorité haute</option>
              <option value="critique">Priorité critique</option>
            </select>
                        <input name="portee_wifi_metres" type="number" placeholder="Portée Wi-Fi en mètres (optionnel)" value={formModifEquipement.portee_wifi_metres || ""} onChange={handleChangeModifEquipement} style={inputStyle} />
            <button type="submit" style={boutonStyle}>Enregistrer</button>
            <button type="button" onClick={() => setAfficherModifEquipement(false)} style={boutonStyle}>Annuler</button>
          </form>
        </div>
      )}

      <div
        style={{
          position: "absolute",
          top: 10,
          left: 68,
          right: 340,
          maxWidth: "760px",
          zIndex: 1100,
        }}
      >
        <form onSubmit={lancerRecherche} style={{ display: "flex", gap: "6px", alignItems: "center" }}>
          {paysUrl && <span className="nm-pays" style={{ position: "static" }}>{paysUrl}</span>}
          <input
            value={requeteRecherche}
            onChange={(e) => {
              setRequeteRecherche(e.target.value);
              setMessageRecherche("");
            }}
            placeholder="🔎 Nom, IP, MAC, site, ville, pays, ou un lieu (restaurant, entreprise...)"
            style={{
              flex: 1,
              minWidth: 0,
              padding: "8px 14px",
              borderRadius: "20px",
              border: "none",
              boxShadow: "0 2px 6px rgba(0,0,0,0.3)",
              fontSize: "13px",
            }}
          />
          {(lieuRecherche || resultatsRecherche.length > 0 || requeteRecherche) && (
            <button
              type="button"
              onClick={effacerRecherche}
              title="Effacer la recherche"
              style={{
                background: "white",
                border: "none",
                borderRadius: "20px",
                padding: "8px 12px",
                boxShadow: "0 2px 6px rgba(0,0,0,0.3)",
              }}
            >
              ✕
            </button>
          )}
        </form>
        {messageRecherche && (
          <div style={{ marginTop: "6px", background: "white", padding: "8px 12px", borderRadius: "8px", fontSize: "12px", boxShadow: "0 2px 6px rgba(0,0,0,0.3)" }}>
            {messageRecherche}
          </div>
        )}
        {requeteRecherche.trim() && (resultatsInternes.length > 0 || resultatsRecherche.length > 0 || lieuxChargement) && (
          <div style={{ marginTop: "6px", background: "white", borderRadius: "8px", boxShadow: "0 2px 6px rgba(0,0,0,0.3)", maxHeight: "340px", overflowY: "auto" }}>
            {resultatsInternes.length > 0 && (
              <>
                <div style={{ padding: "6px 12px 2px", fontSize: "11px", fontWeight: "bold", color: "#888" }}>SITES / ÉQUIPEMENTS</div>
                <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {resultatsInternes.map((res) => (
                    <li
                      key={`${res.genre}-${res.id}`}
                      onClick={() => choisirInterne(res)}
                      style={{ padding: "8px 12px", fontSize: "12px", cursor: "pointer", borderBottom: "1px solid #eee" }}
                    >
                      {res.genre === "site" ? "🏢" : "🖧"} <strong>{res.titre}</strong>
                      {res.detail && <span style={{ color: "#777" }}> : {res.detail}</span>}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {(resultatsRecherche.length > 0 || lieuxChargement) && (
              <>
                <div style={{ padding: "6px 12px 2px", fontSize: "11px", fontWeight: "bold", color: "#888", borderTop: resultatsInternes.length > 0 ? "1px solid #eee" : "none" }}>
                  LIEUX {lieuxChargement && "(recherche...)"}
                </div>
                <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {resultatsRecherche.map((lieu, i) => (
                    <li
                      key={i}
                      onClick={() => choisirLieu(lieu)}
                      style={{ padding: "8px 12px", fontSize: "12px", cursor: "pointer", borderBottom: "1px solid #eee" }}
                    >
                      📍 {lieu.nom}
                    </li>
                  ))}
                  {!lieuxChargement && resultatsRecherche.length === 0 && (
                    <li style={{ padding: "8px 12px", fontSize: "12px", color: "#999" }}>Aucun lieu trouvé.</li>
                  )}
                </ul>
              </>
            )}
          </div>
        )}
      </div>

      {messageCopie && (
        <div
          style={{
            position: "absolute",
            bottom: 76, // au-dessus de la barre de niveaux de zoom
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1100,
            background: "#2c3e50",
            color: "white",
            padding: "8px 16px",
            borderRadius: "20px",
            fontSize: "13px",
            boxShadow: "0 2px 6px rgba(0,0,0,0.3)",
          }}
        >
          {messageCopie}
        </div>
      )}

      <LegendeLiaisons style={{ right: 12, bottom: 96 }} />
      <NiveauxZoom carte={carte} cible={cibleZoom} className="nz-bas-centre" />

      <div ref={mapWrapperRef} style={{ height: "100%", width: "100%" }}>
      <MapContainer ref={setCarte} center={centreDefaut} zoom={12} maxZoom={19} zoomControl={false} style={{ height: "100%", width: "100%" }}>
        <MemoireFondCarte cle={CLE_FOND} />
        <LayersControl position="bottomright">
          <LayersControl.BaseLayer checked={fond !== "Satellite"} name="Plan (rues, quartiers, commerces)">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxZoom={19}
              className="carte-amelioree"
            />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer checked={fond === "Satellite"} name="Satellite">
            <TileLayer
              attribution="Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              maxNativeZoom={18}
              maxZoom={19}
            />
          </LayersControl.BaseLayer>
        </LayersControl>
        <SelecteurPosition onSelect={handleMapClick} />
        {afficherFormulaireSite && positionNouveauSite && (
          <Marker position={[positionNouveauSite.lat, positionNouveauSite.lng]} icon={creerIconeRecherche()} />
        )}
        {pointPropose && !afficherFormulaireSite && (
          <Popup position={[pointPropose.lat, pointPropose.lng]} eventHandlers={{ remove: () => setPointPropose(null) }}>
            <div style={{ display: "grid", gap: 8, minWidth: 180 }}>
              <span style={{ fontSize: 12, color: "#64748b" }}>
                {pointPropose.lat.toFixed(5)}, {pointPropose.lng.toFixed(5)}
              </span>
              <button onClick={creerSiteIci} style={{ ...boutonOutil("#16a34a"), boxShadow: "none" }}>
                📍 Créer un site ici
              </button>
            </div>
          </Popup>
        )}
        <TraqueurZoom onZoomChange={setZoomActuel} />
        <ControleurVue cible={cibleVue} />
        <ControleurTaille dep={hauteurCarte} />
        <ZoomControl position="bottomleft" />

        {lieuRecherche && (
          <Marker position={[lieuRecherche.lat, lieuRecherche.lng]} icon={creerIconeRecherche()}>
            <Popup>
              <strong>Lieu recherché</strong>
              <br />
              <span style={{ fontSize: "12px" }}>{lieuRecherche.nom}</span>
              <br />
              <span style={{ fontSize: "12px", color: "#555" }}>
                📍 {lieuRecherche.lat.toFixed(5)}, {lieuRecherche.lng.toFixed(5)}
              </span>
              <br />
              <a
                href={lienItineraire(lieuRecherche.lat, lieuRecherche.lng)}
                target="_blank"
                rel="noreferrer"
                style={{ display: "inline-block", marginTop: "6px", marginRight: "6px", padding: "4px 8px", background: "#2980b9", color: "white", borderRadius: "4px", textDecoration: "none", fontSize: "12px" }}
              >
                🧭 Itinéraire
              </a>
              <button onClick={() => copierCoordonnees(lieuRecherche.lat, lieuRecherche.lng)} style={{ marginTop: "6px" }}>
                📋 Copier
              </button>
            </Popup>
          </Marker>
        )}

        {sitesAffiches
          .filter((site) => site.latitude && site.longitude)
          .map((site) => {
            const alertesSite = alertesDuSite(site.id);
            return (
              <Marker
                key={`site-${site.id}`}
                ref={(m) => { if (m) refsMarqueurs.current[`site-${site.id}`] = m; }}
                position={[site.latitude, site.longitude]}
                icon={filtreStatutSite === "probleme" ? creerIconeSiteProbleme(alertesSite) : creerIconeSite(alertesSite, etatSites[site.id]?.nb_hors_service > 0)}
              >
                <Popup>
                  <strong>{site.nom}</strong>
                  <br />
                  {site.rue ? `${site.rue}, ` : ""}
                  {site.quartier ? `${site.quartier}, ` : ""}
                  {site.ville}, {site.pays}
                  {alertesSite.length > 0 && (
                    <>
                      <br />
                      <span style={{ color: "#e74c3c", fontWeight: "bold" }}>
                        ⚠ {alertesSite.length} alerte{alertesSite.length > 1 ? "s" : ""} active{alertesSite.length > 1 ? "s" : ""}
                      </span>
                    </>
                  )}
                  {etatSites[site.id]?.nb_hors_service > 0 && (
                    <>
                      <br />
                      <span style={{ color: "#e74c3c", fontWeight: "bold" }}>
                        ⛔ {etatSites[site.id].nb_hors_service} équipement(s) indisponible(s)
                      </span>
                    </>
                  )}
                  <br />
                  <span style={{ fontSize: "12px", color: "#555" }}>
                    📍 {Number(site.latitude).toFixed(5)}, {Number(site.longitude).toFixed(5)}
                  </span>
                  <br />
                  <a
                    href={lienItineraire(site.latitude, site.longitude)}
                    target="_blank"
                    rel="noreferrer"
                    style={{ display: "inline-block", marginTop: "6px", marginRight: "6px", padding: "4px 8px", background: "#2980b9", color: "white", borderRadius: "4px", textDecoration: "none", fontSize: "12px" }}
                  >
                    🧭 Itinéraire
                  </a>
                  <button onClick={() => copierCoordonnees(site.latitude, site.longitude)} style={{ marginTop: "6px" }}>
                    📋 Copier
                  </button>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                    <button onClick={() => telechargerFiche(site)} title="PDF : adresse, repère, lien et QR code d'itinéraire, carte de situation, état des équipements">
                      📄 Fiche d'intervention
                    </button>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4, marginTop: 8 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: "#64748b", marginRight: 2 }}>Zoom :</span>
                    {NIVEAUX_ZOOM.map((n) => (
                      <button
                        key={n.id}
                        title={n.detail}
                        onClick={() => setCibleVue({ lat: site.latitude, lng: site.longitude, zoom: n.zoom })}
                        style={{ padding: "2px 8px", fontSize: 12 }}
                      >
                        {n.libelle}
                      </button>
                    ))}
                  </div>
                  <button onClick={() => navigate(`/topologie?site=${site.id}`)} style={{ marginTop: "8px", marginRight: "6px" }}>
                    📊 Voir la topologie
                  </button>
                  <button onClick={() => ouvrirFormulaireEquipement(site)} style={{ marginTop: "8px", marginRight: "6px" }}>
                    + Ajouter un équipement
                  </button>
                  <button onClick={() => ouvrirModifSite(site)} style={{ marginTop: "8px", marginRight: "6px" }}>
                    Modifier
                  </button>
                  {site.suppression_demandee_le ? (
                    <div style={{ marginTop: 8, padding: "6px 8px", background: "#fff7ed", border: "1px solid #fdba74", borderRadius: 4, fontSize: 12, color: "#9a3412" }}>
                      <strong>Suppression demandée</strong> par {site.suppression_demandee_par}
                      {site.suppression_motif && <div>Motif : {site.suppression_motif}</div>}
                      {!estAdmin && <div>En attente de validation par un administrateur.</div>}
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                        {estAdmin && (
                          <button onClick={() => supprimerSite(site)} style={{ color: "red" }}>
                            Valider la suppression
                          </button>
                        )}
                        {(estAdmin || site.suppression_demandee_par === utilisateur?.identifiant) && (
                          <button onClick={() => annulerDemandeSuppressionSite(site)}>
                            {estAdmin ? "Refuser" : "Retirer ma demande"}
                          </button>
                        )}
                      </div>
                    </div>
                  ) : estAdmin ? (
                    <button onClick={() => supprimerSite(site)} style={{ marginTop: "8px", color: "red" }}>
                      Supprimer le site
                    </button>
                  ) : utilisateur ? (
                    <button onClick={() => demanderSuppressionSite(site)} style={{ marginTop: "8px", color: "red" }}>
                      Demander la suppression
                    </button>
                  ) : null}
                </Popup>
              </Marker>
            );
          })}

        {false && !afficherUniquementSites && sites
          .filter((site) => site.latitude && site.longitude)
          .map((site) => {
          const equipementsDuSite = equipementsFiltres.filter((eq) => eq.site_id === site.id);
            return equipementsDuSite.map((eq) => {
              const position = positionsEquipements[eq.id];
              if (!position) return null;
              const alertesEq = alertesDeLEquipement(eq.id);
              return (
                <Marker
                  key={`eq-${eq.id}`}
                  ref={(m) => { if (m) refsMarqueurs.current[`eq-${eq.id}`] = m; }}
                  position={position}
                  icon={creerIconeEquipement(etatEquipement(eq), alertesEq, libelleDuType(eq.type_id), iconeDuType(eq.type_id), eq.manageable)}
                >
                  <Popup>
                    <strong>{eq.nom}</strong>
                    <br />
                    Site : {site.nom}
                    <br />
                    Statut : <strong style={{ color: ETATS_EQUIPEMENT[etatEquipement(eq)].texte }}>{ETATS_EQUIPEMENT[etatEquipement(eq)].libelle}</strong>
                    <br />
                    {eq.zabbix_hostid && (
                      <>
                        Disponibilité : {eq.disponibilite_par === "zabbix" ? "vue par Zabbix" : "ping de ZraNexus"}
                        <br />
                      </>
                    )}
                    Supervision : {MODES_SUPERVISION[eq.mode_supervision || "alerte"].libelle}
                    {eq.source_arp && (
                      <>
                        <br />
                        Source ARP (SNMP) : activée
                      </>
                    )}
                    {eq.nom_hote && (
                      <>
                        <br />
                        Nom d'hôte : {eq.nom_hote}
                      </>
                    )}
                    <br />
                    Type : {libelleDuType(eq.type_id) || "Non déterminé"}
                    <br />
                    {eq.adresse_ip && (
                      <>
                        IP : {eq.adresse_ip}
                        <br />
                      </>
                    )}
                    {eq.adresse_mac && (
                      <>
                        MAC : {eq.adresse_mac}
                        <br />
                      </>
                    )}
                    {eq.manageable === false && (
                      <>
                        🔓 Pas d'interface de configuration trouvée (CLI ou web)
                        <br />
                      </>
                    )}
                    {alertesEq.length > 0 && (
                      <div style={{ marginTop: "6px" }}>
                        {alertesEq.map((a) => (
                          <div key={a.id} style={{ borderLeft: "3px solid #e74c3c", paddingLeft: "6px", marginBottom: "6px" }}>
                            <strong style={{ color: "#e74c3c" }}>{a.gravite}</strong> : {a.message}
                            <br />
                            <span style={{ fontSize: "12px", color: "#888" }}>
                              {descriptionServeur(a)}
                            </span>
                            <br />
                            <button onClick={() => resoudreAlerte(a.id)} style={{ marginTop: "4px" }}>
                              Résoudre
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                   <button onClick={() => lancerPing(eq)} style={{ marginTop: "8px", marginRight: "6px" }} disabled={pingEnCours === eq.id}>
  {pingEnCours === eq.id ? "Ping..." : "📶 Ping"}
</button>
{resultatPing[eq.id] && (
  <div style={{ marginTop: "6px", fontSize: "12px", background: "#f5f5f5", padding: "6px", borderRadius: "4px" }}>
    {resultatPing[eq.id].est_disponible ? (
      <>
        ✅ {resultatPing[eq.id].paquets_recus}/{resultatPing[eq.id].paquets_envoyes} paquets reçus
        <br />
        Latence moyenne : {resultatPing[eq.id].temps_moyen_ms?.toFixed(1)} ms
      </>
    ) : (
      <>❌ Aucune réponse ({resultatPing[eq.id].perte_pourcentage}% de perte)</>
    )}
  </div>
)}
                    <button onClick={() => supprimerEquipement(eq)} style={{ marginTop: "8px", marginRight: "6px", color: "red" }}>
                      Supprimer
                    </button>
                    <button onClick={() => voirHistorique(eq)} style={{ marginTop: "8px", marginRight: "6px" }}>
                      Historique
                    </button>
                    <button onClick={() => ouvrirModifEquipement(eq)} style={{ marginTop: "8px" }}>
                      Modifier
                    </button>
                  </Popup>
                </Marker>
              );
            });
          })}

               {false && afficherCouvertureWifi && !afficherUniquementSites && equipementsFiltres
          .filter((eq) => eq.portee_wifi_metres > 0)
          .map((eq) => {
            const position = positionsEquipements[eq.id];
            if (!position) return null;
            return (
              <Circle
                key={`wifi-${eq.id}`}
                center={position}
                radius={eq.portee_wifi_metres}
                pathOptions={{ color: "#3498db", fillColor: "#3498db", fillOpacity: 0.15, weight: 1 }}
                interactive={false}
              />
            );
          })}
        {liaisons.map((liaison) => {
          const eqSource = equipements.find((e) => e.id === liaison.equipement_source_id);
          const eqDestination = equipements.find((e) => e.id === liaison.equipement_destination_id);
          if (!eqSource || !eqDestination) return null;

          // Sur la carte d'un pays, une liaison vers l'étranger est tracée jusqu'au site distant
          const siteEtranger = (id) =>
            paysUrl ? tousLesSites.find((s) => s.id === id && !memePays(s.pays, paysUrl)) : undefined;
          const siteSourceLocal = sitesAffiches.find((s) => s.id === eqSource.site_id);
          const siteDestinationLocal = sitesAffiches.find((s) => s.id === eqDestination.site_id);
          if (!siteSourceLocal && !siteDestinationLocal) return null;
          const siteSource = siteSourceLocal ?? siteEtranger(eqSource.site_id);
          const siteDestination = siteDestinationLocal ?? siteEtranger(eqDestination.site_id);
          if (!siteSource?.latitude || !siteDestination?.latitude) return null;
          const nomSite = (s, local) => (local ? s.nom : `${s.nom} (${s.pays})`);

          const horsService = estHorsService(eqSource) || estHorsService(eqDestination);
          const modeEquipement = false; // équipements masqués sur la carte (visibles uniquement dans les topologies)
          const memeSite = siteSource.id === siteDestination.id;

          if (modeEquipement) {
            const posSource = positionsEquipements[eqSource.id];
            const posDestination = positionsEquipements[eqDestination.id];
            if (!posSource || !posDestination) return null;
            return (
              <TraitLiaisonCarte
                key={`liaison-eq-${liaison.id}`}
                a={posSource}
                b={posDestination}
                type={liaison.type_liaison}
                horsService={horsService}
              >
                <DetailsLiaison
                  liaison={liaison}
                  titre={`${eqSource.nom} ↔ ${eqDestination.nom}`}
                  onSupprimer={() => supprimerLiaison(liaison)}
                />
              </TraitLiaisonCarte>
            );
          }

          if (memeSite) return null;

          return (
            <TraitLiaisonCarte
              key={`liaison-site-${liaison.id}`}
              a={[siteSource.latitude, siteSource.longitude]}
              b={[siteDestination.latitude, siteDestination.longitude]}
              type={liaison.type_liaison}
              horsService={horsService}
            >
              <DetailsLiaison
                liaison={liaison}
                titre={`${nomSite(siteSource, siteSourceLocal)} ↔ ${nomSite(siteDestination, siteDestinationLocal)}`}
                sousTitre={`${eqSource.nom} ↔ ${eqDestination.nom}`}
                onSupprimer={() => supprimerLiaison(liaison)}
              />
            </TraitLiaisonCarte>
          );
        })}
          </MapContainer>
      </div>
    </div>
  );
}

const boutonOutil = (fond) => ({
  background: fond,
  color: "white",
  border: "none",
  borderRadius: "20px",
  padding: "6px 14px",
  fontWeight: "bold",
  fontSize: "12.5px",
  cursor: "pointer",
  boxShadow: "0 2px 6px rgba(0,0,0,0.3)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  maxWidth: "100%",
});

const panneauStyle = {
  position: "absolute",
  top: 20,
  right: 20,
  zIndex: 1020, // au-dessus de la légende des liaisons (1000), placée elle aussi à droite
  background: "white",
  padding: "20px",
  borderRadius: "8px",
  boxShadow: "0 2px 10px rgba(0,0,0,0.3)",
  width: "280px",
};

const inputStyle = { width: "100%", marginBottom: "8px", padding: "6px" };
const boutonStyle = { width: "100%", padding: "8px", marginBottom: "6px" };

export default NetworkMap;
