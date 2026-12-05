import { BrowserRouter, Routes, Route, useParams, useSearchParams } from "react-router-dom";
import Dashboard from "./pages/Dashboard";
import NetworkMap from "./pages/NetworkMap";
import WorldMap from "./pages/WorldMap";
import Topologie from "./pages/Topologie";
import Login from "./pages/Login";
import ServeursZabbix from "./pages/ServeursZabbix";
import ConfigNotifications from "./pages/ConfigNotifications";
import PlanSite from "./pages/PlanSite";
import ProtectedRoute from "./components/ProtectedRoute";
import TypesEquipements from "./pages/TypesEquipements";
import JournalActivite from "./pages/JournalActivite";
import GestionComptes from "./pages/GestionComptes";
import Terminal from "./pages/Terminal";
import SuppressionsSites from "./pages/SuppressionsSites";

// La carte d'un pays charge ses données au montage : on la recrée quand le pays ou le site ciblé change
function CarteDuPays() {
  const { pays } = useParams();
  const [searchParams] = useSearchParams();
  return <NetworkMap key={`${pays}|${searchParams.get("site") ?? ""}`} />;
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<ProtectedRoute />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/carte" element={<WorldMap />} />
          <Route path="/carte/:pays" element={<CarteDuPays />} />
          <Route path="/topologie" element={<Topologie />} />
          <Route path="/serveurs-zabbix" element={<ServeursZabbix />} />
          <Route path="/notifications" element={<ConfigNotifications />} />
          <Route path="/plan-site" element={<PlanSite />} />
          <Route path="/types-equipements" element={<TypesEquipements />} />
          <Route path="/journal" element={<JournalActivite />} />
          <Route path="/comptes" element={<GestionComptes />} />
          <Route path="/terminal" element={<Terminal />} />
          <Route path="/suppressions-sites" element={<SuppressionsSites />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
