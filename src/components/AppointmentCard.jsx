import { useState } from 'react';
import { CalendarDays, Clock3, GraduationCap, MapPin, UserRound, Video } from 'lucide-react';
import { safeDocUrl } from '../lib/safeUrl';

const STATUS_LABELS = {
  pending: 'Pendiente',
  confirmed: 'Confirmada',
  completed: 'Finalizada',
  cancelled: 'Cancelada',
  rejected: 'Rechazada',
  pendiente: 'Pendiente',
  confirmada: 'Confirmada',
  completada: 'Finalizada',
  cancelada: 'Cancelada',
};

function formatDate(value) {
  if (!value) return 'Horario por definir';
  return new Intl.DateTimeFormat('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function toLocalDateTime(value) {
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function AppointmentCard({
  booking,
  role,
  onCancel,
  onReschedule,
  onAccept,
  onReject,
  busy = false,
}) {
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [scheduledAt, setScheduledAt] = useState(toLocalDateTime(booking.scheduled_at));
  const student = booking.student;
  const tutor = booking.tutor;
  const status = booking.status?.toLowerCase();
  const canManage = role === 'student'
    ? ['pending', 'confirmed', 'pendiente', 'confirmada'].includes(status)
    : status === 'pending' || status === 'pendiente';

  return (
    <article className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-lg font-bold text-white">{booking.subject?.name || 'Tutoría'}</p>
          <p className="mt-1 text-sm text-slate-400">
            {role === 'student' ? `Tutor: ${tutor?.name || tutor?.profile?.name || 'Por asignar'}` : `Alumno: ${student?.name || 'Estudiante'}`}
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
          ['confirmed', 'confirmada', 'completed', 'completada'].includes(status)
            ? 'bg-emerald-500/10 text-emerald-400'
            : ['cancelled', 'cancelada', 'rejected', 'rechazada'].includes(status)
              ? 'bg-slate-700 text-slate-300'
              : 'bg-orange-500/10 text-orange-300'
        }`}>
          {STATUS_LABELS[status] || booking.status}
        </span>
      </div>

      <div className="mt-4 grid gap-3 text-sm text-slate-300 sm:grid-cols-2">
        <p className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-blue-400" />{formatDate(booking.scheduled_at)}</p>
        {role === 'tutor' && (
          <p className="flex items-center gap-2"><GraduationCap className="h-4 w-4 text-blue-400" />{student?.career_id || 'Carrera no indicada'}</p>
        )}
        {safeDocUrl(booking.meeting_url) && (
          <a className="flex items-center gap-2 text-blue-300 hover:text-blue-200" href={safeDocUrl(booking.meeting_url)} target="_blank" rel="noreferrer">
            <Video className="h-4 w-4" /> Abrir sesión
          </a>
        )}
        {booking.location && (
          <p className="flex items-center gap-2"><MapPin className="h-4 w-4 text-blue-400" />{booking.location}</p>
        )}
        {role === 'tutor' && student?.name && (
          <p className="flex items-center gap-2"><UserRound className="h-4 w-4 text-blue-400" />{student.name}</p>
        )}
        <p className="flex items-center gap-2"><Clock3 className="h-4 w-4 text-blue-400" />{booking.topic || 'Tema por definir'}</p>
      </div>

      {canManage && (
        <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-800 pt-4">
          {role === 'student' ? (
            <>
              {!editingSchedule ? (
                <button
                  type="button"
                  onClick={() => setEditingSchedule(true)}
                  disabled={busy}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:border-blue-500 disabled:opacity-50"
                >
                  Reprogramar
                </button>
              ) : (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    await onReschedule(booking.id, new Date(scheduledAt).toISOString());
                    setEditingSchedule(false);
                  }}
                >
                  <input
                    aria-label="Nueva fecha y hora"
                    type="datetime-local"
                    value={scheduledAt}
                    onChange={(event) => setScheduledAt(event.target.value)}
                    min={toLocalDateTime(new Date().toISOString())}
                    required
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-200"
                  />
                  <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Guardar</button>
                  <button type="button" onClick={() => setEditingSchedule(false)} className="px-2 py-2 text-sm text-slate-400">Cerrar</button>
                </form>
              )}
              <button
                type="button"
                onClick={() => onCancel(booking.id)}
                disabled={busy}
                className="rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-300 hover:bg-red-500/10 disabled:opacity-50"
              >
                Cancelar tutoría
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => onAccept(booking.id)} disabled={busy} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">Aceptar</button>
              <button type="button" onClick={() => onReject(booking.id)} disabled={busy} className="rounded-lg border border-red-500/30 px-4 py-2 text-sm font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-50">Rechazar</button>
            </>
          )}
        </div>
      )}
    </article>
  );
}

export default AppointmentCard;
