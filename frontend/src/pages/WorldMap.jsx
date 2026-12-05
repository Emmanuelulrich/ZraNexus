import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MapContainer, TileLayer, LayerGroup, LayersControl, ZoomControl, Marker, Polyline, Tooltip, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import api from "../services/api";
import { Icone } from "../components/Icones";
import FormulaireSite from "../components/FormulaireSite";
import NiveauxZoom from "../components/NiveauxZoom";
import { clePays, memePays } from "../utils/pays";
import { libelleProbleme, trierProblemesEnTete } from "../utils/alertes";
import "./worldmap.css";
import MemoireFondCarte from "../components/MemoireFondCarte";
import { lireFondCarte } from "../utils/fondCarte";

const CLE_FOND = "zn-fond-carte-monde";

// Fonds de carte Esri (utilisables sans clé d'API)
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
const ATTRIBUTION_OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const ATTRIBUTION_ESRI = "Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors";

const COULEUR_LIAISON = { filaire: "#334155", sans_fil: "#0ea5e9", inconnu: "#94a3b8" };
const LIBELLE_CATEGORIE = { filaire: "Filaire", sans_fil: "Sans fil", inconnu: "Type inconnu" };

const FILTRES_STATUT = [
  { valeur: "", label: "Tous les sites" },
  { valeur: "probleme", label: "Sites à problème" },
  { valeur: "relies", label: "Sites reliés entre eux" },
  { valeur: "isoles", label: "Sites non connectés" },
];

