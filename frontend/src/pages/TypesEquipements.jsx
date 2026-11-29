import { useEffect, useState } from "react";
import api from "../services/api";
import "./admin.css";

function TypesEquipements() {
  const [types, setTypes] = useState([]);
  const [fichiersChoisis, setFichiersChoisis] = useState({});
  const [erreur, setErreur] = useState("");
  const [message, setMessage] = useState("");

  const token = localStorage.getItem("token");
  const headers = { Authorization: `Bearer ${token}` };
  const apiUrl = import.meta.env.VITE_API_URL || ""; // vide = même origine (nginx relaie /uploads)

  const chargerTypes = async () => {
    try {
      const res = await api.get("/api/type-equipements/", { headers });
      setTypes(res.data);
    } catch (err) {
      setErreur("Impossible de charger les types d'équipement.");
    }
  };

  useEffect(() => {
    chargerTypes();
  }, []);

  const handleChoixFichier = (typeId, fichier) => {
    setFichiersChoisis({ ...fichiersChoisis, [typeId]: fichier });
  };

  const uploaderIcone = async (typeId) => {
    const fichier = fichiersChoisis[typeId];
    if (!fichier) return;
    setErreur("");
    setMessage("");
    const formData = new FormData();
    formData.append("fichier", fichier);
    try {
      await api.post(`/api/type-equipements/${typeId}/icone`, formData, {
        headers: { ...headers, "Content-Type": "multipart/form-data" },
      });
      setMessage("Icône mise à jour avec succès.");
      chargerTypes();
    } catch (err) {
      if (err.response?.status === 403) {
        setErreur("Accès réservé aux administrateurs.");
      } else {
        setErreur("Erreur lors de l'upload de l'icône.");
      }
    }
  };

  return (
    <div className="pg">
      <div className="pg-entete">
        <div>
          <h1>Icônes des types</h1>
          <p>Associe une icône personnalisée à un type d'équipement, quand aucune icône adaptée n'est trouvée automatiquement.</p>
        </div>
      </div>
      {erreur && <div className="pg-message erreur">{erreur}</div>}
      {message && <div className="pg-message succes">{message}</div>}

      <div className="pg-carte">
        <h2>Types d'équipement</h2>
        <p className="pg-aide">{types.length} type(s)</p>
        <div className="pg-table-cadre">
          <table className="pg-table">
            <thead>
              <tr>
                <th style={{ width: 90 }}>Icône</th>
                <th>Type</th>
                <th>Nouvelle image</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {types.map((t) => (
                <tr key={t.id}>
                  <td>
                    {t.icone ? (
                      <img src={`${apiUrl}${t.icone}`} alt={t.libelle} style={{ width: 36, height: 36, objectFit: "contain", display: "block" }} />
                    ) : (
                      <span className="pg-badge">Aucune</span>
                    )}
                  </td>
                  <td><strong>{t.libelle}</strong></td>
                  <td>
                    <input type="file" accept="image/*" onChange={(e) => handleChoixFichier(t.id, e.target.files[0])} style={{ border: "none", padding: 0 }} />
                  </td>
                  <td>
                    <div className="pg-actions">
                      <button type="button" className="pg-btn petit" disabled={!fichiersChoisis[t.id]} onClick={() => uploaderIcone(t.id)}>Envoyer l'icône</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {types.length === 0 && <div className="pg-vide">Aucun type d'équipement.</div>}
        </div>
      </div>
    </div>
  );
}

export default TypesEquipements;