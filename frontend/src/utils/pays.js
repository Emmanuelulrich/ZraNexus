// Clé de comparaison d'un nom de pays : sans accents, sans casse, espaces normalisés
export function clePays(nom) {
  return (nom || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

export function memePays(a, b) {
  return clePays(a) === clePays(b);
}
