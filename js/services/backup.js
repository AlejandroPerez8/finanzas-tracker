/** Exportación e importación de copias, con cifrado opcional AES-GCM y PBKDF2. */

const ITERACIONES = 310000;

/** Copia sin secretos: el token, la URL y la clave nunca salen en un export. */
export function exportable(datos) {
  const copia = structuredClone(datos);
  if (copia.settings?.ingesta) {
    delete copia.settings.ingesta.token;
    delete copia.settings.ingesta.url;
  }
  delete copia.settings?.pinHash;
  delete copia.settings?.pinSal;
  delete copia.settings?.pinIteraciones;
  delete copia.settings?.apiKey;
  // La llave de Face ID / huella pertenece a este dispositivo: en otro no serviría.
  delete copia.settings?.biometria;
  // La frase de la copia automática nunca va dentro de una copia (ni cifrada).
  delete copia.settings?.copiaNube;
  return copia;
}

export const DIAS_RECORDAR_COPIA = 30;
const MIN_MOVIMIENTOS_RECORDAR = 10;

/**
 * ¿Toca recordar una copia? Los datos solo viven en este dispositivo: perderlo o borrar el
 * navegador sin copia es perderlo todo.
 * @returns {null | {dias: number|null}} null si no hace falta; `dias` null = nunca se ha hecho.
 */
export function recordatorioCopia(datos, ahora = new Date()) {
  if ((datos.transactions?.length ?? 0) < MIN_MOVIMIENTOS_RECORDAR) return null;
  const pospuesto = datos.settings?.copiaPospuestaHasta;
  if (pospuesto && new Date(pospuesto) > ahora) return null;
  const ultima = datos.settings?.ultimaCopia;
  if (!ultima) return { dias: null };
  const dias = Math.floor((ahora - new Date(ultima)) / 86400000);
  return dias >= DIAS_RECORDAR_COPIA ? { dias } : null;
}

/** Valida la forma mínima de una copia antes de reemplazar los datos. */
export function validarCopia(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj))
    throw new Error('La copia no tiene el formato esperado');
  for (const campo of ['accounts', 'transactions']) {
    if (obj[campo] !== undefined && !Array.isArray(obj[campo]))
      throw new Error(`El campo ${campo} no es una lista`);
  }
  if (obj.schemaVersion !== undefined && !Number.isInteger(obj.schemaVersion))
    throw new Error('schemaVersion inválido');
  return obj;
}

/**
 * Bytes → Base64 por trozos. `String.fromCharCode(...bytes)` con todo el arreglo de una vez
 * revienta la pila ("Maximum call stack size exceeded") desde unos 150 KB: con unos 600
 * movimientos la copia cifrada ya no se podía generar.
 */
export function aBase64(bytes) {
  const arreglo = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const TROZO = 0x8000;
  let binario = '';
  for (let i = 0; i < arreglo.length; i += TROZO) {
    binario += String.fromCharCode.apply(null, arreglo.subarray(i, i + TROZO));
  }
  return btoa(binario);
}

export const deBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64 = aBase64;
const deB64 = deBase64;

async function derivarClave(clave, sal) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: sal, iterations: ITERACIONES, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Cifra un objeto con una clave escrita por el usuario. */
export async function cifrar(obj, clave) {
  if (!clave || clave.length < 8) throw new Error('La clave debe tener al menos 8 caracteres');
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const llave = await derivarClave(clave, sal);
  const cifrado = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    llave,
    new TextEncoder().encode(JSON.stringify(obj)),
  );
  return {
    formato: 'finanzas-cifrado-v1',
    iteraciones: ITERACIONES,
    sal: b64(sal),
    iv: b64(iv),
    datos: b64(cifrado),
  };
}

/** ¿Es un archivo cifrado por `cifrar`? */
export const estaCifrado = (obj) => obj?.formato === 'finanzas-cifrado-v1';

/** Descifra; una clave incorrecta produce un error comprensible. */
export async function descifrar(paquete, clave) {
  const llave = await derivarClave(clave, deB64(paquete.sal));
  try {
    const plano = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: deB64(paquete.iv) },
      llave,
      deB64(paquete.datos),
    );
    return JSON.parse(new TextDecoder().decode(plano));
  } catch {
    throw new Error('Clave incorrecta o archivo dañado');
  }
}