// Pastille d'un pays : nombre de sites, rouge et pulsante en cas d'alerte
function iconePays(nbSites, aAlerte) {
  return L.divIcon({
    className: "wm-marqueur-conteneur",
    html: `<div class="wm-marqueur${aAlerte ? " alerte" : ""}">${aAlerte ? '<span class="wm-onde"></span><span class="wm-onde wm-onde-2"></span>' : ""}<span class="wm-marqueur-nb">${Number(nbSites)}</span></div>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

// Courbe de Bézier entre deux pays, pour que les liaisons ne se superposent pas aux frontières
function courbe([lat1, lng1], [lat2, lng2], points = 48) {
  const courbure = 0.22;
  const ctrlLat = (lat1 + lat2) / 2 - (lng2 - lng1) * courbure;
  const ctrlLng = (lng1 + lng2) / 2 + (lat2 - lat1) * courbure;
  return Array.from({ length: points + 1 }, (_, i) => {
    const t = i / points;
    const u = 1 - t;
    return [u * u * lat1 + 2 * u * t * ctrlLat + t * t * lat2, u * u * lng1 + 2 * u * t * ctrlLng + t * t * lng2];
  });
}

// Cadre la carte sur les pays affichés au premier chargement
function CadrageInitial({ points }) {
  const map = useMap();
  const fait = useRef(false);
  useEffect(() => {
    if (fait.current || points.length === 0) return;
    fait.current = true;
    if (points.length === 1) map.setView(points[0], 5);
    else map.fitBounds(points, { padding: [120, 120], maxZoom: 5 });
  }, [map, points]);
  return null;
}

// Recadre sur les résultats quand les filtres changent (pas au premier affichage, géré par CadrageInitial)
function CadrageFiltres({ points, cle }) {
  const map = useMap();
  const precedente = useRef(cle);
  useEffect(() => {
    if (precedente.current === cle) return;
    const minuteur = setTimeout(() => {
      precedente.current = cle;
      if (points.length === 0) return;
      if (points.length === 1) map.flyTo(points[0], 5, { duration: 0.8 });
      else map.flyToBounds(points, { padding: [120, 120], maxZoom: 5, duration: 0.8 });
    }, 400); // attend la fin de la frappe
    return () => clearTimeout(minuteur);
  }, [map, points, cle]);
  return null;
}

// Pendant la création d'un site, un clic sur la carte choisit son emplacement.
// Vu de loin, un pays fait quelques pixels : on zoome sur le point pour que le clic suivant soit précis.
const ZOOM_PLACEMENT = 12;
function ClicCarte({ actif, onClic }) {
  const map = useMapEvents({
    click(e) {
      if (!actif) return;
      onClic({ lat: e.latlng.lat, lng: e.latlng.lng });
      if (map.getZoom() < ZOOM_PLACEMENT - 2) map.flyTo(e.latlng, ZOOM_PLACEMENT, { duration: 0.9 });
    },
  });
  return null;
}

// Zoome sur un point (site qui vient d'être créé)
function VolVers({ cible }) {
  const map = useMap();
  useEffect(() => {
    if (cible) map.flyTo([cible.lat, cible.lng], 8, { duration: 1 });
  }, [map, cible]);
  return null;
}

const ICONE_NOUVEAU_SITE = L.divIcon({
  className: "wm-marqueur-conteneur",
  html: '<div class="wm-nouveau-site"></div>',
  iconSize: [26, 26],
  iconAnchor: [13, 26],
});

export default function WorldMap() {
  const [fond] = useState(() => lireFondCarte(CLE_FOND, "Plan"));
  const navigate = useNavigate();
  const [pays, setPays] = useState([]);
  const [sites, setSites] = useState([]);
  const [etat, setEtat] = useState({});
  const [liaisons, setLiaisons] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState(null);

  const [filtreStatut, setFiltreStatut] = useState("");
  const [filtreLieu, setFiltreLieu] = useState("");
  const [paysOuvert, setPaysOuvert] = useState(null);
  const [listeComplete, setListeComplete] = useState(false); // liste de tous les sites, tous pays confondus
  const [paysSansCoord, setPaysSansCoord] = useState([]);
  const [liaisonOuverte, setLiaisonOuverte] = useState(null); // {pays_a, pays_b, liaisons:[…]}
  const [creationSite, setCreationSite] = useState(false);
  const [positionNouveauSite, setPositionNouveauSite] = useState(null);
  const [cibleVol, setCibleVol] = useState(null);
  const [messageFiche, setMessageFiche] = useState("");
  const [carte, setCarte] = useState(null); // instance Leaflet, pour la barre de niveaux de zoom
  const [rechargement, setRechargement] = useState(0); // incrémenté pour recharger les données (après une création)

  useEffect(() => {
    const token = localStorage.getItem("token");
    const headers = { Authorization: `Bearer ${token}` };
    const charger = () =>
      Promise.all([
        api.get("/api/sites/pays", { headers }),
        api.get("/api/sites/", { headers }),
        api.get("/api/sites/etat", { headers }),
        api.get("/api/liaisons/inter-pays", { headers }),
      ])
        .then(([paysRes, sitesRes, etatRes, liaisonsRes]) => {
          setPays(paysRes.data.filter((p) => p.latitude !== null && p.longitude !== null));
          setPaysSansCoord(paysRes.data.filter((p) => p.latitude === null || p.longitude === null).map((p) => p.pays));
          setSites(sitesRes.data);
          setEtat(Object.fromEntries(etatRes.data.map((e) => [e.site_id, e])));
          setLiaisons(liaisonsRes.data);
          setErreur(null);
        })
        .catch(() => setErreur("Impossible de charger les données de la carte."))
        .finally(() => setChargement(false));
    charger();
    const minuteur = setInterval(charger, 30000); // les alertes arrivent en continu
    return () => clearInterval(minuteur);
  }, [rechargement]);

  // Sites correspondant aux filtres (lieu + statut)
  const sitesFiltres = useMemo(() => {
    const q = filtreLieu.trim().toLowerCase();
    return sites.filter((s) => {
      const e = etat[s.id] || {};
      if (q && ![s.pays, s.ville, s.quartier, s.nom, s.repere].some((t) => (t || "").toLowerCase().includes(q))) return false;
      if (filtreStatut === "probleme") return !!e.en_alerte;
      if (filtreStatut === "relies") return !!e.relie;
      if (filtreStatut === "isoles") return !e.relie;
      return true;
    });
  }, [sites, etat, filtreLieu, filtreStatut]);

  const paysVisibles = useMemo(() => {
    const avecSite = new Set(sitesFiltres.map((s) => clePays(s.pays)));
    return pays.filter((p) => avecSite.has(clePays(p.pays)));
  }, [pays, sitesFiltres]);

  const marqueurs = useMemo(
    () =>
      paysVisibles.map((p) => ({
        position: [p.latitude, p.longitude],
        pays: p.pays,
        nb_sites: sitesFiltres.filter((s) => memePays(s.pays, p.pays)).length,
        a_alerte: p.a_alerte,
      })),
    [paysVisibles, sitesFiltres]
  );

  const arcs = useMemo(() => {
    const parPays = Object.fromEntries(paysVisibles.map((p) => [clePays(p.pays), p]));
    return liaisons
      .map((l) => {
        const a = parPays[clePays(l.pays_a)];
        const b = parPays[clePays(l.pays_b)];
        if (!a || !b) return null;
        const categorie = COULEUR_LIAISON[l.categorie] ? l.categorie : "inconnu";
        return {
          cle: `${clePays(l.pays_a)}|${clePays(l.pays_b)}|${categorie}`,
          points: courbe([a.latitude, a.longitude], [b.latitude, b.longitude]),
          categorie,
          nb_liaisons: l.nb_liaisons,
          pays_a: l.pays_a,
          pays_b: l.pays_b,
        };
      })
      .filter(Boolean);
  }, [paysVisibles, liaisons]);

  const positions = useMemo(() => marqueurs.map((m) => m.position), [marqueurs]);
  const filtreActif = filtreLieu.trim() !== "" || filtreStatut !== "";
  const listeVisible = filtreActif || listeComplete;
  const resultatsTries = useMemo(() => trierProblemesEnTete(sitesFiltres, etat), [sitesFiltres, etat]);

  const nbSitesEnAlerte = useMemo(() => sitesFiltres.filter((s) => etat[s.id]?.en_alerte).length, [sitesFiltres, etat]);

  // Liste des sites du pays ouvert : sites à problème en rouge et en tête
  const sitesDuPays = useMemo(() => {
    if (!paysOuvert) return [];
    return trierProblemesEnTete(sitesFiltres.filter((s) => memePays(s.pays, paysOuvert)), etat);
  }, [paysOuvert, sitesFiltres, etat]);

  // Pays visé par la barre de zoom : celui qu'on a cliqué (ses sites, sinon son marqueur)
  const cibleZoom = useMemo(() => {
    if (!paysOuvert) return null;
    let points = sitesDuPays.filter((s) => s.latitude != null && s.longitude != null).map((s) => [s.latitude, s.longitude]);
    if (points.length === 0) {
      const marqueur = marqueurs.find((m) => memePays(m.pays, paysOuvert));
      if (marqueur) points = [marqueur.position];
    }
    return { nom: paysOuvert, points };
  }, [paysOuvert, sitesDuPays, marqueurs]);

  // Fiche d'intervention (PDF) d'un site : adresse, repère, lien et QR code d'itinéraire, carte, état
  // jsPDF et qrcode ne sont chargés qu'au premier usage (ils alourdiraient sinon toute l'application)
  const ficheIntervention = () => import("../utils/ficheIntervention");
  const telechargerFiche = async (site) => {
    setMessageFiche("Préparation de la fiche d'intervention…");
    try {
      const { genererFicheIntervention } = await ficheIntervention();
      const { carteIncluse } = await genererFicheIntervention(site);
      setMessageFiche(carteIncluse ? "Fiche d'intervention téléchargée ✔" : "Fiche téléchargée ✔ (sans carte : fond de carte inaccessible)");
    } catch {
      setMessageFiche("La fiche n'a pas pu être générée. Réessaie dans un instant.");
    }
    setTimeout(() => setMessageFiche(""), 3500);
  };

  const ouvrirCreationSite = () => {
    setPaysOuvert(null);
    setLiaisonOuverte(null);
    setPositionNouveauSite(null);
    setCreationSite(true);
  };

  const fermerCreationSite = () => {
    setCreationSite(false);
    setPositionNouveauSite(null);
  };

  const siteCree = (site) => {
    fermerCreationSite();
    setRechargement((n) => n + 1);
    if (site.latitude != null && site.longitude != null) setCibleVol({ lat: site.latitude, lng: site.longitude });
    setPaysOuvert(site.pays);
  };

  const ouvrirPays = (nom) => {
    if (creationSite) return; // pendant la création, un clic sur la carte place le site
    setLiaisonOuverte(null);
    setPaysOuvert(nom);
  };

  const ouvrirLiaison = (arc) => {
    const token = localStorage.getItem("token");
    api
      .get("/api/liaisons/inter-pays/detail", { params: { pays_a: arc.pays_a, pays_b: arc.pays_b }, headers: { Authorization: `Bearer ${token}` } })
      .then((res) => {
        setPaysOuvert(null);
        setLiaisonOuverte({ pays_a: arc.pays_a, pays_b: arc.pays_b, liaisons: res.data });
      })
      .catch(() => setErreur("Impossible de charger le détail de la liaison."));
  };

  return (
    <div className={`wm${paysOuvert || liaisonOuverte || creationSite ? " panneau-ouvert" : ""}${creationSite ? " creation" : ""}`}>
      <MapContainer
        ref={setCarte}
        center={[8, 12]}
        zoom={3}
        maxZoom={19}
        minZoom={2}
        worldCopyJump
        zoomControl={false}
        className="wm-carte"
      >
        <MemoireFondCarte cle={CLE_FOND} />
        <LayersControl position="bottomright">
          <LayersControl.BaseLayer checked={fond === "Plan"} name="Plan">
            <LayerGroup>
              {/* Vue d'ensemble épurée ; à partir de l'échelle d'une ville, plan OpenStreetMap détaillé (écoles, commerces, stations…) */}
              <TileLayer attribution={ATTRIBUTION_ESRI} url={`${ESRI}/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`} maxZoom={12} />
              <TileLayer url={`${ESRI}/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`} maxZoom={12} />
              <TileLayer attribution={ATTRIBUTION_OSM} url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" minZoom={13} maxZoom={19} />
            </LayerGroup>
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer checked={fond === "Détaillé"} name="Détaillé">
            <TileLayer attribution={ATTRIBUTION_ESRI} url={`${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`} maxZoom={19} />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer checked={fond === "Sombre"} name="Sombre">
            <LayerGroup>
              <TileLayer attribution={ATTRIBUTION_ESRI} url={`${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`} maxNativeZoom={16} maxZoom={19} />
              <TileLayer url={`${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`} maxNativeZoom={16} maxZoom={19} />
            </LayerGroup>
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer checked={fond === "Satellite"} name="Satellite">
            <TileLayer
              attribution="Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics"
              url={`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`}
              maxZoom={19}
            />
          </LayersControl.BaseLayer>
        </LayersControl>
        <ZoomControl position="bottomright" />

        <CadrageInitial points={positions} />
        <CadrageFiltres points={positions} cle={`${filtreLieu.trim()}|${filtreStatut}`} />
        <ClicCarte actif={creationSite} onClic={setPositionNouveauSite} />
        <VolVers cible={cibleVol} />
        {creationSite && positionNouveauSite && <Marker position={[positionNouveauSite.lat, positionNouveauSite.lng]} icon={ICONE_NOUVEAU_SITE} />}

        {arcs.map((a) => (
          <Polyline
            key={a.cle}
            positions={a.points}
            pathOptions={{
              color: COULEUR_LIAISON[a.categorie],
              weight: 3.5,
              opacity: 0.9,
              dashArray: a.categorie === "sans_fil" ? "10 10" : a.categorie === "inconnu" ? "2 8" : null,
              className: a.categorie === "sans_fil" ? "wm-arc-anime" : undefined,
              lineCap: "round",
            }}
            eventHandlers={{ click: () => ouvrirLiaison(a) }}
          >
            <Tooltip sticky className="wm-infobulle">
              <strong>{a.pays_a} ↔ {a.pays_b}</strong>
              <br />
              {LIBELLE_CATEGORIE[a.categorie]} · {a.nb_liaisons} liaison(s)
            </Tooltip>
          </Polyline>
        ))}

        {marqueurs.map((m) => (
          <Marker
            key={clePays(m.pays)}
            position={m.position}
            icon={iconePays(m.nb_sites, m.a_alerte)}
            eventHandlers={{ click: () => ouvrirPays(m.pays) }}
          >
            <Tooltip permanent direction="right" offset={[22, 0]} className={`wm-etiquette${m.a_alerte ? " alerte" : ""}`}>
              {m.pays}
            </Tooltip>
          </Marker>
        ))}
      </MapContainer>

      <NiveauxZoom carte={carte} cible={cibleZoom} className="nz-haut-centre" />

      {/* Filtres et compteurs */}
      <div className="wm-panneau wm-filtres">
        <div className="wm-panneau-titre">
          <span className="wm-pastille-titre">
            <Icone nom="monde" taille={20} />
          </span>
          <div>
            <h2>Carte réseau</h2>
            <p>Vue mondiale des sites</p>
          </div>
        </div>
        <button className="wm-bouton principal" onClick={creationSite ? fermerCreationSite : ouvrirCreationSite}>
          <Icone nom={creationSite ? "fermer" : "localisation"} taille={17} /> {creationSite ? "Annuler la création" : "Nouveau site"}
        </button>
        <div className="wm-champ">
          <Icone nom="recherche" taille={16} />
          <input placeholder="Pays, ville, quartier, repère…" value={filtreLieu} onChange={(e) => setFiltreLieu(e.target.value)} />
        </div>
        <select value={filtreStatut} onChange={(e) => setFiltreStatut(e.target.value)}>
          {FILTRES_STATUT.map((f) => <option key={f.valeur} value={f.valeur}>{f.label}</option>)}
        </select>
        <div className="wm-compteurs">
          <div>
            <strong>{sitesFiltres.length}</strong>
            <span>site(s) / {sites.length}</span>
          </div>
          <div>
            <strong>{paysVisibles.length}</strong>
            <span>pays</span>
          </div>
          <div className={nbSitesEnAlerte ? "alerte" : ""}>
            <strong>{nbSitesEnAlerte}</strong>
            <span>à problème</span>
          </div>
        </div>

        {!listeVisible && (
          <button className="wm-bouton secondaire-large" onClick={() => setListeComplete(true)}>
            <Icone nom="journal" taille={16} /> Voir la liste de tous les sites ({sites.length})
          </button>
        )}

        {/* Liste des sites (filtrés, ou tous) : sites à problème en rouge et en tête */}
        {listeVisible && (
          <div className="wm-resultats">
            <div className="wm-resultats-titre">
              <span>{filtreActif ? `${resultatsTries.length} site(s) trouvé(s)` : `Tous les sites (${resultatsTries.length})`}</span>
              <button
                onClick={() => {
                  setFiltreLieu("");
                  setFiltreStatut("");
                  setListeComplete(false);
                }}
              >
                {filtreActif ? "Effacer" : "Masquer"}
              </button>
            </div>
            {resultatsTries.length === 0 && <p className="wm-resultats-vide">Aucun site ne correspond à ces filtres.</p>}
            <div className="wm-liste-sites">
              {resultatsTries.map((s) => {
                const e = etat[s.id] || {};
                return (
                  <div key={s.id} className={`wm-site compact${e.en_alerte ? " alerte" : ""}`}>
                    <button className="wm-site-nom wm-lien" onClick={() => ouvrirPays(s.pays)} title="Voir les sites de ce pays">
                      {s.nom}
                    </button>
                    {e.en_alerte && <span className="wm-site-badge">{libelleProbleme(e)}</span>}
                    <div className="wm-site-lieu">{[s.pays, s.ville, s.quartier, s.rue].filter(Boolean).join(" · ")}</div>
                    <div className="wm-site-actions">
                      <button className="wm-bouton petit" onClick={() => navigate(`/topologie?site=${s.id}`)}>
                        <Icone nom="topologie" taille={14} /> Topologie
                      </button>
                      <button className="wm-bouton petit secondaire" onClick={() => navigate(`/carte/${encodeURIComponent(s.pays)}?site=${s.id}`)}>
                        <Icone nom="localisation" taille={14} /> Position
                      </button>
                      <button className="wm-bouton petit secondaire" onClick={() => telechargerFiche(s)} title="Fiche d'intervention (PDF)">
                        <Icone nom="journal" taille={14} /> Fiche
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Légende */}
      <div className="wm-panneau wm-legende">
        <div><span className="wm-legende-point" /> Pays avec sites</div>
        <div><span className="wm-legende-point alerte" /> Site à problème (alerte ou équipement HS)</div>
        <div><span className="wm-legende-trait" style={{ background: COULEUR_LIAISON.filaire }} /> Filaire</div>
        <div><span className="wm-legende-trait pointille" style={{ color: COULEUR_LIAISON.sans_fil }} /> Sans fil</div>
        <div><span className="wm-legende-trait points" style={{ color: COULEUR_LIAISON.inconnu }} /> Type inconnu</div>
      </div>

      {/* Création d'un site : le point est choisi en cliquant sur la carte */}
      {creationSite && (
        <aside className="wm-panneau wm-lateral">
          <FormulaireSite position={positionNouveauSite} onCree={siteCree} onAnnuler={fermerCreationSite} />
        </aside>
      )}

      {/* Liste des sites du pays cliqué */}
      {paysOuvert && (
        <aside className="wm-panneau wm-lateral">
          <div className="wm-lateral-entete">
            <div>
              <h3>{paysOuvert}</h3>
              <span>{sitesDuPays.length} site(s)</span>
            </div>
            <button className="wm-fermer" onClick={() => setPaysOuvert(null)} title="Fermer">
              <Icone nom="fermer" taille={18} />
            </button>
          </div>
          <button className="wm-bouton principal" onClick={() => navigate(`/carte/${encodeURIComponent(paysOuvert)}`)}>
            <Icone nom="plan" taille={17} /> Voir la carte du pays
          </button>
          <div className="wm-liste-sites">
            {sitesDuPays.map((s) => {
              const e = etat[s.id] || {};
              return (
                <div key={s.id} className={`wm-site${e.en_alerte ? " alerte" : ""}`}>
                  <div className="wm-site-nom">
                    {s.nom}
                    {e.en_alerte && <span className="wm-site-badge">{libelleProbleme(e)}</span>}
                  </div>
                  <div className="wm-site-lieu">
                    {[s.ville, s.quartier, s.rue].filter(Boolean).join(" · ")}
                    {s.repere ? ` (près de : ${s.repere})` : ""}
                  </div>
                  <div className="wm-site-actions">
                    <button className="wm-bouton petit" onClick={() => navigate(`/topologie?site=${s.id}`)}>
                      <Icone nom="topologie" taille={15} /> Topologie
                    </button>
                    <button className="wm-bouton petit secondaire" onClick={() => navigate(`/carte/${encodeURIComponent(s.pays)}?site=${s.id}`)}>
                      <Icone nom="localisation" taille={15} /> Position
                    </button>
                    <button className="wm-bouton petit secondaire" onClick={() => telechargerFiche(s)} title="Fiche d'intervention (PDF)">
                      <Icone nom="journal" taille={14} /> Fiche
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      )}

      {/* Fiche des liaisons entre deux pays */}
      {liaisonOuverte && (
        <aside className="wm-panneau wm-lateral">
          <div className="wm-lateral-entete">
            <div>
              <h3>{liaisonOuverte.pays_a} ↔ {liaisonOuverte.pays_b}</h3>
              <span>{liaisonOuverte.liaisons.length} liaison(s)</span>
            </div>
            <button className="wm-fermer" onClick={() => setLiaisonOuverte(null)} title="Fermer">
              <Icone nom="fermer" taille={18} />
            </button>
          </div>
          <div className="wm-liste-sites">
            {liaisonOuverte.liaisons.map((l) => (
              <div key={l.id} className="wm-liaison" style={{ borderLeftColor: COULEUR_LIAISON[l.categorie] || COULEUR_LIAISON.inconnu }}>
                <strong>{l.type_liaison || "Type non renseigné"}</strong>
                <span className="wm-liaison-cat">{LIBELLE_CATEGORIE[l.categorie] || LIBELLE_CATEGORIE.inconnu}</span>
                <div>
                  {l.site_source} : <em>{l.equipement_source}</em>
                  {l.interface_source ? ` [${l.interface_source}]` : ""}
                </div>
                <div>
                  ↕ {l.site_destination} : <em>{l.equipement_destination}</em>
                  {l.interface_destination ? ` [${l.interface_destination}]` : ""}
                </div>
                {l.debit && <div>Débit : {l.debit}</div>}
                {l.sous_reseau && <div>Sous-réseau : {l.sous_reseau}</div>}
                {l.description && <div>{l.description}</div>}
              </div>
            ))}
          </div>
          <button className="wm-bouton principal" onClick={() => navigate("/topologie?general=1")}>
            <Icone nom="topologie" taille={17} /> Voir dans la topologie générale
          </button>
        </aside>
      )}

      {paysSansCoord.length > 0 && (
        <div className="wm-panneau wm-avertissement">
          <Icone nom="alerte" taille={16} />
          <span>Non affiché(s) faute de coordonnées : {paysSansCoord.join(", ")}</span>
        </div>
      )}

      {messageFiche && <div className="wm-panneau wm-etat">{messageFiche}</div>}
      {chargement && <div className="wm-panneau wm-etat">Chargement de la carte…</div>}
      {erreur && <div className="wm-panneau wm-etat erreur">{erreur}</div>}
    </div>
  );
}
