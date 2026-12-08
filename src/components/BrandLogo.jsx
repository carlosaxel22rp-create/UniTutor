import { CheckCircle2 } from 'lucide-react';

/**
 * Logotipo de UniTutor. Usa un degradado propio para cada tema
 * (plateado en oscuro, azul marino en claro) para que siempre sea legible.
 */
export default function BrandLogo({ size = 'md', className = '' }) {
  const sizes = {
    md: { icon: 'w-6 h-6', text: 'text-lg sm:text-xl' },
    lg: { icon: 'w-7 h-7', text: 'text-2xl' },
  };
  const s = sizes[size] || sizes.md;

  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <CheckCircle2 className={`${s.icon} text-blue-500 brand-icon`} />
      <span className={`${s.text} font-extrabold tracking-wide brand-text`}>UniTutor</span>
    </span>
  );
}
