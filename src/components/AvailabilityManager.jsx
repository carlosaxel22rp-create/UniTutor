import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { addDoc, collection, deleteDoc, doc, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';

const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

function AvailabilityManager({ tutorId }) {
  const [slots, setSlots] = useState([]);
  const [day, setDay] = useState('1');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadSlots = useCallback(async () => {
    try {
      const snapshot = await getDocs(query(collection(db, 'tutor_availability'), where('tutor_id', '==', tutorId)));
      const data = snapshot.docs.map((slotDoc) => ({ id: slotDoc.id, ...slotDoc.data() }));
      // Se ordena en el cliente para no requerir un índice compuesto en Firestore.
      data.sort((a, b) => (a.day_of_week ?? 7) - (b.day_of_week ?? 7) || (a.start_time || '').localeCompare(b.start_time || ''));
      setSlots(data);
    } catch (queryError) {
      setError(`No se pudo cargar la disponibilidad: ${queryError.message}`);
    }
    setLoading(false);
  }, [tutorId]);

  useEffect(() => {
    loadSlots();
  }, [loadSlots]);

  const addSlot = async (event) => {
    event.preventDefault();
    setError('');
    if (startTime >= endTime) {
      setError('La hora de término debe ser posterior a la hora de inicio.');
      return;
    }
    setSaving(true);
    const dayNumber = Number(day);
    const duplicate = slots.some((slot) => slot.day_of_week === dayNumber && slot.start_time === startTime && slot.end_time === endTime);
    if (duplicate) {
      setError('Ese horario ya está registrado.');
      setSaving(false);
      return;
    }
    try {
      await addDoc(collection(db, 'tutor_availability'), {
        tutor_id: tutorId,
        day_of_week: dayNumber,
        start_time: startTime,
        end_time: endTime,
        slot: `${WEEKDAYS[dayNumber]} ${startTime}–${endTime}`,
      });
      await loadSlots();
    } catch (insertError) {
      setError(`No se pudo guardar el horario: ${insertError.message}`);
    }
    setSaving(false);
  };

  const removeSlot = async (id) => {
    setError('');
    try {
      await deleteDoc(doc(db, 'tutor_availability', id));
      setSlots((current) => current.filter((slot) => slot.id !== id));
    } catch (deleteError) {
      setError(`No se pudo eliminar el horario: ${deleteError.message}`);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-[#111827] p-6">
      <h2 className="mb-1 text-xl font-bold text-white">Disponibilidad</h2>
      <p className="mb-5 text-sm text-slate-400">Agrega o elimina bloques horarios para tus tutorías.</p>
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}

      <form onSubmit={addSlot} className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_auto]">
        <label className="text-sm text-slate-300">
          Día
          <select value={day} onChange={(event) => setDay(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-200">
            {WEEKDAYS.map((weekday, index) => <option key={weekday} value={index}>{weekday}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-300">
          Desde
          <input type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} required className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-200" />
        </label>
        <label className="text-sm text-slate-300">
          Hasta
          <input type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} required className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-200" />
        </label>
        <button type="submit" disabled={saving} className="self-end rounded-lg bg-orange-500 px-4 py-2.5 font-semibold text-white hover:bg-orange-600 disabled:opacity-50">
          <span className="flex items-center gap-2"><Plus className="h-4 w-4" /> Agregar</span>
        </button>
      </form>

      {loading ? <p className="text-sm text-slate-400">Cargando horarios...</p> : slots.length ? (
        <ul className="divide-y divide-slate-800">
          {slots.map((slot) => (
            <li key={slot.id} className="flex items-center justify-between gap-3 py-3 text-sm text-slate-300">
              <span>{slot.day_of_week == null ? slot.slot : `${WEEKDAYS[slot.day_of_week]} · ${slot.start_time?.slice(0, 5)}–${slot.end_time?.slice(0, 5)}`}</span>
              <button type="button" onClick={() => removeSlot(slot.id)} aria-label="Eliminar horario" className="rounded-lg p-2 text-slate-400 hover:bg-red-500/10 hover:text-red-300">
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-slate-500">Aún no agregas horarios disponibles.</p>}
    </section>
  );
}

export default AvailabilityManager;
