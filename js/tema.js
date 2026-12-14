/*
 * Aplica el tema guardado antes de pintar, para que la app no parpadee al abrir.
 * La preferencia vive en los datos de la app; aquí solo se lee su copia en localStorage.
 * Valores: 'claro', 'oscuro' o 'auto' (sigue al sistema).
 */
(function () {
  let tema = 'auto';
  try {
    tema = localStorage.getItem('finanzas-tema') || 'auto';
  } catch {
    // Sin localStorage se sigue al sistema.
  }
  if (tema === 'claro') document.documentElement.setAttribute('data-theme', 'light');
  else if (tema === 'oscuro') document.documentElement.setAttribute('data-theme', 'dark');
})();

/*
 * Antimarcos: GitHub Pages no permite la cabecera frame-ancestors (y en <meta> no vale), así que
 * si otra página mete la app en un iframe para engañar al tocar el PIN, la app no se muestra.
 */
(function () {
  if (window.top === window.self) return;
  // Chrome no deja que un iframe navegue la ventana de arriba sin un toque: solo se oculta.
  document.documentElement.style.display = 'none';
})();

/* Red de seguridad: si la app no termina de arrancar, el contenido no se queda oculto (ver styles.css). */
setTimeout(function () {
  document.documentElement.classList.add('app-lista');
}, 3000);
