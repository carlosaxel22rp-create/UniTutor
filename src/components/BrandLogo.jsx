/**
 * Logotipo de UniTutor (imagen + nombre).
 * - md: horizontal, para la barra de navegación (se adapta en celular).
 * - lg: apilado con halo luminoso, para las pantallas de acceso.
 * El texto usa un degradado propio por tema para que siempre sea legible.
 */
export default function BrandLogo({ size = 'md', className = '' }) {
  if (size === 'lg') {
    return (
      <span className={`inline-flex flex-col items-center gap-2 ${className}`}>
        <span className="brand-logo-halo relative inline-flex">
          <img
            src="/unitutor-logo-256.webp"
            alt=""
            width="256"
            height="256"
            decoding="async"
            className="brand-logo-img h-20 w-20 sm:h-24 sm:w-24 object-contain"
          />
        </span>
        <span className="text-2xl sm:text-3xl font-extrabold tracking-wide brand-text">UniTutor</span>
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-2 sm:gap-2.5 ${className}`}>
      <img
        src="/unitutor-logo-128.webp"
        alt=""
        width="128"
        height="128"
        decoding="async"
        className="brand-logo-img h-9 w-9 sm:h-10 sm:w-10 object-contain shrink-0"
      />
      <span className="text-lg sm:text-xl font-extrabold tracking-wide brand-text">UniTutor</span>
    </span>
  );
}
