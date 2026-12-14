/** Ventana de edición de cuentas, bolsillos, metas, CDT y movimientos. */
import { h, montar } from '../ui/dom.js';
import { aEntero } from '../domain/money.js';
import { aprender } from '../services/categorizacion.js';
import { data, formatCOP, opcion, opcionesCuentas, saveData, showToast, vacioTexto } from './base.js';
import { investmentTotal, targetLabel } from './movimientos.js';
import { TIPO_CUENTA } from './cuentas.js';
import { pocketBalance } from './bolsillos.js';
import { renderAll } from '../app.js';

// ---- Edición genérica (cuentas, bolsillos, metas, CDT) ----
let editModalState = null;

function closeEditModal() {
  editModalState = null;
  document.getElementById('editModalOverlay').classList.remove('show');
}

document.getElementById('editModalCloseBtn').addEventListener('click', closeEditModal);

document.getElementById('editModalCancelBtn').addEventListener('click', closeEditModal);

document.getElementById('editModalOverlay').addEventListener('click', (e) => {
  if (e.target.id === 'editModalOverlay') closeEditModal();
});

/** Campo del formulario de edición: etiqueta + control. */
const campoModal = (etiqueta, control, props = {}) =>
  h('div', { class: 'modal-field', ...props }, h('label', { for: control.id || null }, etiqueta), control);

const entrada = (id, props = {}) => h('input', { id, ...props });

export const casilla = (clase, value, checked, texto) =>
  h('label', {}, h('input', { type: 'checkbox', class: clase, value, checked }), ' ', texto);

