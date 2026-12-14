/**
 * Code.gs corre en Google; aquí se ejecuta con dobles mínimos de las APIs de Apps Script para
 * verificar el contrato: POST con token en el cuerpo, cursor estable y archivo de filas viejas.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const CODIGO = readFileSync(new URL('../../integraciones/apps_script/Code.gs', import.meta.url), 'utf8');
const TOKEN = 't'.repeat(48);

function crearHoja(
  encabezado = [
    'rowId',
    'source',
    'messageId',
    'receivedAt',
    'senderTag',
    'textoRelevante',
    'estado',
    'ackEn',
  ],
) {
  const celdas = [encabezado];
  const rango = (r, c, nr = 1, nc = 1) => ({
    getValues: () => celdas.slice(r - 1, r - 1 + nr).map((f) => f.slice(c - 1, c - 1 + nc)),
    setValues: (v) =>
      v.forEach((fila, i) => {
        celdas[r - 1 + i] ??= Array(Math.max(8, celdas[0].length)).fill('');
        // Como en Sheets: el apóstrofo inicial marca texto y no queda en el valor.
        fila.forEach(
          (x, j) => (celdas[r - 1 + i][c - 1 + j] = typeof x === 'string' ? x.replace(/^'/, '') : x),
        );
      }),
    setValue: (x) => (celdas[r - 1][c - 1] = x),
    setNumberFormat() {
      return this;
    },
    clearContent: () => {
      for (let i = 0; i < nr; i++)
        for (let j = 0; j < nc; j++) if (celdas[r - 1 + i]) celdas[r - 1 + i][c - 1 + j] = '';
    },
  });
  return {
    celdas,
    getLastRow: () => {
      let n = celdas.length;
      while (n > 1 && celdas[n - 1].every((x) => x === '')) n--;
      return n;
    },
    getRange: rango,
    setFrozenRows() {},
    deleteRows: (desde, cuantas) => celdas.splice(desde - 1, cuantas),
    // appendRow escribe después de la última fila con datos, como en Sheets.
    appendRow(fila) {
      const n = this.getLastRow();
      celdas[n] = fila.map((x) => (typeof x === 'string' ? x.replace(/^'/, '') : x));
    },
  };
}

function cargarScript({ correos = [] } = {}) {
  const props = new Map([
    ['SHEET_ID', 'hoja'],
    ['TOKEN', TOKEN],
  ]);
  const hoja = crearHoja();
  const hojas = { Ingesta: hoja };
  const enviados = [];
  const libro = {
    getSheetByName: (n) => hojas[n] ?? null,
    insertSheet: (n) => (hojas[n] = crearHoja([])),
  };
  const ctx = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.get(k) ?? null,
        setProperty: (k, v) => props.set(k, v),
      }),
    },
    SpreadsheetApp: { openById: () => libro },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (t) => ({ setMimeType: () => JSON.parse(t) }),
    },
    Utilities: {
      // Como Apps Script: 'yyyy-MM-dd' da el día en la zona pedida (Bogotá).
      formatDate: (d, zona, formato) =>
        formato === 'yyyy-MM-dd'
          ? new Intl.DateTimeFormat('en-CA', { timeZone: zona }).format(new Date(d))
          : new Date(d).toISOString(),
      computeDigest: (_a, t) => Array.from(createHash('sha256').update(t).digest()),
      DigestAlgorithm: { SHA_256: 'sha' },
      getUuid: () => crypto.randomUUID(),
    },
    Logger: { log() {} },
    GmailApp: {
      getUserLabelByName: () => ({}),
      createLabel: () => ({}),
      search: (q) =>
        q === 'in:sent'
          ? [{ getMessages: () => [{ getFrom: () => 'Yo Mismo <yo@ejemplo.com>' }] }]
          : [{ getMessages: () => correos, addLabel() {} }],
      sendEmail: (para, asunto, cuerpo) => enviados.push({ para, asunto, cuerpo }),
    },
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(CODIGO, ctx);
  const post = (cuerpo) =>
    ctx.doPost({ postData: { contents: JSON.stringify({ token: TOKEN, ...cuerpo }) } });
  // Agrega una fila como lo hace la captura de Gmail.
  let n = 0;
  const correo = (text, receivedAt) => ({
    rowId: ctx.agregarFila_('gmail', `m_${++n}`, new Date(receivedAt), 'bancolombia', text),
  });
  return { ctx, hoja, hojas, props, post, correo, enviados };
}

test('Apps Script: ping, pending y ack por POST con el token en el cuerpo', () => {
  const s = cargarScript();
  assert.equal(s.correo('Bancolombia: Compraste $1.000 en X', '2026-11-01T10:00:00-05:00').rowId, 'r_000001');
  assert.equal(s.post({ action: 'ping' }).pendientes, 1);
  const p = s.post({ action: 'pending', cursor: '', limit: 50 });
  assert.deepEqual(
    p.items.map((i) => i.rowId),
    ['r_000001'],
  );
  assert.equal(p.cursor, '1');
  assert.equal(s.post({ action: 'ack', ids: 'r_000001' }).acked, 1);
  assert.equal(s.post({ action: 'ping' }).pendientes, 0);
  assert.equal(s.post({ action: 'ping', token: 'x'.repeat(48) }).error, 'unauthorized');
  // Un POST sin acción (como el antiguo envío de mensajes desde el celular) se rechaza.
  assert.equal(s.post({ source: 'x', text: 'Bancolombia: Compraste $1' }).error, 'bad_request');
  // Desde 6.1, GET no atiende nada, ni con el token correcto: el token nunca va en la URL.
  assert.equal(s.ctx.doGet({ parameter: { token: TOKEN, action: 'ping' } }).error, 'use_post');
  assert.equal(s.ctx.doGet({ parameter: { token: TOKEN, action: 'pending' } }).ok, false);
});

test('Apps Script: archivar lo importado viejo no mueve el cursor ni repite rowId', () => {
  const s = cargarScript();
  const viejo = new Date(Date.now() - 200 * 86400000).toISOString();
  const nuevo = new Date().toISOString();
  s.correo('Bancolombia: A $1', viejo);
  s.correo('Bancolombia: B $2', viejo);
  s.correo('Bancolombia: C $3', nuevo);
  s.post({ action: 'ack', ids: 'r_000001,r_000002' });
  const antes = s.post({ action: 'pending', cursor: '', limit: 50 });
  assert.deepEqual(
    antes.items.map((i) => i.rowId),
    ['r_000003'],
  );

  s.ctx.purgarTexto();
  assert.equal(s.hoja.getLastRow(), 2, 'solo queda la fila sin confirmar');

  // Un correo nuevo no reutiliza números ya entregados, y el cursor anterior sigue sirviendo.
  assert.equal(s.correo('Bancolombia: D $4', nuevo).rowId, 'r_000004');
  const despues = s.post({ action: 'pending', cursor: antes.cursor, limit: 50 });
  assert.deepEqual(
    despues.items.map((i) => i.rowId),
    ['r_000004'],
  );
  // Desde cero devuelve todo lo pendiente, sin huecos.
  const todo = s.post({ action: 'pending', cursor: '', limit: 50 });
  assert.deepEqual(
    todo.items.map((i) => i.rowId),
    ['r_000003', 'r_000004'],
  );
});

test('Apps Script: una hoja existente sin contador continúa la numeración', () => {
  const s = cargarScript();
  s.correo('Bancolombia: A $1', new Date().toISOString());
  s.correo('Bancolombia: B $2', new Date().toISOString());
  s.props.delete('ULTIMO_ROW'); // como una instalación anterior a 5.2
  assert.equal(s.correo('Bancolombia: C $3', new Date().toISOString()).rowId, 'r_000003');
});

/** Correo de Gmail mínimo: remitente, encabezados crudos y cuerpo. */
function correoGmail(
  id,
  from,
  cabeceras,
  cuerpo = 'Bancolombia: Compraste $10.000 en TIENDA con tu T.Deb *1234',
) {
  return {
    getId: () => id,
    getDate: () => new Date(),
    getFrom: () => from,
    getRawContent: () => `${cabeceras}

${cuerpo}`,
    getPlainBody: () => cuerpo,
    getBody: () => cuerpo,
  };
}
const DKIM_OK = (d) =>
  `Authentication-Results: mx.google.com;
       dkim=pass header.i=@${d} header.s=s1 header.b=abc;
       spf=pass`;

