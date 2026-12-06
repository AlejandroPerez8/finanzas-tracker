/**
 * Movimientos que no avisan por correo: programados (arriendo, suscripciones, débitos automáticos)
 * y el ajuste al saldo real del banco (intereses de ahorro, 4x1000, cuota de manejo).
 *
 * Un programado se registra solo cuando llega su día, como movimiento manual: si después llega el
 * correo del banco con el mismo monto (±1 día), la conciliación lo vincula y no se cuenta doble.
 */

import { aEntero } from './money.js';
import { diaDelMes, sumarMeses } from './fechas.js';
import { saldoCuenta, cuenta } from './movimientos.js';
import { detectarRecurrentes, comerciosDelMes } from './presupuesto.js';
import { normalizarComercio } from './categorias.js';

/** Máximo de meses atrasados que se registran de una vez (p. ej. tras meses sin abrir la app). */
const MAX_ATRASO_MESES = 12;

/**
 * Valida y normaliza un programado escrito por el usuario.
 * @returns {{id:string, nombre:string, tipo:'expense'|'income', monto:number, categoria:string,
 *   accountId:string|null, tarjetaId:string|null, dia:number, desde:string, ultimoMes:string|null, activo:boolean}}
 */
export function crearProgramado({ id, nombre, tipo, monto, categoria, accountId, tarjetaId, dia, hoy }) {
  const n = String(nombre ?? '').trim();
  if (!n) throw new Error('Escribe un nombre (p. ej. Arriendo)');
  if (tipo !== 'expense' && tipo !== 'income') throw new Error('Elige gasto o ingreso');
  const valor = aEntero(monto);
  if (!(valor > 0)) throw new Error('El monto debe ser mayor que cero');
  const d = Number(dia);
  if (!Number.isInteger(d) || d < 1 || d > 31) throw new Error('El día debe estar entre 1 y 31');
  if (tarjetaId && tipo !== 'expense') throw new Error('Una tarjeta solo registra gastos');
  if (!accountId && !tarjetaId) throw new Error('Elige la cuenta o tarjeta');
  const mes = hoy.slice(0, 7);
  // Si el día de este mes ya pasó, empieza el mes siguiente: no se inventa un cobro de atrás.
  const desde = diaDelMes(mes, d) < hoy ? sumarMeses(mes, 1) : mes;
  return {
    id,
    nombre: n,
    tipo,
    monto: valor,
    categoria: String(categoria ?? '').trim() || (tipo === 'income' ? 'Otros ingresos' : 'Otros'),
    accountId: tarjetaId ? null : accountId,
    tarjetaId: tarjetaId || null,
    dia: d,
    desde,
    ultimoMes: null,
    activo: true,
  };
}

/**
 * Registra los programados cuyo día ya llegó y no se habían registrado. Modifica `datos`.
 * @param {object} datos
 * @param {string} hoy YYYY-MM-DD (Bogotá)
 * @param {() => string} nuevoId
 * @returns {object[]} movimientos creados
 */
export function aplicarProgramados(datos, hoy, nuevoId) {
  const creados = [];
  const mesHoy = hoy.slice(0, 7);
  for (const p of datos.programados ?? []) {
    if (!p.activo) continue;
    let mes = p.ultimoMes ? sumarMeses(p.ultimoMes, 1) : p.desde;
    const minimo = sumarMeses(mesHoy, -MAX_ATRASO_MESES + 1);
    if (mes < minimo) mes = minimo;
    for (; mes <= mesHoy; mes = sumarMeses(mes, 1)) {
      const fecha = diaDelMes(mes, p.dia);
      if (fecha > hoy) break;
      const mov = {
        id: nuevoId(),
        date: fecha,
        type: p.tipo,
        amount: p.monto,
        category: p.categoria,
        accountId: p.accountId,
        tarjetaId: p.tarjetaId,
        method: p.tarjetaId ? 'Crédito' : '',
        note: `Programado: ${p.nombre}`,
        comercio: p.nombre,
        origen: 'manual',
        estado: 'confirmado',
        fuentes: [],
        programadoId: p.id,
      };
      datos.transactions.push(mov);
      creados.push(mov);
      p.ultimoMes = mes;
    }
  }
  return creados;
}

