#!/usr/bin/env node
/**
 * Imprime las notas de una versión tal como están en CHANGELOG.md (la sección "## X.Y.Z").
 * Lo usa el flujo "version" para publicar la versión en GitHub. Falla si la sección no existe:
 * así ninguna versión sale sin explicar qué cambió.
 *   node scripts/notas_version.mjs 6.5.1
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function notasDe(changelog, version) {
  const lineas = changelog.split('\n');
  const inicio = lineas.findIndex((l) => l.trim() === `## ${version}`);
  if (inicio < 0) throw new Error(`CHANGELOG.md no tiene la sección "## ${version}"`);
  let fin = lineas.findIndex((l, i) => i > inicio && /^## /.test(l));
  if (fin < 0) fin = lineas.length;
  const notas = lineas
    .slice(inicio + 1, fin)
    .join('\n')
    .trim();
  if (!notas) throw new Error(`La sección "## ${version}" del CHANGELOG está vacía`);
  return notas;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = process.argv[2];
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
    console.error('Uso: node scripts/notas_version.mjs X.Y.Z');
    process.exit(1);
  }
  const raiz = new URL('..', import.meta.url);
  try {
    console.log(notasDe(readFileSync(new URL('CHANGELOG.md', raiz), 'utf8'), version));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
