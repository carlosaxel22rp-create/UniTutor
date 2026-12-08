import { useState } from 'react';
import { AlertTriangle, Eye, EyeOff } from 'lucide-react';

/**
 * Campo de contraseña con botón para mostrar/ocultar lo que se escribe
 * y aviso cuando Bloq Mayús está activado.
 */
export default function PasswordInput({ className = '', ...inputProps }) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  const detectarCapsLock = (e) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLock(e.getModifierState('CapsLock'));
    }
  };

  return (
    <div>
      <div className="relative">
        <input
          {...inputProps}
          type={visible ? 'text' : 'password'}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          onKeyUp={detectarCapsLock}
          onKeyDown={detectarCapsLock}
          onBlur={(e) => {
            setCapsLock(false);
            inputProps.onBlur?.(e);
          }}
          className={`${className} pr-12`}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          aria-pressed={visible}
          title={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-blue-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 transition-colors"
        >
          {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
      {capsLock && (
        <p className="flex items-center gap-1.5 text-xs text-amber-400 mt-1.5 animate-fade-in">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> Bloq Mayús está activado
        </p>
      )}
    </div>
  );
}
