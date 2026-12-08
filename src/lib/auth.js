// Autenticación con Firebase Auth (email+password) y perfiles en Cloud Firestore.
// Formato real de matrícula: UTOM + 4 dígitos + código de carrera (4 letras)
// Ej: UTOM2024TIID  →  UTOM / 2024 / TIID (Tecnologías de la Información)

import { auth, db } from './firebase';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import { doc, setDoc, getDoc } from 'firebase/firestore';

const INSTITUTION_CODE = 'UTOM';
const LOGIN_ROLE_STORAGE_KEY = 'unitutor_login_role';
// Marca temporal (solo en esta pestaña) para mostrar la pantalla de verificación
// únicamente justo después de registrar una cuenta nueva.
const PENDING_VERIFICATION_STORAGE_KEY = 'unitutor_pending_verification_email';

// Seguridad: el cliente nunca conoce ni crea credenciales de administrador.
// La cuenta admin se crea desde la consola de Firebase y su perfil debe tener role: 'admin'
// (o el custom claim `admin`). El rol SIEMPRE se lee de Firestore, nunca de localStorage.
export const MIN_PASSWORD_LENGTH = 8;

export const CAREER_CODES = {
  it: 'TIID',
  bio: 'BIIO',
  gastro: 'GTRO',
  mkt: 'MERC',
};

const MATRICULA_REGEX = new RegExp(
  `^${INSTITUTION_CODE}(\\d{4})(${Object.values(CAREER_CODES).join('|')})$`
);

function parseMatricula(matricula) {
  const value = (matricula || '').trim().toUpperCase();
  const match = MATRICULA_REGEX.exec(value);
  if (!match) return null;
  const [, digits, careerCode] = match;
  return { value, digits, careerCode };
}

export function validateMatricula(matricula, careerId) {
  const value = (matricula || '').trim();

  if (!value) {
    return 'La matrícula es obligatoria.';
  }

  const parsed = parseMatricula(value);
  if (!parsed) {
    return `La matrícula debe tener el formato ${INSTITUTION_CODE} + 4 dígitos + carrera (TIID, BIIO, GTRO o MERC), ej. ${INSTITUTION_CODE}2024TIID.`;
  }

  if (careerId) {
    const expectedCode = CAREER_CODES[careerId];
    if (expectedCode && parsed.careerCode !== expectedCode) {
      return `El código de carrera de la matrícula (${parsed.careerCode}) no corresponde a la carrera seleccionada.`;
    }
  }

  return null;
}

// Política para contraseñas NUEVAS (registro / cambio): 8+ caracteres con letras y números
export function validatePassword(password) {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    return `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`;
  }
  if (password.length > 128) {
    return 'La contraseña no puede superar 128 caracteres.';
  }
  if (!/[A-Za-zÀ-ÿ]/.test(password) || !/\d/.test(password)) {
    return 'La contraseña debe combinar letras y números.';
  }
  return null;
}

// Al iniciar sesión solo se exige que no esté vacía (cuentas antiguas pueden tener 6 caracteres)
function validateLoginPassword(password) {
  if (!password) return 'La contraseña es obligatoria.';
  if (password.length > 128) return 'Correo o contraseña incorrectas.';
  return null;
}

