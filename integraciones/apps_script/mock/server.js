/**
 * Mock local del script de ingesta. Mismo contrato que Code.gs (docs/API_INGESTA.md).
 * Uso: node integraciones/apps_script/mock/server.js [--static] [--port 8787]
 * Con --static también sirve la app.
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const RAIZ = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/json',
};
export const TOKEN_MOCK = 'token-de-prueba-local-0123456789abcdef';

/** Crea el servidor con estado propio, para que cada prueba quede aislada. */
export function crearMock({
  token = TOKEN_MOCK,
  servirApp = false,
  limitePorMinuto = Infinity,
  raiz = RAIZ,
} = {}) {
  const filas = [];
  let peticiones = 0;
  const estado = {
    filas,
    peticionesAck: [],
    fallarProximas: 0,
    tokensEnUrl: 0,
    // Latido del disparador de Gmail; una prueba puede atrasarlo para simular un script caído.
    ultimaCaptura: new Date().toISOString(),
    // Copias cifradas (6.3), como la pestaña "Copias" de Code.gs.
    copias: [],
    // Avisos de CDT (6.4): lo último que mandó la app.
    avisos: null,
  };
  const MAX_COPIAS = 4;
  const RE_NOMBRE_COPIA = /^finanzas-\d{4}-\d{2}-\d{2}\.cifrado\.json$/;
  const resumenCopias = () =>
    estado.copias
      .map(({ id, nombre, creada, contenido }) => ({ id, nombre, creada, bytes: contenido.length }))
      .sort((a, b) =>
        a.nombre === b.nombre ? (a.creada < b.creada ? 1 : -1) : a.nombre < b.nombre ? 1 : -1,
      );

  /** `senderTag`: 'bancolombia' (dominio + DKIM verificados) o 'no_verificado'. */
  function agregar(source, messageId, receivedAt, textoRelevante, senderTag = 'bancolombia') {
    const existente = filas.find((f) => f.messageId === messageId);
    if (existente) return existente.rowId;
    const rowId = `r_${String(filas.length + 1).padStart(6, '0')}`;
    filas.push({
      rowId,
      source,
      messageId,
      receivedAt,
      senderTag,
      textoRelevante: textoRelevante.slice(0, 600),
      estado: 'nuevo',
    });
    return rowId;
  }
  estado.agregar = agregar;

  /** ping, pending y ack, con los parámetros en el cuerpo de un POST. */
  function atender(q) {
    const accion = q.action;
    if (accion === 'ping')
      return {
        ok: true,
        version: 1,
        serverTime: new Date().toISOString(),
        ultimaCaptura: estado.ultimaCaptura,
        pendientes: filas.filter((f) => f.estado === 'nuevo').length,
      };
    if (accion === 'pending') {
      const limite = Math.min(Math.max(Number(q.limit) || 50, 1), 100);
      let i = Number(q.cursor) || 0;
      const items = [];
      for (; i < filas.length && items.length < limite; i++) {
        if (filas[i].estado !== 'nuevo') continue;
        const item = { ...filas[i] };
        delete item.estado;
        items.push(item);
      }
      return {
        ok: true,
        version: 1,
        serverTime: new Date().toISOString(),
        ultimaCaptura: estado.ultimaCaptura,
        cursor: String(i),
        items,
      };
    }
    if (accion === 'ack') {
      const ids = (Array.isArray(q.ids) ? q.ids : String(q.ids ?? '').split(',')).filter(Boolean);
      if (!ids.length) return { ok: false, error: 'bad_request' };
      estado.peticionesAck.push(ids);
      let acked = 0;
      for (const f of filas) {
        if (ids.includes(f.rowId)) {
          f.estado = 'importado';
          acked++;
        }
      }
      return { ok: true, acked };
    }
    if (accion === 'backup_put') {
      const contenido = typeof q.contenido === 'string' ? q.contenido : '';
      if (!RE_NOMBRE_COPIA.test(String(q.nombre ?? '')) || !contenido)
        return { ok: false, error: 'bad_request' };
      let paquete;
      try {
        paquete = JSON.parse(contenido);
      } catch {
        return { ok: false, error: 'not_encrypted' };
      }
      if (paquete?.formato !== 'finanzas-cifrado-v1') return { ok: false, error: 'not_encrypted' };
      estado.copias = estado.copias.filter((c) => c.nombre !== q.nombre);
      const id = randomUUID();
      estado.copias.push({ id, nombre: q.nombre, creada: new Date().toISOString(), contenido });
      const quedan = new Set(
        resumenCopias()
          .slice(0, MAX_COPIAS)
          .map((c) => c.id),
      );
      estado.copias = estado.copias.filter((c) => quedan.has(c.id));
      return { ok: true, id, nombre: q.nombre, bytes: contenido.length, guardadas: estado.copias.length };
    }
    if (accion === 'backup_list') return { ok: true, copias: resumenCopias() };
    if (accion === 'avisos_prueba') {
      estado.pruebasAviso = (estado.pruebasAviso ?? 0) + 1;
      return { ok: true, para: 'y***@ejemplo.com' };
    }
    if (accion === 'avisos_put') {
      if (!Array.isArray(q.vencimientos)) return { ok: false, error: 'bad_request' };
      estado.avisos = q.vencimientos.map(({ id, nombre, fecha }) => ({ id, nombre, fecha }));
      return { ok: true, guardados: estado.avisos.length };
    }
    if (accion === 'backup_get') {
      const copia = estado.copias.find((c) => c.id === q.id);
      return copia
        ? { ok: true, nombre: copia.nombre, contenido: copia.contenido }
        : { ok: false, error: 'not_found' };
    }
    return { ok: false, error: 'bad_request' };
  }

  const servidor = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const json = (o, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify(o));
    };
    if (url.pathname === '/exec') {
      peticiones++;
      if (estado.fallarProximas > 0) {
        estado.fallarProximas--;
        return json({ ok: false, error: 'internal' }, 500);
      }
      if (peticiones > limitePorMinuto) return json({ ok: false, error: 'rate_limited' });
      if (req.method === 'POST') {
        let cuerpo = '';
        for await (const trozo of req) cuerpo += trozo;
        let p;
        try {
          p = JSON.parse(cuerpo);
        } catch {
          return json({ ok: false, error: 'bad_request' });
        }
        if (p.token !== token) return json({ ok: false, error: 'unauthorized' });
        if (!p.action) return json({ ok: false, error: 'bad_request' });
        return json(atender(p));
      }
      // Como Code.gs desde 6.1: por GET no se atiende nada (el token no debe ir en la URL).
      if (url.searchParams.has('token')) estado.tokensEnUrl++;
      return json({ ok: false, error: 'use_post' });
    }
    if (!servirApp) return json({ ok: false, error: 'bad_request' }, 404);
    try {
      const ruta = normalize(url.pathname === '/' ? '/index.html' : url.pathname);
      const archivo = join(raiz, ruta);
      if (!archivo.startsWith(raiz) || /(^|\/)\.[^/]/.test(ruta)) throw new Error('fuera de la raíz');
      const contenido = await readFile(archivo);
      res.writeHead(200, { 'content-type': TIPOS[extname(archivo)] ?? 'application/octet-stream' });
      res.end(contenido);
    } catch {
      res.writeHead(404);
      res.end('No encontrado');
    }
  });
  return { servidor, estado };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const iPuerto = process.argv.indexOf('--port');
  const puerto = iPuerto > 0 ? Number(process.argv[iPuerto + 1]) : 8787;
  const { servidor } = crearMock({ servirApp: process.argv.includes('--static') });
  servidor.listen(puerto, '127.0.0.1', () => {
    console.log(`Mock en http://localhost:${puerto}/exec (token: ${TOKEN_MOCK})`);
    if (process.argv.includes('--static')) console.log(`App en http://localhost:${puerto}/`);
  });
}
