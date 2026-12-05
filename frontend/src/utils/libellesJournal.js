// Traduction des requêtes enregistrées dans le journal d'activité en actions compréhensibles.
// Une ligne par route de l'API : [méthode, chemin (expression régulière), libellé].

const N = "\\d+"; // identifiant numérique dans un chemin

const REGLES = [
  ["POST", "/auth/login", "Connexion à l'application"],
  ["POST", "/auth/register", "Création d'un compte"],
  ["GET", "/users/me", "Chargement du profil de l'utilisateur connecté"],
  ["GET", "/users", "Consultation des comptes utilisateurs"],
  ["POST", "/users", "Création d'un compte utilisateur"],
  ["PUT", `/users/${N}/permissions`, "Modification des sites autorisés d'un compte"],
  ["PUT", `/users/${N}`, "Modification d'un compte utilisateur"],
  ["DELETE", `/users/${N}`, "Suppression d'un compte utilisateur"],

  ["GET", "/api/sites/etat", "Lecture de l'état des sites (sites à problème)"],
  ["GET", "/api/sites/pays", "Lecture des sites par pays (carte du monde)"],
  ["GET", "/api/sites/stats", "Lecture des statistiques des sites"],
  ["GET", "/api/sites/suppressions", "Consultation des demandes de suppression de site"],
  ["POST", `/api/sites/${N}/plan`, "Import du plan d'un site"],
  ["POST", `/api/sites/${N}/demande-suppression`, "Demande de suppression d'un site"],
  ["DELETE", `/api/sites/${N}/demande-suppression`, "Refus ou retrait d'une demande de suppression de site"],
  ["GET", `/api/sites/${N}`, "Consultation d'un site"],
  ["PUT", `/api/sites/${N}`, "Modification d'un site"],
  ["DELETE", `/api/sites/${N}`, "Suppression d'un site (validée par l'administrateur)"],
  ["GET", "/api/sites", "Consultation de la liste des sites"],
  ["POST", "/api/sites", "Création d'un site"],

  ["GET", "/api/equipements/evenements", "Lecture de l'activité récente (tableau de bord)"],
  ["GET", "/api/equipements/tendances", "Lecture de la disponibilité et des pannes (tableau de bord)"],
  ["GET", "/api/equipements/stats", "Lecture des statistiques des équipements"],
  ["POST", "/api/equipements/scan-snmp", "Scan SNMP d'un équipement"],
  ["PUT", `/api/equipements/${N}/adresses-priorite`, "Modification de l'ordre des adresses d'un équipement"],
  ["GET", `/api/equipements/${N}/historique`, "Consultation de l'historique d'un équipement"],
  ["GET", `/api/equipements/${N}/interfaces`, "Consultation des interfaces d'un équipement"],
  ["POST", `/api/equipements/${N}/ping`, "Ping d'un équipement"],
  ["GET", `/api/equipements/${N}/services`, "Consultation des services surveillés d'un équipement"],
  ["POST", `/api/equipements/${N}/services`, "Ajout d'un service à surveiller"],
  ["GET", `/api/equipements/${N}`, "Consultation d'un équipement"],
  ["PUT", `/api/equipements/${N}`, "Modification d'un équipement"],
  ["DELETE", `/api/equipements/${N}`, "Suppression d'un équipement"],
  ["GET", "/api/equipements", "Consultation de la liste des équipements"],
  ["POST", "/api/equipements", "Création d'un équipement"],

  ["POST", `/api/services/${N}/tester`, "Vérification immédiate d'un service"],
  ["DELETE", `/api/services/${N}`, "Arrêt de la surveillance d'un service"],

  ["GET", "/api/liaisons/inter-pays/detail", "Lecture des liaisons entre pays (détail)"],
  ["GET", "/api/liaisons/inter-pays", "Lecture des liaisons entre pays (carte du monde)"],
  ["GET", "/api/liaisons/intra-pays/[^/]+", "Lecture des liaisons d'un pays"],
  ["GET", `/api/liaisons/${N}`, "Consultation d'une liaison"],
  ["PUT", `/api/liaisons/${N}`, "Modification d'une liaison"],
  ["DELETE", `/api/liaisons/${N}`, "Suppression d'une liaison"],
  ["GET", "/api/liaisons", "Consultation de la liste des liaisons"],
  ["POST", "/api/liaisons", "Création d'une liaison"],

  ["GET", "/api/topologie/positions", "Lecture des positions sur la topologie"],
  ["PUT", "/api/topologie/positions", "Déplacement d'équipements sur la topologie"],
  ["DELETE", `/api/topologie/positions/${N}`, "Retrait d'un équipement de la topologie"],
  ["GET", "/api/topologie/zones", "Lecture des zones de la topologie"],
  ["POST", "/api/topologie/zones", "Création d'une zone sur la topologie"],
  ["PUT", `/api/topologie/zones/${N}`, "Modification d'une zone de la topologie"],
  ["DELETE", `/api/topologie/zones/${N}`, "Suppression d'une zone de la topologie"],

  ["POST", `/api/type-equipements/${N}/icone`, "Import de l'icône d'un type d'équipement"],
  ["GET", `/api/type-equipements/${N}`, "Consultation d'un type d'équipement"],
  ["PUT", `/api/type-equipements/${N}`, "Modification d'un type d'équipement"],
  ["DELETE", `/api/type-equipements/${N}`, "Suppression d'un type d'équipement"],
  ["GET", "/api/type-equipements", "Lecture des types d'équipements"],
  ["POST", "/api/type-equipements", "Création d'un type d'équipement"],

  ["POST", "/api/alertes/zabbix", "Réception d'une alerte Zabbix"],
  ["PUT", `/api/alertes/${N}/resoudre`, "Résolution d'une alerte"],
  ["GET", "/api/alertes", "Lecture des alertes"],

  ["GET", `/api/serveurs-zabbix/${N}/hotes`, "Lecture des hôtes d'un serveur Zabbix"],
  ["POST", `/api/serveurs-zabbix/${N}/importer`, "Import d'hôtes depuis Zabbix"],
  ["POST", `/api/serveurs-zabbix/${N}/tester-api`, "Test de l'API d'un serveur Zabbix"],
  ["PUT", `/api/serveurs-zabbix/${N}`, "Modification d'un serveur Zabbix"],
  ["DELETE", `/api/serveurs-zabbix/${N}`, "Suppression d'un serveur Zabbix"],
  ["GET", "/api/serveurs-zabbix", "Consultation des serveurs Zabbix"],
  ["POST", "/api/serveurs-zabbix", "Ajout d'un serveur Zabbix"],

  ["GET", "/api/config/notifications", "Consultation des réglages de notification"],
  ["PUT", "/api/config/notifications", "Modification des réglages de notification"],

  ["DELETE", `/api/permissions/${N}`, "Retrait d'un accès à un site"],
  ["GET", "/api/permissions", "Consultation des accès aux sites"],
  ["POST", "/api/permissions", "Attribution d'un accès à un site"],

  ["GET", "/api/terminal", "Ouverture du terminal de diagnostic"],
  ["GET", "/api/journal", "Consultation du journal d'activité"],
  ["GET", "/uploads/.+", "Affichage d'un fichier importé (plan ou icône)"],
].map(([methode, chemin, libelle]) => ({ methode, regex: new RegExp(`^${chemin}/?$`), libelle }));

