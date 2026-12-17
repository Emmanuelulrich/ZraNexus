// Niveaux de lecture d'une carte, du plus large au plus détaillé (zoom Leaflet / OpenStreetMap)
export const NIVEAUX_ZOOM = [
  { id: "alentours", libelle: "Alentours", detail: "villes et villages voisins", zoom: 10 },
  { id: "ville", libelle: "Ville", detail: "quartiers et grands axes", zoom: 13 },
  { id: "quartier", libelle: "Quartier", detail: "rues et repères", zoom: 15 },
  { id: "rue", libelle: "Rue", detail: "commerces, écoles, stations, entreprises", zoom: 18 },
];
