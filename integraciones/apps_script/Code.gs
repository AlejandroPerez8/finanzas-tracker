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
// Copias cifradas de la app (6.3): pestaña aparte en la misma hoja, sin permisos nuevos.
// Una celda admite 50.000 caracteres: cada copia se parte en trozos de 45.000.
const NOMBRE_HOJA_COPIAS = 'Copias';
const COLUMNAS_COPIAS = ['copiaId', 'nombre', 'creada', 'parte', 'partes', 'bytes', 'datos'];
const TROZO_COPIA = 45000;
const MAX_BYTES_COPIA = 15000000;
const MAX_COPIAS_DEFECTO = 4;
const RE_NOMBRE_COPIA = /^finanzas-\d{4}-\d{2}-\d{2}\.cifrado\.json$/;
// Avisos de vencimiento de CDT (6.4): la app manda solo nombre y fecha (nunca montos); el
// disparador diario escribe un correo a tu propia cuenta a 7 días, 1 día y el mismo día.
const DIAS_AVISO = [7, 1, 0];
const MAX_AVISOS = 50;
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
  if (p.action === 'backup_put') return accionGuardarCopia_(p);
  if (p.action === 'backup_list') return accionListarCopias_();
  if (p.action === 'backup_get') return accionLeerCopia_(p);
  if (p.action === 'avisos_put') return accionGuardarAvisos_(p);
  if (p.action === 'avisos_prueba') return accionAvisoPrueba_();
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

/* ---------- Copias cifradas de la app ---------- */

/**
 * Guarda una copia que la app ya cifró. Solo acepta el formato cifrado: el script nunca guarda
 * datos legibles. Una copia por día (la del mismo nombre se reemplaza) y se conservan las
 * últimas MAX_COPIAS (propiedad opcional; por defecto 4).
 */
function accionGuardarCopia_(p) {
  const nombre = String(p.nombre || '');
  const contenido = typeof p.contenido === 'string' ? p.contenido : '';
  if (!RE_NOMBRE_COPIA.test(nombre) || !contenido) throw new ErrorApi_('bad_request');
  if (contenido.length > MAX_BYTES_COPIA) throw new ErrorApi_('too_large');
  let paquete;
  try {
    paquete = JSON.parse(contenido);
  } catch (err) {
    throw new ErrorApi_('not_encrypted');
  }
  if (!paquete || paquete.formato !== 'finanzas-cifrado-v1' || !paquete.datos || !paquete.iv || !paquete.sal) {
    throw new ErrorApi_('not_encrypted');
  }
  return conBloqueo_(function () {
    const hoja = hojaCopias_();
    borrarCopias_(hoja, function (c) { return c.nombre === nombre; });
    const id = Utilities.getUuid();
    const creada = ahoraIso_();
    const partes = Math.ceil(contenido.length / TROZO_COPIA);
    const filas = [];
    for (let i = 0; i < partes; i++) {
      filas.push([id, nombre, creada, i + 1, partes, contenido.length, contenido.slice(i * TROZO_COPIA, (i + 1) * TROZO_COPIA)]);
    }
    const inicio = hoja.getLastRow() + 1;
    // Texto plano: que la hoja nunca interprete un trozo como número o fórmula.
    hoja.getRange(inicio, 1, filas.length, COLUMNAS_COPIAS.length).setNumberFormat('@').setValues(filas);
    const max = parseInt(PropertiesService.getScriptProperties().getProperty('MAX_COPIAS'), 10) || MAX_COPIAS_DEFECTO;
    const sobran = resumenCopias_(hoja).slice(max);
    const viejas = {};
    sobran.forEach(function (c) { viejas[c.id] = true; });
    if (sobran.length) borrarCopias_(hoja, function (c) { return viejas[c.id]; });
    return { ok: true, id: id, nombre: nombre, bytes: contenido.length, guardadas: Math.min(max, resumenCopias_(hoja).length) };
  });
}

function accionListarCopias_() {
  return { ok: true, copias: resumenCopias_(hojaCopias_()) };
}

