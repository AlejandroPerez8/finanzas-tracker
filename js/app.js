/**
 * Pantallas originales de la app: cuentas, bolsillos, metas, CDT, historial y reportes.
 * Las reglas de dinero viven en js/domain; las pantallas nuevas, en js/ui.
 */
import { aEntero, formatear } from './domain/money.js';
import { CATEGORIAS_GASTO, CATEGORIAS_INGRESO } from './domain/categorias.js';
import { saldoCuenta, estadisticasMes, cuenta as esVigente, textoTasaAhorro } from './domain/movimientos.js';
import { patrimonio } from './domain/presupuesto.js';
import { proyeccionCdt } from './domain/deudas.js';
import { diaBogota, textoDias } from './domain/fechas.js';
import { sincronizarCiclos } from './domain/tarjetas.js';
import { cargar, guardar as guardarDb } from './db.js';
import { migrar } from './services/migraciones.js';
import { agregados, promptReporte } from './services/reportes.js';
import { aprender } from './services/categorizacion.js';
import { registrarDiferida } from './services/ingesta.js';
import { proyeccionCierre, comparativoCategorias } from './domain/analisis.js';
import { metaAhorro } from './domain/salud.js';
import { ajusteDeSaldo } from './domain/programados.js';
import { iniciarInterfaz } from './ui/principal.js';
import { activarCombobox } from './ui/combobox.js';
import { icono } from './ui/iconos.js';
import { h, s as svgEl, montar } from './ui/dom.js';

const EXPENSE_CATEGORIES = CATEGORIAS_GASTO;
const INCOME_CATEGORIES = CATEGORIAS_INGRESO;

let data = {
  accounts: [],
  pockets: [],
  transactions: [],
  goals: [],
  investments: [],
  reports: [],
  settings: { reminderOn: false, reminderHour: 20, lastNotified: null, lastReportMonth: null },
};
const interfaz = { render() {}, alEliminar() {} };
const TIPO_CUENTA = {
  Ahorros: 'ahorros',
  Corriente: 'corriente',
  Efectivo: 'efectivo',
  Digital: 'billetera',
};
const HISTORY_PAGE = 60;
let historyLimit = HISTORY_PAGE;
let currentTxType = 'income';
let historyMonthKey = hoyKey().slice(0, 7);
let extraShown = false,
  goalFormShown = false,
  invFormShown = false,
  accFormShown = false,
  pocketFormShown = false;

function pad(n) {
  return String(n).padStart(2, '0');
}
function toKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function fromKey(k) {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
}
// "Hoy" siempre en hora de Bogotá, como los mensajes del banco y el panel: un celular en otra zona
// (de viaje o mal configurado) no debe ver un mes en una pantalla y otro en la de al lado.
function hoyKey() {
  return diaBogota();
}
function monthOf(key) {
  return key.slice(0, 7);
}
const formatCOP = formatear;
function addMonths(monthKey, n) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
}
function uid(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
// Paleta categórica distinguible con daltonismo y legible en claro y oscuro. Sin verde ni rojo:
// el verde es la marca y los ingresos; el rojo, las alertas.
const CATEGORIA_COLORES = ['#3987E5', '#C98500', '#8A63D2', '#D95926', '#1396A8', '#B8578F'];
const ICONO_CUENTA = { ahorros: 'banco', corriente: 'banco', efectivo: 'efectivo', billetera: 'billetera' };
const HISTORY_FILTROS = {
  todos: () => true,
  ingresos: (t) => t.type === 'income' || t.type === 'withdraw_out',
  gastos: (t) => ['expense', 'interes', 'cuota_manejo'].includes(t.type),
  traslados: (t) => ['transferencia', 'pago_tarjeta', 'pago_deuda', 'avance', 'transfer_in'].includes(t.type),
};
let historyFiltro = 'todos';
let historyBusqueda = '';

// Si los datos no se pudieron leer, no se guarda nada encima (ver init).
let bloqueoGuardado = null;
async function saveData() {
  if (bloqueoGuardado) throw new Error(bloqueoGuardado);
  // Un pago puede llegar por el banco, por revisión o a mano: el estado de los ciclos se recalcula siempre.
  sincronizarCiclos(data);
  await guardarDb(data);
}

function descargar(nombre, contenido, tipo) {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 1800);
}

