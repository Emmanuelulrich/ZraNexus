import { Navigate, Outlet } from "react-router-dom";
import Layout from "./Layout";

// Route parente des pages connectées : vérifie le jeton puis affiche le layout commun
function ProtectedRoute() {
  const token = localStorage.getItem("token");

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  return (
    <Layout>
      <Outlet />
    </Layout>
  );
}

export default ProtectedRoute;
