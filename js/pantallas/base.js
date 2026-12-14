/** Estado compartido de las pantallas originales: datos, guardado, formato, avisos y confirmación. */
import { CATEGORIAS_GASTO, CATEGORIAS_INGRESO } from '../domain/categorias.js';
import { diaBogota } from '../domain/fechas.js';
import { formatear } from '../domain/money.js';
import { sincronizarCiclos } from '../domain/tarjetas.js';
import { guardar as guardarDb } from '../db.js';
import { h } from '../ui/dom.js';
import { icono } from '../ui/iconos.js';

export const EXPENSE_CATEGORIES = CATEGORIAS_GASTO;

export const INCOME_CATEGORIES = CATEGORIAS_INGRESO;

export let data = {
  accounts: [],
  pockets: [],
  transactions: [],
  goals: [],
  investments: [],
  reports: [],
  settings: { reminderOn: false, reminderHour: 20, lastNotified: null, lastReportMonth: null },
};

export const interfaz = { render() {}, alEliminar() {} };

export function pad(n) {
  return String(n).padStart(2, '0');
}

export function toKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromKey(k) {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// "Hoy" siempre en hora de Bogotá, como los mensajes del banco y el panel: un celular en otra zona
// (de viaje o mal configurado) no debe ver un mes en una pantalla y otro en la de al lado.
export function hoyKey() {
  return diaBogota();
}

export function monthOf(key) {
  return key.slice(0, 7);
}

export const formatCOP = formatear;

export function addMonths(monthKey, n) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
}

export function uid(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// Si los datos no se pudieron leer, no se guarda nada encima (ver init).
let bloqueoGuardado = null;

export function bloquearGuardado(motivo) {
  bloqueoGuardado = motivo;
}

/** Reemplaza todos los datos (carga inicial o restauración de una copia). */
export function ponerDatos(nuevos) {
  data = nuevos;
}

export async function saveData() {
  if (bloqueoGuardado) throw new Error(bloqueoGuardado);
  // Un pago puede llegar por el banco, por revisión o a mano: el estado de los ciclos se recalcula siempre.
  sincronizarCiclos(data);
  await guardarDb(data);
}

export function descargar(nombre, contenido, tipo) {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 1800);
}

// ---- Confirmación genérica (saldo insuficiente, etc.) ----
let confirmResolver = null;

export function askConfirm(text) {
  document.getElementById('confirmText').textContent = text;
  document.getElementById('confirmOverlay').classList.add('show');
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

document.getElementById('confirmCancelBtn').addEventListener('click', () => {
  document.getElementById('confirmOverlay').classList.remove('show');
  if (confirmResolver) confirmResolver(false);
  confirmResolver = null;
});

document.getElementById('confirmOkBtn').addEventListener('click', () => {
  document.getElementById('confirmOverlay').classList.remove('show');
  if (confirmResolver) confirmResolver(true);
  confirmResolver = null;
});

// Todo se arma con nodos (js/ui/dom.js): ningún dato del usuario pasa por innerHTML.
export const opcion = (value, texto, selected = false) => h('option', { value, selected }, texto);

export const opcionesCuentas = (seleccionada) =>
  data.accounts.map((a) => opcion(a.id, a.name, a.id === seleccionada));

export const vacioTexto = (texto, extra = '') =>
  h('div', { class: `empty${extra ? ' ' + extra : ''}` }, texto);

export const botonMini = (nombreIcono, texto, props = {}) =>
  h(
    'button',
    { ...props, class: `btn-mini${props.class ? ' ' + props.class : ''}` },
    icono(nombreIcono),
    texto,
  );

export const conMonto = (texto) => h('b', { class: 'monto' }, texto);
