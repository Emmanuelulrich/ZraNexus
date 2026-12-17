import { useEffect, useState } from "react";
import { NIVEAUX_ZOOM } from "../utils/niveauxZoom";
import "./niveaux-zoom.css";

const ZOOM_MAX_PAYS = 8; // cadrage « Pays » : jamais plus près, même pour un pays à un seul site

// Barre de niveaux de zoom. `carte` : instance Leaflet (ref du MapContainer).
// `cible` (facultatif) : { nom, points: [[lat, lng], …] }, le pays visé. Avec une cible, le niveau « Pays » cadre
// tous ses points et les autres niveaux zooment sur le centre de ses sites ; sans cible, sur le centre de la vue.
export default function NiveauxZoom({ carte, cible = null, className = "" }) {
  const [zoom, setZoom] = useState(null);

  useEffect(() => {
    if (!carte) return;
    const maj = () => setZoom(carte.getZoom());
    carte.on("zoomend", maj);
    return () => carte.off("zoomend", maj);
  }, [carte]);

  const points = (cible?.points || []).filter(
    (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
  );
  const aCible = points.length > 0;

  const centreCible = () => {
    const lats = points.map((p) => p[0]);
    const lngs = points.map((p) => p[1]);
    return [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lngs) + Math.max(...lngs)) / 2];
  };

  const cadrerPays = () => {
    if (points.length === 1) carte.flyTo(points[0], ZOOM_MAX_PAYS - 2, { duration: 0.8 });
    else carte.flyToBounds(points, { padding: [80, 80], maxZoom: ZOOM_MAX_PAYS, duration: 0.8 });
  };

  const zoomerNiveau = (n) => {
    carte.flyTo(aCible ? centreCible() : carte.getCenter(), n.zoom, { duration: 0.8 });
  };

  const zoomActuel = zoom ?? carte?.getZoom() ?? 0;
  // niveau affiché comme actif : le plus détaillé déjà atteint (« Pays » en dessous d'« Alentours »)
  const actif =
    [...NIVEAUX_ZOOM].reverse().find((n) => zoomActuel >= n.zoom - 1)?.id || (aCible ? "pays" : null);

  const titrePays = aCible
    ? `Pays : tous les sites de ${cible.nom || "ce pays"}`
    : "Pays : clique d'abord sur un pays";

  return (
    <div className={`nz ${className}`} role="group" aria-label="Niveau de zoom">
      <span className="nz-titre" title={aCible && cible.nom ? `Zoom sur ${cible.nom}` : undefined}>
        Zoom{aCible && cible.nom ? ` · ${cible.nom}` : ""}
      </span>
      <button
        type="button"
        className={actif === "pays" ? "actif" : ""}
        title={titrePays}
        disabled={!carte || !aCible}
        onClick={cadrerPays}
      >
        Pays
      </button>
      {NIVEAUX_ZOOM.map((n) => (
        <button
          key={n.id}
          type="button"
          className={actif === n.id ? "actif" : ""}
          title={`${n.libelle} : ${n.detail}${aCible && cible.nom ? ` (centre des sites de ${cible.nom})` : ""}`}
          disabled={!carte}
          onClick={() => zoomerNiveau(n)}
        >
          {n.libelle}
        </button>
      ))}
      <span className="nz-niveau" title="Niveau de zoom actuel (maximum 19)">{Math.round(zoomActuel)}</span>
    </div>
  );
}