/** Pausa o reanuda. Al reanudar no se cobran los meses que estuvo en pausa. */
export function alternarProgramado(p, hoy) {
  p.activo = !p.activo;
  if (!p.activo) return p;
  const mes = hoy.slice(0, 7);
  // Si el día de este mes ya pasó, el próximo es el del mes siguiente.
  p.ultimoMes = diaDelMes(mes, p.dia) < hoy ? mes : sumarMeses(mes, -1);
  if (p.ultimoMes < sumarMeses(p.desde, -1)) p.ultimoMes = null;
  return p;
}

/** Fecha del próximo registro de un programado activo, o null. */
export function proximoProgramado(p, hoy) {
  if (!p.activo) return null;
  let mes = p.ultimoMes ? sumarMeses(p.ultimoMes, 1) : p.desde;
  if (mes < hoy.slice(0, 7)) mes = hoy.slice(0, 7);
  const fecha = diaDelMes(mes, p.dia);
  return fecha >= hoy ? fecha : diaDelMes(sumarMeses(mes, 1), p.dia);
}

/**
 * Movimiento que lleva el saldo de la app al saldo real del banco, o null si ya coinciden.
 * A favor → ingreso "Intereses" (los rendimientos de la cuenta de ahorros no llegan por correo).
 * En contra → gasto "Cobros bancarios" (4x1000, cuota de manejo). La categoría se puede cambiar.
 */
export function ajusteDeSaldo({ cuenta, saldoReal, transacciones, fecha, id, categoria }) {
  if (saldoReal == null || String(saldoReal).trim() === '' || !Number.isFinite(Number(saldoReal)))
    throw new Error('Escribe el saldo que muestra el banco');
  const real = aEntero(saldoReal);
  const diferencia = real - saldoCuenta(cuenta, transacciones);
  if (diferencia === 0) return null;
  const aFavor = diferencia > 0;
  return {
    id,
    date: fecha,
    type: aFavor ? 'income' : 'expense',
    amount: Math.abs(diferencia),
    category: categoria || (aFavor ? 'Intereses' : 'Cobros bancarios'),
    accountId: cuenta.id,
    tarjetaId: null,
    method: '',
    note: 'Ajuste al saldo del banco',
    comercio: '',
    origen: 'ajuste',
    estado: 'confirmado',
    fuentes: [],
  };
}

/** Programados activos de gasto o de ingreso. */
export function programadosActivos(datos, tipo) {
  return (datos.programados ?? []).filter((p) => p.activo && (!tipo || p.tipo === tipo));
}

/**
 * Cobros fijos que faltan este mes, después de hoy: los programados de gasto aún no registrados y
 * los recurrentes detectados que no han llegado. Un recurrente con el mismo nombre que un
 * programado es el mismo cobro y se cuenta una sola vez (como programado).
 * @returns {Array<{titulo:string, monto:number, fecha:string, origen:'programado'|'recurrente'}>}
 */
export function fijosPorVenir(datos, hoy) {
  const mes = hoy.slice(0, 7);
  const programados = programadosActivos(datos, 'expense');
  const nombres = new Set(programados.map((p) => normalizarComercio(p.nombre)));
  const salida = [];
  for (const p of programados) {
    const fecha = proximoProgramado(p, hoy);
    if (fecha && fecha.slice(0, 7) === mes && fecha > hoy)
      salida.push({ titulo: p.nombre, monto: p.monto, fecha, origen: 'programado' });
  }
  const cobrados = comerciosDelMes(datos.transactions, mes);
  for (const r of detectarRecurrentes(datos.transactions, mes)) {
    if (nombres.has(r.comercio) || cobrados.has(r.comercio)) continue;
    salida.push({ titulo: r.comercio, monto: r.monto, fecha: diaDelMes(mes, r.dia), origen: 'recurrente' });
  }
  return salida;
}

/** Gasto programado ya registrado en el mes (cuenta como fijo, no como variable). */
export function programadoRegistradoDelMes(datos, mes) {
  return datos.transactions
    .filter((t) => t.programadoId && t.type === 'expense' && cuenta(t) && String(t.date).slice(0, 7) === mes)
    .reduce((s, t) => s + aEntero(t.amount), 0);
}
