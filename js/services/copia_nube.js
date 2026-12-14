/**
 * Copia automática en tu Google: la app cifra los datos en el celular (AES-GCM, la misma copia
 * cifrada que se descarga) y la manda al script de ingesta, que la guarda en una pestaña
 * "Copias" de su hoja privada. Google solo ve texto cifrado: sin la frase no se puede leer.
 *
 * Por qué en la hoja y no en Drive: DriveApp obliga a pedir permiso sobre TODO el Drive; la hoja
 * ya es del script, así que no hace falta ningún permiso nuevo.
 */

import { exportable, cifrar, descifrar, estaCifrado, validarCopia } from './backup.js';
import { diaBogota } from '../domain/fechas.js';

export const MIN_FRASE = 12;
export const DIAS_COPIA_NUBE = 7;
const RE_NOMBRE = /^finanzas-\d{4}-\d{2}-\d{2}\.cifrado\.json$/;

/** Nombre del archivo de la copia de un día (una por día: la del mismo día se reemplaza). */
export const nombreCopia = (ahora = new Date()) => `finanzas-${diaBogota(ahora)}.cifrado.json`;
export const nombreValido = (nombre) => RE_NOMBRE.test(String(nombre ?? ''));

/** Error claro si la frase no sirve para cifrar copias. */
export function validarFrase(frase) {
  if (typeof frase !== 'string' || frase.trim().length < MIN_FRASE)
    throw new Error(`La frase debe tener al menos ${MIN_FRASE} caracteres`);
  return frase;
}

/** ¿Está todo lo necesario para copiar? (copia activa, frase y conexión con el script). */
export function copiaNubeLista(settings) {
  const c = settings?.copiaNube;
  const i = settings?.ingesta;
  return Boolean(c?.activa && c?.frase && i?.url && i?.token);
}

/** ¿Toca la copia semanal? */
export function tocaCopiaNube(settings, ahora = new Date()) {
  if (!copiaNubeLista(settings)) return false;
  const ultima = Date.parse(settings.copiaNube.ultima ?? '');
  return !Number.isFinite(ultima) || ahora - ultima >= DIAS_COPIA_NUBE * 86400000;
}

/**
 * Cifra y sube. Anota la fecha en settings (también cuenta como copia para el recordatorio).
 * @param {{cliente:{copias:{guardar:Function}}, datos:object, ahora?:Date}} p
 */
export async function subirCopia({ cliente, datos, ahora = new Date() }) {
  const conf = datos.settings.copiaNube;
  validarFrase(conf?.frase);
  const paquete = await cifrar(exportable(datos), conf.frase);
  const nombre = nombreCopia(ahora);
  const r = await cliente.copias.guardar(nombre, JSON.stringify(paquete));
  const cuando = ahora.toISOString();
  conf.ultima = cuando;
  delete conf.ultimoError;
  datos.settings.ultimaCopia = cuando;
  delete datos.settings.copiaPospuestaHasta;
  return { nombre, bytes: r?.bytes ?? null, guardadas: r?.guardadas ?? null };
}

/** Lista de copias guardadas, de la más nueva a la más vieja, solo con campos conocidos. */
export async function listarCopias(cliente) {
  const r = await cliente.copias.listar();
  if (!Array.isArray(r?.copias)) throw new Error('La lista de copias no es válida');
  return r.copias
    .filter((c) => c && typeof c.id === 'string' && nombreValido(c.nombre))
    .map((c) => ({
      id: c.id,
      nombre: c.nombre,
      creada: typeof c.creada === 'string' ? c.creada : '',
      bytes: Number.isFinite(c.bytes) ? c.bytes : null,
    }))
    .sort((a, b) => (a.nombre === b.nombre ? (a.creada < b.creada ? 1 : -1) : a.nombre < b.nombre ? 1 : -1));
}

/** Baja, descifra y valida una copia. Lanza "Clave incorrecta..." si la frase no es la correcta. */
export async function bajarCopia(cliente, id, frase) {
  const r = await cliente.copias.leer(id);
  let paquete;
  try {
    paquete = JSON.parse(r?.contenido);
  } catch {
    throw new Error('La copia guardada está dañada');
  }
  if (!estaCifrado(paquete)) throw new Error('La copia guardada no está cifrada');
  return validarCopia(await descifrar(paquete, frase));
}
