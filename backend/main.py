import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
import os
from pathlib import Path
import re
import smtplib
from urllib.parse import quote
from zoneinfo import ZoneInfo

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import firebase_admin
from firebase_admin import auth, credentials, firestore
from pydantic import BaseModel
import stripe

try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent / ".env")
except ImportError:
    pass

BASE_DIR = Path(__file__).resolve().parent
cred_path = BASE_DIR / "serviceAccountKey.json"

if not firebase_admin._apps:
    cred = credentials.Certificate(str(cred_path))
    firebase_admin.initialize_app(cred)

db = firestore.client()

APP_URL = os.getenv("APP_URL", "http://localhost:5173")
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASS = os.getenv("SMTP_PASS", "")
stripe.api_key = os.getenv("STRIPE_SECRET_KEY", "")
TZ_MX = ZoneInfo("America/Mexico_City")

DIAS_MAP = {
    "lunes": 0,
    "martes": 1,
    "miércoles": 2,
    "miercoles": 2,
    "jueves": 3,
    "viernes": 4,
    "sábado": 5,
    "sabado": 5,
    "domingo": 6,
}


def construir_datos_videollamada(booking_id: str, materia: str = "") -> tuple[str, str]:
    """
    Genera un nombre de sala único y seguro para Jitsi Meet vinculado a la reserva.
    """
    slug_materia = re.sub(r"[^a-zA-Z0-9]+", "", materia)[:16] or "Asesoria"
    nombre_sala = f"UniTutor-UTOM-{slug_materia}-{booking_id[:8]}"
    return nombre_sala, f"https://meet.jit.si/{nombre_sala}"


def calcular_proxima_fecha_sesion(fecha_hora_str: str, referencia_iso: str = "") -> datetime | None:
    """
    Convierte strings como 'Lunes - 04:00 PM' en un datetime exacto en zona horaria de México
    a partir de la fecha en que se creó/confirmó la reserva.
    """
    if not fecha_hora_str or "-" not in fecha_hora_str:
        return None

    try:
        dia_raw, hora_raw = [p.strip() for p in fecha_hora_str.split("-", 1)]
        dia_idx = DIAS_MAP.get(dia_raw.lower())
        if dia_idx is None:
            return None

        hora_dt = datetime.strptime(hora_raw.upper(), "%I:%M %p")

        if referencia_iso:
            base_dt = datetime.fromisoformat(referencia_iso.replace("Z", "+00:00")).astimezone(TZ_MX)
        else:
            base_dt = datetime.now(TZ_MX)

        dias_adelante = (dia_idx - base_dt.weekday()) % 7
        objetivo = base_dt.replace(
            hour=hora_dt.hour,
            minute=hora_dt.minute,
            second=0,
            microsecond=0,
        ) + timedelta(days=dias_adelante)

        # Si cayó en el mismo día pero la hora ya había pasado al reservar, pasa a la siguiente semana
        if objetivo <= base_dt:
            objetivo += timedelta(days=7)

        return objetivo
    except Exception:
        return None


def _enviar_correo_smtp(destinatario: str, titulo: str, mensaje: str, ruta_destino: str):
    if not (destinatario and SMTP_USER and SMTP_PASS):
        return

    enlace_directo = f"{APP_URL}{ruta_destino}"
    html_body = f"""
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 540px; margin: 0 auto; background: #0f172a; color: #f8fafc; border-radius: 14px; overflow: hidden; border: 1px solid #1e293b;">
      <div style="background: #1d4ed8; padding: 18px 24px;">
        <h2 style="margin: 0; font-size: 18px; color: #ffffff;">UniTutor · UTOM</h2>
      </div>
      <div style="padding: 24px;">
        <h3 style="margin-top: 0; color: #ffffff; font-size: 17px;">{titulo}</h3>
        <p style="color: #cbd5e1; font-size: 14px; line-height: 1.6;">{mensaje}</p>
        <div style="margin: 26px 0;">
          <a href="{enlace_directo}"
             style="background: #2563eb; color: #ffffff; padding: 12px 22px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block;">
            Abrir en UniTutor
          </a>
        </div>
        <p style="color: #64748b; font-size: 12px; margin-bottom: 0;">
          Enlace directo: <a href="{enlace_directo}" style="color: #60a5fa;">{enlace_directo}</a>
        </p>
      </div>
    </div>
    """

    msg = MIMEMultipart("alternative")
    msg["Subject"] = f"UniTutor: {titulo}"
    msg["From"] = f"UniTutor UTOM <{SMTP_USER}>"
    msg["To"] = destinatario
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
            server.login(SMTP_USER, SMTP_PASS)
            server.sendmail(SMTP_USER, destinatario, msg.as_string())
    except Exception as exc:
        print(f"Error enviando correo a {destinatario}: {exc}")


