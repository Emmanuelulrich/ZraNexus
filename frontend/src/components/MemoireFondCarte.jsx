import { useMapEvents } from "react-leaflet";

// Fond de carte (Plan, Sombre, Satellite…) mémorisé dans le navigateur : il reste celui choisi
// jusqu'à ce que l'utilisateur en sélectionne un autre dans le sélecteur de couches.

export default function MemoireFondCarte({ cle }) {
  useMapEvents({
    baselayerchange: (e) => {
      try {
        localStorage.setItem(cle, e.name);
      } catch {
        /* stockage indisponible (navigation privée) : le choix vaut pour cette visite seulement */
      }
    },
  });
  return null;
}
