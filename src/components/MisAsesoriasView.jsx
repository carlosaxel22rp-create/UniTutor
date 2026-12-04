import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  Clock,
  Video,
  Check,
  X,
  UserCheck,
  Inbox,
  Wallet,
  ShieldCheck,
  Camera,
  DollarSign,
  AlertCircle,
  CheckCircle2,
  Upload,
} from 'lucide-react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db, auth } from '../lib/firebase';
import { apiRequest } from '../lib/api';
import { obtenerEstadoSalaVideollamada } from '../lib/dateUtils';
import VideoCallModal from './VideoCallModal';

function comprimirImagen(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagen no válido.'));
      img.onload = () => {
        const maxDim = 1024;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function verificarHoraTerminada(booking, ahora) {
  if (!booking?.fecha_sesion_iso) return true;
  try {
    const inicio = new Date(booking.fecha_sesion_iso);
    if (Number.isNaN(inicio.getTime())) return true;
    const fin = new Date(inicio.getTime() + 60 * 60 * 1000);
    return ahora >= fin;
  } catch {
    return true;
  }
}

export default function MisAsesoriasView({ session, isTutor, onBack, onPendingCountChange }) {
  const [asesoriasRecibidas, setAsesoriasRecibidas] = useState([]);
  const [misAsesoriasAgendadas, setMisAsesoriasAgendadas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [bookingActionId, setBookingActionId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [activeVideoBooking, setActiveVideoBooking] = useState(null);
  const [ahoraTick, setAhoraTick] = useState(() => new Date());

  const [wallet, setWallet] = useState({
    saldo_retenido: 0,
    saldo_disponible: 0,
    sesiones_liquidadas: 0,
  });

  // Modal de captura de evidencia
  const [evidenciaModalBooking, setEvidenciaModalBooking] = useState(null);
  const [evidenciaTipo, setEvidenciaTipo] = useState('sesion_completada');
  const [evidenciaNotas, setEvidenciaNotas] = useState('');
  const [evidenciaCaptura, setEvidenciaCaptura] = useState('');
  const [savingEvidencia, setSavingEvidencia] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setAhoraTick(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  const cargarWallet = async (uid) => {
    try {
      const data = await apiRequest(`/api/tutors/${uid}/wallet`, 'GET');
      if (data) setWallet(data);
    } catch {
      // Respaldo calculado localmente
    }
  };

  useEffect(() => {
    const user = auth.currentUser;
    if (!user) return;
    let active = true;

    Promise.all([
      getDocs(query(collection(db, 'bookings'), where('tutor_id', '==', user.uid))),
      getDocs(query(collection(db, 'bookings'), where('estudiante_id', '==', user.uid))),
    ])
      .then(([tutorSnap, studentSnap]) => {
        if (!active) return;

        const bTutorList = [];
        let retenido = 0;
        let disponible = 0;
        let liquidadas = 0;
        let pendientes = 0;

        tutorSnap.forEach((d) => {
          const item = { id: d.id, ...d.data() };
          bTutorList.push(item);
          if (item.estado === 'pendiente') pendientes += 1;
          const monto = Number(item.monto_tutor || 0);
          if (item.estado_pago === 'retenido_garantia') retenido += monto;
          if (item.estado_pago === 'liberado_tutor') {
            disponible += monto;
            liquidadas += 1;
          }
        });

        bTutorList.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
        setAsesoriasRecibidas(bTutorList);
        if (onPendingCountChange) onPendingCountChange(pendientes);

        setWallet({
          saldo_retenido: retenido,
          saldo_disponible: disponible,
          sesiones_liquidadas: liquidadas,
        });
        cargarWallet(user.uid);

        const bStudentList = [];
        studentSnap.forEach((d) => bStudentList.push({ id: d.id, ...d.data() }));
        bStudentList.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
        setMisAsesoriasAgendadas(bStudentList);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [onPendingCountChange]);

  const handleResponderAsesoria = async (bookingId, nuevoEstado) => {
    setBookingActionId(bookingId);
    setActionError('');
    setActionSuccess('');
    try {
      const resp = await apiRequest('/api/bookings/gestionar', 'POST', {
        booking_id: bookingId,
        estado: nuevoEstado,
      });

      setAsesoriasRecibidas((prev) => {
        const updated = prev.map((item) =>
          item.id === bookingId
            ? {
                ...item,
                estado: nuevoEstado,
                estado_pago:
                  nuevoEstado === 'rechazada' && item.estado_pago === 'retenido_garantia'
                    ? 'reembolsado'
                    : item.estado_pago,
                fecha_sesion_iso: resp?.fecha_sesion_iso || item.fecha_sesion_iso,
                sala_videollamada: resp?.sala_videollamada || item.sala_videollamada,
                enlace_videollamada: resp?.enlace_videollamada || item.enlace_videollamada,
              }
            : item
        );
        if (onPendingCountChange) {
          onPendingCountChange(updated.filter((b) => b.estado === 'pendiente').length);
        }
        return updated;
      });
      if (auth.currentUser) cargarWallet(auth.currentUser.uid);
    } catch (err) {
      setActionError(err.message || 'No se pudo actualizar el estado de la asesoría.');
    } finally {
      setBookingActionId(null);
    }
  };

  const handleLiberarPago = async (booking) => {
    setBookingActionId(booking.id);
    setActionError('');
    setActionSuccess('');
    try {
      const res = await apiRequest('/api/bookings/liberar-pago', 'POST', {
        booking_id: booking.id,
      });

      setAsesoriasRecibidas((prev) =>
        prev.map((item) =>
          item.id === booking.id
            ? {
                ...item,
                estado: res.estado || 'completada',
                estado_pago: 'liberado_tutor',
              }
            : item
        )
      );
      if (auth.currentUser) await cargarWallet(auth.currentUser.uid);
      setActionSuccess(
        `¡Pago liberado! Se acreditaron $${Number(res.monto_liberado || booking.monto_tutor || 0).toFixed(2)} MXN a tu saldo disponible.`
      );
    } catch (err) {
      setActionError(err.message || 'No se pudo liberar el pago todavía.');
    } finally {
      setBookingActionId(null);
    }
  };

  const handleSeleccionarCaptura = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setActionError('');
    try {
      const dataUrl = await comprimirImagen(file);
      setEvidenciaCaptura(dataUrl);
    } catch (err) {
      setActionError(err.message);
    }
  };

  const handleGuardarEvidencia = async (e) => {
    e.preventDefault();
    if (!evidenciaModalBooking || !evidenciaCaptura) {
      setActionError('Selecciona una captura de pantalla antes de guardar.');
      return;
    }
    setSavingEvidencia(true);
    setActionError('');
    try {
      await apiRequest('/api/bookings/evidencia', 'POST', {
        booking_id: evidenciaModalBooking.id,
        tipo_evidencia: evidenciaTipo,
        captura_base64: evidenciaCaptura,
        notas: evidenciaNotas,
      });

      setAsesoriasRecibidas((prev) =>
        prev.map((item) =>
          item.id === evidenciaModalBooking.id
            ? {
                ...item,
                evidencia_captura: evidenciaCaptura,
                evidencia_tipo: evidenciaTipo,
                evidencia_notas: evidenciaNotas,
              }
            : item
        )
      );
      setActionSuccess('Evidencia adjuntada correctamente.');
      setEvidenciaModalBooking(null);
      setEvidenciaCaptura('');
      setEvidenciaNotas('');
    } catch (err) {
      setActionError(err.message || 'Error al guardar la evidencia.');
    } finally {
      setSavingEvidencia(false);
    }
  };

  const mostrarSeccionTutor = isTutor || asesoriasRecibidas.length > 0;
  const pendientesCount = asesoriasRecibidas.filter((b) => b.estado === 'pendiente').length;

  return (
    <div className="animate-fade-in max-w-4xl mx-auto space-y-6 sm:space-y-8">
      <div className="flex flex-col-reverse sm:flex-row items-start sm:items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-2 text-sm text-slate-400 hover:text-blue-400 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Volver al inicio
        </button>
        <h1 className="text-lg sm:text-xl font-extrabold text-white">Gestión de Asesorías</h1>
      </div>

      {/* BILLETERA DEL TUTOR (SALDO RETENIDO VS DISPONIBLE) */}
      {!loading && mostrarSeccionTutor && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-gradient-to-br from-amber-500/15 to-[#151E32] border border-amber-500/30 rounded-2xl sm:rounded-3xl p-5 sm:p-6 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" /> Saldo Retenido en Garantía
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold text-white mt-2">
                ${Number(wallet.saldo_retenido || 0).toFixed(2)}{' '}
                <span className="text-xs font-semibold text-slate-400">MXN</span>
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                Se libera al finalizar la sesión con evidencia.
              </p>
            </div>
            <div className="w-12 h-12 shrink-0 rounded-2xl bg-amber-500/20 flex items-center justify-center text-amber-400">
              <Clock className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-gradient-to-br from-emerald-500/15 to-[#151E32] border border-emerald-500/30 rounded-2xl sm:rounded-3xl p-5 sm:p-6 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                <Wallet className="w-4 h-4" /> Saldo Disponible Liberado
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold text-white mt-2">
                ${Number(wallet.saldo_disponible || 0).toFixed(2)}{' '}
                <span className="text-xs font-semibold text-slate-400">MXN</span>
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {wallet.sesiones_liquidadas || 0} sesión(es) liquidada(s).
              </p>
            </div>
            <div className="w-12 h-12 shrink-0 rounded-2xl bg-emerald-500/20 flex items-center justify-center text-emerald-400">
              <DollarSign className="w-6 h-6" />
            </div>
          </div>
        </div>
      )}

      {actionError && (
        <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-xl px-4 py-3">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {actionError}
        </div>
      )}

      {actionSuccess && (
        <div className="flex items-start gap-2 bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs rounded-xl px-4 py-3">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> {actionSuccess}
        </div>
      )}

      {/* 1. SOLICITUDES RECIBIDAS COMO TUTOR */}
      {!loading && mostrarSeccionTutor && (
        <div className="bg-[#151E32] border border-blue-500/30 rounded-2xl sm:rounded-3xl p-4 sm:p-8 shadow-xl space-y-5">
          <div className="border-b border-slate-800 pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <Inbox className="w-5 h-5 text-blue-400 shrink-0" />
              <h2 className="text-base sm:text-lg font-extrabold text-white">
                Solicitudes de Asesoría Recibidas (Como Tutor)
              </h2>
              {pendientesCount > 0 && (
                <span className="px-2.5 py-0.5 rounded-full bg-orange-500 text-white text-xs font-bold">
                  {pendientesCount} pendiente{pendientesCount > 1 ? 's' : ''}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-1">
              El acceso a la sala se habilita 30 minutos antes. Adjunta tu evidencia para liberar el pago retenido al término de la sesión.
            </p>
          </div>

          {asesoriasRecibidas.length === 0 ? (
            <div className="bg-slate-800/40 border border-slate-800 rounded-2xl p-6 text-center">
              <CalendarDays className="w-8 h-8 text-slate-600 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-300">
                Aún no tienes solicitudes de asesoría recibidas
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {asesoriasRecibidas.map((booking) => {
                const isPendiente = booking.estado === 'pendiente';
                const isConfirmada = booking.estado === 'confirmada';
                const isCompletada =
                  booking.estado === 'completada' || booking.estado === 'inasistencia_alumno';
                const isProcessing = bookingActionId === booking.id;
                const estadoSala = isConfirmada
                  ? obtenerEstadoSalaVideollamada(booking, ahoraTick)
                  : null;

                const esPagoRetenido = booking.estado_pago === 'retenido_garantia';
                const esPagoLiberado = booking.estado_pago === 'liberado_tutor';
                const tieneEvidencia = Boolean(booking.evidencia_captura);
                const horaTerminada = verificarHoraTerminada(booking, ahoraTick);

                return (
                  <div
                    key={booking.id}
                    className={`rounded-2xl p-4 sm:p-5 border transition-all space-y-4 ${
                      isPendiente
                        ? 'bg-slate-800/80 border-orange-500/40'
                        : 'bg-slate-800/40 border-slate-700/80'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 font-bold text-white text-sm">
                            <UserCheck className="w-4 h-4 text-blue-400" />
                            {booking.estudiante_nombre || 'Estudiante UTOM'}
                          </span>
                          {booking.estudiante_matricula && (
                            <span className="text-xs text-slate-400 font-mono">
                              ({booking.estudiante_matricula})
                            </span>
                          )}
                          {esPagoRetenido && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-bold">
                              Garantía: ${Number(booking.monto_tutor || 0).toFixed(2)} MXN
                            </span>
                          )}
                          {esPagoLiberado && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[11px] font-bold">
                              Cobrado: ${Number(booking.monto_tutor || 0).toFixed(2)} MXN
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-blue-400 font-semibold">
                          Materia: {booking.subject_name || booking.subject_id}
                        </p>

                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-orange-400" />
                            {booking.fecha_hora}
                          </span>
                          <span className="inline-flex items-center gap-1 text-slate-400">
                            <Video className="w-3.5 h-3.5 text-blue-400" />
                            {booking.modalidad || 'Virtual'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:shrink-0">
                        {isPendiente ? (
                          <>
                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={() => handleResponderAsesoria(booking.id, 'confirmada')}
                              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold px-3.5 py-2.5 rounded-xl transition-colors"
                            >
                              <Check className="w-4 h-4" />
                              {isProcessing ? 'Procesando...' : 'Aceptar'}
                            </button>
                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={() => handleResponderAsesoria(booking.id, 'rechazada')}
                              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 bg-red-500/15 hover:bg-red-500 text-red-400 hover:text-white border border-red-500/30 disabled:opacity-50 text-xs font-bold px-3.5 py-2.5 rounded-xl transition-colors"
                            >
                              <X className="w-4 h-4" />
                              Rechazar
                            </button>
                          </>
                        ) : (
                          <>
                            {isConfirmada &&
                              (estadoSala?.disponible ? (
                                <button
                                  type="button"
                                  onClick={() => setActiveVideoBooking(booking)}
                                  className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition-colors"
                                >
                                  <Video className="w-4 h-4" />
                                  Entrar a sala
                                </button>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 bg-slate-800 border border-slate-700 text-slate-400 text-[11px] font-medium px-3 py-1.5 rounded-xl">
                                  <Clock className="w-3.5 h-3.5 text-blue-400" />
                                  {estadoSala?.mensaje}
                                </span>
                              ))}
                            <span
                              className={`px-3 py-1.5 rounded-full text-xs font-bold uppercase border ${
                                isCompletada || isConfirmada
                                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                  : 'bg-red-500/15 text-red-400 border-red-500/30'
                              }`}
                            >
                              {booking.estado === 'inasistencia_alumno'
                                ? 'Inasistencia Alumno'
                                : isCompletada
                                ? 'Completada'
                                : isConfirmada
                                ? 'Aceptada'
                                : 'Rechazada'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Barra de Evidencia y Liberación de Pago Retenido */}
                    {esPagoRetenido && (
                      <div className="border-t border-slate-700/70 pt-3 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEvidenciaModalBooking(booking);
                              setEvidenciaTipo(booking.evidencia_tipo || 'sesion_completada');
                              setEvidenciaNotas(booking.evidencia_notas || '');
                              setEvidenciaCaptura(booking.evidencia_captura || '');
                            }}
                            className="inline-flex items-center gap-1.5 bg-slate-700 hover:bg-slate-600 text-slate-200 font-semibold px-3 py-1.5 rounded-lg transition-colors"
                          >
                            <Camera className="w-3.5 h-3.5 text-amber-400" />
                            {tieneEvidencia ? 'Ver / Cambiar evidencia ✓' : 'Subir captura de evidencia'}
                          </button>

                          {tieneEvidencia && (
                            <span className="text-emerald-400 font-medium">
                              Evidencia lista (
                              {booking.evidencia_tipo === 'inasistencia_estudiante'
                                ? 'No-Show'
                                : 'Sesión'}
                              )
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isProcessing || !tieneEvidencia || !horaTerminada}
                          onClick={() => handleLiberarPago(booking)}
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white font-bold px-3.5 py-2 sm:py-1.5 rounded-lg transition-colors"
                        >
                          <DollarSign className="w-3.5 h-3.5" />
                          {!horaTerminada
                            ? 'Esperando fin de sesión...'
                            : `Liberar cobro ($${Number(booking.monto_tutor || 0).toFixed(2)} MXN)`}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 2. MIS ASESORÍAS AGENDADAS COMO ESTUDIANTE */}
      <div className="bg-[#151E32] border border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-8 space-y-4">
        <div className="flex items-center gap-2">
          <CalendarDays className="w-5 h-5 text-orange-400 shrink-0" />
          <h3 className="text-base sm:text-lg font-bold text-white">Mis asesorías agendadas (Como Estudiante)</h3>
        </div>

        {loading ? (
          <p className="text-xs text-slate-400">Cargando asesorías...</p>
        ) : misAsesoriasAgendadas.length === 0 ? (
          <div className="bg-slate-800/40 border border-slate-800 rounded-2xl p-6 text-center">
            <p className="text-sm font-medium text-slate-300">
              Aún no has agendado ninguna asesoría
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Explora las carreras y materias en el inicio para reservar con un tutor.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {misAsesoriasAgendadas.map((booking) => {
              const folio = booking.folio || `UNI-${booking.id.slice(0, 6).toUpperCase()}`;
              const isConfirmada = booking.estado === 'confirmada';
              const estadoSala = isConfirmada
                ? obtenerEstadoSalaVideollamada(booking, ahoraTick)
                : null;

              return (
                <div
                  key={booking.id}
                  className="bg-slate-800/60 border border-slate-700 rounded-2xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-white text-sm break-words">
                        {booking.subject_name || booking.subject_id}
                      </p>
                      <p className="text-xs text-slate-300 mt-0.5">{booking.fecha_hora}</p>
                      <p className="text-[11px] text-slate-400 font-mono mt-0.5 break-all">
                        Folio: {folio} • {booking.modalidad || 'Virtual'}
                      </p>
                      {booking.estado_pago && booking.estado_pago !== 'gratuito' && (
                        <p className="text-[11px] text-emerald-400 font-semibold mt-1">
                          Pago: {booking.estado_pago.replace('_', ' ')} ($
                          {Number(booking.monto_total || 0).toFixed(2)} MXN)
                        </p>
                      )}
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase border shrink-0 ${
                        isConfirmada || booking.estado === 'completada'
                          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                          : booking.estado === 'rechazada'
                          ? 'bg-red-500/15 text-red-400 border-red-500/30'
                          : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      }`}
                    >
                      {booking.estado || 'pendiente'}
                    </span>
                  </div>

                  {isConfirmada &&
                    (estadoSala?.disponible ? (
                      <button
                        type="button"
                        onClick={() => setActiveVideoBooking(booking)}
                        className="w-full inline-flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold py-2 px-3 rounded-xl transition-colors"
                      >
                        <Video className="w-4 h-4" />
                        Entrar a sala virtual
                      </button>
                    ) : (
                      <div className="w-full flex items-center justify-center gap-1.5 bg-slate-900/70 border border-slate-700/80 text-slate-400 text-[11px] py-2 px-3 rounded-xl">
                        <Clock className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                        <span>{estadoSala?.mensaje}</span>
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal de evidencia */}
      {evidenciaModalBooking && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/80 backdrop-blur-sm p-0 sm:p-4">
          <div className="bg-[#151E32] border border-slate-700 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Camera className="w-5 h-5 text-amber-400" /> Evidencia de Cierre
              </h3>
              <button
                type="button"
                onClick={() => setEvidenciaModalBooking(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleGuardarEvidencia} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Resultado de la sesión
                </label>
                <select
                  value={evidenciaTipo}
                  onChange={(e) => setEvidenciaTipo(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-white outline-none focus:border-blue-500"
                >
                  <option value="sesion_completada">Asesoría impartida con éxito</option>
                  <option value="inasistencia_estudiante">
                    Inasistencia del estudiante (espera 15 min)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Observaciones (opcional)
                </label>
                <input
                  type="text"
                  value={evidenciaNotas}
                  onChange={(e) => setEvidenciaNotas(e.target.value)}
                  placeholder="Ej. Sesión concluida / Alumno no ingresó"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white placeholder-slate-500 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="flex items-center justify-center gap-2 w-full bg-slate-800 hover:bg-slate-700 border border-dashed border-slate-600 rounded-xl py-3 px-4 cursor-pointer text-slate-200 font-semibold">
                  <Upload className="w-4 h-4 text-blue-400" />
                  <span>{evidenciaCaptura ? 'Cambiar captura' : 'Seleccionar captura de pantalla'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleSeleccionarCaptura}
                    className="hidden"
                  />
                </label>
                {evidenciaCaptura && (
                  <img
                    src={evidenciaCaptura}
                    alt="Evidencia"
                    className="mt-3 max-h-40 w-full object-contain rounded-xl border border-slate-700 bg-slate-900"
                  />
                )}
              </div>

              <button
                type="submit"
                disabled={savingEvidencia || !evidenciaCaptura}
                className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold py-3 rounded-xl"
              >
                {savingEvidencia ? 'Guardando evidencia...' : 'Guardar Evidencia'}
              </button>
            </form>
          </div>
        </div>
      )}

      {activeVideoBooking && (
        <VideoCallModal
          booking={activeVideoBooking}
          userName={session?.name || auth.currentUser?.email}
          onClose={() => setActiveVideoBooking(null)}
        />
      )}
    </div>
  );
}