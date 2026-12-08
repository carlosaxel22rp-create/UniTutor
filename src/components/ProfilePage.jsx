import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  BadgeCheck,
  BookOpen,
  CalendarClock,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  GraduationCap,
  History,
  KeyRound,
  Lock,
  Mail,
  Moon,
  Palette,
  Pencil,
  Phone,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Trash2,
  User,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  updatePassword,
} from 'firebase/auth';
import { auth, db } from '../lib/firebase';
import { careers } from '../lib/catalogData';
import {
  DURACION_SESION_MIN,
  combinarFechaYHora,
  obtenerEstadoSalaVideollamada,
  obtenerFechaSesion,
  sesionFinalizada,
} from '../lib/dateUtils';
import { parseTutorSchedule } from '../lib/tutorSchedule';
import { useTheme } from '../lib/theme';
import StarRating from './StarRating';
import ReviewModal from './ReviewModal';
import VideoCallModal from './VideoCallModal';

const MAX_BIO = 280;
const DIAS_SEMANA = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const ESTADO_UI = {
  pendiente: { label: 'Pendiente', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  confirmada: { label: 'Confirmada', cls: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
  completada: { label: 'Completada', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  rechazada: { label: 'Rechazada', cls: 'bg-red-500/15 text-red-400 border-red-500/30' },
  cancelada: { label: 'Cancelada', cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
  expirada: { label: 'Sin respuesta', cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
};

const normalizarDia = (d) =>
  String(d || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

function inicioDeSemana(fecha) {
  const d = new Date(fecha);
  const offset = (d.getDay() + 6) % 7; // Lunes = 0
  d.setDate(d.getDate() - offset);
  d.setHours(0, 0, 0, 0);
  return d;
}

const mismoDia = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const formatoHora = (fecha) =>
  fecha.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: true });

// Formato compacto para las celdas del horario: "4:00 pm"
const formatoHoraCorta = (fecha) => {
  const h = fecha.getHours();
  const m = String(fecha.getMinutes()).padStart(2, '0');
  return `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
};

/** Clasifica una reserva como próxima o pasada y le asigna un estado visible. */
function clasificarReserva(booking, ahora) {
  const fecha = obtenerFechaSesion(booking);
  const fin = fecha ? new Date(fecha.getTime() + DURACION_SESION_MIN * 60000) : null;
  const estado = booking.estado || 'pendiente';
  const activa = estado === 'pendiente' || estado === 'confirmada' || estado === 'aceptada';
  const proxima = activa && (!fin || fin > ahora);

  let estadoVisible = estado;
  if (!proxima && (estado === 'confirmada' || estado === 'aceptada')) estadoVisible = 'completada';
  if (!proxima && estado === 'pendiente') estadoVisible = 'expirada';

  return { ...booking, fecha, proxima, estadoVisible };
}

/** Reduce una imagen a un cuadrado de `size` px y la devuelve como data URL JPEG. */
function redimensionarImagen(file, size = 256) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('El archivo no es una imagen válida.'));
      img.onload = () => {
        const lado = Math.min(img.width, img.height);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function Avatar({ src, name, size = 'w-28 h-28', text = 'text-3xl' }) {
  const initials = (name || 'U')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
  return (
    <div className={`silver-ring ${size} shrink-0`}>
      {src ? (
        <img src={src} alt={name} className="w-full h-full rounded-full object-cover" />
      ) : (
        <div
          className={`on-accent w-full h-full rounded-full bg-gradient-to-br from-blue-500 via-indigo-500 to-sky-400 flex items-center justify-center ${text} font-extrabold text-white`}
        >
          {initials}
        </div>
      )}
    </div>
  );
}

function SectionCard({ title, icon: Icon, action, children, className = '' }) {
  return (
    <section className={`glass rounded-3xl p-6 animate-slide-up ${className}`}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 mb-5">
          <h3 className="flex items-center gap-2 text-lg font-bold text-ink">
            {Icon && <Icon className="w-5 h-5 text-blue-400" />}
            {title}
          </h3>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

function StatusPill({ estado }) {
  const ui = ESTADO_UI[estado] || ESTADO_UI.pendiente;
  return (
    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide border ${ui.cls}`}>
      {ui.label}
    </span>
  );
}

function Feedback({ type, children }) {
  if (!children) return null;
  const ok = type === 'success';
  return (
    <div
      className={`flex items-start gap-2 text-sm rounded-xl px-4 py-3 border animate-scale-in ${
        ok
          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
          : 'bg-red-500/10 border-red-500/30 text-red-400'
      }`}
    >
      {ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />}
      <span>{children}</span>
    </div>
  );
}

export default function ProfilePage({ session, onBack, onSessionUpdate }) {
  const { theme, setTheme } = useTheme();
  const uid = auth.currentUser?.uid;
  const fileInputRef = useRef(null);

  const [section, setSection] = useState('perfil');
  const [profile, setProfile] = useState(null);
  const [profileMissing, setProfileMissing] = useState(false);
  const [studentBookings, setStudentBookings] = useState([]);
  const [tutorBookings, setTutorBookings] = useState([]);
  const [approvedRequests, setApprovedRequests] = useState([]);
  const [rating, setRating] = useState(null);
  const [tutorNames, setTutorNames] = useState({});
  const [ahora, setAhora] = useState(() => new Date());

  // Edición de perfil
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: '', telefono: '', bio: '', avatar_url: '' });
  const [saving, setSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState({ type: '', text: '' });

  // Agenda
  const [agendaTab, setAgendaTab] = useState('proximas');
  const [agendaRole, setAgendaRole] = useState('todas');
  const [weekOffset, setWeekOffset] = useState(0);
  const [videoBooking, setVideoBooking] = useState(null);
  const [reviewBooking, setReviewBooking] = useState(null);

  // Seguridad
  const [pwd, setPwd] = useState({ actual: '', nueva: '', confirmar: '' });
  const [showPwd, setShowPwd] = useState(false);
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdMsg, setPwdMsg] = useState({ type: '', text: '' });
  const [resetMsg, setResetMsg] = useState({ type: '', text: '' });

  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  // Perfil, solicitudes aprobadas y calificación
  useEffect(() => {
    if (!uid) return;
    let active = true;
    Promise.all([
      getDoc(doc(db, 'profiles', uid)),
      getDocs(query(collection(db, 'solicitudes_tutor'), where('estudiante_id', '==', uid))).catch(() => null),
      getDoc(doc(db, 'tutor_ratings', uid)).catch(() => null),
    ]).then(([profileSnap, reqSnap, ratingSnap]) => {
      if (!active) return;
      if (profileSnap.exists()) {
        setProfile({ id: profileSnap.id, ...profileSnap.data() });
      } else {
        setProfileMissing(true);
        setProfile({ name: session.name, email: session.email, matricula: session.matricula, career_id: session.career });
      }
      const approved = [];
      reqSnap?.forEach((d) => {
        if (d.data().estado === 'aprobado') approved.push({ id: d.id, ...d.data() });
      });
      setApprovedRequests(approved);
      if (ratingSnap?.exists()) setRating(ratingSnap.data());
    });
    return () => {
      active = false;
    };
  }, [uid, session.name, session.email, session.matricula, session.career]);

  // Reservas en tiempo real (como alumno y como tutor)
  useEffect(() => {
    if (!uid) return undefined;
    const toList = (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      return list;
    };
    const unsubStudent = onSnapshot(
      query(collection(db, 'bookings'), where('estudiante_id', '==', uid)),
      (snap) => setStudentBookings(toList(snap)),
      () => {}
    );
    const unsubTutor = onSnapshot(
      query(collection(db, 'bookings'), where('tutor_id', '==', uid)),
      (snap) => setTutorBookings(toList(snap)),
      () => {}
    );
    return () => {
      unsubStudent();
      unsubTutor();
    };
  }, [uid]);

  // Nombres de los tutores con los que el alumno tiene clases
  useEffect(() => {
    const faltantes = [...new Set(studentBookings.map((b) => b.tutor_id))].filter(
      (id) => id && !(id in tutorNames)
    );
    if (faltantes.length === 0) return;
    Promise.all(faltantes.map((id) => getDoc(doc(db, 'profiles', id)).catch(() => null))).then((snaps) => {
      setTutorNames((prev) => {
        const next = { ...prev };
        snaps.forEach((snap, i) => {
          next[faltantes[i]] = snap?.exists() ? snap.data().name : 'Tutor UniTutor';
        });
        return next;
      });
    });
  }, [studentBookings, tutorNames]);

  const isTutor = approvedRequests.length > 0 || session.role === 'tutor';
  const careerName = careers.find((c) => c.id === (profile?.career_id || session.career))?.name || '';
  const memberSince = auth.currentUser?.metadata?.creationTime
    ? new Date(auth.currentUser.metadata.creationTime)
    : null;
  const lastSignIn = auth.currentUser?.metadata?.lastSignInTime
    ? new Date(auth.currentUser.metadata.lastSignInTime)
    : null;

  const reservas = useMemo(() => {
    const comoAlumno = studentBookings.map((b) => ({
      ...clasificarReserva(b, ahora),
      rol: 'alumno',
      contraparte: tutorNames[b.tutor_id] || 'Tutor',
    }));
    const comoTutor = tutorBookings.map((b) => ({
      ...clasificarReserva(b, ahora),
      rol: 'tutor',
      contraparte: b.estudiante_nombre || 'Estudiante UTOM',
    }));
    return [...comoAlumno, ...comoTutor];
  }, [studentBookings, tutorBookings, tutorNames, ahora]);

  const proximas = reservas
    .filter((r) => r.proxima)
    .sort((a, b) => (a.fecha?.getTime() || 0) - (b.fecha?.getTime() || 0));
  const historial = reservas
    .filter((r) => !r.proxima)
    .sort((a, b) => (b.fecha?.getTime() || 0) - (a.fecha?.getTime() || 0));

  const completadasAlumno = reservas.filter((r) => r.rol === 'alumno' && r.estadoVisible === 'completada');
  const completadasTutor = reservas.filter((r) => r.rol === 'tutor' && r.estadoVisible === 'completada');
  const alumnosUnicos = new Set(completadasTutor.map((r) => r.estudiante_id)).size;
  const promedioRating = rating?.total_resenas ? Number(rating.promedio) : null;

  // Disponibilidad del tutor (días y horas de sus materias aprobadas)
  const disponibilidad = useMemo(() => {
    const map = {};
    approvedRequests.forEach((req) => {
      const { days, hours } = parseTutorSchedule(req);
      days.forEach((d) => {
        const key = normalizarDia(d);
        map[key] = [...new Set([...(map[key] || []), ...hours])];
      });
    });
    return map;
  }, [approvedRequests]);

  const startEditing = () => {
    setForm({
      name: profile?.name || '',
      telefono: profile?.telefono || '',
      bio: profile?.bio || '',
      avatar_url: profile?.avatar_url || '',
    });
    setProfileMsg({ type: '', text: '' });
    setEditing(true);
  };

  const handleAvatarFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setProfileMsg({ type: 'error', text: 'Selecciona un archivo de imagen (JPG, PNG o WebP).' });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setProfileMsg({ type: 'error', text: 'La imagen no puede superar 8 MB.' });
      return;
    }
    try {
      const dataUrl = await redimensionarImagen(file);
      setForm((f) => ({ ...f, avatar_url: dataUrl }));
      setProfileMsg({ type: '', text: '' });
    } catch (err) {
      setProfileMsg({ type: 'error', text: err.message });
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    const name = form.name.trim();
    const telefono = form.telefono.replace(/[^\d+ -]/g, '').replace(/ +/g, ' ').trim();
    const bio = form.bio.trim().slice(0, MAX_BIO);

    if (name.length < 3) {
      setProfileMsg({ type: 'error', text: 'El nombre debe tener al menos 3 caracteres.' });
      return;
    }
    if (telefono && telefono.replace(/\D/g, '').length < 10) {
      setProfileMsg({ type: 'error', text: 'El teléfono debe tener al menos 10 dígitos.' });
      return;
    }

    setSaving(true);
    setProfileMsg({ type: '', text: '' });
    try {
      const changes = { name, telefono, bio, avatar_url: form.avatar_url || '' };
      await updateDoc(doc(db, 'profiles', uid), changes);
      setProfile((p) => ({ ...p, ...changes }));
      onSessionUpdate?.({ name, avatar_url: changes.avatar_url });
      setEditing(false);
      setProfileMsg({ type: 'success', text: 'Tu perfil se actualizó correctamente.' });
    } catch {
      setProfileMsg({ type: 'error', text: 'No se pudo guardar tu perfil. Intenta de nuevo.' });
    } finally {
      setSaving(false);
    }
  };

  const pwdChecks = [
    { ok: pwd.nueva.length >= 8, label: 'Al menos 8 caracteres' },
    { ok: /[A-Z]/.test(pwd.nueva), label: 'Una letra mayúscula' },
    { ok: /\d/.test(pwd.nueva), label: 'Un número' },
    { ok: pwd.nueva.length > 0 && pwd.nueva === pwd.confirmar, label: 'Las contraseñas coinciden' },
  ];
  const pwdScore = pwdChecks.slice(0, 3).filter((c) => c.ok).length;

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPwdMsg({ type: '', text: '' });
    const user = auth.currentUser;
    if (!user?.email) {
      setPwdMsg({ type: 'error', text: 'Tu cuenta no permite cambiar la contraseña desde aquí.' });
      return;
    }
    if (!pwd.actual) {
      setPwdMsg({ type: 'error', text: 'Escribe tu contraseña actual.' });
      return;
    }
    if (pwd.nueva.length < 8) {
      setPwdMsg({ type: 'error', text: 'La nueva contraseña debe tener al menos 8 caracteres.' });
      return;
    }
    if (pwd.nueva !== pwd.confirmar) {
      setPwdMsg({ type: 'error', text: 'La confirmación no coincide con la nueva contraseña.' });
      return;
    }
    if (pwd.nueva === pwd.actual) {
      setPwdMsg({ type: 'error', text: 'La nueva contraseña debe ser distinta a la actual.' });
      return;
    }

    setPwdSaving(true);
    try {
      const credential = EmailAuthProvider.credential(user.email, pwd.actual);
      await reauthenticateWithCredential(user, credential);
      await updatePassword(user, pwd.nueva);
      setPwd({ actual: '', nueva: '', confirmar: '' });
      setPwdMsg({ type: 'success', text: 'Tu contraseña se cambió correctamente.' });
    } catch (err) {
      const code = err?.code || '';
      const text =
        code === 'auth/wrong-password' || code === 'auth/invalid-credential'
          ? 'La contraseña actual es incorrecta.'
          : code === 'auth/too-many-requests'
          ? 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.'
          : code === 'auth/weak-password'
          ? 'La nueva contraseña es demasiado débil.'
          : 'No se pudo cambiar la contraseña. Intenta de nuevo.';
      setPwdMsg({ type: 'error', text });
    } finally {
      setPwdSaving(false);
    }
  };

  const handleResetEmail = async () => {
    const email = auth.currentUser?.email;
    if (!email) return;
    setResetMsg({ type: '', text: '' });
    try {
      await sendPasswordResetEmail(auth, email);
      setResetMsg({ type: 'success', text: `Te enviamos un enlace para restablecerla a ${email}.` });
    } catch {
      setResetMsg({ type: 'error', text: 'No se pudo enviar el correo. Intenta más tarde.' });
    }
  };

  const navItems = [
    { id: 'perfil', label: 'Mi perfil', icon: User },
    { id: 'agenda', label: 'Mi agenda', icon: CalendarDays, count: proximas.length },
    { id: 'horario', label: isTutor ? 'Horario de tutor' : 'Horario semanal', icon: CalendarClock },
    { id: 'seguridad', label: 'Seguridad', icon: ShieldCheck },
    { id: 'preferencias', label: 'Apariencia', icon: Palette },
  ];

  /* ------------------------------ Render helpers ------------------------------ */

  const renderReservaItem = (r, index) => {
    const sala = (r.estado === 'confirmada' || r.estado === 'aceptada') && r.proxima ? obtenerEstadoSalaVideollamada(r, ahora) : null;
    // Solo se califica DESPUÉS de que la sesión terminó (aunque el tutor ya la haya cerrado)
    const puedeCalificar =
      r.rol === 'alumno' &&
      ['confirmada', 'aceptada', 'completada'].includes(r.estado) &&
      !r.resena_enviada &&
      sesionFinalizada(r, ahora);
    return (
      <li
        key={`${r.rol}-${r.id}`}
        className={`relative pl-10 animate-slide-up`}
        style={{ animationDelay: `${Math.min(index, 8) * 50}ms` }}
      >
        <span
          className={`absolute left-2.5 top-5 w-3.5 h-3.5 rounded-full ring-4 ring-[var(--page-bg)] ${
            r.proxima ? 'bg-blue-500 shadow-[0_0_12px_rgba(59,130,246,0.8)]' : 'bg-slate-500'
          }`}
        />
        <div className="glass-soft lift rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="silver-border rounded-2xl w-16 shrink-0 text-center py-2">
            {r.fecha ? (
              <>
                <p className="text-[10px] uppercase font-bold text-ink-muted tracking-wider">
                  {r.fecha.toLocaleDateString('es-MX', { weekday: 'short' })}
                </p>
                <p className="text-2xl font-extrabold text-silver leading-none my-0.5">{r.fecha.getDate()}</p>
                <p className="text-[10px] uppercase font-bold text-ink-muted">{MESES_CORTOS[r.fecha.getMonth()]}</p>
              </>
            ) : (
              <CalendarDays className="w-6 h-6 mx-auto text-ink-muted" />
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-bold text-ink truncate">{r.subject_name || r.subject_id}</p>
              <StatusPill estado={r.estadoVisible} />
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                  r.rol === 'tutor'
                    ? 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30'
                    : 'bg-sky-500/10 text-sky-400 border-sky-500/30'
                }`}
              >
                {r.rol === 'tutor' ? 'Impartes' : 'Tomas'}
              </span>
            </div>
            <p className="text-xs text-ink-muted flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <User className="w-3.5 h-3.5" />
                {r.rol === 'tutor' ? 'Alumno' : 'Tutor'}: {r.contraparte}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                {r.fecha ? formatoHora(r.fecha) : r.fecha_hora}
              </span>
              <span className="inline-flex items-center gap-1">
                <Video className="w-3.5 h-3.5" /> Virtual
              </span>
            </p>
            {r.resena_enviada && r.rol === 'alumno' && (
              <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                Tu calificación <StarRating value={r.resena_estrellas || 0} size="w-3 h-3" />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {sala &&
              (sala.disponible ? (
                <button
                  type="button"
                  onClick={() => setVideoBooking(r)}
                  className="btn-accent inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl"
                >
                  <Video className="w-4 h-4" /> Entrar
                </button>
              ) : (
                <span className="text-[11px] text-ink-muted max-w-[11rem] text-right">{sala.mensaje}</span>
              ))}
            {puedeCalificar && (
              <button
                type="button"
                onClick={() => setReviewBooking(r)}
                className="inline-flex items-center gap-1.5 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold px-3.5 py-2 rounded-xl"
              >
                <Star className="w-4 h-4" /> Calificar
              </button>
            )}
          </div>
        </div>
      </li>
    );
  };

  const renderStats = () => {
    const stats = [
      { label: 'Próximas clases', value: proximas.length, icon: CalendarClock },
      { label: 'Clases tomadas', value: completadasAlumno.length, icon: BookOpen },
      {
        label: 'Horas de aprendizaje',
        value: Math.round((completadasAlumno.length * DURACION_SESION_MIN) / 60),
        icon: Clock,
      },
    ];
    if (isTutor) {
      stats.push(
        { label: 'Clases impartidas', value: completadasTutor.length, icon: Award },
        { label: 'Alumnos atendidos', value: alumnosUnicos, icon: Users },
        {
          label: 'Calificación',
          value: promedioRating != null ? promedioRating.toFixed(1) : '—',
          icon: Star,
          extra: promedioRating != null ? `${rating.total_resenas} reseña${rating.total_resenas === 1 ? '' : 's'}` : 'Sin reseñas',
        }
      );
    }
    return (
      <div className={`grid grid-cols-2 ${isTutor ? 'md:grid-cols-3' : 'md:grid-cols-3'} gap-4`}>
        {stats.map((s, i) => (
          <div
            key={s.label}
            className="glass lift rounded-2xl p-4 animate-slide-up"
            style={{ animationDelay: `${i * 60}ms` }}
          >
            <div className="flex items-center justify-between">
              <s.icon className="w-5 h-5 text-blue-400" />
              {s.extra && <span className="text-[10px] text-ink-muted">{s.extra}</span>}
            </div>
            <p className="text-3xl font-extrabold text-silver mt-3">{s.value}</p>
            <p className="text-xs text-ink-muted mt-1">{s.label}</p>
          </div>
        ))}
      </div>
    );
  };

  const renderPerfil = () => (
    <div className="space-y-6">
      <section className="glass-strong rounded-3xl p-6 sm:p-8 relative overflow-hidden animate-slide-up">
        <div className="absolute -top-24 -right-24 w-64 h-64 rounded-full bg-blue-500/20 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-28 left-10 w-56 h-56 rounded-full bg-indigo-500/15 blur-3xl pointer-events-none" />

        {!editing ? (
          <div className="relative flex flex-col md:flex-row gap-8 items-center md:items-start">
            <Avatar src={profile?.avatar_url} name={profile?.name || session.name} size="w-36 h-36" text="text-4xl" />
            <div className="flex-1 w-full space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-3xl font-extrabold text-silver">{profile?.name || session.name}</h2>
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-blue-500/10 text-blue-400 border-blue-500/30">
                      <GraduationCap className="w-3.5 h-3.5" /> Estudiante
                    </span>
                    {isTutor && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-emerald-500/10 text-emerald-400 border-emerald-500/30">
                        <BadgeCheck className="w-3.5 h-3.5" /> Tutor verificado
                      </span>
                    )}
                    {promedioRating != null && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-yellow-500/10 text-yellow-400 border-yellow-500/30">
                        <StarRating value={promedioRating} size="w-3 h-3" /> {promedioRating.toFixed(1)}
                      </span>
                    )}
                  </div>
                </div>
                {!profileMissing && (
                  <button
                    type="button"
                    onClick={startEditing}
                    className="btn-glass inline-flex items-center gap-2 text-sm font-semibold px-4 py-2 rounded-xl"
                  >
                    <Pencil className="w-4 h-4" /> Editar perfil
                  </button>
                )}
              </div>

              <p className="text-sm text-ink-muted leading-relaxed max-w-2xl">
                {profile?.bio || 'Aún no agregas una descripción. Cuéntales a tus compañeros qué estudias y qué te gusta aprender.'}
              </p>

              <div className="silver-divider" />

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
                {[
                  { icon: GraduationCap, label: 'Carrera', value: careerName || '—' },
                  { icon: BadgeCheck, label: 'Matrícula', value: profile?.matricula || session.matricula || '—', mono: true },
                  { icon: Mail, label: 'Correo', value: profile?.email || session.email || '—' },
                  { icon: Phone, label: 'Teléfono', value: profile?.telefono || 'Sin registrar' },
                  {
                    icon: CalendarDays,
                    label: 'Miembro desde',
                    value: memberSince
                      ? memberSince.toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
                      : '—',
                  },
                  ...(isTutor
                    ? [
                        {
                          icon: BookOpen,
                          label: 'Materias que imparte',
                          value: approvedRequests.map((r) => r.materia_principal).join(', ') || '—',
                        },
                      ]
                    : []),
                ].map((item) => (
                  <div key={item.label} className="flex items-start gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-lg glass-soft flex items-center justify-center shrink-0">
                      <item.icon className="w-4 h-4 text-blue-400" />
                    </span>
                    <div className="min-w-0">
                      <dt className="text-[11px] uppercase tracking-wider text-ink-muted font-semibold">{item.label}</dt>
                      <dd className={`text-ink font-medium truncate ${item.mono ? 'font-mono' : ''}`}>{item.value}</dd>
                    </div>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSaveProfile} className="relative space-y-6 animate-fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-bold text-ink">Editar perfil</h3>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="text-ink-muted hover:text-ink"
                aria-label="Cancelar edición"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-6">
              <div className="relative group">
                <Avatar src={form.avatar_url} name={form.name || session.name} size="w-32 h-32" />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="absolute inset-[3px] rounded-full bg-black/50 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center text-white text-xs font-semibold transition-opacity"
                >
                  <Camera className="w-6 h-6 mb-1" /> Cambiar
                </button>
              </div>
              <div className="space-y-2 text-center sm:text-left">
                <p className="text-sm text-ink font-semibold">Foto de perfil</p>
                <p className="text-xs text-ink-muted">JPG, PNG o WebP. Se recorta en cuadrado automáticamente.</p>
                <div className="flex flex-wrap gap-2 justify-center sm:justify-start">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-glass inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg"
                  >
                    <Camera className="w-3.5 h-3.5" /> Subir foto
                  </button>
                  {form.avatar_url && (
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, avatar_url: '' }))}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg text-red-400 border border-red-500/30 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Quitar
                    </button>
                  )}
                </div>
                <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFile} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-muted">Nombre completo</span>
                <input
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value.slice(0, 80) }))}
                  className="input-glass w-full rounded-xl px-4 py-3 text-sm"
                  placeholder="Tu nombre"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-muted">Teléfono</span>
                <input
                  value={form.telefono}
                  onChange={(e) => setForm((f) => ({ ...f, telefono: e.target.value.slice(0, 20) }))}
                  className="input-glass w-full rounded-xl px-4 py-3 text-sm"
                  placeholder="Ej. 55 1234 5678"
                  inputMode="tel"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-muted">Correo (no editable)</span>
                <input value={profile?.email || session.email} disabled className="input-glass w-full rounded-xl px-4 py-3 text-sm" />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-muted">Matrícula (no editable)</span>
                <input
                  value={profile?.matricula || session.matricula}
                  disabled
                  className="input-glass w-full rounded-xl px-4 py-3 text-sm font-mono"
                />
              </label>
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-muted">Sobre mí</span>
                <textarea
                  value={form.bio}
                  onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value.slice(0, MAX_BIO) }))}
                  rows={3}
                  className="input-glass w-full rounded-xl px-4 py-3 text-sm resize-none"
                  placeholder="Cuéntales a tus compañeros sobre ti, qué estudias y en qué te gusta ayudar."
                />
                <span className="block text-right text-[11px] text-ink-muted">
                  {form.bio.length}/{MAX_BIO}
                </span>
              </label>
            </div>

            <Feedback type={profileMsg.type}>{profileMsg.text}</Feedback>

            <div className="flex flex-col-reverse sm:flex-row gap-3 sm:justify-end">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="btn-glass text-sm font-semibold px-5 py-2.5 rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-accent inline-flex items-center justify-center gap-2 text-sm font-bold px-6 py-2.5 rounded-xl disabled:opacity-60"
              >
                <Check className="w-4 h-4" /> {saving ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        )}
      </section>

      {!editing && <Feedback type={profileMsg.type}>{profileMsg.text}</Feedback>}
      {profileMissing && (
        <Feedback type="error">Esta cuenta no tiene un perfil editable en la base de datos.</Feedback>
      )}

      {renderStats()}

      <SectionCard
        title="Próximas clases"
        icon={Sparkles}
        action={
          <button
            type="button"
            onClick={() => setSection('agenda')}
            className="text-xs font-semibold text-blue-400 hover:underline"
          >
            Ver agenda completa →
          </button>
        }
      >
        {proximas.length === 0 ? (
          <p className="text-sm text-ink-muted">No tienes clases próximas. ¡Agenda una tutoría desde el inicio!</p>
        ) : (
          <ul className="relative space-y-3 before:absolute before:left-[1.05rem] before:top-2 before:bottom-2 before:w-px before:bg-[var(--glass-border)]">
            {proximas.slice(0, 3).map(renderReservaItem)}
          </ul>
        )}
      </SectionCard>
    </div>
  );

  const renderAgenda = () => {
    const base = agendaTab === 'proximas' ? proximas : historial;
    const lista = agendaRole === 'todas' ? base : base.filter((r) => r.rol === agendaRole);
    return (
      <SectionCard title="Mi agenda" icon={CalendarDays}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
          <div className="relative inline-flex p-1 rounded-xl glass-soft">
            <span
              className="absolute top-1 bottom-1 w-[calc(50%-0.25rem)] rounded-lg btn-accent transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ transform: agendaTab === 'proximas' ? 'translateX(0)' : 'translateX(100%)' }}
            />
            {[
              { id: 'proximas', label: `Próximas (${proximas.length})`, icon: CalendarClock },
              { id: 'historial', label: `Historial (${historial.length})`, icon: History },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setAgendaTab(t.id)}
                className={`relative z-10 inline-flex items-center justify-center gap-1.5 w-40 py-2 text-xs font-bold rounded-lg ${
                  agendaTab === t.id ? 'text-white' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <t.icon className="w-4 h-4" /> {t.label}
              </button>
            ))}
          </div>

          {isTutor && (
            <div className="inline-flex gap-1 text-xs">
              {[
                { id: 'todas', label: 'Todas' },
                { id: 'alumno', label: 'Como alumno' },
                { id: 'tutor', label: 'Como tutor' },
              ].map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setAgendaRole(r.id)}
                  className={`px-3 py-1.5 rounded-lg font-semibold border ${
                    agendaRole === r.id
                      ? 'bg-blue-500/15 text-blue-400 border-blue-500/40'
                      : 'border-transparent text-ink-muted hover:text-ink'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {lista.length === 0 ? (
          <div className="text-center py-12 animate-fade-in">
            <div className="silver-ring w-16 h-16 mx-auto mb-4">
              <div className="w-full h-full rounded-full glass-strong flex items-center justify-center">
                {agendaTab === 'proximas' ? (
                  <CalendarClock className="w-7 h-7 text-blue-400" />
                ) : (
                  <History className="w-7 h-7 text-blue-400" />
                )}
              </div>
            </div>
            <p className="text-ink font-semibold">
              {agendaTab === 'proximas' ? 'No tienes clases próximas' : 'Aún no tienes clases pasadas'}
            </p>
            <p className="text-sm text-ink-muted mt-1">
              {agendaTab === 'proximas'
                ? 'Cuando agendes o te reserven una tutoría aparecerá aquí.'
                : 'Tus sesiones terminadas, rechazadas o canceladas se guardan aquí.'}
            </p>
          </div>
        ) : (
          <ul
            key={`${agendaTab}-${agendaRole}`}
            className="relative space-y-3 before:absolute before:left-[1.05rem] before:top-2 before:bottom-2 before:w-px before:bg-[var(--glass-border)]"
          >
            {lista.map(renderReservaItem)}
          </ul>
        )}
      </SectionCard>
    );
  };

  const renderHorario = () => {
    const inicio = inicioDeSemana(new Date(ahora.getTime() + weekOffset * 7 * 86400000));
    const dias = DIAS_SEMANA.map((nombre, i) => {
      const fecha = new Date(inicio);
      fecha.setDate(inicio.getDate() + i);
      const clases = reservas
        .filter((r) => r.fecha && mismoDia(r.fecha, fecha) && ['pendiente', 'confirmada', 'completada'].includes(r.estadoVisible))
        .sort((a, b) => a.fecha - b.fecha);
      const horasOcupadas = new Set(clases.filter((c) => c.rol === 'tutor').map((c) => formatoHora(c.fecha)));
      const libres = (disponibilidad[normalizarDia(nombre)] || [])
        .map((h) => combinarFechaYHora(fecha, h))
        .filter((f) => f && !horasOcupadas.has(formatoHora(f)))
        .sort((a, b) => a - b);
      return { nombre, fecha, clases, libres };
    });
    const fin = dias[6].fecha;
    const rango = `${inicio.getDate()} ${MESES_CORTOS[inicio.getMonth()]} – ${fin.getDate()} ${MESES_CORTOS[fin.getMonth()]} ${fin.getFullYear()}`;
    const totalSemana = dias.reduce((acc, d) => acc + d.clases.length, 0);

    return (
      <SectionCard
        title={isTutor ? 'Horario de tutor' : 'Horario semanal'}
        icon={CalendarClock}
        action={
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w - 1)}
              className="btn-glass p-2 rounded-lg"
              aria-label="Semana anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset(0)}
              className="btn-glass px-3 py-1.5 rounded-lg text-xs font-semibold"
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              className="btn-glass p-2 rounded-lg"
              aria-label="Semana siguiente"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <p className="text-sm font-semibold text-silver">{rango}</p>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-muted">
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> Confirmada</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Pendiente</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Completada</span>
            {isTutor && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full border border-dashed border-slate-400" /> Disponible
              </span>
            )}
          </div>
        </div>

        <div key={weekOffset} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2.5 animate-fade-in">
          {dias.map((d, i) => {
            const hoy = mismoDia(d.fecha, ahora);
            return (
              <div
                key={d.nombre}
                className={`rounded-2xl p-2.5 min-h-[9rem] flex flex-col gap-2 animate-slide-up ${
                  hoy ? 'silver-border shadow-[0_0_24px_-8px_rgba(59,130,246,0.7)]' : 'glass-soft'
                }`}
                style={{ animationDelay: `${i * 40}ms` }}
              >
                <div className="flex items-baseline justify-between">
                  <span className={`text-xs font-bold uppercase tracking-wider ${hoy ? 'text-blue-400' : 'text-ink-muted'}`}>
                    {d.nombre.slice(0, 3)}
                  </span>
                  <span className={`text-lg font-extrabold ${hoy ? 'text-silver' : 'text-ink'}`}>{d.fecha.getDate()}</span>
                </div>

                {d.clases.map((c) => {
                  const color =
                    c.estadoVisible === 'pendiente'
                      ? 'border-amber-500/40 bg-amber-500/10'
                      : c.estadoVisible === 'completada'
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : 'border-blue-500/40 bg-blue-500/15';
                  return (
                    <div key={`${c.rol}-${c.id}`} className={`rounded-xl border px-2 py-1.5 text-left ${color}`}>
                      <p className="text-[11px] font-bold text-ink whitespace-nowrap">{formatoHoraCorta(c.fecha)}</p>
                      <p className="text-[11px] text-ink truncate" title={c.subject_name}>
                        {c.subject_name || c.subject_id}
                      </p>
                      <p className="text-[10px] text-ink-muted truncate">
                        {c.rol === 'tutor' ? `Alumno: ${c.contraparte}` : `Tutor: ${c.contraparte}`}
                      </p>
                    </div>
                  );
                })}

                {isTutor &&
                  d.libres.map((f) => (
                    <div
                      key={f.toISOString()}
                      className="rounded-xl border border-dashed border-slate-500/50 px-2.5 py-1.5 text-[11px] text-ink-muted leading-tight"
                    >
                      <span className="block font-semibold whitespace-nowrap">{formatoHoraCorta(f)}</span>
                      <span className="block text-[10px] opacity-80">Disponible</span>
                    </div>
                  ))}

                {d.clases.length === 0 && (!isTutor || d.libres.length === 0) && (
                  <p className="text-[11px] text-ink-muted opacity-70 mt-auto italic">Sin clases</p>
                )}
              </div>
            );
          })}
        </div>

        <p className="text-xs text-ink-muted mt-5">
          {totalSemana === 0
            ? 'No hay clases programadas esta semana.'
            : `${totalSemana} clase${totalSemana === 1 ? '' : 's'} esta semana.`}
          {isTutor && ' Tus horarios disponibles vienen de las materias que tienes aprobadas como tutor.'}
        </p>
      </SectionCard>
    );
  };

  const renderSeguridad = () => (
    <div className="space-y-6">
      <SectionCard title="Cambiar contraseña" icon={KeyRound}>
        <form onSubmit={handleChangePassword} className="space-y-4 max-w-lg">
          {[
            { key: 'actual', label: 'Contraseña actual', auto: 'current-password' },
            { key: 'nueva', label: 'Nueva contraseña', auto: 'new-password' },
            { key: 'confirmar', label: 'Confirmar nueva contraseña', auto: 'new-password' },
          ].map((f) => (
            <label key={f.key} className="block space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wider text-ink-muted">{f.label}</span>
              <div className="relative">
                <Lock className="w-4 h-4 text-ink-muted absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type={showPwd ? 'text' : 'password'}
                  autoComplete={f.auto}
                  value={pwd[f.key]}
                  onChange={(e) => setPwd((p) => ({ ...p, [f.key]: e.target.value }))}
                  className="input-glass w-full rounded-xl pl-11 pr-11 py-3 text-sm"
                />
                {f.key === 'actual' && (
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                    aria-label={showPwd ? 'Ocultar contraseñas' : 'Mostrar contraseñas'}
                  >
                    {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                )}
              </div>
            </label>
          ))}

          {pwd.nueva && (
            <div className="space-y-2 animate-fade-in">
              <div className="flex gap-1.5">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${
                      i < pwdScore
                        ? pwdScore === 3
                          ? 'bg-emerald-500'
                          : pwdScore === 2
                          ? 'bg-amber-500'
                          : 'bg-red-500'
                        : 'bg-slate-600/40'
                    }`}
                  />
                ))}
              </div>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {pwdChecks.map((c) => (
                  <li
                    key={c.label}
                    className={`flex items-center gap-1.5 text-xs ${c.ok ? 'text-emerald-400' : 'text-ink-muted'}`}
                  >
                    {c.ok ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />} {c.label}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Feedback type={pwdMsg.type}>{pwdMsg.text}</Feedback>

          <button
            type="submit"
            disabled={pwdSaving}
            className="btn-accent inline-flex items-center gap-2 text-sm font-bold px-6 py-3 rounded-xl disabled:opacity-60"
          >
            <ShieldCheck className="w-4 h-4" /> {pwdSaving ? 'Actualizando...' : 'Actualizar contraseña'}
          </button>
        </form>
      </SectionCard>

      <SectionCard title="¿Olvidaste tu contraseña?" icon={Mail}>
        <p className="text-sm text-ink-muted mb-4">
          Te enviaremos un enlace a <strong className="text-ink">{auth.currentUser?.email}</strong> para que crees una
          nueva contraseña.
        </p>
        <button
          type="button"
          onClick={handleResetEmail}
          className="btn-glass inline-flex items-center gap-2 text-sm font-semibold px-5 py-2.5 rounded-xl"
        >
          <Mail className="w-4 h-4" /> Enviar enlace de restablecimiento
        </button>
        <div className="mt-4">
          <Feedback type={resetMsg.type}>{resetMsg.text}</Feedback>
        </div>
      </SectionCard>

      <SectionCard title="Actividad de la cuenta" icon={ShieldCheck}>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="glass-soft rounded-2xl p-4">
            <dt className="text-[11px] uppercase tracking-wider text-ink-muted font-semibold">Último inicio de sesión</dt>
            <dd className="text-ink font-medium mt-1">
              {lastSignIn ? lastSignIn.toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' }) : '—'}
            </dd>
          </div>
          <div className="glass-soft rounded-2xl p-4">
            <dt className="text-[11px] uppercase tracking-wider text-ink-muted font-semibold">Cuenta creada</dt>
            <dd className="text-ink font-medium mt-1">
              {memberSince ? memberSince.toLocaleDateString('es-MX', { dateStyle: 'long' }) : '—'}
            </dd>
          </div>
        </dl>
      </SectionCard>
    </div>
  );

  const renderPreferencias = () => (
    <SectionCard title="Apariencia" icon={Palette}>
      <p className="text-sm text-ink-muted mb-5">Elige cómo quieres ver UniTutor. Tu preferencia se guarda en este dispositivo.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {[
          {
            id: 'dark',
            label: 'Modo oscuro',
            icon: Moon,
            preview: 'bg-gradient-to-br from-[#0b1430] via-[#13224a] to-[#0a1024]',
            card: 'bg-white/10 border-white/20',
          },
          {
            id: 'light',
            label: 'Modo claro',
            icon: Sun,
            preview: 'bg-gradient-to-br from-[#eef3fb] via-[#dfe8f7] to-[#f8fafc]',
            card: 'bg-white/70 border-slate-300/60',
          },
        ].map((opt) => {
          const active = theme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTheme(opt.id)}
              className={`text-left rounded-2xl p-3 lift ${active ? 'silver-border ring-2 ring-blue-500/50' : 'glass-soft'}`}
            >
              <div className={`theme-fixed relative h-28 rounded-xl overflow-hidden ${opt.preview}`}>
                <div className="absolute -top-6 -left-6 w-24 h-24 rounded-full bg-blue-500/40 blur-2xl" />
                <div className={`absolute left-4 top-4 right-10 h-6 rounded-lg border backdrop-blur ${opt.card}`} />
                <div className={`absolute left-4 top-12 w-1/2 h-12 rounded-lg border backdrop-blur ${opt.card}`} />
                <div className={`absolute right-4 top-12 w-1/4 h-12 rounded-lg border backdrop-blur ${opt.card}`} />
              </div>
              <div className="flex items-center justify-between mt-3 px-1">
                <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
                  <opt.icon className="w-4 h-4 text-blue-400" /> {opt.label}
                </span>
                {active && <CheckCircle2 className="w-5 h-5 text-blue-400 animate-scale-in" />}
              </div>
            </button>
          );
        })}
      </div>
    </SectionCard>
  );

  const sections = {
    perfil: renderPerfil,
    agenda: renderAgenda,
    horario: renderHorario,
    seguridad: renderSeguridad,
    preferencias: renderPreferencias,
  };

  return (
    <div className="animate-fade-in">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-2 text-sm text-ink-muted hover:text-blue-400 transition-colors mb-6"
      >
        <ArrowLeft className="w-4 h-4" /> Volver al inicio
      </button>

      <div className="grid grid-cols-1 lg:grid-cols-[16rem_1fr] gap-6 items-start">
        {/* Barra lateral */}
        <aside className="glass-strong rounded-3xl p-4 lg:sticky lg:top-24 animate-slide-up">
          <div className="hidden lg:flex flex-col items-center text-center px-2 pt-3 pb-5">
            <Avatar src={profile?.avatar_url} name={profile?.name || session.name} size="w-20 h-20" text="text-2xl" />
            <p className="mt-3 font-bold text-ink leading-tight">{profile?.name || session.name}</p>
            <p className="text-xs text-ink-muted font-mono">{profile?.matricula || session.matricula}</p>
            <div className="silver-divider w-full mt-5" />
          </div>
          <nav className="flex lg:flex-col gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`group relative flex items-center gap-3 px-4 py-3 rounded-2xl text-sm font-semibold whitespace-nowrap ${
                    active ? 'text-ink' : 'text-ink-muted hover:text-ink hover:bg-[var(--accent-soft)]'
                  }`}
                >
                  {active && (
                    <span className="absolute inset-0 rounded-2xl silver-border bg-blue-500/10 shadow-[0_0_24px_-10px_rgba(59,130,246,0.9)] animate-scale-in" />
                  )}
                  <item.icon className={`relative w-5 h-5 ${active ? 'text-blue-400' : ''}`} />
                  <span className="relative flex-1 text-left">{item.label}</span>
                  {item.count > 0 && (
                    <span className="relative min-w-[1.4rem] h-[1.4rem] px-1.5 rounded-full bg-blue-500/20 text-blue-400 text-[11px] font-bold flex items-center justify-center">
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Contenido */}
        <div key={section} className="min-w-0 animate-fade-in">
          {sections[section]()}
        </div>
      </div>

      {videoBooking && (
        <VideoCallModal
          booking={videoBooking}
          userName={profile?.name || session.name}
          onClose={() => setVideoBooking(null)}
        />
      )}
      {reviewBooking && (
        <ReviewModal booking={reviewBooking} onClose={() => setReviewBooking(null)} />
      )}
    </div>
  );
}