function accionLeerCopia_(p) {
  const id = String(p.id || '');
  if (!/^[\w-]{8,64}$/.test(id)) throw new ErrorApi_('bad_request');
  const hoja = hojaCopias_();
  const n = hoja.getLastRow() - 1;
  const filas = n > 0 ? hoja.getRange(2, 1, n, COLUMNAS_COPIAS.length).getValues() : [];
  const trozos = filas.filter(function (f) { return String(f[0]) === id; });
  if (!trozos.length) throw new ErrorApi_('not_found');
  trozos.sort(function (a, b) { return a[3] - b[3]; });
  if (trozos.length !== Number(trozos[0][4])) throw new ErrorApi_('internal');
  return {
    ok: true,
    nombre: String(trozos[0][1]),
    contenido: trozos.map(function (f) { return String(f[6]); }).join(''),
  };
}

/** Pestaña de copias; se crea la primera vez. */
function hojaCopias_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new ErrorApi_('internal');
  const libro = SpreadsheetApp.openById(id);
  let hoja = libro.getSheetByName(NOMBRE_HOJA_COPIAS);
  if (!hoja) {
    hoja = libro.insertSheet(NOMBRE_HOJA_COPIAS);
    hoja.getRange(1, 1, 1, COLUMNAS_COPIAS.length).setValues([COLUMNAS_COPIAS]);
    hoja.setFrozenRows(1);
  }
  return hoja;
}

/** Una entrada por copia (sin leer los datos), de la más nueva a la más vieja. */
function resumenCopias_(hoja) {
  const n = hoja.getLastRow() - 1;
  if (n <= 0) return [];
  const vistas = {};
  const lista = [];
  hoja.getRange(2, 1, n, 6).getValues().forEach(function (f) {
    const id = String(f[0]);
    if (!id || vistas[id]) return;
    vistas[id] = true;
    lista.push({ id: id, nombre: String(f[1]), creada: aIso_(f[2]), bytes: Number(f[5]) || 0 });
  });
  // El nombre lleva la fecha: ordena aunque dos copias tengan la misma hora de creación.
  return lista.sort(function (a, b) {
    if (a.nombre !== b.nombre) return a.nombre < b.nombre ? 1 : -1;
    return a.creada < b.creada ? 1 : -1;
  });
}

/**
 * Borra las filas de las copias que cumplan `condicion`. Los trozos de una copia van seguidos,
 * así que se borran por bloques (de abajo hacia arriba), no fila por fila.
 */
function borrarCopias_(hoja, condicion) {
  const n = hoja.getLastRow() - 1;
  if (n <= 0) return;
  const filas = hoja.getRange(2, 1, n, 2).getValues();
  let fin = -1;
  for (let i = filas.length - 1; i >= -1; i--) {
    const borrar = i >= 0 && filas[i][0] && condicion({ id: String(filas[i][0]), nombre: String(filas[i][1]) });
    if (borrar && fin < 0) fin = i;
    if (!borrar && fin >= 0) {
      hoja.deleteRows(i + 3, fin - i);
      fin = -1;
    }
  }
}

/* ---------- Avisos de vencimiento de CDT ---------- */

/**
 * Reemplaza la lista de vencimientos. Solo acepta { id, nombre, fecha }: ni montos ni tasas.
 * Una lista vacía apaga los avisos.
 */
