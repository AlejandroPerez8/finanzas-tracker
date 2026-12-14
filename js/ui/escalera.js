/**
 * Simulador de escalera de CDT (Ahorro > Inversiones). El formulario se arma una sola vez: así
 * no se borra lo escrito cuando la app se vuelve a pintar. Solo el resultado cambia al simular.
 */
import { h, montar, campo, entradaMonto, seguro } from './dom.js';
import { simularEscalera, plazosEscalera, MAX_ESCALONES } from '../domain/escalera.js';
import { formatear } from '../domain/money.js';
import { diaBogota } from '../domain/fechas.js';

const INTERVALOS = [1, 2, 3, 6, 12];
const fecha = (dia) =>
  new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${dia}T12:00:00Z`));
const meses = (n) => (n === 1 ? '1 mes' : `${n} meses`);

export function crearEscaleraUI(ctx) {
  const accion = (fn) => seguro(fn, ctx.toast);
  let montado = false;
  let ultimo = null; // { resultado, entidad }
  const tasasEscritas = {}; // plazo → texto, para no perderlas al cambiar escalones o intervalo

  function iniciar() {
    const caja = document.getElementById('vistaEscalera');
    if (!caja || montado) return;
    montado = true;
    const previa = ctx.datos().settings.escalera ?? {};
    Object.assign(tasasEscritas, previa.tasas ?? {});

    const monto = entradaMonto({ id: 'escMonto', placeholder: 'Ej. 10000000' });
    const escalones = h(
      'select',
      { id: 'escEscalones' },
      Array.from({ length: MAX_ESCALONES - 1 }, (_, i) => i + 2).map((n) =>
        h('option', { value: String(n), selected: n === (previa.escalones ?? 4) }, `${n} CDT`),
      ),
    );
    const intervalo = h(
      'select',
      { id: 'escIntervalo' },
      INTERVALOS.map((n) =>
        h('option', { value: String(n), selected: n === (previa.intervalo ?? 3) }, meses(n)),
      ),
    );
    const entidad = h('input', {
      type: 'text',
      id: 'escEntidad',
      placeholder: 'Ej. Banco AV Villas',
      value: previa.entidad ?? '',
    });
    const cajaTasas = h('div', { class: 'formulario', id: 'escTasas' });
    const resultado = h('div', { id: 'escResultado', 'aria-live': 'polite' });

    const pintarTasas = () => {
      const plazos = plazosEscalera(Number(escalones.value), Number(intervalo.value));
      montar(
        cajaTasas,
        h('p', { class: 'nota' }, 'Tasa efectiva anual que te ofrece el banco para cada plazo:'),
        plazos.map((p) => {
          const entrada = h('input', {
            type: 'number',
            inputmode: 'decimal',
            min: '0',
            max: '40',
            step: '0.01',
            placeholder: 'Ej. 9,5',
            value: tasasEscritas[p] ?? '',
            'data-plazo': String(p),
            oninput: (e) => {
              tasasEscritas[p] = e.target.value;
            },
          });
          return campo(`Tasa EA a ${meses(p)} (%)`, entrada);
        }),
      );
    };
    escalones.addEventListener('change', pintarTasas);
    intervalo.addEventListener('change', pintarTasas);
    pintarTasas();

    const simular = accion(async () => {
      const plazos = plazosEscalera(Number(escalones.value), Number(intervalo.value));
      const tasas = Object.fromEntries(
        plazos.map((p) => [p, parseFloat(String(tasasEscritas[p] ?? '').replace(',', '.'))]),
      );
      const r = simularEscalera({
        monto: parseFloat(monto.value),
        escalones: Number(escalones.value),
        intervaloMeses: Number(intervalo.value),
        tasas,
        inicio: diaBogota(),
      });
      ultimo = { resultado: r, entidad: entidad.value.trim() };
      // Se recuerdan las tasas y la forma de la escalera (no el monto) para la próxima vez.
      ctx.datos().settings.escalera = {
        escalones: Number(escalones.value),
        intervalo: Number(intervalo.value),
        entidad: entidad.value.trim(),
        tasas: Object.fromEntries(plazos.map((p) => [p, tasas[p]])),
      };
      await ctx.guardar();
      pintarResultado(resultado);
    });

    montar(
      caja,
      h(
        'p',
        { class: 'desc' },
        'Reparte el dinero en varios CDT que vencen uno cada cierto tiempo: siempre tienes una parte por liberarse pronto, sin dejarlo todo a la tasa más baja.',
      ),
      h(
        'div',
        { class: 'formulario' },
        campo('Monto total (COP)', monto),
        h(
          'div',
          { class: 'weight-input-row' },
          campo('Cuántos CDT', escalones),
          campo('Vence uno cada', intervalo),
        ),
        campo('Entidad (opcional)', entidad),
        cajaTasas,
        h('button', { class: 'btn-accent', id: 'escSimular', onclick: simular }, 'Simular escalera'),
      ),
      resultado,
    );
  }

  function pintarResultado(caja) {
    const { resultado: r, entidad } = ultimo;
    const fila = (f) =>
      h(
        'tr',
        {},
        h('td', {}, fecha(f.vence)),
        h('td', {}, meses(f.plazoMeses)),
        h('td', { class: 'monto' }, formatear(f.monto)),
        h('td', {}, `${String(f.tasaEA).replace('.', ',')} %`),
        h('td', { class: 'monto' }, formatear(f.neto)),
      );
    const registrar = accion(async () => {
      const n = r.filas.length;
      if (
        !(await ctx.preguntar(
          `Se registrarán ${n} CDT por ${formatear(r.total)} con fecha de hoy. Hazlo solo si ya los abriste en el banco.`,
        ))
      )
        return;
      const datos = ctx.datos();
      for (const f of r.filas) {
        datos.investments.push({
          id: ctx.uid('i'),
          entity: `${entidad || 'CDT'} · escalón ${f.escalon}`,
          amount: f.monto,
          rate: f.tasaEA,
          termMonths: f.plazoMeses,
          startDate: diaBogota(),
        });
      }
      await ctx.guardar();
      ctx.renderAll();
      ctx.toast(`${n} CDT registrados`);
    });
    montar(
      caja,
      h(
        'div',
        { class: 'escalera-resultado' },
        h(
          'table',
          { class: 'tabla-escalera' },
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              ['Vence', 'Plazo', 'Inviertes', 'Tasa EA', 'Recibes (neto)'].map((t) =>
                h('th', { scope: 'col' }, t),
              ),
            ),
          ),
          h('tbody', {}, r.filas.map(fila)),
        ),
        h(
          'p',
          { class: 'nota' },
          'Ganancia neta de la escalera: ',
          h('b', { class: 'monto' }, formatear(r.rendimientoNeto)),
          ` (tasa promedio ${String(r.tasaPromedio).replace('.', ',')} % EA, ya con la retención del 4 %).`,
        ),
        h(
          'p',
          { class: 'nota' },
          `Cada ${meses(r.liberaCada)} se libera un CDT. Si no necesitas ese dinero, renuévalo a ${meses(r.plazoRenovacion)}: así la escalera sigue y todos terminan ganando la tasa del plazo largo.`,
        ),
        h(
          'p',
          { class: 'nota' },
          'En un año, todo a la tasa más corta daría ',
          h('b', { class: 'monto' }, formatear(r.referencia.cortoAnual)),
          '; la escalera, ',
          h('b', { class: 'monto' }, formatear(r.referencia.escaleraAnual)),
          '; todo a la más larga, ',
          h('b', { class: 'monto' }, formatear(r.referencia.largoAnual)),
          ' pero sin poder tocarlo hasta el final.',
        ),
        h(
          'p',
          { class: 'nota nota-pequena' },
          'Simulación con las tasas que escribiste; el banco puede cambiarlas o pedir un monto mínimo. No es una recomendación de inversión.',
        ),
        h(
          'button',
          { class: 'btn-ghost boton-ancho', id: 'escRegistrar', onclick: registrar },
          `Ya los abrí: registrar estos ${r.filas.length} CDT`,
        ),
      ),
    );
  }

  return { iniciar };
}
