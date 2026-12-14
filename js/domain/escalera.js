/**
 * Escalera de CDT: repartir un monto en varios CDT que vencen escalonados (uno cada N meses).
 * Así siempre hay dinero que se libera pronto, sin dejarlo todo a la tasa del plazo más corto.
 * Al vencer, cada escalón se renueva al plazo más largo y la escalera sigue girando.
 *
 * Usa la misma proyección que los CDT registrados (proyeccionCdt: interés compuesto con la tasa
 * EA y retención del 4 % sobre el rendimiento), con el plazo contado en días reales.
 */
import { aEntero } from './money.js';
import { proyeccionCdt } from './deudas.js';
import { sumarMeses, diaDelMes, diasEntre } from './fechas.js';

export const MAX_ESCALONES = 12;
const REDONDEO = 1000; // los bancos reciben montos redondos

/** Plazos de la escalera: intervalo, 2·intervalo, … n·intervalo meses. */
export const plazosEscalera = (escalones, intervaloMeses) =>
  Array.from({ length: escalones }, (_, i) => (i + 1) * intervaloMeses);

/** Suma meses a un día `AAAA-MM-DD`, ajustando el día al último del mes si hace falta. */
export function vencimiento(inicio, meses) {
  return diaDelMes(sumarMeses(inicio.slice(0, 7), meses), Number(inicio.slice(8, 10)));
}

/**
 * @param {{ monto:number, escalones:number, intervaloMeses:number,
 *           tasas:Record<number, number>, inicio:string, retencion?:number }} p
 *   `tasas`: tasa EA (%) por plazo en meses, una para cada plazo de la escalera.
 */
export function simularEscalera({ monto, escalones, intervaloMeses, tasas, inicio, retencion = 4 }) {
  const total = aEntero(monto);
  const n = Number(escalones);
  const cada = Number(intervaloMeses);
  if (!(total > 0)) throw new Error('Escribe el monto total a invertir');
  if (!Number.isInteger(n) || n < 2 || n > MAX_ESCALONES)
    throw new Error(`La escalera necesita entre 2 y ${MAX_ESCALONES} escalones`);
  if (!Number.isInteger(cada) || cada < 1 || cada > 24)
    throw new Error('El intervalo debe ser de 1 a 24 meses');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(inicio))) throw new Error('Fecha de inicio inválida');
  const plazos = plazosEscalera(n, cada);
  for (const p of plazos) {
    const t = Number(tasas?.[p]);
    if (!Number.isFinite(t) || t <= 0 || t > 40) throw new Error(`Escribe la tasa EA a ${p} meses`);
  }
  // Partes iguales redondeadas a $1.000; lo que sobra va al primer escalón.
  const parte = Math.floor(total / n / REDONDEO) * REDONDEO;
  if (parte <= 0) throw new Error('El monto es muy pequeño para tantos escalones');
  const resto = total - parte * n;

  const filas = plazos.map((plazoMeses, i) => {
    const montoEscalon = parte + (i === 0 ? resto : 0);
    const vence = vencimiento(inicio, plazoMeses);
    const dias = diasEntre(inicio, vence);
    const tasaEA = Number(tasas[plazoMeses]);
    const p = proyeccionCdt({ monto: montoEscalon, tasaEA, dias, retencion });
    return {
      escalon: i + 1,
      plazoMeses,
      monto: montoEscalon,
      tasaEA,
      vence,
      dias,
      rendimiento: p.rendimiento,
      retencion: p.retencion,
      neto: p.neto,
    };
  });

  const rendimientoNeto = filas.reduce((s, f) => s + f.neto - f.monto, 0);
  // Tasa ponderada por monto y días: el promedio que de verdad gana la escalera.
  const pesos = filas.reduce((s, f) => s + f.monto * f.dias, 0);
  const tasaPromedio =
    Math.round((filas.reduce((s, f) => s + f.tasaEA * f.monto * f.dias, 0) / pesos) * 100) / 100;

  // Referencias: todo al plazo más corto (máxima liquidez) y todo al más largo (máxima tasa),
  // llevadas a un año para comparar con la escalera.
  const anual = (tasa) => Math.round(total * (tasa / 100) * (1 - retencion / 100));
  return {
    filas,
    total,
    rendimientoNeto,
    tasaPromedio,
    liberaCada: cada,
    plazoRenovacion: plazos.at(-1),
    referencia: {
      cortoAnual: anual(Number(tasas[plazos[0]])),
      escaleraAnual: anual(tasaPromedio),
      largoAnual: anual(Number(tasas[plazos.at(-1)])),
    },
  };
}