// ---- Confirmación genérica (saldo insuficiente, etc.) ----
let confirmResolver = null;
function askConfirm(text) {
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

// ---- Transferencias vinculadas (abonos y retiros con doble contabilidad) ----
// Un abono/retiro se guarda como DOS movimientos enlazados por transferencia_id:
// uno que afecta la cuenta de origen/destino y otro que afecta el recurso
// (bolsillo, meta o CDT). Así el saldo de cada lado siempre se puede recalcular
// sumando/restando estos movimientos — no hay campos de saldo "sueltos".
async function createTransfer({ direction, amount, date, accountId, targetType, targetId, note }) {
  const transferencia_id = uid('tr');
  if (direction === 'in') {
    // abono: cuenta -> recurso
    data.transactions.push({
      id: uid('t'),
      type: 'transfer_out',
      date,
      amount,
      accountId,
      transferencia_id,
      targetType,
      targetId,
      note,
    });
    data.transactions.push({
      id: uid('t'),
      type: 'transfer_in',
      date,
      amount,
      targetType,
      targetId,
      transferencia_id,
      note,
    });
  } else {
    // retiro: recurso -> cuenta
    data.transactions.push({
      id: uid('t'),
      type: 'withdraw_out',
      date,
      amount,
      targetType,
      targetId,
      transferencia_id,
      note,
    });
    data.transactions.push({
      id: uid('t'),
      type: 'withdraw_in',
      date,
      amount,
      accountId,
      transferencia_id,
      note,
    });
  }
  await saveData();
}

function targetLabel(type, id) {
  if (type === 'pocket') {
    const p = data.pockets.find((x) => x.id === id);
    return p ? `bolsillo "${p.name}"` : 'bolsillo eliminado';
  }
  if (type === 'goal') {
    const g = data.goals.find((x) => x.id === id);
    return g ? `meta "${g.name}"` : 'meta eliminada';
  }
  if (type === 'investment') {
    const i = data.investments.find((x) => x.id === id);
    return i ? `CDT ${i.entity}` : 'CDT eliminado';
  }
  return '';
}

async function handleAbono(accountId, amount, targetType, targetId) {
  const acc = data.accounts.find((a) => a.id === accountId);
  if (!acc) {
    showToast('Selecciona una cuenta de origen');
    return false;
  }
  if (!amount || amount <= 0) return false;
  const bal = accountBalance(acc);
  if (amount > bal) {
    const ok = await askConfirm(
      `La cuenta "${acc.name}" tiene un saldo disponible de ${formatCOP(bal)}, menor al abono de ${formatCOP(amount)}. ¿Deseas continuar de todas formas?`,
    );
    if (!ok) return false;
  }
  await createTransfer({
    direction: 'in',
    amount,
    date: hoyKey(),
    accountId,
    targetType,
    targetId,
    note: '',
  });
  return true;
}

async function handleRetiro(accountId, amount, targetType, targetId) {
  if (!amount || amount <= 0) return false;
  let targetBal = 0;
  if (targetType === 'pocket') {
    const p = data.pockets.find((x) => x.id === targetId);
    targetBal = p ? pocketBalance(p) : 0;
  } else if (targetType === 'goal') {
    const g = data.goals.find((x) => x.id === targetId);
    targetBal = g ? goalOwnFunds(g) : 0;
  } else if (targetType === 'investment') {
    const i = data.investments.find((x) => x.id === targetId);
    targetBal = i ? investmentExtra(i) : 0;
  }
  if (amount > targetBal) {
    const ok = await askConfirm(
      `El saldo disponible en ${targetLabel(targetType, targetId)} es de ${formatCOP(targetBal)}, menor al retiro de ${formatCOP(amount)}. ¿Deseas continuar de todas formas?`,
    );
    if (!ok) return false;
  }
  await createTransfer({
    direction: 'out',
    amount,
    date: hoyKey(),
    accountId: accountId || null,
    targetType,
    targetId,
    note: '',
  });
  return true;
}

function targetBalanceRaw(targetType, targetId) {
  return data.transactions
    .filter((t) => t.targetType === targetType && t.targetId === targetId)
    .reduce((s, t) => {
      if (t.type === 'transfer_in') return s + t.amount;
      if (t.type === 'withdraw_out') return s - t.amount;
      return s;
    }, 0);
}
function goalOwnFunds(g) {
  const legacy = (g.contributions || []).reduce((s, c) => s + c.amount, 0);
  return legacy + targetBalanceRaw('goal', g.id);
}
function investmentExtra(inv) {
  return targetBalanceRaw('investment', inv.id);
}
function investmentTotal(inv) {
  return (Number(inv.amount) || 0) + investmentExtra(inv);
}

// Todo se arma con nodos (js/ui/dom.js): ningún dato del usuario pasa por innerHTML.
const opcion = (value, texto, selected = false) => h('option', { value, selected }, texto);
const opcionesCuentas = (seleccionada) =>
  data.accounts.map((a) => opcion(a.id, a.name, a.id === seleccionada));
const vacioTexto = (texto, extra = '') => h('div', { class: `empty${extra ? ' ' + extra : ''}` }, texto);
const botonMini = (nombreIcono, texto, props = {}) =>
  h(
    'button',
    { ...props, class: `btn-mini${props.class ? ' ' + props.class : ''}` },
    icono(nombreIcono),
    texto,
  );
const conMonto = (texto) => h('b', { class: 'monto' }, texto);

/** Abonar/retirar entre una cuenta y un bolsillo, meta o CDT. */
function filaTraslado({ tipo, id, paso, textoAbono = 'Abonar', avisoAbono = 'Abono registrado' }) {
  const cuenta = h(
    'select',
    { class: 'mini-acc-select', 'aria-label': 'Cuenta de origen o destino' },
    opcionesCuentas(),
  );
  const monto = h('input', {
    type: 'number',
    class: 'mini-amt-input',
    placeholder: 'Monto',
    'aria-label': 'Monto a abonar o retirar',
    min: '0',
    step: String(paso),
  });
  const mover = (fn, aviso) => async () => {
    const amt = aEntero(parseFloat(monto.value));
    if (!amt || amt <= 0) return;
    const ok = await fn(cuenta.value, amt, tipo, id);
    if (ok) {
      showToast(aviso);
      renderAll();
    }
  };
  return h(
    'div',
    { class: 'mini-transfer-row' },
    cuenta,
    monto,
    h('button', { class: 'btn-accent mini-abono-btn', onclick: mover(handleAbono, avisoAbono) }, textoAbono),
    h(
      'button',
      { class: 'btn-ghost mini-retiro-btn', onclick: mover(handleRetiro, 'Retiro registrado') },
      'Retirar',
    ),
  );
}

function deleteTransaction(t) {
  if (t.transferencia_id) {
    data.transactions = data.transactions.filter((x) => x.transferencia_id !== t.transferencia_id);
  } else {
    data.transactions = data.transactions.filter((x) => x.id !== t.id);
  }
}
// Una copia es un registro manual nuevo: no hereda la fuente del banco ni sus datos. Si heredara
// `fuentes`, el mensaje real de ese nuevo gasto no se conciliaría con ella y se contaría dos veces.
const CAMPOS_DEL_BANCO = [
  'fuentes',
  'origen',
  'hora',
  'referenciaBanco',
  'conciliarCon',
  'divididoDe',
  'montoIngerido',
  'tipoMensaje',
  'confianza',
  'ultimos4',
  'estado',
];
function copiaManual(t, extra) {
  const resto = { ...t };
  for (const campo of CAMPOS_DEL_BANCO) delete resto[campo];
  return {
    ...resto,
    ...extra,
    id: uid('t'),
    date: hoyKey(),
    origen: 'manual',
    fuentes: [],
    estado: 'confirmado',
  };
}
function duplicateTransaction(t) {
  if (t.transferencia_id) {
    const pair = data.transactions.find((x) => x.transferencia_id === t.transferencia_id && x.id !== t.id);
    const newTid = uid('tr');
    data.transactions.push(copiaManual(t, { transferencia_id: newTid }));
    if (pair) data.transactions.push(copiaManual(pair, { transferencia_id: newTid }));
  } else {
    data.transactions.push(copiaManual(t, {}));
  }
}

function populateCategoryDatalist() {
  const usedIncome = data.transactions
    .filter((t) => t.type === 'income')
    .map((t) => t.category)
    .filter(Boolean);
  const usedExpense = data.transactions
    .filter((t) => t.type === 'expense')
    .map((t) => t.category)
    .filter(Boolean);
  const incomeCats = [...new Set([...INCOME_CATEGORIES, ...usedIncome])];
  const expenseCats = [...new Set([...EXPENSE_CATEGORIES, ...usedExpense])];
  montar(
    'incomeCategoryList',
    incomeCats.map((c) => h('option', { value: c })),
  );
  montar(
    'expenseCategoryList',
    expenseCats.map((c) => h('option', { value: c })),
  );
  const txCat = document.getElementById('txCategory');
  if (txCat)
    txCat.setAttribute('list', currentTxType === 'income' ? 'incomeCategoryList' : 'expenseCategoryList');
}
function populatePocketAccountSelect() {
  const sel = document.getElementById('pocketAccount');
  if (!sel) return;
  montar(sel, data.accounts.length ? opcionesCuentas() : opcion('', 'Sin cuenta'));
}

function populateAccountSelect() {
  const sel = document.getElementById('txAccount');
  const valor = sel.value;
  const tarjetas = data.tarjetas
    .filter((t) => t.estado !== 'cerrada')
    .map((t) => opcion(`tarjeta:${t.id}`, `Tarjeta ${t.alias}`));
  // Un traslado sale de una cuenta propia; un gasto también puede ir a una tarjeta.
  montar(
    sel,
    currentTxType === 'transfer'
      ? [opcion('', 'Cuenta de origen'), opcionesCuentas()]
      : [opcion('', 'Sin cuenta'), opcionesCuentas(), tarjetas],
  );
  if ([...sel.options].some((o) => o.value === valor)) sel.value = valor;
  const destino = document.getElementById('txDestino');
  const valorDestino = destino.value;
  montar(destino, opcion('', 'Cuenta de destino'), opcionesCuentas());
  if ([...destino.options].some((o) => o.value === valorDestino)) destino.value = valorDestino;
}

function ajustarFormularioRegistro() {
  const esTraslado = currentTxType === 'transfer';
  document.querySelectorAll('#typeToggle .type-pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.type === currentTxType);
    p.setAttribute('aria-pressed', String(p.dataset.type === currentTxType));
  });
  // Mover dinero entre cuentas propias no es ingreso ni gasto: no lleva categoría, comercio ni cuotas.
  document.getElementById('txCategory').hidden = esTraslado;
  document.getElementById('txDetalleFila').hidden = esTraslado;
  document.getElementById('txDestinoFila').hidden = !esTraslado;
  document.getElementById('txMethod').hidden = esTraslado;
  populateCategoryDatalist();
  populateAccountSelect();
}
document.getElementById('typeToggle').addEventListener('click', (e) => {
  const pill = e.target.closest('.type-pill');
  if (!pill) return;
  currentTxType = pill.dataset.type;
  ajustarFormularioRegistro();
});

document.getElementById('txExtraToggle').addEventListener('click', () => {
  extraShown = !extraShown;
  document.getElementById('txExtraFields').classList.toggle('show', extraShown);
  document.getElementById('txExtraToggle').textContent = extraShown
    ? '– ocultar detalle'
    : '+ agregar método o nota';
});
document.getElementById('goalFormToggle').addEventListener('click', () => {
  goalFormShown = !goalFormShown;
  document.getElementById('goalFormFields').classList.toggle('show', goalFormShown);
  document.getElementById('goalFormToggle').textContent = goalFormShown ? '– cancelar' : '+ nueva meta';
});
document.getElementById('invFormToggle').addEventListener('click', () => {
  invFormShown = !invFormShown;
  document.getElementById('invFormFields').classList.toggle('show', invFormShown);
  document.getElementById('invFormToggle').textContent = invFormShown ? '– cancelar' : '+ nuevo CDT';
});
document.getElementById('accFormToggle').addEventListener('click', () => {
  accFormShown = !accFormShown;
  document.getElementById('accFormFields').classList.toggle('show', accFormShown);
  document.getElementById('accFormToggle').textContent = accFormShown ? '– cancelar' : '+ agregar cuenta';
});
document.getElementById('pocketFormToggle').addEventListener('click', () => {
  pocketFormShown = !pocketFormShown;
  document.getElementById('pocketFormFields').classList.toggle('show', pocketFormShown);
  document.getElementById('pocketFormToggle').textContent = pocketFormShown
    ? '– cancelar'
    : '+ agregar bolsillo';
  if (pocketFormShown) populatePocketAccountSelect();
});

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
const casilla = (clase, value, checked, texto) =>
  h('label', {}, h('input', { type: 'checkbox', class: clase, value, checked }), ' ', texto);

