/** Cuentas y su saldo, con ajuste al saldo del banco. */
import { saldoCuenta } from '../domain/movimientos.js';
import { montar, h } from '../ui/dom.js';
import { ajusteDeSaldo } from '../domain/programados.js';
import { icono } from '../ui/iconos.js';
import { aEntero } from '../domain/money.js';
import {
  askConfirm,
  botonMini,
  data,
  formatCOP,
  hoyKey,
  saveData,
  showToast,
  uid,
  vacioTexto,
} from './base.js';
import { openEditModal } from './edicion.js';
import { renderAll } from '../app.js';

export const TIPO_CUENTA = {
  Ahorros: 'ahorros',
  Corriente: 'corriente',
  Efectivo: 'efectivo',
  Digital: 'billetera',
};

let accFormShown = false;

const ICONO_CUENTA = { ahorros: 'banco', corriente: 'banco', efectivo: 'efectivo', billetera: 'billetera' };

document.getElementById('accFormToggle').addEventListener('click', () => {
  accFormShown = !accFormShown;
  document.getElementById('accFormFields').classList.toggle('show', accFormShown);
  document.getElementById('accFormToggle').textContent = accFormShown ? '– cancelar' : '+ agregar cuenta';
});

// ---- Cuentas ----
export function accountBalance(acc) {
  return saldoCuenta(acc, data.transactions);
}

export function renderAccounts() {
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
