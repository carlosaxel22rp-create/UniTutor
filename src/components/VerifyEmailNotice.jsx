import { useState } from 'react';
import { MailCheck, RefreshCw, ArrowLeft, CheckCircle2, AlertCircle } from 'lucide-react';
import { auth } from '../lib/firebase';
import { sendEmailVerification, signOut } from 'firebase/auth';

function VerifyEmailNotice({ email, onBackToLogin }) {
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleResend = async () => {
    setSending(true);
    setMessage('');
    setError('');
    try {
      const user = auth.currentUser;
      if (!user) {
        setError('Vuelve a iniciar sesión con tu correo y contraseña para reenviar el enlace.');
        return;
      }
      await sendEmailVerification(user, {
        url: window.location.origin,
      });
      setMessage('¡Correo reenviado! Revisa tu bandeja de entrada o la carpeta de Spam.');
    } catch (err) {
      if (err.code === 'auth/too-many-requests') {
        setError('Ya enviaste varios correos seguidos. Espera un par de minutos e intenta de nuevo.');
      } else {
        setError('No se pudo reenviar el correo en este momento.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleVolver = async () => {
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }
    onBackToLogin();
  };

  return (
    <div className="max-w-md mx-auto bg-[#151E32] border border-blue-500/30 rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-2xl animate-fade-in">
      <div className="w-16 h-16 rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center mx-auto text-blue-400">
        <MailCheck className="w-8 h-8" />
      </div>

      <div className="space-y-2">
        <h2 className="text-2xl font-extrabold text-white">Verifica tu correo</h2>
        <p className="text-sm text-slate-300 leading-relaxed">
          Enviamos un enlace de confirmación a{' '}
          <span className="font-bold text-blue-400">{email}</span>.
        </p>
        <p className="text-xs text-slate-400">
          Abre tu bandeja de Gmail, haz clic en el enlace de verificación y regresa aquí para iniciar sesión.
        </p>
      </div>

      {message && (
        <div className="flex items-start gap-2 bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs rounded-xl p-3 text-left">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{message}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-xl p-3 text-left">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-2.5 pt-2">
        <button
          type="button"
          onClick={handleVolver}
          className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl transition-colors shadow-lg shadow-blue-600/20"
        >
          Ya verifiqué mi correo • Iniciar sesión
        </button>

        <button
          type="button"
          disabled={sending}
          onClick={handleResend}
          className="w-full inline-flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold py-2.5 rounded-xl border border-slate-700 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${sending ? 'animate-spin' : ''}`} />
          {sending ? 'Reenviando...' : 'Reenviar correo de verificación'}
        </button>

        <button
          type="button"
          onClick={handleVolver}
          className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white pt-1"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Volver al formulario
        </button>
      </div>
    </div>
  );
}

export default VerifyEmailNotice;