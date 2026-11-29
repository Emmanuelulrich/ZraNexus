import { useCallback, useEffect, useMemo, useState } from "react";
import api from "../services/api";
import { ETATS_EQUIPEMENT, estHorsService, etatEquipement } from "../utils/statutEquipement";
import { Icone } from "../components/Icones";
import { Anneau, CourbeDisponibilite, HistogrammePannes } from "../components/GraphiquesTableau";
import "./dashboard.css";

// Tableau de bord de supervision : lecture seule (la navigation passe par le menu), rafraîchi toutes les 30 s.

const RAFRAICHISSEMENT_MS = 30000;
const ORDRE_ETATS = ["disponible", "service_ko", "indisponible", "hors_ligne", "non_supervise"];
const SYMBOLE_ETAT = { disponible: "✓", service_ko: "!", indisponible: "✕", hors_ligne: "•", non_supervise: "○" };
const GRAVITES = {
  catastrophe: { libelle: "Catastrophe", score: 5 },
  disaster: { libelle: "Catastrophe", score: 5 },
  "élevée": { libelle: "Élevée", score: 4 },
  elevee: { libelle: "Élevée", score: 4 },
  high: { libelle: "Élevée", score: 4 },
  moyenne: { libelle: "Moyenne", score: 3 },
  average: { libelle: "Moyenne", score: 3 },
  avertissement: { libelle: "Avertissement", score: 2 },
  warning: { libelle: "Avertissement", score: 2 },
  information: { libelle: "Information", score: 1 },
};

const gravite = (a) => GRAVITES[(a.gravite || "").toLowerCase().trim()] || { libelle: a.gravite || "Inconnue", score: 1 };

// Dates du serveur sans fuseau = UTC
function date(valeur) {
  if (!valeur) return null;
  const texte = String(valeur);
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(texte) ? texte : `${texte}Z`);
}

function ilYa(valeur, maintenant) {
  const d = date(valeur);
  if (!d) return "";
  const s = Math.max(0, Math.round((maintenant - d) / 1000));
  if (s < 60) return "à l'instant";
  const m = Math.round(s / 60);
  if (m < 60) return `il y a ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `il y a ${h} h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}` : ""}`;
  const j = Math.floor(h / 24);
  return `il y a ${j} j${h % 24 ? ` ${h % 24} h` : ""}`;
}

function duree(valeur, maintenant) {
  const texte = ilYa(valeur, maintenant);
  return texte.startsWith("il y a ") ? texte.slice(7) : texte;
}

const pourcent = (n, total) => (total ? Math.round((n / total) * 1000) / 10 : 0);

