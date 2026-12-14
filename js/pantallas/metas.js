/** Metas de ahorro con plan mensual. */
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
  vacioTexto,
} from './base.js';
import { filaTraslado, goalOwnFunds, investmentTotal } from './movimientos.js';
import { openEditModal } from './edicion.js';
import { avgMonthlyCapacity } from './resumen.js';
import { pocketBalance, selectedGoalSources } from './bolsillos.js';
import { renderAll } from '../app.js';

let goalFormShown = false;

document.getElementById('goalFormToggle').addEventListener('click', () => {
  goalFormShown = !goalFormShown;
  document.getElementById('goalFormFields').classList.toggle('show', goalFormShown);
  document.getElementById('goalFormToggle').textContent = goalFormShown ? '– cancelar' : '+ nueva meta';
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

export function renderGoals() {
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
