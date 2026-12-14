/** Casos de borde de reportes y exportación a Power BI que no cubrían las pruebas generales. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { migrar } from '../../js/services/migraciones.js';
import { agregados, promptReporte } from '../../js/services/reportes.js';
import { celdaCsv, aCsv, tablasPowerBi, archivosCsv } from '../../js/services/exportacion.js';

function datos() {
  const { datos: d } = migrar({
    accounts: [
      { id: 'ban', name: 'Banco', type: 'Ahorros', startBalance: 1000000 },
      { id: 'efe', name: 'Efectivo', type: 'Efectivo', startBalance: 0 },
    ],
  });
  return d;
}

test('reportes: categorías que bajan o desaparecen frente al mes anterior', () => {
  const d = datos();
  d.transactions.push(
    { id: '1', date: '2026-10-03', type: 'expense', amount: 300000, category: 'Comida', accountId: 'ban' },
    { id: '2', date: '2026-10-04', type: 'expense', amount: 90000, category: 'Taxi', accountId: 'ban' },
    { id: '3', date: '2026-11-03', type: 'expense', amount: 120000, category: 'Comida', accountId: 'ban' },
    { id: '4', date: '2026-11-01', type: 'income', amount: 2000000, category: 'Salario', accountId: 'ban' },
    { id: '5', date: '2026-11-08', type: 'expense', amount: 10000, category: 'Café', accountId: 'ban' },
  );
  const a = agregados(d, '2026-11');
  assert.equal(a.variacionPorCategoria.Comida, -180000, 'bajó');
  assert.equal(a.variacionPorCategoria.Taxi, -90000, 'el mes pasado sí hubo, este no');
  assert.equal(a.gastosPorCategoria.Taxi, undefined);
  assert.equal(a.tasaAhorro, 94);
  // La categoría más grande va primero en el prompt.
  assert.ok(promptReporte(a).indexOf('Comida:') < promptReporte(a).indexOf('Café:'));
  const p = promptReporte(a);
  // Una baja se muestra con su signo, sin "+".
  assert.match(p, /Comida: \$120\.000 \(-\$180\.000 vs\. mes anterior\)/);
  assert.doesNotMatch(p, /\+-/);
  assert.match(p, /Metas activas: 0/);
});

test('reportes: enero compara con diciembre del año anterior', () => {
  const d = datos();
  d.transactions.push(
    { id: '1', date: '2025-12-20', type: 'expense', amount: 50000, category: 'Regalos', accountId: 'ban' },
    { id: '2', date: '2026-01-10', type: 'expense', amount: 80000, category: 'Regalos', accountId: 'ban' },
  );
  assert.equal(agregados(d, '2026-01').variacionPorCategoria.Regalos, 30000);
});

test('CSV: fórmulas, separadores y saltos no rompen Excel ni Power BI', () => {
  for (const peligro of ['=HYPERLINK("x")', '+57 300', '-1+1', '@SUM(A1)', '\tx', '\rx'])
    assert.ok(celdaCsv(peligro).replace(/^"/, '').startsWith("'"), peligro);
  // Un número negativo no es una fórmula.
  assert.equal(celdaCsv(-1500), '-1500');
  assert.equal(celdaCsv('a;b'), '"a;b"');
  assert.equal(celdaCsv('línea\notra'), '"línea\notra"');
  assert.equal(celdaCsv(undefined), '');
  assert.equal(celdaCsv(0), '0');
  assert.equal(aCsv(['a', 'b'], [{ a: 'x' }]), 'a,b\r\nx,');
});

test('Power BI: traslados, tarjetas, deudas sin nombre y calendario hasta el último dato', () => {
  const d = datos();
  d.tarjetas.push({ id: 'tc', alias: 'Visa', cupoTotal: 5000000, tasaEA: 28.5 });
  d.deudas.push({ id: 'dd', tipo: 'libre_inversion', saldo: 800000, tasaEA: 19 });
  d.transactions.push(
    {
      id: 'r',
      date: '2026-11-20',
      hora: '08:15',
      type: 'transferencia',
      amount: 200000,
      accountId: 'ban',
      cuentaDestinoId: 'efe',
      origen: 'gmail',
    },
    {
      id: 'c',
      date: '2026-12-05',
      type: 'expense',
      amount: 600000,
      category: 'Hogar',
      tarjetaId: 'tc',
      esCuota: true,
      comercio: 'TIENDA',
    },
    // Un gasto descartado no sale en la exportación.
    { id: 'x', date: '2026-12-06', type: 'expense', amount: 1, estado: 'descartado', accountId: 'ban' },
  );
  // "Hoy" antes del último movimiento (fecha mal puesta): el calendario llega hasta el dato.
  const t = tablasPowerBi(d, '2026-12-01');
  assert.equal(t.calendario.at(-1).fecha, '2026-12-05');
  assert.equal(t.calendario[0].fecha, '2026-11-01');
  const dia = t.calendario.find((c) => c.fecha === '2026-11-20');
  assert.deepEqual(
    { anio: dia.anio, mes: dia.mes, anio_mes: dia.anio_mes, dia: dia.dia, dia_semana: dia.dia_semana },
    { anio: '2026', mes: '11', anio_mes: '2026-11', dia: '20', dia_semana: 5 },
  );

  const traslado = t.movimientos.find((m) => m.id === 'r');
  assert.equal(traslado.cuenta_destino_id, 'efe');
  assert.equal(traslado.hora, '08:15');
  assert.equal(traslado.origen, 'gmail');
  assert.equal(traslado.categoria, '');
  const compra = t.movimientos.find((m) => m.id === 'c');
  assert.equal(compra.tarjeta_id, 'tc');
  assert.equal(compra.cuenta_id, '');
  assert.equal(compra.cuenta_destino_id, '', 'solo los traslados llevan destino');
  assert.equal(compra.es_cuota, 1);
  assert.equal(compra.origen, 'manual');
  assert.ok(!t.movimientos.some((m) => m.id === 'x'));

  assert.deepEqual(t.categorias, [{ categoria: 'Hogar' }]);
  assert.equal(t.tarjetas[0].banco, '');
  assert.equal(t.tarjetas[0].saldo, 600000);
  assert.equal(t.deudas[0].nombre, '');
  const banco = t.cuentas.find((c) => c.id === 'ban');
  assert.equal(banco.saldo, 800000, 'el traslado sale del banco');
  assert.equal(t.cuentas.find((c) => c.id === 'efe').saldo, 200000, 'y entra al efectivo');
  // Nada de dígitos de cuenta ni textos de mensajes en la exportación.
  const todo = JSON.stringify(archivosCsv(t));
  assert.ok(!/ultimos4|textoRelevante/.test(todo));
});

test('Power BI: datos sin tarjetas ni deudas (copias muy viejas)', () => {
  const d = datos();
  delete d.tarjetas;
  delete d.deudas;
  const t = tablasPowerBi(d, '2026-12-01');
  assert.deepEqual(t.tarjetas, []);
  assert.deepEqual(t.deudas, []);
  assert.equal(archivosCsv(t)['tarjetas.csv'], '');
});
