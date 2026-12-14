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
import { migrar } from './migraciones.js';

export const MIN_FRASE = 12;
export const DIAS_COPIA_NUBE = 7;
// Una copia que nunca se ha intentado abrir no es una copia: cada 30 días se baja y se revisa.
export const DIAS_VERIFICACION = 30;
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

/** ¿Toca revisar que la última copia se puede abrir? (nunca revisada, o hace 30 días o más). */
export function tocaVerificar(settings, ahora = new Date()) {
  if (!copiaNubeLista(settings) || !settings.copiaNube.ultima) return false;
  const verificada = Date.parse(settings.copiaNube.verificada?.fecha ?? '');
  return !Number.isFinite(verificada) || ahora - verificada >= DIAS_VERIFICACION * 86400000;
}

/**
 * Baja la copia más reciente, la descifra con la frase guardada y la valida, sin tocar los datos.
 * Anota el resultado en settings.copiaNube.verificada; si falla, lanza el error (y no lo anota).
 */
export async function verificarUltimaCopia({ cliente, datos, ahora = new Date() }) {
  const conf = datos.settings.copiaNube;
  validarFrase(conf?.frase);
  const [ultima] = await listarCopias(cliente);
  if (!ultima) throw new Error('No hay ninguna copia guardada para revisar');
  // Igual que al restaurar: se descifra, se valida y se migra (en una copia, sin tocar los datos).
  const { datos: abierta } = migrar(structuredClone(await bajarCopia(cliente, ultima.id, conf.frase)));
  const verificada = {
    fecha: ahora.toISOString(),
    nombre: ultima.nombre,
    movimientos: abierta.transactions.length,
    cuentas: abierta.accounts.length,
  };
  conf.verificada = verificada;
  delete conf.errorVerificacion;
  return verificada;
}
