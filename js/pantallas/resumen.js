/** Inicio: rueda de ahorro, resumen del mes, gráfico de 6 meses y cierre estimado. */
import { cuenta as esVigente, estadisticasMes, textoTasaAhorro } from '../domain/movimientos.js';
import { metaAhorro } from '../domain/salud.js';
import { montar, s as svgEl, h } from '../ui/dom.js';
import { textoDias } from '../domain/fechas.js';
import { comparativoCategorias, proyeccionCierre } from '../domain/analisis.js';
import {
  addMonths,
  conMonto,
  data,
  formatCOP,
  fromKey,
  hoyKey,
  monthLabel,
  monthOf,
  pad,
  saveData,
  vacioTexto,
} from './base.js';
import { investmentMaturity } from './cdt.js';
import { checkAutoReport } from './reportes.js';

// Paleta categórica distinguible con daltonismo y legible en claro y oscuro. Sin verde ni rojo:
// el verde es la marca y los ingresos; el rojo, las alertas.
const CATEGORIA_COLORES = ['#3987E5', '#C98500', '#8A63D2', '#D95926', '#1396A8', '#B8578F'];

export function monthTransactions(monthKey) {
  return data.transactions.filter((t) => monthOf(t.date) === monthKey && esVigente(t));
}

export function monthStats(monthKey) {
  return estadisticasMes(data.transactions, monthKey);
}

// average monthly net savings over completed months with data (excludes current month)
export function avgMonthlyCapacity() {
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

export function renderWheelAndHeader() {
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

export function renderSummary() {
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
