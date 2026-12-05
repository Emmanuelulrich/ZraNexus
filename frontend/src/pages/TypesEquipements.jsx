import { useEffect, useState } from "react";
import api from "../services/api";
import { urlIconeEquipement } from "../utils/iconesEquipements";
import "./admin.css";

function TypesEquipements() {
  const [types, setTypes] = useState([]);
  const [fichiersChoisis, setFichiersChoisis] = useState({});
  const [apercus, setApercus] = useState({}); // typeId -> URL locale de l'image choisie, avant envoi
  const [enCours, setEnCours] = useState(null);
  const [erreur, setErreur] = useState("");
  const [message, setMessage] = useState("");

  const token = localStorage.getItem("token");
  const headers = { Authorization: `Bearer ${token}` };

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const oublierChoix = (typeId) => {
    if (apercus[typeId]) URL.revokeObjectURL(apercus[typeId]);
    setFichiersChoisis((f) => ({ ...f, [typeId]: undefined }));
    setApercus((a) => ({ ...a, [typeId]: undefined }));
  };

  const handleChoixFichier = (typeId, fichier) => {
    if (apercus[typeId]) URL.revokeObjectURL(apercus[typeId]);
    setFichiersChoisis((f) => ({ ...f, [typeId]: fichier }));
    setApercus((a) => ({ ...a, [typeId]: fichier ? URL.createObjectURL(fichier) : undefined }));
  };

  const messageErreur = (err, defaut) =>
    err.response?.status === 403 ? "Accès réservé aux administrateurs." : err.response?.data?.detail || defaut;

  const uploaderIcone = async (type) => {
    const fichier = fichiersChoisis[type.id];
    if (!fichier) return;
    setErreur("");
    setMessage("");
    setEnCours(type.id);
    const formData = new FormData();
    formData.append("fichier", fichier);
    try {
      await api.post(`/api/type-equipements/${type.id}/icone`, formData, {
        headers: { ...headers, "Content-Type": "multipart/form-data" },
      });
      oublierChoix(type.id);
      setMessage(`Icône de « ${type.libelle} » mise à jour.`);
      chargerTypes();
    } catch (err) {
      setErreur(messageErreur(err, "Erreur lors de l'envoi de l'icône."));
    } finally {
      setEnCours(null);
    }
  };

  const revenirParDefaut = async (type) => {
    if (!window.confirm(`Supprimer l'icône personnalisée de « ${type.libelle} » et revenir à l'icône par défaut ?`)) return;
    setErreur("");
    setMessage("");
    setEnCours(type.id);
    try {
      await api.delete(`/api/type-equipements/${type.id}/icone`, { headers });
      oublierChoix(type.id);
      setMessage(`« ${type.libelle} » utilise de nouveau l'icône par défaut.`);
      chargerTypes();
    } catch (err) {
      setErreur(messageErreur(err, "Erreur lors de la suppression de l'icône."));
    } finally {
      setEnCours(null);
    }
  };

  const styleIcone = { width: 36, height: 36, objectFit: "contain", display: "block" };

  return (
    <div className="pg">
      <div className="pg-entete">
        <div>
          <h1>Icônes des types</h1>
          <p>
            Chaque type a une icône par défaut, choisie d'après son nom (routeur, switch, pare-feu…). Tu peux la remplacer par
            ta propre image, la changer à tout moment, ou revenir à l'icône par défaut.
          </p>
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
                <th style={{ width: 120 }}>Icône actuelle</th>
                <th>Type</th>
                <th>Nouvelle image</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {types.map((t) => {
                const personnalisee = !!t.icone;
                const apercu = apercus[t.id];
                return (
                  <tr key={t.id}>
                    <td>
                      <img src={urlIconeEquipement(t.libelle, t.icone)} alt={t.libelle} style={styleIcone} />
                      <span className={`pg-badge ${personnalisee ? "bleu" : ""}`} style={{ marginTop: 4, display: "inline-block" }}>
                        {personnalisee ? "Personnalisée" : "Par défaut"}
                      </span>
                    </td>
                    <td><strong>{t.libelle}</strong></td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {apercu && <img src={apercu} alt="Aperçu" title="Aperçu de la nouvelle icône" style={styleIcone} />}
                        <input
                          key={apercu ? "choisi" : "vide"}
                          type="file"
                          accept="image/*"
                          onChange={(e) => handleChoixFichier(t.id, e.target.files[0])}
                          style={{ border: "none", padding: 0 }}
                        />
                      </div>
                    </td>
                    <td>
                      <div className="pg-actions">
                        <button
                          type="button"
                          className="pg-btn petit"
                          disabled={!fichiersChoisis[t.id] || enCours === t.id}
                          onClick={() => uploaderIcone(t)}
                        >
                          {personnalisee ? "Remplacer l'icône" : "Envoyer l'icône"}
                        </button>
                        {apercu && (
                          <button type="button" className="pg-btn secondaire petit" onClick={() => oublierChoix(t.id)}>
                            Annuler
                          </button>
                        )}
                        {personnalisee && (
                          <button
                            type="button"
                            className="pg-btn danger petit"
                            disabled={enCours === t.id}
                            onClick={() => revenirParDefaut(t)}
                          >
                            Revenir à l'icône par défaut
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {types.length === 0 && <div className="pg-vide">Aucun type d'équipement.</div>}
        </div>
      </div>
    </div>
  );
}

export default TypesEquipements;
