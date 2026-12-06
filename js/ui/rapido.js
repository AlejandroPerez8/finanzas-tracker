/** Registro rápido: una línea ("almuerzo 18k efectivo"), vista previa y guardar. */

import { h, montar } from './dom.js';
import { formatear } from '../domain/money.js';
import { diaBogota } from '../domain/fechas.js';
import { interpretarRapido } from '../services/rapido.js';
import { registrarDiferida } from '../services/ingesta.js';

export function crearRapidoUI(ctx, recursos) {
  const entrada = h('input', {
    type: 'text',
    id: 'entradaRapida',
    autocomplete: 'off',
    autocapitalize: 'none',
    enterkeyhint: 'done',
    maxlength: '120',
    placeholder: 'almuerzo 18k efectivo',
    'aria-describedby': 'previaRapida',
  });
  const previa = h('p', { class: 'nota previa-rapida', id: 'previaRapida', role: 'status' });
  const guardar = h('button', { class: 'btn-accent', type: 'button', disabled: true }, 'Guardar');
  let actual = null;

  const nombreMedio = (mov) => {
    const d = ctx.datos();
    if (mov.tarjetaId) {
      const t = d.tarjetas.find((x) => x.id === mov.tarjetaId);
      return `tarjeta ${t?.alias || `*${t?.ultimos4 ?? ''}`}`;
    }
    return d.accounts.find((a) => a.id === mov.accountId)?.name ?? '';
  };
  const fechaTexto = (f) => {
    const hoy = diaBogota();
    if (f === hoy) return 'hoy';
    return `${Number(f.slice(8, 10))}/${Number(f.slice(5, 7))}`;
  };

  const interpretar = () => {
    const d = ctx.datos();
    const texto = entrada.value;
    actual = texto.trim()
      ? interpretarRapido(texto, {
          hoy: diaBogota(),
          cuentas: d.accounts,
          tarjetas: d.tarjetas,
          reglas: d.reglas,
          diccionario: recursos.comercios,
        })
      : null;
    guardar.disabled = !actual?.ok;
    previa.classList.toggle('error', !!actual && !actual.ok);
    if (!actual) {
      montar(
        previa,
        'Qué fue, cuánto y (si quieres) con qué y cuándo: "+1,2M nómina", "mercado 250 mil tc 3 cuotas".',
      );
      return;
    }
    if (!actual.ok) {
      montar(previa, actual.error);
      return;
    }
    const m = actual.mov;
    montar(
      previa,
      h('b', {}, m.type === 'income' ? 'Ingreso ' : 'Gasto '),
      h('span', { class: 'monto' }, formatear(m.amount)),
      ` · ${m.comercio || 'sin descripción'} · ${m.category} · ${nombreMedio(m)} · ${fechaTexto(m.date)}`,
      actual.nCuotas > 1 ? ` · ${actual.nCuotas} cuotas` : '',
    );
  };

  const confirmar = async () => {
    interpretar();
    if (!actual?.ok) return;
    const d = ctx.datos();
    const mov = { ...actual.mov, id: ctx.uid('t') };
    d.transactions.push(mov);
    if (actual.nCuotas > 1) registrarDiferida(d, mov, () => ctx.uid('d'));
    try {
      await ctx.guardar();
    } catch (err) {
      d.transactions = d.transactions.filter((t) => t.id !== mov.id);
      ctx.toast(err.message);
      return;
    }
    ctx.toast(
      `Guardado: ${mov.comercio || (mov.type === 'income' ? 'ingreso' : 'gasto')}${d.settings.discreto ? '' : ` (${formatear(mov.amount)})`}`,
    );
    entrada.value = '';
    interpretar();
    ctx.renderAll();
  };

  entrada.addEventListener('input', interpretar);
  entrada.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmar();
  });
  guardar.addEventListener('click', confirmar);

  function render() {
    if (document.getElementById('entradaRapida')) return;
    montar(
      'seccionRapido',
      h(
        'div',
        { class: 'section-head' },
        h('h2', {}, 'Registro rápido'),
        h('span', { class: 'tag' }, 'en una línea'),
      ),
      h(
        'div',
        { class: 'card' },
        h(
          'label',
          { class: 'campo', for: 'entradaRapida' },
          h('span', { class: 'campo-etiqueta' }, 'Qué fue y cuánto'),
          entrada,
        ),
        previa,
        guardar,
      ),
    );
    interpretar();
  }

  /** Lleva al registro rápido con el teclado abierto (botón + y atajo del ícono). */
  function abrir() {
    // Desde el atajo del ícono se llama antes del primer dibujo de la app.
    render();
    document.getElementById('seccionRapido').scrollIntoView({ block: 'start' });
    entrada.focus();
  }

  return { render, abrir };
}
