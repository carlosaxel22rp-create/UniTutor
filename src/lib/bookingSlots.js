// Horarios ocupados por tutor (colección `booking_slots`).
// Permite detectar choques de horario sin poder leer las reservas de otros alumnos.
// IMPORTANTE: la misma fórmula está en firestore.rules (slotKeyFor) y en backend/main.py.
export function bookingSlotId({ tutor_id: tutorId, fecha_sesion_iso: iso, fecha_hora: fechaHora }) {
  const clave = iso ? iso : fechaHora || '';
  return `${tutorId}__${clave.replace(/[^A-Za-z0-9]/g, '_')}`;
}
