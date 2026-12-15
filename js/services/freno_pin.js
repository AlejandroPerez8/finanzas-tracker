/*
 * Freno a quien prueba PIN al azar: tras 5 fallos, espera de 30 s que se duplica en cada fallo
 * (tope 15 min). Vive en localStorage para que recargar la página no la borre. Lo comparten la
 * pantalla de PIN normal y la de datos cifrados.
 */
const LLAVE_FALLOS_PIN = 'finanzas-pin-fallos';
const FALLOS_LIBRES = 5;

export function esperaPin(fallos) {
  if (fallos < FALLOS_LIBRES) return 0;
  return Math.min(30_000 * 2 ** (fallos - FALLOS_LIBRES), 15 * 60_000);
}

export function leerFallosPin() {
  try {
    const r = JSON.parse(localStorage.getItem(LLAVE_FALLOS_PIN) || '{}');
    return { fallos: Number(r.fallos) || 0, hasta: Number(r.hasta) || 0 };
  } catch {
    return { fallos: 0, hasta: 0 };
  }
}

export function guardarFallosPin(r) {
  try {
    if (r) localStorage.setItem(LLAVE_FALLOS_PIN, JSON.stringify(r));
    else localStorage.removeItem(LLAVE_FALLOS_PIN);
  } catch {
    // Sin localStorage el freno dura lo que dure la pestaña.
  }
}

/** Anota un fallo y devuelve el mensaje para mostrar. */
export function registrarFalloPin() {
  const fallos = leerFallosPin().fallos + 1;
  const espera = esperaPin(fallos);
  guardarFallosPin({ fallos, hasta: espera ? Date.now() + espera : 0 });
  return espera ? `PIN incorrecto. Espera ${Math.round(espera / 1000)} s antes de otro intento.` : 'PIN incorrecto';
}

/** Segundos que faltan para poder intentar otra vez (0 si ya se puede). */
export function segundosDeEspera() {
  return Math.max(0, Math.ceil((leerFallosPin().hasta - Date.now()) / 1000));
}
