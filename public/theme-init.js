// Aplica el tema y las preferencias de accesibilidad guardadas antes de pintar (evita parpadeos).
// Archivo externo (no inline) para permitir una Content-Security-Policy estricta.
(function () {
  var html = document.documentElement;
  try {
    var t = localStorage.getItem('unitutor_theme');
    if (t !== 'light' && t !== 'dark') {
      t = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    html.classList.add(t);
  } catch {
    html.classList.add('dark');
  }
  try {
    var a = JSON.parse(localStorage.getItem('unitutor_a11y') || '{}');
    var size = Math.max(0, Math.min(3, parseInt(a.textSize, 10) || 0));
    if (size) html.classList.add('a11y-text-' + size);
    if (a.contrast) html.classList.add('a11y-contrast');
    if (a.reduceMotion) html.classList.add('a11y-reduce-motion');
    if (a.spacing) html.classList.add('a11y-spacing');
    if (a.links) html.classList.add('a11y-links');
  } catch {
    // Preferencias inválidas: se ignoran
  }
})();
