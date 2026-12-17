// Fond de carte mémorisé dans le navigateur (voir components/MemoireFondCarte.jsx)
export function lireFondCarte(cle, defaut) {
  try {
    return localStorage.getItem(cle) || defaut;
  } catch {
    return defaut;
  }
}
