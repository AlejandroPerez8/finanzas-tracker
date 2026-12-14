import test from 'node:test';
import assert from 'node:assert/strict';
import { crearMock, TOKEN_MOCK } from '../../integraciones/apps_script/mock/server.js';
import { crearCliente } from '../../js/services/sync.js';
import { migrar } from '../../js/services/migraciones.js';
import { exportable } from '../../js/services/backup.js';
import {
  subirCopia,
  listarCopias,
  bajarCopia,
  tocaCopiaNube,
  copiaNubeLista,
  validarFrase,
  nombreCopia,
  nombreValido,
  DIAS_COPIA_NUBE,
  tocaVerificar,
  verificarUltimaCopia,
  DIAS_VERIFICACION,
} from '../../js/services/copia_nube.js';

const FRASE = 'mi frase larga de prueba';

async function escenario(t) {
  const { servidor, estado } = crearMock();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  t.after(() => servidor.close());
  const url = `http://127.0.0.1:${servidor.address().port}/exec`;
  const { datos } = migrar({
    accounts: [{ id: 'a', name: 'Ahorros', type: 'Ahorros', startBalance: 250000 }],
    transactions: [
      { id: 't1', type: 'expense', amount: 18000, date: '2026-12-01', accountId: 'a', category: 'Comida' },
    ],
  });
  datos.settings.ingesta = { ...datos.settings.ingesta, activa: true, url, token: TOKEN_MOCK };
  datos.settings.copiaNube = { activa: true, frase: FRASE };
  const cliente = crearCliente({ url, token: TOKEN_MOCK, esperar: async () => {}, timeoutMs: 5000 });
  return { estado, datos, cliente };
}

test('copia en la nube: sube cifrada, se lista y se restaura igual', async (t) => {
  const { estado, datos, cliente } = await escenario(t);
  const ahora = new Date('2026-12-14T15:00:00Z');
  const r = await subirCopia({ cliente, datos, ahora });
  assert.equal(r.nombre, 'finanzas-2026-12-14.cifrado.json');
  assert.equal(datos.settings.copiaNube.ultima, ahora.toISOString());
  assert.equal(datos.settings.ultimaCopia, ahora.toISOString(), 'cuenta como copia reciente');

  // Lo que llega al script no se puede leer: ni montos, ni nombres, ni la frase.
  const guardado = estado.copias[0].contenido;
  assert.equal(JSON.parse(guardado).formato, 'finanzas-cifrado-v1');
  for (const secreto of ['Ahorros', '18000', FRASE, TOKEN_MOCK])
    assert.ok(!guardado.includes(secreto), secreto);

  const lista = await listarCopias(cliente);
  assert.equal(lista.length, 1);
  const restaurada = await bajarCopia(cliente, lista[0].id, FRASE);
  assert.deepEqual(restaurada.transactions, exportable(datos).transactions);
  assert.equal(restaurada.settings.copiaNube, undefined, 'la frase no viaja dentro de la copia');
  assert.equal(restaurada.settings.ingesta?.token, undefined);

  await assert.rejects(bajarCopia(cliente, lista[0].id, 'otra frase cualquiera'), /Clave incorrecta/);
  await assert.rejects(bajarCopia(cliente, 'no-existe-1234', FRASE), /No se encontró/);
});

test('copia en la nube: cuándo toca y qué se necesita', () => {
  const settings = {
    ingesta: { url: 'https://script.google.com/macros/s/x/exec', token: 'x'.repeat(40) },
    copiaNube: { activa: true, frase: FRASE },
  };
  const ahora = new Date('2026-12-14T12:00:00Z');
  assert.equal(copiaNubeLista(settings), true);
  assert.equal(tocaCopiaNube(settings, ahora), true, 'nunca se ha hecho');
  settings.copiaNube.ultima = new Date(ahora - (DIAS_COPIA_NUBE - 1) * 86400000).toISOString();
  assert.equal(tocaCopiaNube(settings, ahora), false);
  settings.copiaNube.ultima = new Date(ahora - DIAS_COPIA_NUBE * 86400000).toISOString();
  assert.equal(tocaCopiaNube(settings, ahora), true);
  assert.equal(
    tocaCopiaNube({ ...settings, copiaNube: { ...settings.copiaNube, activa: false } }, ahora),
    false,
  );
  assert.equal(tocaCopiaNube({ copiaNube: settings.copiaNube }, ahora), false, 'sin script no hay copia');
  assert.throws(() => validarFrase('corta'), /al menos 12/);
  assert.equal(validarFrase(FRASE), FRASE);
  // Medianoche en Bogotá: el nombre usa el día de Bogotá, no el de UTC.
  assert.equal(nombreCopia(new Date('2026-12-15T03:00:00Z')), 'finanzas-2026-12-14.cifrado.json');
  assert.equal(nombreValido('finanzas-2026-12-14.cifrado.json'), true);
  assert.equal(nombreValido('../finanzas.json'), false);
});

test('copia en la nube: el script solo conserva las 4 más recientes', async (t) => {
  const { datos, cliente } = await escenario(t);
  for (const dia of [1, 8, 15, 22, 29])
    await subirCopia({
      cliente,
      datos,
      ahora: new Date(`2026-11-${String(dia).padStart(2, '0')}T15:00:00Z`),
    });
  const lista = await listarCopias(cliente);
  assert.deepEqual(
    lista.map((c) => c.nombre.slice(9, 19)),
    ['2026-11-29', '2026-11-22', '2026-11-15', '2026-11-08'],
  );
});

test('copia en la nube: verificación mensual sin tocar los datos', async (t) => {
  const { estado, datos, cliente } = await escenario(t);
  const ahora = new Date('2026-12-14T15:00:00Z');
  assert.equal(tocaVerificar(datos.settings, ahora), false, 'sin copia no hay qué revisar');
  await assert.rejects(verificarUltimaCopia({ cliente, datos, ahora }), /No hay ninguna copia/);
  await subirCopia({ cliente, datos, ahora });
  assert.equal(tocaVerificar(datos.settings, ahora), true, 'la primera copia se revisa enseguida');

  const antes = JSON.stringify(datos.transactions);
  const v = await verificarUltimaCopia({ cliente, datos, ahora });
  assert.deepEqual(
    { nombre: v.nombre, movimientos: v.movimientos, cuentas: v.cuentas },
    { nombre: 'finanzas-2026-12-14.cifrado.json', movimientos: 1, cuentas: 1 },
  );
  assert.equal(JSON.stringify(datos.transactions), antes, 'no cambia nada');
  assert.equal(tocaVerificar(datos.settings, new Date(+ahora + (DIAS_VERIFICACION - 1) * 86400000)), false);
  assert.equal(tocaVerificar(datos.settings, new Date(+ahora + DIAS_VERIFICACION * 86400000)), true);

  // Una copia dañada en la hoja se detecta y no se marca como verificada.
  const paquete = JSON.parse(estado.copias[0].contenido);
  paquete.datos = paquete.datos.slice(0, -8) + 'AAAAAAAA';
  estado.copias[0].contenido = JSON.stringify(paquete);
  await assert.rejects(
    verificarUltimaCopia({ cliente, datos, ahora: new Date(+ahora + 1000) }),
    /Clave incorrecta/,
  );
  assert.equal(datos.settings.copiaNube.verificada.fecha, ahora.toISOString(), 'conserva la última buena');
});
