/**
 * Finanzas Tracker — Ingesta de movimientos (Google Apps Script).
 *
 * Contrato: docs/API_INGESTA.md. Mantener alineado con mock/server.js.
 *
 * Flujo: Gmail (disparador cada 10 min) escribe en una hoja privada;
 * la app consulta con action=pending y confirma con action=ack.
 *
 * Primera vez: ejecutar instalar() una sola vez desde el editor y aceptar permisos.
 */

const VERSION_CONTRATO = 1;
const ETIQUETA_GMAIL = 'FINANZAS_PROCESADO';
const NOMBRE_HOJA = 'Ingesta';
const COLUMNAS = ['rowId', 'source', 'messageId', 'receivedAt', 'senderTag', 'textoRelevante', 'estado', 'ackEn'];
const COL = { rowId: 0, source: 1, messageId: 2, receivedAt: 3, senderTag: 4, texto: 5, estado: 6, ackEn: 7 };
const MAX_TEXTO = 600;
const MAX_LIMIT = 100;
const MAX_PETICIONES_POR_MINUTO = 60;
const ZONA = 'America/Bogota';
// Filtro grueso: el remitente (nombre o dirección) debe mencionar al banco.
const REMITENTE_VALIDO = /bancolombia/i;
// Filtro fino (6.1): el nombre visible se puede falsificar ("Bancolombia" <cualquiera@...>), así
// que solo cuenta como del banco un correo de estos dominios CON firma DKIM válida verificada por
// Gmail. Lo demás entra como 'no_verificado': la app nunca lo confirma sola y avisa al revisarlo.
const DOMINIOS_BANCO = ['bancolombia.com.co', 'bancolombia.com', 'notificacionesbancolombia.com'];
// Sin "-label:": Gmail agrupa las alertas en un mismo hilo y el mensaje nuevo llegaría
// a un hilo ya etiquetado. La repetición se evita por messageId, no por etiqueta.
const DIAS_CAPTURA = 7;
const CONSULTA_GMAIL_DEFECTO =
  '(from:bancolombia OR from:notificacionesbancolombia OR from:alertasynotificaciones) ' +
  'newer_than:' + DIAS_CAPTURA + 'd';
const DIAS_PURGA_DEFECTO = 30;
const DIAS_ARCHIVO_DEFECTO = 90;

/* ---------- Instalación y mantenimiento (se ejecutan desde el editor) ---------- */

/** Crea hoja, token, etiqueta y disparadores. Se puede repetir sin duplicar nada. */
function instalar() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SHEET_ID')) {
    const libro = SpreadsheetApp.create('Finanzas Tracker — Ingesta (privada)');
    const hoja = libro.getSheets()[0];
    hoja.setName(NOMBRE_HOJA);
    hoja.getRange(1, 1, 1, COLUMNAS.length).setValues([COLUMNAS]);
    hoja.setFrozenRows(1);
    props.setProperty('SHEET_ID', libro.getId());
  }
  if (!props.getProperty('TOKEN')) {
    // TOKEN_INICIAL existe solo si se subió Secreto.gs (no versionado).
    const inicial = typeof TOKEN_INICIAL === 'string' ? TOKEN_INICIAL : '';
    props.setProperty('TOKEN', inicial.length >= 32 ? inicial : generarToken_());
  }
  if (!props.getProperty('CONSULTA_GMAIL')) props.setProperty('CONSULTA_GMAIL', CONSULTA_GMAIL_DEFECTO);
  if (!props.getProperty('DIAS_PURGA')) props.setProperty('DIAS_PURGA', String(DIAS_PURGA_DEFECTO));
  GmailApp.getUserLabelByName(ETIQUETA_GMAIL) || GmailApp.createLabel(ETIQUETA_GMAIL);

  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('capturarGmail').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('purgarTexto').timeBased().everyDays(1).atHour(3).create();

  capturarGmail();
  Logger.log('Instalación lista. Si necesitas el token, ejecuta verToken().');
}

/** Muestra el token en el registro de ejecución (solo visible para el dueño). */
function verToken() {
  Logger.log(PropertiesService.getScriptProperties().getProperty('TOKEN'));
}

