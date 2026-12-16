/**
 * Prepara una versión en un solo paso:
 *   npm run release -- 6.3.0          (o --revisar para ver qué cambiaría sin escribir nada)
 *
 * 1. Cambia la versión en package.json, package-lock.json, service-worker.js y js/ui/panel.js.
 *    También rehace en index.html la lista de módulos que se precargan.
 * 2. Rehace APP_SHELL del service worker a partir de los archivos reales (antes era a mano:
 *    un módulo nuevo que se olvidara dejaba la app rota sin conexión).
 * 3. Avisa si CHANGELOG.md no tiene la sección de esa versión.
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const RE_VERSION = /^\d+\.\d+\.\d+$/;

const leer = (raiz, ruta) => readFileSync(join(raiz, ruta), 'utf8');

function listar(raiz, dir, filtro) {
  return readdirSync(join(raiz, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? listar(raiz, `${dir}/${e.name}`, filtro) : [`${dir}/${e.name}`]))
    .filter(filtro)
    .sort();
}

/** Archivos que la app necesita para abrir sin conexión. */
export function archivosAppShell(raiz = RAIZ) {
  const iconos = [...leer(raiz, 'manifest.json').matchAll(/"src": "\.\/([^"]+)"/g)].map((m) => m[1]);
  return [
    '',
    'index.html',
    'manifest.json',
    ...listar(raiz, 'css', (f) => f.endsWith('.css')),
    ...[...new Set(iconos)].sort(),
    'data/comercios.json',
    ...listar(raiz, 'fonts', (f) => f.endsWith('.woff2')),
    ...listar(raiz, 'js', (f) => /\.(js|json)$/.test(f)),
  ].map((f) => `./${f}`);
}

/** Bloque `const APP_SHELL = [...]` con un archivo por línea (fácil de revisar en un diff). */
export function bloqueAppShell(archivos) {
  return `const APP_SHELL = [\n${archivos.map((f) => `  '${f}',`).join('\n')}\n];`;
}

/**
 * <link rel="modulepreload"> de todos los módulos: el navegador los pide en paralelo en vez de
 * descubrirlos de a uno al leer cada import (en 4G lento eso eran varios viajes de ida y vuelta).
 */
export function bloqueModulepreload(raiz = RAIZ) {
  const modulos = listar(raiz, 'js', (f) => f.endsWith('.js') && f !== 'js/tema.js' && f !== 'js/app.js');
  return [
    '<!-- modulepreload: lo escribe "npm run release" -->',
    ...modulos.map((f) => `<link rel="modulepreload" href="./${f}">`),
    '<!-- /modulepreload -->',
  ].join('\n');
}
const RE_MODULEPRELOAD = /<!-- modulepreload: [^>]*-->[\s\S]*?<!-- \/modulepreload -->/;

export function compararVersiones(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** Devuelve { ruta: contenidoNuevo } sin escribir nada. */
export function prepararVersion(version, raiz = RAIZ) {
  if (!RE_VERSION.test(version)) throw new Error(`Versión inválida: "${version}" (usa 6.3.0)`);
  const paquete = JSON.parse(leer(raiz, 'package.json'));
  if (compararVersiones(version, paquete.version) < 0)
    throw new Error(`La versión ${version} es menor que la actual (${paquete.version})`);

  const cambios = {};
  cambios['package.json'] = leer(raiz, 'package.json').replace(/("version":\s*")[^"]+(")/, `$1${version}$2`);
  // En el lock, la versión del proyecto aparece arriba y en packages[""].
  let veces = 0;
  cambios['package-lock.json'] = leer(raiz, 'package-lock.json').replace(
    /("version":\s*")[^"]+(")/g,
    (todo, a, b) => (veces++ < 2 ? `${a}${version}${b}` : todo),
  );
  const sw = leer(raiz, 'service-worker.js');
  if (!/const APP_SHELL = \[[\s\S]*?\];/.test(sw))
    throw new Error('No encontré APP_SHELL en service-worker.js');
  cambios['service-worker.js'] = sw
    .replace(/const VERSION = '[^']+';/, `const VERSION = '${version}';`)
    .replace(/const APP_SHELL = \[[\s\S]*?\];/, bloqueAppShell(archivosAppShell(raiz)));
  const html = leer(raiz, 'index.html');
  if (!RE_MODULEPRELOAD.test(html)) throw new Error('No encontré el bloque modulepreload en index.html');
  cambios['index.html'] = html.replace(RE_MODULEPRELOAD, bloqueModulepreload(raiz));
  cambios['js/ui/panel.js'] = leer(raiz, 'js/ui/panel.js').replace(
    /export const VERSION_APP = '[^']+';/,
    `export const VERSION_APP = '${version}';`,
  );
  return cambios;
}

// Comparación por líneas, sin armar una expresión regular con la versión (CodeQL).
export const changelogTiene = (version, raiz = RAIZ) =>
  leer(raiz, 'CHANGELOG.md')
    .split('\n')
    .some((linea) => linea.trim() === `## ${version}`);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = process.argv[2];
  const soloRevisar = process.argv.includes('--revisar');
  try {
    const cambios = prepararVersion(version ?? '');
    for (const [ruta, contenido] of Object.entries(cambios)) {
      const antes = leer(RAIZ, ruta);
      console.log(`${antes === contenido ? '  igual ' : '  cambia'}  ${ruta}`);
      if (!soloRevisar) writeFileSync(join(RAIZ, ruta), contenido);
    }
    if (!changelogTiene(version))
      console.warn(`\n⚠ CHANGELOG.md no tiene "## ${version}": escribe qué cambió antes de publicar.`);
    console.log(
      soloRevisar
        ? '\nSolo revisión: no se escribió nada.'
        : `\nListo. Corre "npm run check" y "npm run test:smoke", y publica ${version}.`,
    );
  } catch (err) {
    console.error(`✖ ${err.message}`);
    process.exit(1);
  }
}
