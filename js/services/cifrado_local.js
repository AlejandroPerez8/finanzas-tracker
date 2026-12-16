/**
 * Cifrado de los datos guardados en el celular (6.5).
 *
 * Una clave de datos aleatoria (256 bits) cifra todo con AES-GCM. Esa clave nunca se guarda tal
 * cual: se guarda "envuelta" (cifrada) una vez con una clave sacada del PIN (PBKDF2-SHA256) y,
 * si el celular lo permite, otra con la huella (salida PRF de la llave de acceso, vía HKDF).
 * Abrir = desenvolver la clave con cualquiera de las dos y descifrar. Un PIN equivocado no
 * desenvuelve nada: AES-GCM detecta que la clave no es la correcta.
 *
 * Lo que queda guardado en el celular:
 * { formato, pin: { sal, iteraciones, iv, clave }, huella?: { id, transportes, salPrf, salHkdf, iv, clave },
 *   iv, datos }
 */
import { aBase64, deBase64 } from './backup.js';

export const FORMATO_LOCAL = 'finanzas-local-v1';
export const ITERACIONES_LOCAL = 600000;

const sutil = () => globalThis.crypto.subtle;
const azar = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const AES = { name: 'AES-GCM', length: 256 };

export const esCifradoLocal = (obj) => obj?.formato === FORMATO_LOCAL && !!obj.pin && !!obj.datos;

async function kekDesdePin(pin, sal, iteraciones) {
  const base = await sutil().importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return sutil().deriveKey(
    { name: 'PBKDF2', salt: sal, iterations: iteraciones, hash: 'SHA-256' },
    base,
    AES,
    false,
    ['encrypt', 'decrypt'],
  );
}

async function kekDesdePrf(salidaPrf, salHkdf) {
  const base = await sutil().importKey('raw', new Uint8Array(salidaPrf), 'HKDF', false, ['deriveKey']);
  return sutil().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: salHkdf, info: new TextEncoder().encode('finanzas-local-v1') },
    base,
    AES,
    false,
    ['encrypt', 'decrypt'],
  );
}

async function envolver(claveDatos, kek) {
  const iv = azar(12);
  const cifrada = new Uint8Array(await sutil().encrypt({ name: 'AES-GCM', iv }, kek, claveDatos));
  return { iv: aBase64(iv), clave: aBase64(cifrada) };
}

async function desenvolver(envoltura, kek) {
  try {
    return new Uint8Array(
      await sutil().decrypt({ name: 'AES-GCM', iv: deBase64(envoltura.iv) }, kek, deBase64(envoltura.clave)),
    );
  } catch {
    return null;
  }
}

const importarDatos = (claveDatos) =>
  sutil().importKey('raw', claveDatos, AES, false, ['encrypt', 'decrypt']);

/** Envoltura de la clave de datos con un PIN (sal nueva). */
export async function envolverConPin(claveDatos, pin, iteraciones = ITERACIONES_LOCAL) {
  if (!/^\d{4,8}$/.test(String(pin))) throw new Error('El PIN debe tener de 4 a 8 dígitos');
  const sal = azar(16);
  const env = await envolver(claveDatos, await kekDesdePin(pin, sal, iteraciones));
  return { sal: aBase64(sal), iteraciones, ...env };
}

/** Clave de datos nueva + sobre con la envoltura del PIN. */
export async function crearSobre(pin, iteraciones = ITERACIONES_LOCAL) {
  const claveDatos = azar(32);
  const pinEnv = await envolverConPin(claveDatos, pin, iteraciones);
  return { claveDatos, sobre: { formato: FORMATO_LOCAL, pin: pinEnv } };
}

/**
 * Agrega (o reemplaza) la envoltura de la huella. `salidaPrf` viene de la llave de acceso; `id` y
 * `transportes` la identifican para pedirla al abrir (antes de tener los datos).
 */
export async function envolverConHuella(sobre, claveDatos, salidaPrf, { id, transportes, salPrf }) {
  const salHkdf = azar(16);
  const env = await envolver(claveDatos, await kekDesdePrf(salidaPrf, salHkdf));
  return { ...sobre, huella: { id, transportes, salPrf, salHkdf: aBase64(salHkdf), ...env } };
}

export function sinHuella(sobre) {
  const resto = { ...sobre };
  delete resto.huella;
  return resto;
}

/** Abre con el PIN. Devuelve la clave de datos o null si el PIN no es el correcto. */
export async function abrirConPin(sobre, pin) {
  const p = sobre.pin;
  return desenvolver(p, await kekDesdePin(pin, deBase64(p.sal), p.iteraciones));
}

/** Abre con la salida PRF de la huella. null si no corresponde. */
export async function abrirConHuella(sobre, salidaPrf) {
  if (!sobre.huella) return null;
  return desenvolver(sobre.huella, await kekDesdePrf(salidaPrf, deBase64(sobre.huella.salHkdf)));
}

/** Cifra el texto (JSON de los datos) y lo empaca con el sobre. */
export async function cifrarLocal(sobre, claveDatos, texto) {
  const iv = azar(12);
  const datos = new Uint8Array(
    await sutil().encrypt(
      { name: 'AES-GCM', iv },
      await importarDatos(claveDatos),
      new TextEncoder().encode(texto),
    ),
  );
  return { ...sobre, iv: aBase64(iv), datos: aBase64(datos) };
}

/** Descifra el paquete y devuelve el texto. Lanza si la clave no corresponde o el paquete se dañó. */
export async function descifrarLocal(paquete, claveDatos) {
  try {
    const plano = await sutil().decrypt(
      { name: 'AES-GCM', iv: deBase64(paquete.iv) },
      await importarDatos(claveDatos),
      deBase64(paquete.datos),
    );
    return new TextDecoder().decode(plano);
  } catch {
    throw new Error('No se pudieron descifrar los datos de este celular');
  }
}

/** El sobre sin los datos (lo que hay que conservar entre guardados). */
export function sobreDe(paquete) {
  const sobre = { ...paquete };
  delete sobre.iv;
  delete sobre.datos;
  return sobre;
}
