// Validación de URLs que provienen de datos de usuarios (Firestore) antes de usarlas en
// href / src. Bloquea esquemas peligrosos como javascript:, vbscript: o data:text/html.

const SAFE_DATA_URL = /^data:(image\/(png|jpe?g|webp|gif)|application\/pdf);base64,[A-Za-z0-9+/=]+$/;

/** Enlace externo seguro (solo https) o data-URL de imagen/PDF. Devuelve '' si no es seguro. */
export function safeDocUrl(url) {
  const value = typeof url === 'string' ? url.trim() : '';
  if (!value) return '';
  if (SAFE_DATA_URL.test(value)) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}

/** Solo salas de Jitsi Meet (https://meet.jit.si/<sala>). */
export function safeMeetUrl(url, fallbackRoom = '') {
  const value = typeof url === 'string' ? url.trim() : '';
  if (/^https:\/\/meet\.jit\.si\/[A-Za-z0-9-]+$/.test(value)) return value;
  const room = String(fallbackRoom).replace(/[^A-Za-z0-9-]/g, '');
  return room ? `https://meet.jit.si/${room}` : '';
}

/** Imagen segura para <img src>: https o data-URL de imagen. */
export function safeImageUrl(url) {
  const value = typeof url === 'string' ? url.trim() : '';
  if (!value) return '';
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) return value;
  if (value.startsWith('/')) return value; // recursos locales de la app
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}