export function openEditModal(type, id) {
  editModalState = { type, id };
  const titleEl = document.getElementById('editModalTitle');
  const fieldsEl = document.getElementById('editModalFields');
  let campos = null;

  if (type === 'account') {
    const acc = data.accounts.find((a) => a.id === id);
    if (!acc) return;
    titleEl.textContent = 'Editar cuenta';
    const opts = ['Ahorros', 'Corriente', 'Efectivo', 'Digital'];
    campos = [
      campoModal('Nombre', entrada('editAccName', { type: 'text', value: acc.name })),
      campoModal(
        'Tipo',
        h(
          'select',
          { id: 'editAccType' },
          opts.map((o) => opcion(o, o === 'Digital' ? 'Billetera digital' : o, acc.type === o)),
        ),
      ),
      campoModal(
        'Saldo inicial (COP)',
        entrada('editAccBalance', {
          type: 'number',
          value: String(acc.startBalance || 0),
          min: '0',
          step: '1000',
        }),
      ),
      campoModal(
        'Últimos 4 dígitos de la cuenta',
        entrada('editAccUltimos4', {
          type: 'text',
          inputmode: 'numeric',
          maxlength: '4',
          value: acc.ultimos4 || '',
        }),
      ),
      campoModal(
        'Últimos 4 de la tarjeta débito (T.Deb, para compras y retiros)',
        entrada('editAccUltimos4Debito', {
          type: 'text',
          inputmode: 'numeric',
          maxlength: '4',
          value: acc.ultimos4Debito || '',
        }),
      ),
    ];
  } else if (type === 'pocket') {
    const p = data.pockets.find((x) => x.id === id);
    if (!p) return;
    titleEl.textContent = 'Editar bolsillo';
    campos = [
      campoModal('Nombre', entrada('editPocketName', { type: 'text', value: p.name })),
      campoModal(
        'Cuenta asociada',
        h('select', { id: 'editPocketAccount' }, opcion('', 'Sin asociar'), opcionesCuentas(p.accountId)),
      ),
      campoModal(
        'Saldo inicial (COP) — antes de abonos/retiros registrados',
        entrada('editPocketBalance', {
          type: 'number',
          value: String(p.startBalance || 0),
          min: '0',
          step: '1000',
        }),
      ),
    ];
  } else if (type === 'goal') {
    const g = data.goals.find((x) => x.id === id);
    if (!g) return;
    titleEl.textContent = 'Editar meta';
    const pocketOpts = data.pockets.length
      ? data.pockets.map((p) =>
          casilla(
            'edit-goal-pocket-check',
            p.id,
            (g.pocketIds || []).includes(p.id),
            `${p.name} — ${formatCOP(pocketBalance(p))}`,
          ),
        )
      : vacioTexto('No hay bolsillos creados.', 'vacio-compacto');
    const invOpts = data.investments.length
      ? data.investments.map((i) =>
          casilla(
            'edit-goal-investment-check',
            i.id,
            (g.investmentIds || []).includes(i.id),
            `${i.entity} — ${formatCOP(investmentTotal(i))}`,
          ),
        )
      : vacioTexto('No hay CDT registrados.', 'vacio-compacto');
    campos = [
      campoModal('Nombre', entrada('editGoalName', { type: 'text', value: g.name })),
      campoModal(
        'Monto objetivo (COP)',
        entrada('editGoalTarget', { type: 'number', value: String(g.target), min: '0', step: '10000' }),
      ),
      campoModal('Fecha objetivo', entrada('editGoalDate', { type: 'date', value: g.targetDate || '' })),
      h(
        'div',
        { class: 'modal-field goal-source-box' },
        h('div', { class: 'goal-source-title' }, '¿Qué dinero cuenta para esta meta?'),
        h(
          'label',
          {},
          h('input', {
            type: 'checkbox',
            id: 'editGoalIncludeContributions',
            checked: g.includeContributions !== false,
          }),
          ' Abonos manuales',
        ),
        h('div', { class: 'goal-source-subtitle' }, 'Bolsillos'),
        h('div', {}, pocketOpts),
        h('div', { class: 'goal-source-subtitle' }, 'CDT'),
        h('div', {}, invOpts),
      ),
    ];
  } else if (type === 'investment') {
    const inv = data.investments.find((x) => x.id === id);
    if (!inv) return;
    titleEl.textContent = 'Editar CDT';
    campos = [
      campoModal('Entidad', entrada('editInvEntity', { type: 'text', value: inv.entity })),
      campoModal(
        'Monto invertido (COP)',
        entrada('editInvAmount', { type: 'number', value: String(inv.amount), min: '0', step: '10000' }),
      ),
      campoModal(
        'Tasa EA (%)',
        entrada('editInvRate', { type: 'number', value: String(inv.rate), min: '0', step: '0.01' }),
      ),
      campoModal(
        'Plazo (meses)',
        entrada('editInvTerm', { type: 'number', value: String(inv.termMonths), min: '1', step: '1' }),
      ),
      campoModal('Fecha de apertura', entrada('editInvStart', { type: 'date', value: inv.startDate })),
    ];
  } else if (type === 'transaction') {
    const t = data.transactions.find((x) => x.id === id);
    if (!t) return;
    const nota = () => campoModal('Nota', h('textarea', { id: 'editTxNote' }, t.note || ''));
    const montoFecha = () => [
      campoModal(
        'Monto (COP)',
        entrada('editTxAmount', { type: 'number', value: String(t.amount), min: '0', step: '1000' }),
      ),
    ];
    if (t.type === 'income' || t.type === 'expense') {
      titleEl.textContent = t.type === 'income' ? 'Editar ingreso' : 'Editar gasto';
      const listId = t.type === 'income' ? 'incomeCategoryList' : 'expenseCategoryList';
      campos = [
        ...montoFecha(),
        campoModal(
          'Categoría',
          entrada('editTxCategory', { type: 'text', list: listId, value: t.category || '' }),
        ),
        campoModal(
          'Comercio',
          entrada('editTxComercio', { type: 'text', value: t.comercio || '', autocomplete: 'off' }),
        ),
        campoModal(
          'Cuenta',
          h(
            'select',
            { id: 'editTxAccount' },
            opcion('', 'Sin cuenta asociada'),
            opcionesCuentas(t.accountId),
          ),
        ),
        campoModal('Fecha', entrada('editTxDate', { type: 'date', value: t.date })),
        nota(),
      ];
    } else {
      const isAbono = t.type === 'transfer_in';
      const esRecurso = t.type === 'transfer_in' || t.type === 'withdraw_out';
      titleEl.textContent = esRecurso ? (isAbono ? 'Editar abono' : 'Editar retiro') : 'Editar movimiento';
      campos = [
        h(
          'div',
          { class: 'modal-field', hidden: !esRecurso },
          h('label', {}, isAbono ? 'Destino' : 'Origen del retiro'),
          h('div', { class: 'texto-no-editable' }, `${targetLabel(t.targetType, t.targetId)} (no editable)`),
        ),
        ...montoFecha(),
        campoModal('Fecha', entrada('editTxDate', { type: 'date', value: t.date })),
        nota(),
      ];
    }
  }
  if (!campos) return;
  montar(fieldsEl, campos);
  document.getElementById('editModalOverlay').classList.add('show');
}

