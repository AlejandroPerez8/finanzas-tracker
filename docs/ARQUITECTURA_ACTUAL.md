# Arquitectura (6.4)

App web instalable (PWA) sin backend propio y sin paso de compilación: el navegador carga los
módulos ES tal cual. La historia de cómo se llegó aquí está en [historia/](historia/).

## Estructura
```
index.html            Marcado, sin scripts ni estilos en línea (CSP estricta)
service-worker.js     Caché para abrir sin conexión; manifiesto e íconos primero a la red
_headers              Cabeceras de seguridad si se publica en Cloudflare Pages
css/                  styles.css (tokens y base) y componentes.css
js/tema.js            Script clásico: tema claro/oscuro antes de pintar, defensa contra iframes
js/app.js             Arranque y renderAll (68 líneas)
js/pantallas/         Una pantalla original por archivo: cuentas, bolsillos, metas, cdt, historial,
                      registro, edicion, resumen, reportes, ajustes; base.js (estado y utilidades)
                      y movimientos.js (abonos, retiros, borrar y duplicar)
js/db.js              IndexedDB con respaldo en localStorage y migraciones al cargar
js/domain/            Reglas puras de dinero: montos, fechas, tarjetas, deudas, presupuesto, salud, análisis
js/services/          ingesta, sync, deduplicación, categorización, conciliación, migraciones,
                      backup, copia_nube, biometría, reportes, exportación, registro
js/parsers/           registry.js y bancolombia/ (patrones.json editable sin tocar código)
js/ui/                Pantallas nuevas y dom.js (h, s, montar)
data/comercios.json   Diccionario comercio → categoría
integraciones/apps_script/  Code.gs (Gmail + hoja privada + copias) y su mock local
scripts/              release.mjs (versión, APP_SHELL, modulepreload) y capturas.mjs
tests/                unit, integration, smoke (Chrome real) y fixtures
```

## Reglas que el código cumple
- **Nada de `innerHTML` con datos.** Desde 6.3 todo, incluidas las pantallas originales, se arma con `h()` y
  `s()` de `js/ui/dom.js`, que crean nodos y texto. El análisis local del mes se guarda como texto
  con un formato mínimo (`##`, `-`, `**`) y se pinta con `markdownANodos`; los reportes viejos
  guardados como HTML se rehacen al abrirlos.
- **Saldos calculados, nunca guardados.** Cuentas, bolsillos, metas y CDT suman sus movimientos.
- **`js/domain/` no toca el DOM ni el almacenamiento**: por eso tiene cobertura ≥ 85 %.
- **Montos enteros en pesos** (`aEntero`).
- **Los datos se reemplazan solo con `ponerDatos`** (`js/pantallas/base.js`): un módulo no puede
  reasignar una variable de otro, y `tests/unit/imports.test.js` revisa que cada import exista.

## Arranque
1. `js/tema.js` (síncrono) pone el tema y, si la app está dentro de un iframe ajeno, la oculta.
2. Mientras carga, el CSS solo deja ver Inicio y mantiene `#principal` invisible: así la pantalla
   no salta cuando JavaScript la llena (CLS 0,01).
3. `js/app.js` carga los datos, migra si hace falta y llama a `iniciarInterfaz` (`js/ui/principal.js`):
   navegación, PIN o huella, cobros programados, primer pintado completo y `html.app-lista`.
4. Después: service worker, sincronización con el script y copia automática si toca.

## Copias
- **Archivo** (`js/ui/copias.js` + `js/services/backup.js`): JSON, cifrado opcional AES-GCM con
  PBKDF2. Nunca incluye token, PIN, llave de huella ni la frase de la copia automática.
- **En tu Google** (`js/services/copia_nube.js`): el mismo cifrado, con una frase guardada solo en
  el celular. Viaja al script de ingesta (`backup_put`), que la parte en trozos de 45.000
  caracteres en la pestaña "Copias" de su hoja y conserva las 4 más recientes. Ver
  [API_INGESTA](API_INGESTA.md#copias-cifradas-63).

## Versiones
`npm run release -- x.y.z` escribe la versión en los cuatro archivos que la llevan y rehace
`APP_SHELL` y los `modulepreload` de `index.html` desde los archivos reales. `tests/unit/release.test.js`
falla si algo quedó desactualizado.

## Calidad
`npm run check` (lint + pruebas con cobertura), `npm run test:smoke` (Chrome, 320 a 390 px) y
Lighthouse con presupuestos (`lighthouserc.json`). GitHub Actions corre todo en cada cambio y cada
mañana, y verifica el sitio publicado (`npm run test:vivo`).
