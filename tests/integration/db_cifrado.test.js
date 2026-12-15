import test from 'node:test';
import assert from 'node:assert/strict';

// Node no tiene IndexedDB: db.js usa solo localStorage, que aquí es un Map en memoria.
const almacen = new Map();
globalThis.localStorage = {
  getItem: (k) => (almacen.has(k) ? almacen.get(k) : null),
  setItem: (k, v) => almacen.set(k, String(v)),
  removeItem: (k) => almacen.delete(k),
  key: (i) => [...almacen.keys()][i] ?? null,
  get length() {
    return almacen.size;
  },
};

const db = await import('../../js/db.js');
const { migrar } = await import('../../js/services/migraciones.js');

const IT = { iteraciones: 1000 };
const conDatos = () => {
  const datos = migrar({}).datos;
  datos.accounts.push({ id: 'c1', name: 'Ahorros Secretos', startBalance: 4321000 });
  return datos;
};

test('db cifrada: activar, reabrir con PIN, guardar cifrado y desactivar', async () => {
  almacen.clear();
  const datos = conDatos();
  await db.guardar(datos);
  // Un respaldo viejo sin cifrar (como el que deja una migración) debe desaparecer al activar.
  almacen.set('finance-data.respaldo.v3', JSON.stringify({ accounts: [{ name: 'Ahorros Secretos' }] }));

  await db.activarCifrado(datos, '2468', IT);
  assert.ok(db.cifradoActivo());
  const guardado = almacen.get(db.CLAVE_DATOS);
  assert.ok(
    !guardado.includes('Ahorros Secretos') && !guardado.includes('4321000'),
    'nada legible en el celular',
  );
  assert.equal(almacen.has('finance-data.respaldo.v3'), false, 'respaldo sin cifrar borrado');

  // Guardar después de activar sigue cifrando.
  datos.accounts[0].name = 'Ahorros Secretos 2';
  await db.guardar(datos);
  assert.ok(!almacen.get(db.CLAVE_DATOS).includes('Ahorros Secretos 2'));

  // "Reabrir la app": cargar avisa que está bloqueado y el PIN lo abre.
  const carga = await db.cargar();
  assert.equal(carga.datos, null);
  assert.ok(carga.bloqueado);
  assert.equal(await db.claveConPin(carga.bloqueado, '1357'), null, 'PIN equivocado');
  const clave = await db.claveConPin(carga.bloqueado, '2468');
  const abierta = await db.abrirCifrados(carga.bloqueado, clave);
  assert.equal(abierta.error, null);
  assert.equal(abierta.datos.accounts[0].name, 'Ahorros Secretos 2');

  // Cambiar el PIN: el viejo deja de abrir, el nuevo abre.
  await db.cambiarPinCifrado(abierta.datos, '97531', IT);
  const tras = JSON.parse(almacen.get(db.CLAVE_DATOS));
  assert.equal(await db.claveConPin(tras, '2468'), null);
  assert.ok(await db.claveConPin(tras, '97531'));

  // Desactivar deja los datos legibles otra vez.
  await db.desactivarCifrado(abierta.datos);
  assert.equal(db.cifradoActivo(), false);
  assert.equal(JSON.parse(almacen.get(db.CLAVE_DATOS)).accounts[0].name, 'Ahorros Secretos 2');
  await assert.rejects(db.activarCifrado(abierta.datos, '12'), /4 a 8 dígitos/);
  assert.equal(db.cifradoActivo(), false, 'un PIN inválido no deja nada a medias');
});

test('db cifrada: huella como segunda llave y borrado total', async () => {
  almacen.clear();
  const datos = conDatos();
  await db.activarCifrado(datos, '8080', IT);
  const prf = crypto.getRandomValues(new Uint8Array(32));
  await db.agregarHuellaCifrado(datos, prf, { id: 'abc', transportes: ['internal'], salPrf: 'c2Fs' });
  assert.equal(db.huellaEnCifrado().id, 'abc');
  const { abrirConHuella } = await import('../../js/services/cifrado_local.js');
  const paquete = JSON.parse(almacen.get(db.CLAVE_DATOS));
  const abierta = await db.abrirCifrados(paquete, await abrirConHuella(paquete, prf));
  assert.equal(abierta.datos.accounts[0].name, 'Ahorros Secretos');

  await db.quitarHuellaCifrado(datos);
  assert.equal(db.huellaEnCifrado(), null);
  assert.equal(JSON.parse(almacen.get(db.CLAVE_DATOS)).huella, undefined);

  almacen.set('finance-data.respaldo.v4', almacen.get(db.CLAVE_DATOS));
  almacen.set('finanzas-tema', 'oscuro');
  await db.borrarTodo();
  assert.equal(db.cifradoActivo(), false);
  assert.deepEqual([...almacen.keys()], ['finanzas-tema'], 'solo quedan preferencias que no son datos');
  const vacia = await db.cargar();
  assert.equal(vacia.bloqueado, undefined);
  assert.deepEqual(vacia.datos.accounts, []);
});

test('db cifrada: datos cifrados de un esquema viejo se migran y siguen cifrados', async () => {
  almacen.clear();
  const datos = conDatos();
  await db.activarCifrado(datos, '4444', IT);
  // Simula datos cifrados con un schemaVersion anterior.
  const { cifrarLocal, sobreDe } = await import('../../js/services/cifrado_local.js');
  const paquete = JSON.parse(almacen.get(db.CLAVE_DATOS));
  const clave = await db.claveConPin(paquete, '4444');
  const viejo = { ...datos, schemaVersion: 1 };
  almacen.set(
    db.CLAVE_DATOS,
    JSON.stringify(await cifrarLocal(sobreDe(paquete), clave, JSON.stringify(viejo))),
  );
  await db.desactivarCifrado(datos).catch(() => {}); // reinicia el estado en memoria como al recargar
  almacen.set(
    db.CLAVE_DATOS,
    JSON.stringify(await cifrarLocal(sobreDe(paquete), clave, JSON.stringify(viejo))),
  );

  const carga = await db.cargar();
  const abierta = await db.abrirCifrados(carga.bloqueado, await db.claveConPin(carga.bloqueado, '4444'));
  assert.equal(abierta.error, null);
  assert.equal(abierta.migro, true);
  assert.equal(
    almacen.get('finance-data.respaldo.v1').includes('Ahorros Secretos'),
    false,
    'respaldo cifrado',
  );
  assert.equal(almacen.get(db.CLAVE_DATOS).includes('Ahorros Secretos'), false, 'datos migrados cifrados');
});
