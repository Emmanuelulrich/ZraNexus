// État affiché d'un équipement. Sans adresse IP (ex. switch non manageable) ou en mode « aucun », il n'est jamais
// pingé : il est « non supervisé », ni disponible ni hors service, et ne rend pas ses liaisons ni son site « à problème ».
// En mode « suivi » (ex. PC), s'il ne répond pas il est seulement « hors ligne » (éteint), sans alerte.

export const estSupervise = (eq) => eq?.mode_supervision !== "aucun" && !!(eq?.adresse_ip && String(eq.adresse_ip).trim());

// "disponible" | "service_ko" | "indisponible" | "hors_ligne" | "non_supervise"
export function etatEquipement(eq) {
  if (!estSupervise(eq)) return "non_supervise";
  if (eq.statut !== "indisponible") return eq.services_injoignables > 0 && eq.mode_supervision !== "suivi" ? "service_ko" : "disponible";
  return eq.mode_supervision === "suivi" ? "hors_ligne" : "indisponible";
}

export const estHorsService = (eq) => etatEquipement(eq) === "indisponible";

export const ETATS_EQUIPEMENT = {
  disponible: { libelle: "Disponible", couleur: "#2ecc71", texte: "#16a34a" },
  indisponible: { libelle: "Indisponible", couleur: "#e74c3c", texte: "#dc2626" },
  service_ko: {
    libelle: "Service en panne",
    couleur: "#f59e0b",
    texte: "#b45309",
    detail: "L'équipement répond au ping, mais au moins un service surveillé (HTTP, FTP…) ne répond plus.",
  },
  hors_ligne: {
    libelle: "Hors ligne",
    couleur: "#8b9bb4",
    texte: "#475569",
    detail: "Suivi sans alerte : ne répond pas (probablement éteint). Ce n'est pas compté comme une panne.",
  },
  non_supervise: {
    libelle: "Non supervisé",
    couleur: "#94a3b8",
    texte: "#64748b",
    detail: "Pas d'adresse IP ou supervision désactivée : sa disponibilité n'est pas vérifiée (ex. switch non manageable).",
  },
};

export const MODES_SUPERVISION = {
  alerte: { libelle: "Supervisé avec alertes", aide: "Ne répond plus = panne : site « à problème », liaisons rouges, notifications." },
  suivi: { libelle: "Suivi sans alerte", aide: "On voit s'il est allumé ou éteint, sans alerte (conseillé pour les PC)." },
  aucun: { libelle: "Non supervisé", aide: "Jamais pingé (ex. switch non manageable)." },
};

// Types d'équipement considérés comme des postes de travail : suivis sans alerte par défaut (comme côté serveur)
const MOTS_POSTE = ["pc", "ordinateur", "poste", "laptop", "portable", "desktop", "workstation"];
export const modeParDefaut = (libelleType) =>
  (libelleType || "").toLowerCase().split(/[^a-z0-9]+/).some((m) => MOTS_POSTE.includes(m)) ? "suivi" : "alerte";
