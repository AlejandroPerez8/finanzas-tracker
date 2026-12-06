import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretarRapido, montoRapido } from '../../js/services/rapido.js';

const ctx = {
  hoy: '2026-12-06',
  cuentas: [
    { id: 'a', name: 'Ahorros Bancolombia', tipo: 'ahorros' },
    { id: 'e', name: 'Billetera', tipo: 'efectivo' },
    { id: 'n', name: 'Nequi', tipo: 'billetera' },
  ],
  tarjetas: [{ id: 't', alias: 'Visa', ultimos4: '4321' }],
  reglas: [],
  diccionario: { EXITO: 'Alimentación', UBER: 'Transporte' },
};

test('rápido: montos como se escriben en Colombia', () => {
  assert.equal(montoRapido('3500').monto, 3500);
  assert.equal(montoRapido('3.500').monto, 3500);
  assert.equal(montoRapido('18k').monto, 18000);
  assert.equal(montoRapido('1,2M').monto, 1200000);
  assert.equal(montoRapido('1.5k').monto, 1500);
  assert.deepEqual(montoRapido('250', 'mil'), { monto: 250000, consume: 2 });
  assert.equal(montoRapido('2', 'palos').monto, 2000000);
  assert.equal(montoRapido('$45.900').monto, 45900);
  assert.equal(montoRapido('almuerzo'), null);
});

test('rápido: gasto simple va a la primera cuenta, hoy, con categoría del diccionario', () => {
  const r = interpretarRapido('exito 45.900', ctx);
  assert.equal(r.ok, true);
  assert.equal(r.mov.type, 'expense');
  assert.equal(r.mov.amount, 45900);
  assert.equal(r.mov.accountId, 'a');
  assert.equal(r.mov.date, '2026-12-06');
  assert.equal(r.mov.category, 'Alimentación');
  assert.equal(r.mov.comercio, 'Exito');
  assert.equal(r.mov.origen, 'manual');
});

test('rápido: efectivo, otra cuenta por nombre, ayer y fecha dd/mm', () => {
  assert.equal(interpretarRapido('almuerzo 18k efectivo', ctx).mov.accountId, 'e');
  assert.equal(interpretarRapido('uber 12.500 nequi ayer', ctx).mov.accountId, 'n');
  assert.equal(interpretarRapido('uber 12.500 nequi ayer', ctx).mov.date, '2026-12-05');
  assert.equal(interpretarRapido('uber 12.500 nequi ayer', ctx).mov.category, 'Transporte');
  assert.equal(interpretarRapido('tinto 3500 30/11', ctx).mov.date, '2026-11-30');
  // 20/12 sin año, leído el 6 de diciembre, es del año pasado.
  assert.equal(interpretarRapido('regalo 50k 20/12', ctx).mov.date, '2025-12-20');
});

test('rápido: ingresos con "+" o por la palabra', () => {
  const nomina = interpretarRapido('+1,2M nómina', ctx);
  assert.equal(nomina.mov.type, 'income');
  assert.equal(nomina.mov.amount, 1200000);
  assert.equal(nomina.mov.category, 'Salario');
  const otro = interpretarRapido('reembolso 30k', ctx);
  assert.equal(otro.mov.type, 'income');
  assert.equal(otro.mov.category, 'Otros ingresos');
});

test('rápido: tarjeta y cuotas', () => {
  const r = interpretarRapido('mercado 250 mil tc 3 cuotas', ctx);
  assert.equal(r.mov.tarjetaId, 't');
  assert.equal(r.mov.accountId, null);
  assert.equal(r.mov.method, 'Crédito');
  assert.equal(r.nCuotas, 3);
  assert.deepEqual(r.mov.cuotaInfo, { nCuotas: 3 });
  assert.equal(r.mov.amount, 250000);
  assert.equal(r.mov.comercio, 'Mercado');
  assert.equal(
    interpretarRapido('3 cuotas tv 1,5M visa', ctx).mov.amount,
    1500000,
    'las cuotas no son el monto',
  );
  assert.equal(interpretarRapido('zapatos 200k 4321', ctx).mov.tarjetaId, 't');
});

test('rápido: errores que dicen qué hacer', () => {
  assert.match(interpretarRapido('', ctx).error, /qué fue y cuánto/);
  assert.match(interpretarRapido('almuerzo', ctx).error, /Falta el monto/);
  assert.match(interpretarRapido('+50k tc', ctx).error, /solo registra gastos/);
  assert.match(interpretarRapido('tv 1M 3 cuotas', ctx).error, /solo aplican con tarjeta/);
  assert.match(interpretarRapido('algo 5k', { ...ctx, cuentas: [] }).error, /agrega una cuenta/);
});
