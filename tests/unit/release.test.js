import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  prepararVersion,
  archivosAppShell,
  bloqueAppShell,
  bloqueModulepreload,
  compararVersiones,
} from '../../scripts/release.mjs';

const leer = (ruta) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8');

test('release: la versión es la misma en todos los archivos', () => {
  const version = JSON.parse(leer('package.json')).version;
  const lock = JSON.parse(leer('package-lock.json'));
  assert.equal(lock.version, version, 'package-lock.json');
  assert.equal(lock.packages[''].version, version, 'package-lock.json packages[""]');
  assert.match(leer('service-worker.js'), new RegExp(`const VERSION = '${version}';`), 'service-worker.js');
  assert.match(leer('js/ui/panel.js'), new RegExp(`VERSION_APP = '${version}';`), 'panel.js');
  assert.match(
    leer('CHANGELOG.md'),
    new RegExp(`^## ${version.replace(/\./g, '\\.')}$`, 'm'),
    'CHANGELOG.md',
  );
});

test('release: APP_SHELL del service worker es justo lo que genera el script', () => {
  const sw = leer('service-worker.js');
  assert.ok(
    sw.includes(bloqueAppShell(archivosAppShell())),
    'APP_SHELL desactualizado: corre "npm run release -- <versión actual>"',
  );
});

test('release: index.html precarga justo los módulos que existen', () => {
  assert.ok(
    leer('index.html').includes(bloqueModulepreload()),
    'lista de modulepreload desactualizada: corre "npm run release -- <versión actual>"',
  );
});

test('release: cambia la versión en los 4 archivos sin tocar dependencias', () => {
  const actual = JSON.parse(leer('package.json')).version;
  const [a, b, c] = actual.split('.').map(Number);
  const nueva = `${a}.${b}.${c + 1}`;
  const cambios = prepararVersion(nueva);
  assert.equal(JSON.parse(cambios['package.json']).version, nueva);
  const lock = JSON.parse(cambios['package-lock.json']);
  assert.equal(lock.version, nueva);
  assert.equal(lock.packages[''].version, nueva);
  // Las versiones de las dependencias no cambian.
  const antes = JSON.parse(leer('package-lock.json')).packages['node_modules/eslint']?.version;
  assert.equal(lock.packages['node_modules/eslint']?.version, antes);
  assert.match(cambios['service-worker.js'], new RegExp(`const VERSION = '${nueva}';`));
  assert.match(cambios['js/ui/panel.js'], new RegExp(`VERSION_APP = '${nueva}';`));
  assert.throws(() => prepararVersion('6.3'), /inválida/);
  assert.throws(() => prepararVersion('0.0.1'), /menor/);
  assert.ok(compararVersiones('6.10.0', '6.9.9') > 0);
});
