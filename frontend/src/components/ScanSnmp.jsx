import { useState } from "react";
import api from "../services/api";

// Scan SNMP d'un équipement manageable (routeur, pare-feu, switch L2/L3…) : une seule fiche avec ses interfaces,
// au lieu d'un « équipement » par port adressé.
// 1. aperçu (nom, type deviné, interfaces, doublons existants) ; 2. enregistrement, avec fusion des doublons cochés.

const champ = { width: "100%", marginBottom: 6, padding: 6, boxSizing: "border-box" };
const bouton = { width: "100%", padding: 8, marginBottom: 6, cursor: "pointer", borderRadius: 6, border: "1px solid #ccc", background: "white" };
const PASTILLE = { up: "#16a34a", down: "#dc2626" };
const TYPES = [
  { categorie: "routeur", libelle: "Routeur" },
  { categorie: "parefeu", libelle: "Pare-feu" },
  { categorie: "switch_l3", libelle: "Switch de niveau 3" },
  { categorie: "switch", libelle: "Switch de niveau 2" },
];

function messageApi(err, defaut) {
  const detail = err?.response?.data?.detail;
  return typeof detail === "string" ? detail : defaut;
}

// Liste ordonnable (↑ ↓) des adresses d'un équipement ; la première est l'adresse principale
export function ListeAdresses({ adresses, onChange }) {
  const deplacer = (i, sens) => {
    const suite = [...adresses];
    [suite[i], suite[i + sens]] = [suite[i + sens], suite[i]];
    onChange(suite);
  };
  const petit = { border: "1px solid #cbd5e1", background: "white", borderRadius: 5, cursor: "pointer", padding: "0 6px", fontSize: 12, lineHeight: "20px" };
  return (
    <ol style={{ margin: 0, paddingLeft: 0, listStyle: "none" }}>
      {adresses.map((a, i) => (
        <li key={a.ip} style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 0", fontSize: 12.5 }}>
          <span style={{ width: 18, color: "#64748b", textAlign: "right" }}>{i + 1}.</span>
          <span style={{ fontFamily: "monospace", minWidth: 110 }}>{a.ip}</span>
          <span style={{ color: "#64748b", flex: 1 }}>
            {a.interface || "Interface inconnue"}
            {a.etat && a.etat !== "up" ? " (pas de lien)" : ""}
          </span>
          {i === 0 ? (
            <span style={{ background: "#dbeafe", color: "#1d4ed8", borderRadius: 5, padding: "0 6px", fontSize: 11, fontWeight: 700 }}>principale</span>
          ) : (
            <span style={{ color: "#94a3b8", fontSize: 11 }}>secours</span>
          )}
          <button type="button" style={petit} disabled={i === 0} onClick={() => deplacer(i, -1)} title="Monter" aria-label={`Monter ${a.ip}`}>↑</button>
          <button type="button" style={petit} disabled={i === adresses.length - 1} onClick={() => deplacer(i, 1)} title="Descendre" aria-label={`Descendre ${a.ip}`}>↓</button>
        </li>
      ))}
    </ol>
  );
}

