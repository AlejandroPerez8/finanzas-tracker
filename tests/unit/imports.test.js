/**
 * Cada import relativo de la app apunta a un archivo que existe y que exporta ese nombre.
 * El navegador solo lo descubre al abrir la app (y entonces no arranca); aquí falla antes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as espree from 'espree';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const archivos = (dir) =>
  readdirSync(join(RAIZ, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? archivos(`${dir}/${e.name}`) : e.name.endsWith('.js') ? [`${dir}/${e.name}`] : [],
  );

const ast = (ruta) =>
  espree.parse(readFileSync(join(RAIZ, ruta), 'utf8'), { ecmaVersion: 2024, sourceType: 'module' });

const exportsDe = new Map();
function exportados(ruta) {
  if (!exportsDe.has(ruta)) {
    const nombres = new Set();
    for (const n of ast(ruta).body) {
      if (n.type !== 'ExportNamedDeclaration') continue;
      const d = n.declaration;
      if (d?.id) nombres.add(d.id.name);
      for (const v of d?.declarations ?? []) nombres.add(v.id.name);
      for (const s of n.specifiers) nombres.add(s.exported.name);
    }
    exportsDe.set(ruta, nombres);
  }
  return exportsDe.get(ruta);
}

test('imports: todos los módulos de js/ resuelven a archivos y nombres que existen', () => {
  const errores = [];
  for (const ruta of archivos('js').filter((f) => f !== 'js/tema.js')) {
    for (const n of ast(ruta).body) {
      if (n.type !== 'ImportDeclaration' || !n.source.value.startsWith('.')) continue;
      const destino = relative(RAIZ, join(RAIZ, dirname(ruta), n.source.value));
      if (!existsSync(join(RAIZ, destino))) {
        errores.push(`${ruta}: no existe ${n.source.value}`);
        continue;
      }
      if (!destino.endsWith('.js')) continue;
      for (const s of n.specifiers) {
        if (s.type === 'ImportSpecifier' && !exportados(destino).has(s.imported.name))
          errores.push(`${ruta}: ${destino} no exporta ${s.imported.name}`);
      }
    }
  }
  assert.deepEqual(errores, []);
});
