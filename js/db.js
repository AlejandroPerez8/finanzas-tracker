/**
 * Persistencia: IndexedDB con respaldo en localStorage. Mismas base y clave que la v4.
 * Antes de migrar se guarda una instantánea; si la migración falla, los datos quedan intactos.
 */

import { migrar, VERSION_ACTUAL } from './services/migraciones.js';
import {
  esCifradoLocal,
  crearSobre,
  cifrarLocal,
  descifrarLocal,
  abrirConPin,
  sobreDe,
  envolverConHuella,
  envolverConPin,
  sinHuella,
  ITERACIONES_LOCAL,
} from './services/cifrado_local.js';

const DB_NOMBRE = 'finanzas-tracker-db';
const DB_ALMACEN = 'kv';
export const CLAVE_DATOS = 'finance-data';

let conexion = null;
let intentado = false;
/** Con el cifrado activo: el sobre (claves envueltas) y la clave de datos, solo en memoria. */
let cifrado = null;

function abrir() {
  return new Promise((resolve) => {
    if (intentado) return resolve(conexion);
    intentado = true;
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(DB_NOMBRE, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_ALMACEN);
      req.onsuccess = () => {
        conexion = req.result;
        resolve(conexion);
      };
      req.onerror = () => resolve(null);
    } catch (err) {
      console.warn('IndexedDB no disponible', err);
      resolve(null);
    }
  });
}

