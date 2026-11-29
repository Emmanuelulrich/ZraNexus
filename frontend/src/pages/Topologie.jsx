import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ConnectionMode,
  EdgeLabelRenderer,
  Panel,
  useNodesState,
  useReactFlow,
  useInternalNode,
  NodeResizer,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./topologie.css";
import api from "../services/api";
import LegendeLiaisons from "../components/LegendeLiaisons";
import { TraceLiaison } from "../components/TraceLiaison";
import { cheminSvg } from "../utils/symbolesLiaison";
import {
  TYPES_LIAISON,
  LIBELLE_CATEGORIE,
  libelleLiaison,
  courtLiaison,
  categorieLiaison,
  couleurLiaison,
  epaisseurLiaison,
  formeLiaison,
} from "../utils/liaisonTypes";
import { urlIconeEquipement } from "../utils/iconesEquipements";
import { graviteInfo, descriptionServeur, CSS_ONDE, trierProblemesEnTete } from "../utils/alertes";
import { etatEquipement, estHorsService, ETATS_EQUIPEMENT, MODES_SUPERVISION, modeParDefaut } from "../utils/statutEquipement";
import ScanSnmp from "../components/ScanSnmp";
import { AdressesEquipement, InterfacesEquipement, ServicesEquipement } from "../components/FicheReseau";

const TAILLE_NOEUD = 48;
const TYPE_DRAG = "application/zranexus-equipement";
const PAS_GRILLE = 24;

// Préférences d'affichage de la zone de travail (mémorisées dans le navigateur)
const PREFS_DEFAUT = { sombre: false, grille: "points", aimant: false };
function lirePrefsAffichage() {
  try {
    return { ...PREFS_DEFAUT, ...JSON.parse(localStorage.getItem("zn-topologie-affichage") || "{}") };
  } catch {
    return PREFS_DEFAUT;
  }
}
const FORM_VIDE = { type_liaison: "", interface_source: "", interface_destination: "", debit: "", sous_reseau: "", description: "" };

/* ───────────── Zone (rectangle nommé, comme dans GNS3) ───────────── */

// Couleurs pleines (opaques), comme les zones de GNS3 ; « couleur » peut aussi être une couleur libre (#rrggbb)
const COULEURS_ZONE = {
  vert: "#9fe07a",
  cyan: "#8ee6f0",
  bleu: "#a9c8ff",
  violet: "#c9b8fb",
  rose: "#f9c3dd",
  rouge: "#f7a8a8",
  orange: "#fdbb7d",
  jaune: "#fbe28a",
  gris: "#d5dce6",
};

// Polices proposées pour le nom des zones
const POLICES_ZONE = {
  standard: { libelle: "Standard", css: "var(--police)" },
  arial: { libelle: "Arial", css: "Arial, Helvetica, sans-serif" },
  verdana: { libelle: "Verdana", css: "Verdana, Geneva, sans-serif" },
  trebuchet: { libelle: "Trebuchet", css: "'Trebuchet MS', sans-serif" },
  georgia: { libelle: "Georgia", css: "Georgia, serif" },
  times: { libelle: "Times", css: "'Times New Roman', Times, serif" },
  courier: { libelle: "Courier (machine à écrire)", css: "'Courier New', Courier, monospace" },
  impact: { libelle: "Impact", css: "Impact, 'Arial Black', sans-serif" },
};

// Assombrit une couleur #rrggbb (bordure et texte de l'étiquette)
function assombrir(hex, part) {
  const n = parseInt(hex.slice(1), 16);
  const canal = (decalage) => Math.round(((n >> decalage) & 255) * (1 - part)).toString(16).padStart(2, "0");
  return `#${canal(16)}${canal(8)}${canal(0)}`;
}

