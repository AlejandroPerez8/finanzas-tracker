import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('../../', import.meta.url));
const listar = (dir) =>
  readdirSync(join(raiz, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listar(`${dir}/${e.name}`) : [`${dir}/${e.name}`],
  );

test('service worker: todo módulo y recurso de la app está en la caché offline', () => {
  const sw = readFileSync(join(raiz, 'service-worker.js'), 'utf8');
  const enCache = new Set([...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]));
  const necesarios = [
    ...listar('js').filter((f) => /\.(js|json)$/.test(f)),
    ...listar('css'),
    'data/comercios.json',
    'index.html',
    'manifest.json',
    // Íconos del manifiesto: si cambian de nombre sin entrar en la caché, la app instalada no los ve.
    ...[...readFileSync(join(raiz, 'manifest.json'), 'utf8').matchAll(/"src": "\.\/([^"]+)"/g)].map(
      (m) => m[1],
    ),
  ];
  const faltan = necesarios.filter((f) => !enCache.has(f));
  assert.deepEqual(faltan, [], 'sin estos, la app falla sin conexión');
  const inexistentes = [...enCache].filter((f) => f && !existsSync(join(raiz, f)));
  assert.deepEqual(inexistentes, [], 'la caché pide archivos que no existen y la instalación fallaría');
});