/** Invalida el token actual. Después hay que poner el nuevo en la app y en el celular. */
function rotarToken() {
  PropertiesService.getScriptProperties().setProperty('TOKEN', generarToken_());
  verToken();
}

function generarToken_() {
  let t = '';
  while (t.length < 48) t += Utilities.getUuid().replace(/-/g, '');
  return t.slice(0, 48);
}

/* ---------- Endpoints ---------- */

/**
 * Desde 6.1 no se atiende nada por GET: el token en la URL queda en registros de servidores y
 * proxies. Ni siquiera se mira el token, para no dar pistas. La app usa POST desde 5.2.
 */
function doGet() {
  return responder_(function () {
    throw new ErrorApi_('use_post');
  });
}

/** ping, pending y ack (siempre por POST, con el token en el cuerpo). */
function despachar_(p) {
  if (p.action === 'ping') return accionPing_();
  if (p.action === 'pending') return accionPending_(p);
  if (p.action === 'ack') return accionAck_(p);
  throw new ErrorApi_('bad_request');
}

function doPost(e) {
  return responder_(function () {
    let cuerpo;
    try {
      cuerpo = JSON.parse(e.postData.contents);
    } catch (err) {
      throw new ErrorApi_('bad_request');
    }
    exigirToken_(cuerpo.token);
    // Desde 5.2 la app consulta por POST: el token va en el cuerpo, no en la URL.
    return despachar_(cuerpo);
  });
}

function accionPing_() {
  const filas = leerFilas_();
  const pendientes = filas.filter(function (f) { return f[COL.estado] === 'nuevo'; }).length;
  return { ok: true, version: VERSION_CONTRATO, serverTime: ahoraIso_(), ultimaCaptura: ultimaCaptura_(), pendientes: pendientes };
}

function accionPending_(p) {
  const limite = Math.min(Math.max(parseInt(p.limit, 10) || 50, 1), MAX_LIMIT);
  const desde = parseInt(p.cursor, 10) || 0;
  const filas = leerFilas_();
  const items = [];
  let cursor = desde;
  // El cursor es el número del último rowId revisado, no la posición de la fila: así archivar
  // filas viejas no corre el cursor. Con la hoja sin archivar, ambos valores coinciden.
  for (let i = 0; i < filas.length && items.length < limite; i++) {
    const f = filas[i];
    const n = numeroFila_(f[COL.rowId]);
    if (n <= desde) continue;
    cursor = n;
    if (f[COL.estado] !== 'nuevo') continue;
    items.push({
      rowId: String(f[COL.rowId]),
      source: String(f[COL.source]),
      messageId: String(f[COL.messageId]),
      receivedAt: aIso_(f[COL.receivedAt]),
      senderTag: String(f[COL.senderTag]),
      textoRelevante: String(f[COL.texto]),
    });
  }
  return {
    ok: true,
    version: VERSION_CONTRATO,
    serverTime: ahoraIso_(),
    ultimaCaptura: ultimaCaptura_(),
    cursor: String(cursor),
    items: items,
  };
}

function accionAck_(p) {
  const ids = (Array.isArray(p.ids) ? p.ids : String(p.ids || '').split(','))
    .map(function (s) { return String(s).trim(); })
    .filter(String);
  if (!ids.length || ids.length > MAX_LIMIT) throw new ErrorApi_('bad_request');
  const buscados = {};
  ids.forEach(function (id) { buscados[id] = true; });
  return conBloqueo_(function () {
    const hoja = hoja_();
    const filas = leerFilas_();
    let acked = 0;
    filas.forEach(function (f, i) {
      if (!buscados[f[COL.rowId]]) return;
      // Repetir un ack es válido: cuenta como confirmado, pero no reescribe.
      acked++;
      if (f[COL.estado] === 'nuevo') {
        hoja.getRange(i + 2, COL.estado + 1, 1, 2).setValues([['importado', ahoraIso_()]]);
      }
    });
    return { ok: true, acked: acked };
  });
}