async function leer(clave) {
  const db = await abrir();
  if (db) {
    const valor = await new Promise((resolve) => {
      const req = db.transaction(DB_ALMACEN, 'readonly').objectStore(DB_ALMACEN).get(clave);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
    if (valor) return valor;
  }
  try {
    return localStorage.getItem(clave);
  } catch (err) {
    console.warn('localStorage no disponible', err);
    return null;
  }
}

/** Escribe en ambos almacenes. Lanza si ninguno pudo guardar: nunca se reporta éxito falso. */
async function escribir(clave, valor) {
  let guardado = false;
  const db = await abrir();
  const operar = (fn) =>
    new Promise((resolve) => {
      try {
        const tx = db.transaction(DB_ALMACEN, 'readwrite');
        fn(tx.objectStore(DB_ALMACEN));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  const enIdb = db ? await operar((s) => s.put(valor, clave)) : false;
  guardado = enIdb;
  try {
    localStorage.setItem(clave, valor);
    guardado = true;
    // `leer` prefiere IndexedDB: si allí quedó una versión vieja, se borra para que gane la nueva.
    if (db && !enIdb) await operar((s) => s.delete(clave));
  } catch (err) {
    // El respaldo puede llenarse; solo es fatal si IndexedDB tampoco guardó.
    if (!guardado) console.error('No se pudo guardar', err);
  }
  if (!guardado) throw new Error('No se pudieron guardar los datos en este dispositivo');
}

/**
 * Carga y migra. Con datos corruptos o migración fallida devuelve `error` y no sobrescribe nada.
 * Si los datos están cifrados devuelve `bloqueado` con el paquete: hay que abrirlo con
 * `abrirCifrados` (PIN o huella) antes de usar nada.
 * @returns {Promise<{datos:object|null, error:string|null, migro:boolean, bloqueado?:object}>}
 */
export async function cargar() {
  const crudo = await leer(CLAVE_DATOS);
  if (!crudo) return { datos: migrar({}).datos, error: null, migro: false };
  let original;
  try {
    original = JSON.parse(crudo);
  } catch (err) {
    return { datos: null, error: `Datos ilegibles: ${err.message}`, migro: false };
  }
  if (esCifradoLocal(original)) return { datos: null, error: null, migro: false, bloqueado: original };
  return migrarYGuardar(original, crudo);
}

async function migrarYGuardar(original, crudoParaRespaldo) {
  try {
    const previa = original.schemaVersion ?? 1;
    if (previa !== VERSION_ACTUAL) await escribir(`${CLAVE_DATOS}.respaldo.v${previa}`, crudoParaRespaldo);
    const { datos, migro } = migrar(original);
    if (migro) await guardar(datos);
    return { datos, error: null, migro };
  } catch (err) {
    return { datos: null, error: err.message, migro: false };
  }
}

/**
 * Abre los datos cifrados con la clave de datos ya desenvuelta (por PIN o huella) y deja el
 * cifrado activo para los guardados siguientes. El respaldo previo a una migración queda cifrado.
 */
export async function abrirCifrados(paquete, claveDatos) {
  let original;
  try {
    original = JSON.parse(await descifrarLocal(paquete, claveDatos));
  } catch (err) {
    return { datos: null, error: err.message, migro: false };
  }
  cifrado = { sobre: sobreDe(paquete), claveDatos };
  return migrarYGuardar(original, JSON.stringify(paquete));
}

/** Atajo para pruebas y para la pantalla de bloqueo: PIN → clave de datos (null si no es). */
export const claveConPin = abrirConPin;

export const cifradoActivo = () => cifrado !== null;
export const huellaEnCifrado = () => cifrado?.sobre.huella ?? null;

/** Guarda el estado completo (cifrado si el cifrado está activo). */
export async function guardar(datos) {
  const texto = JSON.stringify(datos);
  if (!cifrado) return escribir(CLAVE_DATOS, texto);
  return escribir(CLAVE_DATOS, JSON.stringify(await cifrarLocal(cifrado.sobre, cifrado.claveDatos, texto)));
}

/** Lista las claves guardadas (IndexedDB y localStorage) que empiezan por `prefijo`. */
async function clavesCon(prefijo) {
  const claves = new Set();
  const db = await abrir();
  if (db) {
    const todas = await new Promise((resolve) => {
      try {
        const req = db.transaction(DB_ALMACEN, 'readonly').objectStore(DB_ALMACEN).getAllKeys();
        req.onsuccess = () => resolve(req.result ?? []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    todas.filter((c) => String(c).startsWith(prefijo)).forEach((c) => claves.add(String(c)));
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const c = localStorage.key(i);
      if (c?.startsWith(prefijo)) claves.add(c);
    }
  } catch {
    // sin localStorage no hay nada que listar
  }
  return [...claves];
}

async function borrar(clave) {
  const db = await abrir();
  if (db) {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(DB_ALMACEN, 'readwrite');
        tx.objectStore(DB_ALMACEN).delete(clave);
        tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  try {
    localStorage.removeItem(clave);
  } catch {
    // nada
  }
}

/** Respaldos de migraciones que quedaron sin cifrar (de antes de activar el cifrado). */
async function borrarRespaldosPlanos() {
  for (const clave of await clavesCon(`${CLAVE_DATOS}.respaldo.`)) {
    const valor = await leer(clave);
    let cifradoYa = false;
    try {
      cifradoYa = esCifradoLocal(JSON.parse(valor));
    } catch {
      // ilegible: igual se borra, no sirve como respaldo
    }
    if (!cifradoYa) await borrar(clave);
  }
}

/**
 * Activa el cifrado: crea la clave, cifra, escribe, vuelve a leer y descifra para comprobar, y
 * solo entonces borra los respaldos sin cifrar. Si algo falla, los datos quedan como estaban.
 */
export async function activarCifrado(datos, pin, { iteraciones = ITERACIONES_LOCAL } = {}) {
  if (cifrado) throw new Error('El cifrado ya está activo');
  const texto = JSON.stringify(datos);
  const { claveDatos, sobre } = await crearSobre(pin, iteraciones);
  const paquete = await cifrarLocal(sobre, claveDatos, texto);
  await escribir(CLAVE_DATOS, JSON.stringify(paquete));
  try {
    const leido = JSON.parse(await leer(CLAVE_DATOS));
    const clave = await abrirConPin(leido, pin);
    if (!clave || (await descifrarLocal(leido, clave)) !== texto)
      throw new Error('la comprobación no coincidió');
  } catch (err) {
    await escribir(CLAVE_DATOS, texto);
    throw new Error(`No se activó el cifrado: ${err.message}`);
  }
  cifrado = { sobre, claveDatos };
  await borrarRespaldosPlanos();
}

/** Vuelve a guardar sin cifrar (por ejemplo, al quitar el PIN). */
export async function desactivarCifrado(datos) {
  if (!cifrado) return;
  await escribir(CLAVE_DATOS, JSON.stringify(datos));
  cifrado = null;
}

/** Cambia el PIN que abre los datos (la clave de datos no cambia). */
export async function cambiarPinCifrado(datos, pinNuevo, { iteraciones = ITERACIONES_LOCAL } = {}) {
  if (!cifrado) return;
  const pin = await envolverConPin(cifrado.claveDatos, pinNuevo, iteraciones);
  cifrado = { ...cifrado, sobre: { ...cifrado.sobre, pin } };
  await guardar(datos);
}

/** Agrega la huella (salida PRF) como segunda forma de abrir. */
export async function agregarHuellaCifrado(datos, salidaPrf, info) {
  if (!cifrado) return;
  cifrado = {
    ...cifrado,
    sobre: await envolverConHuella(cifrado.sobre, cifrado.claveDatos, salidaPrf, info),
  };
  await guardar(datos);
}

export async function quitarHuellaCifrado(datos) {
  if (!cifrado?.sobre.huella) return;
  cifrado = { ...cifrado, sobre: sinHuella(cifrado.sobre) };
  await guardar(datos);
}

/** Borra los datos de este celular (PIN olvidado). Las copias en la nube no se tocan. */
export async function borrarTodo() {
  for (const clave of [CLAVE_DATOS, ...(await clavesCon(`${CLAVE_DATOS}.respaldo.`))]) await borrar(clave);
  cifrado = null;
}

/** Tamaño aproximado de los datos en bytes. */
export const tamanoDatos = (datos) => new Blob([JSON.stringify(datos)]).size;
