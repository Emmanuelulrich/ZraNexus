import { useEffect, useState } from "react";
import api from "../services/api";
import "./admin.css";

function GestionComptes() {
  const [utilisateurs, setUtilisateurs] = useState([]);
  const [sites, setSites] = useState([]);
  const [erreur, setErreur] = useState("");
  const [accesRefuse, setAccesRefuse] = useState(false);
  const [onglet, setOnglet] = useState("comptes");

  const [form, setForm] = useState({ identifiant: "", mot_de_passe: "", role: "delegue", site_ids: [] });

  const [utilisateurEnModification, setUtilisateurEnModification] = useState(null);
  const [formModif, setFormModif] = useState({ identifiant: "", mot_de_passe: "" });

  const [utilisateurEnPermissions, setUtilisateurEnPermissions] = useState(null);
  const [siteIdsSelectionnes, setSiteIdsSelectionnes] = useState([]);

  const token = localStorage.getItem("token");
  const headers = { Authorization: `Bearer ${token}` };

  const chargerDonnees = async () => {
    try {
      const [usersRes, sitesRes] = await Promise.all([
        api.get("/users/", { headers }),
        api.get("/api/sites", { headers }),
      ]);
      setUtilisateurs(usersRes.data);
      setSites(sitesRes.data);
    } catch (err) {
      if (err.response?.status === 403) {
        setAccesRefuse(true);
      } else {
        setErreur("Impossible de charger les comptes.");
      }
    }
  };

  useEffect(() => {
    chargerDonnees();
  }, []);

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const toggleSiteCreation = (siteId) => {
    setForm((prev) => ({
      ...prev,
      site_ids: prev.site_ids.includes(siteId)
        ? prev.site_ids.filter((id) => id !== siteId)
        : [...prev.site_ids, siteId],
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post("/users/", form, { headers });
      setForm({ identifiant: "", mot_de_passe: "", role: "delegue", site_ids: [] });
      setErreur("");
      setOnglet("comptes");
      chargerDonnees();
    } catch (err) {
      setErreur(err.response?.data?.detail || "Erreur lors de la création du compte.");
    }
  };

  const supprimerUtilisateur = async (id) => {
    if (!window.confirm("Supprimer ce compte ?")) return;
    try {
      await api.delete(`/users/${id}`, { headers });
      chargerDonnees();
    } catch (err) {
      setErreur(err.response?.data?.detail || "Erreur lors de la suppression.");
    }
  };

  const ouvrirModification = (utilisateur) => {
    setUtilisateurEnModification(utilisateur);
    setFormModif({ identifiant: utilisateur.identifiant, mot_de_passe: "" });
  };

  const handleChangeModif = (e) => {
    setFormModif({ ...formModif, [e.target.name]: e.target.value });
  };

  const handleSubmitModif = async (e) => {
    e.preventDefault();
    try {
      const payload = { identifiant: formModif.identifiant };
      if (formModif.mot_de_passe) payload.mot_de_passe = formModif.mot_de_passe;
      await api.put(`/users/${utilisateurEnModification.id}`, payload, { headers });
      setUtilisateurEnModification(null);
      chargerDonnees();
    } catch (err) {
      setErreur(err.response?.data?.detail || "Erreur lors de la modification.");
    }
  };

  const ouvrirPermissions = (utilisateur) => {
    setUtilisateurEnPermissions(utilisateur);
    setSiteIdsSelectionnes(utilisateur.site_ids || []);
  };

  const toggleSitePermission = (siteId) => {
    setSiteIdsSelectionnes((prev) =>
      prev.includes(siteId) ? prev.filter((id) => id !== siteId) : [...prev, siteId]
    );
  };

  const enregistrerPermissions = async () => {
    try {
      await api.put(`/users/${utilisateurEnPermissions.id}/permissions`, siteIdsSelectionnes, { headers });
      setUtilisateurEnPermissions(null);
      chargerDonnees();
    } catch (err) {
      setErreur("Erreur lors de la mise à jour des permissions.");
    }
  };

  const nomsDesSites = (siteIds) =>
    siteIds.length === 0
      ? "Aucun"
      : siteIds.map((id) => sites.find((s) => s.id === id)?.nom || `#${id}`).join(", ");

  if (accesRefuse) {
    return (
      <div className="pg">
        <div className="pg-message erreur">Accès réservé aux administrateurs.</div>
      </div>
    );
  }

  const LIBELLES_ROLE = { admin: "Administrateur", delegue: "Délégué" };

  return (
    <div className="pg">
      <div className="pg-entete">
        <div>
          <h1>Gestion des comptes</h1>
          <p>Les administrateurs voient tout ; un délégué ne voit que les sites qui lui sont autorisés.</p>
        </div>
      </div>

      <div className="pg-onglets" role="tablist">
        <button type="button" role="tab" aria-selected={onglet === "comptes"} onClick={() => setOnglet("comptes")}>
          Comptes <span className="pg-compteur">{utilisateurs.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={onglet === "nouveau"} onClick={() => setOnglet("nouveau")}>
          + Nouveau compte
        </button>
      </div>

      {erreur && <div className="pg-message erreur">{erreur}</div>}

      {onglet === "nouveau" ? (
        <form onSubmit={handleSubmit} className="pg-carte" style={{ maxWidth: 760 }}>
          <h2>Créer un sous-compte</h2>
          <p className="pg-aide">Choisis le rôle et les sites que cette personne pourra consulter.</p>
          <div className="pg-grille">
            <label className="pg-champ">
              Identifiant
              <input name="identifiant" value={form.identifiant} onChange={handleChange} required autoComplete="off" />
            </label>
            <label className="pg-champ">
              Mot de passe
              <input name="mot_de_passe" type="password" value={form.mot_de_passe} onChange={handleChange} required autoComplete="new-password" />
            </label>
            <label className="pg-champ">
              Rôle
              <select name="role" value={form.role} onChange={handleChange}>
                <option value="delegue">Délégué</option>
                <option value="admin">Administrateur</option>
              </select>
            </label>
          </div>

          <div className="pg-champ" style={{ marginTop: 18 }}>
            Sites autorisés
            <div className="pg-puces">
              {sites.map((s) => (
                <label key={s.id} className="pg-puce-choix">
                  <input type="checkbox" checked={form.site_ids.includes(s.id)} onChange={() => toggleSiteCreation(s.id)} />
                  {s.nom}
                </label>
              ))}
              {sites.length === 0 && <small>Aucun site pour le moment.</small>}
            </div>
          </div>

          <div className="pg-actions" style={{ marginTop: 22 }}>
            <button type="button" className="pg-btn secondaire" onClick={() => setOnglet("comptes")}>Annuler</button>
            <button type="submit" className="pg-btn">Créer le compte</button>
          </div>
        </form>
      ) : (
        <div className="pg-carte">
          <h2>Comptes existants</h2>
          <p className="pg-aide">{utilisateurs.length} compte(s) enregistré(s)</p>
          <div className="pg-table-cadre">
            <table className="pg-table">
              <thead>
                <tr>
                  <th>Utilisateur</th>
                  <th>Rôle</th>
                  <th>Sites autorisés</th>
                  <th style={{ textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {utilisateurs.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <span className="pg-avatar" aria-hidden="true">{(u.identifiant || "?").charAt(0).toUpperCase()}</span>
                      <strong>{u.identifiant}</strong>
                    </td>
                    <td>
                      <span className={`pg-badge ${u.role === "admin" ? "bleu" : ""}`}>{LIBELLES_ROLE[u.role] || u.role}</span>
                    </td>
                    <td className="secondaire">{u.role === "admin" ? "Tous les sites" : nomsDesSites(u.site_ids || [])}</td>
                    <td>
                      <div className="pg-actions">
                        <button type="button" className="pg-btn secondaire petit" onClick={() => ouvrirModification(u)}>Identifiants</button>
                        <button type="button" className="pg-btn secondaire petit" onClick={() => ouvrirPermissions(u)}>Sites</button>
                        <button type="button" className="pg-btn danger petit" onClick={() => supprimerUtilisateur(u.id)}>Supprimer</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {utilisateurs.length === 0 && <div className="pg-vide">Aucun compte.</div>}
          </div>
        </div>
      )}

      {utilisateurEnModification && (
        <div className="pg-voile" onClick={() => setUtilisateurEnModification(null)}>
          <form className="pg-fenetre" onSubmit={handleSubmitModif} onClick={(e) => e.stopPropagation()}>
            <h2>Modifier : {utilisateurEnModification.identifiant}</h2>
            <label className="pg-champ" style={{ marginBottom: 14 }}>
              Identifiant
              <input name="identifiant" value={formModif.identifiant} onChange={handleChangeModif} required />
            </label>
            <label className="pg-champ">
              Nouveau mot de passe
              <input name="mot_de_passe" type="password" value={formModif.mot_de_passe} onChange={handleChangeModif} autoComplete="new-password" />
              <small>Laisser vide pour ne pas le changer.</small>
            </label>
            <div className="pg-actions">
              <button type="button" className="pg-btn secondaire" onClick={() => setUtilisateurEnModification(null)}>Annuler</button>
              <button type="submit" className="pg-btn">Enregistrer</button>
            </div>
          </form>
        </div>
      )}

      {utilisateurEnPermissions && (
        <div className="pg-voile" onClick={() => setUtilisateurEnPermissions(null)}>
          <div className="pg-fenetre" onClick={(e) => e.stopPropagation()}>
            <h2>Sites autorisés : {utilisateurEnPermissions.identifiant}</h2>
            <div className="pg-puces">
              {sites.map((s) => (
                <label key={s.id} className="pg-puce-choix">
                  <input type="checkbox" checked={siteIdsSelectionnes.includes(s.id)} onChange={() => toggleSitePermission(s.id)} />
                  {s.nom}
                </label>
              ))}
            </div>
            <div className="pg-actions">
              <button type="button" className="pg-btn secondaire" onClick={() => setUtilisateurEnPermissions(null)}>Annuler</button>
              <button type="button" className="pg-btn" onClick={enregistrerPermissions}>Enregistrer</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default GestionComptes;