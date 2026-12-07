import {
  addDoc,
  collection,
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { sesionFinalizada } from './dateUtils';

export const MAX_COMENTARIO_RESENA = 500;
const ESTADOS_CALIFICABLES = ['confirmada', 'aceptada', 'completada'];

/**
 * Guarda la reseña de una asesoría directo en Firestore (modo Firebase Hosting, sin backend).
 * En una sola transacción:
 *  - crea reviews/{bookingId} (el id de la reserva garantiza una reseña por asesoría),
 *  - recalcula tutor_ratings/{tutorId} (total de estrellas, total de reseñas y promedio),
 *  - marca la reserva con resena_enviada / resena_estrellas.
 * Después notifica al tutor. Devuelve el nuevo promedio del tutor.
 */
export async function enviarResenaFirestore({ booking, estrellas, comentario = '', estudianteNombre = '' }) {
  const user = auth.currentUser;
  if (!user) throw new Error('Inicia sesión para calificar la asesoría.');

  const valor = Number(estrellas);
  if (!Number.isInteger(valor) || valor < 1 || valor > 5) {
    throw new Error('La calificación debe ser de 1 a 5 estrellas.');
  }

  const texto = comentario.trim();
  if (texto.length > MAX_COMENTARIO_RESENA) {
    throw new Error(`El comentario no puede superar ${MAX_COMENTARIO_RESENA} caracteres.`);
  }

  const bookingRef = doc(db, 'bookings', booking.id);
  const reviewRef = doc(db, 'reviews', booking.id);

  const resultado = await runTransaction(db, async (tx) => {
    const bookingSnap = await tx.get(bookingRef);
    if (!bookingSnap.exists()) throw new Error('La asesoría no existe.');
    const data = bookingSnap.data();

    const esAlumno = data.estudiante_id === user.uid || data.student_id === user.uid;
    if (!esAlumno) throw new Error('Solo el alumno de la asesoría puede calificarla.');
    if (!ESTADOS_CALIFICABLES.includes(data.estado)) {
      throw new Error('Solo puedes calificar asesorías aceptadas por el tutor.');
    }
    if (data.resena_enviada) throw new Error('Ya calificaste esta asesoría.');
    if (!sesionFinalizada({ id: booking.id, ...data })) {
      throw new Error('Podrás calificar al tutor cuando termine la sesión.');
    }

    const tutorId = data.tutor_id;
    const ratingRef = doc(db, 'tutor_ratings', tutorId);
    const [reviewSnap, ratingSnap] = await Promise.all([tx.get(reviewRef), tx.get(ratingRef)]);
    if (reviewSnap.exists()) throw new Error('Ya calificaste esta asesoría.');

    const previo = ratingSnap.exists() ? ratingSnap.data() : {};
    const totalEstrellas = Number(previo.total_estrellas || 0) + valor;
    const totalResenas = Number(previo.total_resenas || 0) + 1;
    const promedio = Math.round((totalEstrellas / totalResenas) * 100) / 100;
    const ahoraIso = new Date().toISOString();

    tx.set(reviewRef, {
      booking_id: booking.id,
      tutor_id: tutorId,
      estudiante_id: user.uid,
      estudiante_nombre:
        data.estudiante_nombre || data.student_name || estudianteNombre || 'Estudiante UTOM',
      subject_name: data.subject_name || data.subject_id || '',
      estrellas: valor,
      comentario: texto,
      created_at: ahoraIso,
    });
    tx.set(ratingRef, {
      tutor_id: tutorId,
      total_estrellas: totalEstrellas,
      total_resenas: totalResenas,
      promedio,
      actualizado_en: ahoraIso,
      ultima_resena: booking.id,
    });
    tx.update(bookingRef, { resena_enviada: true, resena_estrellas: valor });

    return {
      tutorId,
      promedio,
      materia: data.subject_name || data.subject_id || '',
      nombre: data.estudiante_nombre || data.student_name || estudianteNombre || 'Un estudiante',
    };
  });

  // La reseña ya quedó guardada; si la notificación falla no se revierte.
  try {
    await addDoc(collection(db, 'notifications'), {
      user_id: resultado.tutorId,
      title: `Nueva reseña: ${valor} estrella${valor !== 1 ? 's' : ''}`,
      message:
        `${resultado.nombre} calificó tu asesoría${resultado.materia ? ` de ${resultado.materia}` : ''} con ${valor}/5.` +
        (texto ? ` Comentario: "${texto}"` : ''),
      type: 'review_new',
      route: '/?view=asesorias',
      read: false,
      created_at: serverTimestamp(),
      booking_id: booking.id,
    });
  } catch {
    // Sin acción: la notificación es secundaria.
  }

  return resultado.promedio;
}
