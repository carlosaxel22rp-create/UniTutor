import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  GraduationCap,
  AlertCircle,
  ShieldCheck,
  MailCheck,
  RefreshCw,
  LogOut,
} from 'lucide-react';
import {
  registerUser,
  loginUser,
  loginAdmin,
  resendCurrentUserVerification,
  checkCurrentUserVerified,
  logout,
  validateMatricula,
  validatePassword,
  DEFAULT_ADMIN_EMAIL,
  DEFAULT_ADMIN_PASSWORD,
} from '../lib/auth';

function AuthScreen({ careers, onAuthSuccess, initialVerificationEmail = '' }) {
  const [mode, setMode] = useState('login'); // 'login' | 'register' | 'admin'
  const [name, setName] = useState('');
  const [matricula, setMatricula] = useState('');
  const [career, setCareer] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [matriculaTouched, setMatriculaTouched] = useState(false);

  // Estados para verificación de correo pendiente
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState(initialVerificationEmail);
  const [resendLoading, setResendLoading] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [resendMessage, setResendMessage] = useState('');
  const [resendError, setResendError] = useState('');

  useEffect(() => {
    if (initialVerificationEmail) {
      setPendingVerificationEmail(initialVerificationEmail);
    }
  }, [initialVerificationEmail]);

  // Detectar automáticamente cuando el estudiante confirma el enlace en su correo
  useEffect(() => {
    if (!pendingVerificationEmail) return;

    let active = true;
    const verifyStatus = async () => {
      try {
        const verifiedSession = await checkCurrentUserVerified();
        if (active && verifiedSession) {
          onAuthSuccess(verifiedSession);
        }
      } catch {
        // Ignorar errores temporales de red
      }
    };

    const interval = setInterval(verifyStatus, 3000);
    window.addEventListener('focus', verifyStatus);

    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('focus', verifyStatus);
    };
  }, [pendingVerificationEmail, onAuthSuccess]);

  const matriculaError = matriculaTouched
    ? validateMatricula(matricula, mode === 'register' ? career : undefined)
    : null;

  const resetFields = () => {
    setName('');
    setMatricula('');
    setCareer('');
    setEmail('');
    setPassword('');
    setConfirmPassword('');
    setError('');
    setMatriculaTouched(false);
  };

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setPendingVerificationEmail('');
    setResendMessage('');
    setResendError('');
    resetFields();
  };

  const fillDefaultAdmin = () => {
    setEmail(DEFAULT_ADMIN_EMAIL);
    setPassword(DEFAULT_ADMIN_PASSWORD);
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setResendMessage('');
    setResendError('');
    setLoading(true);

    try {
      if (mode === 'register') {
        const passwordError = validatePassword(password);
        if (passwordError) throw new Error(passwordError);
        if (password !== confirmPassword) {
          throw new Error('Las contraseñas no coinciden.');
        }
        const result = await registerUser({ name, matricula, career, email, password });
        if (result?.requiresVerification) {
          setPendingVerificationEmail(result.email || email.trim());
          return;
        }
        onAuthSuccess(result);
      } else if (mode === 'admin') {
        const session = await loginAdmin({ email, password });
        onAuthSuccess(session);
      } else {
        const result = await loginUser({ email, password });
        if (result?.requiresVerification) {
          setPendingVerificationEmail(result.email || email.trim());
          return;
        }
        onAuthSuccess(result);
      }
    } catch (err) {
      if (err.code === 'auth/email-not-verified') {
        setPendingVerificationEmail(err.email || email.trim());
        return;
      }
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleManualCheck = async () => {
    setCheckingNow(true);
    setResendError('');
    setResendMessage('');
    try {
      const verifiedSession = await checkCurrentUserVerified();
      if (verifiedSession) {
        onAuthSuccess(verifiedSession);
      } else {
        setResendError(
          'Aún no detectamos la confirmación. Abre tu correo en Gmail, haz clic en el enlace y vuelve a presionar el botón.'
        );
      }
    } catch (err) {
      setResendError(err.message || 'No se pudo comprobar el estado.');
    } finally {
      setCheckingNow(false);
    }
  };

  const handleResendEmail = async () => {
    setResendLoading(true);
    setResendMessage('');
    setResendError('');
    try {
      await resendCurrentUserVerification();
      setResendMessage('¡Enlace reenviado! Revisa tu bandeja de entrada o la carpeta de Spam.');
    } catch (err) {
      if (err.code === 'auth/too-many-requests') {
        setResendError('Ya enviaste varios correos seguidos. Espera unos minutos e intenta de nuevo.');
      } else {
        setResendError(err.message || 'No se pudo reenviar el correo de verificación.');
      }
    } finally {
      setResendLoading(false);
    }
  };

  const handleCancelAndLogout = async () => {
    await logout().catch(() => {});
    setPendingVerificationEmail('');
    setResendMessage('');
    setResendError('');
    resetFields();
    setMode('login');
  };

  // Pantalla fija cuando la cuenta requiere verificar correo
  if (pendingVerificationEmail) {
    return (
      <div className="min-h-screen bg-[#0B1120] text-slate-200 font-sans flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-md">
          <div className="flex items-center justify-center gap-2 mb-8">
            <CheckCircle2 className="w-7 h-7 text-blue-500" />
            <span className="text-2xl font-bold text-white tracking-wide">UniTutor</span>
          </div>

          <div className="bg-[#151E32] border border-blue-500/30 rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-2xl">
            <div className="w-16 h-16 rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center mx-auto text-blue-400">
              <MailCheck className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h2 className="text-2xl font-extrabold text-white">Verifica tu cuenta</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Enviamos un enlace de verificación a{' '}
                <span className="font-bold text-blue-400 break-all">{pendingVerificationEmail}</span>.
              </p>
              <p className="text-xs text-slate-400">
                Abre tu correo en Gmail, haz clic en el enlace para activar tu cuenta y entrarás automáticamente a UniTutor.
              </p>
            </div>

            <div className="flex items-center justify-center gap-2 text-xs text-blue-300 bg-blue-500/10 border border-blue-500/20 rounded-xl py-2.5 px-3">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Esperando confirmación de tu correo...</span>
            </div>

            {resendMessage && (
              <div className="flex items-start gap-2 bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs rounded-xl p-3 text-left">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{resendMessage}</span>
              </div>
            )}

            {resendError && (
              <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-xl p-3 text-left">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{resendError}</span>
              </div>
            )}

            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                disabled={checkingNow}
                onClick={handleManualCheck}
                className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-all shadow-lg shadow-emerald-600/20"
              >
                {checkingNow ? 'Verificando...' : 'Ya verifiqué mi correo • Entrar ahora'}
              </button>

              <button
                type="button"
                disabled={resendLoading}
                onClick={handleResendEmail}
                className="w-full inline-flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold py-2.5 rounded-xl border border-slate-700 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${resendLoading ? 'animate-spin' : ''}`} />
                {resendLoading ? 'Reenviando...' : 'Reenviar correo de verificación'}
              </button>

              <button
                type="button"
                onClick={handleCancelAndLogout}
                className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-red-400 pt-1 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" /> Usar otro correo / Cerrar sesión
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-200 font-sans flex items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md">
        <div className="flex items-center justify-center gap-2 mb-8">
          <CheckCircle2 className="w-7 h-7 text-blue-500" />
          <span className="text-2xl font-bold text-white tracking-wide">UniTutor</span>
          {mode === 'admin' && (
            <span className="ml-1 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider bg-orange-500/15 text-orange-400 border border-orange-500/30 rounded-full">
              Admin
            </span>
          )}
        </div>

        <div className="bg-[#151E32] border border-slate-800 rounded-3xl p-5 sm:p-8 shadow-xl">
          <div className="flex bg-slate-900/60 rounded-xl p-1 mb-8 gap-1">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`flex-1 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
                mode === 'login' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-white'
              }`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`flex-1 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
                mode === 'register' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-white'
              }`}
            >
              Crear cuenta
            </button>
            <button
              type="button"
              onClick={() => switchMode('admin')}
              className={`flex-1 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                mode === 'admin' ? 'bg-orange-500 text-white shadow' : 'text-slate-400 hover:text-white'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              Admin
            </button>
          </div>

          {mode === 'admin' && (
            <div className="mb-6 bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-orange-400" />
                  Acceso de Administrador
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Revisa solicitudes de tutores, aprueba o rechaza postulaciones y consulta el catálogo por materia.
                </p>
              </div>
              <button
                type="button"
                onClick={fillDefaultAdmin}
                className="shrink-0 text-xs font-semibold text-orange-400 hover:text-orange-300 bg-orange-500/10 hover:bg-orange-500/20 border border-orange-500/20 px-2.5 py-1.5 rounded-lg transition-colors"
              >
                Usar demo
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
            {mode === 'register' && (
              <div>
                <label htmlFor="full-name" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Nombre completo
                </label>
                <input
                  id="full-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. María José Hernández"
                  className="w-full bg-slate-800/60 border border-slate-700 rounded-xl px-4 py-2.5 text-slate-200 placeholder-slate-500 outline-none focus:border-blue-500 transition-colors"
                  required
                />
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label htmlFor="matricula" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Matrícula
                </label>
                <input
                  id="matricula"
                  name="matricula"
                  type="text"
                  spellCheck={false}
                  autoCapitalize="characters"
                  value={matricula}
                  onChange={(e) => setMatricula(e.target.value.toUpperCase())}
                  onBlur={() => setMatriculaTouched(true)}
                  placeholder="Ej. UTOM2024TIID"
                  className={`w-full bg-slate-800/60 border rounded-xl px-4 py-2.5 text-slate-200 placeholder-slate-500 outline-none transition-colors ${
                    matriculaError ? 'border-red-500 focus:border-red-500' : 'border-slate-700 focus:border-blue-500'
                  }`}
                  required
                />
                {matriculaError && (
                  <p className="flex items-center gap-1.5 text-xs text-red-400 mt-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {matriculaError}
                  </p>
                )}
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label htmlFor="career" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Carrera
                </label>
                <div className="relative">
                  <GraduationCap className="w-4 h-4 text-slate-500 absolute left-4 top-1/2 -translate-y-1/2" />
                  <select
                    id="career"
                    name="career"
                    value={career}
                    onChange={(e) => setCareer(e.target.value)}
                    className="w-full appearance-none bg-slate-800/60 border border-slate-700 rounded-xl pl-11 pr-4 py-2.5 text-slate-200 outline-none focus:border-blue-500 transition-colors"
                    required
                  >
                    <option value="" disabled>
                      Selecciona tu carrera
                    </option>
                    {careers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="email" className="block text-sm font-medium text-slate-300 mb-1.5">
                {mode === 'admin' ? 'Correo de administrador' : 'Correo institucional o Gmail'}
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="next"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={mode === 'admin' ? DEFAULT_ADMIN_EMAIL : 'tu.correo@gmail.com'}
                className="w-full bg-slate-800/60 border border-slate-700 rounded-xl px-4 py-2.5 text-slate-200 placeholder-slate-500 outline-none focus:border-blue-500 transition-colors"
                required
              />
            </div>

            <div>
              <label
                htmlFor={mode === 'register' ? 'new-password' : 'current-password'}
                className="block text-sm font-medium text-slate-300 mb-1.5"
              >
                Contraseña
              </label>
              <input
                id={mode === 'register' ? 'new-password' : 'current-password'}
                name="password"
                type="password"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                enterKeyHint={mode === 'register' ? 'next' : 'done'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full bg-slate-800/60 border border-slate-700 rounded-xl px-4 py-2.5 text-slate-200 placeholder-slate-500 outline-none focus:border-blue-500 transition-colors"
                required
              />
            </div>

            {mode === 'register' && (
              <div>
                <label htmlFor="confirm-password" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Confirmar contraseña
                </label>
                <input
                  id="confirm-password"
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  enterKeyHint="done"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repite tu contraseña"
                  className="w-full bg-slate-800/60 border border-slate-700 rounded-xl px-4 py-2.5 text-slate-200 placeholder-slate-500 outline-none focus:border-blue-500 transition-colors"
                  required
                />
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-xl px-4 py-3">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-orange-500 hover:bg-orange-600 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold py-3 rounded-xl transition-all shadow-lg shadow-orange-500/20 mt-2"
            >
              {loading
                ? 'Procesando...'
                : mode === 'login'
                ? 'Entrar'
                : mode === 'admin'
                ? 'Entrar como Administrador'
                : 'Crear cuenta'}
            </button>
          </form>
        </div>

        <p className="text-center text-xs text-slate-500 mt-6">
          {mode === 'admin' ? (
            <>
              ¿Eres estudiante?{' '}
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-blue-400 hover:text-blue-300 font-medium"
              >
                Volver al login de alumnos
              </button>
            </>
          ) : (
            <>
              {mode === 'login' ? '¿No tienes cuenta? ' : '¿Ya tienes cuenta? '}
              <button
                type="button"
                onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
                className="text-blue-400 hover:text-blue-300 font-medium"
              >
                {mode === 'login' ? 'Regístrate' : 'Inicia sesión'}
              </button>
            </>
          )}
        </p>
      </div>
    </div>
  );
}

export default AuthScreen;