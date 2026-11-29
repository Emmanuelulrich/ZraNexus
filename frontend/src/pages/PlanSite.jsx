import { useEffect, useState, useRef, useMemo } from "react";
import api from "../services/api";
import { TraceLiaison } from "../components/TraceLiaison";
import LegendeLiaisons from "../components/LegendeLiaisons";
import { couleurLiaison, courtLiaison, libelleLiaison, categorieLiaison, LIBELLE_CATEGORIE } from "../utils/liaisonTypes";
import { urlIconeEquipement } from "../utils/iconesEquipements";
import { etatEquipement, estHorsService, ETATS_EQUIPEMENT } from "../utils/statutEquipement";
import "./plansite.css";

// Taille des icônes d'équipement : proportionnelle à la largeur affichée du plan (échelle réglable)
const ECHELLES_ICONES = { petite: 0.022, moyenne: 0.03, grande: 0.04 };
function tailleMarqueur(largeurPlan, echelle) {
  return Math.round(Math.min(44, Math.max(18, largeurPlan * ECHELLES_ICONES[echelle])));
}
const ZOOMS = [1, 1.25, 1.5, 2, 2.5, 3];
const ECART_LIAISONS = 10; // px entre plusieurs liaisons reliant les deux mêmes équipements

// Segment d'une liaison en pixels : de bord à bord des marqueurs, décalé si plusieurs liaisons relient la même paire
function segmentLiaison(a, b, decalage, taille) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const longueur = Math.hypot(dx, dy);
  const rayon = taille / 2 + 3;
  if (longueur < rayon * 2 + 4) return null; // marqueurs qui se chevauchent : rien à tracer
  const ux = dx / longueur;
  const uy = dy / longueur;
  const ox = -uy * decalage;
  const oy = ux * decalage;
  return {
    p1: [a.x + ux * rayon + ox, a.y + uy * rayon + oy],
    p2: [b.x - ux * rayon + ox, b.y - uy * rayon + oy],
  };
}

