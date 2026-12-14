/** Abonos y retiros entre cuentas y bolsillos/metas/CDT, y borrar o duplicar movimientos. */
import { h } from '../ui/dom.js';
import { aEntero } from '../domain/money.js';
import { askConfirm, data, formatCOP, hoyKey, opcionesCuentas, saveData, showToast, uid } from './base.js';
import { accountBalance } from './cuentas.js';
import { pocketBalance } from './bolsillos.js';
import { renderAll } from '../app.js';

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

export function targetLabel(type, id) {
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

export function targetBalanceRaw(targetType, targetId) {
  return data.transactions
    .filter((t) => t.targetType === targetType && t.targetId === targetId)
    .reduce((s, t) => {
      if (t.type === 'transfer_in') return s + t.amount;
      if (t.type === 'withdraw_out') return s - t.amount;
      return s;
    }, 0);
}

export function goalOwnFunds(g) {
  const legacy = (g.contributions || []).reduce((s, c) => s + c.amount, 0);
  return legacy + targetBalanceRaw('goal', g.id);
}

export function investmentExtra(inv) {
  return targetBalanceRaw('investment', inv.id);
}

export function investmentTotal(inv) {
  return (Number(inv.amount) || 0) + investmentExtra(inv);
}

/** Abonar/retirar entre una cuenta y un bolsillo, meta o CDT. */
export function filaTraslado({ tipo, id, paso, textoAbono = 'Abonar', avisoAbono = 'Abono registrado' }) {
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

export function deleteTransaction(t) {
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

export function duplicateTransaction(t) {
  if (t.transferencia_id) {
    const pair = data.transactions.find((x) => x.transferencia_id === t.transferencia_id && x.id !== t.id);
    const newTid = uid('tr');
    data.transactions.push(copiaManual(t, { transferencia_id: newTid }));
    if (pair) data.transactions.push(copiaManual(pair, { transferencia_id: newTid }));
  } else {
    data.transactions.push(copiaManual(t, {}));
  }
}
