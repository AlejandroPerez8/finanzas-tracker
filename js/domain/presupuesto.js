/** Presupuesto por categoría, recurrentes y panel de patrimonio. */

import { aEntero, sumar } from './money.js';
import { sumarMeses } from './fechas.js';
import { cuenta, estadisticasMes, saldoCuenta, saldoDeuda, TIPOS_GASTO } from './movimientos.js';
import { saldoTarjeta } from './tarjetas.js';
import { normalizarComercio } from './categorias.js';

/** Avance por categoría; alerta al 80 % y al 100 %. */
export function avancePresupuestos(presupuestos, transacciones, mes) {
  const { byCategory } = estadisticasMes(transacciones, mes);
  return presupuestos.map((p) => {
    const limite = aEntero(p.limite);
    const gastado = byCategory[p.categoria] || 0;
    const porcentaje = limite > 0 ? Math.round((gastado / limite) * 100) : 0;
    const nivel = porcentaje >= 100 ? 'excedido' : porcentaje >= 80 ? 'alerta' : 'ok';
    return { categoria: p.categoria, limite, gastado, porcentaje, nivel };
  });
}

/**
 * Detecta recurrentes: mismo comercio en al menos 3 meses consecutivos terminados y montos a ±15 %
 * de la mediana. Se excluye el mes en curso porque puede no haber llegado el cobro.
 * `dia` es el día del mes en que suele llegar el cobro.
 */
export function detectarRecurrentes(transacciones, mesActual) {
  const grupos = new Map();
  const dias = new Map();
  for (const t of transacciones) {
    if (!cuenta(t) || !TIPOS_GASTO.has(t.type)) continue;
    const clave = normalizarComercio(t.comercio || t.note);
    if (!clave) continue;
    const mes = String(t.date).slice(0, 7);
    if (mes >= mesActual) continue;
    if (!grupos.has(clave)) grupos.set(clave, new Map());
    const porMes = grupos.get(clave);
    porMes.set(mes, (porMes.get(mes) || 0) + aEntero(t.amount));
    if (!dias.has(clave)) dias.set(clave, []);
    dias.get(clave).push(Number(String(t.date).slice(8, 10)));
  }
  const salida = [];
  for (const [comercio, porMes] of grupos) {
    const meses = [...porMes.keys()].sort();
    let racha = 1;
    let mejor = 1;
    for (let i = 1; i < meses.length; i++) {
      racha = sumarMeses(meses[i - 1], 1) === meses[i] ? racha + 1 : 1;
      mejor = Math.max(mejor, racha);
    }
    if (mejor < 3) continue;
    const montos = [...porMes.values()].sort((a, b) => a - b);
    const mediana = montos[Math.floor(montos.length / 2)];
    if (!montos.every((m) => Math.abs(m - mediana) <= mediana * 0.15)) continue;
    // Día habitual del cobro: la mediana de los días en que ha llegado.
    const delComercio = dias.get(comercio).sort((a, b) => a - b);
    const dia = delComercio[Math.floor(delComercio.length / 2)];
    salida.push({ comercio, monto: mediana, meses: montos.length, costoAnual: mediana * 12, dia });
  }
  return salida.sort((a, b) => b.monto - a.monto);
}

/** Saldo de un recurso (bolsillo, meta, CDT) a partir de sus abonos y retiros. */
export function saldoRecurso(transacciones, tipo, id) {
  return transacciones.reduce((s, t) => {
    if (t.targetType !== tipo || t.targetId !== id) return s;
    if (t.type === 'transfer_in') return s + aEntero(t.amount);
    if (t.type === 'withdraw_out') return s - aEntero(t.amount);
    return s;
  }, 0);
}

/** Activos, pasivos y patrimonio neto. */
export function patrimonio(datos) {
  const tx = datos.transactions;
  const cuentas = sumar(datos.accounts.map((a) => saldoCuenta(a, tx)));
  const bolsillos = sumar(
    datos.pockets.map((p) => aEntero(p.startBalance) + saldoRecurso(tx, 'pocket', p.id)),
  );
  const metas = sumar(
    datos.goals.map(
      (g) => sumar((g.contributions || []).map((c) => c.amount)) + saldoRecurso(tx, 'goal', g.id),
    ),
  );
  const inversiones = sumar(
    datos.investments.map((i) => aEntero(i.amount) + saldoRecurso(tx, 'investment', i.id)),
  );
  const tarjetas = sumar(
    (datos.tarjetas || []).filter((t) => t.estado !== 'cerrada').map((t) => Math.max(0, saldoTarjeta(t, tx))),
  );
  const otrasDeudas = sumar((datos.deudas || []).map((d) => saldoDeuda(d, tx)));
  const activos = cuentas + bolsillos + metas + inversiones;
  const pasivos = tarjetas + otrasDeudas;
  return {
    activos,
    pasivos,
    neto: activos - pasivos,
    desglose: { cuentas, bolsillos, metas, inversiones, tarjetas, otrasDeudas },
  };
}

/**
 * Efectivo del mes: lo retirado hacia cuentas de efectivo frente a lo gastado desde ellas.
 * Un retiro no es gasto; si el gasto en efectivo no se registra, la tasa de ahorro queda inflada.
 * @returns {{retirado:number, gastado:number, sinRastrear:number}}
 */
export function efectivoDelMes(datos, mes) {
  const efectivo = new Set(datos.accounts.filter((a) => a.tipo === 'efectivo').map((a) => a.id));
  let retirado = 0;
  let gastado = 0;
  for (const t of datos.transactions) {
    if (!cuenta(t) || String(t.date).slice(0, 7) !== mes) continue;
    if (t.type === 'transferencia' && efectivo.has(t.cuentaDestinoId) && !efectivo.has(t.accountId))
      retirado += aEntero(t.amount);
    else if (TIPOS_GASTO.has(t.type) && efectivo.has(t.accountId) && !t.tarjetaId)
      gastado += aEntero(t.amount);
  }
  return { retirado, gastado, sinRastrear: Math.max(0, retirado - gastado) };
}

/** Gasto del mes por comercio normalizado (para saber qué cobros fijos ya llegaron). */
export function comerciosDelMes(transacciones, mes) {
  const vistos = new Map();
  for (const t of transacciones) {
    if (!cuenta(t) || !TIPOS_GASTO.has(t.type) || String(t.date).slice(0, 7) !== mes) continue;
    const clave = normalizarComercio(t.comercio || t.note);
    if (clave) vistos.set(clave, (vistos.get(clave) || 0) + aEntero(t.amount));
  }
  return vistos;
}
