/**
 * Versión para publicar (dist/). El código fuente sigue en módulos separados; aquí:
 * - js/app.js se empaqueta con todos sus módulos en UN archivo minificado. Con ~60 módulos el
 *   celular pedía 60 archivos antes de pintar: Lighthouse lo veía como el freno del LCP.
 * - CSS, js/tema.js y service-worker.js se minifican.
 * - index.html pierde los modulepreload (ya no hay módulos que precargar) y el APP_SHELL del
 *   service worker queda solo con lo que dist/ sirve de verdad.
 *   npm run build
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(RAIZ, 'dist');
// Lo que el navegador necesita; nada de pruebas, docs, scripts ni node_modules.
const ARCHIVOS = ['index.html', 'manifest.json', 'service-worker.js', '_headers', '.nojekyll'];
const CARPETAS = ['css', 'icons', 'fonts', 'data'];
// En la caché sin conexión, del JS solo hacen falta: el paquete, tema.js (script clásico) y los
// JSON que se leen con fetch.
const JS_SUELTOS = (ruta) => ruta === 'js/tema.js' || ruta.endsWith('.json');

const listar = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listar(join(dir, e.name)) : [join(dir, e.name)],
  );

export async function construir({ salida = DIST } = {}) {
  rmSync(salida, { recursive: true, force: true });
  mkdirSync(salida, { recursive: true });
  for (const f of ARCHIVOS) cpSync(join(RAIZ, f), join(salida, f));
  for (const d of CARPETAS) cpSync(join(RAIZ, d), join(salida, d), { recursive: true });
  // Los módulos sueltos también van (minificados), aunque la app ya no los pide: así un import
  // directo (como el de las pruebas) sigue sirviendo. No entran en la caché sin conexión.
  cpSync(join(RAIZ, 'js'), join(salida, 'js'), { recursive: true });
  const fuenteJs = listar(join(RAIZ, 'js'))
    .filter((f) => f.endsWith('.js'))
    .reduce((n, f) => n + statSync(f).size, 0);
  await build({
    entryPoints: [join(RAIZ, 'js/app.js')],
    outfile: join(salida, 'js/app.js'),
    bundle: true,
    format: 'esm',
    minify: true,
    target: 'es2020',
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'silent',
  });

  // index.html: sin modulepreload.
  const html = join(salida, 'index.html');
  writeFileSync(
    html,
    readFileSync(html, 'utf8').replace(/<!-- modulepreload: [^>]*-->[\s\S]*?<!-- \/modulepreload -->\n?/, ''),
  );
  // service-worker.js: APP_SHELL solo con lo que existe en dist/.
  const sw = join(salida, 'service-worker.js');
  const swTexto = readFileSync(sw, 'utf8');
  const bloque = swTexto.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  const enShell = [...bloque[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const quedan = enShell.filter(
    (f) => f === './' || !f.startsWith('./js/') || f === './js/app.js' || JS_SUELTOS(f.slice(2)),
  );
  writeFileSync(
    sw,
    swTexto.replace(bloque[0], `const APP_SHELL = [\n${quedan.map((f) => `  '${f}',`).join('\n')}\n];`),
  );

  let antes = fuenteJs;
  let despues = 0;
  for (const ruta of listar(salida)) {
    const ext = ruta.endsWith('.js') ? 'js' : ruta.endsWith('.css') ? 'css' : null;
    if (!ext) continue;
    if (relative(salida, ruta) === 'js/app.js') {
      despues += statSync(ruta).size; // ya empaquetado y minificado
      continue;
    }
    const fuente = readFileSync(ruta, 'utf8');
    // js/tema.js y service-worker.js son scripts clásicos; el resto, módulos.
    const clasico = /(^|\/)(tema|service-worker)\.js$/.test(relative(salida, ruta));
    const r = await transform(fuente, {
      loader: ext,
      minify: true,
      target: ext === 'js' ? 'es2020' : 'chrome100',
      format: ext === 'js' && !clasico ? 'esm' : undefined,
      legalComments: 'none',
      charset: 'utf8',
    });
    writeFileSync(ruta, r.code);
    // Se cuenta lo que el celular descarga de verdad (no los módulos sueltos de reserva).
    if (ext === 'css') antes += Buffer.byteLength(fuente);
    if (ext === 'css' || clasico) despues += Buffer.byteLength(r.code);
  }
  return { antes, despues, archivos: listar(salida).length, shell: quedan.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = await construir();
  const kb = (n) => `${Math.round(n / 1024)} KB`;
  console.log(
    `dist/: ${r.archivos} archivos (${r.shell} en caché sin conexión); JS y CSS de ${kb(r.antes)} a ${kb(r.despues)}.`,
  );
  if (!statSync(join(DIST, 'index.html')).isFile()) process.exit(1);
}
