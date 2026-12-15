// Offline primero: la app completa queda en caché. VERSION y APP_SHELL los escribe "npm run release -- x.y.z".
const VERSION = '6.5.0';
const CACHE_NAME = `finanzas-tracker-${VERSION}`;
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/componentes.css',
  './css/styles.css',
  './icons/icon-192-v6.png',
  './icons/icon-512-v6.png',
  './icons/icon-maskable-192-v6.png',
  './icons/icon-maskable-512-v6.png',
  './data/comercios.json',
  './fonts/manrope-latin.woff2',
  './js/app.js',
  './js/db.js',
  './js/domain/analisis.js',
  './js/domain/categorias.js',
  './js/domain/deudas.js',
  './js/domain/escalera.js',
  './js/domain/fechas.js',
  './js/domain/money.js',
  './js/domain/movimientos.js',
  './js/domain/presupuesto.js',
  './js/domain/programados.js',
  './js/domain/salud.js',
  './js/domain/tarjetas.js',
  './js/pantallas/ajustes.js',
  './js/pantallas/base.js',
  './js/pantallas/bolsillos.js',
  './js/pantallas/cdt.js',
  './js/pantallas/cuentas.js',
  './js/pantallas/edicion.js',
  './js/pantallas/historial.js',
  './js/pantallas/metas.js',
  './js/pantallas/movimientos.js',
  './js/pantallas/registro.js',
  './js/pantallas/reportes.js',
  './js/pantallas/resumen.js',
  './js/parsers/bancolombia/comun.js',
  './js/parsers/bancolombia/email.js',
  './js/parsers/bancolombia/patrones.json',
  './js/parsers/bancolombia/texto.js',
  './js/parsers/registry.js',
  './js/services/avisos.js',
  './js/services/backup.js',
  './js/services/biometria.js',
  './js/services/categorizacion.js',
  './js/services/cifrado_local.js',
  './js/services/conciliacion.js',
  './js/services/copia_nube.js',
  './js/services/deduplicacion.js',
  './js/services/exportacion.js',
  './js/services/freno_pin.js',
  './js/services/ingesta.js',
  './js/services/migraciones.js',
  './js/services/rapido.js',
  './js/services/registro.js',
  './js/services/reportes.js',
  './js/services/sync.js',
  './js/tema.js',
  './js/ui/combobox.js',
  './js/ui/copias.js',
  './js/ui/desbloqueo.js',
  './js/ui/dom.js',
  './js/ui/escalera.js',
  './js/ui/iconos.js',
  './js/ui/ingesta.js',
  './js/ui/instalar.js',
  './js/ui/panel.js',
  './js/ui/principal.js',
  './js/ui/rapido.js',
  './js/ui/tarjetas.js',
];

self.addEventListener('install', (event) => {
  // No hay skipWaiting aquí: la versión nueva espera a que el usuario acepte.
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'ACTUALIZAR') self.skipWaiting();
});

/*
 * El manifiesto y los íconos van primero a la red (y a la caché si no hay conexión). Con caché
 * primero, Chrome nunca veía el manifiesto nuevo mientras el celular siguiera con la versión
 * anterior sin "Actualizar", y la app instalada se quedaba con el ícono viejo.
 */
const esIdentidad = (request, url) =>
  request.destination === 'manifest' || url.pathname.endsWith('/manifest.json') || url.pathname.includes('/icons/');

async function redPrimero(request) {
  try {
    const respuesta = await fetch(request, { cache: 'no-cache' });
    if (respuesta.ok) {
      const copia = respuesta.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, copia)).catch(() => {});
      return respuesta;
    }
  } catch {
    // Sin conexión: sirve lo guardado.
  }
  return (await caches.match(request)) || fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Las consultas al script llevan el token: nunca pasan por la caché.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (esIdentidad(request, url)) {
    event.respondWith(redPrimero(request));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(caches.match('./index.html').then((c) => c || fetch(request)));
    return;
  }
  event.respondWith(caches.match(request).then((c) => c || fetch(request)));
});