function openEditModal(type, id) {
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

// ---- Cuentas ----
function accountBalance(acc) {
  return saldoCuenta(acc, data.transactions);
}
function renderAccounts() {
  const listEl = document.getElementById('accountsList');
  if (data.accounts.length === 0) {
    montar(listEl, vacioTexto('Agrega tus cuentas para ver tu saldo total consolidado.'));
  } else {
    montar(
      listEl,
      data.accounts.map((a) => {
        const bal = accountBalance(a);
        const digitos = [
          a.ultimos4 && `cuenta *${a.ultimos4}`,
          a.ultimos4Debito && `débito *${a.ultimos4Debito}`,
        ]
          .filter(Boolean)
          .join(' · ');
        const real = h('input', {
          type: 'number',
          inputmode: 'numeric',
          step: '1',
          class: 'aj-real',
          placeholder: String(bal),
        });
        const ajustar = async () => {
          let mov;
          try {
            mov = ajusteDeSaldo({
              cuenta: a,
              saldoReal: real.value,
              transacciones: data.transactions,
              fecha: hoyKey(),
              id: uid('t'),
            });
          } catch (err) {
            showToast(err.message);
            return;
          }
          if (!mov) {
            showToast('El saldo ya coincide con el del banco');
            return;
          }
          const como =
            mov.type === 'income'
              ? `un ingreso de ${formatCOP(mov.amount)} en "${mov.category}"`
              : `un gasto de ${formatCOP(mov.amount)} en "${mov.category}"`;
          if (
            !(await askConfirm(
              `Se registrará ${como} para que ${a.name} quede igual al banco. Si fue otra cosa, cambia la categoría después en Movs.`,
            ))
          )
            return;
          data.transactions.push(mov);
          await saveData();
          showToast('Saldo ajustado');
          renderAll();
        };
        const eliminar = async () => {
          if (
            !(await askConfirm(
              '¿Eliminar esta cuenta? Sus movimientos se conservan, pero dejarán de sumar a un saldo.',
            ))
          )
            return;
          data.accounts = data.accounts.filter((x) => x.id !== a.id);
          await saveData();
          renderAll();
        };
        return h(
          'details',
          { class: 'fila acc-row', 'data-acc': a.id },
          h(
            'summary',
            {},
            h('span', { class: 'avatar' }, icono(ICONO_CUENTA[a.tipo] ?? 'banco')),
            h(
              'span',
              { class: 'info' },
              h('span', { class: 'name' }, a.name),
              h('span', { class: 'meta' }, a.type === 'Digital' ? 'Billetera digital' : a.type),
            ),
            h('span', { class: 'bal monto' }, formatCOP(bal)),
          ),
          h(
            'div',
            { class: 'fila-cuerpo' },
            h(
              'div',
              { class: 'fila-detalle' },
              digitos ||
                'Sin dígitos registrados: agrégalos para que los correos del banco se asocien solos.',
            ),
            h(
              'div',
              { class: 'ajuste-saldo' },
              h(
                'label',
                { class: 'campo' },
                h('span', { class: 'campo-etiqueta' }, 'Saldo que muestra el banco'),
                real,
              ),
              h('button', { class: 'btn-mini aj-btn', onclick: ajustar }, 'Ajustar saldo'),
              h(
                'p',
                { class: 'nota' },
                'Lo que no llega por correo (intereses, 4x1000, cuota de manejo) queda como un movimiento por la diferencia.',
              ),
            ),
            h(
              'div',
              { class: 'fila-acciones' },
              botonMini('editar', 'Editar', {
                class: 'acc-edit-btn',
                onclick: () => openEditModal('account', a.id),
              }),
              botonMini('eliminar', 'Eliminar', { class: 'peligro acc-del-btn', onclick: eliminar }),
            ),
          ),
        );
      }),
    );
  }
  const total = data.accounts.reduce((s, a) => s + accountBalance(a), 0);
  document.getElementById('accountsTotal').textContent = formatCOP(total);
  document.getElementById('headerTotalBalance').textContent = formatCOP(total);
}
document.getElementById('addAccBtn').addEventListener('click', async () => {
  const name = document.getElementById('accName').value.trim();
  const type = document.getElementById('accType').value;
  const startBalance = aEntero(parseFloat(document.getElementById('accBalance').value)) || 0;
  if (!name) return;
  const ultimos4 = document.getElementById('accUltimos4').value.trim();
  const ultimos4Debito = document.getElementById('accUltimos4Debito').value.trim();
  if ((ultimos4 && !/^\d{4}$/.test(ultimos4)) || (ultimos4Debito && !/^\d{4}$/.test(ultimos4Debito))) {
    showToast('Escribe solo los últimos 4 dígitos');
    return;
  }
  data.accounts.push({
    id: 'a' + Date.now(),
    name,
    type,
    startBalance,
    tipo: TIPO_CUENTA[type] ?? 'ahorros',
    alias: name,
    ultimos4: ultimos4 || null,
    ultimos4Debito: ultimos4Debito || null,
  });
  await saveData();
  document.getElementById('accName').value = '';
  document.getElementById('accBalance').value = '';
  document.getElementById('accUltimos4').value = '';
  document.getElementById('accUltimos4Debito').value = '';
  accFormShown = false;
  document.getElementById('accFormFields').classList.remove('show');
  document.getElementById('accFormToggle').textContent = '+ agregar cuenta';
  showToast('Cuenta guardada');
  renderAll();
});

let guardandoMovimiento = false;
async function addTransaction() {
  // Un doble toque no debe registrar dos veces el mismo movimiento.
  if (guardandoMovimiento) return;
  guardandoMovimiento = true;
  try {
    await registrarMovimiento();
  } catch (err) {
    showToast(err.message || 'No se pudo guardar');
  } finally {
    guardandoMovimiento = false;
  }
}
async function registrarMovimiento() {
  const amountInput = document.getElementById('txAmount');
  const amount = aEntero(parseFloat(amountInput.value));
  if (!amount || amount <= 0) return;
  const category = document.getElementById('txCategory').value.trim() || 'Otros';
  const date = document.getElementById('txDate').value || hoyKey();
  const medio = document.getElementById('txAccount').value;
  if (currentTxType === 'transfer') {
    const destino = document.getElementById('txDestino').value;
    if (!medio || !destino) {
      showToast('Elige la cuenta de origen y la de destino');
      return;
    }
    if (medio === destino) {
      showToast('El origen y el destino deben ser distintos');
      return;
    }
    const origen = data.accounts.find((a) => a.id === medio);
    const disponible = origen ? accountBalance(origen) : 0;
    if (
      amount > disponible &&
      !(await askConfirm(
        `"${origen?.name ?? 'La cuenta'}" tiene ${formatCOP(disponible)}, menos que el traslado de ${formatCOP(amount)}. ¿Continuar?`,
      ))
    )
      return;
    data.transactions.push({
      id: uid('t'),
      date,
      type: 'transferencia',
      amount,
      category: '',
      accountId: medio,
      cuentaDestinoId: destino,
      tarjetaId: null,
      method: '',
      note: document.getElementById('txNote').value.trim(),
      comercio: '',
      origen: 'manual',
      estado: 'confirmado',
      fuentes: [],
      esCuota: false,
      cuotaInfo: null,
    });
    await saveData();
    amountInput.value = '';
    document.getElementById('txNote').value = '';
    showToast('Traslado guardado. No cuenta como gasto.');
    renderAll();
    return;
  }
  const tarjetaId = medio.startsWith('tarjeta:') ? medio.slice(8) : null;
  if (tarjetaId && currentTxType !== 'expense') {
    showToast('Una tarjeta solo registra gastos');
    return;
  }
  const accountId = tarjetaId ? null : medio || null;
  const method = document.getElementById('txMethod').value || (tarjetaId ? 'Crédito' : '');
  const note = document.getElementById('txNote').value.trim();
  const comercio = document.getElementById('txComercio').value.trim();
  const nCuotas = tarjetaId ? Math.max(1, parseInt(document.getElementById('txCuotas').value, 10) || 1) : 1;
  const mov = {
    id: uid('t'),
    date,
    type: currentTxType,
    amount,
    category,
    accountId,
    tarjetaId,
    method,
    note,
    comercio,
    origen: 'manual',
    estado: 'confirmado',
    fuentes: [],
    esCuota: nCuotas > 1,
    cuotaInfo: nCuotas > 1 ? { nCuotas } : null,
  };
  data.transactions.push(mov);
  if (nCuotas > 1) registrarDiferida(data, mov, () => uid('d'));
  await saveData();
  document.getElementById('txComercio').value = '';
  document.getElementById('txCuotas').value = '';
  amountInput.value = '';
  document.getElementById('txCategory').value = '';
  document.getElementById('txMethod').value = '';
  document.getElementById('txNote').value = '';
  showToast('Movimiento guardado');
  renderAll();
}
document.getElementById('addTxBtn').addEventListener('click', addTransaction);

function monthTransactions(monthKey) {
  return data.transactions.filter((t) => monthOf(t.date) === monthKey && esVigente(t));
}
function monthStats(monthKey) {
  return estadisticasMes(data.transactions, monthKey);
}

// average monthly net savings over completed months with data (excludes current month)
function avgMonthlyCapacity() {
  const thisMonthKey = hoyKey().slice(0, 7);
  const seen = new Set(data.transactions.map((t) => monthOf(t.date)));
  const completed = [...seen]
    .filter((m) => m < thisMonthKey)
    .sort()
    .slice(-6);
  if (completed.length === 0) return null;
  const total = completed.reduce((s, m) => s + monthStats(m).balance, 0);
  return total / completed.length;
}

function renderWheelAndHeader() {
  const now = new Date();
  const thisMonthKey = hoyKey().slice(0, 7);
  const { income, expense, balance, savingsRate } = monthStats(thisMonthKey);

  const wheelPct = document.getElementById('wheelPct');
  wheelPct.textContent = textoTasaAhorro({ income, expense, savingsRate });
  wheelPct.classList.toggle('texto', !/%$/.test(wheelPct.textContent));
  const monthName = monthLabel(thisMonthKey);
  const meta = metaAhorro(data);
  // El titular dice cómo va el mes frente a la meta de ahorro, no solo si es positivo.
  document.getElementById('monthHeadline').textContent =
    income <= 0 && expense <= 0
      ? `Empieza ${monthName}: aún sin movimientos`
      : balance < 0
        ? `Vas en rojo en ${monthName}`
        : savingsRate >= meta
          ? `Vas cumpliendo tu meta de ahorro en ${monthName}`
          : `Vas positivo en ${monthName}, bajo tu meta del ${meta} %`;
  document.getElementById('monthSub').textContent =
    `Entraron ${formatCOP(income)} · Salieron ${formatCOP(expense)}`;
  document.getElementById('heroFecha').textContent = fromKey(hoyKey()).toLocaleDateString('es-CO', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  // El anillo se llena al alcanzar la meta de ahorro del mes.
  const svg = document.getElementById('wheelSvg');
  const r = 50,
    cx = 60,
    cy = 60,
    circ = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, savingsRate / meta));
  montar(
    svg,
    svgEl('circle', { class: 'wheel-pista', cx, cy, r, fill: 'none', 'stroke-width': 12 }),
    svgEl('circle', {
      class: 'wheel-avance',
      cx,
      cy,
      r,
      fill: 'none',
      'stroke-width': 12,
      'stroke-linecap': 'round',
      'stroke-dasharray': circ.toFixed(1),
      'stroke-dashoffset': (circ * (1 - frac)).toFixed(1),
      transform: `rotate(-90 ${cx} ${cy})`,
    }),
  );

  const banner = document.getElementById('reminderBanner');
  const bannerTime = document.getElementById('bannerTime');
  const todayKey = hoyKey();
  const hasToday = data.transactions.some((t) => t.date === todayKey);
  const hour = now.getHours();
  if (data.settings.reminderOn && !hasToday && hour >= Number(data.settings.reminderHour)) {
    banner.classList.add('show');
    bannerTime.textContent = `Son las ${pad(hour)}:${pad(now.getMinutes())}.`;
    if (
      'Notification' in window &&
      Notification.permission === 'granted' &&
      data.settings.lastNotified !== todayKey
    ) {
      try {
        new Notification('Sin movimientos hoy', { body: 'Aún no registras ingresos o gastos de hoy.' });
        data.settings.lastNotified = todayKey;
        saveData();
      } catch {
        // Algunos navegadores solo permiten notificaciones desde el service worker: queda el aviso en la app.
      }
    }
  } else banner.classList.remove('show');

  // investment maturity banner — alertas escalonadas en 30, 15 y 5 días
  const invBanner = document.getElementById('invBanner');
  const invTextEl = document.getElementById('invBannerText');
  invBanner.classList.remove('warn', 'amber');
  const items = data.investments
    .map((inv) => ({ inv, m: investmentMaturity(inv) }))
    .filter((x) => x.m.daysLeft >= 0 && x.m.daysLeft <= 30);
  const t5 = items.filter((x) => x.m.daysLeft <= 5).sort((a, b) => a.m.daysLeft - b.m.daysLeft);
  const t15 = items
    .filter((x) => x.m.daysLeft > 5 && x.m.daysLeft <= 15)
    .sort((a, b) => a.m.daysLeft - b.m.daysLeft);
  const t30 = items
    .filter((x) => x.m.daysLeft > 15 && x.m.daysLeft <= 30)
    .sort((a, b) => a.m.daysLeft - b.m.daysLeft);
  if (t5.length) {
    invBanner.classList.add('show', 'warn');
    invTextEl.textContent =
      t5.length === 1
        ? `¡Urgente! Tu CDT en ${t5[0].inv.entity} vence ${textoDias(t5[0].m.daysLeft)}. Decide si renuevas o retiras.`
        : `${t5.length} CDT vencen en 5 días o menos — revisa la sección de inversiones.`;
  } else if (t15.length) {
    invBanner.classList.add('show', 'amber');
    invTextEl.textContent =
      t15.length === 1
        ? `Tu CDT en ${t15[0].inv.entity} vence en ${t15[0].m.daysLeft} días. Empieza a decidir qué harás.`
        : `${t15.length} CDT vencen en los próximos 15 días.`;
  } else if (t30.length) {
    invBanner.classList.add('show', 'amber');
    invTextEl.textContent =
      t30.length === 1
        ? `Tu CDT en ${t30[0].inv.entity} vence en ${t30[0].m.daysLeft} días.`
        : `${t30.length} CDT vencen en los próximos 30 días.`;
  } else invBanner.classList.remove('show');

  // month-end report banner / auto-generation
  checkAutoReport();
}

