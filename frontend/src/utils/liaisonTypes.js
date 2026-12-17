// Types de liaison réseau : libellé, catégorie, forme et style de trait.
// Doit rester cohérent avec TYPES_LIAISON dans backend/app/models/liaison_inter_site.py
//
// forme :
//   "trait"  trait plein                       (Ethernet, coaxial)
//   "fibre"  trait épais avec cœur blanc       (fibre optique)
//   "eclair" trait avec un Z (éclair) au milieu (câble série)
//   "ondes"  ondes ((( ))) le long de la liaison (sans fil)

export const TYPES_LIAISON = {
  ethernet:          { label: "Ethernet (cuivre)",       court: "ETH",     categorie: "filaire",  forme: "trait",  couleur: "#5b6b82", epaisseur: 3 },
  fibre_monomode:    { label: "Fibre optique monomode",  court: "FO mono", categorie: "filaire",  forme: "fibre",  couleur: "#e67e22", epaisseur: 5 },
  fibre_multimode:   { label: "Fibre optique multimode", court: "FO multi", categorie: "filaire", forme: "fibre",  couleur: "#f5b041", epaisseur: 5 },
  serie:             { label: "Câble série",             court: "SÉRIE",   categorie: "filaire",  forme: "eclair", couleur: "#9b59b6", epaisseur: 3 },
  coaxial:           { label: "Câble coaxial",           court: "COAX",    categorie: "filaire",  forme: "trait",  couleur: "#a1785c", epaisseur: 4 },
  wifi:              { label: "Wi-Fi",                   court: "Wi-Fi",   categorie: "sans_fil", forme: "ondes",  couleur: "#3498db", epaisseur: 2 },
  faisceau_hertzien: { label: "Faisceau hertzien",       court: "FH",      categorie: "sans_fil", forme: "ondes",  couleur: "#16a085", epaisseur: 2 },
  lte:               { label: "4G / LTE",                court: "4G/LTE",  categorie: "sans_fil", forme: "ondes",  couleur: "#27ae60", epaisseur: 2 },
  satellite:         { label: "Satellite",               court: "SAT",     categorie: "sans_fil", forme: "ondes",  couleur: "#7f8c8d", epaisseur: 2 },
};

export const COULEUR_LIAISON_HS = "#e5484d";
export const COULEUR_LIAISON_INCONNUE = "#7c8aa0";

// Anciennes liaisons saisies en texte libre (« ethernet_cuivre », « serial », « fo »…) : rattachées au type connu
const ALIAS = [
  [/s[eé]rie|serial|\bs\d|hdlc|ppp/i, "serie"],
  [/mono|single|\bsm\b|\bsmf\b/i, "fibre_monomode"],
  [/fibre|fiber|optique|\bfo\b|multi|\bmm\b|\bmmf\b/i, "fibre_multimode"],
  [/coax/i, "coaxial"],
  [/wi-?fi|wlan|802\.11/i, "wifi"],
  [/hertz|\bfh\b|micro-?onde|radio/i, "faisceau_hertzien"],
  [/\blte\b|4g|5g|3g|mobile|gsm/i, "lte"],
  [/satel|\bvsat\b/i, "satellite"],
  [/ether|cuivre|copper|rj-?45|utp|ftp|\bcat\s?\d|gigabit|\bgi\b|\bfa\b/i, "ethernet"],
];

export function normaliserType(type) {
  if (!type || TYPES_LIAISON[type]) return type;
  const trouve = ALIAS.find(([motif]) => motif.test(type));
  return trouve ? trouve[1] : type;
}

export const LIBELLE_CATEGORIE = { filaire: "Filaire", sans_fil: "Sans fil" };

export function libelleLiaison(brut) {
  const type = normaliserType(brut);
  if (!type) return "Non précisé";
  return TYPES_LIAISON[type]?.label || type; // anciennes liaisons : texte libre conservé tel quel
}

// Texte court affiché dans la pastille posée sur la liaison
export function courtLiaison(brut) {
  const type = normaliserType(brut);
  if (!type) return "?";
  if (TYPES_LIAISON[type]) return TYPES_LIAISON[type].court;
  return type.length > 10 ? type.slice(0, 9) + "…" : type;
}

export function categorieLiaison(brut) {
  const type = normaliserType(brut);
  return TYPES_LIAISON[type]?.categorie || null;
}

export function formeLiaison(brut) {
  const type = normaliserType(brut);
  return TYPES_LIAISON[type]?.forme || "inconnu";
}

// Rouge si un des deux équipements est indisponible, sinon couleur du type
export function couleurLiaison(brut, horsService = false) {
  const type = normaliserType(brut);
  if (horsService) return COULEUR_LIAISON_HS;
  return TYPES_LIAISON[type]?.couleur || COULEUR_LIAISON_INCONNUE;
}

export function epaisseurLiaison(brut) {
  const type = normaliserType(brut);
  return TYPES_LIAISON[type]?.epaisseur || 2;
}
