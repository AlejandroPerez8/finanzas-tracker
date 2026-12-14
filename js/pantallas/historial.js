/** Historial de movimientos: búsqueda, filtros y acciones por fila. */
import { montar, h } from '../ui/dom.js';
import { icono } from '../ui/iconos.js';
import {
  botonMini,
  data,
  formatCOP,
  fromKey,
  hoyKey,
  interfaz,
  saveData,
  showToast,
  toKey,
  vacioTexto,
} from './base.js';
import { deleteTransaction, duplicateTransaction, targetLabel } from './movimientos.js';
import { openEditModal } from './edicion.js';
import { monthTransactions } from './resumen.js';
import { renderAll } from '../app.js';

const HISTORY_PAGE = 60;

let historyLimit = HISTORY_PAGE;

let historyMonthKey = hoyKey().slice(0, 7);

const HISTORY_FILTROS = {
  todos: () => true,
  ingresos: (t) => t.type === 'income' || t.type === 'withdraw_out',
  gastos: (t) => ['expense', 'interes', 'cuota_manejo'].includes(t.type),
  traslados: (t) => ['transferencia', 'pago_tarjeta', 'pago_deuda', 'avance', 'transfer_in'].includes(t.type),
};

let historyFiltro = 'todos';

let historyBusqueda = '';

