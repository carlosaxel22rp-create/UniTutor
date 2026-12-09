import { useEffect, useRef, useState } from 'react';
import {
  Video,
  X,
  ExternalLink,
  ShieldCheck,
  Camera,
  CheckCircle2,
  AlertTriangle,
  Upload,
  ChevronDown,
  ChevronUp,
  Cpu,
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { apiRequest, hasApiBackend, esApiNoDisponible } from '../lib/api';
import { safeMeetUrl } from '../lib/safeUrl';

// Límite seguro para guardar la captura dentro del documento (Firestore admite 1 MiB por documento)
const MAX_EVIDENCIA_CHARS = 900000;

function comprimirCapturaBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxWidth = 1024;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => reject(new Error('No se pudo procesar la imagen seleccionada.'));
      img.src = ev.target.result;
    };
    reader.onerror = () => reject(new Error('Error al leer el archivo de evidencia.'));
    reader.readAsDataURL(file);
  });
}

function VideoCallModal({ booking, userName, onClose }) {
  const jitsiContainerRef = useRef(null);
  const apiRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const userNameRef = useRef(userName);
  const asistenciaRegistradaRef = useRef(false);

  const [loadingApi, setLoadingApi] = useState(true);
  const [apiError, setApiError] = useState('');
  const [asistenciaStatus, setAsistenciaStatus] = useState('');

  // Estados para captura y subida de evidencia (solo tutor)
  const [showEvidenciaPanel, setShowEvidenciaPanel] = useState(false);
  const [tipoEvidencia, setTipoEvidencia] = useState('sesion_completada');
  const [notasEvidencia, setNotasEvidencia] = useState('');
  const [previewCaptura, setPreviewCaptura] = useState(booking.evidencia_captura || '');
  const [subiendoEvidencia, setSubiendoEvidencia] = useState(false);
  const [evidenciaMsg, setEvidenciaMsg] = useState(
    booking.evidencia_captura ? 'Ya existe una evidencia guardada para esta sesión.' : ''
  );
  const [evidenciaError, setEvidenciaError] = useState('');

  // Estado del dictamen del clasificador CNN (TensorFlow/Keras)
  const [resultadoIA, setResultadoIA] = useState(
    booking.evidencia_confianza_ia !== undefined
      ? {
          valida: Boolean(booking.evidencia_validada_ia),
          confianza: booking.evidencia_confianza_ia,
        }
      : null
  );

  useEffect(() => {
    onCloseRef.current = onClose;
    userNameRef.current = userName;
  }, [onClose, userName]);

  const currentUid = auth.currentUser?.uid;
  const isTutor = Boolean(currentUid && booking.tutor_id === currentUid);

  const roomName =
    booking.sala_videollamada || `UniTutor-UTOM-${booking.id.slice(0, 8)}`;
  // Solo se abren salas de Jitsi Meet (el enlace guardado no puede apuntar a otro sitio)
  const externalUrl = safeMeetUrl(booking.enlace_videollamada, roomName);

  const registrarAsistencia = async () => {
    if (asistenciaRegistradaRef.current || !booking?.id) return;
    asistenciaRegistradaRef.current = true;
    try {
      if (!hasApiBackend()) {
        const ahoraIso = new Date().toISOString();
        await updateDoc(
          doc(db, 'bookings', booking.id),
          isTutor
            ? { tutor_joined: true, tutor_entro_sala: true, tutor_joined_at: ahoraIso }
            : { student_joined: true, estudiante_entro_sala: true, student_joined_at: ahoraIso }
        );
      } else {
        await apiRequest('/api/bookings/asistencia', 'POST', {
          booking_id: booking.id,
          rol: isTutor ? 'tutor' : 'estudiante',
        });
      }
      setAsistenciaStatus('Asistencia registrada automáticamente');
    } catch (err) {
      asistenciaRegistradaRef.current = false;
      // Sin backend disponible: se registra directo en Firestore
      if (esApiNoDisponible(err)) await registrarAsistencia();
    }
  };

  useEffect(() => {
    let isMounted = true;

    const iniciarSala = () => {
      if (!isMounted || !jitsiContainerRef.current || !window.JitsiMeetExternalAPI) {
        return;
      }

      try {
        const domain = 'meet.jit.si';
        const options = {
          roomName,
          width: '100%',
          height: '100%',
          parentNode: jitsiContainerRef.current,
          lang: 'es',
          userInfo: {
            displayName: userNameRef.current || 'Participante UTOM',
          },
          configOverwrite: {
            startWithAudioMuted: false,
            startWithVideoMuted: false,
            prejoinPageEnabled: true,
            disableDeepLinking: true,
          },
          interfaceConfigOverwrite: {
            SHOW_JITSI_WATERMARK: false,
            SHOW_WATERMARK_FOR_GUESTS: false,
            DEFAULT_REMOTE_DISPLAY_NAME: 'Compañero UTOM',
          },
        };

        const api = new window.JitsiMeetExternalAPI(domain, options);
        apiRef.current = api;

        api.addEventListener('videoConferenceJoined', () => {
          if (isMounted) {
            setLoadingApi(false);
            registrarAsistencia();
          }
        });

        api.addEventListener('readyToClose', () => {
          if (isMounted && onCloseRef.current) {
            onCloseRef.current();
          }
        });

        setLoadingApi(false);
      } catch {
        if (isMounted) {
          setApiError('No se pudo cargar la sala embebida. Usa el botón externo.');
          setLoadingApi(false);
        }
      }
    };

    if (window.JitsiMeetExternalAPI) {
      iniciarSala();
    } else {
      const existingScript = document.getElementById('jitsi-external-api');
      if (existingScript) {
        existingScript.addEventListener('load', iniciarSala);
      } else {
        const script = document.createElement('script');
        script.id = 'jitsi-external-api';
        script.src = 'https://meet.jit.si/external_api.js';
        script.async = true;
        script.onload = iniciarSala;
        script.onerror = () => {
          if (isMounted) {
            setApiError('Error de red al conectar con el servidor de videollamadas.');
            setLoadingApi(false);
          }
        };
        document.body.appendChild(script);
      }
    }

    return () => {
      isMounted = false;
      if (apiRef.current) {
        apiRef.current.dispose();
        apiRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomName]);

  const handleSeleccionarCaptura = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEvidenciaError('');
    setEvidenciaMsg('');
    setResultadoIA(null);
    try {
      const base64Comprimido = await comprimirCapturaBase64(file);
      setPreviewCaptura(base64Comprimido);
    } catch (err) {
      setEvidenciaError(err.message || 'No se pudo procesar la captura.');
    }
  };

  const handleGuardarEvidencia = async (e) => {
    e.preventDefault();
    if (!previewCaptura) {
      setEvidenciaError('Selecciona o sube una captura de pantalla como evidencia.');
      return;
    }

    if (previewCaptura.length > MAX_EVIDENCIA_CHARS) {
      setEvidenciaError('La captura es demasiado pesada. Usa una imagen más pequeña o recórtala.');
      return;
    }

    setSubiendoEvidencia(true);
    setEvidenciaError('');
    setEvidenciaMsg('');

    try {
      if (!hasApiBackend()) {
        const ahoraIso = new Date().toISOString();
        await updateDoc(doc(db, 'bookings', booking.id), {
          evidencia_captura: previewCaptura,
          evidencia_tipo: tipoEvidencia,
          evidencia_notas: notasEvidencia.trim(),
          evidencia_subida_en: ahoraIso,
          updated_at: ahoraIso,
        });
        setEvidenciaMsg(
          'Evidencia guardada. Podrás liberar el pago retenido al finalizar la hora de la sesión.'
        );
      } else {
        // Envía la captura en Base64 al backend FastAPI para inferencia con el modelo CNN (.keras)
        const resp = await apiRequest('/api/bookings/validar-evidencia-ia', 'POST', {
          booking_id: booking.id,
          tipo_evidencia: tipoEvidencia,
          captura_base64: previewCaptura,
          notas: notasEvidencia.trim(),
        });

        setResultadoIA({
          valida: Boolean(resp.valida),
          confianza: resp.confianza,
        });

        if (resp.valida) {
          setEvidenciaMsg(
            resp.mensaje ||
              `Evidencia autenticada por IA (${resp.confianza}%). Saldo retenido listo para liberación.`
          );
        } else {
          setEvidenciaError(
            resp.mensaje ||
              `Captura con baja similitud de videollamada (${resp.confianza}%). Enviada a revisión administrativa.`
          );
        }
      }
    } catch (err) {
      // Si el validador de IA no responde, la evidencia se guarda directo en Firestore
      if (esApiNoDisponible(err)) return await handleGuardarEvidencia(e);
      setEvidenciaError(err.message || 'Error al analizar y subir la evidencia.');
    } finally {
      setSubiendoEvidencia(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-0 sm:p-6">
      <div className="bg-[#151E32] sm:border border-slate-700 rounded-none sm:rounded-3xl w-full max-w-5xl h-dvh sm:h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Encabezado */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 sm:py-3.5 bg-slate-900/90 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="hidden sm:flex w-10 h-10 shrink-0 rounded-xl bg-blue-600/20 border border-blue-500/30 items-center justify-center text-blue-400">
              <Video className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white truncate">
                Asesoría Virtual: {booking.subject_name || booking.subject_id}
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="flex items-center gap-1 min-w-0">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    <span className="hidden sm:inline">
                      Sala: <span className="font-mono text-slate-300">{roomName}</span> •{' '}
                    </span>
                    {booking.fecha_hora}
                  </span>
                </span>
                {asistenciaStatus && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[11px] font-semibold">
                    ✓ {asistenciaStatus}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isTutor && (
              <button
                type="button"
                onClick={() => setShowEvidenciaPanel((prev) => !prev)}
                title="Evidencia de Pago"
                className="inline-flex items-center gap-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-bold px-3 py-2 rounded-xl border border-amber-500/30 transition-colors"
              >
                <Camera className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Evidencia de Pago</span>
                {showEvidenciaPanel ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            <a
              href={externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={registrarAsistencia}
              className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold px-3 py-2 rounded-xl border border-slate-700 transition-colors"
              title="Abrir en pestaña independiente"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Abrir aparte</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 bg-red-500/15 hover:bg-red-500 text-red-400 hover:text-white text-xs font-bold px-3.5 py-2 rounded-xl border border-red-500/30 transition-colors"
            >
              <X className="w-4 h-4" /> Salir
            </button>
          </div>
        </div>

        {/* Panel desplegable de evidencia para liberar pago en garantía (Solo Tutor) */}
        {isTutor && showEvidenciaPanel && (
          <form
            onSubmit={handleGuardarEvidencia}
            className="bg-slate-900/95 border-b border-slate-800 px-4 sm:px-6 py-4 space-y-3 text-xs animate-fade-in max-h-[50dvh] overflow-y-auto shrink-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-amber-300 flex items-center gap-1.5">
                <Camera className="w-4 h-4" />
                Registro de Evidencia con Auditoría IA (CNN)
              </p>
              <span className="text-slate-400">
                Toma captura de pantalla (`Win + Shift + S`) y súbela aquí antes de salir.
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Motivo de evidencia
                </label>
                <select
                  value={tipoEvidencia}
                  onChange={(e) => setTipoEvidencia(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-blue-500"
                >
                  <option value="sesion_completada">Asesoría impartida con éxito</option>
                  <option value="inasistencia_estudiante">
                    Inasistencia del estudiante (espera 15 min)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Observación breve (opcional)
                </label>
                <input
                  type="text"
                  value={notasEvidencia}
                  onChange={(e) => setNotasEvidencia(e.target.value)}
                  placeholder="Ej. Sesión concluida / Alumno no ingresó"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white placeholder-slate-500 outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex items-center gap-2">
                <label className="flex-1 cursor-pointer inline-flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-semibold px-3 py-2 rounded-xl transition-colors">
                  <Upload className="w-3.5 h-3.5 text-blue-400" />
                  <span>{previewCaptura ? 'Cambiar captura' : 'Subir captura'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleSeleccionarCaptura}
                    className="hidden"
                  />
                </label>

                <button
                  type="submit"
                  disabled={subiendoEvidencia || !previewCaptura}
                  className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-xl transition-colors"
                >
                  {subiendoEvidencia ? 'Analizando IA...' : 'Validar y Guardar'}
                </button>
              </div>
            </div>

            {previewCaptura && (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <img
                  src={previewCaptura}
                  alt="Vista previa de evidencia"
                  className="h-14 w-24 object-cover rounded-lg border border-slate-700"
                />
                <div className="flex flex-col gap-1">
                  <span className="text-slate-400">
                    Captura lista para validación neuronal y respaldo de cobro.
                  </span>
                  {resultadoIA && (
                    <span
                      className={`inline-flex items-center gap-1.5 w-fit px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                        resultadoIA.valida
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                      }`}
                    >
                      <Cpu className="w-3 h-3" />
                      {resultadoIA.valida
                        ? `IA Verificada: Sesión auténtica (${resultadoIA.confianza}%)`
                        : `IA Alerta: Revisión manual requerida (${resultadoIA.confianza}%)`}
                    </span>
                  )}
                </div>
              </div>
            )}

            {evidenciaMsg && (
              <p className="text-emerald-400 font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" /> {evidenciaMsg}
              </p>
            )}
            {evidenciaError && (
              <p className="text-red-400 font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" /> {evidenciaError}
              </p>
            )}
          </form>
        )}

        {/* Contenedor de la videollamada */}
        <div className="relative flex-1 min-h-0 bg-slate-950">
          {loadingApi && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-300 gap-2 z-10 pointer-events-none">
              <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
              <p className="text-sm font-medium">Conectando a la sala virtual de UniTutor...</p>
            </div>
          )}

          {apiError ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-4">
              <p className="text-sm text-red-400">{apiError}</p>
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={registrarAsistencia}
                className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold px-5 py-3 rounded-xl"
              >
                <ExternalLink className="w-4 h-4" /> Unirme desde Jitsi Meet
              </a>
            </div>
          ) : (
            <div ref={jitsiContainerRef} className="w-full h-full" />
          )}
        </div>
      </div>
    </div>
  );
}

export default VideoCallModal;