test('Apps Script: solo el dominio del banco con DKIM verificado por Gmail cuenta como del banco', () => {
  const s = cargarScript({
    correos: [
      correoGmail(
        'a',
        'Bancolombia <alertasynotificaciones@an.notificacionesbancolombia.com>',
        DKIM_OK('an.notificacionesbancolombia.com'),
      ),
      // Nombre visible falso: dice Bancolombia, pero la dirección es de otro dominio.
      correoGmail('b', '"Bancolombia" <alertas@estafa.example>', DKIM_OK('estafa.example')),
      // Dominio del banco escrito a mano, pero sin firma DKIM válida.
      correoGmail(
        'c',
        'Bancolombia <alertas@bancolombia.com.co>',
        'Authentication-Results: mx.google.com; dkim=fail header.i=@bancolombia.com.co',
      ),
      // Un Authentication-Results que el atacante trae puesto (no lo agregó Google) no cuenta.
      correoGmail(
        'd',
        'Bancolombia <alertas@bancolombia.com.co>',
        'Authentication-Results: otro.servidor; dkim=pass header.i=@bancolombia.com.co',
      ),
      // Dominio parecido que solo termina igual.
      correoGmail('e', 'Bancolombia <x@falsobancolombia.com>', DKIM_OK('falsobancolombia.com')),
      // Sin "bancolombia" en el remitente ni siquiera entra.
      correoGmail('f', 'Tienda <hola@tienda.example>', DKIM_OK('tienda.example')),
    ],
  });
  s.ctx.capturarGmail();
  const filas = s.hoja.celdas.slice(1).filter((f) => f[0]);
  assert.deepEqual(
    filas.map((f) => [f[2], f[4]]),
    [
      ['a', 'bancolombia'],
      ['b', 'no_verificado'],
      ['c', 'no_verificado'],
      ['d', 'no_verificado'],
      ['e', 'no_verificado'],
    ],
  );
  assert.ok(
    filas.every((f) => f[5].startsWith('Bancolombia:')),
    'el texto se guarda sin el apóstrofo',
  );
});