async function saveEditModal() {
  if (!editModalState) return;
  const { type, id } = editModalState;

  if (type === 'account') {
    const acc = data.accounts.find((a) => a.id === id);
    if (!acc) return;
    const name = document.getElementById('editAccName').value.trim();
    if (!name) return;
    const ultimos4 = document.getElementById('editAccUltimos4').value.trim();
    const ultimos4Debito = document.getElementById('editAccUltimos4Debito').value.trim();
    if ((ultimos4 && !/^\d{4}$/.test(ultimos4)) || (ultimos4Debito && !/^\d{4}$/.test(ultimos4Debito))) {
      showToast('Escribe solo los últimos 4 dígitos');
      return;
    }
    acc.ultimos4 = ultimos4 || null;
    acc.ultimos4Debito = ultimos4Debito || null;
    acc.name = name;
    acc.type = document.getElementById('editAccType').value;
    acc.tipo = TIPO_CUENTA[acc.type] ?? acc.tipo;
    acc.startBalance = aEntero(parseFloat(document.getElementById('editAccBalance').value)) || 0;
  } else if (type === 'pocket') {
    const p = data.pockets.find((x) => x.id === id);
    if (!p) return;
    const name = document.getElementById('editPocketName').value.trim();
    if (!name) return;
    p.name = name;
    p.accountId = document.getElementById('editPocketAccount').value || null;
    p.startBalance = aEntero(parseFloat(document.getElementById('editPocketBalance').value)) || 0;
  } else if (type === 'goal') {
    const g = data.goals.find((x) => x.id === id);
    if (!g) return;
    const name = document.getElementById('editGoalName').value.trim();
    const target = aEntero(parseFloat(document.getElementById('editGoalTarget').value));
    if (!name || !target || target <= 0) return;
    g.name = name;
    g.target = target;
    g.targetDate = document.getElementById('editGoalDate').value;
    g.includeContributions = document.getElementById('editGoalIncludeContributions').checked;
    g.pocketIds = Array.from(document.querySelectorAll('.edit-goal-pocket-check:checked')).map(
      (el) => el.value,
    );
    g.investmentIds = Array.from(document.querySelectorAll('.edit-goal-investment-check:checked')).map(
      (el) => el.value,
    );
  } else if (type === 'investment') {
    const inv = data.investments.find((x) => x.id === id);
    if (!inv) return;
    const entity = document.getElementById('editInvEntity').value.trim();
    const amount = aEntero(parseFloat(document.getElementById('editInvAmount').value));
    const rate = parseFloat(document.getElementById('editInvRate').value);
    const termMonths = parseInt(document.getElementById('editInvTerm').value);
    const startDate = document.getElementById('editInvStart').value;
    if (
      !entity ||
      !amount ||
      amount <= 0 ||
      !rate ||
      rate < 0 ||
      !termMonths ||
      termMonths <= 0 ||
      !startDate
    )
      return;
    inv.entity = entity;
    inv.amount = amount;
    inv.rate = rate;
    inv.termMonths = termMonths;
    inv.startDate = startDate;
  } else if (type === 'transaction') {
    const t = data.transactions.find((x) => x.id === id);
    if (!t) return;
    const amount = aEntero(parseFloat(document.getElementById('editTxAmount').value));
    const date = document.getElementById('editTxDate').value;
    const note = document.getElementById('editTxNote').value.trim();
    if (!amount || amount <= 0 || !date) return;
    t.amount = amount;
    t.date = date;
    t.note = note;
    if (t.type === 'income' || t.type === 'expense') {
      t.comercio = document.getElementById('editTxComercio').value.trim();
      const categoriaNueva = document.getElementById('editTxCategory').value.trim() || t.category;
      // Corregir la categoría de un comercio enseña la regla para los siguientes.
      if (categoriaNueva !== t.category && t.comercio)
        data.reglas = aprender(data.reglas, t.comercio, categoriaNueva);
      t.category = categoriaNueva;
      t.accountId = document.getElementById('editTxAccount').value || null;
    } else if (t.transferencia_id) {
      // los movimientos de transferencia están enlazados: al editar uno,
      // el otro lado se sincroniza para que ambos saldos recalculen bien
      const pair = data.transactions.find((x) => x.transferencia_id === t.transferencia_id && x.id !== t.id);
      if (pair) {
        pair.amount = amount;
        pair.date = date;
        pair.note = note;
      }
    }
  }

  await saveData();
  closeEditModal();
  showToast('Cambios guardados');
  renderAll();
}

document.getElementById('editModalSaveBtn').addEventListener('click', saveEditModal);
