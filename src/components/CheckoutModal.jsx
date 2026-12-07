import { useState } from 'react';
import {
  CreditCard,
  Lock,
  ShieldCheck,
  X,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  ExternalLink,
} from 'lucide-react';

function validarLuhn(numeroLimpio) {
  if (!/^\d{13,19}$/.test(numeroLimpio)) return false;
  let suma = 0;
  let alternar = false;
  for (let i = numeroLimpio.length - 1; i >= 0; i -= 1) {
    let digito = parseInt(numeroLimpio[i], 10);
    if (alternar) {
      digito *= 2;
      if (digito > 9) digito -= 9;
    }
    suma += digito;
    alternar = !alternar;
  }
  return suma % 10 === 0;
}

function formatearNumeroTarjeta(valor) {
  const soloDigitos = valor.replace(/\D/g, '').slice(0, 16);
  return soloDigitos.replace(/(\d{4})(?=\d)/g, '$1 ');
}

function formatearExpiracion(valor) {
  const soloDigitos = valor.replace(/\D/g, '').slice(0, 4);
  if (soloDigitos.length >= 3) {
    return `${soloDigitos.slice(0, 2)}/${soloDigitos.slice(2)}`;
  }
  return soloDigitos;
}

export default function CheckoutModal({
  isOpen,
  onClose,
  tutor,
  subject,
  fechaHora,
  onConfirmPayment,
  processing,
  stripeEnabled = true,
}) {
  const [titular, setTitular] = useState('');
  const [numeroTarjeta, setNumeroTarjeta] = useState('');
  const [expiracion, setExpiracion] = useState('');
  const [cvv, setCvv] = useState('');
  const [error, setError] = useState('');

  if (!isOpen || !tutor || !subject) return null;

  const tarifaTutor = Number(tutor.tarifa_hora ?? 80);
  const comisionPlataforma = Number((tarifaTutor * 0.1).toFixed(2));
  const totalMxn = Number((tarifaTutor + comisionPlataforma).toFixed(2));

  const llenarTarjetaPrueba = () => {
    setTitular('ESTUDIANTE PRUEBA UTOM');
    setNumeroTarjeta('4242 4242 4242 4242');
    setExpiracion('12/29');
    setCvv('123');
    setError('');
  };

  const handleStripeRedirect = async () => {
    setError('');
    try {
      await onConfirmPayment({
        metodo_pago: 'stripe_checkout',
        monto_tutor: tarifaTutor,
        comision_plataforma: comisionPlataforma,
        monto_total: totalMxn,
        moneda: 'MXN',
        estado_pago: 'retenido_garantia',
      });
    } catch (err) {
      setError(err.message || 'No se pudo iniciar la sesión de Stripe.');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const limpio = numeroTarjeta.replace(/\s+/g, '');
    if (!titular.trim() || titular.trim().length < 4) {
      setError('Ingresa el nombre completo del titular de la tarjeta.');
      return;
    }
    if (!validarLuhn(limpio)) {
      setError('El número de tarjeta no es válido. Usa la tarjeta de prueba 4242...');
      return;
    }
    if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(expiracion)) {
      setError('Ingresa una fecha de vencimiento válida (MM/AA).');
      return;
    }
    if (!/^\d{3,4}$/.test(cvv)) {
      setError('Ingresa un código CVV válido de 3 o 4 dígitos.');
      return;
    }

    try {
      await onConfirmPayment({
        metodo_pago: 'tarjeta_credito_debito',
        ultimos_4: limpio.slice(-4),
        titular: titular.trim().toUpperCase(),
        monto_tutor: tarifaTutor,
        comision_plataforma: comisionPlataforma,
        monto_total: totalMxn,
        moneda: 'MXN',
        estado_pago: 'retenido_garantia',
      });
    } catch (err) {
      setError(err.message || 'No se pudo procesar el pago en garantía.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/80 backdrop-blur-sm p-0 sm:p-4 animate-fade-in">
      <div className="bg-[#151E32] border border-slate-700 rounded-t-3xl sm:rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl max-h-[92dvh] overflow-y-auto">
        {/* Encabezado */}
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-800 bg-slate-900">
          <div className="flex items-center gap-2">
            <Lock className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base sm:text-lg font-bold text-white">Pago Seguro en Garantía</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={processing}
            className="text-slate-400 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* Resumen de la asesoría y desglose */}
          <div className="bg-slate-800/70 border border-slate-700 rounded-2xl p-4 space-y-2.5 text-sm">
            <div className="flex justify-between gap-3 text-slate-300">
              <span>Materia:</span>
              <span className="font-semibold text-white text-right">{subject.name}</span>
            </div>
            <div className="flex justify-between gap-3 text-slate-300">
              <span>Tutor:</span>
              <span className="font-semibold text-blue-400 text-right">{tutor.name}</span>
            </div>
            <div className="flex justify-between gap-3 text-slate-300">
              <span>Fecha y hora:</span>
              <span className="font-medium text-slate-200 text-right">{fechaHora}</span>
            </div>

            <div className="border-t border-slate-700/80 pt-2.5 space-y-1.5 text-xs">
              <div className="flex justify-between gap-3 text-slate-400">
                <span>Tarifa del tutor (1 sesión):</span>
                <span className="shrink-0">${tarifaTutor.toFixed(2)} MXN</span>
              </div>
              <div className="flex justify-between gap-3 text-slate-400">
                <span>Comisión de custodia UniTutor (10%):</span>
                <span className="shrink-0">${comisionPlataforma.toFixed(2)} MXN</span>
              </div>
              <div className="flex justify-between gap-3 text-sm sm:text-base font-extrabold text-white pt-1">
                <span>Total a retener:</span>
                <span className="text-orange-400">${totalMxn.toFixed(2)} MXN</span>
              </div>
            </div>
          </div>

          {/* Aviso de Escrow / Protección */}
          <div className="flex items-start gap-2.5 bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-3 text-xs text-emerald-300">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <p>
              <strong>Tu pago queda protegido:</strong> El monto se retiene en custodia y solo se libera al tutor al finalizar la sesión con evidencia de asistencia. Si el tutor no entra, se te reembolsa al 100%.
            </p>
          </div>

          {/* Opción directa con pasarela oficial de Stripe (requiere backend con VITE_API_URL) */}
          {stripeEnabled && (
            <>
            <button
              type="button"
              disabled={processing}
              onClick={handleStripeRedirect}
              className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold py-3 rounded-xl shadow-lg shadow-indigo-600/20 transition-all flex items-center justify-center gap-2 text-sm"
            >
              <ExternalLink className="w-4 h-4" />
              {processing
                ? 'Conectando con Stripe...'
                : `Pagar con Stripe Checkout ($${totalMxn.toFixed(2)} MXN)`}
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-700" />
              <span className="shrink mx-3 text-[11px] uppercase tracking-wider text-slate-500">
                o captura tarjeta aquí
              </span>
              <div className="flex-grow border-t border-slate-700" />
            </div>
            </>
          )}

          {/* Botón rápido de tarjeta de prueba */}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={llenarTarjetaPrueba}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-400 hover:text-blue-300 bg-blue-500/10 border border-blue-500/30 px-3 py-1.5 rounded-lg transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" /> Autocompletar tarjeta de prueba
            </button>
          </div>

          {/* Formulario de tarjeta */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Nombre del titular
              </label>
              <input
                type="text"
                value={titular}
                onChange={(e) => setTitular(e.target.value)}
                placeholder="Como aparece en la tarjeta"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-blue-500"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Número de tarjeta
              </label>
              <div className="relative">
                <CreditCard className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  inputMode="numeric"
                  value={numeroTarjeta}
                  onChange={(e) => setNumeroTarjeta(formatearNumeroTarjeta(e.target.value))}
                  placeholder="4242 4242 4242 4242"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white font-mono placeholder-slate-500 outline-none focus:border-blue-500"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Vencimiento (MM/AA)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={expiracion}
                  onChange={(e) => setExpiracion(formatearExpiracion(e.target.value))}
                  placeholder="12/29"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono placeholder-slate-500 outline-none focus:border-blue-500"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  CVV
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={cvv}
                  onChange={(e) => setCvv(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="123"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono placeholder-slate-500 outline-none focus:border-blue-500"
                  required
                />
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-xl p-3">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={processing}
              className="w-full bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-bold py-3.5 rounded-xl shadow-lg shadow-orange-500/20 transition-all flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              {processing
                ? 'Procesando pago en garantía...'
                : `Pagar y Retener $${totalMxn.toFixed(2)} MXN`}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}