test('Apps Script: la captura escribe todo en lote, sin repetir lo ya capturado', () => {
  const correos = [1, 2, 3].map((n) =>
    correoGmail(
      `m${n}`,
      'Bancolombia <a@notificacionesbancolombia.com>',
      DKIM_OK('notificacionesbancolombia.com'),
    ),
  );
  const s = cargarScript({ correos });
  let lecturas = 0;
  const original = s.hoja.getRange;
  s.hoja.getRange = (...a) => {
    const r = original(...a);
    const get = r.getValues;
    r.getValues = () => (lecturas++, get());
    return r;
  };
  s.ctx.capturarGmail();
  assert.equal(s.hoja.getLastRow(), 4);
  assert.ok(lecturas <= 2, `leyó la hoja ${lecturas} veces para 3 correos`);
  s.ctx.capturarGmail(); // segunda pasada: nada nuevo
  assert.equal(s.hoja.getLastRow(), 4);
  assert.deepEqual(
    s.hoja.celdas.slice(1, 4).map((f) => f[0]),
    ['r_000001', 'r_000002', 'r_000003'],
  );
});

test('Apps Script: copias cifradas en trozos, una por día y solo las últimas 4', () => {
  const s = cargarScript();
  const paquete = (relleno) =>
    JSON.stringify({ formato: 'finanzas-cifrado-v1', sal: 'c2Fs', iv: 'aXY=', datos: relleno });
  // Más grande que una celda (50.000): se parte y se vuelve a unir igual.
  const grande = paquete('x'.repeat(120000));
  const r = s.post({ action: 'backup_put', nombre: 'finanzas-2026-12-01.cifrado.json', contenido: grande });
  assert.equal(r.ok, true);
  assert.equal(r.bytes, grande.length);
  assert.equal(s.hojas.Copias.celdas.length - 1, 3, 'tres trozos');
  assert.equal(s.post({ action: 'backup_get', id: r.id }).contenido, grande);

  // Mismo día: reemplaza.
  const r2 = s.post({
    action: 'backup_put',
    nombre: 'finanzas-2026-12-01.cifrado.json',
    contenido: paquete('y'),
  });
  assert.equal(s.post({ action: 'backup_list' }).copias.length, 1);
  assert.equal(s.post({ action: 'backup_get', id: r.id }).error, 'not_found');
  assert.equal(JSON.parse(s.post({ action: 'backup_get', id: r2.id }).contenido).datos, 'y');

  for (const dia of ['02', '03', '04', '05', '06'])
    s.post({ action: 'backup_put', nombre: `finanzas-2026-12-${dia}.cifrado.json`, contenido: paquete(dia) });
  const lista = s.post({ action: 'backup_list' }).copias;
  assert.equal(lista.length, 4, 'conserva solo las últimas 4');
  assert.ok(!lista.some((c) => c.nombre.includes('12-01')), 'la más vieja se borró');
  assert.equal(s.hojas.Copias.celdas.length - 1, 4, 'sin filas huérfanas');
  for (const c of lista)
    assert.equal(
      JSON.parse(s.post({ action: 'backup_get', id: c.id }).contenido).formato,
      'finanzas-cifrado-v1',
    );

  // Nunca guarda datos legibles, nombres raros ni sin token.
  const plano = JSON.stringify({ accounts: [], transactions: [] });
  assert.equal(
    s.post({ action: 'backup_put', nombre: 'finanzas-2026-12-07.cifrado.json', contenido: plano }).error,
    'not_encrypted',
  );
  assert.equal(
    s.post({ action: 'backup_put', nombre: '../otra.json', contenido: paquete('z') }).error,
    'bad_request',
  );
  assert.equal(s.post({ action: 'backup_list', token: 'x'.repeat(48) }).error, 'unauthorized');
  assert.equal(s.post({ action: 'backup_get', id: 'no-existe-123' }).error, 'not_found');
});

