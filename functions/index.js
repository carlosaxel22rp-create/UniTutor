const {
  onDocumentUpdated,
  onDocumentCreated,
} = require("firebase-functions/v2/firestore");
const {onCall, HttpsError} = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const {FieldValue} = require("firebase-admin/firestore");
const nodemailer = require("nodemailer");

admin.initializeApp();
const db = admin.firestore();

const APP_URL = process.env.APP_URL || "http://localhost:5173";

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

/**
 * Escapa texto para insertarlo en HTML (evita inyección en correos).
 * @param {*} value Texto a escapar.
 * @return {string} Texto seguro para HTML.
 */
function escapeHtml(value) {
  return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
}

const RUTA_INTERNA = /^\/(\?[A-Za-z0-9=&_-]*)?$/;

/**
 * Helper centralizado: crea notificación en Firestore y envía correo.
 */
async function notificarUsuario({
  userId,
  email,
  titulo,
  mensaje,
  tipo,
  rutaDestino = "/",
}) {
  if (!userId) return;
  if (!RUTA_INTERNA.test(rutaDestino || "")) rutaDestino = "/";

  // 1. Guardar en colección 'notifications' para la campanita
  await db.collection("notifications").add({
    user_id: userId,
    title: titulo,
    message: mensaje,
    type: tipo,
    route: rutaDestino,
    read: false,
    created_at: FieldValue.serverTimestamp(),
  });

  // 2. Enviar correo electrónico con deep link
  if (email && process.env.SMTP_USER && process.env.SMTP_PASS) {
    const link = escapeHtml(`${APP_URL}${rutaDestino}`);
    const tituloSeguro = String(titulo ?? "")
        .replace(/[\r\n]+/g, " ")
        .slice(0, 150);
    const tituloHtml = escapeHtml(tituloSeguro);
    const mensajeHtml = escapeHtml(String(mensaje ?? "").slice(0, 1000));
    const htmlBody = [
      "<div style=\"font-family:'Segoe UI',Arial,sans-serif;",
      "max-width:540px;margin:0 auto;background:#0f172a;",
      "color:#f8fafc;border-radius:14px;overflow:hidden;",
      "border:1px solid #1e293b;\">",
      "<div style=\"background:#1d4ed8;padding:18px 24px;\">",
      "<h2 style=\"margin:0;font-size:18px;color:#fff;\">",
      "UniTutor · UTOM</h2></div>",
      "<div style=\"padding:24px;\">",
      `<h3 style="margin-top:0;color:#fff;font-size:17px;">${tituloHtml}</h3>`,
      "<p style=\"color:#cbd5e1;font-size:14px;line-height:1.6;\">",
      `${mensajeHtml}</p>`,
      "<div style=\"margin:26px 0;\">",
      `<a href="${link}" style="background:#2563eb;color:#fff;`,
      "padding:12px 22px;text-decoration:none;border-radius:8px;",
      "font-weight:600;font-size:14px;display:inline-block;\">",
      "Abrir en UniTutor</a></div>",
      "<p style=\"color:#64748b;font-size:12px;margin-bottom:0;\">",
      `Enlace directo: <a href="${link}" style="color:#60a5fa;">`,
      `${link}</a></p></div></div>`,
    ].join("");

    try {
      await transporter.sendMail({
        from: `"UniTutor UTOM" <${process.env.SMTP_USER}>`,
        to: email,
        subject: `UniTutor: ${tituloSeguro}`,
        html: htmlBody,
      });
    } catch (error) {
      console.error("Error enviando correo de notificación:", error);
    }
  }
}

/**
 * TRIGGER 1: Sincronización al aprobar/rechazar solicitud de tutor.
 */
exports.onSolicitudTutorUpdated = onDocumentUpdated(
    "solicitudes_tutor/{solicitudId}",
    async (event) => {
      const antes = event.data.before.data();
      const despues = event.data.after.data();
      const solicitudId = event.params.solicitudId;

      if (antes.estado === despues.estado) return null;

      const estudianteId = despues.estudiante_id;
      const profileRef = db.collection("profiles").doc(estudianteId);
      const tutorRef = db.collection("tutors").doc(estudianteId);

      const profileSnap = await profileRef.get();
      const profileData = profileSnap.exists ? profileSnap.data() : {};

      await db.runTransaction(async (tx) => {
        if (despues.estado === "aprobado") {
          if (profileSnap.exists) {
            tx.update(profileRef, {role: "tutor"});
          }

          tx.set(
              tutorRef,
              {
                uid: estudianteId,
                name:
                  profileData.name ||
                  despues.estudiante_nombre ||
                  "Tutor UTOM",
                matricula:
                  profileData.matricula ||
                  despues.estudiante_matricula ||
                  "",
                rating: Number(despues.calificacion_materia || 9.5),
                subjects: FieldValue.arrayUnion(
                    despues.materia_principal,
                ),
                days: FieldValue.arrayUnion(
                    ...(despues.dias_disponibles || ["Lunes", "Miércoles"]),
                ),
                hours: FieldValue.arrayUnion(
                    ...(despues.horarios_disponibles || ["04:00 PM"]),
                ),
                modalidad: "Virtual",
                activo: true,
                updated_at: FieldValue.serverTimestamp(),
              },
              {merge: true},
          );
        }

        const auditRef = db.collection("bitacora_auditoria").doc();
        tx.set(auditRef, {
          evento: "TRIGGER_SOLICITUD_TUTOR",
          solicitud_id: solicitudId,
          estudiante_id: estudianteId,
          materia: despues.materia_principal,
          estado_anterior: antes.estado,
          estado_nuevo: despues.estado,
          fecha_ejecucion: FieldValue.serverTimestamp(),
        });
      });

      if (["aprobado", "rechazado"].includes(despues.estado)) {
        const esAprobado = despues.estado === "aprobado";
        const materia = despues.materia_principal;
        const msg = esAprobado ?
          `Ya eres tutor oficial en UniTutor para ${materia}.` :
          `Tu postulación para ${materia} fue rechazada.`;

        await notificarUsuario({
          userId: estudianteId,
          email: profileData.email || despues.email,
          titulo: esAprobado ?
            "¡Tu solicitud de tutor fue aprobada!" :
            "Actualización en tu solicitud de tutor",
          mensaje: msg,
          tipo: esAprobado ? "tutor_approved" : "tutor_rejected",
          rutaDestino: esAprobado ? "/?view=tutor-panel" : "/",
        });
      }

      return {ok: true};
    },
);