function pocketBalance(pocket) {
  return (Number(pocket.startBalance) || 0) + targetBalanceRaw('pocket', pocket.id);
}

function renderPockets() {
  const listEl = document.getElementById('pocketsList');
  const totalEl = document.getElementById('pocketsTotal');
  if (!listEl || !totalEl) return;
  if (data.pockets.length === 0) {
    montar(listEl, vacioTexto('Aún no tienes bolsillos. Crea uno para separar dinero por objetivo.'));
  } else {
    const noAccounts = data.accounts.length === 0;
    montar(
      listEl,
      data.pockets.map((p) => {
        const acc = data.accounts.find((a) => a.id === p.accountId);
        const eliminar = async () => {
          if (!(await askConfirm('¿Eliminar este bolsillo?'))) return;
          data.pockets = data.pockets.filter((x) => x.id !== p.id);
          data.goals.forEach((g) => {
            if (g.pocketIds) g.pocketIds = g.pocketIds.filter((x) => x !== p.id);
          });
          await saveData();
          renderAll();
        };
        return h(
          'details',
          { class: 'fila pocket-row', 'data-pocket': p.id },
          h(
            'summary',
            {},
            h('span', { class: 'avatar' }, icono('bolsillo')),
            h(
              'span',
              { class: 'info' },
              h('span', { class: 'name' }, p.name),
              h('span', { class: 'meta' }, acc ? acc.name : 'Cuenta no asociada'),
            ),
            h('span', { class: 'bal monto' }, formatCOP(pocketBalance(p))),
          ),
          h(
            'div',
            { class: 'fila-cuerpo' },
            noAccounts
              ? h(
                  'div',
                  { class: 'mini-hint' },
                  'Crea una cuenta para poder abonar o retirar de este bolsillo.',
                )
              : filaTraslado({ tipo: 'pocket', id: p.id, paso: 1000 }),
            h(
              'div',
              { class: 'fila-acciones' },
              botonMini('editar', 'Editar', {
                class: 'pocket-edit-btn',
                onclick: () => openEditModal('pocket', p.id),
              }),
              botonMini('eliminar', 'Eliminar', { class: 'peligro pocket-del-btn', onclick: eliminar }),
            ),
          ),
        );
      }),
    );
  }
  totalEl.textContent = formatCOP(data.pockets.reduce((s, p) => s + pocketBalance(p), 0));
}

function renderGoalSourceOptions() {
  const pocketEl = document.getElementById('goalPocketOptions');
  const invEl = document.getElementById('goalInvestmentOptions');
  if (!pocketEl || !invEl) return;
  montar(
    pocketEl,
    data.pockets.length
      ? data.pockets.map((p) =>
          casilla('goal-pocket-check', p.id, false, `${p.name} — ${formatCOP(pocketBalance(p))}`),
        )
      : vacioTexto('No hay bolsillos creados.', 'vacio-compacto'),
  );
  montar(
    invEl,
    data.investments.length
      ? data.investments.map((i) =>
          casilla('goal-investment-check', i.id, false, `${i.entity} — ${formatCOP(investmentTotal(i))}`),
        )
      : vacioTexto('No hay CDT registrados.', 'vacio-compacto'),
  );
}

