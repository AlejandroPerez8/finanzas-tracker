import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aBase64Url,
  deBase64Url,
  derARaw,
  leerDatosAutenticador,
  verificarAsercion,
  nombreBiometria,
  avisoBiometria,
  llaveAntigua,
  pedirAlAbrir,
  activarBiometria,
  desbloquearConBiometria,
} from '../../js/services/biometria.js';
import {
  aBase64,
  deBase64,
  cifrar,
  descifrar,
  exportable,
  recordatorioCopia,
  DIAS_RECORDAR_COPIA,
} from '../../js/services/backup.js';

const { subtle } = globalThis.crypto;
const ORIGEN = 'https://alejandroperez8.github.io';
const RP = 'alejandroperez8.github.io';

/** r‖s (lo que firma WebCrypto) → DER, que es lo que entrega un autenticador WebAuthn. */
function rawADer(raw) {
  const entero = (bytes) => {
    let b = Array.from(bytes);
    while (b.length > 1 && b[0] === 0 && b[1] < 0x80) b.shift();
    if (b[0] >= 0x80) b = [0, ...b];
    return [0x02, b.length, ...b];
  };
  const cuerpo = [...entero(raw.slice(0, 32)), ...entero(raw.slice(32))];
  return new Uint8Array([0x30, cuerpo.length, ...cuerpo]);
}

/** Un "autenticador" de software: firma como lo haría Face ID. */
async function autenticador({ flags = 0x05, rpId = RP } = {}) {
  const par = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const guardada = { id: 'abc', clave: aBase64Url(await subtle.exportKey('spki', par.publicKey)), alg: -7 };
  async function firmar(desafio, { origen = ORIGEN, tipo = 'webauthn.get' } = {}) {
    const clientDataJSON = new TextEncoder().encode(
      JSON.stringify({ type: tipo, challenge: aBase64Url(desafio), origin: origen }),
    );
    const rpHash = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
    const authenticatorData = new Uint8Array(37);
    authenticatorData.set(rpHash);
    authenticatorData[32] = flags;
    const hashCliente = new Uint8Array(await subtle.digest('SHA-256', clientDataJSON));
    const firmado = new Uint8Array([...authenticatorData, ...hashCliente]);
    const raw = new Uint8Array(
      await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, par.privateKey, firmado),
    );
    return {
      clientDataJSON: clientDataJSON.buffer,
      authenticatorData: authenticatorData.buffer,
      signature: rawADer(raw).buffer,
    };
  }
  return { guardada, firmar };
}

const desafio = () => crypto.getRandomValues(new Uint8Array(32));
const esperado = (d) => ({ desafio: d, origen: ORIGEN, rpId: RP });

test('biometría: una firma válida de Face ID abre la app', async () => {
  const a = await autenticador();
  const d = desafio();
  assert.equal(await verificarAsercion(a.guardada, await a.firmar(d), esperado(d)), true);
});

test('biometría: rechaza desafío viejo, otro sitio, otra llave, firma alterada y sin verificación', async () => {
  const a = await autenticador();
  const d = desafio();
  await assert.rejects(verificarAsercion(a.guardada, await a.firmar(desafio()), esperado(d)), /desafío/);
  await assert.rejects(
    verificarAsercion(a.guardada, await a.firmar(d, { origen: 'https://estafa.example' }), esperado(d)),
    /otro sitio/,
  );
  await assert.rejects(
    verificarAsercion(a.guardada, await a.firmar(d, { tipo: 'webauthn.create' }), esperado(d)),
    /otro tipo/,
  );
  const otro = await autenticador({ rpId: 'estafa.example' });
  await assert.rejects(verificarAsercion(otro.guardada, await otro.firmar(d), esperado(d)), /otro sitio/);
  // Solo presencia (tocar), sin rostro ni huella: no basta.
  const sinUv = await autenticador({ flags: 0x01 });
  await assert.rejects(verificarAsercion(sinUv.guardada, await sinUv.firmar(d), esperado(d)), /no verificó/);
  // La firma de una llave distinta a la guardada.
  const intruso = await autenticador();
  await assert.rejects(verificarAsercion(a.guardada, await intruso.firmar(d), esperado(d)), /firma/);
  // Datos del autenticador alterados después de firmar (p. ej. marcar UV a mano).
  const r = await a.firmar(d);
  const alterado = new Uint8Array(r.authenticatorData);
  alterado[36] = 9;
  await assert.rejects(
    verificarAsercion(a.guardada, { ...r, authenticatorData: alterado.buffer }, esperado(d)),
    /firma/,
  );
});

