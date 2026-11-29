import { useCallback, useEffect, useState } from "react";
import api from "../services/api";
import { ListeAdresses } from "./ScanSnmp";

// Sections de la fiche d'un équipement : services surveillés (ports TCP) et interfaces lues en SNMP.

// Services courants (ports TCP) proposés à l'ajout ; « Autre » permet n'importe quel port
const SERVICES_COURANTS = [
  { nom: "HTTP", port: 80 },
  { nom: "HTTPS", port: 443 },
  { nom: "FTP", port: 21 },
  { nom: "SSH", port: 22 },
  { nom: "Telnet", port: 23 },
  { nom: "SMTP", port: 25 },
  { nom: "DNS", port: 53 },
  { nom: "POP3", port: 110 },
  { nom: "IMAP", port: 143 },
  { nom: "SMB (partage)", port: 445 },
  { nom: "MySQL", port: 3306 },
  { nom: "PostgreSQL", port: 5432 },
  { nom: "Bureau à distance (RDP)", port: 3389 },
  { nom: "HTTP alternatif", port: 8080 },
];

const COULEURS = { ok: "#16a34a", injoignable: "#dc2626", inconnu: "#94a3b8" };
const LIBELLES = { ok: "répond", injoignable: "ne répond pas", inconnu: "pas encore vérifié" };
const titre = { margin: "12px 0 4px", fontSize: 13, fontWeight: 800, color: "#1f2b3e" };
const petitBouton = { border: "1px solid #cbd5e1", background: "white", borderRadius: 6, cursor: "pointer", padding: "1px 6px", fontSize: 11.5 };

function messageApi(err, defaut) {
  const detail = err?.response?.data?.detail;
  return typeof detail === "string" ? detail : defaut;
}

export function ServicesEquipement({ equipement, onChange }) {
  const headers = { Authorization: `Bearer ${localStorage.getItem("token")}` };
  const [services, setServices] = useState([]);
  const [choix, setChoix] = useState("80");
  const [autre, setAutre] = useState({ nom: "", port: "" });
  const [erreur, setErreur] = useState("");
  const [enCours, setEnCours] = useState(false);

  const charger = useCallback(async () => {
    try {
      const res = await api.get(`/api/equipements/${equipement.id}/services`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } });
      setServices(res.data);
    } catch {
      setServices([]);
    }
  }, [equipement.id]);

  useEffect(() => {
    charger();
    const minuterie = setInterval(charger, 30000);
    return () => clearInterval(minuterie);
  }, [charger]);

  const ajouter = async (e) => {
    e.preventDefault();
    const service = choix === "autre" ? { nom: autre.nom.trim() || `Port ${autre.port}`, port: parseInt(autre.port) } : SERVICES_COURANTS.find((s) => String(s.port) === choix);
    setEnCours(true);
    setErreur("");
    try {
      await api.post(`/api/equipements/${equipement.id}/services`, service, { headers });
      setAutre({ nom: "", port: "" });
      await charger();
      onChange?.();
    } catch (err) {
      setErreur(messageApi(err, "Ajout du service impossible."));
    } finally {
      setEnCours(false);
    }
  };

  const tester = async (s) => {
    await api.post(`/api/services/${s.id}/tester`, {}, { headers });
    await charger();
    onChange?.();
  };

  const retirer = async (s) => {
    if (!window.confirm(`Ne plus surveiller ${s.nom} (port ${s.port}) ?`)) return;
    await api.delete(`/api/services/${s.id}`, { headers });
    await charger();
    onChange?.();
  };

  return (
    <div>
      <div style={titre}>Services surveillés</div>
      {!equipement.adresse_ip && <div style={{ fontSize: 11.5, color: "#64748b" }}>Il faut une adresse IP pour vérifier un service.</div>}
      {services.length === 0 && <div style={{ fontSize: 12, color: "#64748b" }}>Aucun service surveillé.</div>}
      {services.map((s) => (
        <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, padding: "3px 0", borderBottom: "1px solid #f1f5f9" }}>
          <span title={LIBELLES[s.statut]} style={{ color: COULEURS[s.statut] || COULEURS.inconnu, fontSize: 14 }}>●</span>
          <span style={{ flex: 1 }}>
            <strong>{s.nom}</strong> <span style={{ color: "#64748b" }}>port {s.port}</span>
            <div style={{ fontSize: 11, color: COULEURS[s.statut] || "#64748b" }}>
              {LIBELLES[s.statut] || s.statut}
              {s.statut === "ok" && s.temps_reponse_ms != null ? ` en ${s.temps_reponse_ms} ms` : ""}
            </div>
          </span>
          <button type="button" onClick={() => tester(s)} title="Vérifier maintenant" style={petitBouton}>↻</button>
          <button type="button" onClick={() => retirer(s)} title="Ne plus surveiller" style={{ ...petitBouton, color: "#dc2626" }}>✕</button>
        </div>
      ))}
      <form onSubmit={ajouter} style={{ marginTop: 6 }}>
        <div style={{ display: "flex", gap: 4 }}>
          <select value={choix} onChange={(e) => setChoix(e.target.value)} style={{ flex: 1, minWidth: 0, padding: 4, fontSize: 12 }}>
            {SERVICES_COURANTS.map((s) => (
              <option key={s.port} value={s.port}>{s.nom} ({s.port})</option>
            ))}
            <option value="autre">Autre port…</option>
          </select>
          <button type="submit" disabled={enCours} style={{ ...petitBouton, padding: "3px 10px", background: "#1565e8", color: "white", border: "none", whiteSpace: "nowrap" }}>
            + Surveiller
          </button>
        </div>
        {choix === "autre" && (
          <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
            <input placeholder="Nom (ex. Application)" value={autre.nom} onChange={(e) => setAutre({ ...autre, nom: e.target.value })} style={{ flex: 1, padding: 4, fontSize: 12, minWidth: 0 }} />
            <input type="number" min={1} max={65535} placeholder="Port" value={autre.port} onChange={(e) => setAutre({ ...autre, port: e.target.value })} required style={{ width: 70, padding: 4, fontSize: 12 }} />
          </div>
        )}
      </form>
      {erreur && <div style={{ color: "#b91c1c", fontSize: 12, marginTop: 4 }}>{erreur}</div>}
      <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>Vérifié toutes les 2 minutes (connexion TCP sur le port).</div>
    </div>
  );
}

