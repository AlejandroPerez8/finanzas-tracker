/**
 * Desbloqueo con Face ID, Touch ID o huella (WebAuthn con el autenticador del propio equipo).
 *
 * Cómo funciona sin servidor: al activarlo, el celular crea un par de llaves; la privada nunca
 * sale del chip seguro y solo firma tras verificar tu rostro o huella. Guardamos la llave
 * pública. Al abrir la app pedimos una firma sobre un desafío aleatorio y la comprobamos aquí:
 * desafío, origen, sitio, la marca "usuario verificado" (UV) y la firma misma.
 *
 * Sin el cifrado de 6.5 es un bloqueo de la pantalla; con él y PRF, también abre los datos cifrados.
 * El PIN sigue siendo obligatorio como respaldo: si Face ID falla, se entra con el PIN.
 */

const ALG_ES256 = -7;
const ALG_RS256 = -257;
const FLAG_UP = 0x01; // usuario presente
const FLAG_UV = 0x04; // usuario verificado (rostro, huella o código del equipo)

export const aBase64Url = (bytes) => {
  const arreglo = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binario = '';
  for (let i = 0; i < arreglo.length; i += 0x8000)
    binario += String.fromCharCode.apply(null, arreglo.subarray(i, i + 0x8000));
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const deBase64Url = (texto) => {
  const b64 = texto.replace(/-/g, '+').replace(/_/g, '/');
  const relleno = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  return Uint8Array.from(atob(relleno), (c) => c.charCodeAt(0));
};

/**
 * "Face ID" en equipos de Apple. En Android se dice "huella": Android solo deja firmar llaves
 * (WebAuthn) con biometría de clase 3. El rostro de casi todos los Android (Samsung, Xiaomi,
 * Motorola...) es clase 2 y no cuenta, así que el sistema pide el PIN o patrón del celular.
 */
export function nombreBiometria(agente = globalThis.navigator?.userAgent ?? '') {
  if (/iPhone|iPad/.test(agente)) return 'Face ID';
  if (/Macintosh/.test(agente)) return 'Touch ID';
  if (/Android/.test(agente)) return 'huella';
  return 'huella o rostro';
}

/** Lo que conviene saber antes de activarla en este equipo (o null si no hay nada que advertir). */
export function avisoBiometria(agente = globalThis.navigator?.userAgent ?? '') {
  if (!/Android/.test(agente)) return null;
  return (
    'En Android la verificación la hace el sistema, no la app. La llave se guarda en el ' +
    'Administrador de contraseñas de Google: la primera vez Android puede pedirte una sola vez el ' +
    'código del celular para protegerla; después usa la huella. El rostro solo cuenta en celulares ' +
    'con reconocimiento facial de seguridad alta (como los Pixel 8 o posteriores). La dirección que ' +
    'aparece en el aviso es la de la app (github.io), no GitHub pidiéndote nada.'
  );
}

/**
 * ¿Es una llave creada antes de 6.5 (no descubrible)? En Android esas llaves suelen pedir el
 * código del celular en vez de la huella: conviene volver a registrarla.
 */
export const llaveAntigua = (guardada) => Boolean(guardada) && !guardada.tipo;

/**
 * En Android no se abre el aviso del sistema solo: se espera a que toques "Entrar con huella".
 * Lanzarlo al abrir la app, sin un toque, hace que Android muestre de una el código del celular.
 */
export const pedirAlAbrir = (agente = globalThis.navigator?.userAgent ?? '') => !/Android/.test(agente);

// La llave vive en el propio celular: decirlo evita que Android ofrezca "usar otro dispositivo"
// (código QR) o un gestor de contraseñas antes de pedir la huella.
const TRANSPORTES_LOCALES = ['internal'];

/** ¿Este equipo tiene un autenticador con biometría o código propio? */
export async function biometriaDisponible(win = globalThis) {
  try {
    const PKC = win.PublicKeyCredential;
    if (!PKC?.isUserVerifyingPlatformAuthenticatorAvailable || !win.isSecureContext) return false;
    return await PKC.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** Partes del authenticatorData (W3C WebAuthn §6.1). */
export function leerDatosAutenticador(datos) {
  const bytes = new Uint8Array(datos);
  if (bytes.length < 37) throw new Error('Datos del autenticador incompletos');
  const flags = bytes[32];
  return {
    rpIdHash: bytes.slice(0, 32),
    flags,
    presente: (flags & FLAG_UP) !== 0,
    verificado: (flags & FLAG_UV) !== 0,
  };
}

/** Firma ECDSA en DER (SEQUENCE de dos INTEGER) → r‖s de 64 bytes, que es lo que pide WebCrypto. */
export function derARaw(der) {
  const b = new Uint8Array(der);
  if (b[0] !== 0x30) throw new Error('Firma con formato desconocido');
  let i = b[1] & 0x80 ? 2 + (b[1] & 0x7f) : 2;
  const entero = () => {
    if (b[i] !== 0x02) throw new Error('Firma con formato desconocido');
    const largo = b[i + 1];
    let valor = b.slice(i + 2, i + 2 + largo);
    i += 2 + largo;
    while (valor.length > 32 && valor[0] === 0) valor = valor.slice(1);
    if (valor.length > 32) throw new Error('Firma con formato desconocido');
    const salida = new Uint8Array(32);
    salida.set(valor, 32 - valor.length);
    return salida;
  };
  const r = entero();
  const s = entero();
  const raw = new Uint8Array(64);
  raw.set(r);
  raw.set(s, 32);
  return raw;
}

const igualBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Comprueba una aserción. Lanza con un mensaje claro si algo no cuadra.
 * @param {{clave?:string, alg?:number}} guardada lo que se guardó al activar
 * @param {{clientDataJSON:ArrayBuffer, authenticatorData:ArrayBuffer, signature:ArrayBuffer}} respuesta
 * @param {{desafio:Uint8Array, origen:string, rpId:string, subtle?:SubtleCrypto}} esperado
 */
export async function verificarAsercion(
  guardada,
  respuesta,
  { desafio, origen, rpId, subtle = crypto.subtle },
) {
  const cliente = JSON.parse(new TextDecoder().decode(respuesta.clientDataJSON));
  if (cliente.type !== 'webauthn.get') throw new Error('Respuesta de otro tipo');
  if (!igualBytes(deBase64Url(cliente.challenge), desafio)) throw new Error('El desafío no coincide');
  if (cliente.origin !== origen) throw new Error('La respuesta viene de otro sitio');

  const auth = leerDatosAutenticador(respuesta.authenticatorData);
  const hashSitio = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
  if (!igualBytes(auth.rpIdHash, hashSitio)) throw new Error('La llave es de otro sitio');
  if (!auth.presente || !auth.verificado) throw new Error('El equipo no verificó tu identidad');

  // Algunos navegadores viejos no entregan la llave pública al activar: ahí basta con lo
  // anterior (el chip seguro solo responde a la llave registrada para este sitio).
  if (!guardada.clave) return true;
  const hashCliente = new Uint8Array(await subtle.digest('SHA-256', respuesta.clientDataJSON));
  const authBytes = new Uint8Array(respuesta.authenticatorData);
  const firmado = new Uint8Array(authBytes.length + hashCliente.length);
  firmado.set(authBytes);
  firmado.set(hashCliente, authBytes.length);
  const spki = deBase64Url(guardada.clave);
  let valida;
  if ((guardada.alg ?? ALG_ES256) === ALG_ES256) {
    const llave = await subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'verify',
    ]);
    valida = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      llave,
      derARaw(respuesta.signature),
      firmado,
    );
  } else if (guardada.alg === ALG_RS256) {
    const llave = await subtle.importKey(
      'spki',
      spki,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    valida = await subtle.verify('RSASSA-PKCS1-v1_5', llave, respuesta.signature, firmado);
  } else {
    throw new Error('Tipo de llave no soportado');
  }
  if (!valida) throw new Error('La firma no es válida');
  return true;
}

/** Crea la llave en este equipo. Devuelve lo que hay que guardar en ajustes. */
export async function activarBiometria({ nav = navigator, loc = location } = {}) {
  const credencial = await nav.credentials.create({
    publicKey: {
      rp: { name: 'Finanzas Tracker', id: loc.hostname },
      user: {
        id: crypto.getRandomValues(new Uint8Array(16)),
        name: 'finanzas',
        displayName: 'Finanzas Tracker',
      },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [
        { type: 'public-key', alg: ALG_ES256 },
        { type: 'public-key', alg: ALG_RS256 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        // Llave de acceso (passkey). En Android una llave "no descubrible" va por el camino
        // antiguo de Google Play Services, que en varios celulares solo pide el código del
        // celular; la llave de acceso la guarda el Administrador de contraseñas de Google y usa
        // la huella. También es la que entrega PRF (abrir los datos cifrados con la huella).
        residentKey: 'required',
        requireResidentKey: true,
      },
      timeout: 60000,
      attestation: 'none',
      hints: ['client-device'],
      // PRF: pide que la llave pueda entregar un secreto (sirve para abrir los datos cifrados).
      extensions: { prf: {}, credProps: true },
    },
  });
  if (!credencial) throw new Error('No se pudo activar');
  const extensiones = credencial.getClientExtensionResults?.() ?? {};
  const prf = extensiones.prf?.enabled === true;
  const r = credencial.response;
  const clave = typeof r.getPublicKey === 'function' ? r.getPublicKey() : null;
  const alg = typeof r.getPublicKeyAlgorithm === 'function' ? r.getPublicKeyAlgorithm() : ALG_ES256;
  const transportes = typeof r.getTransports === 'function' ? r.getTransports() : [];
  return {
    id: aBase64Url(credencial.rawId),
    ...(clave ? { clave: aBase64Url(clave) } : {}),
    alg,
    transportes: transportes?.length ? transportes : TRANSPORTES_LOCALES,
    ...(prf ? { prf: true } : {}),
    // 'llave-acceso' desde 6.5. Sin este campo es una llave antigua (ver llaveAntigua).
    tipo: extensiones.credProps?.rk === false ? 'local' : 'llave-acceso',
    creada: new Date().toISOString(),
  };
}

/**
 * Pide la huella y devuelve el secreto PRF de la llave para `salPrf` (base64url). Lanza si el
 * celular no entrega ese secreto: entonces la huella no puede abrir los datos cifrados.
 * `guardada` solo necesita { id, transportes }.
 */
export async function secretoDeHuella(guardada, salPrf, { nav = navigator, loc = location } = {}) {
  const asercion = await nav.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId: loc.hostname,
      allowCredentials: [
        {
          type: 'public-key',
          id: deBase64Url(guardada.id),
          transports: guardada.transportes ?? TRANSPORTES_LOCALES,
        },
      ],
      userVerification: 'required',
      timeout: 60000,
      hints: ['client-device'],
      extensions: { prf: { eval: { first: deBase64Url(salPrf) } } },
    },
  });
  if (!asercion) throw new Error('Cancelado');
  const primero = asercion.getClientExtensionResults?.()?.prf?.results?.first;
  if (!primero) throw new Error('Este celular no permite abrir datos cifrados con la huella');
  return new Uint8Array(primero);
}

/** Sal aleatoria para PRF (base64url), una por cifrado. */
export const nuevaSalPrf = () => aBase64Url(crypto.getRandomValues(new Uint8Array(32)));

/** Pide Face ID / huella y verifica la firma. Lanza si el usuario cancela o algo no cuadra. */
export async function desbloquearConBiometria(guardada, { nav = navigator, loc = location } = {}) {
  const desafio = crypto.getRandomValues(new Uint8Array(32));
  const asercion = await nav.credentials.get({
    publicKey: {
      challenge: desafio,
      rpId: loc.hostname,
      allowCredentials: [
        {
          type: 'public-key',
          id: deBase64Url(guardada.id),
          transports: guardada.transportes ?? TRANSPORTES_LOCALES,
        },
      ],
      userVerification: 'required',
      timeout: 60000,
      hints: ['client-device'],
    },
  });
  if (!asercion) throw new Error('Cancelado');
  return verificarAsercion(guardada, asercion.response, { desafio, origen: loc.origin, rpId: loc.hostname });
}
