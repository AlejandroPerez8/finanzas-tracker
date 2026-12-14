import test from 'node:test';
import assert from 'node:assert/strict';
import { listaVencimientos, tocaEnviarAvisos, enviarAvisos, DIAS_REENVIO } from '../../js/services/avisos.js';

const datos = {
  investments: [
    { id: 'i1', entity: 'Banco Y', amount: 5_000_000, rate: 10, termMonths: 12, startDate: '2026-03-01' },
    { id: 'i2', entity: 'Banco X', amount: 2_000_000, rate: 9, termMonths: 3, startDate: '2026-11-30' },
    { id: 'i3', entity: 'Vencido', amount: 1_000_000, rate: 8, termMonths: 1, startDate: '2026-10-01' },
    { id: 'i4', entity: 'Sin plazo', amount: 1, rate: 1, startDate: '2026-10-01' },
  ],
};
const settings = () => ({
  ingesta: { url: 'https://script.google.com/macros/s/x/exec', token: 'x'.repeat(40) },
  avisosCdt: { activos: true },
});

test('avisos: solo CDT vigentes, ordenados, con nombre y fecha (sin montos)', () => {
  const l = listaVencimientos(datos, '2026-12-14');
  assert.deepEqual(l, [
    { id: 'i2', nombre: 'Banco X', fecha: '2027-02-28' },
    { id: 'i1', nombre: 'Banco Y', fecha: '2027-03-01' },
  ]);
  assert.ok(!JSON.stringify(l).includes('000'), 'ni montos ni tasas');
  assert.deepEqual(listaVencimientos({}, '2026-12-14'), []);
});

test('avisos: se mandan cuando cambian o cada semana, y solo con el script conectado', async () => {
  const s = settings();
  const ahora = new Date('2026-12-14T12:00:00Z');
  const lista = listaVencimientos(datos, '2026-12-14');
  assert.equal(tocaEnviarAvisos(s, lista, ahora), true, 'nunca enviados');
  const enviados = [];
  await enviarAvisos({ cliente: { avisos: async (l) => enviados.push(l) }, settings: s, lista, ahora });
  assert.deepEqual(enviados, [lista]);
  assert.equal(tocaEnviarAvisos(s, lista, ahora), false);
  assert.equal(tocaEnviarAvisos(s, lista.slice(1), ahora), true, 'un CDT menos');
  assert.equal(
    tocaEnviarAvisos(s, lista, new Date(+ahora + DIAS_REENVIO * 86400000)),
    true,
    'reenvío semanal',
  );
  assert.equal(
    tocaEnviarAvisos({ ...s, avisosCdt: { ...s.avisosCdt, activos: false } }, lista, ahora),
    false,
  );
  assert.equal(tocaEnviarAvisos({ avisosCdt: s.avisosCdt }, lista, ahora), false, 'sin script');
});
