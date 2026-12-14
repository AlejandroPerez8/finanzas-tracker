/** Formulario de registro de ingresos, gastos y traslados. */
import { montar, h } from '../ui/dom.js';
import { aEntero } from '../domain/money.js';
import { registrarDiferida } from '../services/ingesta.js';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  askConfirm,
  data,
  formatCOP,
  hoyKey,
  opcion,
  opcionesCuentas,
  saveData,
  showToast,
  uid,
} from './base.js';
import { accountBalance } from './cuentas.js';
import { renderAll } from '../app.js';

let currentTxType = 'income';

let extraShown = false;

export function populateCategoryDatalist() {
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

export function populatePocketAccountSelect() {
  const sel = document.getElementById('pocketAccount');
  if (!sel) return;
  montar(sel, data.accounts.length ? opcionesCuentas() : opcion('', 'Sin cuenta'));
}

export function populateAccountSelect() {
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
