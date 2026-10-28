// Géocodage (Nominatim, OpenStreetMap) : adresse -> coordonnées, coordonnées -> pays / ville / quartier

async function chercher(parties) {
  const requete = parties.filter(Boolean).join(", ");
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(requete)}`;
  const res = await fetch(url);
  const data = await res.json();
  return data && data.length > 0 ? { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) } : null;
}

// `rue` facultative, en dernier pour ne pas changer l'ordre des appels existants.
// Avec une rue, on réessaie sans le quartier : un quartier erroné ou mal orthographié
// (ex. celui d'un autre point cliqué) empêche sinon OpenStreetMap de trouver la rue.
export async function geocoderAdresse(quartier, ville, pays, rue = "") {
  const position = (await chercher([rue, quartier, ville, pays])) || (rue && quartier ? await chercher([rue, ville, pays]) : null);
  if (!position) throw new Error("Adresse introuvable");
  return position;
}

// Lit « 4.0511, 9.7679 » (virgule, point-virgule ou espace) ; renvoie null si ce n'est pas des coordonnées valides
export function analyserCoordonnees(texte) {
  const m = (texte || "").trim().match(/^(-?\d{1,3}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)$/);
  if (!m) return null;
  const lat = parseFloat(m[1].replace(",", "."));
  const lng = parseFloat(m[2].replace(",", "."));
  if (Number.isNaN(lat) || Number.isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export async function geocoderInverse(lat, lng) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=18&addressdetails=1&accept-language=fr&lat=${lat}&lon=${lng}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!data || data.error || !data.address) throw new Error("Lieu introuvable");
  const a = data.address;
  const pays = a.country || "";
  const ville = a.city || a.town || a.village || a.municipality || a.county || a.state || "";
  const quartier = a.suburb || a.neighbourhood || a.quarter || a.city_district || "";
  const rue = a.road || a.pedestrian || a.footway || "";
  if (!pays) throw new Error("Pays introuvable");
  return { pays, ville: ville || pays, quartier, rue };
}
