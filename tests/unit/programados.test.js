import test from 'node:test';
import assert from 'node:assert/strict';
import {
  crearProgramado,
  aplicarProgramados,
  proximoProgramado,
  ajusteDeSaldo,
  alternarProgramado,
} from '../../js/domain/programados.js';
import { saldoCuenta } from '../../js/domain/movimientos.js';
import { buscarCandidatoManual } from '../../js/services/conciliacion.js';

const base = {
  nombre: 'Arriendo',
  tipo: 'expense',
  monto: 1200000,
  categoria: 'Vivienda',
  accountId: 'a',
  dia: 5,
};
const ids = () => {
  let i = 0;
  return () => `p${++i}`;
};

test('programados: validación', () => {
  const hoy = '2026-12-06';
  assert.throws(() => crearProgramado({ ...base, nombre: ' ', hoy }), /nombre/);
  assert.throws(() => crearProgramado({ ...base, monto: 0, hoy }), /monto/);
  assert.throws(() => crearProgramado({ ...base, dia: 32, hoy }), /día/);
  assert.throws(() => crearProgramado({ ...base, accountId: null, hoy }), /cuenta o tarjeta/);
  assert.throws(
    () => crearProgramado({ ...base, tipo: 'income', tarjetaId: 't', hoy }),
    /tarjeta solo registra gastos/,
  );
  const p = crearProgramado({ ...base, id: 'x', categoria: '', hoy });
  assert.equal(p.categoria, 'Otros');
  assert.equal(p.desde, '2027-01', 'el día 5 ya pasó: empieza en enero, sin inventar el de diciembre');
  assert.equal(crearProgramado({ ...base, dia: 6, hoy }).desde, '2026-12', 'el día de hoy sí cuenta');
  const tarjeta = crearProgramado({ ...base, tarjetaId: 't', hoy });
  assert.equal(tarjeta.accountId, null);
});

test('programados: se registran solo cuando llega el día, una vez por mes', () => {
  const datos = { transactions: [], programados: [] };
  datos.programados.push(crearProgramado({ ...base, id: 'arr', dia: 31, hoy: '2027-01-10' }));
  const id = ids();
  assert.equal(aplicarProgramados(datos, '2027-01-30', id).length, 0, 'aún no es 31');
  const enero = aplicarProgramados(datos, '2027-01-31', id);
  assert.equal(enero.length, 1);
  assert.equal(enero[0].date, '2027-01-31');
  assert.equal(enero[0].origen, 'manual');
  assert.equal(enero[0].programadoId, 'arr');
  assert.equal(aplicarProgramados(datos, '2027-01-31', id).length, 0, 'no se repite el mismo día');
  const feb = aplicarProgramados(datos, '2027-02-28', id);
  assert.equal(feb[0].date, '2027-02-28', 'día 31 en febrero → 28');
  // Tres meses sin abrir la app: se registran los tres que faltaban.
  const atrasados = aplicarProgramados(datos, '2027-05-31', id);
  assert.deepEqual(
    atrasados.map((t) => t.date),
    ['2027-03-31', '2027-04-30', '2027-05-31'],
  );
  assert.equal(datos.transactions.length, 5);
});

test('programados: pausado no registra; atraso máximo de 12 meses', () => {
  const datos = { transactions: [], programados: [] };
  const p = crearProgramado({ ...base, id: 'x', dia: 1, hoy: '2024-01-01' });
  datos.programados.push(p);
  p.activo = false;
  assert.equal(aplicarProgramados(datos, '2026-12-06', ids()).length, 0);
  assert.equal(proximoProgramado(p, '2026-12-06'), null);
  p.activo = true;
  const creados = aplicarProgramados(datos, '2026-12-06', ids());
  assert.equal(creados.length, 12);
  assert.equal(creados[0].date, '2026-01-01');
  assert.equal(proximoProgramado(p, '2026-12-06'), '2027-01-01');
});

