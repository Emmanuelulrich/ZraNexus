import { useEffect, useState } from "react";
import { NIVEAUX_ZOOM } from "../utils/niveauxZoom";
import "./niveaux-zoom.css";

// Barre de niveaux de zoom. `carte` : instance Leaflet (ref du MapContainer) ; zoome sur le centre actuel de la vue.
export default function NiveauxZoom({ carte, className = "" }) {
  const [zoom, setZoom] = useState(null);

  useEffect(() => {
    if (!carte) return;
    const maj = () => setZoom(carte.getZoom());
    carte.on("zoomend", maj);
    return () => carte.off("zoomend", maj);
  }, [carte]);

  const zoomActuel = zoom ?? carte?.getZoom() ?? 0;
  // niveau affiché comme actif : le plus détaillé déjà atteint
  const actif = [...NIVEAUX_ZOOM].reverse().find((n) => zoomActuel >= n.zoom - 1)?.id;

  return (
    <div className={`nz ${className}`} role="group" aria-label="Niveau de zoom">
      <span className="nz-titre">Zoom</span>
      {NIVEAUX_ZOOM.map((n) => (
        <button
          key={n.id}
          type="button"
          className={actif === n.id ? "actif" : ""}
          title={`${n.libelle} : ${n.detail}`}
          disabled={!carte}
          onClick={() => carte.flyTo(carte.getCenter(), n.zoom, { duration: 0.8 })}
        >
          {n.libelle}
        </button>
      ))}
      <span className="nz-niveau" title="Niveau de zoom actuel (maximum 19)">{Math.round(zoomActuel)}</span>
    </div>
  );
}
