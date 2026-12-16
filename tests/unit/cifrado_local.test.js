import test from 'node:test';
import assert from 'node:assert/strict';
import {
  crearSobre,
  abrirConPin,
  abrirConHuella,
  envolverConHuella,
  sinHuella,
  cifrarLocal,
  descifrarLocal,
  esCifradoLocal,
  sobreDe,
  FORMATO_LOCAL,
} from '../../js/services/cifrado_local.js';

// Iteraciones bajas solo para que las pruebas sean rápidas; la app usa 600.000.
const IT = 1000;
const texto = JSON.stringify({ accounts: [{ id: 'a', name: 'Cuenta Secreta', startBalance: 777000 }] });

test('cifrado local: el PIN abre, otro PIN no, y no queda nada legible', async () => {
  const { claveDatos, sobre } = await crearSobre('482913', IT);
  const paquete = await cifrarLocal(sobre, claveDatos, texto);
  assert.equal(paquete.formato, FORMATO_LOCAL);
  assert.ok(esCifradoLocal(paquete));
  const guardado = JSON.stringify(paquete);
  for (const secreto of ['Cuenta Secreta', '777000', '482913'])
    assert.ok(!guardado.includes(secreto), secreto);

  const clave = await abrirConPin(paquete, '482913');
  assert.equal(await descifrarLocal(paquete, clave), texto);
  assert.equal(await abrirConPin(paquete, '482914'), null, 'otro PIN no desenvuelve la clave');
  assert.equal(await abrirConPin(paquete, ''), null);

  // Guardar otra vez reutiliza el mismo sobre: el mismo PIN sigue abriendo.
  const otraVez = await cifrarLocal(sobreDe(paquete), clave, JSON.stringify({ accounts: [] }));
  assert.notEqual(otraVez.iv, paquete.iv, 'IV nuevo en cada guardado');
  assert.equal(await descifrarLocal(otraVez, await abrirConPin(otraVez, '482913')), '{"accounts":[]}');
});

test('cifrado local: la huella (PRF) abre igual que el PIN, y se puede quitar', async () => {
  const { claveDatos, sobre } = await crearSobre('1234', IT);
  const prf = crypto.getRandomValues(new Uint8Array(32));
  const conHuella = await envolverConHuella(sobre, claveDatos, prf, { id: 'cred1', transportes: ['internal'], salPrf: 'c2Fs' });
  const paquete = await cifrarLocal(conHuella, claveDatos, texto);
  assert.equal(paquete.huella.id, 'cred1');
  assert.equal(await descifrarLocal(paquete, await abrirConHuella(paquete, prf)), texto);
  assert.equal(
    await abrirConHuella(paquete, crypto.getRandomValues(new Uint8Array(32))),
    null,
    'otra huella no',
  );
  assert.equal(
    await descifrarLocal(paquete, await abrirConPin(paquete, '1234')),
    texto,
    'el PIN sigue sirviendo',
  );

  const sinH = sinHuella(sobreDe(paquete));
  assert.equal(sinH.huella, undefined);
  assert.equal(await abrirConHuella(sinH, prf), null);
});

test('cifrado local: datos alterados o clave equivocada se detectan', async () => {
  const { claveDatos, sobre } = await crearSobre('5555', IT);
  const paquete = await cifrarLocal(sobre, claveDatos, texto);
  const alterado = { ...paquete, datos: paquete.datos.slice(0, -6) + 'AAAAAA' };
  await assert.rejects(descifrarLocal(alterado, claveDatos), /No se pudieron descifrar/);
  await assert.rejects(
    descifrarLocal(paquete, crypto.getRandomValues(new Uint8Array(32))),
    /No se pudieron descifrar/,
  );
  await assert.rejects(crearSobre('12ab'), /4 a 8 dígitos/);
  assert.equal(
    esCifradoLocal({ formato: 'finanzas-cifrado-v1', datos: 'x' }),
    false,
    'una copia no es el formato local',
  );
  assert.equal(esCifradoLocal(JSON.parse(texto)), false);
});
