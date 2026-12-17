// Fiche d'intervention d'un site (PDF).
// L'itinéraire n'est pas figé dans la fiche : un lien et un QR code ouvrent Google Maps, qui calcule le trajet
// selon le mode de transport choisi, la position du technicien et le trafic au moment du départ.
import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import api from "../services/api";
import { estHorsService, estSupervise, etatEquipement, ETATS_EQUIPEMENT } from "./statutEquipement";

export const lienItineraire = (site) => `https://www.google.com/maps/dir/?api=1&destination=${site.latitude},${site.longitude}`;

const adresse = (site) => [site.rue, site.quartier, site.ville, site.pays].filter(Boolean).join(", ");

// ───────── Carte de situation (tuiles OpenStreetMap assemblées sur un canevas) ─────────

function chargerImage(url) {
  return new Promise((ok) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = url;
  });
}

async function carteSituation(lat, lng, zoom = 16, largeur = 1000, hauteur = 480) {
  const n = 2 ** zoom;
  const rad = (lat * Math.PI) / 180;
  const px = ((lng + 180) / 360) * n * 256;
  const py = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n * 256;
  const x0 = px - largeur / 2;
  const y0 = py - hauteur / 2;

  const toile = document.createElement("canvas");
  toile.width = largeur;
  toile.height = hauteur;
  const g = toile.getContext("2d");
  g.fillStyle = "#eef1f6";
  g.fillRect(0, 0, largeur, hauteur);

  const tuiles = [];
  for (let tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + largeur) / 256); tx++) {
    for (let ty = Math.floor(y0 / 256); ty <= Math.floor((y0 + hauteur) / 256); ty++) {
      tuiles.push({ tx, ty, promesse: chargerImage(`https://tile.openstreetmap.org/${zoom}/${((tx % n) + n) % n}/${ty}.png`) });
    }
  }
  const delai = new Promise((ok) => setTimeout(ok, 10000));
  await Promise.race([Promise.all(tuiles.map((t) => t.promesse)), delai]);
  let dessinees = 0;
  for (const t of tuiles) {
    const img = await Promise.race([t.promesse, Promise.resolve(null)]);
    if (img) {
      g.drawImage(img, t.tx * 256 - x0, t.ty * 256 - y0);
      dessinees++;
    }
  }
  if (!dessinees) return null;

  // repère du site
  const cx = largeur / 2;
  const cy = hauteur / 2;
  g.fillStyle = "rgba(225, 29, 72, 0.18)";
  g.beginPath();
  g.arc(cx, cy, 26, 0, 2 * Math.PI);
  g.fill();
  g.fillStyle = "#e11d48";
  g.strokeStyle = "#ffffff";
  g.lineWidth = 4;
  g.beginPath();
  g.arc(cx, cy, 11, 0, 2 * Math.PI);
  g.fill();
  g.stroke();

  g.font = "14px sans-serif";
  const credit = "© contributeurs OpenStreetMap";
  const lg = g.measureText(credit).width;
  g.fillStyle = "rgba(255,255,255,0.85)";
  g.fillRect(largeur - lg - 14, hauteur - 24, lg + 14, 24);
  g.fillStyle = "#333";
  g.fillText(credit, largeur - lg - 7, hauteur - 7);

  try {
    return toile.toDataURL("image/jpeg", 0.88);
  } catch {
    return null; // tuiles refusées par le navigateur (canevas « taché ») : la fiche se fait sans carte
  }
}

// ───────── PDF ─────────

// Les polices standard du PDF ne couvrent que l'alphabet latin (Windows-1252) : le reste devient « ? »
const EXTRAS_1252 = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const propre = (texte) =>
  [...String(texte ?? "")].map((c) => (c.charCodeAt(0) < 0x7f || (c.charCodeAt(0) >= 0xa0 && c.charCodeAt(0) <= 0xff) || EXTRAS_1252.includes(c) ? c : "?")).join("");

const BLEU = [36, 73, 224];
const ENCRE = [20, 32, 90];
const DOUX = [100, 116, 139];
const ROUGE = [220, 38, 38];
const VERT = [22, 163, 74];

