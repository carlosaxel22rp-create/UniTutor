import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CalendarCheck2 } from 'lucide-react';
import { collection, doc, getDocs, query, updateDoc, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import AppointmentCard from './AppointmentCard';

// Las reservas guardan copias de tutor/subject ({ name, ... }) porque Firestore no hace joins.
function toBooking(bookingDoc) {
  const data = bookingDoc.data();
  const scheduledAt = data.scheduled_at?.toDate ? data.scheduled_at.toDate().toISOString() : data.scheduled_at;
  return { id: bookingDoc.id, ...data, scheduled_at: scheduledAt };
}

function StudentDashboard({ session, onBack }) {
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const loadAppointments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const snapshot = await getDocs(query(collection(db, 'bookings'), where('student_id', '==', session.id)));
      const data = snapshot.docs.map(toBooking);
      data.sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
      setAppointments(data);
    } catch (queryError) {
      setError(`No se pudieron cargar tus tutorías: ${queryError.message}`);
    }
    setLoading(false);
  }, [session.id]);

  useEffect(() => {
    loadAppointments();
  }, [loadAppointments]);

  const updateBooking = async (id, changes) => {
    setBusyId(id);
    setError('');
    try {
      await updateDoc(doc(db, 'bookings', id), changes);
      await loadAppointments();
    } catch (updateError) {
      setError(`No se pudo actualizar la tutoría: ${updateError.message}`);
    }
    setBusyId(null);
  };

  const visibleAppointments = appointments.filter((booking) => !['cancelled', 'cancelada', 'rejected', 'rechazada'].includes(booking.status?.toLowerCase()));

  return (
    <section className="animate-fade-in">
      <button type="button" onClick={onBack} className="mb-6 flex items-center gap-2 text-sm text-slate-400 transition-colors hover:text-blue-400">
        <ArrowLeft className="h-4 w-4" /> Volver al catálogo
      </button>
      <div className="mb-8 flex items-center gap-3">
        <div className="rounded-xl bg-blue-500/10 p-3 text-blue-400"><CalendarCheck2 className="h-6 w-6" /></div>
        <div>
          <h1 className="text-3xl font-bold text-white">Mis tutorías</h1>
          <p className="mt-1 text-slate-400">Consulta tus sesiones solicitadas, confirmadas y finalizadas.</p>
        </div>
      </div>

      {error && <p role="alert" className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">{error}</p>}
      {loading ? (
        <p className="py-12 text-center text-slate-400">Cargando tus tutorías...</p>
      ) : visibleAppointments.length ? (
        <div className="grid gap-4">
          {visibleAppointments.map((booking) => (
            <AppointmentCard
              key={booking.id}
              booking={booking}
              role="student"
              busy={busyId === booking.id}
              onCancel={(id) => updateBooking(id, { status: 'cancelled' })}
              onReschedule={(id, scheduled_at) => updateBooking(id, { scheduled_at })}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-10 text-center text-slate-400">
          Aún no tienes tutorías activas o finalizadas.
        </div>
      )}
    </section>
  );
}

export default StudentDashboard;
