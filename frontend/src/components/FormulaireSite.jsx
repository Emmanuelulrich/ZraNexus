import { useEffect, useState } from "react";
import api from "../services/api";
import { Icone } from "./Icones";
import { analyserCoordonnees, geocoderAdresse, geocoderInverse } from "../utils/geocodage";
import "./formulaire-site.css";

const VIDE = { nom: "", pays: "", ville: "", quartier: "", rue: "", repere: "" };
// Écart toléré entre le point cliqué et l'adresse saisie, selon le niveau de précision vérifié
const ECART_TOLERE_KM = { rue: 0.1, quartier: 1.5, ville: 5 };

// « 650 km », « 2,3 km », « 400 m »
const formaterDistance = (km) => (km >= 10 ? `${Math.round(km)} km` : km >= 1 ? `${km.toFixed(1).replace(".", ",")} km` : `${Math.round(km * 1000)} m`);

const normaliser = (texte) => (texte || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Création d'un site, partagée par la carte du monde et la carte d'un pays.
// `position` : point cliqué sur la carte par l'utilisateur (le parent gère le clic et le marqueur).
export default function FormulaireSite({ position, paysParDefaut = "", onCree, onAnnuler }) {
  const [mode, setMode] = useState("carte"); // carte | adresse | gps
  const [form, setForm] = useState({ ...VIDE, pays: paysParDefaut });
  const [coordonnees, setCoordonnees] = useState("");
  const [recherche, setRecherche] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [lieuDetecte, setLieuDetecte] = useState(null); // lieu trouvé au point cliqué
  const [conflit, setConflit] = useState(null); // { adresse: {lat,lng}, km } : ville saisie loin du point cliqué

  // Nouveau point cliqué : bascule sur « Sur la carte » (ajustement pendant le rendu, sans effet en cascade)
  const [positionVue, setPositionVue] = useState(null);
  if (position !== positionVue) {
    setPositionVue(position);
    if (position) {
      setMode("carte");
      setRecherche(true);
      setErreur("");
      setConflit(null);
      setLieuDetecte(null);
    }
  }

  // …puis propose pays / ville / quartier à partir des coordonnées
  useEffect(() => {
    if (!position) return;
    let annule = false;
    geocoderInverse(position.lat, position.lng)
      .then((lieu) => {
        if (annule) return;
        setLieuDetecte(lieu);
        setForm((f) => ({ ...f, ...lieu }));
      })
      .catch(() => !annule && setErreur("Lieu non reconnu automatiquement : complète pays et ville à la main."))
      .finally(() => !annule && setRecherche(false));
    return () => {
      annule = true;
    };
  }, [position]);

  const changer = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
    setConflit(null);
  };

  const creer = async (corps) => {
    const token = localStorage.getItem("token");
    const res = await api.post("/api/sites/", corps, { headers: { Authorization: `Bearer ${token}` } });
    onCree?.(res.data);
  };

  // Champ encore égal à la valeur détectée au point cliqué (rempli automatiquement, pas saisi)
  const automatique = (champ) => !!lieuDetecte && !!form[champ] && normaliser(form[champ]) === normaliser(lieuDetecte[champ]);

  // Choix fait après l'alerte d'incohérence : coordonnées de l'adresse saisie, ou point cliqué conservé
  const creerAvec = async (coord, niveau) => {
    setErreur("");
    setEnvoi(true);
    try {
      let lieu = form;
      if (coord !== position) {
        // Site déplacé vers l'adresse saisie : les champs remplis automatiquement depuis l'ancien point ne valent plus.
        // Sur une rue : on reprend le quartier de la nouvelle position. Au centre d'un quartier ou d'une ville :
        // aucune rue (ni quartier) précise ne s'applique, on les vide.
        lieu = { ...form };
        if (niveau === "rue" && automatique("quartier")) {
          const nouveau = await geocoderInverse(coord.lat, coord.lng).catch(() => null);
          lieu.quartier = nouveau?.quartier || "";
        }
        if (niveau !== "rue" && automatique("rue")) lieu.rue = "";
        if (niveau === "ville" && automatique("quartier")) lieu.quartier = "";
      }
      await creer({ ...lieu, latitude: coord.lat, longitude: coord.lng });
    } catch {
      setErreur("Le site n'a pas pu être créé. Réessaie dans un instant.");
    } finally {
      setEnvoi(false);
    }
  };

  const envoyer = async (e) => {
    e.preventDefault();
    setErreur("");
    let corps;
    try {
      setEnvoi(true);
      if (mode === "carte") {
        if (!position) {
          setErreur("Clique d'abord sur la carte à l'emplacement du site.");
          return;
        }
        // Adresse modifiée à la main : les coordonnées doivent la suivre. On la localise au niveau le plus
        // précis disponible (rue, sinon quartier, sinon ville) et, si elle est loin du point cliqué,
        // on demande où placer le site.
        const change = (champ) => !!form[champ].trim() && (!lieuDetecte || normaliser(form[champ]) !== normaliser(lieuDetecte[champ]));
        const essais = [
          change("rue") && { niveau: "rue", trouver: () => geocoderAdresse(form.quartier, form.ville, form.pays, form.rue) },
          change("quartier") && { niveau: "quartier", trouver: () => geocoderAdresse(form.quartier, form.ville, form.pays) },
          change("ville") && { niveau: "ville", trouver: () => geocoderAdresse("", form.ville, form.pays) },
        ].filter(Boolean);
        for (const essai of essais) {
          const adresse = await essai.trouver().catch(() => null); // inconnue d'OpenStreetMap : niveau suivant
          if (!adresse) continue;
          const km = distanceKm(position, adresse);
          if (km > ECART_TOLERE_KM[essai.niveau]) {
            setConflit({ adresse, km, niveau: essai.niveau, reference: form[essai.niveau] });
            return;
          }
          break; // le niveau le plus précis trouvé confirme le point cliqué
        }
        corps = { ...form, latitude: position.lat, longitude: position.lng };
      } else if (mode === "gps") {
        const coord = analyserCoordonnees(coordonnees);
        if (!coord) {
          setErreur("Coordonnées invalides. Format attendu : latitude, longitude (ex. 4.0511, 9.7679).");
          return;
        }
        const lieu = await geocoderInverse(coord.lat, coord.lng).catch(() => null);
        if (!lieu && !(form.pays && form.ville)) {
          setErreur("Lieu non reconnu pour ces coordonnées : passe en mode « Par adresse » pour saisir pays et ville.");
          return;
        }
        corps = { ...form, ...(lieu || {}), latitude: coord.lat, longitude: coord.lng };
      } else {
        const coord =
          (await geocoderAdresse(form.quartier, form.ville, form.pays, form.rue).catch(() => null)) ||
          (form.rue ? await geocoderAdresse(form.quartier, form.ville, form.pays).catch(() => null) : null); // rue inconnue d'OpenStreetMap : position du quartier
        if (!coord) {
          setErreur("Adresse introuvable. Vérifie la ville et le pays, ou place le site sur la carte.");
          return;
        }
        corps = { ...form, latitude: coord.lat, longitude: coord.lng };
      }
      await creer(corps);
    } catch {
      setErreur("Le site n'a pas pu être créé. Réessaie dans un instant.");
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <form className="fs" onSubmit={envoyer}>
      <div className="fs-entete">
        <div>
          <h3>Nouveau site</h3>
          <span>Bâtiment, agence ou local technique à superviser</span>
        </div>
        <button type="button" className="fs-fermer" onClick={onAnnuler} title="Fermer">
          <Icone nom="fermer" taille={18} />
        </button>
      </div>

      <label className="fs-champ">
        <span>Nom du site</span>
        <input name="nom" value={form.nom} onChange={changer} required placeholder="ex. Agence Akwa" autoFocus />
      </label>

      <div className="fs-onglets" role="tablist" aria-label="Emplacement du site">
        {[
          ["carte", "Sur la carte"],
          ["adresse", "Par adresse"],
          ["gps", "Coordonnées GPS"],
        ].map(([valeur, libelle]) => (
          <button key={valeur} type="button" role="tab" aria-selected={mode === valeur} className={mode === valeur ? "actif" : ""} onClick={() => setMode(valeur)}>
            {libelle}
          </button>
        ))}
      </div>

      {mode === "carte" && (
        <div className={`fs-position${position ? " placee" : ""}`}>
          <Icone nom="localisation" taille={18} />
          {position ? (
            <span>
              {recherche ? "Recherche du lieu…" : "Emplacement choisi"}
              <small>
                {position.lat.toFixed(5)}, {position.lng.toFixed(5)} · vérifie sur la carte zoomée, clique ailleurs pour corriger
              </small>
            </span>
          ) : (
            <span>
              Clique sur la carte à l'emplacement du site
              <small>La carte zoome sur le point pour que tu puisses l'affiner</small>
            </span>
          )}
        </div>
      )}

      {mode === "gps" && (
        <label className="fs-champ">
          <span>Coordonnées GPS</span>
          <input value={coordonnees} onChange={(e) => setCoordonnees(e.target.value)} required placeholder="ex. 4.0511, 9.7679" />
        </label>
      )}

      {mode !== "gps" && (
        <div className="fs-grille">
          <label className="fs-champ">
            <span>Pays</span>
            <input name="pays" value={form.pays} onChange={changer} required />
          </label>
          <label className="fs-champ">
            <span>Ville</span>
            <input name="ville" value={form.ville} onChange={changer} required />
          </label>
          <label className="fs-champ">
            <span>Quartier</span>
            <input name="quartier" value={form.quartier} onChange={changer} placeholder="facultatif" />
          </label>
          <label className="fs-champ">
            <span>Rue</span>
            <input name="rue" value={form.rue} onChange={changer} placeholder="facultatif, ex. Boulevard de la République" />
          </label>
        </div>
      )}

      <label className="fs-champ">
        <span>Repère à proximité</span>
        <input name="repere" value={form.repere} onChange={changer} placeholder="facultatif, ex. face à la pharmacie" />
      </label>

      {erreur && <p className="fs-erreur">{erreur}</p>}

      {conflit && (
        <div className="fs-conflit" role="alert">
          <strong>
            {
              {
                rue: `Le point cliqué n'est pas sur ${conflit.reference}`,
                quartier: `Le point cliqué n'est pas dans le quartier ${conflit.reference}`,
                ville: `Le point cliqué ne correspond pas à ${conflit.reference}`,
              }[conflit.niveau]
            }
          </strong>
          <p>
            Il se trouve à environ {formaterDistance(conflit.km)} de {conflit.niveau === "quartier" ? `ce quartier` : conflit.reference}
            {lieuDetecte?.rue && conflit.niveau === "rue"
              ? `, sur ${lieuDetecte.rue}`
              : lieuDetecte?.quartier && conflit.niveau !== "ville"
                ? `, dans le quartier ${lieuDetecte.quartier}`
                : lieuDetecte?.ville
                  ? `, près de ${lieuDetecte.ville}`
                  : ""}
            . L'itinéraire mène aux coordonnées du site : où le placer ?
          </p>
          <div className="fs-conflit-actions">
            <button type="button" className="fs-bouton principal" disabled={envoi} onClick={() => creerAvec(conflit.adresse, conflit.niveau)}>
              {
                {
                  rue: `Placer le site sur ${conflit.reference}`,
                  quartier: `Placer le site dans le quartier ${conflit.reference}`,
                  ville: `Placer le site à ${conflit.reference}`,
                }[conflit.niveau]
              }
            </button>
            <button type="button" className="fs-bouton secondaire" disabled={envoi} onClick={() => creerAvec(position)}>
              Garder le point cliqué
            </button>
          </div>
        </div>
      )}

      <div className="fs-actions">
        <button type="button" className="fs-bouton secondaire" onClick={onAnnuler}>
          Annuler
        </button>
        <button type="submit" className="fs-bouton principal" disabled={envoi || recherche}>
          {envoi ? "Création…" : "Créer le site"}
        </button>
      </div>
    </form>
  );
}
