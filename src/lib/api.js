import { getAuth } from "firebase/auth";

// URL del backend FastAPI (ej. https://mi-api.com). Si no está configurada,
// la app trabaja directo con Firestore (modo Firebase Hosting).
const API_BASE_URL = (import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");

// Si el backend no responde (servidor dormido, caído o sin memoria), la app usa
// el flujo directo en Firestore durante este tiempo antes de volver a intentarlo.
const PAUSA_API_CAIDA_MS = 5 * 60 * 1000;
const TIMEOUT_PETICION_MS = 15000;
const TIMEOUT_SALUD_MS = 8000;

let apiNoDisponibleHasta = 0;

/** Error para cuando el backend no se puede alcanzar (red, CORS, 502/503/504, timeout). */
export class ApiNoDisponibleError extends Error {
  constructor(message = "El servidor no está disponible en este momento.") {
    super(message);
    this.name = "ApiNoDisponibleError";
  }
}

export function esApiNoDisponible(err) {
  return err instanceof ApiNoDisponibleError;
}

function marcarApiNoDisponible() {
  apiNoDisponibleHasta = Date.now() + PAUSA_API_CAIDA_MS;
}

/** true solo si hay backend configurado y no se detectó caído hace poco. */
export function hasApiBackend() {
  return API_BASE_URL.length > 0 && Date.now() >= apiNoDisponibleHasta;
}

async function fetchConTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Comprueba al abrir la app si el backend responde. Si no, la app usa Firestore
 * directo desde el primer clic (y de paso despierta al servidor si estaba dormido).
 */
export async function comprobarApi() {
  if (!API_BASE_URL) return false;
  try {
    const res = await fetchConTimeout(`${API_BASE_URL}/api/health`, { method: "GET" }, TIMEOUT_SALUD_MS);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return true;
  } catch {
    marcarApiNoDisponible();
    return false;
  }
}

export async function apiRequest(endpoint, method = "GET", body = null) {
  const auth = getAuth();
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Debes iniciar sesión para realizar esta acción.");
  }

  const token = await user.getIdToken();

  let response;
  try {
    response = await fetchConTimeout(
      `${API_BASE_URL}${endpoint}`,
      {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: body ? JSON.stringify(body) : null,
      },
      TIMEOUT_PETICION_MS
    );
  } catch {
    // "Failed to fetch": sin red, CORS bloqueado o el servidor respondió un error sin cabeceras CORS
    marcarApiNoDisponible();
    throw new ApiNoDisponibleError();
  }

  // Render devuelve 502/503/504 mientras el servidor arranca o se reinicia
  if ([502, 503, 504].includes(response.status)) {
    marcarApiNoDisponible();
    throw new ApiNoDisponibleError();
  }

  // En Firebase Hosting, /api/... devuelve el index.html (HTML) en lugar de JSON
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    marcarApiNoDisponible();
    throw new ApiNoDisponibleError(
      "El servidor de la API no está disponible (la respuesta no es JSON)."
    );
  }

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.detail || "Error en la comunicación con el servidor");
  }

  return data;
}
