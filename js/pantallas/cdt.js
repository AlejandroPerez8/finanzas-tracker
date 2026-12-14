/** CDT e inversiones con proyección neta al vencimiento. */
import { proyeccionCdt } from '../domain/deudas.js';
import { montar, h } from '../ui/dom.js';
import { aEntero } from '../domain/money.js';
import {
  askConfirm,
  botonMini,
  data,
  formatCOP,
  fromKey,
  hoyKey,
  saveData,
  showToast,
  toKey,
  vacioTexto,
} from './base.js';
import { filaTraslado, investmentExtra } from './movimientos.js';
import { openEditModal } from './edicion.js';
import { renderAll } from '../app.js';

let invFormShown = false;

document.getElementById('invFormToggle').addEventListener('click', () => {
  invFormShown = !invFormShown;
  document.getElementById('invFormFields').classList.toggle('show', invFormShown);
  document.getElementById('invFormToggle').textContent = invFormShown ? '– cancelar' : '+ nuevo CDT';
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

export function investmentMaturity(inv) {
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

export function renderInvestments() {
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