/* ---------- Captura de Gmail ---------- */

/**
 * Disparador: copia a la hoja los correos nuevos del banco y los etiqueta. Todos los correos
 * nuevos se escriben juntos al final (una lectura de la hoja y una escritura), no uno a uno.
 */
function capturarGmail() {
  const props = PropertiesService.getScriptProperties();
  const etiqueta = GmailApp.getUserLabelByName(ETIQUETA_GMAIL) || GmailApp.createLabel(ETIQUETA_GMAIL);
  const consulta = props.getProperty('CONSULTA_GMAIL') || CONSULTA_GMAIL_DEFECTO;
  const limite = Date.now() - DIAS_CAPTURA * 86400000;
  const conocidos = {};
  leerFilas_().forEach(function (f) { conocidos[f[COL.messageId]] = true; });
  const nuevos = [];
  GmailApp.search(consulta, 0, 50).forEach(function (hilo) {
    hilo.getMessages().forEach(function (m) {
      const id = m.getId();
      if (conocidos[id] || m.getDate().getTime() < limite) return;
      if (!REMITENTE_VALIDO.test(m.getFrom())) return;
      const texto = extraerTexto_(m);
      if (!texto) return;
      conocidos[id] = true;
      nuevos.push(['gmail', id, m.getDate(), etiquetaRemitente_(m), texto]);
    });
    hilo.addLabel(etiqueta);
  });
  if (nuevos.length) agregarFilas_(nuevos);
  // Latido: la app avisa si el disparador deja de correr (permiso vencido, script desactivado).
  props.setProperty('ULTIMA_CAPTURA', ahoraIso_());
}

/** Fin de la última pasada completa de capturarGmail, o null si nunca ha corrido. */
function ultimaCaptura_() {
  return PropertiesService.getScriptProperties().getProperty('ULTIMA_CAPTURA');
}

/** 'bancolombia' si el correo viene de un dominio del banco con DKIM válido; si no, 'no_verificado'. */
function etiquetaRemitente_(mensaje) {
  const dominio = (direccionDe_(mensaje.getFrom()).split('@')[1] || '').toLowerCase();
  if (!dominioDelBanco_(dominio)) return 'no_verificado';
  return dkimDelBanco_(cabecerasDe_(mensaje)) ? 'bancolombia' : 'no_verificado';
}

/** "Bancolombia <alertas@x.com>" → "alertas@x.com". */
function direccionDe_(remitente) {
  const m = /<([^>]+)>/.exec(String(remitente || ''));
  return (m ? m[1] : String(remitente || '')).trim();
}

function dominioDelBanco_(dominio) {
  dominio = String(dominio || '').toLowerCase();
  return DOMINIOS_BANCO.some(function (d) {
    return dominio === d || dominio.slice(-(d.length + 1)) === '.' + d;
  });
}

/** Encabezados del correo, con las líneas plegadas unidas. */
function cabecerasDe_(mensaje) {
  const crudo = String(mensaje.getRawContent() || '');
  const fin = crudo.search(/\r?\n\r?\n/);
  return (fin < 0 ? crudo : crudo.slice(0, fin)).replace(/\r?\n[ \t]+/g, ' ');
}

/**
 * ¿Gmail (mx.google.com) verificó una firma DKIM de un dominio del banco? Solo se cree el
 * encabezado Authentication-Results que agrega Google al recibir: los que traiga el correo
 * desde afuera los puede escribir cualquiera.
 */
function dkimDelBanco_(cabeceras) {
  const lineas = String(cabeceras || '').split(/\r?\n/);
  for (let i = 0; i < lineas.length; i++) {
    if (!/^Authentication-Results:\s*mx\.google\.com;/i.test(lineas[i])) continue;
    const re = /dkim=pass\b[^;]*?header\.(?:d|i)=@?([a-z0-9.-]+)/gi;
    let m;
    while ((m = re.exec(lineas[i]))) if (dominioDelBanco_(m[1])) return true;
  }
  return false;
}

