import { useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import { Icone, Logo } from "../components/Icones";
import "./login.css";

function Login() {
  const [identifiant, setIdentifiant] = useState("");
  const [motDePasse, setMotDePasse] = useState("");
  const [erreur, setErreur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErreur("");
    setEnvoi(true);

    try {
      const formData = new URLSearchParams();
      formData.append("username", identifiant);
      formData.append("password", motDePasse);

      const response = await api.post("/auth/login", formData, {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });

      localStorage.setItem("token", response.data.access_token);
      navigate("/");
    } catch {
      setErreur("Identifiant ou mot de passe incorrect.");
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="lg">
      <div className="lg-carte">
        <Logo taille={190} variante="complet" className="lg-logo" />
        <h1>Connexion</h1>
        <p className="lg-sous-titre">Plateforme de cartographie réseau</p>

        <form onSubmit={handleSubmit}>
          <label className="lg-champ">
            <span>Identifiant</span>
            <div>
              <Icone nom="utilisateur" taille={18} />
              <input type="text" value={identifiant} onChange={(e) => setIdentifiant(e.target.value)} autoComplete="username" required autoFocus />
            </div>
          </label>
          <label className="lg-champ">
            <span>Mot de passe</span>
            <div>
              <Icone nom="cadenas" taille={18} />
              <input type="password" value={motDePasse} onChange={(e) => setMotDePasse(e.target.value)} autoComplete="current-password" required />
            </div>
          </label>
          {erreur && <p className="lg-erreur">{erreur}</p>}
          <button type="submit" className="lg-bouton" disabled={envoi}>
            {envoi ? "Connexion…" : "Se connecter"}
          </button>
        </form>
      </div>
    </div>
  );
}

export default Login;