def notificar_usuario(
    background_tasks: BackgroundTasks | None,
    user_id: str,
    email: str,
    titulo: str,
    mensaje: str,
    tipo: str,
    ruta_destino: str = "/",
):
    if not user_id:
        return

    # 1. Guardar notificación en tiempo real en Firestore (campanita)
    db.collection("notifications").add({
        "user_id": user_id,
        "title": titulo,
        "message": mensaje,
        "type": tipo,
        "route": ruta_destino,
        "read": False,
        "created_at": firestore.SERVER_TIMESTAMP,
    })

    # 2. Enviar correo (en segundo plano si viene de un endpoint, o directo si viene del scheduler)
    if email:
        if background_tasks is not None:
            background_tasks.add_task(
                _enviar_correo_smtp,
                email,
                titulo,
                mensaje,
                ruta_destino,
            )
        else:
            _enviar_correo_smtp(email, titulo, mensaje, ruta_destino)


def revisar_y_enviar_recordatorios():
    """
    Revisa todas las asesorías confirmadas y envía recordatorios:
    - 24 horas antes (ventana entre 1.5h y 24h)
    - 1 hora antes (ventana entre 6min y 60min)
    """
    ahora = datetime.now(TZ_MX)
    confirmadas = db.collection("bookings").where("estado", "==", "confirmada").get()

    for doc in confirmadas:
        data = doc.to_dict()
        fecha_sesion_iso = data.get("fecha_sesion_iso")

        if fecha_sesion_iso:
            try:
                fecha_sesion = datetime.fromisoformat(fecha_sesion_iso).astimezone(TZ_MX)
            except Exception:
                fecha_sesion = calcular_proxima_fecha_sesion(
                    data.get("fecha_hora", ""),
                    data.get("created_at", ""),
                )
        else:
            fecha_sesion = calcular_proxima_fecha_sesion(
                data.get("fecha_hora", ""),
                data.get("created_at", ""),
            )
            if fecha_sesion:
                doc.reference.update({"fecha_sesion_iso": fecha_sesion.isoformat()})

        if not fecha_sesion:
            continue

        segundos_restantes = (fecha_sesion - ahora).total_seconds()
        if segundos_restantes <= 0:
            continue

        horas_restantes = segundos_restantes / 3600.0
        folio = data.get("folio") or f"UNI-{doc.id[:6].upper()}"
        materia = data.get("subject_name") or data.get("subject_id") or "Asesoría"
        horario_txt = data.get("fecha_hora", "")
        _, enlace_meet = construir_datos_videollamada(doc.id, materia)
        enlace_sala = data.get("enlace_videollamada") or enlace_meet

        # 1) Recordatorio 1 día antes (24 horas)
        if 1.5 < horas_restantes <= 24.0 and not data.get("recordatorio_24h_enviado"):
            _disparar_recordatorio_doble(
                doc.reference,
                data,
                campo_flag="recordatorio_24h_enviado",
                titulo=f"Recordatorio: Asesoría mañana ({folio})",
                mensaje=f"Tu asesoría virtual de {materia} está programada para mañana ({horario_txt}). Enlace de sala: {enlace_sala}",
            )

        # 2) Recordatorio 1 hora antes
        if 0.1 < horas_restantes <= 1.0 and not data.get("recordatorio_1h_enviado"):
            _disparar_recordatorio_doble(
                doc.reference,
                data,
                campo_flag="recordatorio_1h_enviado",
                titulo=f"¡Tu asesoría empieza en menos de 1 hora! ({folio})",
                mensaje=f"Prepárate para tu sesión virtual de {materia} hoy ({horario_txt}). Entra aquí: {enlace_sala}",
            )


def _disparar_recordatorio_doble(doc_ref, booking_data: dict, campo_flag: str, titulo: str, mensaje: str):
    doc_ref.update({campo_flag: True})

    estudiante_id = booking_data.get("estudiante_id", "")
    tutor_id = booking_data.get("tutor_id", "")

    for uid in {estudiante_id, tutor_id}:
        if not uid:
            continue
        prof_snap = db.collection("profiles").document(uid).get()
        prof_data = prof_snap.to_dict() if prof_snap.exists else {}
        notificar_usuario(
            background_tasks=None,
            user_id=uid,
            email=prof_data.get("email", ""),
            titulo=titulo,
            mensaje=mensaje,
            tipo="booking_reminder",
            ruta_destino="/?view=asesorias",
        )


async def _loop_recordatorios():
    while True:
        try:
            await asyncio.to_thread(revisar_y_enviar_recordatorios)
        except Exception as exc:
            print(f"Error en ciclo de recordatorios: {exc}")
        await asyncio.sleep(120)


@asynccontextmanager
async def lifespan(app: FastAPI):
    task = asyncio.create_task(_loop_recordatorios())
    yield
    task.cancel()