function selectedGoalSources(goal) {
  const parts = [];
  if (goal.includeContributions !== false) parts.push('abonos manuales');
  const pn = (goal.pocketIds || []).map((id) => data.pockets.find((p) => p.id === id)?.name).filter(Boolean);
  const inames = (goal.investmentIds || [])
    .map((id) => data.investments.find((i) => i.id === id)?.entity)
    .filter(Boolean);
  if (pn.length) parts.push('bolsillos: ' + pn.join(', '));
  if (inames.length) parts.push('CDT: ' + inames.join(', '));
  return parts.length ? parts.join(' · ') : 'sin fuentes seleccionadas';
}

function renderPocketsAndGoalSources() {
  populatePocketAccountSelect();
  renderPockets();
  renderGoalSourceOptions();
}

function renderSummary() {
  const thisMonthKey = hoyKey().slice(0, 7);
  document.getElementById('summaryMonthLabel').textContent = monthLabel(thisMonthKey);
  const { income, expense, balance } = monthStats(thisMonthKey);
  document.getElementById('sumIncome').textContent = formatCOP(income);
  document.getElementById('sumExpense').textContent = formatCOP(expense);
  const balEl = document.getElementById('sumBalance');
  balEl.textContent = formatCOP(balance);
  balEl.classList.toggle('up', balance >= 0);
  balEl.classList.toggle('down', balance < 0);

  renderProyeccion();

  // Categorías del mes, cada una frente a su promedio de los últimos meses.
  const categorias = comparativoCategorias(data.transactions, thisMonthKey).slice(0, 6);
  const barsEl = document.getElementById('categoryBars');
  if (categorias.length === 0) {
    montar(barsEl, vacioTexto('Sin gastos registrados este mes.'));
  } else {
    const max = categorias[0].actual || 1;
    montar(
      barsEl,
      categorias.map((c, i) => {
        const color = CATEGORIA_COLORES[i % CATEGORIA_COLORES.length];
        // Solo se comenta una diferencia que valga la pena: más de 10 % y de $10.000.
        const notable = c.promedio != null && Math.abs(c.delta) >= Math.max(10000, c.promedio * 0.1);
        const sub =
          c.promedio == null
            ? null
            : !notable
              ? h('div', { class: 'bar-sub' }, `Como tu promedio (${formatCOP(c.promedio)})`)
              : c.delta > 0
                ? h(
                    'div',
                    { class: 'bar-sub sube' },
                    `▲ ${formatCOP(c.delta)} más que tu promedio (${formatCOP(c.promedio)})`,
                  )
                : h(
                    'div',
                    { class: 'bar-sub baja' },
                    `▼ ${formatCOP(-c.delta)} menos que tu promedio (${formatCOP(c.promedio)})`,
                  );
        const pct = Math.max(2, Math.round((c.actual / max) * 100));
        // Color y ancho dinámicos vía CSSOM (no atributo style): compatible con CSP sin 'unsafe-inline'.
        return h(
          'div',
          { class: 'bar-row' },
          h(
            'div',
            { class: 'bar-top' },
            h(
              'span',
              { class: 'cat' },
              h('span', { class: 'cat-dot', style: { background: color } }),
              c.categoria,
              h('small', {}, `${c.parte} %`),
            ),
            h('span', { class: 'amt monto' }, formatCOP(c.actual)),
          ),
          h(
            'div',
            { class: 'bar-track' },
            h('div', { class: 'bar-fill', style: { width: `${pct}%`, background: color } }),
          ),
          sub,
        );
      }),
    );
  }

  // Últimos 6 meses: ingresos y gastos lado a lado, sobre una misma escala desde cero.
  const months = [];
  for (let i = 5; i >= 0; i--) months.push(addMonths(thisMonthKey, -i));
  const serie = months.map((m) => ({ m, ...monthStats(m) }));
  const svg = document.getElementById('trendSvg');
  const tope = Math.max(1, ...serie.flatMap((s) => [s.income, s.expense]));
  const W = 320,
    BASE = 108,
    ALTO = 96,
    paso = W / serie.length,
    anchoBarra = Math.min(16, paso / 2 - 5);
  const alto = (v) => (v > 0 ? Math.max(2, (v / tope) * ALTO) : 0);
  montar(
    svg,
    svgEl('line', { class: 'eje', x1: 0, y1: BASE, x2: W, y2: BASE }),
    serie.map((s, i) => {
      const cx = paso * i + paso / 2;
      const hi = alto(s.income),
        hg = alto(s.expense);
      const etiqueta = new Date(Number(s.m.slice(0, 4)), Number(s.m.slice(5, 7)) - 1, 1)
        .toLocaleDateString('es-CO', { month: 'short' })
        .replace('.', '');
      return [
        svgEl('rect', {
          class: 'barra-ingreso',
          x: (cx - anchoBarra - 1.5).toFixed(1),
          y: (BASE - hi).toFixed(1),
          width: anchoBarra.toFixed(1),
          height: hi.toFixed(1),
          rx: 3,
        }),
        svgEl('rect', {
          class: 'barra-gasto',
          x: (cx + 1.5).toFixed(1),
          y: (BASE - hg).toFixed(1),
          width: anchoBarra.toFixed(1),
          height: hg.toFixed(1),
          rx: 3,
        }),
        svgEl('text', { x: cx.toFixed(1), y: BASE + 16, 'text-anchor': 'middle' }, etiqueta),
      ];
    }),
  );
  const descripcion = serie
    .map((s) => `${monthLabel(s.m)}: ingresos ${formatCOP(s.income)}, gastos ${formatCOP(s.expense)}`)
    .join('; ');
  svg.setAttribute(
    'aria-label',
    document.body.classList.contains('discreto')
      ? 'Ingresos y gastos de los últimos 6 meses'
      : `Ingresos y gastos de los últimos 6 meses. ${descripcion}`,
  );
}

/** Cómo va a cerrar el mes si sigues gastando al ritmo actual, frente a tu promedio. */
function renderProyeccion() {
  const el = document.getElementById('proyeccionMes');
  const p = proyeccionCierre(data, hoyKey());
  if (!p.hayBase) {
    montar(el);
    return;
  }
  const referencia = Math.max(p.proyectado, p.promedio, 1);
  const excede = p.promedio > 0 && p.proyectado > p.promedio * 1.05;
  const meta = metaAhorro(data);
  let lectura;
  if (p.ingresoEsperado <= 0) lectura = 'Sin ingresos registrados aún para estimar cuánto ahorrarás.';
  else if (p.ahorroProyectado < 0)
    lectura = `A este ritmo gastarías ${formatCOP(-p.ahorroProyectado)} más de lo que entra.`;
  else
    lectura = `A este ritmo ahorrarías ${formatCOP(p.ahorroProyectado)} (${p.tasaProyectada} % del ingreso; tu meta es ${meta} %).`;
  const fijos =
    p.fijosPendientes > 0
      ? ` Incluye ${formatCOP(p.fijosPendientes)} de cobros fijos que aún no llegan.`
      : '';
  const ancho = (v) => `${Math.round((v / referencia) * 100)}%`;
  montar(
    el,
    h(
      'div',
      { class: `proyeccion${excede ? ' excede' : ''}` },
      h(
        'div',
        { class: 'proyeccion-titulo' },
        h('span', {}, 'Cierre estimado del gasto'),
        conMonto(formatCOP(p.proyectado)),
      ),
      h(
        'div',
        {
          class: 'proyeccion-pista',
          role: 'img',
          'aria-label': 'Gastado hasta hoy frente al cierre estimado y a tu promedio',
        },
        h('span', { class: 'proyeccion-resto', style: { width: ancho(p.proyectado) } }),
        h('span', { class: 'proyeccion-hecho', style: { width: ancho(p.gastado) } }),
        p.promedio > 0
          ? h('span', { class: 'proyeccion-marca', style: { left: `calc(${ancho(p.promedio)} - 1px)` } })
          : null,
      ),
      h(
        'p',
        { class: 'nota' },
        `${p.promedio > 0 ? `La línea verde es tu promedio mensual (${formatCOP(p.promedio)}). ` : ''}${lectura}${fijos}`,
      ),
    ),
  );
}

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