/**
 * TRIGGER 2: Folio, auditoría y notificación al agendar asesoría.
 */
exports.onBookingCreated = onDocumentCreated(
    "bookings/{bookingId}",
    async (event) => {
      const snap = event.data;
      if (!snap) return null;

      const booking = snap.data();
      const bookingId = event.params.bookingId;
      const folio = `UNI-${bookingId.slice(0, 6).toUpperCase()}`;
      const materia = booking.subject_name || booking.subject_id || "General";

      await snap.ref.update({
        folio,
        validado_por_trigger: true,
        audit_timestamp: FieldValue.serverTimestamp(),
      });

      await db.collection("bitacora_auditoria").add({
        evento: "TRIGGER_NUEVA_ASESORIA",
        booking_id: bookingId,
        folio,
        estudiante_id: booking.estudiante_id || "sin_id",
        tutor_id: booking.tutor_id || "sin_id",
        materia,
        fecha_hora: booking.fecha_hora || "Pendiente",
        fecha_ejecucion: FieldValue.serverTimestamp(),
      });

      if (booking.tutor_id) {
        const tutorSnap = await db
            .collection("profiles")
            .doc(booking.tutor_id)
            .get();
        const tutorProfile = tutorSnap.exists ? tutorSnap.data() : {};
        const horario = booking.fecha_hora || "por confirmar";

        await notificarUsuario({
          userId: booking.tutor_id,
          email: tutorProfile.email,
          titulo: `Nueva asesoría solicitada (${folio})`,
          mensaje: `Tienes una asesoría en ${materia} (${horario}).`,
          tipo: "booking_new",
          rutaDestino: "/?view=asesorias",
        });
      }

      return {folio};
    },
);

/**
 * PROCEDIMIENTO ALMACENADO: responderAsesoriaSP
 */
exports.responderAsesoriaSP = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated",
        "Debes iniciar sesión para ejecutar este procedimiento.",
    );
  }

  const {bookingId, nuevoEstado} = request.data || {};
  if (!bookingId || !["confirmada", "rechazada"].includes(nuevoEstado)) {
    throw new HttpsError(
        "invalid-argument",
        "Parámetros inválidos (bookingId o nuevoEstado).",
    );
  }

  const callerUid = request.auth.uid;
  const bookingRef = db.collection("bookings").doc(bookingId);

  const resTx = await db.runTransaction(async (tx) => {
    const bookingSnap = await tx.get(bookingRef);
    if (!bookingSnap.exists) {
      throw new HttpsError("not-found", "La asesoría no existe.");
    }

    const bookingData = bookingSnap.data();

    if (bookingData.tutor_id !== callerUid) {
      throw new HttpsError(
          "permission-denied",
          "No tienes autorización sobre esta asesoría.",
      );
    }

    if (bookingData.estado !== "pendiente") {
      throw new HttpsError(
          "failed-precondition",
          "Esta asesoría ya fue respondida previamente.",
      );
    }

    tx.update(bookingRef, {
      estado: nuevoEstado,
      respondido_en: FieldValue.serverTimestamp(),
    });

    if (nuevoEstado === "confirmada") {
      const tutorRef = db.collection("tutors").doc(callerUid);
      tx.set(
          tutorRef,
          {
            asesorias_confirmadas: FieldValue.increment(1),
          },
          {merge: true},
      );
    }

    const auditRef = db.collection("bitacora_auditoria").doc();
    tx.set(auditRef, {
      evento: "SP_RESPONDER_ASESORIA",
      booking_id: bookingId,
      tutor_id: callerUid,
      resultado: nuevoEstado,
      fecha_ejecucion: FieldValue.serverTimestamp(),
    });

    const folioDefault = `UNI-${bookingId.slice(0, 6).toUpperCase()}`;
    return {
      ok: true,
      bookingId,
      estado: nuevoEstado,
      estudianteId: bookingData.estudiante_id,
      folio: bookingData.folio || folioDefault,
      materia: bookingData.subject_name || bookingData.subject_id || "General",
      mensaje: `Asesoría ${nuevoEstado} mediante procedimiento almacenado.`,
    };
  });

  if (resTx.estudianteId) {
    const estSnap = await db
        .collection("profiles")
        .doc(resTx.estudianteId)
        .get();
    const estData = estSnap.exists ? estSnap.data() : {};
    const esConfirmada = nuevoEstado === "confirmada";

    await notificarUsuario({
      userId: resTx.estudianteId,
      email: estData.email,
      titulo: esConfirmada ?
        `Asesoría confirmada (${resTx.folio})` :
        `Asesoría rechazada (${resTx.folio})`,
      mensaje: `Tu asesoría de ${resTx.materia} fue ${nuevoEstado}.`,
      tipo: "booking_status",
      rutaDestino: "/?view=asesorias",
    });
  }

  return {
    ok: resTx.ok,
    bookingId: resTx.bookingId,
    estado: resTx.estado,
    mensaje: resTx.mensaje,
  };
});
