import { useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import StarRating from './StarRating';
import { apiRequest, hasApiBackend, esApiNoDisponible } from '../lib/api';
import { enviarResenaFirestore, MAX_COMENTARIO_RESENA } from '../lib/reviews';

const MAX_COMENTARIO = MAX_COMENTARIO_RESENA;
const ETIQUETAS = ['', 'Mala', 'Regular', 'Buena', 'Muy buena', 'Excelente'];

export default function ReviewModal({ booking, studentName = '', onClose, onSubmitted }) {
  const [estrellas, setEstrellas] = useState(0);
  const [comentario, setComentario] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!estrellas) {
      setError('Selecciona de 1 a 5 estrellas.');
      return;
    }
    setEnviando(true);
    setError('');
    try {
      if (hasApiBackend()) {
        await apiRequest('/api/reviews', 'POST', {
          booking_id: booking.id,
          estrellas,
          comentario: comentario.trim(),
        });
      } else {
        await enviarResenaFirestore({
          booking,
          estrellas,
          comentario,
          estudianteNombre: studentName,
        });
      }
      onSubmitted?.(estrellas);
      onClose();
    } catch (err) {
      if (esApiNoDisponible(err)) return await handleSubmit(e);
      setError(
        err?.code === 'permission-denied'
          ? 'No tienes permiso para calificar esta asesoría.'
          : err.message || 'No se pudo enviar la reseña.'
      );
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[#151E32] border border-slate-700 rounded-3xl p-6 space-y-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-white">Califica tu asesoría</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {booking.subject_name || booking.subject_id} • {booking.fecha_hora}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white transition-colors"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-2 py-2">
          <StarRating value={estrellas} onChange={setEstrellas} size="w-9 h-9" />
          <span className="text-sm font-semibold text-yellow-400 h-5">{ETIQUETAS[estrellas]}</span>
        </div>

        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
            Comentario (opcional)
          </label>
          <textarea
            value={comentario}
            onChange={(e) => setComentario(e.target.value.slice(0, MAX_COMENTARIO))}
            rows={4}
            placeholder="¿Cómo te ayudó el tutor? ¿Explicó con claridad?"
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 resize-none"
          />
          <p className="text-[11px] text-slate-500 text-right mt-1">
            {comentario.length}/{MAX_COMENTARIO}
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-xl px-4 py-3">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {error}
          </div>
        )}

        <button
          type="submit"
          disabled={enviando}
          className="w-full bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors shadow-lg shadow-orange-500/20"
        >
          {enviando ? 'Enviando...' : 'Enviar reseña'}
        </button>
      </form>
    </div>
  );
}