// Repli pour une route absente de la table : verbe + ressource en français
const VERBES = { GET: "Consultation", POST: "Création", PUT: "Modification", PATCH: "Modification", DELETE: "Suppression" };

export function libelleAction(methode, chemin) {
  const regle = REGLES.find((r) => r.methode === methode && r.regex.test(chemin));
  if (regle) return regle.libelle;
  const ressource = (chemin || "").replace(/^\/(api\/)?/, "").split("/")[0].replace(/-/g, " ");
  return `${VERBES[methode] || "Action"} : ${ressource || "application"}`;
}

// Résultat de la requête, en clair
export function libelleResultat(code) {
  if (!code) return { texte: "", couleur: "#94a3b8" };
  if (code >= 200 && code < 300) return { texte: "Réussi", couleur: "#16a34a" };
  if (code === 307 || code === 308) return { texte: "Redirigé", couleur: "#64748b" };
  if (code === 401) return { texte: "Non connecté", couleur: "#d97706" };
  if (code === 403) return { texte: "Refusé (droits insuffisants)", couleur: "#d97706" };
  if (code === 404) return { texte: "Introuvable", couleur: "#dc2626" };
  if (code === 409 || code === 422 || code === 400) return { texte: "Refusé (données invalides)", couleur: "#dc2626" };
  if (code >= 500) return { texte: "Erreur du serveur", couleur: "#dc2626" };
  return { texte: "Échec", couleur: "#dc2626" };
}
