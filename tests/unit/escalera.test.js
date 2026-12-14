import test from 'node:test';
import assert from 'node:assert/strict';
import { simularEscalera, plazosEscalera, vencimiento, MAX_ESCALONES } from '../../js/domain/escalera.js';
import { proyeccionCdt } from '../../js/domain/deudas.js';

const TASAS = { 3: 8.5, 6: 9.2, 9: 9.6, 12: 10 };

test('escalera: 4 escalones cada 3 meses reparten el monto y vencen escalonados', () => {
  const r = simularEscalera({
    monto: 10_000_500,
    escalones: 4,
    intervaloMeses: 3,
    tasas: TASAS,
    inicio: '2026-12-14',
  });
  assert.deepEqual(
    r.filas.map((f) => [f.plazoMeses, f.monto, f.vence]),
    [
      [3, 2_500_500, '2027-03-14'],
      [6, 2_500_000, '2027-06-14'],
      [9, 2_500_000, '2027-09-14'],
      [12, 2_500_000, '2027-12-14'],
    ],
  );
  assert.equal(
    r.filas.reduce((s, f) => s + f.monto, 0),
    10_000_500,
    'no se pierde ni un peso',
  );
  // Misma fórmula que un CDT registrado.
  const ultimo = r.filas[3];
  assert.equal(ultimo.dias, 365);
  assert.equal(ultimo.neto, proyeccionCdt({ monto: 2_500_000, tasaEA: 10, dias: 365 }).neto);
  assert.equal(ultimo.rendimiento, 250_000);
  assert.equal(ultimo.retencion, 10_000);
  assert.equal(
    r.rendimientoNeto,
    r.filas.reduce((s, f) => s + f.neto - f.monto, 0),
  );
  assert.equal(r.liberaCada, 3);
  assert.equal(r.plazoRenovacion, 12);
  // La tasa promedio queda entre la más baja y la más alta, más cerca de las largas (más días).
  assert.ok(r.tasaPromedio > 9.2 && r.tasaPromedio < 10, String(r.tasaPromedio));
  assert.ok(r.referencia.cortoAnual < r.referencia.escaleraAnual);
  assert.ok(r.referencia.escaleraAnual < r.referencia.largoAnual);
});

test('escalera: fechas de fin de mes y plazos', () => {
  assert.equal(vencimiento('2026-11-30', 3), '2027-02-28');
  assert.equal(vencimiento('2027-11-30', 3), '2028-02-29', 'año bisiesto');
  assert.equal(vencimiento('2026-12-31', 1), '2027-01-31');
  assert.deepEqual(plazosEscalera(3, 6), [6, 12, 18]);
});

test('escalera: errores que dicen qué falta', () => {
  const base = { monto: 5_000_000, escalones: 4, intervaloMeses: 3, tasas: TASAS, inicio: '2026-12-14' };
  assert.throws(() => simularEscalera({ ...base, monto: 0 }), /monto total/);
  assert.throws(() => simularEscalera({ ...base, escalones: 1 }), /entre 2 y 12/);
  assert.throws(() => simularEscalera({ ...base, escalones: MAX_ESCALONES + 1 }), /entre 2 y 12/);
  assert.throws(() => simularEscalera({ ...base, intervaloMeses: 0 }), /intervalo/);
  assert.throws(() => simularEscalera({ ...base, tasas: { 3: 8, 6: 9, 9: 9.5 } }), /tasa EA a 12 meses/);
  assert.throws(() => simularEscalera({ ...base, tasas: { ...TASAS, 6: 'abc' } }), /tasa EA a 6 meses/);
  assert.throws(() => simularEscalera({ ...base, monto: 3000, escalones: 4 }), /muy pequeño/);
  assert.throws(() => simularEscalera({ ...base, inicio: '14/12/2026' }), /inicio/);
});
