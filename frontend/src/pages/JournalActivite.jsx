import { useEffect, useState } from "react";
import api from "../services/api";
import { libelleAction, libelleResultat } from "../utils/libellesJournal";
import "./admin.css";

function JournalActivite() {
  const [entrees, setEntrees] = useState([]);
  const [erreur, setErreur] = useState("");
  const [filtre, setFiltre] = useState("");
  const [resultat, setResultat] = useState("tout");

  const token = localStorage.getItem("token");
  const headers = { Authorization: `Bearer ${token}` };

  const chargerJournal = async () => {
    try {
      const res = await api.get("/api/journal/", { headers });
      setEntrees(res.data);
    } catch (err) {
      if (err.response?.status === 403) {
        setErreur("Accès réservé aux administrateurs.");
      } else {
        setErreur("Impossible de charger le journal.");
      }
    }
  };

  useEffect(() => {
    chargerJournal();
  }, []);

  const q = filtre.trim().toLowerCase();
  const visibles = entrees.filter((e) => {
    if (resultat === "echec" && e.code_statut && e.code_statut < 400) return false;
    if (resultat === "reussi" && !(e.code_statut >= 200 && e.code_statut < 300)) return false;
    if (!q) return true;
    return [e.utilisateur_identifiant, e.adresse_ip, libelleAction(e.methode, e.chemin)].some((v) => (v || "").toLowerCase().includes(q));
  });
  const nbEchecs = entrees.filter((e) => e.code_statut >= 400).length;

  return (
    <div className="pg">
      <div className="pg-entete">
        <div>
          <h1>Journal d'activité</h1>
          <p>Les 500 dernières actions faites sur l'application. Survole une action pour voir la requête technique.</p>
        </div>
      </div>

      {erreur && <div className="pg-message erreur">{erreur}</div>}

      <div className="pg-onglets" role="tablist">
        <button type="button" role="tab" aria-selected={resultat === "tout"} onClick={() => setResultat("tout")}>
          Tout <span className="pg-compteur">{entrees.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={resultat === "reussi"} onClick={() => setResultat("reussi")}>
          Réussies
        </button>
        <button type="button" role="tab" aria-selected={resultat === "echec"} onClick={() => setResultat("echec")}>
          Échecs <span className="pg-compteur">{nbEchecs}</span>
        </button>
      </div>

      <div className="pg-carte">
        <div className="pg-filtre">
          <input placeholder="Rechercher : utilisateur, action, adresse IP…" value={filtre} onChange={(e) => setFiltre(e.target.value)} style={{ flex: "1 1 280px" }} />
          <span className="pg-aide">{visibles.length} action(s)</span>
        </div>
        <div className="pg-table-cadre">
          <table className="pg-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Utilisateur</th>
                <th>Action</th>
                <th>Adresse IP</th>
                <th>Résultat</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((e) => {
                const r = libelleResultat(e.code_statut);
                return (
                  <tr key={e.id}>
                    <td className="secondaire" style={{ whiteSpace: "nowrap" }}>{new Date(e.date_creation).toLocaleString()}</td>
                    <td><strong>{e.utilisateur_identifiant || ""}</strong></td>
                    <td title={`${e.methode} ${e.chemin}`}>{libelleAction(e.methode, e.chemin)}</td>
                    <td className="mono secondaire">{e.adresse_ip || ""}</td>
                    <td title={e.code_statut ? `Code ${e.code_statut}` : ""}>
                      {r.texte && <span className="pg-badge" style={{ color: r.couleur, background: `${r.couleur}1a` }}>{r.texte}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visibles.length === 0 && <div className="pg-vide">Aucune action à afficher.</div>}
        </div>
      </div>
    </div>
  );
}

export default JournalActivite;