function Dashboard() {
  const [donnees, setDonnees] = useState(null);
  const [erreur, setErreur] = useState("");
  const [maintenant, setMaintenant] = useState(() => Date.now());
  const [derniereMaj, setDerniereMaj] = useState(null);
  const [actualisation, setActualisation] = useState(false);
  const [infobulle, setInfobulle] = useState(null);
  const [onglet, setOnglet] = useState("ensemble");

  const charger = useCallback(async () => {
    const headers = { Authorization: `Bearer ${localStorage.getItem("token")}` };
    const lire = (url, defaut) => api.get(url, { headers }).then((r) => r.data).catch(() => defaut);
    try {
      const [sites, etats, equipements, types, alertes, liaisons, activite, tendances] = await Promise.all([
        api.get("/api/sites/", { headers }).then((r) => r.data),
        lire("/api/sites/etat", []),
        api.get("/api/equipements/", { headers }).then((r) => r.data),
        lire("/api/type-equipements/", []),
        lire("/api/alertes/", []),
        lire("/api/liaisons/", []),
        lire("/api/equipements/evenements?limite=8", { evenements: [], indisponibles_depuis: {} }),
        lire("/api/equipements/tendances", { disponibilite_24h: [], incidents_7j: [] }),
      ]);
      setDonnees({ sites, etats, equipements, types, alertes: alertes.filter((a) => !a.resolue), liaisons, activite, tendances });
      setMaintenant(Date.now());
      setDerniereMaj(Date.now());
      setErreur("");
    } catch {
      setErreur("Impossible de charger les données du tableau de bord.");
    }
  }, []);

  useEffect(() => {
    charger();
    const minuterie = setInterval(charger, RAFRAICHISSEMENT_MS);
    const horloge = setInterval(() => setMaintenant(Date.now()), 15000);
    return () => {
      clearInterval(minuterie);
      clearInterval(horloge);
    };
  }, [charger]);

  const vue = useMemo(() => {
    if (!donnees) return null;
    const { sites, etats, equipements, types, alertes, liaisons } = donnees;
    const siteParId = Object.fromEntries(sites.map((s) => [s.id, s]));
    const etatParSite = Object.fromEntries(etats.map((e) => [e.site_id, e]));
    const typeParId = Object.fromEntries(types.map((t) => [t.id, t.libelle]));
    const equipementParId = Object.fromEntries(equipements.map((e) => [e.id, e]));

    const parEtat = Object.fromEntries(ORDRE_ETATS.map((k) => [k, 0]));
    equipements.forEach((e) => (parEtat[etatEquipement(e)] += 1));
    const surveilles = parEtat.disponible + parEtat.service_ko + parEtat.indisponible; // supervisés avec alertes ou qui répondent
    const repondent = parEtat.disponible + parEtat.service_ko;

    const sitesProbleme = sites
      .filter((s) => etatParSite[s.id]?.en_alerte)
      .map((s) => ({ ...s, etat: etatParSite[s.id] }))
      .sort((a, b) => b.etat.nb_hors_service + b.etat.nb_alertes - (a.etat.nb_hors_service + a.etat.nb_alertes));

    const parSite = sites
      .map((s) => {
        const eqs = equipements.filter((e) => e.site_id === s.id);
        const total = eqs.filter((e) => ["disponible", "service_ko", "indisponible"].includes(etatEquipement(e))).length;
        const ok = eqs.filter((e) => ["disponible", "service_ko"].includes(etatEquipement(e))).length;
        return { site: s, total, ok, taux: pourcent(ok, total), probleme: !!etatParSite[s.id]?.en_alerte };
      })
      .filter((l) => l.total > 0)
      .sort((a, b) => a.taux - b.taux || b.total - a.total);

    const comptesType = {};
    equipements.forEach((e) => {
      const libelle = typeParId[e.type_id] || "Type inconnu";
      comptesType[libelle] = (comptesType[libelle] || 0) + 1;
    });
    const parType = Object.entries(comptesType).map(([libelle, total]) => ({ libelle, total })).sort((a, b) => b.total - a.total);

    const liaisonsCoupees = liaisons.filter((l) => {
      const a = equipementParId[l.equipement_source_id];
      const b = equipementParId[l.equipement_destination_id];
      return (a && estHorsService(a)) || (b && estHorsService(b));
    }).length;

    const alertesTriees = [...alertes].sort((a, b) => gravite(b).score - gravite(a).score || date(b.date_creation) - date(a.date_creation));
    const horsService = equipements.filter((e) => ["indisponible", "service_ko"].includes(etatEquipement(e)));

    return {
      siteParId, etatParSite, parEtat, surveilles, repondent, sitesProbleme, parSite, parType, liaisonsCoupees, alertesTriees, horsService,
      critiques: alertes.filter((a) => gravite(a).score >= 4).length,
    };
  }, [donnees]);

  const montrer = (e, contenu) => setInfobulle({ x: e.clientX, y: e.clientY, contenu });
  const cacher = () => setInfobulle(null);

  if (!vue) {
    return (
      <div className="db">
        <EnTete derniereMaj={derniereMaj} />
        {erreur ? <p className="db-erreur">{erreur}</p> : <p className="db-vide">Chargement du tableau de bord…</p>}
      </div>
    );
  }

  const { parEtat, surveilles, repondent, sitesProbleme, parSite, parType, alertesTriees, horsService } = vue;
  const nbProblemes = sitesProbleme.length;
  const totalEquipements = donnees.equipements.length;
  const depuis = donnees.activite.indisponibles_depuis || {};
  const voir = (...onglets) => onglets.includes(onglet);
  const resume = onglet === "ensemble"; // vue d'ensemble : listes raccourcies avec « Voir tout »
  const ONGLETS = [
    ["ensemble", "Vue d'ensemble", null],
    ["equipements", "Équipements", horsService.length],
    ["alertes", "Alertes", alertesTriees.length],
    ["sites", "Sites", nbProblemes],
  ];
  const voirTout = (cible) => (
    <button type="button" className="pg-btn fantome petit" onClick={() => setOnglet(cible)}>
      Voir tout →
    </button>
  );

  return (
    <div className="db" onMouseLeave={cacher}>
      <EnTete
        derniereMaj={derniereMaj}
        enCours={actualisation}
        onActualiser={async () => {
          setActualisation(true);
          await charger();
          setActualisation(false);
        }}
      />
      {erreur && <p className="db-erreur">{erreur}</p>}

      <div className="pg-onglets db-onglets" role="tablist" aria-label="Sections du tableau de bord">
        {ONGLETS.map(([cle, libelle, compte]) => (
          <button key={cle} type="button" role="tab" aria-selected={onglet === cle} onClick={() => setOnglet(cle)}>
            {libelle}
            {compte > 0 && <span className="pg-compteur alerte">{compte}</span>}
          </button>
        ))}
      </div>

      {/* État global */}
      {voir("ensemble") && <div className={`db-bandeau ${nbProblemes ? "probleme" : "ok"}`} role="status">
        <span className="db-bandeau-icone" aria-hidden="true">{nbProblemes ? "!" : "✓"}</span>
        <div>
          <strong>{nbProblemes ? `${nbProblemes} site(s) à problème` : "Tout le réseau est opérationnel"}</strong>
          <span>
            {nbProblemes
              ? `${vue.parEtat.indisponible} équipement(s) indisponible(s), ${vue.parEtat.service_ko} service(s) en panne, ${donnees.alertes.length} alerte(s) Zabbix en cours.`
              : `${repondent} équipement(s) supervisé(s) répondent, aucune alerte en cours.`}
          </span>
        </div>
      </div>}

      {/* Indicateurs clés */}
      {voir("ensemble") && <div className="db-kpis">
        <Kpi icone="radar" couleur="bleu" titre="Disponibilité du parc" valeur={`${pourcent(repondent, surveilles)} %`} detail={`${repondent} sur ${surveilles} équipement(s) supervisé(s)`} jauge={pourcent(repondent, surveilles)} />
        <Kpi icone="localisation" couleur="cyan" titre="Sites" valeur={donnees.sites.length} detail={nbProblemes ? `${nbProblemes} à problème` : "aucun à problème"} ton={nbProblemes ? "critique" : "ok"} />
        <Kpi icone="alerte" couleur="rouge" titre="Indisponibles" valeur={parEtat.indisponible} detail={`sur ${totalEquipements} équipement(s) au total`} ton={parEtat.indisponible ? "critique" : "ok"} compteProblemes />
        <Kpi icone="serveur" couleur="orange" titre="Services en panne" valeur={parEtat.service_ko} detail="équipements joignables, service tombé" ton={parEtat.service_ko ? "alerte" : "ok"} compteProblemes />
        <Kpi icone="cloche" couleur="violet" titre="Alertes actives" valeur={donnees.alertes.length} detail={vue.critiques ? `dont ${vue.critiques} élevée(s) ou plus` : "aucune alerte grave"} ton={vue.critiques ? "critique" : donnees.alertes.length ? "alerte" : "ok"} compteProblemes />
        <Kpi icone="lien" couleur="vert" titre="Liaisons" valeur={donnees.liaisons.length} detail={vue.liaisonsCoupees ? `${vue.liaisonsCoupees} coupée(s)` : "toutes opérationnelles"} ton={vue.liaisonsCoupees ? "critique" : "ok"} />
      </div>}

      <div className="db-grille">
        {/* État du parc : anneau + légende */}
        {voir("ensemble", "equipements") && <Panneau titre="État du parc" sousTitre={`${totalEquipements} équipement(s)`}>
          <div className="db-parc">
            <Anneau
              parts={ORDRE_ETATS.map((k) => ({ cle: k, valeur: parEtat[k], couleur: ETATS_EQUIPEMENT[k].couleur, libelle: ETATS_EQUIPEMENT[k].libelle }))}
              centre={`${Math.round(pourcent(repondent, surveilles))} %`}
              sousCentre="disponibilité"
              onSurvol={montrer}
              onFin={cacher}
            />
            <ul className="db-legende verticale">
              {ORDRE_ETATS.map((k) => (
                <li key={k} className={parEtat[k] ? "" : "vide"}>
                  <span className="db-pastille" style={{ background: ETATS_EQUIPEMENT[k].couleur }} aria-hidden="true">{SYMBOLE_ETAT[k]}</span>
                  <span className="db-legende-libelle">{ETATS_EQUIPEMENT[k].libelle}</span>
                  <strong>{parEtat[k]}</strong>
                  <span className="db-legende-pct">{pourcent(parEtat[k], totalEquipements)} %</span>
                </li>
              ))}
            </ul>
          </div>
        </Panneau>}

        {/* Disponibilité sur 24 h */}
        {voir("ensemble", "equipements") && <Panneau titre="Disponibilité sur 24 heures" sousTitre="équipements supervisés qui répondent">
          <CourbeDisponibilite points={donnees.tendances.disponibilite_24h} />
        </Panneau>}

        {/* Sites à problème */}
        {voir("ensemble") && <Panneau titre="Sites à problème" sousTitre={nbProblemes ? `${nbProblemes} site(s)` : undefined} action={nbProblemes > 0 && voirTout("sites")}>
          {nbProblemes === 0 ? (
            <Rien texte="Aucun site à problème." />
          ) : (
            <table className="db-table">
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Localisation</th>
                  <th className="num">HS</th>
                  <th className="num">Alertes</th>
                </tr>
              </thead>
              <tbody>
                {sitesProbleme.slice(0, 8).map((s) => (
                  <tr key={s.id}>
                    <td><span className="db-point critique" aria-hidden="true" /> <strong>{s.nom}</strong></td>
                    <td className="secondaire">{[s.ville, s.pays].filter(Boolean).join(", ") || ""}</td>
                    <td className="num">{s.etat.nb_hors_service || 0}</td>
                    <td className="num">{s.etat.nb_alertes || 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panneau>}

        {/* Alertes actives */}
        {voir("ensemble", "alertes") && <Panneau
          titre="Alertes actives"
          sousTitre={resume ? "les plus graves en premier" : `${alertesTriees.length} alerte(s), de la plus grave à la moins grave`}
          className={resume ? "" : "db-large"}
          action={resume && alertesTriees.length > 5 && voirTout("alertes")}
        >
          {alertesTriees.length === 0 ? (
            <Rien texte="Aucune alerte en cours." />
          ) : (
            <ul className="db-alertes">
              {(resume ? alertesTriees.slice(0, 5) : alertesTriees).map((a) => {
                const g = gravite(a);
                const equipement = donnees.equipements.find((e) => e.id === a.equipement_id);
                return (
                  <li key={a.id}>
                    <span className={`db-gravite g${g.score}`}>{g.libelle}</span>
                    <div>
                      <div className="db-alerte-message">{a.message}</div>
                      <div className="secondaire">
                        {[equipement?.nom, a.site_nom || vue.siteParId[a.site_id]?.nom].filter(Boolean).join(" · ") || a.serveur_zabbix_nom || ""} · {ilYa(a.date_creation, maintenant)}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panneau>}

        {/* Équipements hors service */}
        {voir("ensemble", "equipements") && <Panneau
          titre="Équipements en panne"
          sousTitre={`${horsService.length} indisponible(s) ou avec un service tombé`}
          className="db-large"
          action={resume && horsService.length > 5 && voirTout("equipements")}
        >
          {horsService.length === 0 ? (
            <Rien texte="Aucun équipement en panne." />
          ) : (
            <table className="db-table">
              <thead>
                <tr>
                  <th>Équipement</th>
                  <th>État</th>
                  <th>Site</th>
                  <th>Adresse IP</th>
                  <th className="num">Depuis</th>
                </tr>
              </thead>
              <tbody>
                {horsService.slice(0, resume ? 5 : 200).map((e) => {
                  const etat = etatEquipement(e);
                  return (
                    <tr key={e.id}>
                      <td><strong>{e.nom}</strong></td>
                      <td>
                        <span className="db-etat" style={{ color: ETATS_EQUIPEMENT[etat].texte }}>
                          <span className="db-pastille petite" style={{ background: ETATS_EQUIPEMENT[etat].couleur }} aria-hidden="true">{SYMBOLE_ETAT[etat]}</span>
                          {etat === "service_ko" ? `${e.services_injoignables} service(s) en panne` : ETATS_EQUIPEMENT[etat].libelle}
                        </span>
                      </td>
                      <td className="secondaire">{vue.siteParId[e.site_id]?.nom || ""}</td>
                      <td className="mono">{e.adresse_ip || ""}</td>
                      <td className="num secondaire">{etat === "indisponible" && depuis[e.id] ? duree(depuis[e.id], maintenant) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Panneau>}

        {/* Pannes sur 7 jours */}
        {voir("equipements", "alertes") && <Panneau titre="Pannes sur 7 jours" sousTitre="équipements devenus indisponibles, par jour">
          <HistogrammePannes jours={donnees.tendances.incidents_7j} onSurvol={montrer} onFin={cacher} />
        </Panneau>}

        {/* Tous les sites */}
        {voir("sites") && <Panneau titre="Tous les sites" sousTitre={`${donnees.sites.length} site(s)`} className="db-large">
          <table className="db-table">
            <thead>
              <tr>
                <th>Site</th>
                <th>Localisation</th>
                <th className="num">Équipements</th>
                <th className="num">Répondent</th>
                <th className="num">Hors service</th>
                <th className="num">Alertes</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {[...donnees.sites]
                .sort((a, b) => !!vue.etatParSite[b.id]?.en_alerte - !!vue.etatParSite[a.id]?.en_alerte || a.nom.localeCompare(b.nom))
                .map((s) => {
                  const etat = vue.etatParSite[s.id];
                  const ligne = parSite.find((l) => l.site.id === s.id);
                  return (
                    <tr key={s.id}>
                      <td><strong>{s.nom}</strong></td>
                      <td className="secondaire">{[s.ville, s.pays].filter(Boolean).join(", ")}</td>
                      <td className="num">{donnees.equipements.filter((e) => e.site_id === s.id).length}</td>
                      <td className="num">{ligne ? `${ligne.ok} / ${ligne.total}` : ""}</td>
                      <td className="num">{etat?.nb_hors_service || 0}</td>
                      <td className="num">{etat?.nb_alertes || 0}</td>
                      <td>
                        <span className={`pg-badge ${etat?.en_alerte ? "rouge" : "vert"}`}>{etat?.en_alerte ? "À problème" : "Opérationnel"}</span>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </Panneau>}

        {/* Disponibilité par site */}
        {voir("sites") && <Panneau titre="Disponibilité par site" sousTitre="équipements supervisés qui répondent, du moins bon au meilleur">
          {parSite.length === 0 ? (
            <p className="db-vide">Aucun équipement supervisé.</p>
          ) : (
            <div className="db-barres">
              {parSite.map((l) => (
                <div
                  key={l.site.id}
                  className="db-barre"
                  onMouseMove={(e) => montrer(e, `${l.site.nom}${l.site.ville ? ` (${l.site.ville})` : ""} : ${l.ok} sur ${l.total} répondent`)}
                  onMouseLeave={cacher}
                >
                  <span className="db-barre-libelle">
                    {l.probleme && <span className="db-icone-probleme" title="Site à problème">!</span>}
                    {l.site.nom}
                  </span>
                  <span className="db-barre-piste">
                    <span className="db-barre-remplie" style={{ width: `${Math.max(l.taux, 1)}%` }} />
                  </span>
                  <span className="db-barre-valeur">{l.taux} %</span>
                </div>
              ))}
            </div>
          )}
        </Panneau>}

        {/* Répartition par type */}
        {voir("equipements", "sites") && <Panneau titre="Équipements par type">
          {parType.length === 0 ? (
            <p className="db-vide">Aucun équipement.</p>
          ) : (
            <div className="db-barres">
              {parType.slice(0, 8).map((t) => (
                <div key={t.libelle} className="db-barre" onMouseMove={(e) => montrer(e, `${t.libelle} : ${t.total} (${pourcent(t.total, totalEquipements)} %)`)} onMouseLeave={cacher}>
                  <span className="db-barre-libelle">{t.libelle}</span>
                  <span className="db-barre-piste">
                    <span className="db-barre-remplie" style={{ width: `${(t.total / parType[0].total) * 100}%` }} />
                  </span>
                  <span className="db-barre-valeur">{t.total}</span>
                </div>
              ))}
            </div>
          )}
        </Panneau>}
        {/* Activité récente */}
        {voir("ensemble", "alertes") && <Panneau titre="Activité récente" sousTitre="derniers changements d'état">
          {donnees.activite.evenements.length === 0 ? (
            <p className="db-vide">Aucun changement d'état enregistré.</p>
          ) : (
            <ul className="db-activite">
              {donnees.activite.evenements.map((ev, i) => {
                const retabli = ev.nouveau_statut === "disponible";
                return (
                  <li key={i}>
                    <span className={`db-fleche ${retabli ? "ok" : "critique"}`} aria-hidden="true">{retabli ? "↑" : "↓"}</span>
                    <div>
                      <div>
                        <strong>{ev.equipement}</strong> {retabli ? "est rétabli" : "est devenu indisponible"}
                      </div>
                      <div className="secondaire">{[ev.site, ilYa(ev.date, maintenant)].filter(Boolean).join(" · ")}</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panneau>}

      </div>

      {infobulle && (
        <div className="db-infobulle" style={{ left: infobulle.x + 14, top: infobulle.y + 14 }} role="tooltip">
          {infobulle.contenu}
        </div>
      )}
    </div>
  );
}

// En-tête : horloge en direct (heure, date) et fraîcheur des données, comme sur les consoles de supervision
function EnTete({ derniereMaj, enCours = false, onActualiser }) {
  const [instant, setInstant] = useState(() => new Date());
  useEffect(() => {
    const minuterie = setInterval(() => setInstant(new Date()), 1000);
    return () => clearInterval(minuterie);
  }, []);

  const secondes = derniereMaj ? Math.max(0, Math.round((instant - derniereMaj) / 1000)) : null;
  const fraicheur =
    secondes === null ? "chargement…" : secondes < 5 ? "à l'instant" : secondes < 60 ? `il y a ${secondes} s` : `il y a ${Math.floor(secondes / 60)} min`;
  const date = instant.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <header className="db-entete">
      <div>
        <h1>Tableau de bord</h1>
        <p>Vue d'ensemble de la supervision du réseau</p>
      </div>
      <div className="db-horloge">
        <div className="db-horloge-temps">
          <time className="db-horloge-heure" dateTime={instant.toISOString()}>
            {instant.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
            <span>:{String(instant.getSeconds()).padStart(2, "0")}</span>
          </time>
          <span className="db-horloge-date">{date.charAt(0).toUpperCase() + date.slice(1)}</span>
        </div>
        <div className="db-maj">
          <span className={`db-direct${secondes !== null && secondes > 90 ? " en-retard" : ""}`} aria-hidden="true" />
          Données actualisées {fraicheur}
          {onActualiser && (
            <button type="button" className="pg-btn secondaire petit db-actualiser" onClick={onActualiser} disabled={enCours} title="Actualiser maintenant">
              <span className={enCours ? "tourne" : ""} aria-hidden="true">↻</span> Actualiser
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

// compteProblemes : la valeur compte des problèmes (rouge/orange) ; sinon c'est un total, seul le détail est coloré
function Kpi({ icone, couleur, titre, valeur, detail, ton, jauge, compteProblemes = false }) {
  return (
    <section className={`db-kpi${ton ? ` ${ton}` : ""}${compteProblemes ? " compte" : ""}`}>
      <div className="db-kpi-haut">
        <span className="db-kpi-titre">
          {ton && ton !== "ok" && <span className={`db-point ${ton}`} aria-hidden="true" />}
          {titre}
        </span>
        <span className={`db-kpi-icone ${couleur}`} aria-hidden="true">
          <Icone nom={icone} taille={18} />
        </span>
      </div>
      <strong className="db-kpi-valeur">{valeur}</strong>
      {jauge !== undefined && (
        <span className="db-jauge" aria-hidden="true">
          <span style={{ width: `${jauge}%` }} />
        </span>
      )}
      <span className="db-kpi-detail">{detail}</span>
    </section>
  );
}

function Panneau({ titre, sousTitre, className = "", action, children }) {
  return (
    <section className={`db-panneau ${className}`}>
      <header>
        <div>
          <h2>{titre}</h2>
          {sousTitre && <span>{sousTitre}</span>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

function Rien({ texte }) {
  return (
    <div className="db-rien">
      <span className="db-rien-icone" aria-hidden="true">✓</span>
      {texte}
    </div>
  );
}

export default Dashboard;
