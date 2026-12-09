import asyncio
import base64
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
import html
import io
import logging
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
import numpy as np
from PIL import Image
from pydantic import BaseModel, Field
import stripe
import tensorflow as tf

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

# Cargar modelo CNN entrenado para auditoría de evidencias de videollamada
MODELO_EVIDENCIA_PATH = BASE_DIR / "modelo_evidencia_unitutor.keras"
MODELO_EVIDENCIA_CNN = (
    tf.keras.models.load_model(str(MODELO_EVIDENCIA_PATH))
    if MODELO_EVIDENCIA_PATH.exists()
    else None
)

APP_URL = os.getenv("APP_URL", "http://localhost:5173")
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASS = os.getenv("SMTP_PASS", "")
stripe.api_key = os.getenv("STRIPE_SECRET_KEY", "")
TZ_MX = ZoneInfo("America/Mexico_City")
logger = logging.getLogger("unitutor")

# Correo institucional del administrador (solo cuenta si Firebase lo marca como verificado)
ADMIN_EMAIL = os.getenv("ADMIN_EMAIL", "admin@utom.edu.mx").lower()
# Pagos simulados: SOLO cuando no hay Stripe configurado (desarrollo). Con Stripe nunca se permiten.
ALLOW_SIMULATED_PAYMENTS = (
    not stripe.api_key
    and os.getenv("ALLOW_SIMULATED_PAYMENTS", "true").strip().lower() not in ("0", "false", "no")
)

# Límites de la plataforma
TARIFA_MAX_MXN = 150.0
COMISION_PLATAFORMA = 0.10
MAX_EVIDENCIA_CHARS = 900_000
EVIDENCIA_REGEX = re.compile(r"^data:image/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$")
RUTA_INTERNA_REGEX = re.compile(r"^/(\?[A-Za-z0-9=&_-]*)?$")
ESTADOS_ACTIVOS = ("pendiente", "confirmada", "aceptada")


def booking_slot_id(tutor_id: str, fecha_sesion_iso: str, fecha_hora: str) -> str:
    """Misma fórmula que src/lib/bookingSlots.js y firestore.rules (slotKeyFor)."""
    clave = fecha_sesion_iso or fecha_hora or ""
    return f"{tutor_id}__{re.sub(r'[^A-Za-z0-9]', '_', clave)}"


def es_admin(user: dict) -> bool:
    """Admin por custom claim, por correo institucional verificado o por rol en su perfil."""
    if user.get("admin") is True:
        return True
    if user.get("email_verified") and (user.get("email") or "").lower() == ADMIN_EMAIL:
        return True
    snap = db.collection("profiles").document(user["uid"]).get()
    return snap.exists and (snap.to_dict() or {}).get("role") == "admin"


