import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { notasDe } from '../../scripts/notas_version.mjs';

const ejemplo = '# Cambios\n\n## 2.0.0\n### Nuevo\n- B\n\n## 1.0.0\n- A\n';

test('notas de versión: toma solo su sección del CHANGELOG', () => {
  assert.equal(notasDe(ejemplo, '2.0.0'), '### Nuevo\n- B');
  assert.equal(notasDe(ejemplo, '1.0.0'), '- A');
  assert.throws(() => notasDe(ejemplo, '3.0.0'), /no tiene la sección/);
  assert.throws(() => notasDe('## 1.0.0\n\n## 0.9.0\n- x', '1.0.0'), /vacía/);
});

test('notas de versión: la versión actual del package.json tiene notas', () => {
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const changelog = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8');
  assert.ok(notasDe(changelog, version).length > 20, `CHANGELOG sin notas para ${version}`);
});

test('notas de versión: lee el CHANGELOG de otro archivo (versiones anteriores)', async () => {
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const archivo = join(mkdtempSync(join(tmpdir(), 'notas-')), 'CHANGELOG.md');
  writeFileSync(archivo, ejemplo);
  const script = new URL('../../scripts/notas_version.mjs', import.meta.url).pathname;
  assert.equal(
    execFileSync('node', [script, '1.0.0', '--changelog', archivo], { encoding: 'utf8' }).trim(),
    '- A',
  );
});
