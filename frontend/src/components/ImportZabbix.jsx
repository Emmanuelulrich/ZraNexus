import { useEffect, useMemo, useState } from "react";
import api from "../services/api";

// Liste des hôtes d'un serveur Zabbix (lue par son API) et import dans ZraNexus, sans placement automatique :
// l'administrateur les dispose ensuite sur la topologie ou le plan de site.

const TYPES = [
  { categorie: "routeur", libelle: "Routeur" },
  { categorie: "parefeu", libelle: "Pare-feu" },
  { categorie: "switch_l3", libelle: "Switch L3" },
  { categorie: "switch", libelle: "Switch" },
  { categorie: "serveur", libelle: "Serveur" },
  { categorie: "pc", libelle: "PC" },
  { categorie: "imprimante", libelle: "Imprimante" },
  { categorie: "camera_ip", libelle: "Caméra IP" },
];
const cellule = { padding: "5px 6px", borderTop: "1px solid #e2e8f0", verticalAlign: "top" };

function messageApi(err, defaut) {
  const detail = err?.response?.data?.detail;
  return typeof detail === "string" ? detail : defaut;
}

export default function ImportZabbix({ serveur, sites, onFermer }) {
  const headers = { Authorization: `Bearer ${localStorage.getItem("token")}` };
  const [hotes, setHotes] = useState(null);
  const [choix, setChoix] = useState({}); // hostid -> { coche, site_id, categorie }
  const [siteGroupe, setSiteGroupe] = useState(serveur.site_id ? String(serveur.site_id) : "");
  const [recherche, setRecherche] = useState("");
  const [erreur, setErreur] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [resultat, setResultat] = useState(null);

  const charger = async () => {
    setErreur("");
    try {
      const res = await api.get(`/api/serveurs-zabbix/${serveur.id}/hotes`, { headers });
      setHotes(res.data);
      const initial = {};
      res.data.forEach((h) => {
        initial[h.hostid] = { coche: false, site_id: serveur.site_id ? String(serveur.site_id) : "", categorie: h.categorie || "" };
      });
      setChoix(initial);
    } catch (err) {
      setErreur(messageApi(err, "Lecture des hôtes Zabbix impossible."));
      setHotes([]);
    }
  };

  useEffect(() => {
    charger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serveur.id]);

  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return (hotes || []).filter(
      (h) => !q || [h.nom, h.adresse_ip, h.dns, ...h.groupes].filter(Boolean).some((v) => v.toLowerCase().includes(q))
    );
  }, [hotes, recherche]);

  const importables = visibles.filter((h) => !h.equipement?.importe);
  const coches = (hotes || []).filter((h) => choix[h.hostid]?.coche);
  const modifier = (hostid, champ, valeur) => setChoix((c) => ({ ...c, [hostid]: { ...c[hostid], [champ]: valeur } }));

  const toutCocher = (valeur) =>
    setChoix((c) => {
      const suite = { ...c };
      importables.forEach((h) => (suite[h.hostid] = { ...suite[h.hostid], coche: valeur }));
      return suite;
    });

  const appliquerSite = () =>
    setChoix((c) => {
      const suite = { ...c };
      coches.forEach((h) => (suite[h.hostid] = { ...suite[h.hostid], site_id: siteGroupe }));
      return suite;
    });

  const importer = async () => {
    const sansSite = coches.filter((h) => !choix[h.hostid].site_id);
    if (sansSite.length) {
      setErreur(`Choisis le site de : ${sansSite.map((h) => h.nom).join(", ")}`);
      return;
    }
    setEnCours(true);
    setErreur("");
    try {
      const res = await api.post(
        `/api/serveurs-zabbix/${serveur.id}/importer`,
        { hotes: coches.map((h) => ({ hostid: h.hostid, site_id: parseInt(choix[h.hostid].site_id), categorie: choix[h.hostid].categorie || null })) },
        { headers }
      );
      setResultat(res.data);
      await charger();
    } catch (err) {
      setErreur(messageApi(err, "Import impossible."));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1500 }}>
      <div style={{ width: 980, maxWidth: "calc(100% - 24px)", maxHeight: "calc(100% - 24px)", display: "flex", flexDirection: "column", background: "white", borderRadius: 10, boxShadow: "0 4px 20px rgba(0,0,0,.3)", padding: 16, boxSizing: "border-box", fontSize: 13 }}>
        <h3 style={{ margin: "0 0 4px" }}>Hôtes du serveur Zabbix « {serveur.nom} »</h3>
        <p style={{ margin: "0 0 10px", color: "#64748b" }}>
          Coche les hôtes à ajouter dans ZraNexus, vérifie leur site et leur type, puis importe-les. Ils ne sont pas placés automatiquement :
          tu les disposes ensuite sur la topologie ou le plan de site. Les alertes Zabbix de ces hôtes leur seront rattachées.
        </p>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 8 }}>
          <input placeholder="Rechercher (nom, IP, groupe)…" value={recherche} onChange={(e) => setRecherche(e.target.value)} style={{ padding: 6, flex: "1 1 200px" }} />
          <button type="button" onClick={() => toutCocher(true)} style={{ padding: "5px 10px" }}>Tout cocher</button>
          <button type="button" onClick={() => toutCocher(false)} style={{ padding: "5px 10px" }}>Tout décocher</button>
          <span style={{ color: "#64748b" }}>Site pour la sélection :</span>
          <select value={siteGroupe} onChange={(e) => setSiteGroupe(e.target.value)} style={{ padding: 5 }}>
            <option value="">Choisir…</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>{s.nom}</option>
            ))}
          </select>
          <button type="button" onClick={appliquerSite} disabled={!siteGroupe || !coches.length} style={{ padding: "5px 10px" }}>Appliquer</button>
        </div>

        {erreur && <div style={{ background: "#fee2e2", color: "#b91c1c", padding: 8, borderRadius: 6, marginBottom: 8 }}>{erreur}</div>}
        {resultat && (
          <div style={{ background: "#dcfce7", color: "#15803d", padding: 8, borderRadius: 6, marginBottom: 8 }}>
            ✔ {resultat.crees.length} équipement(s) importé(s)
            {resultat.relies.length ? `, ${resultat.relies.length} relié(s) à un équipement existant (${resultat.relies.join(", ")})` : ""}.
            {resultat.ignores.length > 0 && (
              <div style={{ color: "#92400e" }}>Non importés : {resultat.ignores.map((i) => `${i.nom || i.hostid} (${i.raison})`).join(" ; ")}</div>
            )}
            <div style={{ color: "#166534" }}>Place-les maintenant depuis la liste de la Topologie (bouton ＋) ou dans le Plan de site.</div>
          </div>
        )}

        <div style={{ overflowY: "auto", flex: 1, border: "1px solid #e2e8f0", borderRadius: 6 }}>
          {hotes === null ? (
            <div style={{ padding: 12, color: "#64748b" }}>Lecture des hôtes Zabbix…</div>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead style={{ position: "sticky", top: 0, background: "#f8fafc", textAlign: "left", color: "#64748b" }}>
                <tr>
                  <th style={cellule}></th>
                  <th style={cellule}>Hôte Zabbix</th>
                  <th style={cellule}>Adresse</th>
                  <th style={cellule}>Type</th>
                  <th style={cellule}>Site</th>
                  <th style={cellule}>Dans ZraNexus</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((h) => {
                  const c = choix[h.hostid] || {};
                  const importe = h.equipement?.importe;
                  return (
                    <tr key={h.hostid} style={{ background: c.coche ? "#eff6ff" : "white", color: importe ? "#94a3b8" : "inherit" }}>
                      <td style={cellule}>
                        <input type="checkbox" disabled={importe} checked={!!c.coche} onChange={(e) => modifier(h.hostid, "coche", e.target.checked)} />
                      </td>
                      <td style={cellule}>
                        <strong>{h.nom}</strong>
                        {!h.active && <span style={{ color: "#b45309" }}> (désactivé dans Zabbix)</span>}
                        <div style={{ fontSize: 11, color: "#64748b" }}>{h.groupes.join(", ")}</div>
                        {h.modeles.length > 0 && <div style={{ fontSize: 11, color: "#94a3b8" }}>{h.modeles.join(", ")}</div>}
                      </td>
                      <td style={cellule}>
                        {h.adresse_ip || h.dns || <span style={{ color: "#b45309" }}>aucune</span>}
                        {h.adresse_mac && <div style={{ fontSize: 11, color: "#64748b", fontFamily: "monospace" }}>{h.adresse_mac}</div>}
                      </td>
                      <td style={cellule}>
                        <select value={c.categorie || ""} disabled={importe} onChange={(e) => modifier(h.hostid, "categorie", e.target.value)} style={{ padding: 3 }}>
                          <option value="">{h.categorie ? "Choisir…" : "Non déterminé"}</option>
                          {TYPES.map((t) => (
                            <option key={t.categorie} value={t.categorie}>{t.libelle}</option>
                          ))}
                        </select>
                      </td>
                      <td style={cellule}>
                        <select value={c.site_id || ""} disabled={importe} onChange={(e) => modifier(h.hostid, "site_id", e.target.value)} style={{ padding: 3, maxWidth: 160 }}>
                          <option value="">Choisir…</option>
                          {sites.map((s) => (
                            <option key={s.id} value={s.id}>{s.nom}</option>
                          ))}
                        </select>
                      </td>
                      <td style={cellule}>
                        {importe ? (
                          <span style={{ color: "#16a34a" }}>✔ importé</span>
                        ) : h.equipement ? (
                          <span style={{ color: "#1565e8" }} title="Même adresse IP : l'import le reliera à cet équipement, sans doublon">↔ {h.equipement.nom}</span>
                        ) : (
                          <span style={{ color: "#94a3b8" }}>nouveau</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visibles.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ ...cellule, color: "#64748b", textAlign: "center" }}>Aucun hôte.</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, marginTop: 10, justifyContent: "flex-end" }}>
          <span style={{ marginRight: "auto", color: "#64748b", alignSelf: "center" }}>
            {hotes ? `${hotes.length} hôte(s) dans Zabbix, ${coches.length} coché(s)` : ""}
          </span>
          <button type="button" onClick={onFermer} style={{ padding: "7px 14px" }}>Fermer</button>
          <button type="button" onClick={importer} disabled={!coches.length || enCours} style={{ padding: "7px 14px", background: "#1565e8", color: "white", border: "none", borderRadius: 6 }}>
            {enCours ? "Import…" : `Importer ${coches.length || ""} hôte(s)`}
          </button>
        </div>
      </div>
    </div>
  );
}
