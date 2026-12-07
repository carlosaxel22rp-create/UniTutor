const DIAS_SEMANA_IDX = {
  domingo: 0,
  lunes: 1,
  martes: 2,
  miercoles: 3,
  miércoles: 3,
  jueves: 4,
  viernes: 5,
  sabado: 6,
  sábado: 6,
};

const MESES_CORTOS = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

/**
 * Dado un nombre de día ("Lunes") y opcionalmente una lista de horas del tutor ("04:00 PM"),
 * calcula la fecha real más próxima. Si hoy es ese mismo día pero todas sus horas ya pasaron,
 * avanza automáticamente 7 días (ej. de Lunes 7 a Lunes 14).
 */
export function obtenerProximaFechaDia(nombreDia, horasDisponibles = []) {
  const cleanDia = String(nombreDia || '').trim().toLowerCase();
  const targetIdx = DIAS_SEMANA_IDX[cleanDia];
  const ahora = new Date();

  if (targetIdx === undefined) {
    return {
      diaBase: nombreDia,
      etiqueta: nombreDia,
      fechaObj: ahora,
    };
  }

  let diff = (targetIdx - ahora.getDay() + 7) % 7;

  // Si cae hoy mismo, verificar si aún queda algún horario futuro hoy
  if (diff === 0 && Array.isArray(horasDisponibles) && horasDisponibles.length > 0) {
    const hayHorarioFuturoHoy = horasDisponibles.some((horaStr) => {
      const dt = combinarFechaYHora(ahora, horaStr);
      return dt && dt > ahora;
    });
    if (!hayHorarioFuturoHoy) {
      diff = 7;
    }
  }

  const fechaObj = new Date(ahora);
  fechaObj.setDate(ahora.getDate() + diff);
  fechaObj.setHours(0, 0, 0, 0);

  const diaNumero = fechaObj.getDate();
  const mesTexto = MESES_CORTOS[fechaObj.getMonth()];
  const diaCapitalizado =
    nombreDia.charAt(0).toUpperCase() + nombreDia.slice(1).toLowerCase();

  return {
    diaBase: diaCapitalizado,
    etiqueta: `${diaCapitalizado} ${diaNumero} ${mesTexto}`,
    fechaObj,
  };
}

export function combinarFechaYHora(fechaBase, horaStr) {
  if (!horaStr) return null;
  const match = String(horaStr).trim().toUpperCase().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (!match) return null;

  let horas = parseInt(match[1], 10);
  const minutos = parseInt(match[2], 10);
  const periodo = match[3];

  if (periodo === 'PM' && horas !== 12) horas += 12;
  if (periodo === 'AM' && horas === 12) horas = 0;

  const resultado = new Date(fechaBase);
  resultado.setHours(horas, minutos, 0, 0);
  return resultado;
}

// Resuelve la fecha exacta de la sesión de una reserva
export function obtenerFechaSesion(booking) {
  let fechaSesion = null;

  if (booking?.fecha_sesion_iso) {
    const parsed = new Date(booking.fecha_sesion_iso);
    if (!Number.isNaN(parsed.getTime())) {
      fechaSesion = parsed;
    }
  }

  // Respaldo si el booking antiguo no traía fecha_sesion_iso
  if (!fechaSesion && booking?.fecha_hora && booking.fecha_hora.includes('-')) {
    const [diaParte, horaParte] = booking.fecha_hora.split('-').map((s) => s.trim());
    const diaSolo = diaParte.split(' ')[0];
    const { fechaObj } = obtenerProximaFechaDia(diaSolo, [horaParte]);
    fechaSesion = combinarFechaYHora(fechaObj, horaParte);
  }

  return fechaSesion;
}

// Duración estimada de una asesoría (debe coincidir con DURACION_SESION_MIN del backend)
export const DURACION_SESION_MIN = 60;

/**
 * Indica si una asesoría ya terminó y, por lo tanto, el alumno puede calificar al tutor.
 */
export function sesionFinalizada(booking, ahora = new Date()) {
  const fechaSesion = obtenerFechaSesion(booking);
  if (!fechaSesion) return false;
  return ahora.getTime() >= fechaSesion.getTime() + DURACION_SESION_MIN * 60000;
}

/**
 * Evalúa si el botón de videollamada debe estar habilitado:
 * - Solo aparece/habilita desde 30 minutos antes hasta 2 horas después de la hora agendada.
 */
export function obtenerEstadoSalaVideollamada(booking, ahora = new Date()) {
  const fechaSesion = obtenerFechaSesion(booking);

  if (!fechaSesion) {
    return {
      disponible: true,
      mensaje: 'Sala virtual lista',
    };
  }

  const diffMs = fechaSesion.getTime() - ahora.getTime();
  const minutosParaInicio = Math.ceil(diffMs / 60000);

  // Ventana activa: desde 30 min antes hasta 120 min después del inicio
  if (minutosParaInicio <= 30 && minutosParaInicio >= -120) {
    return {
      disponible: true,
      mensaje:
        minutosParaInicio > 0
          ? `Sala abierta (empieza en ${minutosParaInicio} min)`
          : 'Sesión en curso',
    };
  }

  if (minutosParaInicio > 30) {
    const apertura = new Date(fechaSesion.getTime() - 30 * 60000);
    const horaApertura = apertura.toLocaleTimeString('es-MX', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    const fechaCorta = fechaSesion.toLocaleDateString('es-MX', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
    return {
      disponible: false,
      mensaje: `Sala disponible 30 min antes (${fechaCorta}, ${horaApertura})`,
    };
  }

  return {
    disponible: false,
    mensaje: 'La sesión programada ya finalizó',
  };
}