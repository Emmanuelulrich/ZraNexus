import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import api from "../services/api";
import { Icone, Logo } from "./Icones";
import { libelleProbleme, trierProblemesEnTete } from "../utils/alertes";
import "./layout.css";

const LIENS = [
  { to: "/", label: "Dashboard", icone: "accueil", fin: true },
  { to: "/carte", label: "Carte réseau", icone: "reseau" },
  { to: "/topologie", label: "Topologie", icone: "topologie" },
  { to: "/serveurs-zabbix", label: "Serveurs Zabbix", icone: "serveur" },
  { to: "/notifications", label: "Notifications", icone: "cloche" },
  { to: "/plan-site", label: "Plan de site", icone: "plan" },
  { to: "/types-equipements", label: "Icônes des types", icone: "grille" },
  { separateur: true },
  { to: "/journal", label: "Journal d'activité", icone: "journal" },
  { to: "/comptes", label: "Gestion des comptes", icone: "comptes" },
  { to: "/suppressions-sites", label: "Suppressions de sites", icone: "corbeille", admin: true, compteur: "suppressions" },
  { to: "/terminal", label: "Terminal", icone: "terminal", admin: true },
];

// Pages affichées bord à bord (cartes, topologie) : pas de marge intérieure
const PAGES_PLEINES = ["/carte", "/topologie"];

const LIBELLE_ROLE = { admin: "Administrateur", delegue: "Délégué" };

function lireReduite() {
  try {
    return localStorage.getItem("zn-sidebar-reduite") === "1";
  } catch {
    return false;
  }
}