function renderHistory() {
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

document.getElementById('addPocketBtn').addEventListener('click', async () => {
  const name = document.getElementById('pocketName').value.trim();
  const accountId = document.getElementById('pocketAccount').value;
  const startBalance = aEntero(parseFloat(document.getElementById('pocketBalance').value)) || 0;
  if (!name || startBalance < 0) return;
  data.pockets.push({ id: 'p' + Date.now(), name, accountId, startBalance });
  await saveData();
  document.getElementById('pocketName').value = '';
  document.getElementById('pocketBalance').value = '';
  pocketFormShown = false;
  document.getElementById('pocketFormFields').classList.remove('show');
  document.getElementById('pocketFormToggle').textContent = '+ agregar bolsillo';
  renderAll();
});

function goalCurrent(goal) {
  let total = goal.includeContributions === false ? 0 : goalOwnFunds(goal);
  total += (goal.pocketIds || []).reduce((s, id) => {
    const p = data.pockets.find((x) => x.id === id);
    return s + (p ? pocketBalance(p) : 0);
  }, 0);
  total += (goal.investmentIds || []).reduce((s, id) => {
    const i = data.investments.find((x) => x.id === id);
    return s + (i ? investmentTotal(i) : 0);
  }, 0);
  return total;
}

function renderGoals() {
  const listEl = document.getElementById('goalsList');
  if (data.goals.length === 0) {
    montar(listEl, vacioTexto('Aún no tienes metas de ahorro.'));
    return;
  }
  const capacity = avgMonthlyCapacity();
  const plan = (clase, ...hijos) => h('div', { class: `goal-plan ${clase}` }, ...hijos);
  montar(
    listEl,
    data.goals.map((g) => {
      const current = goalCurrent(g);
      const pct = g.target > 0 ? Math.min(100, Math.round((current / g.target) * 100)) : 0;
      const remaining = Math.max(0, g.target - current);
      let dueStr = '',
        planNodo;
      if (g.targetDate) {
        const days = Math.ceil((fromKey(g.targetDate) - new Date(hoyKey() + 'T00:00:00')) / 86400000);
        dueStr = days >= 0 ? `${days} días restantes` : 'vencida';
        const monthsLeft = Math.max(1, days / 30.44);
        const monthlyNeeded = remaining > 0 ? remaining / monthsLeft : 0;
        if (remaining <= 0) {
          planNodo = plan('ontrack', '✓ Meta alcanzada');
        } else if (capacity === null) {
          planNodo = plan(
            'unknown',
            'Necesitas ahorrar ',
            h('b', {}, formatCOP(monthlyNeeded)),
            '/mes. Aún no hay suficiente historial para evaluar tu capacidad.',
          );
        } else if (capacity <= 0) {
          planNodo = plan(
            'risk',
            'Necesitas ahorrar ',
            h('b', {}, formatCOP(monthlyNeeded)),
            '/mes, pero en promedio no estás generando excedente. Revisa tus gastos.',
          );
        } else if (monthlyNeeded <= capacity * 0.9) {
          planNodo = plan(
            'ontrack',
            `Vas bien: necesitas ${formatCOP(monthlyNeeded)}/mes y tu capacidad promedio es ${formatCOP(capacity)}/mes.`,
          );
        } else if (monthlyNeeded <= capacity * 1.2) {
          planNodo = plan(
            'tight',
            `Ajustado: necesitas ${formatCOP(monthlyNeeded)}/mes, cerca de tu capacidad promedio (${formatCOP(capacity)}/mes).`,
          );
        } else {
          planNodo = plan(
            'risk',
            `En riesgo: necesitas ${formatCOP(monthlyNeeded)}/mes pero tu capacidad promedio es ${formatCOP(capacity)}/mes.`,
          );
        }
      } else {
        planNodo = plan('unknown', 'Agrega una fecha objetivo para calcular cuánto ahorrar al mes.');
      }
      const eliminar = async () => {
        if (!(await askConfirm('¿Eliminar esta meta? Los abonos que le hiciste quedan en el historial.')))
          return;
        data.goals = data.goals.filter((x) => x.id !== g.id);
        await saveData();
        renderAll();
      };
      return h(
        'div',
        { class: 'goal-card', 'data-goal': g.id },
        h(
          'div',
          { class: 'goal-top' },
          h('span', { class: 'name' }, g.name),
          h('span', { class: 'due' }, dueStr),
        ),
        h(
          'div',
          { class: 'goal-progress-track' },
          h('div', { class: 'goal-progress-fill', style: { width: `${pct}%` } }),
        ),
        h(
          'div',
          { class: 'goal-nums' },
          h('span', {}, h('b', {}, formatCOP(current)), ` de ${formatCOP(g.target)}`),
          h('span', {}, `${pct}%`),
        ),
        planNodo,
        h('div', { class: 'goal-sources-summary' }, `Fuentes: ${selectedGoalSources(g)}`),
        data.accounts.length === 0
          ? h('div', { class: 'mini-hint' }, 'Crea una cuenta para poder abonar a esta meta.')
          : h(
              'details',
              { class: 'detalle' },
              h('summary', {}, 'Abonar o retirar'),
              filaTraslado({ tipo: 'goal', id: g.id, paso: 10000 }),
            ),
        h(
          'div',
          { class: 'fila-acciones margen-arriba-chico' },
          botonMini('editar', 'Editar', {
            class: 'goal-edit-btn',
            onclick: () => openEditModal('goal', g.id),
          }),
          botonMini('eliminar', 'Eliminar', { class: 'peligro goal-del-btn', onclick: eliminar }),
        ),
      );
    }),
  );
}
document.getElementById('addGoalBtn').addEventListener('click', async () => {
  const name = document.getElementById('goalName').value.trim();
  const target = aEntero(parseFloat(document.getElementById('goalTarget').value));
  const targetDate = document.getElementById('goalDate').value;
  if (!name || !target || target <= 0) return;
  const includeContributions = document.getElementById('goalIncludeContributions').checked;
  const pocketIds = Array.from(document.querySelectorAll('.goal-pocket-check:checked')).map((el) => el.value);
  const investmentIds = Array.from(document.querySelectorAll('.goal-investment-check:checked')).map(
    (el) => el.value,
  );
  data.goals.push({
    id: 'g' + Date.now(),
    name,
    target,
    targetDate,
    includeContributions,
    pocketIds,
    investmentIds,
    contributions: [],
  });
  await saveData();
  document.getElementById('goalName').value = '';
  document.getElementById('goalTarget').value = '';
  document.getElementById('goalDate').value = '';
  goalFormShown = false;
  document.getElementById('goalFormFields').classList.remove('show');
  document.getElementById('goalFormToggle').textContent = '+ nueva meta';
  showToast('Meta creada');
  renderAll();
});

function addMonthsToDate(date, months) {
  const d = new Date(date);
  const day = d.getDate();
  d.setDate(1); // evita que el mes se desborde al sumar
  d.setMonth(d.getMonth() + Number(months));
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, daysInMonth)); // ajusta si el mes destino es más corto (ej. 31 ene + 1 mes -> 28/29 feb)
  return d;
}
function investmentMaturity(inv) {
  const start = fromKey(inv.startDate);
  const maturity = addMonthsToDate(start, inv.termMonths);
  const totalDays = Math.round((maturity - start) / 86400000);
  // El principal invertido inicialmente sí se proyecta con la tasa EA.
  // Los aportes adicionales posteriores (abonos vinculados) se suman a
  // valor nominal, sin capitalizar por separado — simplificación razonable
  // para un seguimiento personal.
  // Lo que llega a la cuenta es el neto: el banco retiene el 4 % del rendimiento.
  const cdt = proyeccionCdt({ monto: inv.amount, tasaEA: inv.rate, dias: totalDays });
  const projected = cdt.neto + investmentExtra(inv);
  const daysLeft = Math.ceil((maturity - new Date(hoyKey() + 'T00:00:00')) / 86400000);
  return {
    maturityKey: toKey(maturity),
    projected,
    daysLeft,
    rendimiento: cdt.rendimiento,
    retencion: cdt.retencion,
  };
}

