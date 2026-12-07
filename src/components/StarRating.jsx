import { useState } from 'react';
import { Star } from 'lucide-react';

/**
 * Muestra 5 estrellas. En modo lectura rellena según `value` (admite medias estrellas);
 * con `onChange` se vuelve un selector interactivo.
 */
export default function StarRating({ value = 0, onChange, size = 'w-4 h-4', className = '' }) {
  const [hover, setHover] = useState(0);
  const interactive = typeof onChange === 'function';
  const shown = interactive && hover ? hover : value;

  return (
    <div
      className={`inline-flex items-center gap-0.5 ${className}`}
      onMouseLeave={interactive ? () => setHover(0) : undefined}
      role={interactive ? 'radiogroup' : 'img'}
      aria-label={interactive ? 'Calificación' : `${Number(value).toFixed(1)} de 5 estrellas`}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const fill = Math.max(0, Math.min(1, shown - (n - 1)));
        const icon = (
          <span className={`relative inline-block ${size}`}>
            <Star className={`absolute inset-0 ${size} text-slate-600`} />
            {fill > 0 && (
              <span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
                <Star className={`${size} text-yellow-400 fill-yellow-400`} />
              </span>
            )}
          </span>
        );

        if (!interactive) return <span key={n}>{icon}</span>;

        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={`${n} estrella${n > 1 ? 's' : ''}`}
            onMouseEnter={() => setHover(n)}
            onClick={() => onChange(n)}
            className="p-0.5 transition-transform hover:scale-110"
          >
            {icon}
          </button>
        );
      })}
    </div>
  );
}