export default function Layout({ children }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [reduite, setReduite] = useState(lireReduite);
  const [ouverteMobile, setOuverteMobile] = useState(false);
  const [utilisateur, setUtilisateur] = useState(null);
  const [sombre, setSombre] = useState(() => document.documentElement.dataset.theme === "sombre");

  // Thème clair / sombre : appliqué à toute l'application et mémorisé dans ce navigateur
  const changerTheme = () => {
    const suivant = !sombre;
    setSombre(suivant);
    if (suivant) document.documentElement.dataset.theme = "sombre";
    else delete document.documentElement.dataset.theme;
    try {
      localStorage.setItem("zn-theme", suivant ? "sombre" : "clair");
    } catch {
      /* stockage indisponible : le thème vaut pour cette session */
    }
  };

  const pleine = PAGES_PLEINES.some((p) => location.pathname.startsWith(p));

  const deconnexion = () => {
    localStorage.removeItem("token");
    navigate("/login");
  };

  useEffect(() => {
    const token = localStorage.getItem("token");
    api
      .get("/users/me", { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => setUtilisateur(res.data))
      .catch((err) => {
        // Jeton expiré ou signé avec une ancienne clé : retour à la connexion
        if (err.response?.status === 401) deconnexion();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Administrateur : nombre de demandes de suppression de site à traiter, affiché dans le menu
  const [nbSuppressions, setNbSuppressions] = useState(0);
  useEffect(() => {
    if (utilisateur?.role !== "admin") return;
    const charger = () =>
      api
        .get("/api/sites/suppressions", { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
        .then((res) => setNbSuppressions(res.data.length))
        .catch(() => {});
    charger();
    const minuteur = setInterval(charger, 60000);
    return () => clearInterval(minuteur);
  }, [utilisateur, location.pathname]);
  const compteurs = { suppressions: nbSuppressions };

  const basculer = () => {
    if (window.matchMedia("(max-width: 900px)").matches) {
      setOuverteMobile((o) => !o);
      return;
    }
    setReduite((r) => {
      try {
        localStorage.setItem("zn-sidebar-reduite", r ? "0" : "1");
      } catch {
        /* stockage indisponible : préférence non mémorisée */
      }
      return !r;
    });
    // Les cartes Leaflet se recalent sur l'évènement resize de la fenêtre
    setTimeout(() => window.dispatchEvent(new Event("resize")), 260);
  };

  const classes = ["zn-app", reduite && "reduite", ouverteMobile && "ouverte-mobile"].filter(Boolean).join(" ");

  return (
    <div className={classes}>
      <aside className="zn-sidebar">
        <div className="zn-marque">
          <span className="zn-logo-tuile">
            <Logo taille={reduite ? 40 : 44} />
          </span>
          <span className="zn-marque-nom">
            Zra<span>Nexus</span>
          </span>
        </div>

        <nav className="zn-nav">
          {LIENS.filter((l) => !l.admin || utilisateur?.role === "admin").map((l, i) =>
            l.separateur ? (
              <hr key={`sep-${i}`} className="zn-separateur" />
            ) : (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.fin}
                title={reduite ? l.label : undefined}
                onClick={() => setOuverteMobile(false)}
                className={({ isActive }) => `zn-lien${isActive ? " actif" : ""}`}
              >
                <Icone nom={l.icone} taille={21} />
                <span className="zn-lien-texte">{l.label}</span>
                {l.compteur && compteurs[l.compteur] > 0 && (
                  <span className="zn-lien-compteur" title={`${compteurs[l.compteur]} en attente`}>{compteurs[l.compteur]}</span>
                )}
              </NavLink>
            )
          )}
        </nav>

        <div className="zn-profil" title={utilisateur ? utilisateur.identifiant : undefined}>
          <div className="zn-profil-avatar">
            <Icone nom="utilisateur" taille={20} />
          </div>
          <div className="zn-profil-texte">
            <strong>{utilisateur?.identifiant || "…"}</strong>
            <span>{LIBELLE_ROLE[utilisateur?.role] || ""}</span>
          </div>
        </div>
      </aside>

      <div className="zn-voile" onClick={() => setOuverteMobile(false)} />

      <div className="zn-principal">
        <header className="zn-topbar">
          <button className="zn-bouton-icone" onClick={basculer} title={reduite ? "Déplier le menu" : "Réduire le menu"}>
            <Icone nom={reduite ? "menu" : "chevronGauche"} taille={20} />
          </button>
          <div className="zn-topbar-espace" />
          <RechercheSites />
          <button
            type="button"
            className="zn-bouton-icone"
            onClick={changerTheme}
            title={sombre ? "Passer en thème clair" : "Passer en thème sombre"}
            aria-label={sombre ? "Passer en thème clair" : "Passer en thème sombre"}
          >
            <Icone nom={sombre ? "soleil" : "lune"} taille={19} />
          </button>
          <button className="zn-bouton-deconnexion" onClick={deconnexion}>
            <Icone nom="deconnexion" taille={18} />
            <span>Déconnexion</span>
          </button>
          <div className="zn-avatar" title={utilisateur?.identifiant}>
            {utilisateur ? utilisateur.identifiant.charAt(0).toUpperCase() : <Icone nom="utilisateur" taille={20} />}
          </div>
        </header>

        <main className={`zn-contenu${pleine ? " pleine" : ""}`}>{children}</main>
      </div>
    </div>
  );
}

// Recherche rapide de sites (nom, ville, quartier, pays) depuis la barre du haut
function RechercheSites() {
  const navigate = useNavigate();
  const [texte, setTexte] = useState("");
  const [sites, setSites] = useState(null);
  const [etat, setEtat] = useState({});
  const [ouverte, setOuverte] = useState(false);
  const zoneRef = useRef(null);

  // Rechargé à chaque ouverture : l'état des sites (problèmes) change en continu
  const charger = () => {
    const headers = { Authorization: `Bearer ${localStorage.getItem("token")}` };
    Promise.all([api.get("/api/sites/", { headers }), api.get("/api/sites/etat", { headers })])
      .then(([sitesRes, etatRes]) => {
        setSites(sitesRes.data);
        setEtat(Object.fromEntries(etatRes.data.map((e) => [e.site_id, e])));
      })
      .catch(() => setSites((s) => s ?? []));
  };

  useEffect(() => {
    const fermer = (e) => {
      if (zoneRef.current && !zoneRef.current.contains(e.target)) setOuverte(false);
    };
    document.addEventListener("mousedown", fermer);
    return () => document.removeEventListener("mousedown", fermer);
  }, []);

  const resultats = useMemo(() => {
    const q = texte.trim().toLowerCase();
    if (!q || !sites) return [];
    const trouves = sites.filter((s) => [s.nom, s.ville, s.quartier, s.pays, s.repere].some((t) => (t || "").toLowerCase().includes(q)));
    return trierProblemesEnTete(trouves, etat).slice(0, 8);
  }, [texte, sites, etat]);

  const choisir = (s) => {
    setOuverte(false);
    setTexte("");
    navigate(`/carte/${encodeURIComponent(s.pays)}?site=${s.id}`);
  };

  return (
    <div className="zn-recherche" ref={zoneRef}>
      <Icone nom="recherche" taille={18} className="zn-recherche-icone" />
      <input
        type="search"
        placeholder="Rechercher un site…"
        value={texte}
        onFocus={() => {
          charger();
          setOuverte(true);
        }}
        onChange={(e) => {
          setTexte(e.target.value);
          setOuverte(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOuverte(false);
          if (e.key === "Enter" && resultats[0]) choisir(resultats[0]);
        }}
      />
      {ouverte && texte.trim() && (
        <div className="zn-recherche-resultats">
          {!sites && <div className="zn-recherche-vide">Chargement…</div>}
          {sites && resultats.length === 0 && <div className="zn-recherche-vide">Aucun site trouvé</div>}
          {resultats.map((s) => (
            <button key={s.id} className={`zn-recherche-item${etat[s.id]?.en_alerte ? " probleme" : ""}`} onClick={() => choisir(s)}>
              <Icone nom={etat[s.id]?.en_alerte ? "alerte" : "localisation"} taille={18} />
              <span>
                <strong>{s.nom}</strong>
                <small>
                  {[s.ville, s.quartier, s.pays].filter(Boolean).join(" · ")}
                  {etat[s.id]?.en_alerte && <em> : {libelleProbleme(etat[s.id])}</em>}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
