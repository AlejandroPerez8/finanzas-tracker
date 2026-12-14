/** Reportes mensuales y análisis (local o pegado desde Claude). */
import { h, montar } from '../ui/dom.js';
import { metaAhorro } from '../domain/salud.js';
import { patrimonio } from '../domain/presupuesto.js';
import { promptReporte, agregados } from '../services/reportes.js';
import {
  addMonths,
  data,
  formatCOP,
  hoyKey,
  monthLabel,
  monthOf,
  saveData,
  showToast,
  vacioTexto,
} from './base.js';
import { accountBalance } from './cuentas.js';
import { avgMonthlyCapacity, monthStats } from './resumen.js';
import { renderAll } from '../app.js';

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

export function checkAutoReport() {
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

export function renderReports() {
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
