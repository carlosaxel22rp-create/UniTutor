export const DEFAULT_DAYS = ['Lunes', 'Miércoles', 'Viernes'];
export const DEFAULT_HOURS = ['04:00 PM'];

/** Obtiene días y horas disponibles de una solicitud de tutor aprobada. */
export function parseTutorSchedule(req) {
  const days =
    Array.isArray(req.dias_disponibles) && req.dias_disponibles.length > 0
      ? req.dias_disponibles
      : DEFAULT_DAYS;

  let hours =
    Array.isArray(req.horarios_disponibles) && req.horarios_disponibles.length > 0
      ? req.horarios_disponibles
      : null;

  // Respaldo para solicitudes aprobadas anteriormente con texto libre
  if (!hours) {
    if (req.disponibilidad_horaria) {
      const parts = req.disponibilidad_horaria.split('•');
      const rawHours = parts.length > 1 ? parts[1] : req.disponibilidad_horaria;
      const parsed = rawHours
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);
      hours = parsed.length > 0 ? parsed : DEFAULT_HOURS;
    } else {
      hours = DEFAULT_HOURS;
    }
  }

  return { days, hours };
}