export default function ScanSnmp({ sites, siteParDefaut = "", onFermer, onEnregistre }) {
  const headers = { Authorization: `Bearer ${localStorage.getItem("token")}` };
  const [form, setForm] = useState({ site_id: siteParDefaut ? String(siteParDefaut) : "", adresse_ip: "", communaute: "" });
  const [apercu, setApercu] = useState(null);
  const [aFusionner, setAFusionner] = useState([]);
  const [categorie, setCategorie] = useState("");
  const [ordreAdresses, setOrdreAdresses] = useState([]); // [{ip, interface, etat}] : la 1re = adresse principale
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState("");
  const [resultat, setResultat] = useState(null);

  const requete = (enregistrer) => ({
    site_id: parseInt(form.site_id),
    adresse_ip: form.adresse_ip.trim(),
    communaute: form.communaute.trim(),
    enregistrer,
    categorie: enregistrer ? categorie || null : null,
    adresses_priorite: enregistrer ? ordreAdresses.map((a) => a.ip) : null,
    fusionner_ids: enregistrer ? aFusionner : [],
  });

  const lire = async (e) => {
    e.preventDefault();
    setEnCours(true);
    setErreur("");
    setApercu(null);
    setResultat(null);
    try {
      const res = await api.post("/api/equipements/scan-snmp", requete(false), { headers });
      setApercu(res.data);
      setCategorie(res.data.appareil.categorie || "");
      setOrdreAdresses(res.data.adresses_proposees || []);
      setAFusionner(res.data.doublons.map((d) => d.id));
    } catch (err) {
      setErreur(messageApi(err, "Lecture SNMP impossible."));
    } finally {
      setEnCours(false);
    }
  };

  const enregistrer = async () => {
    setEnCours(true);
    setErreur("");
    try {
      const res = await api.post("/api/equipements/scan-snmp", requete(true), { headers });
      setResultat(res.data);
      setApercu(null);
      onEnregistre?.(res.data);
    } catch (err) {
      setErreur(messageApi(err, "Enregistrement impossible."));
    } finally {
      setEnCours(false);
    }
  };

  const interfaces = apercu?.appareil.interfaces || [];
  const physiques = interfaces.filter((i) => i.physique);
  const logiques = interfaces.filter((i) => !i.physique);

  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1500 }}>
      <div style={{ width: apercu ? 640 : 340, maxWidth: "calc(100% - 24px)", maxHeight: "calc(100% - 24px)", overflowY: "auto", background: "white", borderRadius: 8, boxShadow: "0 2px 10px rgba(0,0,0,.3)", padding: 16, boxSizing: "border-box", fontSize: 13 }}>
        <h3 style={{ marginTop: 0 }}>Scanner un équipement (SNMP)</h3>
        <p style={{ color: "#64748b", marginTop: -4 }}>
          Routeur, pare-feu, switch de niveau 2 ou 3… ZraNexus le lit en SNMP (lecture seule) : son nom, son type et ses interfaces.
          Sur un équipement Cisco, activez d'abord : <code>snmp-server community &lt;nom&gt; RO</code>
        </p>

        <form onSubmit={lire}>
          <select value={form.site_id} onChange={(e) => setForm({ ...form, site_id: e.target.value })} required style={champ}>
            <option value="">Choisir le site de l'équipement…</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>{s.nom}{s.ville ? ` : ${s.ville}` : ""}</option>
            ))}
          </select>
          <input placeholder="Adresse IP de gestion (ex. 192.168.1.1)" value={form.adresse_ip} onChange={(e) => setForm({ ...form, adresse_ip: e.target.value })} required style={champ} />
          <input placeholder="Communauté SNMP (lecture seule)" value={form.communaute} onChange={(e) => setForm({ ...form, communaute: e.target.value })} required autoComplete="off" style={champ} />
          {!apercu && (
            <button type="submit" disabled={enCours} style={{ ...bouton, background: "#2980b9", color: "white", border: "none" }}>
              {enCours ? "Lecture SNMP…" : "Lire l'équipement"}
            </button>
          )}
        </form>

        {erreur && <div style={{ background: "#fee2e2", color: "#b91c1c", padding: 8, borderRadius: 6, marginBottom: 6 }}>{erreur}</div>}

        {resultat && (
          <div style={{ background: "#dcfce7", color: "#15803d", padding: 8, borderRadius: 6, marginBottom: 6 }}>
            ✔ « {resultat.equipement.nom} » enregistré avec {resultat.interfaces} interface(s)
            {resultat.fusionnes ? `, ${resultat.fusionnes} doublon(s) fusionné(s)` : ""}. Il sert aussi de source ARP pour son site.
          </div>
        )}

        {apercu && (
          <>
            <div style={{ background: "#f1f5f9", borderRadius: 6, padding: 8, margin: "4px 0 8px" }}>
              <strong style={{ fontSize: 15 }}>{apercu.appareil.nom || form.adresse_ip}</strong>
              {apercu.appareil.description && <div style={{ color: "#64748b", fontSize: 11.5, marginTop: 2 }}>{apercu.appareil.description.slice(0, 160)}</div>}
              <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
                Type :
                <select value={categorie} onChange={(e) => setCategorie(e.target.value)} style={{ padding: 3 }}>
                  {!apercu.appareil.categorie && <option value="">Non déterminé : à choisir</option>}
                  {TYPES.map((t) => (
                    <option key={t.categorie} value={t.categorie}>{t.libelle}</option>
                  ))}
                </select>
                {apercu.appareil.categorie && <span style={{ color: "#64748b", fontSize: 11.5 }}>(détecté automatiquement, modifiable)</span>}
              </label>
              <div style={{ marginTop: 4 }}>
                {physiques.length} interface(s) physique(s), {logiques.length} logique(s)
                {apercu.existant ? ` : déjà enregistré sous « ${apercu.existant.nom} » : sa fiche sera mise à jour.` : " : nouvel équipement."}
              </div>
            </div>

            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "#64748b" }}>
                  <th style={{ padding: 4 }}>Interface</th>
                  <th style={{ padding: 4 }}>État</th>
                  <th style={{ padding: 4 }}>Adresse IP</th>
                  <th style={{ padding: 4 }}>MAC</th>
                  <th style={{ padding: 4 }}>Vitesse</th>
                </tr>
              </thead>
              <tbody>
                {[...physiques, ...logiques].map((i) => (
                  <tr key={i.if_index} style={{ borderTop: "1px solid #e2e8f0", color: i.physique ? "inherit" : "#94a3b8" }}>
                    <td style={{ padding: 4 }}>
                      <strong>{i.nom}</strong>
                      {!i.physique && " (logique)"}
                      {i.description && <div style={{ fontSize: 11, color: "#64748b" }}>{i.description}</div>}
                    </td>
                    <td style={{ padding: 4 }}>
                      <span style={{ color: PASTILLE[i.etat] || "#64748b", fontWeight: 700 }}>● {i.etat === "up" ? "actif" : i.etat_admin === "down" ? "désactivée" : "pas de lien"}</span>
                    </td>
                    <td style={{ padding: 4 }}>{i.adresses.map((a) => a.ip).join(", ") || "Aucune"}</td>
                    <td style={{ padding: 4, fontFamily: "monospace" }}>{i.mac || ""}</td>
                    <td style={{ padding: 4 }}>{i.vitesse_mbps ? (i.vitesse_mbps >= 1000 ? `${i.vitesse_mbps / 1000} Gb/s` : `${i.vitesse_mbps} Mb/s`) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {ordreAdresses.length > 1 && (
              <div style={{ background: "#f1f5f9", borderRadius: 6, padding: 8, margin: "10px 0 6px" }}>
                <strong>Adresses par priorité</strong>
                <div style={{ color: "#64748b", fontSize: 12, margin: "2px 0 6px" }}>
                  La 1re représente l'équipement (ping, carte, fiche). Les suivantes servent de secours : si la principale ne répond plus, ZraNexus essaie les autres dans cet ordre.
                </div>
                <ListeAdresses adresses={ordreAdresses} onChange={setOrdreAdresses} />
              </div>
            )}

            {apercu.doublons.length > 0 && (
              <div style={{ background: "#fef3c7", borderRadius: 6, padding: 8, margin: "10px 0 6px" }}>
                <strong>Équipements qui sont en fait des interfaces de cet appareil</strong>
                <div style={{ color: "#92400e", fontSize: 12, margin: "2px 0 6px" }}>
                  Cochés : ils seront fusionnés dans cet appareil (leurs liaisons passent sur l'interface correspondante) puis supprimés.
                </div>
                {apercu.doublons.map((d) => (
                  <label key={d.id} style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer", marginBottom: 2 }}>
                    <input
                      type="checkbox"
                      checked={aFusionner.includes(d.id)}
                      onChange={(e) => setAFusionner(e.target.checked ? [...aFusionner, d.id] : aFusionner.filter((x) => x !== d.id))}
                    />
                    {d.nom} ({d.adresse_ip}) = interface <strong>{d.interface || "?"}</strong>
                    {d.nb_liaisons ? `, ${d.nb_liaisons} liaison(s)` : ""}
                  </label>
                ))}
              </div>
            )}

            <button type="button" onClick={enregistrer} disabled={enCours} style={{ ...bouton, background: "#2ecc71", color: "white", border: "none", marginTop: 8 }}>
              {enCours ? "Enregistrement…" : apercu.existant ? "Mettre à jour l'équipement" : "Enregistrer l'équipement"}
            </button>
          </>
        )}

        <button type="button" onClick={onFermer} style={bouton}>Fermer</button>
      </div>
    </div>
  );
}