test('Apps Script: avisos de CDT a 7 días, 1 día y el mismo día, una sola vez cada uno', () => {
  const s = cargarScript();
  const r = s.post({
    action: 'avisos_put',
    vencimientos: [
      { id: 'i1', nombre: 'Banco X · escalón 1', fecha: '2026-12-21', monto: 999999 },
      { id: 'i2', nombre: 'Banco Y', fecha: '2027-03-01' },
    ],
  });
  assert.equal(r.guardados, 2);
  assert.ok(!s.props.get('AVISOS_CDT').includes('999999'), 'nunca guarda montos');
  // 14 dic, 8 a. m. en Bogotá: faltan 7 días para el primero.
  const dia = (d) => new Date(`${d}T08:00:00-05:00`);
  assert.equal(s.ctx.avisarVencimientos_(dia('2026-12-14')), 1);
  assert.equal(s.enviados.length, 1);
  assert.equal(s.enviados[0].para, 'yo@ejemplo.com');
  assert.match(s.enviados[0].asunto, /Banco X · escalón 1 vence en 7 días/);
  assert.equal(s.ctx.avisarVencimientos_(dia('2026-12-14')), 0, 'no repite el mismo día');
  assert.equal(s.ctx.avisarVencimientos_(dia('2026-12-15')), 0, 'a 6 días no avisa');
  s.ctx.avisarVencimientos_(dia('2026-12-20'));
  assert.match(s.enviados.at(-1).asunto, /vence mañana/);
  s.ctx.avisarVencimientos_(dia('2026-12-21'));
  assert.match(s.enviados.at(-1).asunto, /vence hoy/);
  assert.equal(s.enviados.length, 3);
  // Pasado el vencimiento se olvida lo enviado.
  s.ctx.avisarVencimientos_(dia('2026-12-22'));
  assert.ok(!s.props.get('AVISOS_ENVIADOS').includes('i1'));
  // CORREO_AVISOS manda sobre el correo enviado.
  s.props.set('CORREO_AVISOS', 'otro@ejemplo.com');
  s.ctx.avisarVencimientos_(dia('2027-02-22'));
  assert.equal(s.enviados.at(-1).para, 'otro@ejemplo.com');

  assert.equal(s.post({ action: 'avisos_put', vencimientos: 'x' }).error, 'bad_request');
  assert.equal(
    s.post({ action: 'avisos_put', vencimientos: [{ id: 'a b', fecha: '2027-01-01' }] }).error,
    'bad_request',
  );
  assert.equal(
    s.post({ action: 'avisos_put', vencimientos: [] }).guardados,
    0,
    'lista vacía apaga los avisos',
  );
});

test('Apps Script: correo de prueba de los avisos, enmascarado y uno cada 5 minutos', () => {
  const s = cargarScript();
  const r = s.post({ action: 'avisos_prueba' });
  assert.equal(r.ok, true);
  assert.equal(r.para, 'y***@ejemplo.com');
  assert.equal(s.enviados.length, 1);
  assert.equal(s.enviados[0].para, 'yo@ejemplo.com');
  assert.match(s.enviados[0].asunto, /correo de prueba/);
  assert.equal(
    s.post({ action: 'avisos_prueba' }).error,
    'rate_limited',
    'no se puede usar para mandar correos en serie',
  );
  assert.equal(s.enviados.length, 1);
});
