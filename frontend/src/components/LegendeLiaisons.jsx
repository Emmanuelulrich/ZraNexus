import { useState } from "react";
import { TYPES_LIAISON, LIBELLE_CATEGORIE } from "../utils/liaisonTypes";
import ApercuLiaison from "./TraceLiaison";

// Légende des types de liaison (repliable). `style` permet de la positionner.
export default function LegendeLiaisons({ style, ouverteParDefaut = false }) {
  const [ouverte, setOuverte] = useState(ouverteParDefaut);

  return (
    <div
      style={{
        position: "absolute",
        zIndex: 1000,
        background: "white",
        borderRadius: "6px",
        boxShadow: "0 1px 6px rgba(0,0,0,0.3)",
        fontSize: "12px",
        ...style,
      }}
    >
      <button
        onClick={() => setOuverte(!ouverte)}
        style={{ border: "none", background: "transparent", padding: "6px 10px", cursor: "pointer", fontWeight: "bold" }}
      >
        {ouverte ? "▾" : "▸"} Légende des liaisons
      </button>
      {ouverte && (
        <div style={{ padding: "0 10px 8px" }}>
          {["filaire", "sans_fil"].map((cat) => (
            <div key={cat} style={{ marginBottom: "4px" }}>
              <div style={{ color: "#777", margin: "4px 0 2px" }}>{LIBELLE_CATEGORIE[cat]}</div>
              {Object.entries(TYPES_LIAISON)
                .filter(([, t]) => t.categorie === cat)
                .map(([cle, t]) => (
                  <div key={cle} style={{ display: "flex", alignItems: "center", gap: "8px", margin: "2px 0" }}>
                    <ApercuLiaison type={cle} />
                    <span>{t.label}</span>
                  </div>
                ))}
            </div>
          ))}
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "6px", borderTop: "1px solid #eee", paddingTop: "6px" }}>
            <ApercuLiaison type="ethernet" horsService />
            <span>Liaison coupée : un équipement relié est indisponible</span>
          </div>
          <div style={{ color: "#777", margin: "6px 0 2px" }}>Pastille au bout de la liaison (topologie)</div>
          {[
            ["#22c55e", "L'équipement répond"],
            ["#f59e0b", "Un de ses services ne répond plus"],
            ["#ef4444", "Équipement indisponible"],
            ["#94a3b8", "Non supervisé ou hors ligne"],
          ].map(([couleur, texte]) => (
            <div key={couleur} style={{ display: "flex", alignItems: "center", gap: "8px", margin: "2px 0" }}>
              <svg width={50} height={14} style={{ flexShrink: 0 }} aria-hidden="true">
                <line x1={2} y1={7} x2={36} y2={7} stroke="#5b6b82" strokeWidth={2.5} />
                <circle cx={40} cy={7} r={4.5} fill={couleur} stroke="#fff" strokeWidth={2} />
              </svg>
              <span>{texte}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
