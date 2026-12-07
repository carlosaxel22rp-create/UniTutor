import { getAuth } from "firebase/auth";

// URL del backend FastAPI (ej. https://mi-api.com). Si no está configurada,
// la app trabaja directo con Firestore (modo Firebase Hosting).
const API_BASE_URL = (import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");

export function hasApiBackend() {
  return API_BASE_URL.length > 0;
}

export async function apiRequest(endpoint, method = "GET", body = null) {
  const auth = getAuth();
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Debes iniciar sesión para realizar esta acción.");
  }

  const token = await user.getIdToken();

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: body ? JSON.stringify(body) : null,
  });

  // En Firebase Hosting, /api/... devuelve el index.html (HTML) en lugar de JSON
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error(
      "El servidor de la API no está disponible (la respuesta no es JSON). Configura VITE_API_URL o usa el modo Firestore."
    );
  }

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.detail || "Error en la comunicación con el servidor");
  }

  return data;
}