function historyRows(monthKey) {
  const txs = monthTransactions(monthKey);
  const rows = [];
  txs.forEach((t) => {
    // los lados "salida" de una transferencia se muestran a través de su
    // contraparte ("entrada"), para que cada abono/retiro aparezca una sola vez
    if (t.type === 'transfer_out' || t.type === 'withdraw_in') return;
    rows.push(t);
  });
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

function txRowLabel(t) {
  const tarjeta = t.tarjetaId ? data.tarjetas.find((x) => x.id === t.tarjetaId) : null;
  if (t.type === 'pago_tarjeta') return `Pago de tarjeta ${tarjeta ? tarjeta.alias : ''}`.trim();
  if (t.type === 'avance') return `Avance de tarjeta ${tarjeta ? tarjeta.alias : ''}`.trim();
  if (t.type === 'transferencia') return t.comercio || 'Traslado entre cuentas';
  if (t.type === 'pago_deuda')
    return `Abono a ${data.deudas.find((d) => d.id === t.deudaId)?.nombre ?? 'deuda'}`;
  if (t.type === 'income' || t.type === 'expense' || t.type === 'interes' || t.type === 'cuota_manejo') {
    const acc = data.accounts.find((a) => a.id === t.accountId);
    const parts = [t.category || 'Sin categoría'];
    if (t.comercio) parts.push(t.comercio);
    if (t.deudaId)
      parts.push(`Intereses de ${data.deudas.find((d) => d.id === t.deudaId)?.nombre ?? 'deuda'}`);
    if (tarjeta) parts.push(`Tarjeta ${tarjeta.alias}`);
    if (acc) parts.push(acc.name);
    if (t.method) parts.push(t.method);
    return parts.join(' · ') + (t.note ? ' — ' + t.note : '');
  }
  if (t.type === 'transfer_in') {
    const pair = data.transactions.find(
      (x) => x.transferencia_id === t.transferencia_id && x.type === 'transfer_out',
    );
    const acc = pair ? data.accounts.find((a) => a.id === pair.accountId) : null;
    return (
      `Abono a ${targetLabel(t.targetType, t.targetId)}${acc ? ' desde ' + acc.name : ''}` +
      (t.note ? ' — ' + t.note : '')
    );
  }
  if (t.type === 'withdraw_out') {
    const pair = data.transactions.find(
      (x) => x.transferencia_id === t.transferencia_id && x.type === 'withdraw_in',
    );
    const acc = pair ? data.accounts.find((a) => a.id === pair.accountId) : null;
    return (
      `Retiro de ${targetLabel(t.targetType, t.targetId)}${acc ? ' hacia ' + acc.name : ''}` +
      (t.note ? ' — ' + t.note : '')
    );
  }
  return '';
}

const sinTildes = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Título, segunda línea e icono de un movimiento para la lista del historial. */
function txResumen(t) {
  const cuenta = (id) => data.accounts.find((a) => a.id === id)?.name;
  const tarjeta = t.tarjetaId ? data.tarjetas.find((x) => x.id === t.tarjetaId) : null;
  const medio = tarjeta ? `Tarjeta ${tarjeta.alias}` : cuenta(t.accountId);
  const unir = (...partes) => partes.filter(Boolean).join(' · ');
  if (t.type === 'pago_tarjeta')
    return {
      titulo: `Pago de tarjeta ${tarjeta?.alias ?? ''}`.trim(),
      sub: unir(cuenta(t.accountId), 'no es gasto'),
      icono: 'tarjeta',
    };
  if (t.type === 'avance')
    return {
      titulo: `Avance de tarjeta ${tarjeta?.alias ?? ''}`.trim(),
      sub: unir(cuenta(t.accountId)),
      icono: 'tarjeta',
    };
  if (t.type === 'pago_deuda')
    return { titulo: txRowLabel(t), sub: unir(cuenta(t.accountId), 'a capital'), icono: 'traslado' };
  if (t.type === 'transferencia')
    return {
      titulo: t.comercio || 'Traslado entre cuentas',
      sub: unir([cuenta(t.accountId), cuenta(t.cuentaDestinoId)].filter(Boolean).join(' → '), t.note),
      icono: 'traslado',
    };
  if (t.type === 'transfer_in' || t.type === 'withdraw_out') {
    const par = data.transactions.find((x) => x.transferencia_id === t.transferencia_id && x.id !== t.id);
    const esAbono = t.type === 'transfer_in';
    return {
      titulo: `${esAbono ? 'Abono a' : 'Retiro de'} ${targetLabel(t.targetType, t.targetId)}`,
      sub: unir(
        par && cuenta(par.accountId) ? `${esAbono ? 'desde' : 'hacia'} ${cuenta(par.accountId)}` : '',
        t.note,
      ),
      icono: 'bolsillo',
    };
  }
  const deuda = t.deudaId ? data.deudas.find((d) => d.id === t.deudaId)?.nombre : null;
  const titulo = t.comercio || (deuda ? `Intereses de ${deuda}` : null) || t.category || 'Sin categoría';
  return {
    titulo,
    sub: unir(t.comercio || deuda ? t.category : null, medio, t.method && !tarjeta ? t.method : null, t.note),
    icono: null,
  };
}

export function renderHistory() {
  const monthInput = document.getElementById('historyMonth');
  if (!monthInput.value) monthInput.value = historyMonthKey;
  const listEl = document.getElementById('historyList');
  const resumenEl = document.getElementById('historySummary');
  const delMes = historyRows(historyMonthKey);
  const q = sinTildes(historyBusqueda);
  const todas = delMes
    .filter(HISTORY_FILTROS[historyFiltro] ?? HISTORY_FILTROS.todos)
    .filter((t) => !q || sinTildes(`${txRowLabel(t)} ${t.amount} ${formatCOP(t.amount)}`).includes(q));
  const rows = todas.slice(0, historyLimit);
  if (rows.length === 0) {
    resumenEl.textContent = '';
    montar(
      listEl,
      vacioTexto(delMes.length ? 'Nada coincide con lo que buscas.' : 'Sin movimientos este mes.'),
    );
    return;
  }
  const esGasto = (t) => t.type === 'expense' || t.type === 'interes' || t.type === 'cuota_manejo';
  const entro = todas.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const salio = todas.filter(esGasto).reduce((s, t) => s + t.amount, 0);
  resumenEl.textContent =
    `${todas.length} movimiento${todas.length === 1 ? '' : 's'}` +
    (entro ? ` · entraron ${formatCOP(entro)}` : '') +
    (salio ? ` · salieron ${formatCOP(salio)}` : '');

  const hoy = hoyKey();
  const ayer = toKey(new Date(fromKey(hoy).getTime() - 86400000));
  const nombreDia = (key) =>
    key === hoy
      ? 'Hoy'
      : key === ayer
        ? 'Ayer'
        : fromKey(key).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'short' });
  const accion = (act, t) => async () => {
    if (act === 'edit') {
      openEditModal('transaction', t.id);
    } else if (act === 'del') {
      const copia = data.transactions.slice();
      const copiaDiferidas = data.comprasDiferidas.slice();
      deleteTransaction(t);
      data.comprasDiferidas = data.comprasDiferidas.filter((c) => c.movimientoId !== t.id);
      await saveData();
      renderAll();
      interfaz.alEliminar('Movimiento eliminado', async () => {
        data.transactions = copia;
        data.comprasDiferidas = copiaDiferidas;
        await saveData();
        renderAll();
      });
    } else if (act === 'dup') {
      duplicateTransaction(t);
      await saveData();
      showToast('Movimiento duplicado');
      renderAll();
    }
  };
  let diaActual = null;
  const nodos = [];
  rows.forEach((t) => {
    if (t.date !== diaActual) {
      diaActual = t.date;
      const delDia = rows.filter((x) => x.date === t.date);
      const neto = delDia.reduce(
        (s, x) => s + (x.type === 'income' ? x.amount : esGasto(x) ? -x.amount : 0),
        0,
      );
      nodos.push(
        h(
          'div',
          { class: 'dia-cabecera' },
          h('span', {}, nombreDia(t.date)),
          neto ? h('span', { class: 'monto' }, `${neto > 0 ? '+' : '−'}${formatCOP(Math.abs(neto))}`) : null,
        ),
      );
    }
    const { titulo, sub, icono: nombreIcono } = txResumen(t);
    const sign = t.type === 'income' ? '+' : esGasto(t) ? '−' : '';
    const colorCls = t.type === 'income' ? 'income' : esGasto(t) ? 'expense' : 'neutral';
    const inicial = (titulo.match(/[A-Za-zÁÉÍÓÚÑáéíóúñ0-9]/) ?? ['·'])[0].toUpperCase();
    const detalle =
      txRowLabel(t) + (t.hora ? ` · ${t.hora}` : '') + (t.origen === 'gmail' ? ' · llegó por correo' : '');
    nodos.push(
      h(
        'details',
        { class: 'fila list-row' },
        h(
          'summary',
          {},
          h(
            'span',
            { class: `avatar${t.type === 'income' ? ' ingreso' : ''}` },
            nombreIcono ? icono(nombreIcono) : inicial,
          ),
          h(
            'span',
            { class: 'info' },
            h('span', { class: 'cat-name' }, titulo),
            h('span', { class: 'meta' }, sub),
          ),
          h('span', { class: `amt monto ${colorCls}` }, `${sign}${formatCOP(t.amount)}`),
        ),
        h(
          'div',
          { class: 'fila-cuerpo' },
          h('div', { class: 'fila-detalle' }, detalle),
          h(
            'div',
            { class: 'fila-acciones' },
            botonMini('editar', 'Editar', {
              'data-act': 'edit',
              'data-id': t.id,
              onclick: accion('edit', t),
            }),
            botonMini('duplicar', 'Duplicar', {
              'data-act': 'dup',
              'data-id': t.id,
              onclick: accion('dup', t),
            }),
            botonMini('eliminar', 'Eliminar', {
              class: 'peligro',
              'data-act': 'del',
              'data-id': t.id,
              onclick: accion('del', t),
            }),
          ),
        ),
      ),
    );
  });
  if (todas.length > rows.length)
    nodos.push(
      h(
        'button',
        {
          class: 'btn-ghost boton-ancho margen-arriba-chico',
          id: 'historyMore',
          onclick: () => {
            historyLimit += HISTORY_PAGE;
            renderHistory();
          },
        },
        `Ver más (${todas.length - rows.length})`,
      ),
    );
  montar(listEl, nodos);
}

document.getElementById('historyMonth').addEventListener('change', (e) => {
  historyMonthKey = e.target.value || historyMonthKey;
  historyLimit = HISTORY_PAGE;
  renderHistory();
});

document.getElementById('historySearch').addEventListener('input', (e) => {
  historyBusqueda = e.target.value;
  historyLimit = HISTORY_PAGE;
  renderHistory();
});

document.getElementById('historyFilters').addEventListener('click', (e) => {
  const boton = e.target.closest('.filtro');
  if (!boton) return;
  historyFiltro = boton.dataset.filtro;
  historyLimit = HISTORY_PAGE;
  document
    .querySelectorAll('#historyFilters .filtro')
    .forEach((b) => b.setAttribute('aria-pressed', String(b === boton)));
  renderHistory();
});
