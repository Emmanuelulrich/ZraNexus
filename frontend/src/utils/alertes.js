// Utilitaires d'alertes partagés (Topologie, globe, listes de sites)

const ORDRE = { catastrophe: 5, disaster: 5, elevee: 4, "élevée": 4, high: 4, moyenne: 3, average: 3, avertissement: 2, warning: 2, information: 1 };
const COULEURS = { catastrophe: "#8e0000", disaster: "#8e0000", elevee: "#e74c3c", "élevée": "#e74c3c", high: "#e74c3c", moyenne: "#f39c12", average: "#f39c12", avertissement: "#f1c40f", warning: "#f1c40f", information: "#3498db" };

// Couleur et intensité (1 à 5) de l'alerte la plus grave d'une liste
export function graviteInfo(alertes) {
  let meilleureCle = null;
  let meilleurScore = 0;
  alertes.forEach((a) => {
    const cle = (a.gravite || "").toLowerCase().trim();
    const score = ORDRE[cle] ?? 1;
    if (score > meilleurScore) {
      meilleurScore = score;
      meilleureCle = cle;
    }
  });
  return { couleur: COULEURS[meilleureCle] || "#e74c3c", score: meilleurScore || 1 };
}

// Texte « nom serveur, IP, pays, ville, site » d'une alerte (lieu du serveur Zabbix émetteur)
export function descriptionServeur(a) {
  const lieu = [
    a.serveur_site_pays && `pays=${a.serveur_site_pays}`,
    a.serveur_site_ville && `ville=${a.serveur_site_ville}`,
    a.serveur_site_nom && `site=${a.serveur_site_nom}`,
  ].filter(Boolean);
  return [`serveur=${a.serveur_zabbix_nom || "Inconnu"}`, a.serveur_zabbix_ip && `ip=${a.serveur_zabbix_ip}`, ...lieu].filter(Boolean).join(", ");
}

// Texte court du problème d'un site, d'après /api/sites/etat (« 2 alerte(s) · 3 équipement(s) HS »)
export function libelleProbleme(etat) {
  if (!etat?.en_alerte) return "";
  return [
    etat.nb_alertes > 0 && `${etat.nb_alertes} alerte(s)`,
    etat.nb_hors_service > 0 && `${etat.nb_hors_service} équipement(s) HS`,
  ].filter(Boolean).join(" · ");
}

// Sites à problème en tête de liste, puis ordre alphabétique
export function trierProblemesEnTete(sites, etatParSite) {
  return [...sites].sort(
    (a, b) => Number(!!etatParSite[b.id]?.en_alerte) - Number(!!etatParSite[a.id]?.en_alerte) || (a.nom || "").localeCompare(b.nom || "")
  );
}

export const CSS_ONDE = `
  .anneau-pulsation { position: absolute; top: 50%; left: 50%; border-radius: 50%; border-style: solid; animation: pulsation-onde 1.5s ease-out infinite; pointer-events: none; }
  @keyframes pulsation-onde { 0% { transform: scale(1); opacity: 0.8; } 100% { transform: scale(2.8); opacity: 0; } }
`;