test('biometría: DER con ceros a la izquierda y formatos raros', () => {
  const raw = new Uint8Array(64).fill(0x80);
  raw[0] = 0x00; // r empieza en 0: DER lo acorta, raw debe volver a 32 bytes
  assert.deepEqual(derARaw(rawADer(raw)), raw);
  assert.throws(() => derARaw(new Uint8Array([0x31, 0])), /formato/);
  assert.throws(() => leerDatosAutenticador(new Uint8Array(10)), /incompletos/);
  assert.deepEqual(
    deBase64Url(aBase64Url(new Uint8Array([251, 255, 0, 1]))),
    new Uint8Array([251, 255, 0, 1]),
  );
});

test('biometría: el nombre que ve el usuario según el equipo', () => {
  assert.equal(nombreBiometria('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'Face ID');
  assert.equal(nombreBiometria('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)'), 'Touch ID');
  // En Android no se promete el rostro: casi ningún rostro de Android sirve para WebAuthn.
  assert.equal(nombreBiometria('Mozilla/5.0 (Linux; Android 15)'), 'huella');
  assert.equal(nombreBiometria('Mozilla/5.0 (X11; Linux x86_64)'), 'huella o rostro');
  assert.match(avisoBiometria('Mozilla/5.0 (Linux; Android 15)'), /una sola vez el código del celular/);
  assert.equal(avisoBiometria('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), null);
  // En Android el aviso del sistema solo se abre al tocar el botón (si no, sale directo el código).
  assert.equal(pedirAlAbrir('Mozilla/5.0 (Linux; Android 15; 24117RK2CG)'), false);
  assert.equal(pedirAlAbrir('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), true);
});

test('biometría: la llave se pide al propio celular (sin QR ni "otro dispositivo")', async () => {
  const a = await autenticador();
  const loc = { hostname: RP, origin: ORIGEN };
  const opciones = {};
  const nav = {
    credentials: {
      create: async ({ publicKey }) => {
        opciones.crear = publicKey;
        return {
          rawId: new Uint8Array([105, 183]).buffer,
          response: {
            getPublicKey: () => deBase64Url(a.guardada.clave).buffer,
            getPublicKeyAlgorithm: () => -7,
            getTransports: () => ['internal', 'hybrid'],
          },
        };
      },
      get: async ({ publicKey }) => {
        opciones.pedir = publicKey;
        return { response: await a.firmar(publicKey.challenge) };
      },
    },
  };
  const guardada = await activarBiometria({ nav, loc });
  assert.deepEqual(opciones.crear.hints, ['client-device']);
  // Llave de acceso (Administrador de contraseñas de Google en Android), no la llave antigua.
  assert.equal(opciones.crear.authenticatorSelection.residentKey, 'required');
  assert.equal(opciones.crear.authenticatorSelection.requireResidentKey, true);
  assert.equal(opciones.crear.extensions.credProps, true);
  assert.equal(guardada.tipo, 'llave-acceso');
  assert.equal(llaveAntigua(guardada), false);
  assert.equal(llaveAntigua({ id: 'x', transportes: ['internal'] }), true, 'creada antes de 6.5');
  assert.equal(llaveAntigua(undefined), false);
  assert.equal(opciones.crear.authenticatorSelection.authenticatorAttachment, 'platform');
  assert.deepEqual(guardada.transportes, ['internal', 'hybrid']);
  assert.equal(await desbloquearConBiometria(guardada, { nav, loc }), true);
  assert.deepEqual(opciones.pedir.allowCredentials[0].transports, ['internal', 'hybrid']);
  assert.deepEqual(opciones.pedir.hints, ['client-device']);
  // Llaves activadas antes de 6.2.1 no guardaron transportes: se asume el propio equipo.
  const vieja = { ...guardada };
  delete vieja.transportes;
  await desbloquearConBiometria(vieja, { nav, loc });
  assert.deepEqual(opciones.pedir.allowCredentials[0].transports, ['internal']);
  nav.credentials.get = async () => null;
  await assert.rejects(desbloquearConBiometria(vieja, { nav, loc }), /Cancelado/);
});

test('copias: Base64 por trozos aguanta datos grandes (antes fallaba desde ~150 KB)', () => {
  const bytes = Uint8Array.from({ length: 3_000_000 }, (_, i) => (i * 31 + (i >> 8)) & 0xff);
  assert.deepEqual(deBase64(aBase64(bytes)), bytes);
  assert.equal(aBase64(new Uint8Array([1, 2, 3])), Buffer.from([1, 2, 3]).toString('base64'));
});

test('copias: una copia cifrada de ~1 MB (unos 5.000 movimientos) se cifra y se abre', async () => {
  const transactions = Array.from({ length: 5000 }, (_, i) => ({
    id: `t${i}`,
    type: 'expense',
    amount: 1000 + i,
    date: '2026-11-01',
    category: 'Mercado',
    comercio: `COMERCIO DE PRUEBA NUMERO ${i} CON NOMBRE LARGO`,
    note: 'nota de ejemplo para que el movimiento pese lo que pesa uno real',
  }));
  const datos = { schemaVersion: 3, accounts: [], transactions, settings: {} };
  assert.ok(JSON.stringify(datos).length > 900_000);
  const paquete = await cifrar(datos, 'clave-larga-de-prueba');
  const abierta = await descifrar(paquete, 'clave-larga-de-prueba');
  assert.equal(abierta.transactions.length, 5000);
  assert.equal(abierta.transactions[4999].comercio, transactions[4999].comercio);
});

test('copias: lo que pertenece al dispositivo no viaja (PIN, sal, Face ID)', () => {
  const copia = exportable({
    settings: {
      pinHash: 'h',
      pinSal: 's',
      biometria: { id: 'x' },
      apiKey: 'k',
      ingesta: { token: 't', url: 'u' },
    },
  });
  assert.deepEqual(copia.settings, { ingesta: {} });
});

test('copias: recordatorio a los 30 días, nunca si hay pocos datos, y "Más tarde" lo pospone', () => {
  const ahora = new Date('2026-12-05T12:00:00Z');
  const muchos = Array.from({ length: 12 }, (_, i) => ({ id: String(i) }));
  assert.equal(recordatorioCopia({ transactions: muchos.slice(0, 3), settings: {} }, ahora), null);
  assert.deepEqual(recordatorioCopia({ transactions: muchos, settings: {} }, ahora), { dias: null });
  const hace = (d) => new Date(ahora - d * 86400000).toISOString();
  assert.equal(recordatorioCopia({ transactions: muchos, settings: { ultimaCopia: hace(5) } }, ahora), null);
  assert.deepEqual(
    recordatorioCopia(
      { transactions: muchos, settings: { ultimaCopia: hace(DIAS_RECORDAR_COPIA + 2) } },
      ahora,
    ),
    { dias: DIAS_RECORDAR_COPIA + 2 },
  );
  const pospuesto = { ultimaCopia: hace(60), copiaPospuestaHasta: new Date(+ahora + 86400000).toISOString() };
  assert.equal(recordatorioCopia({ transactions: muchos, settings: pospuesto }, ahora), null);
});
