/** Bolsillos y fuentes de dinero de las metas. */
import { montar, h } from '../ui/dom.js';
import { icono } from '../ui/iconos.js';
import { aEntero } from '../domain/money.js';
import { askConfirm, botonMini, data, formatCOP, saveData, vacioTexto } from './base.js';
import { filaTraslado, investmentTotal, targetBalanceRaw } from './movimientos.js';
import { populatePocketAccountSelect } from './registro.js';
import { casilla, openEditModal } from './edicion.js';
import { renderAll } from '../app.js';

let pocketFormShown = false;

document.getElementById('pocketFormToggle').addEventListener('click', () => {
  pocketFormShown = !pocketFormShown;
  document.getElementById('pocketFormFields').classList.toggle('show', pocketFormShown);
  document.getElementById('pocketFormToggle').textContent = pocketFormShown
    ? '– cancelar'
    : '+ agregar bolsillo';
  if (pocketFormShown) populatePocketAccountSelect();
});

export function pocketBalance(pocket) {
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

export function selectedGoalSources(goal) {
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

export function renderPocketsAndGoalSources() {
  populatePocketAccountSelect();
  renderPockets();
  renderGoalSourceOptions();
}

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