test('programados: en tarjeta suben la deuda, no tocan la cuenta', () => {
  const datos = { transactions: [], programados: [] };
  datos.programados.push(
    crearProgramado({
      ...base,
      id: 'n',
      nombre: 'Netflix',
      monto: 38900,
      tarjetaId: 't',
      dia: 6,
      hoy: '2026-12-06',
    }),
  );
  const [mov] = aplicarProgramados(datos, '2026-12-06', ids());
  assert.equal(mov.tarjetaId, 't');
  assert.equal(mov.method, 'Crédito');
  assert.equal(saldoCuenta({ id: 'a', startBalance: 100 }, datos.transactions), 100);
});

test('programados: el correo del banco del mismo cobro se concilia, no se duplica', () => {
  const datos = { transactions: [], programados: [] };
  datos.programados.push(crearProgramado({ ...base, id: 'arr', dia: 5, hoy: '2026-12-01' }));
  aplicarProgramados(datos, '2026-12-05', ids());
  const delBanco = { type: 'expense', amount: 1200000, date: '2026-12-06' };
  assert.equal(buscarCandidatoManual(delBanco, datos.transactions)?.programadoId, 'arr');
});

test('ajuste de saldo: intereses a favor, cobros en contra, nada si coincide', () => {
  const cuenta = { id: 'a', startBalance: 1000000 };
  const transacciones = [{ id: 't1', type: 'expense', amount: 200000, accountId: 'a', estado: 'confirmado' }];
  const comun = { cuenta, transacciones, fecha: '2026-12-06', id: 'aj' };
  const intereses = ajusteDeSaldo({ ...comun, saldoReal: '801234' });
  assert.equal(intereses.type, 'income');
  assert.equal(intereses.amount, 1234);
  assert.equal(intereses.category, 'Intereses');
  assert.equal(intereses.origen, 'ajuste');
  assert.equal(saldoCuenta(cuenta, [...transacciones, intereses]), 801234);

  const cobros = ajusteDeSaldo({ ...comun, saldoReal: 796000 });
  assert.equal(cobros.type, 'expense');
  assert.equal(cobros.amount, 4000);
  assert.equal(cobros.category, 'Cobros bancarios');
  assert.equal(
    ajusteDeSaldo({ ...comun, saldoReal: 796000, categoria: 'Alimentación' }).category,
    'Alimentación',
  );

  assert.equal(ajusteDeSaldo({ ...comun, saldoReal: 800000 }), null);
  assert.throws(() => ajusteDeSaldo({ ...comun, saldoReal: '' }), /saldo que muestra el banco/);
  assert.throws(() => ajusteDeSaldo({ ...comun, saldoReal: 'abc' }), /saldo que muestra el banco/);
  // Un ajuste nunca se toma como "manual" para conciliar un correo.
  assert.equal(
    buscarCandidatoManual({ type: 'income', amount: 1234, date: '2026-12-06' }, [intereses]),
    null,
  );
});

test('programados: al reanudar no se cobran los meses en pausa', () => {
  const datos = { transactions: [], programados: [] };
  const p = crearProgramado({ ...base, id: 'x', dia: 10, hoy: '2026-09-01' });
  datos.programados.push(p);
  aplicarProgramados(datos, '2026-09-10', ids());
  alternarProgramado(p, '2026-09-15');
  assert.equal(p.activo, false);
  alternarProgramado(p, '2026-12-06');
  assert.equal(aplicarProgramados(datos, '2026-12-06', ids()).length, 0, 'oct y nov no se cobran');
  assert.equal(proximoProgramado(p, '2026-12-06'), '2026-12-10');
  assert.equal(aplicarProgramados(datos, '2026-12-10', ids()).length, 1);
  alternarProgramado(p, '2026-12-20');
  alternarProgramado(p, '2026-12-21');
  assert.equal(proximoProgramado(p, '2026-12-21'), '2027-01-10', 'el día de este mes ya pasó');
});