function teintesZone(couleur) {
  const fond = COULEURS_ZONE[couleur] || (/^#[0-9a-f]{6}$/i.test(couleur || "") ? couleur : COULEURS_ZONE.vert);
  return { fond, bord: assombrir(fond, 0.4), texte: assombrir(fond, 0.65) };
}

function NoeudZone({ id, data, selected }) {
  const c = teintesZone(data.couleur);
  return (
    <>
      <NodeResizer isVisible={selected} minWidth={80} minHeight={50} color={c.bord} onResizeEnd={(_, p) => data.onRedimension(id, p)} />
      <div style={{ width: "100%", height: "100%", background: c.fond, border: `1.5px solid ${c.bord}`, borderRadius: 8 }} />
      {data.libelle && (
        <div
          style={{
            position: "absolute", left: "50%", top: "100%", transform: "translate(-50%, 8px)",
            padding: "2px 10px", borderRadius: 4, border: `1.5px solid ${c.bord}`, background: "#fff",
            color: data.couleurTexte || c.texte, fontWeight: 800, whiteSpace: "nowrap", lineHeight: 1.3,
            fontSize: data.tailleTexte || 14, fontFamily: (POLICES_ZONE[data.police] || POLICES_ZONE.standard).css,
          }}
        >
          {data.libelle}
        </div>
      )}
    </>
  );
}

/* ───────────── Équipement (nœud) ───────────── */

function NoeudEquipement({ data, selected }) {
  const couleur = ETATS_EQUIPEMENT[data.etat].couleur;
  return (
    <div className="noeud-eq" style={{ width: TAILLE_NOEUD, height: TAILLE_NOEUD, position: "relative" }}>
      {data.alerte && (
        <div
          className="anneau-pulsation"
          style={{ borderColor: data.alerte.couleur, borderWidth: 2 + data.alerte.score * 2, width: TAILLE_NOEUD, height: TAILLE_NOEUD, marginTop: -TAILLE_NOEUD / 2, marginLeft: -TAILLE_NOEUD / 2, borderRadius: 10 }}
        />
      )}
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "white",
          border: `2.5px solid ${couleur}`,
          borderRadius: 10,
          boxShadow: selected ? "0 0 0 3px #3498db, 0 2px 8px rgba(0,0,0,.35)" : "0 1px 4px rgba(0,0,0,.25)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <img src={data.iconeUrl} alt="" draggable={false} style={{ width: 34, height: 34, objectFit: "contain" }} />
      </div>
      {data.manageable === false && (
        <div
          title="Aucune interface de configuration trouvée (CLI ou web)"
          style={{
            position: "absolute", top: -5, right: -5, width: 14, height: 14,
            background: "#f39c12", borderRadius: "50%", border: "1.5px solid white",
            display: "flex", alignItems: "center", justifyContent: "center", fontSize: 8, lineHeight: 1,
          }}
        >
          🔓
        </div>
      )}
      <div
        style={{
          position: "absolute",
          top: TAILLE_NOEUD + 3,
          left: "50%",
          transform: "translateX(-50%)",
          textAlign: "center",
          whiteSpace: "nowrap",
          pointerEvents: "none",
          background: "rgba(255,255,255,.8)",
          borderRadius: 4,
          padding: "0 4px",
        }}
      >
        <div style={{ fontSize: 11, fontWeight: "bold", color: "#222" }}>{data.nom}</div>
        {data.ip && <div style={{ fontSize: 9.5, color: "#555" }}>{data.ip}</div>}
      </div>
      <Handle id="t" type="source" position={Position.Top} />
      <Handle id="r" type="source" position={Position.Right} />
      <Handle id="b" type="source" position={Position.Bottom} />
      <Handle id="l" type="source" position={Position.Left} />
    </div>
  );
}

/* ───────────── Liaison (arête) ───────────── */

// Extrémités de la liaison : de bord à bord des deux équipements, décalées si plusieurs liaisons relient la même paire
function extremites(noeudA, noeudB, decalage) {
  const centre = (n) => ({
    x: n.internals.positionAbsolute.x + (n.measured?.width ?? TAILLE_NOEUD) / 2,
    y: n.internals.positionAbsolute.y + (n.measured?.height ?? TAILLE_NOEUD) / 2,
  });
  const a = centre(noeudA);
  const b = centre(noeudB);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const longueur = Math.hypot(dx, dy);
  if (longueur < 1) return null;
  const d = [dx / longueur, dy / longueur];
  const n = [-d[1], d[0]];
  const demi = TAILLE_NOEUD / 2 + 4;
  const t = Math.min(demi / (Math.abs(d[0]) || 1e-9), demi / (Math.abs(d[1]) || 1e-9));
  if (2 * t >= longueur) return null; // équipements collés : pas de place pour tracer
  const p1 = [a.x + d[0] * t + n[0] * decalage, a.y + d[1] * t + n[1] * decalage];
  const p2 = [b.x - d[0] * t + n[0] * decalage, b.y - d[1] * t + n[1] * decalage];
  return { p1, p2, d, n };
}

// Pastille d'état à chaque bout de la liaison : couleur de l'équipement de ce côté (comme GNS3 / Packet Tracer)
const COULEUR_BOUT = { disponible: "#22c55e", service_ko: "#f59e0b", indisponible: "#ef4444", hors_ligne: "#94a3b8", non_supervise: "#94a3b8" };

const styleInterface = {
  position: "absolute",
  padding: "1px 5px",
  border: "1px solid #cbd5e1",
  borderRadius: 5,
  background: "#fff",
  color: "#334155",
  fontSize: 10,
  fontWeight: 700,
  fontFamily: "ui-monospace, Consolas, monospace",
  lineHeight: 1.4,
  pointerEvents: "none",
  whiteSpace: "nowrap",
  boxShadow: "0 1px 2px rgba(15, 23, 42, .12)",
};

function LiaisonArete({ source, target, data }) {
  const noeudA = useInternalNode(source);
  const noeudB = useInternalNode(target);
  const [survol, setSurvol] = useState(false);
  if (!noeudA || !noeudB) return null;
  const g = extremites(noeudA, noeudB, data.decalage);
  if (!g) return null;

  const { p1, p2, d } = g;
  const { liaison, horsService, selectionnee, etatSource, etatDestination, nomSource, nomDestination } = data;
  const type = liaison.type_liaison;
  const couleur = couleurLiaison(type, horsService);
  const epaisseur = epaisseurLiaison(type);

  // normale tournée vers le haut, pour poser les textes au-dessus du trait
  let n = g.n;
  if (n[1] > 0 || (n[1] === 0 && n[0] < 0)) n = [-n[0], -n[1]];

  const milieu = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
  // la pastille du type est posée sur le trait, ou au-dessus quand le symbole (Z, ondes) occupe le milieu
  const forme = formeLiaison(type);
  const ecart = forme === "eclair" ? 27 : forme === "ondes" ? 17 : 0;
  const pastille = [milieu[0] + n[0] * ecart, milieu[1] + n[1] * ecart];
  const posInterfaceA = [p1[0] + d[0] * 30 + n[0] * 12, p1[1] + d[1] * 30 + n[1] * 12];
  const posInterfaceB = [p2[0] - d[0] * 30 + n[0] * 12, p2[1] - d[1] * 30 + n[1] * 12];
  const posFiche = [milieu[0] - n[0] * 22, milieu[1] - n[1] * 22];
  const centrer = ([x, y]) => `translate(-50%,-50%) translate(${x}px,${y}px)`;
  const texte = [courtLiaison(type), liaison.debit].filter(Boolean).join(" · ");
  const evenements = { onMouseEnter: () => setSurvol(true), onMouseLeave: () => setSurvol(false) };
  const libelleEtat = (etat) => ETATS_EQUIPEMENT[etat]?.libelle || "";
  const enPanne = [etatSource === "indisponible" && nomSource, etatDestination === "indisponible" && nomDestination].filter(Boolean);

  return (
    <>
      {/* zone cliquable large */}
      <path d={cheminSvg([p1, p2])} stroke="transparent" strokeWidth={22} fill="none" style={{ pointerEvents: "stroke", cursor: "pointer" }} {...evenements} />
      {(selectionnee || survol) && (
        <path
          d={cheminSvg([p1, p2])}
          stroke={selectionnee ? "#3b82f6" : couleur}
          strokeOpacity={selectionnee ? 0.35 : 0.18}
          strokeWidth={epaisseur + (selectionnee ? 10 : 8)}
          strokeLinecap="round"
          fill="none"
          style={{ pointerEvents: "none" }}
        />
      )}
      <TraceLiaison p1={p1} p2={p2} type={type} horsService={horsService} />
      {/* état de l'équipement à chaque bout */}
      {[[p1, etatSource], [p2, etatDestination]].map(([p, etat], k) => (
        <circle key={k} cx={p[0]} cy={p[1]} r={4.5} fill={COULEUR_BOUT[etat] || "#94a3b8"} stroke="#fff" strokeWidth={2} style={{ pointerEvents: "none" }}>
          <title>{`${k === 0 ? nomSource : nomDestination} : ${libelleEtat(etat)}`}</title>
        </circle>
      ))}
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan"
          onClick={() => data.onSelect(liaison.id)}
          {...evenements}
          style={{
            position: "absolute",
            transform: centrer(pastille),
            pointerEvents: "all",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 5,
            background: "#fff",
            color: horsService ? "#c81e1e" : "#1f2b3e",
            border: `1.5px solid ${couleur}`,
            borderRadius: 999,
            padding: "1px 8px 1px 6px",
            fontSize: 10.5,
            fontWeight: 800,
            letterSpacing: ".02em",
            boxShadow: survol || selectionnee ? `0 0 0 3px ${couleur}33, 0 2px 6px rgba(15,23,42,.25)` : "0 1px 3px rgba(15,23,42,.25)",
            whiteSpace: "nowrap",
          }}
        >
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: couleur, flexShrink: 0 }} />
          {texte}
        </div>
        {liaison.interface_source && <div style={{ ...styleInterface, transform: centrer(posInterfaceA) }}>{liaison.interface_source}</div>}
        {liaison.interface_destination && <div style={{ ...styleInterface, transform: centrer(posInterfaceB) }}>{liaison.interface_destination}</div>}
        {survol && !selectionnee && (
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, 0) translate(${posFiche[0]}px, ${posFiche[1]}px)`,
              zIndex: 10,
              minWidth: 180,
              padding: "8px 10px",
              borderRadius: 10,
              background: "#0f172a",
              color: "#e2e8f0",
              fontSize: 11.5,
              lineHeight: 1.5,
              boxShadow: "0 8px 20px rgba(15,23,42,.35)",
              pointerEvents: "none",
              whiteSpace: "nowrap",
            }}
          >
            <div style={{ fontWeight: 800, color: "#fff" }}>{libelleLiaison(type)}</div>
            <div>
              {nomSource}
              {liaison.interface_source ? ` (${liaison.interface_source})` : ""} ↔ {nomDestination}
              {liaison.interface_destination ? ` (${liaison.interface_destination})` : ""}
            </div>
            {liaison.debit && <div>Débit : {liaison.debit}</div>}
            {liaison.sous_reseau && <div>Sous-réseau : {liaison.sous_reseau}</div>}
            <div style={{ marginTop: 3, fontWeight: 700, color: horsService ? "#fca5a5" : "#86efac" }}>
              {horsService ? `Coupée : ${enPanne.join(" et ") || "équipement hors service"}` : "Opérationnelle"}
            </div>
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

const nodeTypes = { equipement: NoeudEquipement, zone: NoeudZone };
const edgeTypes = { liaison: LiaisonArete };

/* ───────────── Formulaire de liaison ───────────── */

const inputStyle = { width: "100%", marginBottom: 6, padding: 6, boxSizing: "border-box" };
const boutonStyle = { width: "100%", padding: 8, marginBottom: 6, cursor: "pointer" };

function ChampsLiaison({ form, onChange }) {
  return (
    <>
      <select name="type_liaison" value={form.type_liaison} onChange={onChange} required style={inputStyle}>
        <option value="">Type de connexion…</option>
        {form.type_liaison && !TYPES_LIAISON[form.type_liaison] && <option value={form.type_liaison}>{form.type_liaison} (ancien)</option>}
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
      <input name="interface_source" placeholder="Interface source (ex: e0/0)" value={form.interface_source} onChange={onChange} style={inputStyle} />
      <input name="interface_destination" placeholder="Interface destination (ex: e0/1)" value={form.interface_destination} onChange={onChange} style={inputStyle} />
      <input name="debit" placeholder="Débit (ex: 1 Gbit/s)" value={form.debit} onChange={onChange} style={inputStyle} />
      <input name="sous_reseau" placeholder="Sous-réseau (ex: 10.0.0.0/30)" value={form.sous_reseau} onChange={onChange} style={inputStyle} />
      <input name="description" placeholder="Description" value={form.description} onChange={onChange} style={inputStyle} />
    </>
  );
}

function versCorps(form) {
  return {
    type_liaison: form.type_liaison || null,
    interface_source: form.interface_source || null,
    interface_destination: form.interface_destination || null,
    debit: form.debit || null,
    sous_reseau: form.sous_reseau || null,
    description: form.description || null,
  };
}

/* ───────────── Page ───────────── */

function messageApi(err, defaut) {
  const detail = err?.response?.data?.detail;
  return typeof detail === "string" ? detail : defaut;
}

function nettoyerEquipement(form) {
  const propre = { ...form };
  ["adresse_ip", "adresse_mac"].forEach((champ) => {
    const valeur = (propre[champ] || "").toString().trim();
    propre[champ] = valeur === "" ? null : valeur;
  });
  delete propre.statut;
  return propre;
}

function Contenu() {
  const navigate = useNavigate();
  const { screenToFlowPosition, fitView, setCenter } = useReactFlow();
  const token = localStorage.getItem("token");
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const conteneurRef = useRef(null);
  const [hauteur, setHauteur] = useState(600);
  const [pleinEcran, setPleinEcran] = useState(false);

  const [sites, setSites] = useState([]);
  const [equipements, setEquipements] = useState([]);
  const [types, setTypes] = useState([]);
  const [liaisons, setLiaisons] = useState([]);
  const [alertes, setAlertes] = useState([]);
  const [placement, setPlacement] = useState({}); // { idEquipement: {x, y} }
  const [zones, setZones] = useState([]); // rectangles nommés dessinés par l'administrateur
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");

  const [recherche, setRecherche] = useState("");
  const [filtreType, setFiltreType] = useState("");
  const [filtreStatut, setFiltreStatut] = useState("");
  const [filtreManageable, setFiltreManageable] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();

  // Site affiché, lu dans l'URL (?site=…) : la vue reste la même au rechargement et suit les liens
  // des autres pages. "general=1" force la topologie générale (tous les sites).
  const filtreSite = searchParams.get("general") ? "" : searchParams.get("site") || "";
  const choisirSite = (valeur) => setSearchParams(valeur ? { site: valeur } : {}, { replace: true });
  const [panneau, setPanneau] = useState(null); // {mode:"nouvelle",source,target} | {mode:"liaison",id} | {mode:"noeud",id}
  const [form, setForm] = useState(FORM_VIDE);

  const [afficherAjoutEquipement, setAfficherAjoutEquipement] = useState(false);
  // id de l'équipement modifié dans le formulaire, null pour une création
  const [equipementEnEdition, setEquipementEnEdition] = useState(null);
  const [nouveauType, setNouveauType] = useState("");
  const [formEquipement, setFormEquipement] = useState({ site_id: "", nom: "", adresse_ip: "", adresse_mac: "", type_id: "", manageable: true, mode_supervision: "alerte", nom_hote: "", source_arp: false, snmp_communaute: "" });

  const [afficherScan, setAfficherScan] = useState(false);

  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const dejaCadre = useRef(false);

  const [affichage, setAffichage] = useState(lirePrefsAffichage);
  const changerAffichage = (modif) =>
    setAffichage((a) => {
      const suivant = { ...a, ...modif };
      try {
        localStorage.setItem("zn-topologie-affichage", JSON.stringify(suivant));
      } catch {
        /* stockage indisponible : préférence non mémorisée */
      }
      return suivant;
    });

  useLayoutEffect(() => {
    const maj = () => {
      if (document.fullscreenElement) {
        setHauteur(window.innerHeight);
        return;
      }
      const haut = conteneurRef.current?.getBoundingClientRect().top ?? 0;
      setHauteur(Math.max(420, window.innerHeight - haut));
    };
    maj();
    window.addEventListener("resize", maj);
    return () => window.removeEventListener("resize", maj);
  }, []);

  useEffect(() => {
    const handler = () => setPleinEcran(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  useEffect(() => {
    const haut = pleinEcran ? window.innerHeight : Math.max(420, window.innerHeight - (conteneurRef.current?.getBoundingClientRect().top ?? 0));
    setHauteur(haut);
    setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
  }, [pleinEcran]);

  const basculerPleinEcran = () => {
    if (!document.fullscreenElement) {
      conteneurRef.current.requestFullscreen().catch((err) => {
        setErreur("Impossible d'activer le plein écran : " + err.message);
      });
    } else {
      document.exitFullscreen();
    }
  };

  /* chargement des données */
  const chargerTout = useCallback(async () => {
    try {
      const [s, e, t, l, p, al, z] = await Promise.all([
        api.get("/api/sites", { headers }),
        api.get("/api/equipements", { headers }),
        api.get("/api/type-equipements", { headers }),
        api.get("/api/liaisons/", { headers }),
        api.get("/api/topologie/positions", { headers }),
        api.get("/api/alertes/", { headers }),
        api.get("/api/topologie/zones", { headers }).catch(() => ({ data: [] })),
      ]);
      setZones(z.data);
      setAlertes(al.data.filter((a) => !a.resolue));
      setSites(s.data);
      setEquipements(e.data);
      setTypes(t.data);
      setLiaisons(l.data);
      setPlacement(Object.fromEntries(p.data.map((x) => [x.equipement_id, { x: x.x, y: x.y }])));
      setErreur("");
    } catch (err) {
      setErreur("Impossible de charger la topologie.");
    } finally {
      setChargement(false);
    }
  }, [headers]);

  const handleChangeEquipement = (e) => {
    const suite = { ...formEquipement, [e.target.name]: e.target.value };
    // À la création, le mode de supervision suit le type choisi (PC : suivi sans alerte)
    if (e.target.name === "type_id" && !equipementEnEdition) {
      suite.mode_supervision = modeParDefaut(types.find((t) => String(t.id) === e.target.value)?.libelle);
    }
    setFormEquipement(suite);
  };

  const handleSubmitEquipement = async (e) => {
    e.preventDefault();
    const { adresse_ip: ip, adresse_mac: mac, nom_hote: hote, manageable } = formEquipement;
    if (manageable && !ip.trim() && !mac.trim() && !hote.trim()) {
      setErreur("Indique l'adresse IP ou l'adresse MAC de l'équipement.");
      return;
    }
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

      const { source_arp: sourceArp, ...champs } = formEquipement;
      const etaitSource = !!equipements.find((x) => x.id === equipementEnEdition)?.source_arp;
      const corps = {
        ...nettoyerEquipement(champs),
        site_id: parseInt(formEquipement.site_id),
        type_id: typeIdFinal ? parseInt(typeIdFinal) : null,
        // communauté SNMP : nouvelle valeur, "" pour retirer la source ARP, null pour garder l'actuelle
        snmp_communaute: sourceArp ? formEquipement.snmp_communaute.trim() || null : etaitSource ? "" : null,
      };
      if (equipementEnEdition) await api.put(`/api/equipements/${equipementEnEdition}`, corps, { headers });
      else await api.post("/api/equipements", corps, { headers });

      setAfficherAjoutEquipement(false);
      setEquipementEnEdition(null);
      setFormEquipement({ site_id: "", nom: "", adresse_ip: "", adresse_mac: "", type_id: "", manageable: true, mode_supervision: "alerte", nom_hote: "", source_arp: false, snmp_communaute: "" });
      setNouveauType("");
      chargerTout();
    } catch (err) {
      setErreur(messageApi(err, equipementEnEdition ? "Erreur lors de la modification de l'équipement." : "Erreur lors de la création de l'équipement."));
    }
  };

  const rafraichirStatuts = useCallback(async () => {
    try {
      const [e, l, al] = await Promise.all([api.get("/api/equipements", { headers }), api.get("/api/liaisons/", { headers }), api.get("/api/alertes/", { headers })]);
      setEquipements(e.data);
      setLiaisons(l.data);
      setAlertes(al.data.filter((a) => !a.resolue));
    } catch (err) {
      /* silencieux : on réessaie au prochain passage */
    }
  }, [headers]);

  useEffect(() => {
    chargerTout();
  }, [chargerTout]);

  useEffect(() => {
    const t = setInterval(rafraichirStatuts, 30000);
    return () => clearInterval(t);
  }, [rafraichirStatuts]);

  // Un site choisi = uniquement sa topologie ; sinon topologie générale (tous les sites)
  const dansLaVue = useCallback((e) => !filtreSite || String(e.site_id) === filtreSite, [filtreSite]);

  const zoneTravail = useRef(null);
  const minuteurCouleur = useRef(null);
  const idZone = (idNoeud) => Number(String(idNoeud).replace("zone-", ""));

  const modifierZone = useCallback(
    async (id, champs) => {
      setZones((prev) => prev.map((z) => (z.id === id ? { ...z, ...champs } : z)));
      try {
        await api.put(`/api/topologie/zones/${id}`, champs, { headers });
      } catch {
        setErreur("Impossible d'enregistrer la zone.");
      }
    },
    [headers]
  );

  const redimensionnerZone = useCallback(
    (idNoeud, p) => modifierZone(idZone(idNoeud), { x: p.x, y: p.y, largeur: Math.round(p.width), hauteur: Math.round(p.height) }),
    [modifierZone]
  );

  /* équipements placés → nœuds */
  useEffect(() => {
    const typeParId = Object.fromEntries(types.map((t) => [t.id, t]));
    const construits = equipements
      .filter((e) => placement[e.id] && dansLaVue(e))
      .map((e) => {
        const t = typeParId[e.type_id];
        const alertesEq = alertes.filter((a) => a.equipement_id === e.id);
        return {
          id: String(e.id),
          type: "equipement",
          position: { x: placement[e.id].x, y: placement[e.id].y },
          data: { nom: e.nom, ip: e.adresse_ip, statut: e.statut, etat: etatEquipement(e), manageable: e.manageable, alerte: alertesEq.length ? graviteInfo(alertesEq) : null, iconeUrl: urlIconeEquipement(t?.libelle, t?.icone) },
        };
      });
    const noeudsZones = zones
      .filter((z) => !filtreSite || !z.site_id || String(z.site_id) === filtreSite)
      .map((z) => ({
        id: `zone-${z.id}`,
        type: "zone",
        position: { x: z.x, y: z.y },
        width: z.largeur,
        height: z.hauteur,
        zIndex: -1,
        data: {
          libelle: z.libelle, couleur: z.couleur, tailleTexte: z.taille_texte, police: z.police, couleurTexte: z.couleur_texte,
          onRedimension: redimensionnerZone,
        },
      }));
    setNodes((prev) => {
      const anciens = Object.fromEntries(prev.map((n) => [n.id, n]));
      return [...noeudsZones, ...construits].map((n) => {
        const ancien = anciens[n.id];
        if (!ancien) return n;
        if (ancien.resizing) return { ...n, position: ancien.position, width: ancien.width, height: ancien.height, resizing: true, selected: ancien.selected };
        return ancien.dragging ? { ...n, position: ancien.position, dragging: true, selected: ancien.selected } : { ...n, selected: ancien.selected };
      });
    });
  }, [equipements, types, placement, alertes, dansLaVue, setNodes, zones, filtreSite, redimensionnerZone]);

  // Nouveau cadrage à chaque changement de site
  useEffect(() => {
    dejaCadre.current = false;
  }, [filtreSite]);

  useEffect(() => {
    if (!dejaCadre.current && nodes.length > 0) {
      dejaCadre.current = true;
      setTimeout(() => fitView({ padding: 0.25, maxZoom: 1.2 }), 80);
    }
  }, [nodes, fitView]);

  /* liaisons → arêtes */
  const equipementParId = useMemo(() => Object.fromEntries(equipements.map((e) => [e.id, e])), [equipements]);

  // Sites à problème (alerte en cours ou équipement indisponible) : en rouge et en tête du sélecteur
  const sitesTries = useMemo(() => {
    const etat = {};
    const marquer = (siteId) => siteId && (etat[siteId] = { en_alerte: true });
    equipements.filter(estHorsService).forEach((e) => marquer(e.site_id));
    alertes.forEach((a) => marquer(a.site_id || equipementParId[a.equipement_id]?.site_id));
    return trierProblemesEnTete(sites, etat).map((s) => ({ ...s, aProbleme: !!etat[s.id] }));
  }, [sites, equipements, alertes, equipementParId]);

  const selectionnerLiaison = useCallback((id) => setPanneau({ mode: "liaison", id }), []);

  const { edges, liaisonsMasquees, liaisonsVersAutresSites } = useMemo(() => {
    const src = (l) => equipementParId[l.equipement_source_id];
    const dst = (l) => equipementParId[l.equipement_destination_id];
    // Liaisons qui touchent la vue (le site choisi, ou tout si aucun site)
    const concernees = liaisons.filter((l) => src(l) && dst(l) && (dansLaVue(src(l)) || dansLaVue(dst(l))));
    const versAutresSites = concernees.filter((l) => !dansLaVue(src(l)) || !dansLaVue(dst(l))).length;
    const internes = concernees.filter((l) => dansLaVue(src(l)) && dansLaVue(dst(l)));
    const visibles = internes.filter((l) => placement[l.equipement_source_id] && placement[l.equipement_destination_id]);
    const cle = (l) => [l.equipement_source_id, l.equipement_destination_id].sort((a, b) => a - b).join("-");
    const total = {};
    visibles.forEach((l) => (total[cle(l)] = (total[cle(l)] || 0) + 1));
    const rang = {};
    const aretes = visibles.map((l) => {
      const k = cle(l);
      const i = rang[k] || 0;
      rang[k] = i + 1;
      const s = equipementParId[l.equipement_source_id];
      const dst = equipementParId[l.equipement_destination_id];
      return {
        id: `l${l.id}`,
        source: String(l.equipement_source_id),
        target: String(l.equipement_destination_id),
        type: "liaison",
        data: {
          liaison: l,
          horsService: estHorsService(s) || estHorsService(dst),
          etatSource: etatEquipement(s),
          etatDestination: etatEquipement(dst),
          nomSource: s.nom,
          nomDestination: dst.nom,
          decalage: (i - (total[k] - 1) / 2) * 34,
          selectionnee: panneau?.mode === "liaison" && panneau.id === l.id,
          onSelect: selectionnerLiaison,
        },
      };
    });
    return { edges: aretes, liaisonsMasquees: internes.length - visibles.length, liaisonsVersAutresSites: versAutresSites };
  }, [liaisons, placement, equipementParId, dansLaVue, panneau, selectionnerLiaison]);

  /* enregistrement des positions */
  // Nouvelle zone au centre de la vue ; l'administrateur la nomme, la colore, la déplace et la redimensionne
  const creerZone = async () => {
    const r = zoneTravail.current?.getBoundingClientRect();
    const centre = r ? screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 };
    try {
      const res = await api.post(
        "/api/topologie/zones",
        { x: centre.x - 130, y: centre.y - 90, largeur: 260, hauteur: 180, libelle: "", couleur: "vert", site_id: filtreSite ? Number(filtreSite) : null },
        { headers }
      );
      setZones((prev) => [...prev, res.data]);
      setPanneau({ mode: "zone", id: res.data.id });
    } catch {
      setErreur("Impossible de créer la zone.");
    }
  };

  const supprimerZone = async (id) => {
    if (!window.confirm("Supprimer cette zone ? (les équipements qu'elle entoure ne sont pas touchés)")) return;
    try {
      await api.delete(`/api/topologie/zones/${id}`, { headers });
      setZones((prev) => prev.filter((z) => z.id !== id));
      setPanneau(null);
    } catch {
      setErreur("Impossible de supprimer la zone.");
    }
  };

  const placer = useCallback(
    async (liste) => {
      setPlacement((prev) => {
        const suivant = { ...prev };
        liste.forEach((p) => (suivant[p.id] = { x: p.x, y: p.y }));
        return suivant;
      });
      try {
        await api.put("/api/topologie/positions", liste.map((p) => ({ equipement_id: p.id, x: p.x, y: p.y })), { headers });
      } catch (err) {
        setErreur("Impossible d'enregistrer la position.");
      }
    },
    [headers]
  );

  // Suppression définitive (≠ retirer de la topologie) : ses liaisons sont supprimées avec lui
  const supprimerEquipement = async (eq) => {
    const nbLiaisons = liaisons.filter((l) => l.equipement_source_id === eq.id || l.equipement_destination_id === eq.id).length;
    const avertissement = nbLiaisons ? `

Ses ${nbLiaisons} liaison(s) seront aussi supprimées.` : "";
    if (!window.confirm(`Supprimer définitivement l'équipement « ${eq.nom} » ?${avertissement}`)) return;
    try {
      await api.delete(`/api/equipements/${eq.id}`, { headers });
      setPanneau(null);
      chargerTout();
    } catch (err) {
      setErreur(messageApi(err, "Erreur lors de la suppression de l'équipement."));
    }
  };

  const retirer = async (id) => {
    try {
      await api.delete(`/api/topologie/positions/${id}`, { headers });
      setPlacement((prev) => {
        const suivant = { ...prev };
        delete suivant[id];
        return suivant;
      });
      setPanneau(null);
    } catch (err) {
      setErreur("Impossible de retirer l'équipement.");
    }
  };

  const onDrop = (e) => {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData(TYPE_DRAG));
    if (!id) return;
    const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    placer([{ id, x: pos.x - TAILLE_NOEUD / 2, y: pos.y - TAILLE_NOEUD / 2 }]);
  };

  const ajouterAuCentre = (id) => {
    const rect = conteneurRef.current.getBoundingClientRect();
    const pos = screenToFlowPosition({ x: rect.left + rect.width / 2 + 130, y: rect.top + rect.height / 2 });
    const alea = () => Math.round((Math.random() - 0.5) * 60);
    placer([{ id, x: pos.x - TAILLE_NOEUD / 2 + alea(), y: pos.y - TAILLE_NOEUD / 2 + alea() }]);
  };

  const placerTout = () => {
    const aPlacer = equipementsFiltres.filter((e) => !placement[e.id]);
    if (aPlacer.length === 0) return;
    const ys = Object.values(placement).map((p) => p.y);
    const yDepart = ys.length ? Math.max(...ys) + 180 : 0;
    const parSite = {};
    aPlacer.forEach((e) => (parSite[e.site_id] = [...(parSite[e.site_id] || []), e]));
    const COLONNES = 4;
    const liste = [];
    let x0 = 0;
    Object.values(parSite).forEach((groupe) => {
      groupe.forEach((e, i) => liste.push({ id: e.id, x: x0 + (i % COLONNES) * 140, y: yDepart + Math.floor(i / COLONNES) * 150 }));
      x0 += Math.min(groupe.length, COLONNES) * 140 + 100;
    });
    placer(liste);
    setTimeout(() => fitView({ padding: 0.25, maxZoom: 1.2 }), 150);
  };

  const centrerSur = (id) => {
    const p = placement[id];
    if (p) setCenter(p.x + TAILLE_NOEUD / 2, p.y + TAILLE_NOEUD / 2, { zoom: 1.2, duration: 500 });
    setPanneau({ mode: "noeud", id });
  };

  /* panneau de droite */
  useEffect(() => {
    if (panneau?.mode === "liaison") {
      const l = liaisons.find((x) => x.id === panneau.id);
      if (l) {
        setForm({
          type_liaison: l.type_liaison || "",
          interface_source: l.interface_source || "",
          interface_destination: l.interface_destination || "",
          debit: l.debit || "",
          sous_reseau: l.sous_reseau || "",
          description: l.description || "",
        });
      }
    } else if (panneau?.mode === "nouvelle") {
      setForm(FORM_VIDE);
    }
    // on ne recharge le formulaire que quand la sélection change, pas à chaque rafraîchissement des statuts
  }, [panneau?.mode, panneau?.id, panneau?.source, panneau?.target]); // eslint-disable-line react-hooks/exhaustive-deps

  const changerForm = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const messageErreur = (err, defaut) => {
    const detail = err?.response?.data?.detail;
    return typeof detail === "string" ? detail : defaut;
  };

  const creerLiaison = async (e) => {
    e.preventDefault();
    try {
      await api.post("/api/liaisons/", { equipement_source_id: panneau.source, equipement_destination_id: panneau.target, ...versCorps(form) }, { headers });
      setPanneau(null);
      setErreur("");
      rafraichirStatuts();
    } catch (err) {
      setErreur(messageErreur(err, "Erreur lors de la création de la liaison."));
    }
  };

  const modifierLiaison = async (e) => {
    e.preventDefault();
    try {
      await api.put(`/api/liaisons/${panneau.id}`, versCorps(form), { headers });
      setErreur("");
      rafraichirStatuts();
    } catch (err) {
      setErreur(messageErreur(err, "Erreur lors de la modification."));
    }
  };

  const supprimerLiaison = async () => {
    if (!window.confirm("Supprimer cette liaison ?")) return;
    try {
      await api.delete(`/api/liaisons/${panneau.id}`, { headers });
      setPanneau(null);
      rafraichirStatuts();
    } catch (err) {
      setErreur("Erreur lors de la suppression de la liaison.");
    }
  };

  /* liste de gauche */
  const nomSite = (id) => sites.find((s) => s.id === id)?.nom || "";
  const equipementsFiltres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    const mac = q.replace(/[^0-9a-f]/g, "");
    return equipements
      .filter((e) => !filtreSite || String(e.site_id) === filtreSite)
      .filter((e) => !filtreType || String(e.type_id) === filtreType)
      .filter((e) => !filtreStatut || etatEquipement(e) === filtreStatut)
      .filter((e) => filtreManageable === "" || (filtreManageable === "oui" ? e.manageable !== false : e.manageable === false))
      .filter(
        (e) =>
          !q ||
          (e.nom || "").toLowerCase().includes(q) ||
          (e.adresse_ip || "").includes(q) ||
          (mac.length >= 4 && (e.adresse_mac || "").toLowerCase().replace(/[^0-9a-f]/g, "").includes(mac))
      )
      .sort((a, b) => (a.nom || "").localeCompare(b.nom || ""));
  }, [equipements, recherche, filtreSite, filtreType, filtreStatut, filtreManageable]);

  const liaisonSelectionnee = panneau?.mode === "liaison" ? liaisons.find((l) => l.id === panneau.id) : null;
  const equipementSelectionne = panneau?.mode === "noeud" ? equipementParId[panneau.id] : null;

  return (
    <div ref={conteneurRef} style={{ display: "flex", height: hauteur, width: "100%", background: "#f4f6f8" }}>
      <style>{`
        .noeud-eq .react-flow__handle { opacity: 0; width: 12px; height: 12px; background: #3498db; border: 2px solid white; }
        .noeud-eq:hover .react-flow__handle { opacity: 1; }
        .react-flow__node-equipement { cursor: grab; }
        ${CSS_ONDE}
      `}</style>

      {/* ── Panneau des équipements ── */}
      <div style={{ width: 270, background: "white", borderRight: "1px solid #ddd", display: "flex", flexDirection: "column", padding: 10, boxSizing: "border-box" }}>
        <button onClick={() => navigate("/carte")} style={{ ...boutonStyle, marginBottom: 6 }}>
          ← Carte réseau
        </button>
        <button onClick={basculerPleinEcran} style={{ ...boutonStyle, marginBottom: 10 }}>
          {pleinEcran ? "🡼 Quitter le plein écran" : "⛶ Plein écran"}
        </button>
        <strong style={{ marginBottom: 6 }}>Équipements</strong>
        <input placeholder="Nom, IP ou MAC…" value={recherche} onChange={(e) => setRecherche(e.target.value)} style={inputStyle} />
        <select value={filtreSite} onChange={(e) => choisirSite(e.target.value)} style={inputStyle}>
          <option value="">Tous les sites</option>
          {sitesTries.map((s) => (
            <option key={s.id} value={s.id} style={s.aProbleme ? { color: "#dc2626", fontWeight: 700 } : undefined}>
              {s.aProbleme ? "🔴 " : ""}
              {s.nom}
              {s.ville ? ` : ${s.ville}` : ""}
            </option>
          ))}
        </select>
        <select value={filtreType} onChange={(e) => setFiltreType(e.target.value)} style={inputStyle}>
          <option value="">Tous les types</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>{t.libelle}</option>
          ))}
        </select>
        <select value={filtreStatut} onChange={(e) => setFiltreStatut(e.target.value)} style={inputStyle}>
          <option value="">Tous les statuts</option>
          <option value="disponible">Disponible</option>
          <option value="indisponible">Indisponible</option>
          <option value="service_ko">Service en panne</option>
          <option value="hors_ligne">Hors ligne (suivi sans alerte)</option>
          <option value="non_supervise">Non supervisé</option>
        </select>
        <select value={filtreManageable} onChange={(e) => setFiltreManageable(e.target.value)} style={inputStyle}>
          <option value="">Manageable : tous</option>
          <option value="oui">Manageable (CLI ou web trouvé)</option>
          <option value="non">🔓 Non manageable</option>
        </select>
        <button onClick={placerTout} style={boutonStyle} title="Place sur la zone de travail tous les équipements de la liste qui n'y sont pas encore">
          Placer tout ({equipementsFiltres.filter((e) => !placement[e.id]).length})
        </button>
        <button
          onClick={() => {
            setFormEquipement({ site_id: filtreSite || "", nom: "", adresse_ip: "", adresse_mac: "", type_id: "", manageable: true, mode_supervision: "alerte", nom_hote: "", source_arp: false, snmp_communaute: "" });
            setEquipementEnEdition(null);
            setAfficherAjoutEquipement(true);
          }}
          style={{ ...boutonStyle, background: "#2ecc71", color: "white", border: "none" }}
        >
          + Nouvel équipement
        </button>
        <button
          onClick={() => setAfficherScan(true)}
          style={{ ...boutonStyle, background: "#2980b9", color: "white", border: "none" }}
          title="Lit un routeur, pare-feu ou switch en SNMP : son nom, son type et ses interfaces (une seule fiche)"
        >
          🔍 Scanner un équipement (SNMP)
        </button>
        <div style={{ fontSize: 11, color: "#777", marginBottom: 6 }}>Glisse un équipement sur la zone de travail, ou clique sur ＋.</div>

        <div style={{ overflowY: "auto", flex: 1 }}>
          {chargement && <div style={{ color: "#777" }}>Chargement…</div>}
          {!chargement && equipementsFiltres.length === 0 && <div style={{ color: "#777" }}>Aucun équipement.</div>}
          {equipementsFiltres.map((e) => {
            const place = !!placement[e.id];
            const t = types.find((x) => x.id === e.type_id);
            return (
              <div
                key={e.id}
                draggable={!place}
                onDragStart={(ev) => ev.dataTransfer.setData(TYPE_DRAG, String(e.id))}
                onClick={() => place && centrerSur(e.id)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "5px 6px",
                  marginBottom: 4,
                  border: "1px solid #e3e3e3",
                  borderRadius: 6,
                  background: place ? "#f0f4f7" : "white",
                  cursor: place ? "pointer" : "grab",
                  opacity: place ? 0.75 : 1,
                }}
              >
                <img src={urlIconeEquipement(t?.libelle, t?.icone)} alt="" draggable={false} style={{ width: 24, height: 24, objectFit: "contain" }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: "bold", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.nom}</div>
                  <div style={{ fontSize: 10, color: "#666", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {[e.adresse_ip, nomSite(e.site_id)].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <span style={{ width: 9, height: 9, borderRadius: "50%", background: ETATS_EQUIPEMENT[etatEquipement(e)].couleur }} title={ETATS_EQUIPEMENT[etatEquipement(e)].libelle} />
                {place ? (
                  <span title="Déjà sur la zone de travail">✓</span>
                ) : (
                  <button
                    onClick={(ev) => {
                      ev.stopPropagation();
                      ajouterAuCentre(e.id);
                    }}
                    title="Ajouter à la zone de travail"
                    style={{ border: "none", background: "#3498db", color: "white", borderRadius: 4, cursor: "pointer", padding: "0 6px" }}
                  >
                    ＋
                  </button>
                )}
                <button
                  onClick={(ev) => {
                    ev.stopPropagation();
                    supprimerEquipement(e);
                  }}
                  title="Supprimer l'équipement"
                  aria-label={`Supprimer ${e.nom}`}
                  style={{ border: "none", background: "transparent", color: "#dc2626", cursor: "pointer", padding: "0 2px", fontSize: 13 }}
                >
                  🗑️
                </button>
              </div>
            );
          })}
        </div>
        {liaisonsMasquees > 0 && (
          <div style={{ fontSize: 11, color: "#a66", marginTop: 6 }}>
            {liaisonsMasquees} liaison(s) non affichée(s) : un de leurs équipements n'est pas sur la zone de travail.
          </div>
        )}
        {filtreSite && liaisonsVersAutresSites > 0 && (
          <div style={{ fontSize: 11, color: "#1565e8", marginTop: 6 }}>
            {liaisonsVersAutresSites} liaison(s) vers d'autres sites, visible(s) dans la{" "}
            <a href="/topologie?general=1" onClick={(e) => { e.preventDefault(); choisirSite(""); }}>topologie générale</a>.
          </div>
        )}
      </div>

      {/* ── Zone de travail ── */}
      <div
        ref={zoneTravail}
        className={`topo-zone${affichage.sombre ? " sombre" : ""}`}
        style={{ flex: 1, position: "relative", background: affichage.sombre ? "#0f172a" : "#f4f6f8" }}
        onDrop={onDrop}
        onDragOver={(e) => e.preventDefault()}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onConnect={(c) => c.source !== c.target && setPanneau({ mode: "nouvelle", source: Number(c.source), target: Number(c.target) })}
          onNodeClick={(_, n) => setPanneau(n.type === "zone" ? { mode: "zone", id: idZone(n.id) } : { mode: "noeud", id: Number(n.id) })}
          onEdgeClick={(_, ar) => selectionnerLiaison(ar.data.liaison.id)}
          onPaneClick={() => setPanneau((p) => (p?.mode === "nouvelle" ? p : null))}
          onNodeDragStop={(_, n, liste) => {
            const deplaces = liste?.length ? liste : [n];
            deplaces.filter((x) => x.type === "zone").forEach((x) => modifierZone(idZone(x.id), { x: x.position.x, y: x.position.y }));
            const eqs = deplaces.filter((x) => x.type !== "zone");
            if (eqs.length) placer(eqs.map((x) => ({ id: Number(x.id), x: x.position.x, y: x.position.y })));
          }}
          elevateNodesOnSelect={false}
          connectionMode={ConnectionMode.Loose}
          deleteKeyCode={null}
          minZoom={0.2}
          maxZoom={2}
          colorMode={affichage.sombre ? "dark" : "light"}
          snapToGrid={affichage.aimant}
          snapGrid={[PAS_GRILLE, PAS_GRILLE]}
          style={{ background: "transparent" }}
        >
          {affichage.grille === "points" && (
            <Background variant={BackgroundVariant.Dots} gap={PAS_GRILLE} size={1.6} color={affichage.sombre ? "#334155" : "#c3cbd6"} />
          )}
          {affichage.grille === "lignes" && (
            <>
              <Background id="fine" variant={BackgroundVariant.Lines} gap={PAS_GRILLE} lineWidth={0.7} color={affichage.sombre ? "#243247" : "#e3e8ef"} />
              <Background id="repere" variant={BackgroundVariant.Lines} gap={PAS_GRILLE * 5} lineWidth={1.2} bgColor="transparent" color={affichage.sombre ? "#3b4b63" : "#cbd3de"} />
            </>
          )}
          <Controls position="bottom-right" showInteractive={false} />

          {/* Options d'affichage : mode sombre, grille, aimantation */}
          <Panel position="top-left">
            <div className={`topo-options${affichage.sombre ? " sombre" : ""}`}>
              <button
                onClick={() => changerAffichage({ sombre: !affichage.sombre })}
                title={affichage.sombre ? "Repasser en mode clair" : "Assombrir la zone de travail"}
              >
                {affichage.sombre ? "☀️ Clair" : "🌙 Sombre"}
              </button>
              <span className="topo-options-sep" />
              <span className="topo-options-libelle">Grille</span>
              {[
                ["aucune", "Aucune"],
                ["points", "Points"],
                ["lignes", "Lignes"],
              ].map(([valeur, libelle]) => (
                <button key={valeur} className={affichage.grille === valeur ? "actif" : ""} onClick={() => changerAffichage({ grille: valeur })}>
                  {libelle}
                </button>
              ))}
              <span className="topo-options-sep" />
              <button
                className={affichage.aimant ? "actif" : ""}
                onClick={() => changerAffichage({ aimant: !affichage.aimant })}
                title="Aligner automatiquement les équipements sur la grille quand on les déplace"
              >
                🧲 Aimanter
              </button>
              <span className="topo-options-sep" />
              <button onClick={creerZone} title="Dessiner un rectangle nommé pour regrouper un réseau (ex. 192.168.8.0/24)">
                ▭ Zone
              </button>
            </div>
          </Panel>

          {erreur && (
            <Panel position="top-center">
              <div style={{ background: "#fdecea", color: "#b71c1c", border: "1px solid #f5c6cb", borderRadius: 6, padding: "6px 12px", fontSize: 13 }}>
                {erreur}{" "}
                <button onClick={() => setErreur("")} style={{ border: "none", background: "transparent", cursor: "pointer" }}>
                  ✕
                </button>
              </div>
            </Panel>
          )}

          {panneau && (
            <Panel position="top-right">
              <div style={{ width: 270, background: "white", borderRadius: 8, boxShadow: "0 2px 10px rgba(0,0,0,.3)", padding: 14, boxSizing: "border-box", maxHeight: "80vh", overflowY: "auto" }}>
                {panneau.mode === "zone" && zones.find((z) => z.id === panneau.id) && (() => {
                  const zone = zones.find((z) => z.id === panneau.id);
                  return (
                    <div>
                      <h3 style={{ marginTop: 0 }}>Zone</h3>
                      <input
                        value={zone.libelle || ""}
                        placeholder="Nom (ex. 192.168.8.0/24 ou Comptabilité)"
                        maxLength={100}
                        autoFocus
                        onChange={(e) => setZones((prev) => prev.map((z) => (z.id === zone.id ? { ...z, libelle: e.target.value } : z)))}
                        onBlur={(e) => modifierZone(zone.id, { libelle: e.target.value.trim() })}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                        style={inputStyle}
                      />
                      <div style={{ fontSize: 13, margin: "4px 0 6px" }}>Couleur</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                        {Object.keys(COULEURS_ZONE).map((nom) => {
                          const c = teintesZone(nom);
                          return (
                            <button
                              key={nom}
                              type="button"
                              title={nom}
                              aria-label={`Couleur ${nom}`}
                              onClick={() => modifierZone(zone.id, { couleur: nom })}
                              style={{
                                width: 26, height: 26, borderRadius: 6, cursor: "pointer", background: c.fond,
                                border: `2px solid ${c.bord}`, boxShadow: zone.couleur === nom ? `0 0 0 2px #fff, 0 0 0 4px ${c.bord}` : "none",
                              }}
                            />
                          );
                        })}
                        {/* n'importe quelle autre couleur */}
                        <label
                          title="Autre couleur"
                          style={{
                            position: "relative", width: 26, height: 26, borderRadius: 6, cursor: "pointer", overflow: "hidden",
                            border: "2px solid #94a3b8",
                            background: zone.couleur?.startsWith("#") ? zone.couleur : "conic-gradient(#f87171, #fbbf24, #a3e635, #22d3ee, #818cf8, #f472b6, #f87171)",
                            boxShadow: zone.couleur?.startsWith("#") ? `0 0 0 2px #fff, 0 0 0 4px ${teintesZone(zone.couleur).bord}` : "none",
                          }}
                        >
                          <input
                            type="color"
                            aria-label="Autre couleur"
                            value={teintesZone(zone.couleur).fond}
                            onChange={(e) => {
                              const couleur = e.target.value;
                              setZones((prev) => prev.map((z) => (z.id === zone.id ? { ...z, couleur } : z)));
                              // enregistrée une fois le choix stabilisé (le sélecteur envoie une valeur à chaque mouvement)
                              clearTimeout(minuteurCouleur.current);
                              minuteurCouleur.current = setTimeout(() => modifierZone(zone.id, { couleur }), 400);
                            }}
                            style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }}
                          />
                        </label>
                      </div>
                      <div style={{ fontSize: 13, margin: "2px 0 6px" }}>Texte du nom</div>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, marginBottom: 6 }}>
                        Taille
                        <input
                          type="range"
                          min={10}
                          max={48}
                          value={zone.taille_texte || 14}
                          onChange={(e) => {
                            const taille = Number(e.target.value);
                            setZones((prev) => prev.map((z) => (z.id === zone.id ? { ...z, taille_texte: taille } : z)));
                            clearTimeout(minuteurCouleur.current);
                            minuteurCouleur.current = setTimeout(() => modifierZone(zone.id, { taille_texte: taille }), 400);
                          }}
                          style={{ flex: 1 }}
                        />
                        <span style={{ width: 34, textAlign: "right", fontWeight: 700 }}>{zone.taille_texte || 14} px</span>
                      </label>
                      <select
                        value={zone.police || "standard"}
                        onChange={(e) => modifierZone(zone.id, { police: e.target.value })}
                        style={{ ...inputStyle, fontFamily: (POLICES_ZONE[zone.police] || POLICES_ZONE.standard).css }}
                        aria-label="Police du nom"
                      >
                        {Object.entries(POLICES_ZONE).map(([cle, p]) => (
                          <option key={cle} value={cle} style={{ fontFamily: p.css }}>{p.libelle}</option>
                        ))}
                      </select>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, margin: "2px 0 10px" }}>
                        Couleur du texte
                        <label
                          title="Choisir la couleur du texte"
                          style={{
                            position: "relative", width: 26, height: 26, borderRadius: 6, cursor: "pointer", overflow: "hidden",
                            border: "2px solid #94a3b8", background: zone.couleur_texte || teintesZone(zone.couleur).texte,
                          }}
                        >
                          <input
                            type="color"
                            aria-label="Couleur du texte"
                            value={zone.couleur_texte || teintesZone(zone.couleur).texte}
                            onChange={(e) => {
                              const couleur = e.target.value;
                              setZones((prev) => prev.map((z) => (z.id === zone.id ? { ...z, couleur_texte: couleur } : z)));
                              clearTimeout(minuteurCouleur.current);
                              minuteurCouleur.current = setTimeout(() => modifierZone(zone.id, { couleur_texte: couleur }), 400);
                            }}
                            style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }}
                          />
                        </label>
                        {zone.couleur_texte && (
                          <button type="button" onClick={() => modifierZone(zone.id, { couleur_texte: "" })} style={{ border: "1px solid #cbd5e1", background: "#fff", borderRadius: 6, cursor: "pointer", fontSize: 12 }}>
                            Automatique
                          </button>
                        )}
                      </div>
                      <p style={{ fontSize: 11, color: "#777", marginTop: 0 }}>
                        Fais glisser la zone pour la déplacer ; quand elle est sélectionnée, tire ses poignées pour la redimensionner.
                      </p>
                      <button onClick={() => supprimerZone(zone.id)} style={{ ...boutonStyle, color: "#dc2626", borderColor: "#fca5a5" }}>
                        🗑️ Supprimer la zone
                      </button>
                      <button onClick={() => setPanneau(null)} style={boutonStyle}>Fermer</button>
                    </div>
                  );
                })()}

                {panneau.mode === "nouvelle" && (
                  <form onSubmit={creerLiaison}>
                    <h3 style={{ marginTop: 0 }}>Nouvelle liaison</h3>
                    <p style={{ fontSize: 13 }}>
                      <strong>{equipementParId[panneau.source]?.nom}</strong> ↔ <strong>{equipementParId[panneau.target]?.nom}</strong>
                    </p>
                    <ChampsLiaison form={form} onChange={changerForm} />
                    <button type="submit" style={boutonStyle}>
                      Créer la liaison
                    </button>
                    <button type="button" onClick={() => setPanneau(null)} style={boutonStyle}>
                      Annuler
                    </button>
                  </form>
                )}

                {panneau.mode === "liaison" && liaisonSelectionnee && (
                  <form onSubmit={modifierLiaison}>
                    <h3 style={{ marginTop: 0 }}>Liaison</h3>
                    <p style={{ fontSize: 13, marginBottom: 4 }}>
                      <strong>{equipementParId[liaisonSelectionnee.equipement_source_id]?.nom}</strong> ↔{" "}
                      <strong>{equipementParId[liaisonSelectionnee.equipement_destination_id]?.nom}</strong>
                    </p>
                    <p style={{ fontSize: 12, color: "#555", marginTop: 0 }}>
                      {libelleLiaison(liaisonSelectionnee.type_liaison)}
                      {categorieLiaison(liaisonSelectionnee.type_liaison) ? ` · ${LIBELLE_CATEGORIE[categorieLiaison(liaisonSelectionnee.type_liaison)].toLowerCase()}` : ""}
                    </p>
                    <ChampsLiaison form={form} onChange={changerForm} />
                    <button type="submit" style={boutonStyle}>
                      Enregistrer
                    </button>
                    <button type="button" onClick={supprimerLiaison} style={{ ...boutonStyle, color: "#c0392b" }}>
                      Supprimer la liaison
                    </button>
                    <button type="button" onClick={() => setPanneau(null)} style={boutonStyle}>
                      Fermer
                    </button>
                  </form>
                )}

                {panneau.mode === "noeud" && equipementSelectionne && (
                  <div>
                    <h3 style={{ marginTop: 0 }}>{equipementSelectionne.nom}</h3>
                    <div style={{ fontSize: 13, lineHeight: 1.7 }}>
                      Site : {nomSite(equipementSelectionne.site_id) || "Non renseigné"}
                      <br />
                      Type : {types.find((t) => t.id === equipementSelectionne.type_id)?.libelle || "Non déterminé"}
                      <br />
                      IP : {equipementSelectionne.adresse_ip || "Non renseignée"}
                      <br />
                      MAC : {equipementSelectionne.adresse_mac || "Non renseignée"}
                      <br />
                      {equipementSelectionne.nom_hote && (
                        <>
                          Nom d'hôte : {equipementSelectionne.nom_hote}
                          <br />
                        </>
                      )}
                      Supervision : {MODES_SUPERVISION[equipementSelectionne.mode_supervision || "alerte"].libelle}
                      <br />
                      {equipementSelectionne.source_arp && (
                        <>
                          Source ARP (SNMP) : activée
                          <br />
                        </>
                      )}
                      Gestion : {equipementSelectionne.manageable === true ? "Manageable" : equipementSelectionne.manageable === false ? "Non manageable" : "Non déterminée"}
                      <br />
                      Statut :{" "}
                      <strong style={{ color: ETATS_EQUIPEMENT[etatEquipement(equipementSelectionne)].texte }}>
                        {ETATS_EQUIPEMENT[etatEquipement(equipementSelectionne)].libelle}
                      </strong>
                      {ETATS_EQUIPEMENT[etatEquipement(equipementSelectionne)].detail && (
                        <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>{ETATS_EQUIPEMENT[etatEquipement(equipementSelectionne)].detail}</div>
                      )}
                      {equipementSelectionne.zabbix_hostid && (
                        <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 4 }}>
                          {equipementSelectionne.disponibilite_par === "zabbix"
                            ? "Disponibilité : vue par Zabbix (équipement importé)"
                            : "Disponibilité : ping de ZraNexus (Zabbix injoignable ou hôte pas encore interrogé)"}
                        </div>
                      )}
                    </div>
                    {alertes.filter((a) => a.equipement_id === equipementSelectionne.id).map((a) => (
                      <div key={a.id} style={{ borderLeft: "3px solid #e74c3c", paddingLeft: 6, margin: "8px 0", fontSize: 12 }}>
                        <strong style={{ color: "#e74c3c" }}>{a.gravite}</strong> : {a.message}
                        <br />
                        <span style={{ color: "#777" }}>{descriptionServeur(a)}</span>
                      </div>
                    ))}
                    <AdressesEquipement
                      key={`ad-${equipementSelectionne.id}-${(equipementSelectionne.adresses_priorite || []).map((a) => a.ip).join()}`}
                      equipement={equipementSelectionne}
                      onChange={rafraichirStatuts}
                    />
                    <InterfacesEquipement key={`if-${equipementSelectionne.id}`} equipement={equipementSelectionne} />
                    <ServicesEquipement key={`sv-${equipementSelectionne.id}`} equipement={equipementSelectionne} onChange={rafraichirStatuts} />
                    <p style={{ fontSize: 11, color: "#777" }}>Pour relier cet équipement, tire un trait depuis un des points bleus qui apparaissent sur ses bords vers un autre équipement.</p>
                    <button
                      onClick={() => {
                        const eq = equipementSelectionne;
                        setFormEquipement({
                          site_id: String(eq.site_id),
                          nom: eq.nom,
                          adresse_ip: eq.adresse_ip || "",
                          adresse_mac: eq.adresse_mac || "",
                          type_id: eq.type_id ? String(eq.type_id) : "",
                          manageable: eq.manageable !== false,
                          mode_supervision: eq.mode_supervision || "alerte",
                          nom_hote: eq.nom_hote || "",
                          source_arp: !!eq.source_arp,
                          snmp_communaute: "",
                        });
                        setNouveauType("");
                        setEquipementEnEdition(eq.id);
                        setAfficherAjoutEquipement(true);
                      }}
                      style={{ ...boutonStyle, background: "#1565e8", color: "white", border: "none" }}
                    >
                      ✏️ Modifier
                    </button>
                    <button onClick={() => retirer(equipementSelectionne.id)} style={boutonStyle}>
                      Retirer de la topologie
                    </button>
                    <button onClick={() => supprimerEquipement(equipementSelectionne)} style={{ ...boutonStyle, color: "#dc2626", borderColor: "#fca5a5" }}>
                      🗑️ Supprimer l'équipement
                    </button>
                    <button onClick={() => setPanneau(null)} style={boutonStyle}>
                      Fermer
                    </button>
                  </div>
                )}
              </div>
            </Panel>
          )}
        </ReactFlow>

        {!chargement && nodes.length === 0 && (
          <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none", color: "#7f8c8d", textAlign: "center", fontSize: 15 }}>
            {filtreSite ? "Aucun équipement de ce site n'est encore placé." : "La zone de travail est vide."}
            <br />
            Glisse des équipements depuis la liste de gauche, ou clique sur « Placer tout ».
          </div>
        )}

        <LegendeLiaisons style={{ left: 12, bottom: 12 }} />

        {afficherAjoutEquipement && (
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }}>
            <div style={{ width: 320, background: "white", borderRadius: 8, boxShadow: "0 2px 10px rgba(0,0,0,.3)", padding: 16, boxSizing: "border-box" }}>
              <h3 style={{ marginTop: 0 }}>{equipementEnEdition ? "Modifier l'équipement" : "Nouvel équipement"}</h3>
              <form onSubmit={handleSubmitEquipement}>
                <select name="site_id" value={formEquipement.site_id} onChange={handleChangeEquipement} required style={inputStyle}>
                  <option value="">Choisir un site…</option>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>{s.nom}{s.ville ? ` : ${s.ville}` : ""}</option>
                  ))}
                </select>
                <input name="nom" placeholder="Nom de l'équipement" value={formEquipement.nom} onChange={handleChangeEquipement} required style={inputStyle} />
                <label style={{ display: "flex", alignItems: "flex-start", gap: 8, margin: "2px 0 8px", fontSize: 13, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={formEquipement.manageable}
                    onChange={(e) => setFormEquipement({ ...formEquipement, manageable: e.target.checked })}
                    style={{ marginTop: 2 }}
                  />
                  <span>
                    <strong>Équipement manageable</strong>
                    <br />
                    <span style={{ fontSize: 11.5, color: "#64748b" }}>
                      {formEquipement.manageable
                        ? "Accessible en CLI ou interface web, avec une adresse IP de gestion."
                        : "Sans CLI ni interface web (ex. switch non manageable). Sans adresse IP, il sera « non supervisé »."}
                    </span>
                  </span>
                </label>
                <input
                  name="adresse_ip"
                  placeholder={formEquipement.manageable ? "Adresse IP (ou la MAC ci-dessous)" : "Adresse IP (facultatif)"}
                  value={formEquipement.adresse_ip}
                  onChange={handleChangeEquipement}
                  style={inputStyle}
                />
                <input
                  name="nom_hote"
                  placeholder="Nom d'hôte DNS (facultatif, ex. PC-COMPTA-01)"
                  title="Pour un équipement en DHCP : son adresse IP est relue dans le DNS à chaque vérification."
                  value={formEquipement.nom_hote}
                  onChange={handleChangeEquipement}
                  style={inputStyle}
                />
                <input
                  name="adresse_mac"
                  placeholder={formEquipement.manageable ? "Adresse MAC (ou l'IP ci-dessus)" : "Adresse MAC (facultatif)"}
                  title="Avec la MAC seule, l'IP est retrouvée dans la table ARP de l'équipement « source ARP » du site."
                  value={formEquipement.adresse_mac}
                  onChange={handleChangeEquipement}
                  style={inputStyle}
                />
                <select name="type_id" value={formEquipement.type_id} onChange={handleChangeEquipement} style={inputStyle}>
                  <option value="">Type inconnu (détecté après ping)</option>
                  {types.map((t) => (
                    <option key={t.id} value={t.id}>{t.libelle}</option>
                  ))}
                  <option value="__nouveau__">+ Nouveau type…</option>
                </select>
                {formEquipement.type_id === "__nouveau__" && (
                  <input placeholder="Nom du nouveau type" value={nouveauType} onChange={(e) => setNouveauType(e.target.value)} required style={inputStyle} />
                )}
                <select name="mode_supervision" value={formEquipement.mode_supervision} onChange={handleChangeEquipement} style={{ ...inputStyle, marginBottom: 2 }}>
                  {Object.entries(MODES_SUPERVISION).map(([cle, m]) => (
                    <option key={cle} value={cle}>{m.libelle}</option>
                  ))}
                </select>
                <div style={{ fontSize: 11.5, color: "#64748b", margin: "0 0 8px" }}>{MODES_SUPERVISION[formEquipement.mode_supervision]?.aide}</div>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 8, margin: "2px 0 6px", fontSize: 13, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={formEquipement.source_arp}
                    onChange={(e) => setFormEquipement({ ...formEquipement, source_arp: e.target.checked })}
                    style={{ marginTop: 2 }}
                  />
                  <span>
                    <strong>Source ARP (SNMP)</strong>
                    <br />
                    <span style={{ fontSize: 11.5, color: "#64748b" }}>Routeur, pare-feu ou switch L3 dont la table ARP donne la MAC des appareils du site, pour les retrouver quand leur IP change.</span>
                  </span>
                </label>
                {formEquipement.source_arp && (
                  <input
                    name="snmp_communaute"
                    placeholder={equipements.find((x) => x.id === equipementEnEdition)?.source_arp ? "Communauté SNMP (vide = garder l'actuelle)" : "Communauté SNMP en lecture seule (ex. zranexus)"}
                    value={formEquipement.snmp_communaute}
                    onChange={handleChangeEquipement}
                    required={!equipements.find((x) => x.id === equipementEnEdition)?.source_arp}
                    autoComplete="off"
                    style={inputStyle}
                  />
                )}
                {erreur && <div style={{ background: "#fee2e2", color: "#b91c1c", padding: 6, borderRadius: 6, fontSize: 12.5, marginBottom: 6 }}>{erreur}</div>}
                <button type="submit" style={{ ...boutonStyle, background: "#2ecc71", color: "white", border: "none" }}>{equipementEnEdition ? "Enregistrer" : "Créer"}</button>
                <button
                  type="button"
                  onClick={() => {
                    setAfficherAjoutEquipement(false);
                    setEquipementEnEdition(null);
                  }}
                  style={boutonStyle}
                >
                  Annuler
                </button>
              </form>
            </div>
          </div>
        )}

        {afficherScan && <ScanSnmp sites={sites} siteParDefaut={filtreSite} onFermer={() => setAfficherScan(false)} onEnregistre={() => chargerTout()} />}
      </div>
    </div>
  );
}

export default function Topologie() {
  return (
    <ReactFlowProvider>
      <Contenu />
    </ReactFlowProvider>
  );
}