function accionGuardarAvisos_(p) {
  const lista = Array.isArray(p.vencimientos) ? p.vencimientos : null;
  if (!lista || lista.length > MAX_AVISOS) throw new ErrorApi_('bad_request');
  const limpios = lista.map(function (v) {
    const id = String((v && v.id) || '');
    const fecha = String((v && v.fecha) || '');
    if (!/^[\w-]{1,40}$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new ErrorApi_('bad_request');
    return { id: id, nombre: String(v.nombre || 'CDT').slice(0, 60), fecha: fecha };
  });
  PropertiesService.getScriptProperties().setProperty('AVISOS_CDT', JSON.stringify(limpios));
  return { ok: true, guardados: limpios.length };
}

/**
 * Correo de prueba (6.4.1): confirma que los avisos llegan, sin esperar a que venza un CDT.
 * Como mucho uno cada 5 minutos. Devuelve la dirección enmascarada (j***@gmail.com).
 */
function accionAvisoPrueba_() {
  const props = PropertiesService.getScriptProperties();
  const ultima = Date.parse(props.getProperty('AVISO_PRUEBA') || '');
  if (ultima && Date.now() - ultima < 5 * 60000) throw new ErrorApi_('rate_limited');
  const para = correoAvisos_();
  if (!para) throw new ErrorApi_('not_found');
  GmailApp.sendEmail(
    para,
    'Finanzas: correo de prueba de los avisos de CDT',
    'Si lees esto, los avisos de vencimiento de tus CDT te van a llegar a este correo.\n\n' +
      'Si llegó a spam, márcalo como "No es spam" para que los avisos reales lleguen a tu bandeja.\n\n' +
      '— Finanzas Tracker (lo envía tu propio script de Google).'
  );
  props.setProperty('AVISO_PRUEBA', ahoraIso_());
  const partes = para.split('@');
  return { ok: true, para: partes[0].slice(0, 1) + '***@' + (partes[1] || '') };
}

/** Días entre hoy (en Bogotá) y `fecha`. */
function diasHasta_(fecha, ahora) {
  const hoy = Utilities.formatDate(ahora || new Date(), ZONA, 'yyyy-MM-dd');
  return Math.round((Date.parse(fecha + 'T00:00:00Z') - Date.parse(hoy + 'T00:00:00Z')) / 86400000);
}

/**
 * Tu dirección sin pedir permisos nuevos: la propiedad CORREO_AVISOS si existe; si no, el
 * remitente de tu último correo enviado (el script ya puede leer Gmail).
 */
function correoAvisos_() {
  const fija = PropertiesService.getScriptProperties().getProperty('CORREO_AVISOS');
  if (fija) return fija;
  const hilos = GmailApp.search('in:sent', 0, 1);
  if (!hilos.length) return '';
  const de = hilos[0].getMessages()[0].getFrom();
  const m = String(de).match(/<([^>]+)>/);
  return m ? m[1] : String(de).trim();
}

function avisarVencimientos_(ahora) {
  const props = PropertiesService.getScriptProperties();
  const lista = JSON.parse(props.getProperty('AVISOS_CDT') || '[]');
  const enviados = JSON.parse(props.getProperty('AVISOS_ENVIADOS') || '{}');
  const hoy = [];
  lista.forEach(function (v) {
    const dias = diasHasta_(v.fecha, ahora);
    const clave = v.id + '|' + v.fecha + '|' + dias;
    if (DIAS_AVISO.indexOf(dias) >= 0 && !enviados[clave]) hoy.push({ v: v, dias: dias, clave: clave });
  });
  // Lo enviado de vencimientos ya pasados se olvida: la propiedad no crece sin límite.
  Object.keys(enviados).forEach(function (k) {
    if (diasHasta_(k.split('|')[1], ahora) < 0) delete enviados[k];
  });
  if (hoy.length) {
    const para = correoAvisos_();
    if (para) {
      const cuando = function (d) { return d === 0 ? 'hoy' : d === 1 ? 'mañana' : 'en ' + d + ' días'; };
      const lineas = hoy.map(function (a) { return '• ' + a.v.nombre + ': vence ' + cuando(a.dias) + ' (' + a.v.fecha + ').'; });
      const primero = hoy.slice().sort(function (a, b) { return a.dias - b.dias; })[0];
      const asunto = hoy.length === 1
        ? 'Finanzas: tu CDT ' + primero.v.nombre + ' vence ' + cuando(primero.dias)
        : 'Finanzas: ' + hoy.length + ' CDT por vencer';
      GmailApp.sendEmail(para, asunto,
        lineas.join('\n') + '\n\nDecide si lo renuevas o lo retiras antes de que el banco lo renueve solo.' +
        '\n\n— Finanzas Tracker (este aviso lo escribe tu propio script de Google).');
      hoy.forEach(function (a) { enviados[a.clave] = ahoraIso_(); });
    }
  }
  props.setProperty('AVISOS_ENVIADOS', JSON.stringify(enviados));
  return hoy.length;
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
/** Disparador diario (3 a. m.): limpieza de la hoja y avisos de CDT por vencer. */
function purgarTexto() {
  purgarTextoViejo_();
  archivarFilas_();
  avisarVencimientos_();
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