/**
 * Para revisar desde el editor qué remitentes y firmas traen los últimos correos del banco
 * (útil si el banco cambia de dominio y los correos empiezan a llegar como 'no_verificado').
 */
function diagnosticarRemitentes() {
  const consulta = PropertiesService.getScriptProperties().getProperty('CONSULTA_GMAIL') || CONSULTA_GMAIL_DEFECTO;
  GmailApp.search(consulta, 0, 10).forEach(function (hilo) {
    hilo.getMessages().slice(-1).forEach(function (m) {
      Logger.log(direccionDe_(m.getFrom()) + ' → ' + etiquetaRemitente_(m));
    });
  });
}

function extraerTexto_(mensaje) {
  const plano = mensaje.getPlainBody() || htmlATexto_(mensaje.getBody());
  const inicio = plano.search(/Bancolombia\s*(:|le informa)/i);
  // Sin el prefijo del banco es publicidad o seguridad, no un movimiento.
  return inicio < 0 ? '' : recortarTexto_(plano.slice(inicio));
}

function htmlATexto_(html) {
  return String(html || '')
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** Quita enlaces, compacta espacios, enmascara números largos y limita el largo. */
function recortarTexto_(texto) {
  return String(texto)
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXTO)
    .replace(/(?<![\d$.,]|COP\s|\$\s)\d{4,}(\d{4})(?!\d)/gi, '*$1');
}

/** Purga diaria: borra el texto de lo importado con más de N días y archiva lo muy viejo. */
function purgarTexto() {
  purgarTextoViejo_();
  archivarFilas_();
}

/**
 * Borra de la hoja las filas importadas con más de DIAS_ARCHIVO días. Sin esto la hoja crece sin
 * límite y cada consulta la lee entera. Es seguro: Gmail solo se revisa 7 días atrás, así que nada
 * archivado vuelve a entrar.
 */
function archivarFilas_() {
  const dias = parseInt(PropertiesService.getScriptProperties().getProperty('DIAS_ARCHIVO'), 10) || DIAS_ARCHIVO_DEFECTO;
  const limite = Date.now() - dias * 86400000;
  conBloqueo_(function () {
    const hoja = hoja_();
    const filas = leerFilas_();
    siguienteNumero_(filas, true); // fija el contador antes de que desaparezcan filas
    const quedan = filas.filter(function (f) {
      return !(f[COL.estado] === 'importado' && new Date(f[COL.receivedAt]).getTime() < limite);
    });
    if (quedan.length === filas.length) return;
    hoja.getRange(2, 1, filas.length, COLUMNAS.length).clearContent();
    if (quedan.length) {
      // Texto plano en la columna del mensaje: uno que empiece por "=" no debe volverse fórmula.
      hoja.getRange(2, COL.texto + 1, quedan.length, 1).setNumberFormat('@');
      hoja.getRange(2, 1, quedan.length, COLUMNAS.length).setValues(quedan);
    }
    Logger.log('Archivadas ' + (filas.length - quedan.length) + ' filas.');
  });
}

function purgarTextoViejo_() {
  const dias = parseInt(PropertiesService.getScriptProperties().getProperty('DIAS_PURGA'), 10) || DIAS_PURGA_DEFECTO;
  const limite = Date.now() - dias * 86400000;
  conBloqueo_(function () {
    const hoja = hoja_();
    leerFilas_().forEach(function (f, i) {
      const antigua = new Date(f[COL.receivedAt]).getTime() < limite;
      if (antigua && f[COL.estado] === 'importado' && f[COL.texto]) {
        hoja.getRange(i + 2, COL.texto + 1).setValue('');
      }
    });
  });
}

/* ---------- Hoja ---------- */

function hoja_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new ErrorApi_('internal');
  return SpreadsheetApp.openById(id).getSheetByName(NOMBRE_HOJA);
}

function leerFilas_() {
  const hoja = hoja_();
  const n = hoja.getLastRow() - 1;
  return n > 0 ? hoja.getRange(2, 1, n, COLUMNAS.length).getValues() : [];
}