async function donneesDuSite(site) {
  const headers = { Authorization: `Bearer ${localStorage.getItem("token")}` };
  const [eq, ty, al] = await Promise.all([
    api.get("/api/equipements/", { headers }),
    api.get("/api/type-equipements/", { headers }),
    api.get("/api/alertes/", { headers }),
  ]);
  const equipements = eq.data.filter((e) => e.site_id === site.id);
  const ids = new Set(equipements.map((e) => e.id));
  const alertes = al.data.filter((a) => !a.resolue && (a.site_id === site.id || ids.has(a.equipement_id)));
  const typeParId = Object.fromEntries(ty.data.map((t) => [t.id, t.libelle]));
  return { equipements, alertes, typeParId };
}

export async function genererFicheIntervention(site) {
  const { equipements, alertes, typeParId } = await donneesDuSite(site);
  const aCoordonnees = site.latitude != null && site.longitude != null;
  const lien = aCoordonnees ? lienItineraire(site) : null;
  const [qr, carte] = await Promise.all([
    lien ? QRCode.toDataURL(lien, { margin: 1, width: 360, errorCorrectionLevel: "M" }) : null,
    aCoordonnees ? carteSituation(site.latitude, site.longitude) : null,
  ]);

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const marge = 15;
  const largeurUtile = 210 - 2 * marge;
  const maintenant = new Date().toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });

  // En-tête
  doc.setFillColor(...BLEU);
  doc.rect(0, 0, 210, 26, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("ZraNexus", marge, 12);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text("Fiche d'intervention", marge, 19.5);
  doc.setFontSize(9);
  doc.text(propre(`Générée le ${maintenant}`), 210 - marge, 19.5, { align: "right" });

  // Identité et adresse du site (colonne de gauche), QR code (à droite)
  const largeurTexte = lien ? 125 : largeurUtile;
  let y = 38;
  doc.setTextColor(...ENCRE);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text(doc.splitTextToSize(propre(site.nom), largeurTexte), marge, y);
  y += 9;

  const champ = (libelle, valeur) => {
    if (!valeur) return;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...DOUX);
    doc.text(propre(libelle.toUpperCase()), marge, y);
    y += 4.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(...ENCRE);
    const lignes = doc.splitTextToSize(propre(valeur), largeurTexte);
    doc.text(lignes, marge, y);
    y += lignes.length * 5 + 3;
  };
  champ("Adresse", adresse(site));
  champ("Repère à proximité", site.repere);
  champ("Coordonnées GPS", aCoordonnees ? `${site.latitude.toFixed(6)}, ${site.longitude.toFixed(6)}` : "non renseignées");

  if (lien) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...DOUX);
    doc.text("ITINÉRAIRE", marge, y);
    y += 4.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...BLEU);
    doc.textWithLink(propre(lien), marge, y, { url: lien });
    y += 4.5;
    doc.setFontSize(8.5);
    doc.setTextColor(...DOUX);
    doc.text(
      doc.splitTextToSize("Ouvre Google Maps : choisissez le mode de transport (voiture, à pied, moto, transports) au départ.", largeurTexte),
      marge,
      y
    );
    y += 8;

    const tailleQr = 42;
    const xQr = 210 - marge - tailleQr;
    doc.addImage(qr, "PNG", xQr, 32, tailleQr, tailleQr);
    doc.setFontSize(8.5);
    doc.setTextColor(...ENCRE);
    doc.text("Scanner pour l'itinéraire", xQr + tailleQr / 2, 32 + tailleQr + 4, { align: "center" });
  }

  // Carte de situation
  y = Math.max(y, 86) + 2;
  if (carte) {
    const hauteurCarte = (largeurUtile * 480) / 1000;
    doc.addImage(carte, "JPEG", marge, y, largeurUtile, hauteurCarte);
    doc.setDrawColor(221, 227, 241);
    doc.rect(marge, y, largeurUtile, hauteurCarte);
    y += hauteurCarte + 4;
    doc.setFontSize(8.5);
    doc.setTextColor(...DOUX);
    doc.text("Carte de situation : le point rouge marque l'emplacement du site.", marge, y);
    y += 8;
  }

  // État du site
  const indisponibles = equipements.filter(estHorsService).length;
  const nonSupervises = equipements.filter((e) => !estSupervise(e)).length;
  const ligneSiPlusDePlace = (besoin) => {
    if (y + besoin > 282) {
      doc.addPage();
      y = 20;
    }
  };
  ligneSiPlusDePlace(20);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(...ENCRE);
  doc.text("État du site", marge, y);
  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const probleme = indisponibles > 0 || alertes.length > 0;
  doc.setTextColor(...(probleme ? ROUGE : VERT));
  doc.text(
    propre(
      probleme
        ? `À problème : ${indisponibles} équipement(s) indisponible(s) sur ${equipements.length - nonSupervises} supervisé(s), ${alertes.length} alerte(s) en cours`
        : `Aucun problème : ${equipements.length - nonSupervises} équipement(s) supervisé(s) disponible(s), aucune alerte`
    ),
    marge,
    y
  );
  y += 7;
  if (nonSupervises) {
    doc.setFontSize(9);
    doc.setTextColor(...DOUX);
    doc.text(propre(`${nonSupervises} équipement(s) non supervisé(s) : sans adresse IP, leur état n'est pas vérifiable (ex. switch non manageable).`), marge, y - 2);
    y += 5;
  }

  if (equipements.length) {
    const colonnes = [
      { titre: "Équipement", x: marge + 2 },
      { titre: "Type", x: marge + 72 },
      { titre: "Adresse IP", x: marge + 117 },
      { titre: "Statut", x: marge + 152 },
    ];
    const entete = () => {
      doc.setFillColor(238, 243, 254);
      doc.rect(marge, y - 4.5, largeurUtile, 7, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(...ENCRE);
      colonnes.forEach((c) => doc.text(c.titre, c.x, y));
      y += 7;
    };
    entete();
    doc.setFont("helvetica", "normal");
    // indisponibles en premier : ce sont eux que le technicien vient voir
    const tries = [...equipements].sort((a, b) => Number(estHorsService(b)) - Number(estHorsService(a)) || a.nom.localeCompare(b.nom));
    for (const e of tries) {
      if (y > 282) {
        doc.addPage();
        y = 20;
        entete();
        doc.setFont("helvetica", "normal");
      }
      doc.setFontSize(9.5);
      doc.setTextColor(...ENCRE);
      doc.text(doc.splitTextToSize(propre(e.nom), 66)[0], colonnes[0].x, y);
      doc.text(doc.splitTextToSize(propre(typeParId[e.type_id] || "Type inconnu"), 42)[0], colonnes[1].x, y);
      doc.text(propre(e.adresse_ip || "-"), colonnes[2].x, y);
      const etat = etatEquipement(e);
      doc.setTextColor(...(etat === "indisponible" ? ROUGE : etat === "disponible" ? VERT : DOUX));
      doc.setFont("helvetica", "bold");
      doc.text(propre(ETATS_EQUIPEMENT[etat].libelle), colonnes[3].x, y);
      doc.setFont("helvetica", "normal");
      doc.setDrawColor(235, 239, 247);
      doc.line(marge, y + 2.2, marge + largeurUtile, y + 2.2);
      y += 6.5;
    }
    y += 3;
  }

  if (alertes.length) {
    ligneSiPlusDePlace(14);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...ENCRE);
    doc.text("Alertes en cours", marge, y);
    y += 6;
    doc.setFontSize(9.5);
    for (const a of alertes) {
      const lignes = doc.splitTextToSize(propre(`[${a.gravite}] ${a.message}`), largeurUtile - 4);
      ligneSiPlusDePlace(lignes.length * 4.5 + 2);
      doc.setTextColor(...ROUGE);
      doc.setFont("helvetica", "normal");
      doc.text(lignes, marge + 2, y);
      y += lignes.length * 4.5 + 2;
    }
  }

  // Pied de page
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(...DOUX);
    doc.text(propre(`ZraNexus · ${site.nom} · page ${p}/${pages}`), 210 / 2, 291, { align: "center" });
  }

  const nomFichier = `fiche-intervention-${String(site.nom).normalize("NFD").replace(/[^\w-]+/g, "-").replace(/-+/g, "-")}.pdf`;
  doc.save(nomFichier);
  return { carteIncluse: !!carte };
}
