import { useEffect, useId, useRef, useState } from 'react';
import {
  Accessibility,
  AArrowDown,
  AArrowUp,
  Contrast,
  Link2,
  CirclePause,
  RotateCcw,
  Type,
  X,
} from 'lucide-react';
import { MAX_TEXT_SIZE, TEXT_SIZE_LABELS, useAccessibility } from '../lib/accessibility';
import ThemeToggle from './ThemeToggle';

function OptionSwitch({ icon: Icon, label, description, checked, onChange }) {
  const id = useId();
  return (
    <div className="flex items-center gap-3 rounded-xl px-3 py-2.5 glass-soft">
      <span className="icon-chip !w-9 !h-9 shrink-0" aria-hidden="true">
        <Icon className="w-4 h-4" />
      </span>
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-sm font-semibold text-white cursor-pointer">
          {label}
        </label>
        <p className="text-xs text-slate-400 leading-snug">{description}</p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
          checked ? 'bg-blue-600 border-blue-500' : 'bg-slate-700 border-slate-600'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

/** Botón flotante con opciones de accesibilidad: tamaño de letra, contraste, animaciones, etc. */
export default function AccessibilityMenu() {
  const { prefs, update, reset, isDefault } = useAccessibility();
  const [open, setOpen] = useState(false);
  const panelRef = useRef(null);
  const buttonRef = useRef(null);
  const panelId = useId();

  // Cerrar con Escape o al hacer clic fuera
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onClick = (e) => {
      if (!panelRef.current?.contains(e.target) && !buttonRef.current?.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    panelRef.current?.querySelector('button')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  return (
    <div className="fixed bottom-4 left-4 z-40 print:hidden">
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Opciones de accesibilidad"
          className="absolute bottom-16 left-0 w-[min(22rem,calc(100vw-2rem))] max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-2xl glass-strong silver-border p-4 animate-scale-in"
        >
          <div className="flex items-center justify-between mb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <Accessibility className="w-5 h-5 text-blue-400" aria-hidden="true" />
              Accesibilidad
            </h2>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Cerrar opciones de accesibilidad"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Tamaño de letra */}
          <div className="rounded-xl px-3 py-3 glass-soft mb-2">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-semibold text-white">Tamaño de letra</span>
              <span className="text-xs font-bold text-blue-300" aria-live="polite">
                {TEXT_SIZE_LABELS[prefs.textSize]}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => update({ textSize: Math.max(0, prefs.textSize - 1) })}
                disabled={prefs.textSize === 0}
                aria-label="Reducir tamaño de letra"
                className="btn-glass rounded-lg p-2 disabled:opacity-40"
              >
                <AArrowDown className="w-4 h-4" />
              </button>
              <div className="flex-1 flex gap-1" aria-hidden="true">
                {TEXT_SIZE_LABELS.map((_, i) => (
                  <span
                    key={i}
                    className={`h-1.5 flex-1 rounded-full transition-colors ${
                      i <= prefs.textSize ? 'bg-blue-500' : 'bg-slate-700'
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => update({ textSize: Math.min(MAX_TEXT_SIZE, prefs.textSize + 1) })}
                disabled={prefs.textSize === MAX_TEXT_SIZE}
                aria-label="Aumentar tamaño de letra"
                className="btn-glass rounded-lg p-2 disabled:opacity-40"
              >
                <AArrowUp className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Tema */}
          <div className="flex items-center justify-between rounded-xl px-3 py-2.5 glass-soft mb-2">
            <span className="text-sm font-semibold text-white">Modo claro / oscuro</span>
            <ThemeToggle />
          </div>

          <div className="flex flex-col gap-2">
            <OptionSwitch
              icon={Contrast}
              label="Alto contraste"
              description="Fondos sólidos, textos y bordes más marcados."
              checked={prefs.contrast}
              onChange={(v) => update({ contrast: v })}
            />
            <OptionSwitch
              icon={Type}
              label="Espaciado de lectura"
              description="Más espacio entre letras y líneas."
              checked={prefs.spacing}
              onChange={(v) => update({ spacing: v })}
            />
            <OptionSwitch
              icon={Link2}
              label="Resaltar enlaces y foco"
              description="Subraya enlaces y marca el elemento enfocado."
              checked={prefs.links}
              onChange={(v) => update({ links: v })}
            />
            <OptionSwitch
              icon={CirclePause}
              label="Reducir animaciones"
              description="Desactiva movimientos y transiciones."
              checked={prefs.reduceMotion}
              onChange={(v) => update({ reduceMotion: v })}
            />
          </div>

          <button
            type="button"
            onClick={reset}
            disabled={isDefault}
            className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-xl btn-glass py-2 text-sm font-semibold disabled:opacity-40"
          >
            <RotateCcw className="w-4 h-4" /> Restablecer
          </button>
        </div>
      )}

      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label="Abrir opciones de accesibilidad"
        title="Accesibilidad"
        className={`relative flex h-12 w-12 items-center justify-center rounded-full btn-accent ${
          open ? 'ring-2 ring-blue-300/60' : ''
        }`}
      >
        <Accessibility className="w-6 h-6" />
        {!isDefault && (
          <span
            className="absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-400 border-2 border-[var(--page-bg)]"
            aria-hidden="true"
          />
        )}
      </button>
    </div>
  );
}