app = FastAPI(title="UniTutor API", version="1.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://unitutor-3a6af.web.app",
        "https://unitutor-3a6af.firebaseapp.com",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def verificar_token(authorization: str = Header(...)):
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Formato de token inválido")
    token = authorization.split("Bearer ")[1]
    try:
        return auth.verify_id_token(token)
    except Exception:
        raise HTTPException(status_code=401, detail="Token inválido o expirado")


# ==========================================
# ESQUEMAS PYDANTIC
# ==========================================

class GestionSolicitudSchema(BaseModel):
    solicitud_id: str
    estado: str


class NotificarSolicitudAdminSchema(BaseModel):
    solicitud_id: str
    materia_principal: str


class CrearBookingSchema(BaseModel):
    tutor_id: str
    subject_id: str
    subject_name: str = ""
    fecha_hora: str
    modalidad: str = "Virtual"
    tarifa_tutor: float = 0.0


class GestionarBookingSchema(BaseModel):
    booking_id: str
    estado: str


class CheckoutRequest(BaseModel):
    booking_id: str
    materia: str
    tutor_nombre: str
    estudiante_email: str
    monto_tutor: float
    comision_plataforma: float
    monto_total: float
    modo: str = "stripe"  # "stripe" o "simulated"


class AsistenciaRequest(BaseModel):
    booking_id: str
    rol: str  # "tutor" o "estudiante"


class EvidenciaRequest(BaseModel):
    booking_id: str
    tipo_evidencia: str  # "sesion_completada" o "inasistencia_estudiante"
    captura_base64: str
    notas: str = ""


class LiberarPagoRequest(BaseModel):
    booking_id: str


class CrearResenaSchema(BaseModel):
    booking_id: str
    estrellas: int
    comentario: str = ""


# ==========================================
# ENDPOINTS GENERALES Y DE TUTORES
# ==========================================

@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "project": "unitutor-3a6af",
        "stripe_configured": bool(stripe.api_key),
    }


