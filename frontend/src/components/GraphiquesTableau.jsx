import { useState } from "react";

// Graphiques du tableau de bord, dessinés en SVG/HTML sans bibliothèque : anneau de répartition,
// courbe de disponibilité sur 24 h, histogramme des pannes sur 7 jours. Chacun a son infobulle au survol.

const JOURS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

// Anneau : part de chaque état ; au centre, la valeur clé (taux de disponibilité)
export function Anneau({ parts, centre, sousCentre, onSurvol, onFin }) {
  const total = parts.reduce((s, p) => s + p.valeur, 0);
  const rayon = 54;
  const circonference = 2 * Math.PI * rayon;
  const ecart = parts.filter((p) => p.valeur).length > 1 ? 2.5 : 0; // fine séparation entre segments
  let decalage = 0;
  return (
    <svg viewBox="0 0 140 140" className="gt-anneau" role="img" aria-label={`${centre} ${sousCentre}`}>
      <circle cx="70" cy="70" r={rayon} fill="none" stroke="#eef2f9" strokeWidth="16" className="gt-piste" />
      {total > 0 &&
        parts
          .filter((p) => p.valeur)
          .map((p) => {
            const longueur = (p.valeur / total) * circonference;
            const segment = (
              <circle
                key={p.cle}
                cx="70"
                cy="70"
                r={rayon}
                fill="none"
                stroke={p.couleur}
                strokeWidth="16"
                strokeDasharray={`${Math.max(longueur - ecart, 0.5)} ${circonference}`}
                strokeDashoffset={-decalage}
                transform="rotate(-90 70 70)"
                onMouseMove={(e) => onSurvol?.(e, `${p.libelle} : ${p.valeur} (${Math.round((p.valeur / total) * 1000) / 10} %)`)}
                onMouseLeave={onFin}
                style={{ cursor: "default" }}
              />
            );
            decalage += longueur;
            return segment;
          })}
      <text x="70" y="68" textAnchor="middle" className="gt-anneau-valeur">{centre}</text>
      <text x="70" y="86" textAnchor="middle" className="gt-anneau-libelle">{sousCentre}</text>
    </svg>
  );
}

// Courbe de disponibilité (%) sur 24 h, avec réticule et infobulle au survol
export function CourbeDisponibilite({ points }) {
  const [survol, setSurvol] = useState(null);
  const valides = points.filter((p) => p.taux !== null && p.taux !== undefined);
  if (valides.length < 2) return <p className="db-vide">Pas encore assez d'historique.</p>;

  const L = 600;
  const H = 190;
  const marge = { haut: 12, bas: 26, gauche: 40, droite: 10 };
  const mini = Math.min(...valides.map((p) => p.taux));
  // échelle resserrée quand tout va bien (comme les outils de supervision), mais toujours jusqu'à 100 %
  const bas = mini >= 90 ? 80 : mini >= 50 ? 40 : 0;
  const x = (i) => marge.gauche + (i / (points.length - 1)) * (L - marge.gauche - marge.droite);
  const y = (v) => marge.haut + (1 - (v - bas) / (100 - bas)) * (H - marge.haut - marge.bas);
  const coords = points.map((p, i) => (p.taux === null || p.taux === undefined ? null : [x(i), y(p.taux)])).filter(Boolean);
  const ligne = coords.map(([cx, cy], i) => `${i ? "L" : "M"}${cx.toFixed(1)},${cy.toFixed(1)}`).join(" ");
  const aire = `${ligne} L${coords[coords.length - 1][0].toFixed(1)},${y(bas)} L${coords[0][0].toFixed(1)},${y(bas)} Z`;
  const graduations = [bas, (bas + 100) / 2, 100];
  const heure = (p) => new Date(p.heure).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

  const bouger = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xSvg = ((e.clientX - rect.left) / rect.width) * L;
    const i = Math.round(((xSvg - marge.gauche) / (L - marge.gauche - marge.droite)) * (points.length - 1));
    setSurvol(Math.max(0, Math.min(points.length - 1, i)));
  };
  const actif = survol !== null ? points[survol] : null;

  return (
    <div className="gt-courbe">
      <svg viewBox={`0 0 ${L} ${H}`} onMouseMove={bouger} onMouseLeave={() => setSurvol(null)} role="img" aria-label="Disponibilité sur 24 heures">
        <defs>
          <linearGradient id="gt-degrade-aire" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1d74f5" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#17b3e6" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {graduations.map((g) => (
          <g key={g}>
            <line x1={marge.gauche} x2={L - marge.droite} y1={y(g)} y2={y(g)} className="gt-grille" />
            <text x={marge.gauche - 6} y={y(g) + 4} textAnchor="end" className="gt-axe">{Math.round(g)} %</text>
          </g>
        ))}
        {[0, 6, 12, 18, points.length - 1].map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} className="gt-axe">
            {i === points.length - 1 ? "maintenant" : heure(points[i])}
          </text>
        ))}
        <path d={aire} fill="url(#gt-degrade-aire)" />
        <path d={ligne} fill="none" stroke="#1d74f5" strokeWidth="2" strokeLinejoin="round" />
        {actif && actif.taux !== null && (
          <g>
            <line x1={x(survol)} x2={x(survol)} y1={marge.haut} y2={y(bas)} className="gt-reticule" />
            <circle cx={x(survol)} cy={y(actif.taux)} r="4.5" fill="#1d74f5" stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>
      {actif && actif.taux !== null && (
        <div className="gt-bulle" style={{ left: `${(x(survol) / L) * 100}%` }}>
          <strong>{actif.taux} %</strong> à {survol === points.length - 1 ? "maintenant" : heure(actif)}
        </div>
      )}
    </div>
  );
}

// Pannes par jour sur 7 jours (colonnes), rétablissements dans l'infobulle
export function HistogrammePannes({ jours, onSurvol, onFin }) {
  const maxi = Math.max(1, ...jours.map((j) => j.pannes));
  const total = jours.reduce((s, j) => s + j.pannes, 0);
  return (
    <div className="gt-histo">
      <div className="gt-histo-colonnes">
        {jours.map((j, i) => {
          const d = new Date(`${j.jour}T12:00:00`);
          const libelle = i === jours.length - 1 ? "auj." : `${JOURS[d.getDay()]} ${d.getDate()}`;
          return (
            <div
              key={j.jour}
              className="gt-histo-jour"
              onMouseMove={(e) => onSurvol?.(e, `${d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })} : ${j.pannes} panne(s), ${j.retablissements} rétablissement(s)`)}
              onMouseLeave={onFin}
            >
              <span className="gt-histo-valeur">{j.pannes || ""}</span>
              <span className="gt-histo-barre" style={{ height: `${(j.pannes / maxi) * 100}%` }} />
              <span className="gt-histo-libelle">{libelle}</span>
            </div>
          );
        })}
      </div>
      <p className="db-note">{total ? `${total} panne(s) sur les 7 derniers jours` : "Aucune panne sur les 7 derniers jours"}</p>
    </div>
  );
}
