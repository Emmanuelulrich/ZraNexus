import { useEffect, useState } from "react";
import api from "../services/api";
import { Icone } from "../components/Icones";
import "./dashboard.css";

function Dashboard() {
  const [statsSites, setStatsSites] = useState(null);
  const [statsEquipements, setStatsEquipements] = useState(null);
  const [erreur, setErreur] = useState("");

  useEffect(() => {
    const token = localStorage.getItem("token");

    const chargerStats = async () => {
      try {
        const [sitesRes, equipementsRes] = await Promise.all([
          api.get("/api/sites/stats", { headers: { Authorization: `Bearer ${token}` } }),
          api.get("/api/equipements/stats", { headers: { Authorization: `Bearer ${token}` } }),
        ]);
        setStatsSites(sitesRes.data);
        setStatsEquipements(equipementsRes.data);
      } catch {
        setErreur("Impossible de charger les statistiques.");
      }
    };

    chargerStats();
  }, []);

  return (
    <div className="db">
      <header className="db-entete">
        <div className="db-entete-icone">
          <Icone nom="grille" taille={26} />
        </div>
        <div>
          <h1>ZraNexus - Dashboard</h1>
          <p>Bienvenue sur la plateforme de cartographie réseau.</p>
        </div>
      </header>

      {erreur && <p className="db-erreur">{erreur}</p>}

      <div className="db-grille">
        <CarteStat
          theme="bleu"
          icone="localisation"
          iconeTitre="immeuble"
          titre="Sites par ville"
          lignes={statsSites?.map((s) => ({ libelle: `${s.pays} / ${s.ville}`, valeur: s.total }))}
        />
        <CarteStat
          theme="rouge"
          icone="topologie"
          titre="Équipements par statut"
          lignes={statsEquipements?.par_statut.map((s) => ({
            libelle: s.statut.charAt(0).toUpperCase() + s.statut.slice(1),
            valeur: s.total,
            ton: s.statut === "disponible" ? "vert" : "rouge",
          }))}
        />
        <CarteStat
          theme="violet"
          icone="grille"
          titre="Équipements par type"
          lignes={statsEquipements?.par_type.map((t) => ({ libelle: t.type, valeur: t.total }))}
        />
        <CarteStat
          theme="vert"
          icone="immeuble"
          titre="Équipements par site"
          lignes={statsEquipements?.par_site.map((s) => ({ libelle: s.site, valeur: s.total }))}
        />
      </div>
    </div>
  );
}

// Carte de synthèse en lecture seule : le Dashboard sert à observer, la navigation passe par le menu
function CarteStat({ theme, icone, iconeTitre, titre, lignes }) {
  return (
    <section className={`db-carte db-${theme}`}>
      <div className="db-carte-entete">
        <span className="db-carte-pastille">
          <Icone nom={icone} taille={24} />
        </span>
        <h2>
          {iconeTitre && <Icone nom={iconeTitre} taille={22} />}
          {titre}
        </h2>
      </div>

      {!lignes ? (
        <p className="db-vide">Chargement…</p>
      ) : lignes.length === 0 ? (
        <p className="db-vide">Aucune donnée</p>
      ) : (
        <ul className="db-liste">
          {lignes.map((l, i) => (
            <li key={i}>
              <span>{l.libelle}</span>
              <span className={`db-badge${l.ton ? ` ${l.ton}` : ""}`}>{l.valeur}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default Dashboard;
