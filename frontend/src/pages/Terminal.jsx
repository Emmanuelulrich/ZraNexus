import { useEffect, useRef, useState } from "react";
import "./terminal.css";

// Terminal de diagnostic réseau (administrateurs) : ping, tracert, nslookup exécutés sur le serveur ZraNexus,
// avec l'apparence et les raccourcis de l'invite de commandes (Ctrl+C, flèches pour l'historique, cls).

const INVITE = "C:\\ZraNexus>";
const ACCUEIL = [
  "ZraNexus : terminal de diagnostic réseau",
  "Les commandes sont exécutées depuis le serveur ZraNexus. Tapez help pour la liste des commandes.",
  "",
];

function adresseWebSocket() {
  const base = import.meta.env.VITE_API_URL || window.location.origin;
  const url = new URL("/api/terminal", base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("token", localStorage.getItem("token") || "");
  return url.toString();
}

export default function Terminal() {
  const [lignes, setLignes] = useState(ACCUEIL);
  const [saisie, setSaisie] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [connecte, setConnecte] = useState(false);
  const historique = useRef([]);
  const positionHistorique = useRef(-1);
  const socket = useRef(null);
  const ecran = useRef(null);
  const champ = useRef(null);

  const ajouter = (...nouvelles) => setLignes((l) => [...l, ...nouvelles].slice(-2000));

  useEffect(() => {
    const ws = new WebSocket(adresseWebSocket());
    socket.current = ws;
    ws.onopen = () => setConnecte(true);
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "sortie") ajouter(...m.texte.split("\n"));
      if (m.type === "fin") {
        setEnCours(false);
        ajouter("");
      }
    };
    ws.onclose = () => {
      setConnecte(false);
      setEnCours(false);
      ajouter("Connexion au serveur fermée. Rechargez la page pour rouvrir le terminal.");
    };
    return () => {
      ws.onclose = null; // fermeture volontaire (changement de page) : pas de message
      ws.close();
    };
  }, []);

  useEffect(() => {
    if (ecran.current) ecran.current.scrollTop = ecran.current.scrollHeight;
  }, [lignes]);

  const executer = () => {
    const texte = saisie.trim();
    ajouter(`${INVITE}${saisie}`);
    setSaisie("");
    positionHistorique.current = -1;
    if (!texte) return;
    historique.current = [texte, ...historique.current.filter((h) => h !== texte)].slice(0, 50);
    if (texte.toLowerCase() === "cls") {
      setLignes([]);
      return;
    }
    if (!connecte) {
      ajouter("Terminal non connecté au serveur.", "");
      return;
    }
    setEnCours(true);
    socket.current.send(JSON.stringify({ type: "commande", texte }));
  };

  const touche = (e) => {
    if (e.ctrlKey && e.key.toLowerCase() === "c" && !window.getSelection()?.toString()) {
      e.preventDefault();
      if (enCours) socket.current?.send(JSON.stringify({ type: "stop" }));
      else {
        ajouter(`${INVITE}${saisie}^C`);
        setSaisie("");
      }
      return;
    }
    if (e.key === "Enter" && !enCours) {
      e.preventDefault();
      executer();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const h = historique.current;
      if (!h.length) return;
      const pos = Math.max(-1, Math.min(h.length - 1, positionHistorique.current + (e.key === "ArrowUp" ? 1 : -1)));
      positionHistorique.current = pos;
      setSaisie(pos === -1 ? "" : h[pos]);
    }
  };

  return (
    <div className="term-page">
      <div className="term-entete">
        <h1>Terminal</h1>
        <p>Diagnostic réseau depuis le serveur ZraNexus : ping, tracert, nslookup. Ctrl+C interrompt une commande.</p>
      </div>
      <div className="term-fenetre">
        <div className="term-barre">
          <span className="term-titre">Invite de commandes ZraNexus</span>
          <span className={`term-etat ${connecte ? "ok" : ""}`}>{connecte ? "connecté" : "déconnecté"}</span>
        </div>
        <div className="term-ecran" ref={ecran} onClick={() => !window.getSelection()?.toString() && champ.current?.focus()}>
          {lignes.map((l, i) => (
            <div key={i} className="term-ligne">{l || " "}</div>
          ))}
          {!enCours && (
            <div className="term-saisie">
              <span>{INVITE}</span>
              <input
                ref={champ}
                value={saisie}
                onChange={(e) => setSaisie(e.target.value)}
                onKeyDown={touche}
                autoFocus
                spellCheck={false}
                autoComplete="off"
                aria-label="Commande"
              />
            </div>
          )}
          {enCours && <input className="term-capture" onKeyDown={touche} autoFocus aria-label="Ctrl+C pour interrompre" />}
        </div>
      </div>
    </div>
  );
}