function renderInvestments() {
  const listEl = document.getElementById('investList');
  if (data.investments.length === 0) {
    montar(listEl, vacioTexto('Aún no registras CDT u otras inversiones.'));
    return;
  }
  const celda = (etiqueta, valor, clase = null) => h('div', { class: clase }, etiqueta, h('b', {}, valor));
  montar(
    listEl,
    data.investments
      .slice()
      .sort((a, b) => investmentMaturity(a).daysLeft - investmentMaturity(b).daysLeft)
      .map((inv) => {
        const { maturityKey, projected, daysLeft, rendimiento, retencion } = investmentMaturity(inv);
        const matured = daysLeft <= 0;
        const soon = !matured && daysLeft <= 7;
        const statusCls = matured ? 'matured' : soon ? 'soon' : 'active';
        const statusTxt = matured ? 'Vencido' : soon ? 'Vence pronto' : 'Activo';
        const maturityFmt = fromKey(maturityKey).toLocaleDateString('es-CO', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
        const extra = investmentExtra(inv);
        const eliminar = async () => {
          if (!(await askConfirm('¿Eliminar este CDT? Deja de sumar a tu patrimonio.'))) return;
          data.investments = data.investments.filter((i) => i.id !== inv.id);
          data.goals.forEach((g) => {
            if (g.investmentIds) g.investmentIds = g.investmentIds.filter((x) => x !== inv.id);
          });
          await saveData();
          renderAll();
        };
        return h(
          'div',
          { class: 'inv-card', 'data-inv': inv.id },
          h(
            'div',
            { class: 'inv-top' },
            h('span', { class: 'name' }, inv.entity),
            h('span', { class: `inv-status ${statusCls}` }, statusTxt),
          ),
          h(
            'div',
            { class: 'inv-grid' },
            celda('Monto invertido', formatCOP(inv.amount)),
            celda('Tasa EA', `${inv.rate}%`),
            celda('Vence', maturityFmt),
            celda(matured ? 'Venció hace' : 'Días restantes', String(Math.abs(daysLeft))),
            extra ? celda('Aportes adicionales', formatCOP(extra), 'celda-ancha') : null,
            celda('Rendimiento bruto', formatCOP(rendimiento)),
            celda('Retención (4 %)', `−${formatCOP(retencion)}`),
            celda('Recibirás al vencimiento (neto)', formatCOP(projected), 'celda-ancha destacado'),
          ),
          data.accounts.length === 0
            ? h('div', { class: 'mini-hint' }, 'Crea una cuenta para poder aportar o retirar de este CDT.')
            : h(
                'details',
                { class: 'detalle' },
                h('summary', {}, 'Aportar o retirar'),
                filaTraslado({
                  tipo: 'investment',
                  id: inv.id,
                  paso: 10000,
                  textoAbono: 'Aportar',
                  avisoAbono: 'Aporte registrado',
                }),
              ),
          h(
            'div',
            { class: 'fila-acciones margen-arriba-chico' },
            botonMini('editar', 'Editar', {
              class: 'inv-edit-btn',
              onclick: () => openEditModal('investment', inv.id),
            }),
            botonMini('eliminar', 'Eliminar', { class: 'peligro inv-del-btn', onclick: eliminar }),
          ),
        );
      }),
  );
}
document.getElementById('addInvBtn').addEventListener('click', async () => {
  const entity = document.getElementById('invEntity').value.trim();
  const amount = aEntero(parseFloat(document.getElementById('invAmount').value));
  const rate = parseFloat(document.getElementById('invRate').value);
  const termMonths = parseInt(document.getElementById('invTerm').value);
  const startDate = document.getElementById('invStart').value || hoyKey();
  if (!entity || !amount || amount <= 0 || !rate || rate < 0 || !termMonths || termMonths <= 0) return;
  data.investments.push({ id: 'i' + Date.now(), entity, amount, rate, termMonths, startDate });
  await saveData();
  document.getElementById('invEntity').value = '';
  document.getElementById('invAmount').value = '';
  document.getElementById('invRate').value = '';
  document.getElementById('invTerm').value = '';
  document.getElementById('invStart').value = '';
  invFormShown = false;
  document.getElementById('invFormFields').classList.remove('show');
  document.getElementById('invFormToggle').textContent = '+ nuevo CDT';
  showToast('CDT registrado');
  renderAll();
});

// ---- Reportes IA ----
/** Texto con "## título", "- viñetas" y **negritas** → nodos. Nunca interpreta HTML. */
function markdownANodos(text) {
  const negritas = (linea) =>
    String(linea)
      .split(/\*\*(.+?)\*\*/g)
      .map((parte, i) => (i % 2 ? h('b', {}, parte) : parte));
  const nodos = [];
  let lista = null;
  String(text ?? '')
    .split('\n')
    .forEach((raw) => {
      const line = raw.trim();
      if (line.startsWith('- ')) {
        if (!lista) {
          lista = h('ul');
          nodos.push(lista);
        }
        lista.append(h('li', {}, negritas(line.slice(2))));
        return;
      }
      lista = null;
      if (line.startsWith('## ')) nodos.push(h('h3', {}, line.slice(3)));
      else if (line.startsWith('> ')) nodos.push(h('p', { class: 'nota-pequena' }, negritas(line.slice(2))));
      else if (line) nodos.push(h('p', {}, negritas(line)));
    });
  return nodos;
}

// Análisis local (sin IA), generado en el dispositivo. Se guarda como texto (no HTML).
function buildLocalFallbackReport(monthKey, stats) {
  const capacity = avgMonthlyCapacity();
  const totalBalance = data.accounts.reduce((s, a) => s + accountBalance(a), 0);
  const topCat = Object.entries(stats.byCategory ?? {}).sort((a, b) => b[1] - a[1])[0];
  const meta = metaAhorro(data);
  const l = ['## Diagnóstico del mes'];
  if (stats.income > 0) {
    l.push(
      `En ${monthLabel(monthKey)} tuviste ingresos de **${formatCOP(stats.income)}** y gastos de **${formatCOP(stats.expense)}**, con un balance de **${formatCOP(stats.balance)}** (tasa de ahorro del ${stats.savingsRate} %).`,
    );
  } else {
    l.push(
      `En ${monthLabel(monthKey)} no registraste ingresos y tus gastos fueron **${formatCOP(stats.expense)}**. Sin ingresos no se puede calcular una tasa de ahorro.`,
    );
  }
  if (topCat) l.push(`Tu categoría de mayor gasto fue **${topCat[0]}** con ${formatCOP(topCat[1])}.`);
  l.push('## Recomendaciones');
  if (stats.income <= 0)
    l.push(
      '- Si sí recibiste dinero este mes (sueldo, transferencias), regístralo para que el análisis sea real.',
    );
  else if (stats.savingsRate < meta)
    l.push(
      `- Tu tasa de ahorro (${stats.savingsRate} %) está por debajo de tu meta del ${meta} %. Aparta ese porcentaje apenas recibas el ingreso.`,
    );
  else
    l.push(`- Cumpliste tu meta de ahorro del ${meta} %. Mantenla y lleva el excedente a una meta o un CDT.`);
  if (topCat) l.push(`- Revisa si hay margen para recortar gasto en **${topCat[0]}**.`);
  if (capacity !== null && capacity > 0)
    l.push(
      `- En promedio te sobran ${formatCOP(Math.round(capacity))} al mes: puedes ajustar el aporte mensual a tus metas.`,
    );
  else if (capacity !== null)
    l.push(
      `- En los últimos meses gastaste en promedio ${formatCOP(Math.round(-capacity))} más de lo que entró. Antes de nuevas metas, cierra esa brecha.`,
    );
  const deuda = patrimonio(data).pasivos;
  if (deuda > 0)
    l.push(
      `- Tienes deudas por **${formatCOP(deuda)}**. Compara en Tarjetas el costo de pagar solo el mínimo.`,
    );
  if (totalBalance <= 0)
    l.push(
      '- Tu saldo consolidado está en cero o negativo; prioriza cubrir gastos esenciales antes de nuevos compromisos.',
    );
  l.push(
    '',
    '> Análisis generado localmente en tu dispositivo (sin IA) — no reemplaza asesoría financiera profesional.',
  );
  return l.join('\n');
}

async function requestAiAnalysis(report) {
  const stats = {
    income: report.income,
    expense: report.expense,
    balance: report.balance,
    savingsRate: report.savingsRate,
    byCategory: report.byCategory,
  };
  // Sin backend no hay llamada a ninguna IA: el análisis es local (reglas simples) y queda
  // la opción de copiar un prompt para pedirle a Claude un análisis más completo.
  report.aiLocal = buildLocalFallbackReport(report.monthKey, stats);
  // Versiones anteriores guardaban este análisis como HTML: ya no se usa.
  delete report.aiHtml;
  report.aiDate = hoyKey();
  await saveData();
}

function buildFullReportPrompt(report) {
  return promptReporte(agregados(data, report.monthKey));
}

async function copyReportPrompt(monthKey) {
  const report = data.reports.find((r) => r.monthKey === monthKey);
  if (!report) return;
  const prompt = buildFullReportPrompt(report);
  try {
    await navigator.clipboard.writeText(prompt);
    showToast('Prompt copiado — pégalo en la app de Claude');
  } catch {
    const box = document.querySelector(`.report-paste-box[data-month="${monthKey}"]`);
    if (box) {
      box.value = prompt;
      box.focus();
      box.select();
    }
    showToast('No se pudo copiar automático — quedó seleccionado abajo');
  }
}

async function saveReportAiFromPaste(monthKey) {
  const box = document.querySelector(`.report-paste-box[data-month="${monthKey}"]`);
  if (!box) return;
  const text = box.value.trim();
  if (!text) {
    showToast('Pega primero la respuesta de Claude');
    return;
  }
  const report = data.reports.find((r) => r.monthKey === monthKey);
  if (!report) return;
  report.aiText = text;
  report.aiDate = hoyKey();
  await saveData();
  box.value = '';
  showToast('Análisis de Claude guardado');
  renderAll();
}

async function generateReport(monthKey, withAi) {
  const stats = monthStats(monthKey);
  let report = data.reports.find((r) => r.monthKey === monthKey);
  if (!report) {
    report = { id: 'r' + Date.now(), monthKey, generatedAt: hoyKey() };
    data.reports.unshift(report);
  }
  Object.assign(report, stats);
  await saveData();
  renderAll();
  if (withAi) {
    await requestAiAnalysis(report);
    renderAll();
  }
  return report;
}

function checkAutoReport() {
  const thisMonthKey = hoyKey().slice(0, 7);
  const prevMonthKey = addMonths(thisMonthKey, -1);
  const reportBanner = document.getElementById('reportBanner');
  const hasPrevData = data.transactions.some((t) => monthOf(t.date) === prevMonthKey);
  const alreadyDone = data.settings.lastReportMonth === prevMonthKey;
  if (hasPrevData && !alreadyDone) {
    data.settings.lastReportMonth = prevMonthKey;
    saveData();
    generateReport(prevMonthKey, true).then(() => {
      showToast(`Reporte de ${monthLabel(prevMonthKey)} generado`);
    });
    reportBanner.classList.add('show');
    document.getElementById('reportBannerText').textContent =
      `Se generó tu reporte de ${monthLabel(prevMonthKey)} con recomendaciones.`;
  } else {
    reportBanner.classList.remove('show');
  }
}

document.getElementById('genReportBtn').addEventListener('click', async (e) => {
  const btn = e.target;
  btn.disabled = true;
  btn.textContent = 'Generando...';
  await generateReport(hoyKey().slice(0, 7), true);
  btn.disabled = false;
  btn.textContent = 'Generar reporte de este mes';
});

function renderReports() {
  const listEl = document.getElementById('reportsList');
  if (data.reports.length === 0) {
    montar(listEl, vacioTexto('Aún no hay reportes generados.'));
    return;
  }
  const sorted = data.reports.slice().sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  montar(
    listEl,
    sorted.map((r) => {
      // Un reporte de antes de 6.3 trae el análisis local como HTML: se rehace como texto.
      if (r.aiHtml && !r.aiLocal) {
        r.aiLocal = buildLocalFallbackReport(r.monthKey, r);
        delete r.aiHtml;
      }
      const hasAi = !!r.aiText;
      const generar = h(
        'button',
        { class: 'btn-ghost report-gen-btn boton-ancho-mt', 'data-month': r.monthKey },
        'Generar análisis',
      );
      generar.addEventListener('click', async () => {
        generar.disabled = true;
        generar.textContent = 'Generando...';
        await requestAiAnalysis(r);
        renderAll();
      });
      const analisis = hasAi
        ? h(
            'div',
            { class: 'ai-box' },
            h('div', { class: 'ai-meta' }, `Análisis de Claude · ${r.aiDate || ''}`),
            markdownANodos(r.aiText),
          )
        : r.aiLocal
          ? h(
              'div',
              { class: 'ai-box' },
              h('div', { class: 'ai-meta' }, `Análisis local (sin IA) · ${r.aiDate || ''}`),
              markdownANodos(r.aiLocal),
            )
          : generar;
      const extra = h(
        'div',
        { class: 'extra-fields', id: `reportExtra-${r.monthKey}` },
        h(
          'button',
          {
            class: 'btn-ghost report-copy-btn alineado-inicio',
            'data-month': r.monthKey,
            onclick: () => copyReportPrompt(r.monthKey),
          },
          'Copiar prompt para Claude',
        ),
        h('textarea', {
          class: 'report-paste-box',
          'data-month': r.monthKey,
          rows: '4',
          placeholder: 'Pega aquí la respuesta de Claude…',
        }),
        h(
          'button',
          {
            class: 'btn-ghost report-save-btn alineado-inicio',
            'data-month': r.monthKey,
            onclick: () => saveReportAiFromPaste(r.monthKey),
          },
          'Guardar respuesta',
        ),
      );
      const stat = (valor, etiqueta, clase = '') =>
        h(
          'div',
          { class: 'stat' },
          h('div', { class: `v${clase ? ' ' + clase : ''}` }, formatCOP(valor)),
          h('div', { class: 'l' }, etiqueta),
        );
      return h(
        'div',
        { class: 'report-card' },
        h(
          'div',
          { class: 'report-top' },
          h('span', { class: 'name' }, monthLabel(r.monthKey)),
          h('span', { class: 'rate' }, r.income > 0 ? `${r.savingsRate} % ahorro` : 'sin ingresos'),
        ),
        h(
          'div',
          { class: 'report-stats' },
          stat(r.income, 'Ingresos', 'color-ingreso'),
          stat(r.expense, 'Gastos', 'color-gasto'),
          stat(r.balance, 'Balance'),
        ),
        analisis,
        h(
          'div',
          { class: 'extra-toggle-row espacio-arriba' },
          h(
            'span',
            {
              class: 'report-copy-toggle',
              'data-month': r.monthKey,
              onclick: () => extra.classList.toggle('show'),
            },
            hasAi ? '↻ pedir un análisis nuevo con Claude' : '✨ pedir análisis más completo con Claude',
          ),
        ),
        extra,
      );
    }),
  );
}

function renderSettings() {
  document.getElementById('reminderToggle').classList.toggle('on', !!data.settings.reminderOn);
  document.getElementById('reminderToggle').setAttribute('aria-checked', String(!!data.settings.reminderOn));
  document.getElementById('reminderHour').value = data.settings.reminderHour;
  const notifDesc = document.getElementById('notifDesc');
  const notifBtn = document.getElementById('notifBtn');
  if (!('Notification' in window)) {
    notifDesc.textContent = 'Tu navegador no soporta notificaciones — usa el aviso dentro de la app.';
    notifBtn.style.display = 'none';
  } else if (Notification.permission === 'granted') {
    notifDesc.textContent = 'Notificaciones activadas mientras la pestaña esté abierta.';
    notifBtn.textContent = 'Activado';
    notifBtn.disabled = true;
  } else {
    notifDesc.textContent = 'Notificaciones del navegador (solo con la pestaña abierta).';
  }
}
document.getElementById('reminderToggle').addEventListener('click', async () => {
  data.settings.reminderOn = !data.settings.reminderOn;
  await saveData();
  renderAll();
});
document.getElementById('reminderHour').addEventListener('change', async (e) => {
  let h = parseInt(e.target.value);
  if (isNaN(h)) h = 20;
  h = Math.max(0, Math.min(23, h));
  data.settings.reminderHour = h;
  await saveData();
  renderAll();
});
document.getElementById('notifBtn').addEventListener('click', async () => {
  if ('Notification' in window) {
    await Notification.requestPermission();
    renderSettings();
  }
});

// Copias de seguridad e instalación: js/ui/copias.js y js/ui/instalar.js.

function renderAll() {
  populateCategoryDatalist();
  populateAccountSelect();
  renderAccounts();
  renderPocketsAndGoalSources();
  renderWheelAndHeader();
  renderSummary();
  renderHistory();
  renderGoals();
  renderInvestments();
  renderReports();
  renderSettings();
  interfaz.render();
}

(async function init() {
  document.getElementById('txDate').value = hoyKey();
  const carga = await cargar();
  if (carga.error) {
    // Los datos siguen intactos en el dispositivo: se bloquea la escritura y se avisa.
    bloqueoGuardado = 'Guardado bloqueado para proteger tus datos';
    const aviso = document.getElementById('errorDatos');
    aviso.textContent = `No se pudieron abrir tus datos (${carga.error}). No se ha modificado nada.`;
    aviso.classList.add('show');
    data = migrar({}).datos;
  } else {
    data = carga.datos;
  }
  data.investments.forEach((inv) => {
    if (inv.termMonths == null && inv.termDays != null)
      inv.termMonths = Math.max(1, Math.round(inv.termDays / 30));
  });
  populateCategoryDatalist();
  await iniciarInterfaz(interfaz, {
    datos: () => data,
    reemplazarDatos: (nuevos) => {
      data = nuevos;
    },
    guardar: saveData,
    renderAll,
    toast: showToast,
    preguntar: askConfirm,
    uid,
    descargar,
  });
  // iniciarInterfaz ya hizo el primer pintado completo y mostró el contenido.
  activarCombobox();
  setInterval(renderWheelAndHeader, 60000);
})();