def calcular_montos(tarifa: float) -> tuple[float, float, float]:
    tarifa = max(0.0, min(float(tarifa or 0), TARIFA_MAX_MXN))
    comision = round(tarifa * COMISION_PLATAFORMA, 2) if tarifa > 0 else 0.0
    return tarifa, comision, round(tarifa + comision, 2)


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

    if not RUTA_INTERNA_REGEX.match(ruta_destino or ""):
        ruta_destino = "/"
    enlace_directo = html.escape(f"{APP_URL}{ruta_destino}", quote=True)
    titulo_seguro = re.sub(r"[\r\n]+", " ", str(titulo))[:150]
    titulo_html = html.escape(titulo_seguro)
    mensaje_html = html.escape(str(mensaje)[:1000])
    html_body = f"""
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 540px; margin: 0 auto; background: #0f172a; color: #f8fafc; border-radius: 14px; overflow: hidden; border: 1px solid #1e293b;">
      <div style="background: #1d4ed8; padding: 18px 24px;">
        <h2 style="margin: 0; font-size: 18px; color: #ffffff;">UniTutor · UTOM</h2>
      </div>
      <div style="padding: 24px;">
        <h3 style="margin-top: 0; color: #ffffff; font-size: 17px;">{titulo_html}</h3>
        <p style="color: #cbd5e1; font-size: 14px; line-height: 1.6;">{mensaje_html}</p>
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
    msg["Subject"] = f"UniTutor: {titulo_seguro}"
    msg["From"] = f"UniTutor UTOM <{SMTP_USER}>"
    msg["To"] = destinatario
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
            server.login(SMTP_USER, SMTP_PASS)
            server.sendmail(SMTP_USER, destinatario, msg.as_string())
    except Exception:
        logger.exception("Error enviando correo de notificación")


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
    if not RUTA_INTERNA_REGEX.match(ruta_destino or ""):
        ruta_destino = "/"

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
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


def verificar_token(authorization: str = Header(...)):
    if not authorization.startswith("Bearer ") or len(authorization) > 4096:
        raise HTTPException(status_code=401, detail="Formato de token inválido")
    token = authorization[len("Bearer "):].strip()
    try:
        # check_revoked: rechaza tokens de sesiones cerradas o cuentas deshabilitadas
        return auth.verify_id_token(token, check_revoked=True)
    except Exception:
        raise HTTPException(status_code=401, detail="Token inválido o expirado")


# ==========================================
# ESQUEMAS PYDANTIC
# ==========================================

DOC_ID = r"^[A-Za-z0-9_-]{1,128}$"


class GestionSolicitudSchema(BaseModel):
    solicitud_id: str = Field(pattern=DOC_ID)
    estado: str = Field(max_length=20)


class NotificarSolicitudAdminSchema(BaseModel):
    solicitud_id: str = Field(pattern=DOC_ID)
    materia_principal: str = Field(default="", max_length=120)  # se ignora: se usa la de Firestore


class CrearBookingSchema(BaseModel):
    tutor_id: str = Field(pattern=DOC_ID)
    subject_id: str = Field(min_length=1, max_length=200)
    subject_name: str = Field(default="", max_length=200)
    fecha_hora: str = Field(min_length=1, max_length=100)
    modalidad: str = Field(default="Virtual", max_length=20)
    tarifa_tutor: float = 0.0  # se ignora: la tarifa se calcula en el servidor


class GestionarBookingSchema(BaseModel):
    booking_id: str = Field(pattern=DOC_ID)
    estado: str = Field(max_length=20)


class CheckoutRequest(BaseModel):
    # Los montos que envía el cliente se ignoran: se toman de la reserva guardada en el servidor
    booking_id: str = Field(pattern=DOC_ID)
    materia: str = Field(default="", max_length=200)
    tutor_nombre: str = Field(default="", max_length=120)
    estudiante_email: str = Field(default="", max_length=254)
    monto_tutor: float = 0.0
    comision_plataforma: float = 0.0
    monto_total: float = 0.0
    modo: str = Field(default="stripe", max_length=20)


class AsistenciaRequest(BaseModel):
    booking_id: str = Field(pattern=DOC_ID)
    rol: str = Field(default="", max_length=20)  # se ignora: el rol se deduce del uid


class EvidenciaRequest(BaseModel):
    booking_id: str = Field(pattern=DOC_ID)
    tipo_evidencia: str = Field(max_length=40)  # "sesion_completada" o "inasistencia_estudiante"
    captura_base64: str = Field(max_length=MAX_EVIDENCIA_CHARS)
    notas: str = Field(default="", max_length=1000)


class LiberarPagoRequest(BaseModel):
    booking_id: str = Field(pattern=DOC_ID)


class CrearResenaSchema(BaseModel):
    booking_id: str = Field(pattern=DOC_ID)
    estrellas: int
    comentario: str = Field(default="", max_length=2000)


# ==========================================
# ENDPOINTS GENERALES Y DE TUTORES
# ==========================================

@app.get("/api/health")
def health_check():
    return {"status": "ok"}


@app.post("/api/solicitudes/notificar-admin")
def notificar_nueva_solicitud_admin(
    payload: NotificarSolicitudAdminSchema,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    # Solo el dueño de una solicitud pendiente puede avisar, y una sola vez (evita spam)
    sol_ref = db.collection("solicitudes_tutor").document(payload.solicitud_id)
    sol_snap = sol_ref.get()
    if not sol_snap.exists:
        raise HTTPException(status_code=404, detail="Solicitud no encontrada")
    sol_data = sol_snap.to_dict() or {}
    if sol_data.get("estudiante_id") != user["uid"]:
        raise HTTPException(status_code=403, detail="No autorizado")
    if sol_data.get("estado") != "pendiente" or sol_data.get("admin_notificado"):
        return {"ok": True}
    sol_ref.update({"admin_notificado": True})
    materia_principal = str(sol_data.get("materia_principal", ""))[:120]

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
            mensaje=f"{estudiante_nombre} envió una solicitud para impartir {materia_principal}.",
            tipo="solicitud_new",
            ruta_destino="/",
        )

    if not notificados:
        try:
            admin_auth = auth.get_user_by_email(ADMIN_EMAIL)
            notificar_usuario(
                background_tasks=background_tasks,
                user_id=admin_auth.uid,
                email=ADMIN_EMAIL,
                titulo="Nueva solicitud para ser tutor",
                mensaje=f"{estudiante_nombre} envió una solicitud para impartir {materia_principal}.",
                tipo="solicitud_new",
                ruta_destino="/",
            )
        except Exception:
            logger.warning("No se encontró la cuenta del administrador para notificar")

    return {"ok": True}


@app.post("/api/admin/solicitudes")
def gestionar_solicitud(
    payload: GestionSolicitudSchema,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    if payload.estado not in ("aprobado", "rechazado", "pendiente"):
        raise HTTPException(status_code=400, detail="Estado no válido")

    if not es_admin(user):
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
    tutor_data = tutor_doc.to_dict() if tutor_doc.exists else {}
    tutor_uid = tutor_data.get("uid") or payload.tutor_id

    if estudiante_id == tutor_uid:
        raise HTTPException(
            status_code=400,
            detail="No puedes agendar una asesoría contigo mismo",
        )

    # El tutor debe estar aprobado por la administración
    tutor_profile_snap = db.collection("profiles").document(tutor_uid).get()
    tutor_profile = tutor_profile_snap.to_dict() if tutor_profile_snap.exists else {}
    if tutor_profile.get("role") != "tutor" or tutor_data.get("activo") is False:
        raise HTTPException(status_code=400, detail="El tutor seleccionado no está disponible.")

    # La tarifa SIEMPRE se toma del servidor (solicitud aprobada de esa materia o ficha del tutor)
    materia_buscada = (payload.subject_name or payload.subject_id).strip().lower()
    tarifa_base = None
    for sol in (
        db.collection("solicitudes_tutor")
        .where("estudiante_id", "==", tutor_uid)
        .where("estado", "==", "aprobado")
        .get()
    ):
        sol_data = sol.to_dict() or {}
        if str(sol_data.get("materia_principal", "")).strip().lower() == materia_buscada:
            tarifa_base = float(sol_data.get("tarifa_hora") or 0)
            break
    if tarifa_base is None:
        tarifa_base = float(tutor_data.get("tarifa_hora", 80.0) or 0)
    tarifa_base, comision, total_mxn = calcular_montos(tarifa_base)

    choques = (
        db.collection("bookings")
        .where("tutor_id", "==", tutor_uid)
        .where("fecha_hora", "==", payload.fecha_hora)
        .where("estado", "in", list(ESTADOS_ACTIVOS))
        .get()
    )
    if len(choques) > 0:
        raise HTTPException(status_code=409, detail="Ese horario ya está ocupado")

    est_snap = db.collection("profiles").document(estudiante_id).get()
    est_data = est_snap.to_dict() if est_snap.exists else {}
    estudiante_nombre = est_data.get("name") or user.get("email") or "Estudiante UTOM"
    estudiante_matricula = est_data.get("matricula", "")
    materia_nombre = payload.subject_name.strip() or payload.subject_id

    estado_pago_inicial = "gratuito" if tarifa_base <= 0 else "pendiente_pago"

    ahora_iso = datetime.now(timezone.utc).isoformat()
    proxima_sesion = calcular_proxima_fecha_sesion(payload.fecha_hora, ahora_iso)

    ref = db.collection("bookings").document()
    fecha_sesion_iso = proxima_sesion.isoformat() if proxima_sesion else ""
    slot_ref = db.collection("booking_slots").document(
        booking_slot_id(tutor_uid, fecha_sesion_iso, payload.fecha_hora)
    )
    slot_snap = slot_ref.get()
    if slot_snap.exists:
        anterior = (slot_snap.to_dict() or {}).get("booking_id", "")
        anterior_snap = db.collection("bookings").document(anterior).get() if anterior else None
        if anterior_snap and anterior_snap.exists and (
            (anterior_snap.to_dict() or {}).get("estado") in ESTADOS_ACTIVOS
        ):
            raise HTTPException(status_code=409, detail="Ese horario ya está ocupado")

    batch = db.batch()
    batch.set(slot_ref, {"tutor_id": tutor_uid, "booking_id": ref.id})
    batch.set(ref, {
        "estudiante_id": estudiante_id,
        "estudiante_nombre": estudiante_nombre,
        "estudiante_matricula": estudiante_matricula,
        "tutor_id": tutor_uid,
        "subject_id": payload.subject_id,
        "subject_name": materia_nombre,
        "fecha_hora": payload.fecha_hora,
        "fecha_sesion_iso": fecha_sesion_iso,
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
        "folio": f"UNI-{ref.id[:6].upper()}",
    })
    batch.commit()

    folio = f"UNI-{ref.id[:6].upper()}"

    # Si es gratuita, notificamos al tutor de inmediato; si es de pago, se notifica al completar el checkout
    if estado_pago_inicial == "gratuito":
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
    # Solo se responde una vez y mientras está pendiente
    if booking_data.get("estado") != "pendiente":
        raise HTTPException(status_code=409, detail="Esta asesoría ya fue respondida.")
    if payload.estado == "confirmada" and booking_data.get("estado_pago") not in ("gratuito", "retenido_garantia"):
        raise HTTPException(status_code=400, detail="La asesoría aún no tiene el pago en garantía.")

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
    if payload.estado == "rechazada":
        db.collection("booking_slots").document(
            booking_slot_id(
                booking_data.get("tutor_id", ""),
                booking_data.get("fecha_sesion_iso", ""),
                booking_data.get("fecha_hora", ""),
            )
        ).delete()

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

    # Solo se paga una vez una reserva pendiente de pago (evita reiniciar pagos ya liberados)
    if booking_data.get("estado_pago") != "pendiente_pago" or booking_data.get("estado") != "pendiente":
        raise HTTPException(status_code=409, detail="Esta reserva no tiene un pago pendiente.")

    # Montos calculados en el servidor; nunca los que manda el navegador
    monto_tutor, comision, monto_total = calcular_montos(booking_data.get("monto_tutor", 0))
    if monto_total <= 0:
        raise HTTPException(status_code=400, detail="Esta reserva no requiere pago.")
    materia = booking_data.get("subject_name") or booking_data.get("subject_id") or "Asesoría"

    if not stripe.api_key:
        if not ALLOW_SIMULATED_PAYMENTS:
            raise HTTPException(status_code=503, detail="Pasarela de pago no disponible.")
        folio_pago = f"ESCROW-{int(datetime.now(timezone.utc).timestamp())}"
        booking_ref.update({
            "estado_pago": "retenido_garantia",
            "referencia_pago": folio_pago,
            "pago_simulado": True,
            "monto_tutor": monto_tutor,
            "comision_plataforma": comision,
            "monto_total": monto_total,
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
            mensaje=f"{booking_data.get('estudiante_nombre', 'Un estudiante')} pagó ${monto_total:.2f} MXN en garantía para {materia} ({booking_data.get('fecha_hora', '')}).",
            tipo="booking_new",
            ruta_destino="/?view=asesorias",
        )

        return {"status": "retenido_garantia", "folio": folio_pago}

    # Modo Stripe Checkout (Entorno de pruebas)
    try:
        session = stripe.checkout.Session.create(
            payment_method_types=["card"],
            customer_email=user.get("email") or None,
            line_items=[
                {
                    "price_data": {
                        "currency": "mxn",
                        "product_data": {
                            "name": f"Asesoría UniTutor: {materia}"[:250],
                            "description": "Pago protegido en garantía hasta finalizar la sesión",
                        },
                        "unit_amount": int(round(monto_total * 100)),
                    },
                    "quantity": 1,
                }
            ],
            mode="payment",
            success_url=f"{APP_URL}/?payment_status=success&booking_id={data.booking_id}&session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{APP_URL}/?payment_status=cancelled&booking_id={data.booking_id}",
            client_reference_id=user["uid"],
            metadata={
                "booking_id": data.booking_id,
                "estudiante_id": user["uid"],
                "monto_tutor": str(monto_tutor),
            },
        )
        booking_ref.update({
            "stripe_session_id": session.id,
            "monto_tutor": monto_tutor,
            "comision_plataforma": comision,
            "monto_total": monto_total,
        })
        return {"checkout_url": session.url, "session_id": session.id}
    except Exception:
        logger.exception("Error al crear la sesión de Stripe")
        raise HTTPException(status_code=502, detail="No se pudo iniciar el pago. Intenta de nuevo.")


@app.get("/api/payments/verify-stripe")
def verificar_pago_stripe(
    booking_id: str,
    session_id: str,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verificar_token),
):
    if not stripe.api_key:
        raise HTTPException(status_code=503, detail="Pasarela de pago no disponible.")
    if not re.match(DOC_ID, booking_id) or not re.match(r"^cs_[A-Za-z0-9_]{1,250}$", session_id):
        raise HTTPException(status_code=400, detail="Parámetros inválidos")

    booking_ref = db.collection("bookings").document(booking_id)
    booking_snap = booking_ref.get()
    if not booking_snap.exists:
        raise HTTPException(status_code=404, detail="Reserva no encontrada")

    booking_data = booking_snap.to_dict()
    if booking_data.get("estudiante_id") != user["uid"]:
        raise HTTPException(status_code=403, detail="No autorizado")
    # La sesión debe ser exactamente la que se creó para esta reserva
    if booking_data.get("stripe_session_id") != session_id:
        raise HTTPException(status_code=400, detail="La sesión de pago no corresponde a esta reserva.")
    try:
        session = stripe.checkout.Session.retrieve(session_id)
    except Exception:
        logger.exception("Error consultando la sesión de Stripe")
        raise HTTPException(status_code=502, detail="No se pudo verificar el pago.")

    _, _, monto_esperado = calcular_montos(booking_data.get("monto_tutor", 0))
    metadata = session.metadata or {}
    if (
        metadata.get("booking_id") != booking_id
        or session.currency != "mxn"
        or int(session.amount_total or 0) != int(round(monto_esperado * 100))
    ):
        raise HTTPException(status_code=400, detail="El pago no coincide con la reserva.")

    try:
        if session.payment_status == "paid":
            ya_estaba_pagado = booking_data.get("estado_pago") == "retenido_garantia"
            if booking_data.get("estado_pago") not in ("pendiente_pago", "retenido_garantia"):
                return {"status": booking_data.get("estado_pago")}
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
    except HTTPException:
        raise
    except Exception:
        logger.exception("Error registrando el pago de Stripe")
        raise HTTPException(status_code=500, detail="No se pudo registrar el pago.")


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

    if booking.get("estado") not in ("confirmada", "aceptada"):
        raise HTTPException(status_code=400, detail="La asesoría no está confirmada.")

    ahora = datetime.now(timezone.utc).isoformat()
    # El rol se deduce del uid autenticado, nunca de lo que diga el cliente
    es_tutor = user["uid"] == booking.get("tutor_id")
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
    if booking.get("estado") not in ("confirmada", "aceptada"):
        raise HTTPException(status_code=400, detail="La asesoría no está en curso.")
    if not EVIDENCIA_REGEX.match(data.captura_base64):
        raise HTTPException(status_code=400, detail="La evidencia debe ser una imagen (PNG, JPG, WebP o GIF).")

    booking_ref.update({
        "evidencia_captura": data.captura_base64,
        "evidencia_tipo": data.tipo_evidencia,
        "evidencia_notas": data.notas.strip(),
        "evidencia_subida_at": datetime.now(timezone.utc).isoformat(),
    })
    return {"ok": True, "mensaje": "Evidencia guardada correctamente"}


@app.post("/api/bookings/validar-evidencia-ia")
def validar_evidencia_ia(
    data: EvidenciaRequest,
    user: dict = Depends(verificar_token),
):
    if data.tipo_evidencia not in ("sesion_completada", "inasistencia_estudiante"):
        raise HTTPException(status_code=400, detail="Tipo de evidencia no válido")

    if MODELO_EVIDENCIA_CNN is None:
        raise HTTPException(
            status_code=503,
            detail="El modelo de IA (modelo_evidencia_unitutor.keras) no está cargado en el servidor.",
        )

    booking_ref = db.collection("bookings").document(data.booking_id)
    doc = booking_ref.get()
    if not doc.exists:
        raise HTTPException(status_code=404, detail="Reserva no encontrada")

    booking = doc.to_dict()
    if booking.get("tutor_id") != user["uid"]:
        raise HTTPException(status_code=403, detail="Solo el tutor puede adjuntar evidencia de cierre")
    if booking.get("estado") not in ("confirmada", "aceptada"):
        raise HTTPException(status_code=400, detail="La asesoría no está en curso.")
    if not EVIDENCIA_REGEX.match(data.captura_base64):
        raise HTTPException(status_code=400, detail="La evidencia debe ser una imagen (PNG, JPG, WebP o GIF).")

    # Decodificar imagen Base64 y ejecutar inferencia con la CNN (128x128 RGB)
    try:
        raw_b64 = data.captura_base64.split(",", 1)[1]
        img_bytes = base64.b64decode(raw_b64)
        img = Image.open(io.BytesIO(img_bytes)).convert("RGB").resize((128, 128))
        tensor = np.expand_dims(np.array(img, dtype=np.float32), axis=0)
        probabilidad = float(MODELO_EVIDENCIA_CNN.predict(tensor, verbose=0)[0][0])
    except Exception:
        logger.exception("Error procesando la captura en el modelo CNN")
        raise HTTPException(status_code=400, detail="No se pudo analizar la imagen enviada.")

    confianza_pct = round(probabilidad * 100, 2)
    es_valida = probabilidad >= 0.75
    ahora_iso = datetime.now(timezone.utc).isoformat()

    update_fields = {
        "evidencia_captura": data.captura_base64,
        "evidencia_tipo": data.tipo_evidencia,
        "evidencia_notas": data.notas.strip(),
        "evidencia_subida_at": ahora_iso,
        "evidencia_validada_ia": es_valida,
        "evidencia_confianza_ia": confianza_pct,
    }

    # Si la IA rechaza la captura (< 75%), bloquea la liberación automática y la manda a revisión admin
    if not es_valida and booking.get("estado_pago") == "retenido_garantia":
        update_fields["estado_pago"] = "en_revision_admin"

    booking_ref.update(update_fields)

    return {
        "ok": True,
        "valida": es_valida,
        "confianza": confianza_pct,
        "mensaje": (
            f"Evidencia autenticada por IA ({confianza_pct}%). Saldo retenido listo para liberación al finalizar la hora."
            if es_valida
            else f"Captura con baja similitud de videollamada ({confianza_pct}%). Enviada a revisión administrativa."
        ),
    }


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
    if booking.get("estado") not in ("confirmada", "aceptada"):
        raise HTTPException(status_code=400, detail="La asesoría no está confirmada.")

    # Validar que ya haya llegado la hora de término de la sesión (inicio + 60 min).
    # Si no se puede determinar la fecha, NO se libera (falla cerrada).
    inicio_sesion = _obtener_fecha_sesion(booking)
    if not inicio_sesion:
        raise HTTPException(status_code=400, detail="No se pudo determinar la fecha de la sesión.")
    if datetime.now(timezone.utc) < inicio_sesion + timedelta(hours=1):
        raise HTTPException(
            status_code=400,
            detail="El pago retenido solo puede liberarse al finalizar la hora de terminación de la asesoría.",
        )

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

    # Transacción: evita liberar dos veces el mismo pago con peticiones simultáneas
    @firestore.transactional
    def liberar(transaction):
        actual = booking_ref.get(transaction=transaction).to_dict() or {}
        if actual.get("estado_pago") != "retenido_garantia":
            raise HTTPException(status_code=409, detail="El pago ya fue procesado.")
        transaction.update(booking_ref, {
            "estado": nuevo_estado,
            "estado_pago": "liberado_tutor",
            "pago_liberado_at": datetime.now(timezone.utc).isoformat(),
        })

    liberar(db.transaction())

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