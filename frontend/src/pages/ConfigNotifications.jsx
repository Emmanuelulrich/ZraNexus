import { useEffect, useState } from "react";
import api from "../services/api";
import "./admin.css";

function ConfigNotifications() {
  const [config, setConfig] = useState(null);
  const [erreur, setErreur] = useState("");
  const [accesRefuse, setAccesRefuse] = useState(false);
  const [enregistrement, setEnregistrement] = useState(false);
  const [messageSucces, setMessageSucces] = useState("");

  const token = localStorage.getItem("token");
  const headers = { Authorization: `Bearer ${token}` };

  const chargerConfig = async () => {
    try {
      const res = await api.get("/api/config/notifications/", { headers });
      setConfig(res.data);
    } catch (err) {
      if (err.response?.status === 403) {
        setAccesRefuse(true);
      } else {
        setErreur("Impossible de charger la configuration.");
      }
    }
  };

  useEffect(() => {
    chargerConfig();
  }, []);

  const handleChange = (e) => {
    const { name, type, value, checked } = e.target;
    setConfig({ ...config, [name]: type === "checkbox" ? checked : value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setEnregistrement(true);
    setMessageSucces("");
    try {
      const donnees = {
        active: config.active,
        destinataires: config.destinataires,
        gravite_indisponibilite: config.gravite_indisponibilite,
        seuil_priorite_basse: parseInt(config.seuil_priorite_basse),
        seuil_priorite_normale: parseInt(config.seuil_priorite_normale),
        seuil_priorite_haute: parseInt(config.seuil_priorite_haute),
        seuil_priorite_critique: parseInt(config.seuil_priorite_critique),
        seuil_site: parseInt(config.seuil_site),
      };
      const res = await api.put("/api/config/notifications/", donnees, { headers });
      setConfig(res.data);
      setMessageSucces("Configuration enregistrée avec succès.");
    } catch (err) {
      setErreur("Erreur lors de l'enregistrement.");
    } finally {
      setEnregistrement(false);
    }
  };

  if (accesRefuse) {
    return <div className="pg"><div className="pg-message erreur">Accès réservé aux administrateurs.</div></div>;
  }

  if (!config) {
    return <div className="pg"><p className="pg-aide">Chargement…</p></div>;
  }

  const NIVEAUX = [
    [1, "1 : Information et plus"],
    [2, "2 : Avertissement et plus"],
    [3, "3 : Moyenne et plus"],
    [4, "4 : Élevée et plus"],
    [5, "5 : Catastrophe uniquement"],
  ];

  return (
    <div className="pg">
      <div className="pg-entete">
        <div>
          <h1>Notifications e-mail</h1>
          <p>Qui est prévenu, et à partir de quelle gravité (1 = information, 5 = catastrophe).</p>
        </div>
      </div>

      {erreur && <div className="pg-message erreur">{erreur}</div>}
      {messageSucces && <div className="pg-message succes">{messageSucces}</div>}

      <form onSubmit={handleSubmit}>
        <div className="pg-grille-2">
          <div className="pg-carte">
            <h2>Envoi des e-mails</h2>
            <p className="pg-aide">Les alertes sont envoyées à toutes les adresses de la liste.</p>
            <label className="pg-interrupteur" style={{ marginBottom: 18 }}>
              <input type="checkbox" name="active" checked={config.active} onChange={handleChange} />
              {config.active ? "Notifications activées" : "Notifications désactivées"}
            </label>
            <label className="pg-champ" style={{ marginBottom: 16 }}>
              Destinataires
              <input name="destinataires" value={config.destinataires} onChange={handleChange} placeholder="admin@exemple.com, autre@exemple.com" />
              <small>Plusieurs adresses : sépare-les par des virgules.</small>
            </label>
            <label className="pg-champ">
              Gravité d'un équipement qui devient indisponible
              <select name="gravite_indisponibilite" value={config.gravite_indisponibilite} onChange={handleChange}>
                <option value="information">Information (1)</option>
                <option value="avertissement">Avertissement (2)</option>
                <option value="moyenne">Moyenne (3)</option>
                <option value="elevee">Élevée (4)</option>
                <option value="catastrophe">Catastrophe (5)</option>
              </select>
            </label>
          </div>

          <div className="pg-carte">
            <h2>Seuils par priorité</h2>
            <p className="pg-aide">Gravité minimale pour envoyer un e-mail. Plus le seuil est bas, plus il y a d'e-mails.</p>
            <div style={{ display: "grid", gap: 14 }}>
              {[
                ["seuil_priorite_basse", "Priorité basse"],
                ["seuil_priorite_normale", "Priorité normale"],
                ["seuil_priorite_haute", "Priorité haute"],
                ["seuil_priorite_critique", "Priorité critique"],
                ["seuil_site", "Alerte sur un site (sans équipement précis)"],
              ].map(([champ, label]) => (
                <label key={champ} className="pg-champ">
                  {label}
                  <select name={champ} value={config[champ]} onChange={handleChange}>
                    {NIVEAUX.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="pg-actions">
          <button type="submit" className="pg-btn" disabled={enregistrement}>
            {enregistrement ? "Enregistrement…" : "Enregistrer les réglages"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default ConfigNotifications;