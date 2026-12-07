import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../lib/theme';

/** Interruptor animado entre modo claro y oscuro. */
export default function ThemeToggle({ className = '' }) {
  const { theme, toggleTheme } = useTheme();
  const isLight = theme === 'light';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={isLight ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
      aria-label={isLight ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
      className={`relative inline-flex h-8 w-[3.75rem] shrink-0 items-center rounded-full silver-border transition-all duration-300 hover:shadow-[0_0_18px_-4px_rgba(96,165,250,0.6)] ${className}`}
    >
      <Sun
        className={`absolute left-2 h-3.5 w-3.5 transition-all duration-500 ${
          isLight ? 'text-amber-500 opacity-0 scale-50' : 'text-slate-400 opacity-70'
        }`}
      />
      <Moon
        className={`absolute right-2 h-3.5 w-3.5 transition-all duration-500 ${
          isLight ? 'text-slate-500 opacity-70' : 'opacity-0 scale-50'
        }`}
      />
      <span
        className={`absolute top-1 left-1 flex h-6 w-6 items-center justify-center rounded-full shadow-md transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isLight
            ? 'translate-x-0 bg-gradient-to-br from-amber-300 to-amber-500'
            : 'translate-x-7 bg-gradient-to-br from-slate-200 via-slate-400 to-slate-300'
        }`}
      >
        {isLight ? (
          <Sun className="h-3.5 w-3.5 text-white" />
        ) : (
          <Moon className="h-3.5 w-3.5 text-slate-700" />
        )}
      </span>
    </button>
  );
}
