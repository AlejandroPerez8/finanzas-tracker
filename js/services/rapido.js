/**
 * Registro rápido en una línea, para lo que no llega por correo:
 *   "almuerzo 18k efectivo", "tinto 3.500", "+1,2M nómina ayer", "mercado 250 mil tc 3 cuotas".
 * Devuelve una vista previa; nada se guarda hasta que el usuario confirma.
 */

import { interpretarMonto } from '../domain/money.js';
import { sumarDias, esDiaValido } from '../domain/fechas.js';
import { normalizarComercio } from '../domain/categorias.js';
import { categorizar } from './categorizacion.js';

const MULTIPLICADOR = {
  k: 1e3,
  mil: 1e3,
  m: 1e6,
  mm: 1e6,
  millon: 1e6,
  millones: 1e6,
  palo: 1e6,
  palos: 1e6,
};
const PALABRAS_INGRESO = /^(nomina|sueldo|salario|ingreso|recibi|prima|honorarios|reembolso)$/;
const PALABRAS_TARJETA = new Set(['tc', 'tarjeta', 'credito']);
const PALABRAS_EFECTIVO = new Set(['efectivo', 'cash', 'billete']);
const RELLENO = new Set([
  'en',
  'de',
  'con',
  'por',
  'el',
  'la',
  'un',
  'una',
  'para',
  'a',
  'pague',
  'gaste',
  'compre',
]);

const sinTildes = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "18k" → 18000, "1,2M" → 1200000, "12.500" → 12500. null si no es un monto. */
export function montoRapido(token, siguiente) {
  const m = /^\+?\$?(\d+(?:[.,]\d+)*)(k|mil|mm|m|millon|millones|palos?)?$/.exec(sinTildes(token));
  if (!m) return null;
  let sufijo = m[2];
  let consume = 1;
  if (!sufijo && siguiente && MULTIPLICADOR[sinTildes(siguiente)]) {
    sufijo = sinTildes(siguiente);
    consume = 2;
  }
  if (sufijo) {
    // Con multiplicador, el separador es decimal: "1,2M" y "1.5k".
    const n = Number(m[1].replace(',', '.'));
    if (!Number.isFinite(n)) return null;
    return { monto: Math.round(n * MULTIPLICADOR[sufijo]), consume };
  }
  const monto = interpretarMonto(m[1]);
  return monto ? { monto, consume } : null;
}

function fechaRapida(token, hoy) {
  const t = sinTildes(token);
  if (t === 'hoy') return hoy;
  if (t === 'ayer') return sumarDias(hoy, -1);
  if (t === 'anteayer' || t === 'antier') return sumarDias(hoy, -2);
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(t);
  if (!m) return null;
  const [d, mes] = [Number(m[1]), Number(m[2])];
  let anio = Number(hoy.slice(0, 4));
  if (!esDiaValido(anio, mes, d)) return null;
  const fecha = `${anio}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  // Sin año: la fecha más reciente que no quede en el futuro.
  if (fecha > hoy) anio--;
  return `${anio}-${fecha.slice(5)}`;
}

/**
 * @param {string} texto
 * @param {{hoy:string, cuentas:Array<{id:string,name:string,tipo?:string}>,
 *   tarjetas:Array<{id:string,alias?:string,ultimos4?:string,estado?:string}>,
 *   reglas?:Array, diccionario?:object}} ctx
 * @returns {{ok:true, mov:object, nCuotas:number, resumen:string} | {ok:false, error:string}}
 */
export function interpretarRapido(
  texto,
  { hoy, cuentas = [], tarjetas = [], reglas = [], diccionario = {} },
) {
  const tokens = String(texto ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return { ok: false, error: 'Escribe qué fue y cuánto, p. ej. "almuerzo 18k"' };
  let monto = null;
  let fecha = hoy;
  let ingreso = tokens[0].startsWith('+');
  let accountId = null;
  let tarjetaId = null;
  let nCuotas = 1;
  const resto = [];
  const activas = tarjetas.filter((t) => t.estado !== 'cerrada');
  const nombreCuenta = (c) =>
    sinTildes(c.name)
      .split(/\s+/)
      .filter((p) => p.length >= 3);

  for (let i = 0; i < tokens.length; i++) {
    const original = tokens[i];
    const t = sinTildes(original).replace(/^\+/, '');
    if (/^\d{1,2}$/.test(t) && /^cuotas?$/.test(sinTildes(tokens[i + 1] ?? ''))) {
      nCuotas = Math.max(1, Math.min(48, Number(t)));
      i++;
      continue;
    }
    if (monto === null) {
      const r = montoRapido(original, tokens[i + 1]);
      if (r) {
        if (original.startsWith('+')) ingreso = true;
        monto = r.monto;
        i += r.consume - 1;
        continue;
      }
    }
    const f = fechaRapida(t, hoy);
    if (f) {
      fecha = f;
      continue;
    }
    if (PALABRAS_TARJETA.has(t) && activas.length) {
      tarjetaId = activas[0].id;
      continue;
    }
    const tarjeta = activas.find((x) => (x.alias && sinTildes(x.alias) === t) || x.ultimos4 === t);
    if (tarjeta) {
      tarjetaId = tarjeta.id;
      continue;
    }
    const cuenta =
      cuentas.find((c) => nombreCuenta(c).includes(t)) ??
      (PALABRAS_EFECTIVO.has(t) ? cuentas.find((c) => c.tipo === 'efectivo') : null);
    if (cuenta) {
      accountId = cuenta.id;
      continue;
    }
    if (PALABRAS_INGRESO.test(t)) ingreso = true;
    if (!RELLENO.has(t)) resto.push(original.replace(/^\+/, ''));
  }

  if (!monto) return { ok: false, error: 'Falta el monto, p. ej. "18k", "3.500" o "1,2M"' };
  if (fecha > hoy) return { ok: false, error: 'La fecha no puede ser futura' };
  if (ingreso && tarjetaId) return { ok: false, error: 'Una tarjeta solo registra gastos' };
  if (!tarjetaId && !accountId) accountId = cuentas[0]?.id ?? null;
  if (!tarjetaId && !accountId) return { ok: false, error: 'Primero agrega una cuenta en Ahorro' };
  if (nCuotas > 1 && !tarjetaId) return { ok: false, error: 'Las cuotas solo aplican con tarjeta ("tc")' };

  const descripcion = resto.join(' ').trim();
  const comercio = descripcion ? descripcion[0].toUpperCase() + descripcion.slice(1) : '';
  const type = ingreso ? 'income' : 'expense';
  const categoria = ingreso
    ? /nomina|sueldo|salario|prima/.test(sinTildes(descripcion))
      ? 'Salario'
      : categorizarIngreso(comercio, reglas)
    : categorizar(comercio, 'compra', reglas, diccionario).categoria;
  const mov = {
    date: fecha,
    type,
    amount: monto,
    category: categoria,
    accountId: tarjetaId ? null : accountId,
    tarjetaId,
    method: tarjetaId ? 'Crédito' : '',
    note: '',
    comercio,
    origen: 'manual',
    estado: 'confirmado',
    fuentes: [],
    esCuota: nCuotas > 1,
    cuotaInfo: nCuotas > 1 ? { nCuotas } : null,
  };
  return { ok: true, mov, nCuotas };
}

function categorizarIngreso(comercio, reglas) {
  const clave = normalizarComercio(comercio);
  return reglas.find((r) => clave && r.comercioNormalizado === clave)?.categoria ?? 'Otros ingresos';
}