// Adresses d'un équipement à plusieurs IP (routeur…) : ordre de priorité modifiable
export function AdressesEquipement({ equipement, onChange }) {
  const [ordre, setOrdre] = useState(equipement.adresses_priorite || []);
  const [erreur, setErreur] = useState("");
  const modifie = ordre.map((a) => a.ip).join() !== (equipement.adresses_priorite || []).map((a) => a.ip).join();
  if ((equipement.adresses_priorite || []).length < 2) return null;

  const enregistrer = async () => {
    try {
      await api.put(`/api/equipements/${equipement.id}/adresses-priorite`, { adresses: ordre.map((a) => a.ip) }, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } });
      setErreur("");
      onChange?.();
    } catch (err) {
      setErreur(messageApi(err, "Enregistrement impossible."));
    }
  };

  return (
    <div>
      <div style={titre}>Adresses par priorité</div>
      {equipement.ip_repondante && equipement.ip_repondante !== equipement.adresse_ip && (
        <div style={{ background: "#fef3c7", color: "#92400e", borderRadius: 6, padding: "4px 8px", fontSize: 12, marginBottom: 4 }}>
          Joint via {equipement.ip_repondante} : l'adresse principale ({equipement.adresse_ip}) ne répond pas.
        </div>
      )}
      <ListeAdresses adresses={ordre} onChange={setOrdre} />
      {modifie && (
        <button type="button" onClick={enregistrer} style={{ ...petitBouton, marginTop: 4, padding: "3px 10px", background: "#1565e8", color: "white", border: "none" }}>
          Enregistrer l'ordre
        </button>
      )}
      {erreur && <div style={{ color: "#b91c1c", fontSize: 12, marginTop: 4 }}>{erreur}</div>}
    </div>
  );
}

export function InterfacesEquipement({ equipement }) {
  const [interfaces, setInterfaces] = useState([]);
  const [voirLogiques, setVoirLogiques] = useState(false);

  useEffect(() => {
    let actif = true;
    api
      .get(`/api/equipements/${equipement.id}/interfaces`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
      .then((res) => actif && setInterfaces(res.data))
      .catch(() => actif && setInterfaces([]));
    return () => {
      actif = false;
    };
  }, [equipement.id]);

  if (!interfaces.length) return null;
  const physiques = interfaces.filter((i) => i.physique);
  const logiques = interfaces.filter((i) => !i.physique);

  return (
    <div>
      <div style={titre}>
        Interfaces ({physiques.length} physique{physiques.length > 1 ? "s" : ""})
      </div>
      {[...physiques, ...(voirLogiques ? logiques : [])].map((i) => (
        <div key={i.id} style={{ fontSize: 12, padding: "2px 0", color: i.physique ? "inherit" : "#94a3b8" }}>
          <span style={{ color: i.etat === "up" ? "#16a34a" : "#dc2626" }}>●</span> <strong>{i.nom}</strong>
          {(i.adresses || []).length > 0 && <span style={{ color: "#475569" }}> : {i.adresses.map((a) => a.ip).join(", ")}</span>}
          {i.etat !== "up" && <span style={{ color: "#dc2626" }}> ({i.etat_admin === "down" ? "désactivée" : "pas de lien"})</span>}
        </div>
      ))}
      {logiques.length > 0 && (
        <button type="button" onClick={() => setVoirLogiques(!voirLogiques)} style={{ ...petitBouton, marginTop: 4 }}>
          {voirLogiques ? "Masquer" : "Voir"} les {logiques.length} interface(s) logique(s)
        </button>
      )}
      <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>État lu lors du dernier scan SNMP.</div>
    </div>
  );
}
