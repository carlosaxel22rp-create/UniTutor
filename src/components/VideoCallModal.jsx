import { useEffect, useRef, useState } from 'react';
import { Video, X, ExternalLink, ShieldCheck } from 'lucide-react';

function VideoCallModal({ booking, userName, onClose }) {
  const jitsiContainerRef = useRef(null);
  const apiRef = useRef(null);
  const [loadingApi, setLoadingApi] = useState(true);
  const [apiError, setApiError] = useState('');

  const roomName =
    booking.sala_videollamada || `UniTutor-UTOM-${booking.id.slice(0, 8)}`;
  const externalUrl =
    booking.enlace_videollamada || `https://meet.jit.si/${roomName}`;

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
            displayName: userName || 'Participante UTOM',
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
          if (isMounted) setLoadingApi(false);
        });

        api.addEventListener('readyToClose', () => {
          if (isMounted) onClose();
        });

        setLoadingApi(false);
      } catch (err) {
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
  }, [roomName, userName, onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
      <div className="bg-[#151E32] border border-slate-700 rounded-3xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Encabezado */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 bg-slate-900/90 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400">
              <Video className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">
                Asesoría Virtual: {booking.subject_name || booking.subject_id}
              </h3>
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Sala: <span className="font-mono text-slate-300">{roomName}</span> • {booking.fecha_hora}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold px-3 py-2 rounded-xl border border-slate-700 transition-colors"
              title="Abrir en pestaña independiente"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Abrir aparte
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

        {/* Contenedor de la videollamada */}
        <div className="relative flex-1 bg-slate-950">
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