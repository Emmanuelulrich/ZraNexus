import { useEffect, useState } from "react";
import api from "../services/api";
import ImportZabbix from "../components/ImportZabbix";
import "./admin.css";

function messageApi(err, defaut) {
  const detail = err?.response?.data?.detail;
  return typeof detail === "string" ? detail : defaut;
}

function ServeursZabbix() {
  const [serveurs, setServeurs] = useState([]);
  const [sites, setSites] = useState([]);
  const [onglet, setOnglet] = useState("liste");
  const [equipements, setEquipements] = useState([]);
  const [erreur, setErreur] = useState("");
  const [accesRefuse, setAccesRefuse] = useState(false);
  const [form, setForm] = useState({ nom: "", adresse_ip: "", adresse_mac: "", site_id: "", description: "" });
  const [edition, setEdition] = useState(null); // { id, nom, adresse_ip, adresse_mac, site_id, description }
  const [configApi, setConfigApi] = useState(null); // { serveur, url_api, jeton_api, verifier_tls }
  const [serveurImport, setServeurImport] = useState(null);
  const [infoApi, setInfoApi] = useState({}); // serveur_id -> texte du dernier test

  const token = localStorage.getItem("token");
  const headers = { Authorization: `Bearer ${token}` };

  const charger = async () => {
    try {
      const [serveursRes, sitesRes, equipementsRes] = await Promise.all([
        api.get("/api/serveurs-zabbix/", { headers }),
        api.get("/api/sites", { headers }),
        api.get("/api/equipements", { headers }),
      ]);
      setServeurs(serveursRes.data);
      setSites(sitesRes.data);
      setEquipements(equipementsRes.data);
    } catch (err) {
      if (err.response?.status === 403) {
        setAccesRefuse(true);
      } else {
        setErreur("Impossible de charger les serveurs Zabbix.");
      }
    }
  };

  useEffect(() => {
    charger();
    // Le statut est rafraîchi automatiquement toutes les 30 secondes
    const minuteur = setInterval(charger, 30000);
    return () => clearInterval(minuteur);
  }, []);

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post(
        "/api/serveurs-zabbix/",
        {
          nom: form.nom,
          adresse_ip: form.adresse_ip.trim(),
          adresse_mac: form.adresse_mac.trim() || null,
          site_id: parseInt(form.site_id),
          description: form.description || null,
        },
        { headers }
      );
      setErreur("");
      setForm({ nom: "", adresse_ip: "", adresse_mac: "", site_id: "", description: "" });
      setOnglet("liste");
      charger();
    } catch (err) {
      setErreur(messageApi(err, "Erreur lors de la création du serveur."));
    }
  };

  const supprimerServeur = async (id) => {
    if (!window.confirm("Supprimer ce serveur Zabbix (il disparaîtra aussi de la carte) ?")) return;
    try {
      await api.delete(`/api/serveurs-zabbix/${id}`, { headers });
      charger();
    } catch (err) {
      setErreur("Erreur lors de la suppression.");
    }
  };

  const placerSurCarte = async (serveur, siteId) => {
    if (!siteId) return;
    try {
      await api.put(`/api/serveurs-zabbix/${serveur.id}`, { site_id: parseInt(siteId) }, { headers });
      setErreur("");
      charger();
    } catch (err) {
      setErreur(messageApi(err, "Erreur lors du placement sur la carte."));
    }
  };

  const ouvrirEdition = (serveur) => {
    setErreur("");
    setEdition({
      id: serveur.id,
      nom: serveur.nom || "",
      adresse_ip: serveur.adresse_ip || "",
      adresse_ip_initiale: serveur.adresse_ip || "",
      adresse_mac: serveur.adresse_mac || "",
      site_id: serveur.site_id ? String(serveur.site_id) : "",
      description: serveur.description || "",
      erreur: "",
    });
  };

  const enregistrerEdition = async (e) => {
    e.preventDefault();
    try {
      await api.put(
        `/api/serveurs-zabbix/${edition.id}`,
        {
          nom: edition.nom.trim(),
          adresse_ip: edition.adresse_ip.trim(),
          adresse_mac: edition.adresse_mac.trim() || null,
          site_id: edition.site_id ? parseInt(edition.site_id) : null,
          description: edition.description.trim() || null,
        },
        { headers }
      );
      setEdition(null);
      setErreur("");
      charger();
    } catch (err) {
      setEdition((ed) => ({ ...ed, erreur: messageApi(err, "Erreur lors de la modification du serveur.") }));
    }
  };

  const enregistrerApi = async (e) => {
    e.preventDefault();
    try {
      await api.put(
        `/api/serveurs-zabbix/${configApi.serveur.id}`,
        {
          url_api: configApi.url_api.trim() || null,
          // vide : on garde le jeton déjà enregistré (il n'est jamais réaffiché)
          jeton_api: configApi.jeton_api.trim() || null,
          verifier_tls: configApi.verifier_tls,
        },
        { headers }
      );
      setConfigApi(null);
      setErreur("");
      charger();
    } catch (err) {
      setErreur(messageApi(err, "Erreur lors de l'enregistrement de l'API."));
    }
  };

  const testerApi = async (serveur) => {
    setInfoApi((i) => ({ ...i, [serveur.id]: "Test en cours…" }));
    try {
      const res = await api.post(`/api/serveurs-zabbix/${serveur.id}/tester-api`, {}, { headers });
      setInfoApi((i) => ({ ...i, [serveur.id]: `✔ Zabbix ${res.data.version}, ${res.data.nb_hotes} hôte(s)` }));
    } catch (err) {
      setInfoApi((i) => ({ ...i, [serveur.id]: `✖ ${messageApi(err, "API injoignable")}` }));
    }
  };

  const nomDuSite = (siteId) => {
    const site = sites.find((s) => s.id === siteId);
    return site ? site.nom : null;
  };

  const statutDuServeur = (serveur) => {
    const equipement = equipements.find((eq) => eq.id === serveur.equipement_id);
    return equipement ? equipement.statut : null;
  };

  if (accesRefuse) {
    return <div className="pg"><div className="pg-message erreur">Accès réservé aux administrateurs.</div></div>;
  }

  return (
    <div className="pg">
      <div className="pg-entete">
        <div>
          <h1>Serveurs Zabbix</h1>
          <p>Seuls ces serveurs peuvent envoyer des alertes à ZraNexus. Le bouton « API » permet d'importer leurs équipements.</p>
        </div>
      </div>

      <div className="pg-onglets" role="tablist">
        <button type="button" role="tab" aria-selected={onglet === "liste"} onClick={() => setOnglet("liste")}>
          Serveurs <span className="pg-compteur">{serveurs.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={onglet === "ajout"} onClick={() => setOnglet("ajout")}>
          + Ajouter un serveur
        </button>
      </div>

      {erreur && <div className="pg-message erreur">{erreur}</div>}

      {onglet === "ajout" ? (
        <form onSubmit={handleSubmit} className="pg-carte" style={{ maxWidth: 760 }}>
          <h2>Nouveau serveur Zabbix</h2>
          <p className="pg-aide">L'adresse IP sert à reconnaître le serveur quand il envoie une alerte.</p>
          <div className="pg-grille">
            <label className="pg-champ">
              Nom du serveur
              <input name="nom" value={form.nom} onChange={handleChange} required />
            </label>
            <label className="pg-champ">
              Adresse IP
              <input name="adresse_ip" value={form.adresse_ip} onChange={handleChange} required placeholder="192.168.1.5" />
            </label>
            <label className="pg-champ">
              Adresse MAC <small>(facultatif)</small>
              <input name="adresse_mac" value={form.adresse_mac} onChange={handleChange} />
            </label>
            <label className="pg-champ">
              Site
              <select name="site_id" value={form.site_id} onChange={handleChange} required>
                <option value="">Choisir le site du serveur…</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.nom}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="pg-champ" style={{ marginTop: 14 }}>
            Description <small>(facultatif)</small>
            <input name="description" value={form.description} onChange={handleChange} />
          </label>
          <div className="pg-actions" style={{ marginTop: 22 }}>
            <button type="button" className="pg-btn secondaire" onClick={() => setOnglet("liste")}>Annuler</button>
            <button type="submit" className="pg-btn">Ajouter le serveur</button>
          </div>
        </form>
      ) : (
        <div className="pg-carte">
          <h2>Serveurs autorisés</h2>
          <p className="pg-aide">{serveurs.length} serveur(s)</p>
          <div className="pg-table-cadre">
            <table className="pg-table">
              <thead>
                <tr>
                  <th>Serveur</th>
                  <th>Adresse MAC</th>
                  <th>Site</th>
                  <th>Statut</th>
                  <th>API Zabbix</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {serveurs.map((s) => {
                  const statut = statutDuServeur(s);
                  const sitePlace = s.equipement_id && nomDuSite(s.site_id);
                  return (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.nom}</strong>
                        <div className="mono secondaire">{s.adresse_ip}</div>
                        {s.description && <div className="secondaire" style={{ fontSize: 12.5 }}>{s.description}</div>}
                      </td>
                      <td>
                        <span className={s.adresse_mac ? "mono secondaire" : "secondaire"}>{s.adresse_mac || "Non renseignée"}</span>
                      </td>
                      <td>
                        {sitePlace ? (
                          sitePlace
                        ) : (
                          <select defaultValue="" onChange={(e) => placerSurCarte(s, e.target.value)} style={{ height: 34, padding: "0 8px" }}>
                            <option value="">Placer sur la carte…</option>
                            {sites.map((site) => (
                              <option key={site.id} value={site.id}>{site.nom}</option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td>
                        {statut && (
                          <span className={`pg-badge ${statut === "disponible" ? "vert" : "rouge"}`}>
                            {statut === "disponible" ? "Disponible" : "Indisponible"}
                          </span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button type="button" className="pg-btn secondaire petit" onClick={() => setConfigApi({ serveur: s, url_api: s.url_api || `http://${s.adresse_ip}/zabbix`, jeton_api: "", verifier_tls: s.verifier_tls !== false })}>
                            {s.api_configuree ? "API ✔" : "Configurer l'API"}
                          </button>
                          {s.api_configuree && <button type="button" className="pg-btn secondaire petit" onClick={() => testerApi(s)}>Tester</button>}
                          {s.api_configuree && <button type="button" className="pg-btn petit" onClick={() => setServeurImport(s)}>Hôtes Zabbix</button>}
                        </div>
                        {infoApi[s.id] && <div style={{ fontSize: 12, marginTop: 6, fontWeight: 600, color: infoApi[s.id].startsWith("✖") ? "#dc2626" : "#16a34a" }}>{infoApi[s.id]}</div>}
                      </td>
                      <td>
                        <div className="pg-actions">
                          <button type="button" className="pg-btn secondaire petit" onClick={() => ouvrirEdition(s)}>Modifier</button>
                          <button type="button" className="pg-btn danger petit" onClick={() => supprimerServeur(s.id)}>Supprimer</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {serveurs.length === 0 && <div className="pg-vide">Aucun serveur Zabbix configuré.</div>}
          </div>
        </div>
      )}

      {edition && (
        <div className="pg-voile" style={{ zIndex: 1500 }} onClick={() => setEdition(null)}>
          <form className="pg-fenetre" onSubmit={enregistrerEdition} onClick={(e) => e.stopPropagation()}>
            <h2>Modifier le serveur « {edition.nom || "sans nom"} »</h2>
            {edition.erreur && <div className="pg-message erreur">{edition.erreur}</div>}
            <label className="pg-champ" style={{ marginBottom: 14 }}>
              Nom du serveur
              <input value={edition.nom} onChange={(e) => setEdition({ ...edition, nom: e.target.value })} required />
            </label>
            <label className="pg-champ" style={{ marginBottom: 14 }}>
              Adresse IP
              <input value={edition.adresse_ip} onChange={(e) => setEdition({ ...edition, adresse_ip: e.target.value })} required placeholder="192.168.1.5" />
              {edition.adresse_ip.trim() !== edition.adresse_ip_initiale && (
                <small>Les alertes ne seront acceptées que depuis cette nouvelle adresse. Si l'adresse de l'API contenait l'ancienne IP, elle sera mise à jour.</small>
              )}
            </label>
            <label className="pg-champ" style={{ marginBottom: 14 }}>
              Adresse MAC <small>(facultatif)</small>
              <input value={edition.adresse_mac} onChange={(e) => setEdition({ ...edition, adresse_mac: e.target.value })} placeholder="AA:BB:CC:DD:EE:FF" />
            </label>
            <label className="pg-champ" style={{ marginBottom: 14 }}>
              Site
              <select value={edition.site_id} onChange={(e) => setEdition({ ...edition, site_id: e.target.value })} required>
                <option value="">Choisir le site du serveur…</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>{site.nom}</option>
                ))}
              </select>
            </label>
            <label className="pg-champ" style={{ marginBottom: 14 }}>
              Description <small>(facultatif)</small>
              <input value={edition.description} onChange={(e) => setEdition({ ...edition, description: e.target.value })} />
            </label>
            <div className="pg-actions">
              <button type="button" className="pg-btn secondaire" onClick={() => setEdition(null)}>Annuler</button>
              <button type="submit" className="pg-btn">Enregistrer</button>
            </div>
          </form>
        </div>
      )}

      {configApi && (
        <div className="pg-voile" style={{ zIndex: 1500 }} onClick={() => setConfigApi(null)}>
          <form className="pg-fenetre" onSubmit={enregistrerApi} onClick={(e) => e.stopPropagation()}>
            <h2>API du serveur « {configApi.serveur.nom} »</h2>
            <label className="pg-champ" style={{ marginBottom: 14 }}>
              Adresse de l'interface web Zabbix
              <input value={configApi.url_api} onChange={(e) => setConfigApi({ ...configApi, url_api: e.target.value })} placeholder="http://192.168.1.5/zabbix" required />
            </label>
            <label className="pg-champ" style={{ marginBottom: 14 }}>
              Jeton d'API
              <input
                type="password"
                value={configApi.jeton_api}
                onChange={(e) => setConfigApi({ ...configApi, jeton_api: e.target.value })}
                placeholder={configApi.serveur.api_configuree ? "(vide = garder le jeton actuel)" : "Jeton créé dans Zabbix"}
                required={!configApi.serveur.api_configuree}
                autoComplete="off"
              />
              <small>Dans Zabbix : Utilisateurs → Jetons d'API → Créer un jeton, pour un utilisateur qui peut lire les hôtes (un rôle en lecture suffit).</small>
            </label>
            <label className="pg-interrupteur">
              <input type="checkbox" checked={configApi.verifier_tls} onChange={(e) => setConfigApi({ ...configApi, verifier_tls: e.target.checked })} />
              Vérifier le certificat HTTPS (décoche pour un certificat auto-signé)
            </label>
            <div className="pg-actions">
              <button type="button" className="pg-btn secondaire" onClick={() => setConfigApi(null)}>Annuler</button>
              <button type="submit" className="pg-btn">Enregistrer</button>
            </div>
          </form>
        </div>
      )}

      {serveurImport && <ImportZabbix serveur={serveurImport} sites={sites} onFermer={() => { setServeurImport(null); charger(); }} />}
    </div>
  );
}

export default ServeursZabbix;
