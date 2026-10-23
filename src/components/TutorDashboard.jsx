import { useCallback, useEffect, useState } from 'react';
import { BookOpenCheck, Clock3, UsersRound } from 'lucide-react';
import { collection, doc, getDocs, limit, query, updateDoc, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import AppointmentCard from './AppointmentCard';
import AvailabilityManager from './AvailabilityManager';

// Las reservas guardan copias de student/subject ({ name, ... }) porque Firestore no hace joins.
function toBooking(bookingDoc) {
  const data = bookingDoc.data();
  const scheduledAt = data.scheduled_at?.toDate ? data.scheduled_at.toDate().toISOString() : data.scheduled_at;
  return { id: bookingDoc.id, ...data, scheduled_at: scheduledAt };
}

function TutorDashboard({ session }) {
  const [tutor, setTutor] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    let tutorData;
    try {
      const tutorSnapshot = await getDocs(query(collection(db, 'tutors'), where('profile_id', '==', session.id), limit(1)));
      tutorData = tutorSnapshot.empty ? null : { id: tutorSnapshot.docs[0].id, ...tutorSnapshot.docs[0].data() };
    } catch (tutorError) {
      setError(`No se pudo cargar tu perfil de tutor: ${tutorError.message}`);
      setLoading(false);
      return;
    }
    if (!tutorData) {
      setTutor(null);
      setBookings([]);
      setLoading(false);
      return;
    }
    setTutor(tutorData);
    try {
      const snapshot = await getDocs(query(collection(db, 'bookings'), where('tutor_id', '==', tutorData.id)));
      const data = snapshot.docs.map(toBooking);
      data.sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
      setBookings(data);
    } catch (bookingsError) {
      setError(`No se pudieron cargar las solicitudes: ${bookingsError.message}`);
    }
    setLoading(false);
  }, [session.id]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const setBookingStatus = async (id, status) => {
    setBusyId(id);
    setError('');
    try {
      await updateDoc(doc(db, 'bookings', id), { status });
      await loadDashboard();
    } catch (updateError) {
      setError(`No se pudo actualizar la solicitud: ${updateError.message}`);
    }
    setBusyId(null);
  };

  const pending = bookings.filter((booking) => ['pending', 'pendiente'].includes(booking.status?.toLowerCase()));
  const upcoming = bookings.filter((booking) => ['confirmed', 'confirmada'].includes(booking.status?.toLowerCase()) && new Date(booking.scheduled_at) >= new Date());
  const completed = bookings.filter((booking) => ['completed', 'completada'].includes(booking.status?.toLowerCase()));
  const hoursTaught = completed.reduce((total, booking) => total + (Number(booking.duration_minutes) || 60) / 60, 0);
  const studentsTaught = new Set(completed.map((booking) => booking.student?.name).filter(Boolean)).size;

  return (
    <section className="animate-fade-in">
      <div className="mb-8">
        <p className="mb-2 text-sm font-semibold uppercase tracking-wider text-blue-400">Panel de tutor</p>
        <h1 className="text-3xl font-bold text-white">Hola, {session.name.split(' ')[0]}</h1>
        <p className="mt-2 text-slate-400">Administra tus solicitudes, sesiones y horarios.</p>
      </div>

      {error && <p role="alert" className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">{error}</p>}
      {loading ? <p className="py-12 text-center text-slate-400">Cargando tu panel...</p> : !tutor ? (
        <div role="alert" className="rounded-2xl border border-orange-500/30 bg-orange-500/10 p-6 text-orange-200">
          Tu perfil tiene rol de tutor, pero todavía no está vinculado a un registro de tutor. Un administrador debe crear ese registro en Firebase (colección tutors) antes de habilitar las tutorías.
        </div>
      ) : (
        <>
          <div className="mb-8 grid gap-4 sm:grid-cols-3">
            <StatCard icon={Clock3} label="Horas impartidas" value={hoursTaught.toFixed(1)} />
            <StatCard icon={UsersRound} label="Alumnos atendidos" value={studentsTaught} />
            <StatCard icon={BookOpenCheck} label="Calificación media" value={tutor.rating == null ? '—' : Number(tutor.rating).toFixed(1)} />
          </div>

          <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
            <div className="space-y-8">
              <AppointmentSection title={`Solicitudes pendientes (${pending.length})`} empty="No tienes solicitudes pendientes.">
                {pending.map((booking) => (
                  <AppointmentCard
                    key={booking.id}
                    booking={booking}
                    role="tutor"
                    busy={busyId === booking.id}
                    onAccept={(id) => setBookingStatus(id, 'confirmed')}
                    onReject={(id) => setBookingStatus(id, 'rejected')}
                  />
                ))}
              </AppointmentSection>
              <AppointmentSection title={`Próximas clases (${upcoming.length})`} empty="No tienes clases confirmadas próximas.">
                {upcoming.map((booking) => <AppointmentCard key={booking.id} booking={booking} role="tutor" />)}
              </AppointmentSection>
            </div>
            <AvailabilityManager tutorId={tutor.id} />
          </div>
        </>
      )}
    </section>
  );
}

function StatCard({ icon: Icon, label, value }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
      <div className="mb-4 inline-flex rounded-xl bg-orange-500/10 p-3 text-orange-300"><Icon className="h-5 w-5" /></div>
      <p className="text-sm text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-bold text-white">{value}</p>
    </div>
  );
}

function AppointmentSection({ title, empty, children }) {
  const hasChildren = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <section>
      <h2 className="mb-4 text-xl font-bold text-white">{title}</h2>
      {hasChildren ? <div className="space-y-3">{children}</div> : <p className="rounded-2xl border border-slate-800 bg-[#111827] p-5 text-sm text-slate-400">{empty}</p>}
    </section>
  );
}

export default TutorDashboard;