function PlanSite() {
  const [sites, setSites] = useState([]);
  const [equipements, setEquipements] = useState([]);
  const [types, setTypes] = useState([]);
  const [liaisons, setLiaisons] = useState([]);
  const [siteSelectionneId, setSiteSelectionneId] = useState("");
  const [fichierPlan, setFichierPlan] = useState(null);
  const [equipementAPositionner, setEquipementAPositionner] = useState("");
  const [idEnDeplacement, setIdEnDeplacement] = useState(null);
  const [erreur, setErreur] = useState("");
  const [messageUpload, setMessageUpload] = useState("");
  const [largeurPlan, setLargeurPlan] = useState("");
  const [afficherCouvertureWifi, setAfficherCouvertureWifi] = useState(false);
  const [afficherNoms, setAfficherNoms] = useState(true);
  const [equipementPorteeAAjuster, setEquipementPorteeAAjuster] = useState("");
  const [valeurPorteeAffichee, setValeurPorteeAffichee] = useState("");
  const [liaisonSelectionnee, setLiaisonSelectionnee] = useState(null);
  const [taillePlan, setTaillePlan] = useState({ l: 0, h: 0 }); // taille affichée de l'image, en pixels
  const [zoom, setZoom] = useState(1); // 1 = plan à la largeur de la zone, au-delà on défile dans le cadre
  const [echelleIcones, setEchelleIcones] = useState("petite");

  const imageRef = useRef(null);

  const token = localStorage.getItem("token");
  const headers = { Authorization: `Bearer ${token}` };
  const apiUrl = import.meta.env.VITE_API_URL || ""; // vide = même origine (nginx relaie /uploads)

  const chargerDonnees = async () => {
    try {
      const [sitesRes, equipementsRes, typesRes, liaisonsRes] = await Promise.all([
        api.get("/api/sites", { headers }),
        api.get("/api/equipements", { headers }),
        api.get("/api/type-equipements", { headers }),
        api.get("/api/liaisons/", { headers }),
      ]);
      setSites(sitesRes.data);
      setEquipements(equipementsRes.data);
      setTypes(typesRes.data);
      setLiaisons(liaisonsRes.data);
    } catch {
      setErreur("Impossible de charger les données.");
    }
  };

  useEffect(() => {
    chargerDonnees();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Plein écran sur le cadre du plan (barre de zoom, plan, légende et fiche de liaison)
  const cadreRef = useRef(null);
  const [pleinEcran, setPleinEcran] = useState(false);
  useEffect(() => {
    const maj = () => setPleinEcran(document.fullscreenElement === cadreRef.current && !!cadreRef.current);
    document.addEventListener("fullscreenchange", maj);
    return () => document.removeEventListener("fullscreenchange", maj);
  }, []);
  const basculerPleinEcran = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else cadreRef.current?.requestFullscreen().catch((err) => setErreur("Impossible d'activer le plein écran : " + err.message));
  };

  const siteSelectionne = sites.find((s) => s.id === parseInt(siteSelectionneId));
  const equipementsDuSite = useMemo(
    () => equipements.filter((eq) => eq.site_id === parseInt(siteSelectionneId)),
    [equipements, siteSelectionneId]
  );

  // Les liaisons sont tracées en pixels : on suit la taille réelle de l'image affichée
  const planUrl = siteSelectionne?.plan_origine;
  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    const mesurer = () => setTaillePlan({ l: image.clientWidth, h: image.clientHeight });
    const observateur = new ResizeObserver(mesurer);
    observateur.observe(image);
    return () => observateur.disconnect();
  }, [planUrl]);

  // Position d'un équipement en pixels sur le plan affiché
  const enPixels = (eq) => ({ x: eq.position_sur_plan.x * taillePlan.l, y: eq.position_sur_plan.y * taillePlan.h });

  // Liaisons dont les deux équipements sont placés sur ce plan
  const liaisonsDuPlan = useMemo(() => {
    const parId = Object.fromEntries(equipementsDuSite.filter((eq) => eq.position_sur_plan).map((eq) => [eq.id, eq]));
    const retenues = liaisons.filter((l) => parId[l.equipement_source_id] && parId[l.equipement_destination_id]);
    const cle = (l) => [l.equipement_source_id, l.equipement_destination_id].sort((a, b) => a - b).join("-");
    const total = {};
    retenues.forEach((l) => (total[cle(l)] = (total[cle(l)] || 0) + 1));
    const rang = {};
    return retenues.map((l) => {
      const k = cle(l);
      const i = rang[k] || 0;
      rang[k] = i + 1;
      const source = parId[l.equipement_source_id];
      const destination = parId[l.equipement_destination_id];
      return {
        liaison: l,
        source,
        destination,
        horsService: estHorsService(source) || estHorsService(destination),
        decalage: (i - (total[k] - 1) / 2) * ECART_LIAISONS,
        // position de l'étiquette le long du trait (0 à 1) : étalées pour ne pas se chevaucher
        positionEtiquette: 0.5 + (i - (total[k] - 1) / 2) * 0.22,
      };
    });
  }, [liaisons, equipementsDuSite]);

  const enregistrerPosition = async (equipementId, x, y) => {
    try {
      await api.put(`/api/equipements/${equipementId}`, { position_sur_plan: { x, y } }, { headers });
      chargerDonnees();
    } catch {
      setErreur("Erreur lors du positionnement de l'équipement.");
    }
  };

  const enregistrerPorteeAffichee = async () => {
    const equipement = equipements.find((eq) => eq.id === parseInt(equipementPorteeAAjuster));
    if (!equipement) return;
    const maxAutorise = equipement.portee_wifi_metres || 0;
    const valeur = parseFloat(valeurPorteeAffichee);
    if (isNaN(valeur) || valeur < 0) {
      setErreur("Portée invalide.");
      return;
    }
    if (valeur > maxAutorise) {
      setErreur(`La portée affichée ne peut pas dépasser la portée maximale (${maxAutorise} m).`);
      return;
    }
    try {
      await api.put(`/api/equipements/${equipementPorteeAAjuster}`, { portee_wifi_affichee_metres: valeur }, { headers });
      setErreur("");
      chargerDonnees();
    } catch {
      setErreur("Erreur lors de l'enregistrement de la portée affichée.");
    }
  };

  const enregistrerLargeurPlan = async (e) => {
    e.preventDefault();
    try {
      await api.put(`/api/sites/${siteSelectionneId}`, { largeur_plan_metres: parseFloat(largeurPlan) }, { headers });
      chargerDonnees();
    } catch {
      setErreur("Erreur lors de l'enregistrement de la largeur du plan.");
    }
  };

  const handleUploadPlan = async (e) => {
    e.preventDefault();
    if (!fichierPlan) return;
    const formData = new FormData();
    formData.append("fichier", fichierPlan);
    try {
      await api.post(`/api/sites/${siteSelectionneId}/plan`, formData, {
        headers: { ...headers, "Content-Type": "multipart/form-data" },
      });
      setMessageUpload("Plan importé avec succès.");
      setFichierPlan(null);
      chargerDonnees();
    } catch {
      setErreur("Erreur lors de l'import du plan.");
    }
  };

  const handleClicSurPlan = (e) => {
    if (!equipementAPositionner) {
      setLiaisonSelectionnee(null);
      return;
    }
    const rect = imageRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    enregistrerPosition(equipementAPositionner, x, y);
  };

  const handleDragStart = (e, equipementId) => {
    setIdEnDeplacement(equipementId);
    e.dataTransfer.setData("text/plain", equipementId);
  };

  const handleDropSurPlan = (e) => {
    e.preventDefault();
    if (!idEnDeplacement || !imageRef.current) return;
    const rect = imageRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    enregistrerPosition(idEnDeplacement, x, y);
    setIdEnDeplacement(null);
  };

  const taille = tailleMarqueur(taillePlan.l, echelleIcones);
  const detail = liaisonSelectionnee && liaisonsDuPlan.find((x) => x.liaison.id === liaisonSelectionnee);

  return (
    <div className="ps">
      <header className="ps-entete">
        <h1>Plan de site</h1>
        <p>Positionne les équipements sur le plan du bâtiment et visualise leurs liaisons.</p>
      </header>

      {erreur && (
        <p className="ps-message erreur" onClick={() => setErreur("")} title="Cliquer pour fermer">
          {erreur}
        </p>
      )}
      {messageUpload && <p className="ps-message succes">{messageUpload}</p>}

      <div className="ps-barre">
        <label className="ps-champ">
          <span>Site</span>
          <select
            value={siteSelectionneId}
            onChange={(e) => {
              setSiteSelectionneId(e.target.value);
              setMessageUpload("");
              setEquipementAPositionner("");
              setLiaisonSelectionnee(null);
              const site = sites.find((s) => s.id === parseInt(e.target.value));
              setLargeurPlan(site?.largeur_plan_metres || "");
            }}
          >
            <option value="">Choisir un site…</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nom}
              </option>
            ))}
          </select>
        </label>

        {siteSelectionne && planUrl && (
          <>
            <label className="ps-champ">
              <span>Placer un équipement</span>
              <select value={equipementAPositionner} onChange={(e) => setEquipementAPositionner(e.target.value)}>
                <option value="">Sélectionner un équipement…</option>
                {equipementsDuSite.map((eq) => (
                  <option key={eq.id} value={eq.id}>
                    {eq.nom}
                    {eq.position_sur_plan ? "" : " (non placé)"}
                  </option>
                ))}
              </select>
            </label>

            <form className="ps-champ" onSubmit={enregistrerLargeurPlan}>
              <span>Largeur réelle (m)</span>
              <div className="ps-ligne">
                <input type="number" value={largeurPlan} onChange={(e) => setLargeurPlan(e.target.value)} />
                <button type="submit" className="ps-bouton">Enregistrer</button>
              </div>
            </form>

            <div className="ps-options">
              <label>
                <input type="checkbox" checked={afficherNoms} onChange={(e) => setAfficherNoms(e.target.checked)} />
                Noms des équipements
              </label>
              <label>
                <input type="checkbox" checked={afficherCouvertureWifi} onChange={(e) => setAfficherCouvertureWifi(e.target.checked)} />
                Couverture Wi-Fi
              </label>
            </div>
          </>
        )}
      </div>

      {siteSelectionne && planUrl && (
        <p className="ps-aide">
          {equipementAPositionner
            ? "👉 Clique sur le plan pour placer cet équipement."
            : "Astuce : glisse-dépose un équipement déjà placé pour le déplacer. Clique sur une liaison pour voir son détail."}
          {afficherCouvertureWifi && !(siteSelectionne.largeur_plan_metres > 0) && " La couverture Wi-Fi nécessite la largeur réelle du plan."}
        </p>
      )}

      {afficherCouvertureWifi && siteSelectionne && planUrl && (
        <div className="ps-barre ps-barre-secondaire">
          <label className="ps-champ">
            <span>Ajuster la portée affichée</span>
            <div className="ps-ligne">
              <select
                value={equipementPorteeAAjuster}
                onChange={(e) => {
                  setEquipementPorteeAAjuster(e.target.value);
                  const eq = equipements.find((x) => x.id === parseInt(e.target.value));
                  setValeurPorteeAffichee(eq?.portee_wifi_affichee_metres ?? eq?.portee_wifi_metres ?? "");
                }}
              >
                <option value="">Équipement…</option>
                {equipementsDuSite
                  .filter((eq) => eq.position_sur_plan && eq.portee_wifi_metres > 0)
                  .map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.nom} (max {eq.portee_wifi_metres} m)
                    </option>
                  ))}
              </select>
              {equipementPorteeAAjuster && (
                <>
                  <input
                    type="number"
                    min="0"
                    max={equipements.find((eq) => eq.id === parseInt(equipementPorteeAAjuster))?.portee_wifi_metres}
                    value={valeurPorteeAffichee}
                    onChange={(e) => setValeurPorteeAffichee(e.target.value)}
                  />
                  <button type="button" className="ps-bouton" onClick={enregistrerPorteeAffichee}>
                    Enregistrer
                  </button>
                </>
              )}
            </div>
          </label>
        </div>
      )}

      {siteSelectionne && !planUrl && (
        <form className="ps-import" onSubmit={handleUploadPlan}>
          <strong>Aucun plan importé pour ce site.</strong>
          <p>Importe une image du plan du bâtiment (PNG, JPG…).</p>
          <div className="ps-ligne">
            <input type="file" accept="image/*" onChange={(e) => setFichierPlan(e.target.files[0])} />
            <button type="submit" className="ps-bouton principal" disabled={!fichierPlan}>
              Importer le plan
            </button>
          </div>
        </form>
      )}

      {siteSelectionne && planUrl && (
        <div className={`ps-cadre${pleinEcran ? " plein-ecran" : ""}`} ref={cadreRef}>
          <div className="ps-zoom">
            <button onClick={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)])} disabled={zoom === ZOOMS[0]} title="Dézoomer">
              −
            </button>
            <span>{Math.round(zoom * 100)} %</span>
            <button onClick={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)])} disabled={zoom === ZOOMS[ZOOMS.length - 1]} title="Zoomer">
              +
            </button>
            <button onClick={() => setZoom(1)} disabled={zoom === 1} title="Plan à la largeur de l'écran">
              Ajuster
            </button>
            <span className="ps-zoom-sep" />
            <span className="ps-zoom-libelle">Icônes</span>
            {[
              ["petite", "S"],
              ["moyenne", "M"],
              ["grande", "L"],
            ].map(([valeur, libelle]) => (
              <button key={valeur} className={echelleIcones === valeur ? "actif" : ""} onClick={() => setEchelleIcones(valeur)} title={`Icônes ${valeur}s`}>
                {libelle}
              </button>
            ))}
            <span className="ps-zoom-espace" />
            <button className="ps-bouton-plein-ecran" onClick={basculerPleinEcran} title={pleinEcran ? "Quitter le plein écran (Échap)" : "Afficher le plan en plein écran"}>
              {pleinEcran ? "🡼 Quitter le plein écran" : "⛶ Plein écran"}
            </button>
          </div>
          <div className="ps-defilement">
          <div className="ps-plan" style={{ width: `${zoom * 100}%` }} onDragOver={(e) => e.preventDefault()} onDrop={handleDropSurPlan}>
            <img
              ref={imageRef}
              src={`${apiUrl}${planUrl}`}
              alt="Plan du site"
              onClick={handleClicSurPlan}
              onLoad={(e) => setTaillePlan({ l: e.currentTarget.clientWidth, h: e.currentTarget.clientHeight })}
              style={{ cursor: equipementAPositionner ? "crosshair" : "default" }}
            />

            {taillePlan.l > 0 && (
              <svg className="ps-calque" width={taillePlan.l} height={taillePlan.h} viewBox={`0 0 ${taillePlan.l} ${taillePlan.h}`}>
                {afficherCouvertureWifi &&
                  siteSelectionne.largeur_plan_metres > 0 &&
                  equipementsDuSite
                    .filter((eq) => eq.position_sur_plan && eq.portee_wifi_metres > 0)
                    .map((eq) => {
                      const porteeUtilisee = Math.min(eq.portee_wifi_affichee_metres ?? eq.portee_wifi_metres, eq.portee_wifi_metres);
                      const p = enPixels(eq);
                      return (
                        <circle
                          key={`portee-${eq.id}`}
                          cx={p.x}
                          cy={p.y}
                          r={(porteeUtilisee / siteSelectionne.largeur_plan_metres) * taillePlan.l}
                          fill="rgba(52, 152, 219, 0.15)"
                          stroke="rgba(52, 152, 219, 0.6)"
                          strokeWidth="1.5"
                        />
                      );
                    })}

                {liaisonsDuPlan.map(({ liaison, source, destination, horsService, decalage }) => {
                  const segment = segmentLiaison(enPixels(source), enPixels(destination), decalage, taille);
                  if (!segment) return null;
                  const selectionnee = liaisonSelectionnee === liaison.id;
                  return (
                    <g key={liaison.id} className={`ps-liaison${selectionnee ? " selectionnee" : ""}`}>
                      {/* liseré blanc : la liaison reste lisible sur un plan chargé */}
                      <path d={`M${segment.p1[0]},${segment.p1[1]} L${segment.p2[0]},${segment.p2[1]}`} stroke="white" strokeWidth={selectionnee ? 11 : 8} strokeOpacity={0.85} strokeLinecap="round" fill="none" />
                      <TraceLiaison p1={segment.p1} p2={segment.p2} type={liaison.type_liaison} horsService={horsService} />
                      {/* zone de clic plus large que le trait (désactivée pendant le placement d'un équipement) */}
                      {!equipementAPositionner && (
                        <path
                          d={`M${segment.p1[0]},${segment.p1[1]} L${segment.p2[0]},${segment.p2[1]}`}
                          stroke="transparent"
                          strokeWidth={16}
                          fill="none"
                          className="ps-liaison-clic"
                          onClick={() => setLiaisonSelectionnee(selectionnee ? null : liaison.id)}
                        >
                          <title>{`${source.nom} ↔ ${destination.nom} : ${libelleLiaison(liaison.type_liaison)}`}</title>
                        </path>
                      )}
                    </g>
                  );
                })}
              </svg>
            )}

            {/* Étiquettes des liaisons (type court), cliquables */}
            {taillePlan.l > 0 &&
              liaisonsDuPlan.map(({ liaison, source, destination, horsService, decalage, positionEtiquette: t }) => {
                const segment = segmentLiaison(enPixels(source), enPixels(destination), decalage, taille);
                if (!segment) return null;
                const couleur = couleurLiaison(liaison.type_liaison, horsService);
                return (
                  <button
                    key={`etiquette-${liaison.id}`}
                    className={`ps-etiquette${liaisonSelectionnee === liaison.id ? " selectionnee" : ""}`}
                    style={{
                      left: segment.p1[0] + (segment.p2[0] - segment.p1[0]) * t,
                      top: segment.p1[1] + (segment.p2[1] - segment.p1[1]) * t,
                      color: couleur,
                      borderColor: couleur,
                      pointerEvents: equipementAPositionner ? "none" : "auto",
                    }}
                    onClick={() => setLiaisonSelectionnee(liaisonSelectionnee === liaison.id ? null : liaison.id)}
                  >
                    {courtLiaison(liaison.type_liaison)}
                  </button>
                );
              })}

            {equipementsDuSite
              .filter((eq) => eq.position_sur_plan)
              .map((eq) => {
                const typeObjet = types.find((ty) => ty.id === eq.type_id);
                // mêmes règles que la Topologie : icône personnalisée du type, sinon icône de sa catégorie (ou « type inconnu »)
                const urlIcone = urlIconeEquipement(typeObjet?.libelle, typeObjet?.icone);
                const etat = etatEquipement(eq);
                return (
                  <div
                    key={eq.id}
                    className="ps-equipement"
                    title={`${eq.nom}${eq.adresse_ip ? ` (${eq.adresse_ip})` : ""} : ${ETATS_EQUIPEMENT[etat].libelle}`}
                    draggable
                    onDragStart={(e) => handleDragStart(e, eq.id)}
                    style={{ left: `${eq.position_sur_plan.x * 100}%`, top: `${eq.position_sur_plan.y * 100}%`, transform: `translate(-50%, -${taille / 2}px)` }}
                  >
                    <div className={`ps-marqueur ${etat}`} style={{ width: taille, height: taille }}>
                      <img src={urlIcone} alt={typeObjet?.libelle || "Type inconnu"} />
                    </div>
                    {afficherNoms && (
                      <div className="ps-nom" style={{ fontSize: Math.max(9, Math.round(taille * 0.32)) }}>
                        {eq.nom}
                      </div>
                    )}
                  </div>
                );
              })}

          </div>
          </div>

            <LegendeLiaisons style={{ left: 22, bottom: 22 }} />

            {/* Détail de la liaison cliquée */}
            {detail && (
              <div className="ps-detail">
                <div className="ps-detail-entete">
                  <strong>
                    {detail.source.nom} ↔ {detail.destination.nom}
                  </strong>
                  <button onClick={() => setLiaisonSelectionnee(null)} title="Fermer">
                    ✕
                  </button>
                </div>
                <div className="ps-detail-type" style={{ color: couleurLiaison(detail.liaison.type_liaison, false) }}>
                  {libelleLiaison(detail.liaison.type_liaison)}
                  {categorieLiaison(detail.liaison.type_liaison) && ` · ${LIBELLE_CATEGORIE[categorieLiaison(detail.liaison.type_liaison)]}`}
                </div>
                <div className={`ps-detail-etat${detail.horsService ? " hs" : ""}`}>
                  {detail.horsService ? "⛔ Hors service : un des équipements est indisponible" : "✅ Les deux équipements sont disponibles"}
                </div>
                <dl>
                  {(detail.liaison.interface_source || detail.liaison.interface_destination) && (
                    <>
                      <dt>Interfaces</dt>
                      <dd>
                        {detail.liaison.interface_source || "?"} ↔ {detail.liaison.interface_destination || "?"}
                      </dd>
                    </>
                  )}
                  {detail.liaison.debit && (
                    <>
                      <dt>Débit</dt>
                      <dd>{detail.liaison.debit}</dd>
                    </>
                  )}
                  {detail.liaison.sous_reseau && (
                    <>
                      <dt>Sous-réseau</dt>
                      <dd>{detail.liaison.sous_reseau}</dd>
                    </>
                  )}
                  {detail.liaison.description && (
                    <>
                      <dt>Description</dt>
                      <dd>{detail.liaison.description}</dd>
                    </>
                  )}
                </dl>
              </div>
            )}
        </div>
      )}
    </div>
  );
}

export default PlanSite;