/** Agrega la fila si su messageId no existe; devuelve el rowId (nuevo o existente). */
function agregarFila_(fuente, messageId, fecha, senderTag, texto) {
  return agregarFilas_([[fuente, messageId, fecha, senderTag, texto]])[0];
}

/**
 * Agrega varias filas [fuente, messageId, fecha, senderTag, texto] con una sola lectura y una
 * sola escritura de la hoja. Las que ya existen (mismo messageId) no se repiten.
 * Devuelve el rowId de cada una, en el mismo orden.
 */
function agregarFilas_(lista) {
  return conBloqueo_(function () {
    const hoja = hoja_();
    const filas = leerFilas_();
    const existentes = {};
    filas.forEach(function (f) { existentes[f[COL.messageId]] = String(f[COL.rowId]); });
    const salida = [];
    const ids = lista.map(function (x) {
      const messageId = x[1];
      if (existentes[messageId]) return existentes[messageId];
      const rowId = 'r_' + ('000000' + siguienteNumero_(filas)).slice(-6);
      existentes[messageId] = rowId;
      // El apóstrofo inicial evita que la hoja interprete el texto como fórmula.
      salida.push([rowId, x[0], messageId, aIso_(x[2]), x[3], "'" + x[4], 'nuevo', '']);
      return rowId;
    });
    if (salida.length) hoja.getRange(hoja.getLastRow() + 1, 1, salida.length, COLUMNAS.length).setValues(salida);
    return ids;
  });
}

/* ---------- Utilidades ---------- */

function ErrorApi_(codigo) {
  this.codigo = codigo;
}

function responder_(accion) {
  let salida;
  try {
    limitarPeticiones_();
    salida = accion();
  } catch (err) {
    const conocido = err instanceof ErrorApi_;
    if (!conocido) console.error(err && err.stack ? err.stack : String(err));
    salida = { ok: false, error: conocido ? err.codigo : 'internal' };
  }
  return ContentService.createTextOutput(JSON.stringify(salida)).setMimeType(ContentService.MimeType.JSON);
}

function exigirToken_(token) {
  const real = PropertiesService.getScriptProperties().getProperty('TOKEN') || '';
  const dado = String(token || '');
  let dif = real.length === dado.length && real.length >= 32 ? 0 : 1;
  for (let i = 0; i < Math.min(real.length, dado.length); i++) dif |= real.charCodeAt(i) ^ dado.charCodeAt(i);
  if (dif !== 0) throw new ErrorApi_('unauthorized');
}

function limitarPeticiones_() {
  const cache = CacheService.getScriptCache();
  const clave = 'rl_' + Math.floor(Date.now() / 60000);
  const n = (parseInt(cache.get(clave), 10) || 0) + 1;
  cache.put(clave, String(n), 120);
  if (n > MAX_PETICIONES_POR_MINUTO) throw new ErrorApi_('rate_limited');
}

function conBloqueo_(fn) {
  const bloqueo = LockService.getScriptLock();
  bloqueo.waitLock(20000);
  try {
    return fn();
  } finally {
    bloqueo.releaseLock();
  }
}

function numeroFila_(rowId) {
  return parseInt(String(rowId).replace(/^r_/, ''), 10) || 0;
}

/**
 * Número del próximo rowId. Vive en una propiedad para no repetir números después de archivar;
 * la primera vez parte del mayor rowId de la hoja. Se llama siempre dentro de conBloqueo_.
 */
function siguienteNumero_(filas, soloSincronizar) {
  const props = PropertiesService.getScriptProperties();
  let ultimo = parseInt(props.getProperty('ULTIMO_ROW'), 10);
  if (isNaN(ultimo)) {
    ultimo = filas.reduce(function (m, f) { return Math.max(m, numeroFila_(f[COL.rowId])); }, 0);
    props.setProperty('ULTIMO_ROW', String(ultimo));
  }
  if (soloSincronizar) return ultimo;
  props.setProperty('ULTIMO_ROW', String(ultimo + 1));
  return ultimo + 1;
}

function aIso_(fecha) {
  return Utilities.formatDate(new Date(fecha), ZONA, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function ahoraIso_() {
  return aIso_(new Date());
}