function getStoredRole() {
  try {
    return localStorage.getItem(LOGIN_ROLE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function setStoredRole(role) {
  try {
    if (role) {
      localStorage.setItem(LOGIN_ROLE_STORAGE_KEY, role);
    } else {
      localStorage.removeItem(LOGIN_ROLE_STORAGE_KEY);
    }
  } catch {
    // Ignorar errores de almacenamiento
  }
}

function getPendingVerificationEmail() {
  try {
    return sessionStorage.getItem(PENDING_VERIFICATION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function setPendingVerificationEmail(email) {
  try {
    if (email) {
      sessionStorage.setItem(PENDING_VERIFICATION_STORAGE_KEY, email.toLowerCase());
    } else {
      sessionStorage.removeItem(PENDING_VERIFICATION_STORAGE_KEY);
    }
  } catch {
    // Ignorar errores de almacenamiento
  }
}

// Solo bloquea si el usuario acaba de registrarse en esta pestaña y aún no confirma su correo
function isFreshRegistrationPending(user) {
  const pendingEmail = getPendingVerificationEmail();
  if (!pendingEmail) return false;
  if (user.emailVerified || (user.email || '').toLowerCase() !== pendingEmail) {
    setPendingVerificationEmail(null);
    return false;
  }
  return true;
}

// El rol efectivo sale del perfil en Firestore (protegido por las reglas).
// Un admin solo entra como admin si eligió el acceso de administrador.
function toSession(profile) {
  const profileRole = profile.role || 'student';
  let resolvedRole = profileRole === 'tutor' ? 'tutor' : 'student';
  if (profileRole === 'admin' && getStoredRole() === 'admin') resolvedRole = 'admin';
  return {
    id: profile.id,
    matricula: profile.matricula || (resolvedRole === 'admin' ? 'ADMIN' : ''),
    name: profile.name || (resolvedRole === 'admin' ? 'Administrador' : 'Estudiante'),
    career: profile.career_id || 'it',
    email: profile.email || '',
    avatar_url: profile.avatar_url || '',
    role: resolvedRole,
  };
}

async function fetchProfile(userId) {
  const docRef = doc(db, 'profiles', userId);
  const docSnap = await getDoc(docRef);

  if (!docSnap.exists()) {
    throw new Error('No se pudo cargar el perfil del usuario.');
  }
  return { id: docSnap.id, ...docSnap.data() };
}

export async function registerUser({ name, matricula, career, email, password }) {
  if (!name || !name.trim()) {
    throw new Error('El nombre completo es obligatorio.');
  }
  if (!career) {
    throw new Error('Selecciona tu carrera.');
  }
  if (!email || !email.trim()) {
    throw new Error('El correo es obligatorio.');
  }

  const matriculaError = validateMatricula(matricula, career);
  if (matriculaError) throw new Error(matriculaError);

  const passwordError = validatePassword(password);
  if (passwordError) throw new Error(passwordError);

  const normalizedMatricula = matricula.trim().toUpperCase();
  const cleanEmail = email.trim();

  // Se marca antes de crear la cuenta porque Firebase inicia sesión automáticamente
  setPendingVerificationEmail(cleanEmail);

  try {
    const userCredential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    const user = userCredential.user;

    const profileData = {
      matricula: normalizedMatricula,
      name: name.trim(),
      career_id: career,
      email: cleanEmail,
      role: 'student',
    };

    await setDoc(doc(db, 'profiles', user.uid), profileData);
    setStoredRole('student');

    // Enviar enlace de verificación y mantener sesión activa en espera
    await sendEmailVerification(user, {
      url: window.location.origin,
    });

    return {
      requiresVerification: true,
      email: cleanEmail,
    };
  } catch (error) {
    setPendingVerificationEmail(null);
    if (error.code === 'auth/email-already-in-use') {
      throw new Error('Ya existe una cuenta registrada con ese correo.');
    }
    if (error.code === 'auth/invalid-email') {
      throw new Error('El formato del correo electrónico no es válido.');
    }
    throw new Error(error.message);
  }
}

export async function loginUser({ email, password }) {
  if (!email || !email.trim()) {
    throw new Error('El correo electrónico es obligatorio.');
  }

  const passwordError = validateLoginPassword(password);
  if (passwordError) throw new Error(passwordError);

  const cleanEmail = email.trim();

  let userCredential;
  try {
    userCredential = await signInWithEmailAndPassword(auth, cleanEmail, password);
  } catch {
    throw new Error('Correo o contraseña incorrectas.');
  }

  const user = userCredential.user;
  setStoredRole('student');
  // Iniciar sesión con correo y contraseña entra directo, sin volver a pedir verificación
  setPendingVerificationEmail(null);

  const profile = await fetchProfile(user.uid);
  return toSession(profile);
}

// Reenvía el correo de verificación usando la sesión que quedó en espera
export async function resendCurrentUserVerification() {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('No hay una sesión pendiente de verificación.');
  }
  await sendEmailVerification(user, {
    url: window.location.origin,
  });
}

// Comprueba si el usuario actual ya confirmó su correo en Gmail
export async function checkCurrentUserVerified() {
  const user = auth.currentUser;
  if (!user) return null;

  await user.reload();
  if (!user.emailVerified) return null;

  setPendingVerificationEmail(null);
  setStoredRole('student');
  const profile = await fetchProfile(user.uid);
  return toSession(profile);
}

export async function loginAdmin({ email, password }) {
  const normalizedEmail = (email || '').trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error('El correo de administrador es obligatorio.');
  }

  const passwordError = validateLoginPassword(password);
  if (passwordError) throw new Error(passwordError);

  setPendingVerificationEmail(null);
  let userCredential;
  try {
    userCredential = await signInWithEmailAndPassword(auth, normalizedEmail, password);
  } catch {
    // Mensaje genérico: no revela si la cuenta existe
    throw new Error('Correo o contraseña de administrador incorrectos.');
  }

  let profile = null;
  try {
    profile = await fetchProfile(userCredential.user.uid);
  } catch {
    profile = null;
  }

  if (!profile || profile.role !== 'admin') {
    setStoredRole(null);
    await signOut(auth);
    throw new Error('Esta cuenta no tiene permisos de administrador.');
  }

  setStoredRole('admin');
  return toSession(profile);
}

async function resolveSessionForUser(user) {
  if (isFreshRegistrationPending(user)) {
    return { requiresVerification: true, email: user.email || '' };
  }
  try {
    const profile = await fetchProfile(user.uid);
    return toSession(profile);
  } catch {
    // Sin perfil válido no hay sesión (nunca se inventa un perfil de admin en el cliente)
    return null;
  }
}

export async function getSession() {
  return new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      unsubscribe();
      resolve(user ? await resolveSessionForUser(user) : null);
    });
  });
}

export function onAuthStateChange(callback) {
  const unsubscribe = onAuthStateChanged(auth, async (user) => {
    callback(user ? await resolveSessionForUser(user) : null);
  });
  return { unsubscribe };
}

export async function logout() {
  setStoredRole(null);
  setPendingVerificationEmail(null);
  await signOut(auth);
}