@app.post("/api/solicitudes/notificar-admin")
def notificar_nueva_solicitud_admin(
    payload: NotificarSolicitudAdminSchema,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    est_snap = db.collection("profiles").document(user["uid"]).get()
    est_data = est_snap.to_dict() if est_snap.exists else {}
    estudiante_nombre = est_data.get("name") or user.get("email") or "Un estudiante"

    admins_snaps = db.collection("profiles").where("role", "==", "admin").get()
    notificados = set()

    for admin_doc in admins_snaps:
        admin_data = admin_doc.to_dict()
        admin_uid = admin_doc.id
        notificados.add(admin_uid)
        notificar_usuario(
            background_tasks=background_tasks,
            user_id=admin_uid,
            email=admin_data.get("email", "admin@utom.edu.mx"),
            titulo="Nueva solicitud para ser tutor",
            mensaje=f"{estudiante_nombre} envió una solicitud para impartir {payload.materia_principal}.",
            tipo="solicitud_new",
            ruta_destino="/",
        )

    if not notificados:
        try:
            admin_auth = auth.get_user_by_email("admin@utom.edu.mx")
            notificar_usuario(
                background_tasks=background_tasks,
                user_id=admin_auth.uid,
                email="admin@utom.edu.mx",
                titulo="Nueva solicitud para ser tutor",
                mensaje=f"{estudiante_nombre} envió una solicitud para impartir {payload.materia_principal}.",
                tipo="solicitud_new",
                ruta_destino="/",
            )
        except Exception as exc:
            print(f"No se encontró usuario admin@utom.edu.mx: {exc}")

    return {"ok": True}


@app.post("/api/admin/solicitudes")
def gestionar_solicitud(
    payload: GestionSolicitudSchema,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    if payload.estado not in ("aprobado", "rechazado", "pendiente"):
        raise HTTPException(status_code=400, detail="Estado no válido")

    admin_snap = db.collection("profiles").document(user["uid"]).get()
    es_admin_correo = user.get("email") == "admin@utom.edu.mx"
    es_admin_rol = admin_snap.exists and admin_snap.to_dict().get("role") == "admin"

    if not (es_admin_correo or es_admin_rol):
        raise HTTPException(status_code=403, detail="Acceso denegado: solo administradores")

    sol_ref = db.collection("solicitudes_tutor").document(payload.solicitud_id)
    sol_snap = sol_ref.get()
    if not sol_snap.exists:
        raise HTTPException(status_code=404, detail="Solicitud no encontrada")

    sol_data = sol_snap.to_dict()
    estudiante_id = sol_data["estudiante_id"]

    profile_ref = db.collection("profiles").document(estudiante_id)
    profile_snap = profile_ref.get()
    profile_data = profile_snap.to_dict() if profile_snap.exists else {}

    nombre_tutor = profile_data.get("name") or sol_data.get("estudiante_nombre") or "Estudiante Tutor"
    materia = sol_data.get("materia_principal", "")
    calificacion = float(sol_data.get("calificacion_materia") or 9.5)
    descripcion = sol_data.get("descripcion") or "Tutor académico par en UTOM."
    tarifa_hora = float(sol_data.get("tarifa_hora") or 80.0)

    dias_disp = sol_data.get("dias_disponibles") or ["Lunes", "Miércoles", "Viernes"]
    horas_disp = sol_data.get("horarios_disponibles") or [
        sol_data.get("disponibilidad_horaria") or "04:00 PM"
    ]

    avatar_url = profile_data.get("photoURL") or (
        f"https://ui-avatars.com/api/?name={quote(nombre_tutor)}&background=0D8ABC&color=fff"
    )

    otras_aprobadas = (
        db.collection("solicitudes_tutor")
        .where("estudiante_id", "==", estudiante_id)
        .where("estado", "==", "aprobado")
        .get()
    )
    tiene_otras_materias_aprobadas = any(
        doc.id != payload.solicitud_id for doc in otras_aprobadas
    )

    @firestore.transactional
    def ejecutar_cambio(transaction):
        transaction.update(sol_ref, {
            "estado": payload.estado,
            "revisado_en": datetime.now(timezone.utc).isoformat(),
        })

        tutor_ref = db.collection("tutors").document(estudiante_id)

        if payload.estado == "aprobado":
            if profile_snap.exists:
                transaction.update(profile_ref, {"role": "tutor"})

            transaction.set(
                tutor_ref,
                {
                    "uid": estudiante_id,
                    "name": nombre_tutor,
                    "age": profile_data.get("age", 20),
                    "rating": calificacion,
                    "reviews": 1,
                    "image": avatar_url,
                    "description": descripcion,
                    "tarifa_hora": tarifa_hora,
                    "subjects": firestore.ArrayUnion([materia]) if materia else [],
                    "days": firestore.ArrayUnion(dias_disp),
                    "hours": firestore.ArrayUnion(horas_disp),
                    "modalidad": "Virtual",
                    "matricula": profile_data.get("matricula") or sol_data.get("estudiante_matricula", ""),
                    "activo": True,
                },
                merge=True,
            )
        else:
            if profile_snap.exists and profile_data.get("role") == "tutor" and not tiene_otras_materias_aprobadas:
                transaction.update(profile_ref, {"role": "student"})

    ejecutar_cambio(db.transaction())

    if payload.estado in ("aprobado", "rechazado"):
        es_aprobado = payload.estado == "aprobado"
        correo_destino = profile_data.get("email") or sol_data.get("email", "")
        notificar_usuario(
            background_tasks=background_tasks,
            user_id=estudiante_id,
            email=correo_destino,
            titulo="¡Tu solicitud de tutor fue aprobada!" if es_aprobado else "Actualización en tu solicitud de tutor",
            mensaje=(
                f"Felicidades {nombre_tutor}, ya eres tutor par oficial en UniTutor para la materia {materia}."
                if es_aprobado
                else f"Tu postulación como tutor para {materia} fue rechazada por la administración."
            ),
            tipo="tutor_approved" if es_aprobado else "tutor_rejected",
            ruta_destino="/?view=tutor-panel" if es_aprobado else "/",
        )

    return {
        "ok": True,
        "estudiante_id": estudiante_id,
        "estado": payload.estado,
    }


# ==========================================
# ENDPOINTS DE ASESORÍAS (BOOKINGS)
# ==========================================

@app.post("/api/bookings")
def crear_booking(
    payload: CrearBookingSchema,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    estudiante_id = user["uid"]

    if payload.modalidad.strip().lower() != "virtual":
        raise HTTPException(
            status_code=400,
            detail="Solo se permiten asesorías en modalidad Virtual.",
        )

    tutor_doc = db.collection("tutors").document(payload.tutor_id).get()
    if tutor_doc.exists:
        tutor_data = tutor_doc.to_dict()
        tutor_uid = tutor_data.get("uid") or payload.tutor_id
        tarifa_base = float(payload.tarifa_tutor or tutor_data.get("tarifa_hora", 80.0))
    else:
        tutor_uid = payload.tutor_id
        tarifa_base = float(payload.tarifa_tutor or 80.0)

    if estudiante_id == tutor_uid:
        raise HTTPException(
            status_code=400,
            detail="No puedes agendar una asesoría contigo mismo",
        )

    choques = (
        db.collection("bookings")
        .where("tutor_id", "==", tutor_uid)
        .where("fecha_hora", "==", payload.fecha_hora)
        .where("estado", "in", ["pendiente", "confirmada"])
        .get()
    )
    if len(choques) > 0:
        raise HTTPException(status_code=409, detail="Ese horario ya está ocupado")

    est_snap = db.collection("profiles").document(estudiante_id).get()
    est_data = est_snap.to_dict() if est_snap.exists else {}
    estudiante_nombre = est_data.get("name") or user.get("email") or "Estudiante UTOM"
    estudiante_matricula = est_data.get("matricula", "")
    materia_nombre = payload.subject_name.strip() or payload.subject_id

    comision = round(tarifa_base * 0.10, 2)
    total_mxn = round(tarifa_base + comision, 2)
    estado_pago_inicial = "gratuito" if tarifa_base <= 0 else "pendiente_pago"

    ahora_iso = datetime.now(timezone.utc).isoformat()
    proxima_sesion = calcular_proxima_fecha_sesion(payload.fecha_hora, ahora_iso)

    _, ref = db.collection("bookings").add({
        "estudiante_id": estudiante_id,
        "estudiante_nombre": estudiante_nombre,
        "estudiante_matricula": estudiante_matricula,
        "tutor_id": tutor_uid,
        "subject_id": payload.subject_id,
        "subject_name": materia_nombre,
        "fecha_hora": payload.fecha_hora,
        "fecha_sesion_iso": proxima_sesion.isoformat() if proxima_sesion else "",
        "modalidad": "Virtual",
        "estado": "pendiente",
        "estado_pago": estado_pago_inicial,
        "monto_tutor": tarifa_base,
        "comision_plataforma": comision,
        "monto_total": total_mxn,
        "tutor_entro_sala": False,
        "estudiante_entro_sala": False,
        "recordatorio_24h_enviado": False,
        "recordatorio_1h_enviado": False,
        "created_at": ahora_iso,
    })

    folio = f"UNI-{ref.id[:6].upper()}"
    ref.update({"folio": folio})

    # Si es gratuita, notificamos al tutor de inmediato; si es de pago, se notifica al completar el checkout
    if estado_pago_inicial == "gratuito":
        tutor_profile_snap = db.collection("profiles").document(tutor_uid).get()
        tutor_profile = tutor_profile_snap.to_dict() if tutor_profile_snap.exists else {}
        notificar_usuario(
            background_tasks=background_tasks,
            user_id=tutor_uid,
            email=tutor_profile.get("email", ""),
            titulo=f"Nueva asesoría solicitada ({folio})",
            mensaje=f"{estudiante_nombre} agendó una asesoría contigo de {materia_nombre} ({payload.fecha_hora}).",
            tipo="booking_new",
            ruta_destino="/?view=asesorias",
        )

    return {
        "ok": True,
        "booking_id": ref.id,
        "folio": folio,
        "estado_pago": estado_pago_inicial,
        "monto_tutor": tarifa_base,
        "comision_plataforma": comision,
        "monto_total": total_mxn,
    }


@app.post("/api/bookings/gestionar")
def gestionar_booking(
    payload: GestionarBookingSchema,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    if payload.estado not in ("confirmada", "rechazada"):
        raise HTTPException(status_code=400, detail="Estado no válido. Usa 'confirmada' o 'rechazada'.")

    booking_ref = db.collection("bookings").document(payload.booking_id)
    booking_snap = booking_ref.get()
    if not booking_snap.exists:
        raise HTTPException(status_code=404, detail="La solicitud de asesoría no existe.")

    booking_data = booking_snap.to_dict()
    if booking_data.get("tutor_id") != user["uid"]:
        raise HTTPException(
            status_code=403,
            detail="No tienes permiso para responder esta asesoría.",
        )

    ahora_iso = datetime.now(timezone.utc).isoformat()
    proxima_sesion = calcular_proxima_fecha_sesion(booking_data.get("fecha_hora", ""), ahora_iso)
    materia = booking_data.get("subject_name") or booking_data.get("subject_id") or "la materia"
    nombre_sala, enlace_meet = construir_datos_videollamada(payload.booking_id, materia)

    update_fields = {
        "estado": payload.estado,
        "respondido_en": ahora_iso,
    }
    if payload.estado == "confirmada":
        if proxima_sesion:
            update_fields["fecha_sesion_iso"] = proxima_sesion.isoformat()
        update_fields["sala_videollamada"] = nombre_sala
        update_fields["enlace_videollamada"] = enlace_meet
    elif payload.estado == "rechazada" and booking_data.get("estado_pago") == "retenido_garantia":
        # Si el tutor rechaza una cita ya pagada, el dinero retenido se reembolsa al estudiante
        update_fields["estado_pago"] = "reembolsado"

    booking_ref.update(update_fields)

    estudiante_id = booking_data.get("estudiante_id", "")
    if estudiante_id:
        est_snap = db.collection("profiles").document(estudiante_id).get()
        est_data = est_snap.to_dict() if est_snap.exists else {}
        folio = booking_data.get("folio") or f"UNI-{payload.booking_id[:6].upper()}"
        es_confirmada = payload.estado == "confirmada"

        notificar_usuario(
            background_tasks=background_tasks,
            user_id=estudiante_id,
            email=est_data.get("email", ""),
            titulo=f"Asesoría confirmada ({folio})" if es_confirmada else f"Asesoría rechazada ({folio})",
            mensaje=(
                f"Tu solicitud de asesoría de {materia} ha sido confirmada por el tutor. Sala virtual: {enlace_meet}"
                if es_confirmada
                else f"Tu solicitud de asesoría de {materia} ha sido rechazada por el tutor. Si realizaste un pago en garantía, ha sido reembolsado."
            ),
            tipo="booking_status",
            ruta_destino="/?view=asesorias",
        )

    return {
        "ok": True,
        "booking_id": payload.booking_id,
        "estado": payload.estado,
        "sala_videollamada": nombre_sala if payload.estado == "confirmada" else "",
        "enlace_videollamada": enlace_meet if payload.estado == "confirmada" else "",
    }


# ==========================================
# PASARELA DE PAGOS EN GARANTÍA (ESCROW) Y EVIDENCIA
# ==========================================

@app.post("/api/payments/create-checkout")
def crear_checkout_escrow(
    data: CheckoutRequest,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    booking_ref = db.collection("bookings").document(data.booking_id)
    booking_snap = booking_ref.get()
    if not booking_snap.exists:
        raise HTTPException(status_code=404, detail="Reserva no encontrada")

    booking_data = booking_snap.to_dict()
    if booking_data.get("estudiante_id") != user["uid"]:
        raise HTTPException(status_code=403, detail="No autorizado para pagar esta reserva")

    # Modo simulado interno o respaldo si no hay clave de Stripe
    if data.modo == "simulated" or not stripe.api_key:
        folio_pago = f"ESCROW-{int(datetime.now(timezone.utc).timestamp())}"
        booking_ref.update({
            "estado_pago": "retenido_garantia",
            "referencia_pago": folio_pago,
            "monto_tutor": data.monto_tutor,
            "comision_plataforma": data.comision_plataforma,
            "monto_total": data.monto_total,
            "pagado_at": datetime.now(timezone.utc).isoformat(),
        })

        tutor_uid = booking_data.get("tutor_id", "")
        tutor_snap = db.collection("profiles").document(tutor_uid).get()
        tutor_prof = tutor_snap.to_dict() if tutor_snap.exists else {}
        notificar_usuario(
            background_tasks=background_tasks,
            user_id=tutor_uid,
            email=tutor_prof.get("email", ""),
            titulo=f"Nueva asesoría pagada en garantía ({booking_data.get('folio', '')})",
            mensaje=f"{booking_data.get('estudiante_nombre', 'Un estudiante')} pagó ${data.monto_total:.2f} MXN en garantía para {data.materia} ({booking_data.get('fecha_hora', '')}).",
            tipo="booking_new",
            ruta_destino="/?view=asesorias",
        )

        return {"status": "retenido_garantia", "folio": folio_pago}

    # Modo Stripe Checkout (Entorno de pruebas)
    try:
        session = stripe.checkout.Session.create(
            payment_method_types=["card"],
            customer_email=data.estudiante_email or user.get("email"),
            line_items=[
                {
                    "price_data": {
                        "currency": "mxn",
                        "product_data": {
                            "name": f"Asesoría UniTutor: {data.materia}",
                            "description": f"Tutor: {data.tutor_nombre} · Pago protegido en garantía hasta finalizar la sesión",
                        },
                        "unit_amount": int(round(data.monto_total * 100)),
                    },
                    "quantity": 1,
                }
            ],
            mode="payment",
            success_url=f"{APP_URL}/?payment_status=success&booking_id={data.booking_id}&session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{APP_URL}/?payment_status=cancelled&booking_id={data.booking_id}",
            metadata={
                "booking_id": data.booking_id,
                "monto_tutor": str(data.monto_tutor),
            },
        )
        booking_ref.update({
            "stripe_session_id": session.id,
            "monto_tutor": data.monto_tutor,
            "comision_plataforma": data.comision_plataforma,
            "monto_total": data.monto_total,
        })
        return {"checkout_url": session.url, "session_id": session.id}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Error al crear sesión de Stripe: {str(exc)}")


@app.get("/api/payments/verify-stripe")
def verificar_pago_stripe(
    booking_id: str,
    session_id: str,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    if not stripe.api_key:
        raise HTTPException(status_code=400, detail="STRIPE_SECRET_KEY no configurada en el servidor")

    booking_ref = db.collection("bookings").document(booking_id)
    booking_snap = booking_ref.get()
    if not booking_snap.exists:
        raise HTTPException(status_code=404, detail="Reserva no encontrada")

    booking_data = booking_snap.to_dict()
    try:
        session = stripe.checkout.Session.retrieve(session_id)
        if session.payment_status == "paid":
            ya_estaba_pagado = booking_data.get("estado_pago") == "retenido_garantia"
            booking_ref.update({
                "estado_pago": "retenido_garantia",
                "referencia_pago": session.payment_intent or session.id,
                "pagado_at": datetime.now(timezone.utc).isoformat(),
            })

            if not ya_estaba_pagado:
                tutor_uid = booking_data.get("tutor_id", "")
                tutor_snap = db.collection("profiles").document(tutor_uid).get()
                tutor_prof = tutor_snap.to_dict() if tutor_snap.exists else {}
                notificar_usuario(
                    background_tasks=background_tasks,
                    user_id=tutor_uid,
                    email=tutor_prof.get("email", ""),
                    titulo=f"Nueva asesoría pagada en garantía ({booking_data.get('folio', '')})",
                    mensaje=f"{booking_data.get('estudiante_nombre', 'Un estudiante')} completó el pago en garantía para {booking_data.get('subject_name', 'la materia')} ({booking_data.get('fecha_hora', '')}).",
                    tipo="booking_new",
                    ruta_destino="/?view=asesorias",
                )

            return {"status": "retenido_garantia", "referencia": session.id}
        return {"status": session.payment_status}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/bookings/asistencia")
def registrar_asistencia_sala(
    data: AsistenciaRequest,
    user: dict = Depends(verificar_token),
):
    booking_ref = db.collection("bookings").document(data.booking_id)
    doc = booking_ref.get()
    if not doc.exists:
        raise HTTPException(status_code=404, detail="Reserva no encontrada")

    booking = doc.to_dict()
    if user["uid"] not in (booking.get("tutor_id"), booking.get("estudiante_id")):
        raise HTTPException(status_code=403, detail="No perteneces a esta asesoría")

    ahora = datetime.now(timezone.utc).isoformat()
    es_tutor = data.rol == "tutor" or user["uid"] == booking.get("tutor_id")
    campo_tiempo = "asistencia_tutor_at" if es_tutor else "asistencia_estudiante_at"
    campo_flag = "tutor_entro_sala" if es_tutor else "estudiante_entro_sala"

    update_data = {campo_flag: True}
    if not booking.get(campo_tiempo):
        update_data[campo_tiempo] = ahora

    booking_ref.update(update_data)
    return {"ok": True, "rol": "tutor" if es_tutor else "estudiante", "timestamp": ahora}


@app.post("/api/bookings/evidencia")
def subir_evidencia_sesion(
    data: EvidenciaRequest,
    user: dict = Depends(verificar_token),
):
    if data.tipo_evidencia not in ("sesion_completada", "inasistencia_estudiante"):
        raise HTTPException(status_code=400, detail="Tipo de evidencia no válido")

    booking_ref = db.collection("bookings").document(data.booking_id)
    doc = booking_ref.get()
    if not doc.exists:
        raise HTTPException(status_code=404, detail="Reserva no encontrada")

    booking = doc.to_dict()
    if booking.get("tutor_id") != user["uid"]:
        raise HTTPException(status_code=403, detail="Solo el tutor puede adjuntar evidencia de cierre")

    booking_ref.update({
        "evidencia_captura": data.captura_base64,
        "evidencia_tipo": data.tipo_evidencia,
        "evidencia_notas": data.notas.strip(),
        "evidencia_subida_at": datetime.now(timezone.utc).isoformat(),
    })
    return {"ok": True, "mensaje": "Evidencia guardada correctamente"}


@app.post("/api/bookings/liberar-pago")
def liberar_pago_tutor(
    data: LiberarPagoRequest,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    booking_ref = db.collection("bookings").document(data.booking_id)
    doc = booking_ref.get()
    if not doc.exists:
        raise HTTPException(status_code=404, detail="Reserva no encontrada")

    booking = doc.to_dict()
    if booking.get("tutor_id") != user["uid"]:
        raise HTTPException(status_code=403, detail="No tienes permiso para liberar este pago")

    if booking.get("estado_pago") != "retenido_garantia":
        raise HTTPException(status_code=400, detail="El pago no se encuentra retenido en garantía")

    # Validar que ya haya llegado la hora de término de la sesión (inicio + 60 min)
    fecha_sesion_iso = booking.get("fecha_sesion_iso")
    if fecha_sesion_iso:
        try:
            inicio_sesion = datetime.fromisoformat(fecha_sesion_iso).astimezone(TZ_MX)
            fin_sesion = inicio_sesion + timedelta(hours=1)
            if datetime.now(TZ_MX) < fin_sesion:
                raise HTTPException(
                    status_code=400,
                    detail="El pago retenido solo puede liberarse al finalizar la hora de terminación de la asesoría.",
                )
        except HTTPException:
            raise
        except Exception:
            pass

    tiene_evidencia = bool(booking.get("evidencia_captura"))
    asistencia_ambos = bool(booking.get("tutor_entro_sala") and booking.get("estudiante_entro_sala"))

    if not tiene_evidencia and not asistencia_ambos:
        raise HTTPException(
            status_code=400,
            detail="Debes adjuntar evidencia de la sesión o de inasistencia del alumno antes de liberar el cobro.",
        )

    es_no_show = booking.get("evidencia_tipo") == "inasistencia_estudiante"
    nuevo_estado = "inasistencia_alumno" if es_no_show else "completada"
    monto_tutor = float(booking.get("monto_tutor", 0))

    booking_ref.update({
        "estado": nuevo_estado,
        "estado_pago": "liberado_tutor",
        "pago_liberado_at": datetime.now(timezone.utc).isoformat(),
    })

    estudiante_id = booking.get("estudiante_id", "")
    if estudiante_id:
        est_snap = db.collection("profiles").document(estudiante_id).get()
        est_data = est_snap.to_dict() if est_snap.exists else {}
        folio = booking.get("folio") or f"UNI-{data.booking_id[:6].upper()}"
        notificar_usuario(
            background_tasks=background_tasks,
            user_id=estudiante_id,
            email=est_data.get("email", ""),
            titulo=f"Asesoría finalizada y pago liberado ({folio})",
            mensaje=(
                f"Se registró inasistencia con evidencia en tu asesoría {folio}, por lo que el pago en garantía fue liberado al tutor."
                if es_no_show
                else f"Tu asesoría {folio} concluyó con éxito y el pago en garantía ha sido liberado al tutor."
            ),
            tipo="payment_released",
            ruta_destino="/?view=asesorias",
        )

    return {
        "ok": True,
        "estado": nuevo_estado,
        "estado_pago": "liberado_tutor",
        "monto_liberado": monto_tutor,
    }


@app.get("/api/tutors/{tutor_id}/wallet")
def obtener_wallet_tutor(
    tutor_id: str,
    user: dict = Depends(verificar_token),
):
    if user["uid"] != tutor_id:
        raise HTTPException(status_code=403, detail="No autorizado para consultar este saldo")

    docs = db.collection("bookings").where("tutor_id", "==", tutor_id).get()
    retenido = 0.0
    disponible = 0.0
    sesiones_liquidadas = 0

    for d in docs:
        b = d.to_dict()
        monto = float(b.get("monto_tutor", 0))
        estado_pago = b.get("estado_pago")
        if estado_pago == "retenido_garantia":
            retenido += monto
        elif estado_pago == "liberado_tutor":
            disponible += monto
            sesiones_liquidadas += 1

    return {
        "saldo_retenido": round(retenido, 2),
        "saldo_disponible": round(disponible, 2),
        "sesiones_liquidadas": sesiones_liquidadas,
    }


# Duración estimada de una asesoría: la reseña se habilita al terminar la sesión
DURACION_SESION_MIN = 60
MAX_COMENTARIO_RESENA = 500


def _obtener_fecha_sesion(booking_data: dict) -> datetime | None:
    fecha_iso = booking_data.get("fecha_sesion_iso")
    if fecha_iso:
        try:
            fecha = datetime.fromisoformat(fecha_iso.replace("Z", "+00:00"))
            if fecha.tzinfo is None:
                fecha = fecha.replace(tzinfo=TZ_MX)
            return fecha
        except ValueError:
            pass
    return calcular_proxima_fecha_sesion(
        booking_data.get("fecha_hora", ""),
        booking_data.get("respondido_en") or booking_data.get("created_at", ""),
    )


@app.post("/api/reviews")
def crear_resena(
    payload: CrearResenaSchema,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    if payload.estrellas < 1 or payload.estrellas > 5:
        raise HTTPException(status_code=400, detail="La calificación debe ser de 1 a 5 estrellas.")

    comentario = payload.comentario.strip()
    if len(comentario) > MAX_COMENTARIO_RESENA:
        raise HTTPException(
            status_code=400,
            detail=f"El comentario no puede superar {MAX_COMENTARIO_RESENA} caracteres.",
        )

    booking_ref = db.collection("bookings").document(payload.booking_id)
    booking_snap = booking_ref.get()
    if not booking_snap.exists:
        raise HTTPException(status_code=404, detail="La asesoría no existe.")

    booking_data = booking_snap.to_dict()
    if booking_data.get("estudiante_id") != user["uid"]:
        raise HTTPException(status_code=403, detail="Solo el alumno de la asesoría puede calificarla.")

    if booking_data.get("estado") not in ("confirmada", "aceptada", "completada"):
        raise HTTPException(status_code=400, detail="Solo puedes calificar asesorías aceptadas por el tutor.")

    fecha_sesion = _obtener_fecha_sesion(booking_data)
    ahora = datetime.now(timezone.utc)
    if fecha_sesion and ahora < fecha_sesion + timedelta(minutes=DURACION_SESION_MIN):
        raise HTTPException(status_code=400, detail="Podrás calificar al tutor cuando termine la sesión.")

    tutor_uid = booking_data.get("tutor_id", "")
    est_snap = db.collection("profiles").document(user["uid"]).get()
    est_data = est_snap.to_dict() if est_snap.exists else {}
    estudiante_nombre = (
        booking_data.get("estudiante_nombre") or est_data.get("name") or "Estudiante UTOM"
    )
    materia = booking_data.get("subject_name") or booking_data.get("subject_id") or ""
    ahora_iso = ahora.isoformat()

    review_ref = db.collection("reviews").document(payload.booking_id)
    rating_ref = db.collection("tutor_ratings").document(tutor_uid)

    @firestore.transactional
    def guardar(transaction):
        if review_ref.get(transaction=transaction).exists:
            raise HTTPException(status_code=409, detail="Ya calificaste esta asesoría.")

        rating_snap = rating_ref.get(transaction=transaction)
        rating_data = rating_snap.to_dict() if rating_snap.exists else {}
        total_estrellas = int(rating_data.get("total_estrellas", 0)) + payload.estrellas
        total_resenas = int(rating_data.get("total_resenas", 0)) + 1

        transaction.set(review_ref, {
            "booking_id": payload.booking_id,
            "tutor_id": tutor_uid,
            "estudiante_id": user["uid"],
            "estudiante_nombre": estudiante_nombre,
            "subject_name": materia,
            "estrellas": payload.estrellas,
            "comentario": comentario,
            "created_at": ahora_iso,
        })
        transaction.set(rating_ref, {
            "tutor_id": tutor_uid,
            "total_estrellas": total_estrellas,
            "total_resenas": total_resenas,
            "promedio": round(total_estrellas / total_resenas, 2),
            "actualizado_en": ahora_iso,
        })
        transaction.update(booking_ref, {
            "resena_enviada": True,
            "resena_estrellas": payload.estrellas,
        })
        return total_estrellas / total_resenas

    promedio = guardar(db.transaction())

    tutor_snap = db.collection("profiles").document(tutor_uid).get()
    tutor_data = tutor_snap.to_dict() if tutor_snap.exists else {}
    notificar_usuario(
        background_tasks=background_tasks,
        user_id=tutor_uid,
        email=tutor_data.get("email", ""),
        titulo=f"Nueva reseña: {payload.estrellas} estrella{'s' if payload.estrellas != 1 else ''}",
        mensaje=(
            f"{estudiante_nombre} calificó tu asesoría de {materia} con {payload.estrellas}/5."
            + (f' Comentario: "{comentario}"' if comentario else "")
        ),
        tipo="review_new",
        ruta_destino="/?view=asesorias",
    )

    return {"ok": True, "booking_id": payload.booking_id, "promedio": round(promedio, 2)}
