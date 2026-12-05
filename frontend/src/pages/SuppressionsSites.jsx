import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import "./admin.css";

// Demandes de suppression de site faites par les délégués : l'administrateur les valide ou les refuse
function SuppressionsSites() {
  const navigate = useNavigate();
  const [demandes, setDemandes] = useState([]);
  const [equipements, setEquipements] = useState([]);
  const [erreur, setErreur] = useState("");
  const [accesRefuse, setAccesRefuse] = useState(false);
  const [enCours, setEnCours] = useState(null);

  const headers = { Authorization: `Bearer ${localStorage.getItem("token")}` };

  const chargerDonnees = async () => {
    try {
      const [demandesRes, equipementsRes] = await Promise.all([
        api.get("/api/sites/suppressions", { headers }),
        api.get("/api/equipements", { headers }),
      ]);
      setDemandes(demandesRes.data);
      setEquipements(equipementsRes.data);
    } catch (err) {
      if (err.response?.status === 403) setAccesRefuse(true);
      else setErreur("Impossible de charger les demandes de suppression.");
    }
  };

  useEffect(() => {
    chargerDonnees();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nbEquipements = (siteId) => equipements.filter((e) => e.site_id === siteId).length;

  const valider = async (site) => {
    const nb = nbEquipements(site.id);
    const detail = nb ? `\n\nSes ${nb} équipement(s) et leurs liaisons seront aussi supprimés.` : "";
    if (!window.confirm(`Valider la suppression définitive du site "${site.nom}" ?${detail}`)) return;
    setEnCours(site.id);
    try {
      await api.delete(`/api/sites/${site.id}`, { headers });
      setErreur("");
      await chargerDonnees();
    } catch (err) {
      setErreur(err.response?.data?.detail || "Erreur lors de la suppression du site.");
    } finally {
      setEnCours(null);
    }
  };

  const refuser = async (site) => {
    if (!window.confirm(`Refuser la suppression du site "${site.nom}" ? Le site sera conservé.`)) return;
    setEnCours(site.id);
    try {
      await api.delete(`/api/sites/${site.id}/demande-suppression`, { headers });
      setErreur("");
      await chargerDonnees();
    } catch (err) {
      setErreur(err.response?.data?.detail || "Erreur lors du refus de la demande.");
    } finally {
      setEnCours(null);
    }
  };

  if (accesRefuse) {
    return (
      <div className="pg">
        <div className="pg-message erreur">Accès réservé aux administrateurs.</div>
      </div>
    );
  }

  const formaterDate = (iso) => (iso ? new Date(iso.endsWith("Z") ? iso : `${iso}Z`).toLocaleString("fr-FR") : "");

  return (
    <div className="pg">
      <div className="pg-entete">
        <div>
          <h1>Suppressions de sites</h1>
          <p>Un délégué ne supprime pas un site : il en fait la demande, que tu valides ou refuses ici.</p>
        </div>
      </div>

      {erreur && <div className="pg-message erreur">{erreur}</div>}

      <div className="pg-carte">
        <h2>Demandes en attente</h2>
        <p className="pg-aide">{demandes.length} demande(s) à traiter</p>
        <div className="pg-table-cadre">
          <table className="pg-table">
            <thead>
              <tr>
                <th>Site</th>
                <th>Demandée par</th>
                <th>Motif</th>
                <th>Équipements</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {demandes.map((s) => (
                <tr key={s.id}>
                  <td>
                    <strong>{s.nom}</strong>
                    <div className="secondaire">{[s.ville, s.quartier, s.pays].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td>
                    {s.suppression_demandee_par}
                    <div className="secondaire">{formaterDate(s.suppression_demandee_le)}</div>
                  </td>
                  <td className="secondaire">{s.suppression_motif || "—"}</td>
                  <td>{nbEquipements(s.id)}</td>
                  <td>
                    <div className="pg-actions">
                      <button type="button" className="pg-btn secondaire petit" onClick={() => navigate(`/carte/${encodeURIComponent(s.pays)}?site=${s.id}`)}>
                        Voir
                      </button>
                      <button type="button" className="pg-btn secondaire petit" disabled={enCours === s.id} onClick={() => refuser(s)}>
                        Refuser
                      </button>
                      <button type="button" className="pg-btn danger petit" disabled={enCours === s.id} onClick={() => valider(s)}>
                        Valider la suppression
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {demandes.length === 0 && <div className="pg-vide">Aucune demande de suppression en attente.</div>}
        </div>
      </div>
    </div>
  );
}

export default SuppressionsSites;
