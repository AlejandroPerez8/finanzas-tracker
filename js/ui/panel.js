/** Inicio (hoy, salud, patrimonio), presupuesto, exportes, seguridad, diagnóstico y guía inicial. */

import { leerFallosPin, guardarFallosPin, esperaPin } from '../services/freno_pin.js';
import { h, s, montar, monto, campo, entradaMonto, selector, vacio, encabezado, seguro } from './dom.js';
import { aEntero, formatear } from '../domain/money.js';
import { diaBogota, ultimoDiaMes, textoDias, contar, diasEntre } from '../domain/fechas.js';
import {
  patrimonio,
  avancePresupuestos,
  detectarRecurrentes,
  efectivoDelMes,
} from '../domain/presupuesto.js';
import { estadisticasMes, textoTasaAhorro } from '../domain/movimientos.js';
import { indicadoresSalud, ritmoDelMes, puntajeSalud, metaAhorro } from '../domain/salud.js';
import { proximosCompromisos, patrimonioHistorico } from '../domain/analisis.js';
import { saldoTarjeta, utilizacion, alertasTarjeta, cicloVigente } from '../domain/tarjetas.js';
import { tablasPowerBi, archivosCsv } from '../services/exportacion.js';
import {
  tamanoDatos,
  cifradoActivo,
  activarCifrado,
  desactivarCifrado,
  agregarHuellaCifrado,
  quitarHuellaCifrado,
  huellaEnCifrado,
} from '../db.js';
import { aBase64, deBase64 } from '../services/backup.js';
import {
  biometriaDisponible,
  activarBiometria,
  desbloquearConBiometria,
  nombreBiometria,
  avisoBiometria,
  secretoDeHuella,
  nuevaSalPrf,
  llaveAntigua,
  pedirAlAbrir,
} from '../services/biometria.js';
import { VERSION_ACTUAL } from '../services/migraciones.js';
import { avisoCaptura } from '../services/sync.js';
import { CATEGORIAS_GASTO, normalizarComercio } from '../domain/categorias.js';
import {
  crearProgramado,
  proximoProgramado,
  aplicarProgramados,
  alternarProgramado,
} from '../domain/programados.js';

export const VERSION_APP = '6.5.1';
// PBKDF2-SHA256: 600.000 iteraciones (OWASP 2023). Los PIN creados antes de 6.2 usan 200.000 y se
// rehacen con la cifra nueva la próxima vez que se escriben bien.
const ITERACIONES_PIN = 600000;
const ITERACIONES_PIN_LEGADO = 200000;
// Para cifrar se exige una copia de las últimas 24 h: sin PIN, es lo único que recupera los datos.
const HORAS_COPIA_CIFRAR = 24;

/**
 * Agrega la huella como llave de los datos cifrados (PRF). Si la llave registrada no entrega el
 * secreto (creada antes de 6.5), se registra una nueva con PRF y se prueba otra vez.
 * Devuelve true si quedó vinculada; false si este celular no lo permite.
 */
async function vincularHuella(datos) {
  const intentar = async (llave) => {
    const salPrf = nuevaSalPrf();
    const secreto = await secretoDeHuella(llave, salPrf);
    await agregarHuellaCifrado(datos, secreto, { id: llave.id, transportes: llave.transportes, salPrf });
    return true;
  };
  try {
    return await intentar(datos.settings.biometria);
  } catch (err) {
    if (err?.name === 'NotAllowedError' || datos.settings.biometria?.prf) return false;
  }
  const nueva = await activarBiometria().catch(() => null);
  if (!nueva?.prf) return false;
  datos.settings.biometria = nueva;
  return intentar(nueva).catch(() => false);
}
export { esperaPin } from '../services/freno_pin.js';

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
// Colores de la composición del patrimonio (distintos entre sí también para daltonismo).
const COLOR_ACTIVO = { cuentas: '#199E70', bolsillos: '#3987E5', metas: '#C98500', inversiones: '#8A63D2' };

async function hashPin(pin, salBase64, iteraciones = ITERACIONES_PIN) {
  const sal = salBase64 ? deBase64(salBase64) : crypto.getRandomValues(new Uint8Array(16));
  const clave = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: sal, iterations: iteraciones, hash: 'SHA-256' },
    clave,
    256,
  );
  return { hash: aBase64(bits), sal: aBase64(sal), iteraciones };
}

/** Anillo de avance (0 a 100) dibujado en SVG; el número va encima como texto normal. */
function anillo(porcentaje, tamano = 76, grosor = 8) {
  const radio = (tamano - grosor) / 2;
  const largo = 2 * Math.PI * radio;
  const centro = tamano / 2;
  const comun = { cx: centro, cy: centro, r: radio, fill: 'none', 'stroke-width': grosor };
  return s(
    'svg',
    { viewBox: `0 0 ${tamano} ${tamano}`, width: tamano, height: tamano, 'aria-hidden': 'true' },
    s('circle', { ...comun, class: 'pista' }),
    s('circle', {
      ...comun,
      class: 'avance',
      'stroke-linecap': 'round',
      'stroke-dasharray': largo.toFixed(1),
      'stroke-dashoffset': (largo * (1 - Math.max(0, Math.min(100, porcentaje)) / 100)).toFixed(1),
      transform: `rotate(-90 ${centro} ${centro})`,
    }),
  );
}

/** Línea de tendencia mínima: sin ejes, solo la forma. Las cifras exactas van en el texto. */
function chispa(valores) {
  const ancho = 300;
  const alto = 56;
  const min = Math.min(...valores);
  const rango = Math.max(...valores) - min || 1;
  const x = (i) => 4 + (i / (valores.length - 1)) * (ancho - 8);
  const y = (v) => 6 + (1 - (v - min) / rango) * (alto - 14);
  const puntos = valores.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const ultimo = valores.length - 1;
  return s(
    'svg',
    { class: 'chispa', viewBox: `0 0 ${ancho} ${alto}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    s('polygon', { class: 'area', points: `4,${alto} ${puntos.join(' ')} ${ancho - 4},${alto}` }),
    s('polyline', { class: 'linea', points: puntos.join(' '), 'vector-effect': 'non-scaling-stroke' }),
    s('circle', { class: 'punto', cx: x(ultimo).toFixed(1), cy: y(valores[ultimo]).toFixed(1), r: 3.5 }),
  );
}

export function crearPanelUI(ctx, ingesta) {
  const accion = (fn) => seguro(fn, ctx.toast);
  const hoy = () => diaBogota();
  const BIO = nombreBiometria();
  let hayBiometria = false;
  biometriaDisponible().then((si) => {
    hayBiometria = si;
    if (si) renderAjustes();
  });

  /** Lo que importa hoy: cuánto puedes gastar, avisos y qué pagos vienen. */
  function renderHoy() {
    const datos = ctx.datos();
    const dia = hoy();
    const mes = dia.slice(0, 7);
    const ritmo = ritmoDelMes(datos, dia);
    const meta = metaAhorro(datos);
    const efectivo = efectivoDelMes(datos, mes);
    const tarjetas = datos.tarjetas.filter((t) => t.estado !== 'cerrada');
    const urgentes = tarjetas
      .flatMap((t) =>
        alertasTarjeta(t, saldoTarjeta(t, datos.transactions), {
          hoy: dia,
          cicloActual: cicloVigente(datos.ciclos, t.id, dia),
        }),
      )
      .filter((a) => a.nivel !== 'info');
    const porRevisar = ingesta.contarPendientes();
    const scriptCaido = avisoCaptura(datos.settings);
    const compromisos = proximosCompromisos(datos, dia, 30).slice(0, 6);
    const avanceMes = Math.round((Number(dia.slice(8, 10)) / ultimoDiaMes(mes)) * 100);

    const tarjetaHoy =
      ritmo.base || efectivo.sinRastrear > 0 || urgentes.length || porRevisar || scriptCaido
        ? h(
            'div',
            { class: 'card' },
            ritmo.base
              ? h(
                  'div',
                  { class: 'ritmo' },
                  h('small', {}, 'Puedes gastar hoy'),
                  h('b', { class: `monto ${ritmo.porDia > 0 ? '' : 'negativo'}` }, formatear(ritmo.porDia)),
                  h(
                    'p',
                    { class: 'nota' },
                    ritmo.disponible > 0
                      ? `Te quedan ${formatear(ritmo.disponible)} ${ritmo.base === 'presupuesto' ? 'de tus presupuestos' : `para cerrar el mes ahorrando el ${meta} %`} y ${contar(ritmo.dias, 'día')}.`
                      : ritmo.base === 'presupuesto'
                        ? `Ya usaste todos tus presupuestos (${formatear(-ritmo.disponible)} de más). Lo que gastes ahora sale del ahorro.`
                        : `Ya gastaste ${formatear(-ritmo.disponible)} más de lo que permite ahorrar el ${meta} % este mes.`,
                  ),
                  ritmo.comprometido > 0
                    ? h(
                        'p',
                        { class: 'nota', id: 'notaComprometido' },
                        'Ya descuenta ',
                        monto(ritmo.comprometido),
                        ' de cobros fijos que faltan este mes (arriendo, suscripciones).',
                      )
                    : null,
                  h(
                    'div',
                    {
                      class: 'mes-avance',
                      role: 'progressbar',
                      'aria-valuemin': '0',
                      'aria-valuemax': '100',
                      'aria-valuenow': String(avanceMes),
                      'aria-label': `Ha pasado el ${avanceMes} % del mes`,
                    },
                    h('span', { style: { width: `${avanceMes}%` } }),
                  ),
                )
              : null,
            efectivo.sinRastrear > 0
              ? h(
                  'div',
                  { class: 'chip chip-aviso' },
                  `Retiraste ${formatear(efectivo.retirado)} en efectivo este mes y registraste ${formatear(efectivo.gastado)} en gastos con él. ` +
                    `${formatear(efectivo.sinRastrear)} sin rastrear: mientras no los anotes, tu tasa de ahorro se ve mejor de lo que es.`,
                )
              : null,
            scriptCaido
              ? h('div', { class: 'chip chip-urgente', id: 'avisoScriptCaido' }, scriptCaido)
              : null,
            urgentes.map((a) =>
              h('div', { class: `chip ${a.nivel === 'urgente' ? 'chip-urgente' : 'chip-aviso'}` }, a.mensaje),
            ),
            porRevisar
              ? h(
                  'button',
                  {
                    class: 'btn-ghost boton-ancho margen-arriba-chico',
                    onclick: () => document.dispatchEvent(new CustomEvent('ir-a', { detail: 'movimientos' })),
                  },
                  `${contar(porRevisar, 'movimiento')} por revisar`,
                )
              : null,
          )
        : null;

    const contenedor = montar(
      'vistaHoy',
      tarjetaHoy,
      compromisos.length ? encabezado('Próximos pagos', '30 días') : null,
      compromisos.length
        ? h(
            'div',
            { class: 'card' },
            compromisos.map((c) =>
              h(
                'div',
                { class: `compromiso${c.dias != null && c.dias < 0 ? ' vencido' : ''}` },
                h(
                  'div',
                  { class: 'compromiso-fecha', 'aria-hidden': 'true' },
                  h('b', {}, c.fecha ? String(Number(c.fecha.slice(8, 10))) : '·'),
                  c.fecha ? MESES_CORTOS[Number(c.fecha.slice(5, 7)) - 1] : 'mes',
                ),
                h(
                  'div',
                  {},
                  h('div', { class: 'compromiso-titulo' }, c.titulo),
                  h('div', { class: 'compromiso-detalle' }, `${c.detalle} · ${textoDias(c.dias)}`),
                ),
                h(
                  'span',
                  { class: `monto${c.entra ? ' entra' : ''}` },
                  `${c.entra ? '+' : ''}${formatear(c.monto)}`,
                ),
              ),
            ),
          )
        : null,
    );
    contenedor.hidden = !tarjetaHoy && !compromisos.length;
  }

  function renderPanel() {
    const datos = ctx.datos();
    const p = patrimonio(datos);
    const mes = hoy().slice(0, 7);
    const st = estadisticasMes(datos.transactions, mes);
    const tarjetas = datos.tarjetas.filter((t) => t.estado !== 'cerrada');
    const cupo = tarjetas.reduce((a, t) => a + aEntero(t.cupoTotal), 0);
    const usado = tarjetas.reduce((a, t) => a + Math.max(0, saldoTarjeta(t, datos.transactions)), 0);
    const uso = utilizacion({ cupoTotal: cupo }, usado);
    const kpi = (valor, etiqueta, esMonto = true) =>
      h(
        'div',
        { class: 'kpi' },
        h('div', { class: `kpi-valor${esMonto ? ' monto' : ''}` }, valor),
        h('div', { class: 'kpi-etiqueta' }, etiqueta),
      );
    const salud = indicadoresSalud(datos, mes);
    const nota = puntajeSalud(salud);
    // Los indicadores sin historia se resumen en una línea en vez de repetir el mismo aviso.
    const faltan = salud.filter((i) => i.estado === 'sin_datos').map((i) => i.titulo.toLowerCase());
    const etiquetaEstado = { ok: 'Bien', alerta: 'Atención', mal: 'Actúa', sin_datos: 'Sin datos' };
    const claseNota = { Sólida: 'solida', Estable: 'estable', Frágil: 'fragil' };

    const historia = patrimonioHistorico(datos, mes, 6);
    const previo = historia.length >= 2 ? historia[historia.length - 2] : null;
    const cambio = previo ? p.neto - previo.neto : null;
    const partes = [
      ['cuentas', 'Cuentas y efectivo'],
      ['bolsillos', 'Bolsillos'],
      ['metas', 'Metas'],
      ['inversiones', 'CDT'],
    ].filter(([k]) => p.desglose[k] > 0);
    const pasivo = (nombre, valor) =>
      valor > 0
        ? h(
            'div',
            { class: 'desglose-fila pasivo' },
            h('span', {}, nombre),
            h('span', { class: 'monto' }, `−${formatear(valor)}`),
          )
        : null;

    montar(
      'vistaPanel',
      encabezado('Salud financiera', 'qué hacer'),
      h(
        'div',
        { class: 'card' },
        nota
          ? h(
              'div',
              { class: 'salud-cabecera' },
              h(
                'div',
                { class: `salud-anillo ${claseNota[nota.etiqueta]}` },
                anillo(nota.puntaje),
                h('b', {}, String(nota.puntaje)),
              ),
              h(
                'div',
                { class: 'salud-resumen' },
                h('b', {}, nota.etiqueta),
                h(
                  'span',
                  { class: 'nota' },
                  `Puntaje de 0 a 100 con ${nota.evaluados} ${nota.evaluados === 1 ? 'indicador' : 'indicadores'}. Abajo, qué mueve cada uno.`,
                ),
              ),
            )
          : null,
        faltan.length
          ? h(
              'p',
              { class: 'nota' },
              `Con al menos un mes completo de ingresos y gastos verás también: ${faltan.join(' y ')}.`,
            )
          : null,
        salud
          .filter((i) => i.estado !== 'sin_datos')
          .map((i) =>
            h(
              'div',
              { class: `salud-item salud-${i.estado}` },
              h(
                'div',
                { class: 'fila-simple' },
                h('b', {}, i.titulo),
                h('span', { class: 'salud-valor' }, i.valor),
                h('span', { class: `salud-estado salud-${i.estado}` }, etiquetaEstado[i.estado]),
              ),
              h('div', { class: 'nota' }, `Meta: ${i.meta}`),
              h('p', { class: 'salud-consejo' }, i.consejo),
            ),
          ),
      ),
      encabezado('Patrimonio', 'tienes − debes'),
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'patrimonio-neto' },
          h('small', {}, 'Patrimonio neto'),
          h('b', { class: 'monto' }, formatear(p.neto)),
        ),
        cambio != null
          ? h(
              'div',
              { class: `patrimonio-cambio ${cambio > 0 ? 'sube' : cambio < 0 ? 'baja' : ''}` },
              `${cambio >= 0 ? '+' : '−'}${formatear(Math.abs(cambio))} frente al cierre de ${MESES_CORTOS[Number(previo.mes.slice(5, 7)) - 1]}`,
            )
          : null,
        historia.length >= 2 ? chispa(historia.map((x) => x.neto)) : null,
        partes.length
          ? h(
              'div',
              { class: 'composicion', role: 'img', 'aria-label': 'Composición de tus activos' },
              partes.map(([k]) =>
                h('span', {
                  style: {
                    background: COLOR_ACTIVO[k],
                    'flex-grow': String(p.desglose[k]),
                    'flex-basis': '0',
                  },
                }),
              ),
            )
          : null,
        partes.map(([k, nombre]) =>
          h(
            'div',
            { class: 'desglose-fila' },
            h('span', {}, h('span', { class: 'cat-dot', style: { background: COLOR_ACTIVO[k] } }), nombre),
            monto(p.desglose[k]),
          ),
        ),
        pasivo('Tarjetas de crédito', p.desglose.tarjetas),
        pasivo('Otras deudas', p.desglose.otrasDeudas),
        h(
          'div',
          { class: 'panel-kpis' },
          kpi(formatear(p.activos), 'Activos'),
          kpi(formatear(p.pasivos), 'Pasivos'),
          kpi(formatear(st.balance), 'Flujo del mes'),
          kpi(textoTasaAhorro(st), 'Ahorro del mes', false),
          cupo ? kpi(`${uso.porcentaje} %`, 'Uso de tarjetas', false) : null,
        ),
      ),
    );
  }

  function renderPresupuesto() {
    const datos = ctx.datos();
    const mes = hoy().slice(0, 7);
    const avance = avancePresupuestos(datos.presupuestos, datos.transactions, mes);
    const recurrentes = detectarRecurrentes(datos.transactions, mes);
    const categoria = h('input', {
      type: 'text',
      list: 'expenseCategoryList',
      placeholder: CATEGORIAS_GASTO[0],
    });
    const limite = entradaMonto({ placeholder: 'Límite mensual' });
    const agregar = accion(async () => {
      const cat = categoria.value.trim();
      if (!cat || aEntero(limite.value) <= 0) throw new Error('Escribe categoría y límite');
      datos.presupuestos = [
        ...datos.presupuestos.filter((x) => x.categoria !== cat),
        { categoria: cat, limite: aEntero(limite.value) },
      ];
      await ctx.guardar();
      ctx.renderAll();
    });
    const clase = { ok: 'verde', alerta: 'ambar', excedido: 'rojo' };
    const texto = { ok: '', alerta: 'Llegaste al 80 %. ', excedido: 'Superaste el límite. ' };
    const prog = seccionProgramados(datos);
    montar(
      'vistaPresupuesto',
      encabezado('Presupuesto', 'mes actual'),
      h(
        'div',
        { class: 'card' },
        avance.length
          ? avance.map((a) =>
              h(
                'div',
                { class: 'presupuesto' },
                h(
                  'div',
                  { class: 'fila-simple' },
                  h('b', {}, a.categoria),
                  h(
                    'button',
                    {
                      class: 'quitar',
                      'aria-label': `Quitar presupuesto de ${a.categoria}`,
                      onclick: accion(async () => {
                        datos.presupuestos = datos.presupuestos.filter((x) => x.categoria !== a.categoria);
                        await ctx.guardar();
                        ctx.renderAll();
                      }),
                    },
                    '✕',
                  ),
                ),
                h(
                  'div',
                  {
                    class: 'barra-uso',
                    role: 'progressbar',
                    'aria-valuenow': String(Math.min(100, a.porcentaje)),
                    'aria-valuemin': '0',
                    'aria-valuemax': '100',
                    'aria-label': `${a.categoria}: ${a.porcentaje} %`,
                  },
                  h('div', {
                    class: `barra-uso-relleno ${clase[a.nivel]}`,
                    style: { width: `${Math.min(100, a.porcentaje)}%` },
                  }),
                ),
                // Monto debajo de la barra: en 320 px nombre, montos y botón no caben en una sola fila.
                h(
                  'p',
                  { class: 'nota presupuesto-cifras' },
                  h('span', { class: 'monto' }, `${formatear(a.gastado)} de ${formatear(a.limite)}`),
                  ` · ${texto[a.nivel]}${a.porcentaje} %`,
                ),
              ),
            )
          : vacio('Sin presupuestos', 'Define un límite por categoría y la app te avisa al 80 % y al 100 %.'),
        h(
          'details',
          { class: 'detalle' },
          h('summary', {}, 'Agregar presupuesto'),
          h(
            'div',
            { class: 'formulario' },
            campo('Categoría', categoria),
            campo('Límite mensual', limite),
            h('button', { class: 'btn-accent', onclick: agregar }, 'Guardar'),
          ),
        ),
      ),
      encabezado('Recurrentes', 'suscripciones'),
      h(
        'div',
        { class: 'card' },
        recurrentes.length
          ? recurrentes.map((r) =>
              h(
                'div',
                { class: 'fila-simple' },
                h(
                  'div',
                  {},
                  h('b', {}, r.comercio),
                  h('div', { class: 'nota' }, `Hacia el día ${r.dia} · ${formatear(r.costoAnual)} al año`),
                  prog.yaProgramado(r.comercio)
                    ? h('div', { class: 'nota' }, 'Programado')
                    : h(
                        'button',
                        {
                          class: 'btn-mini',
                          'aria-label': `Programar ${r.comercio}`,
                          onclick: () => prog.prellenar(r),
                        },
                        'Programar',
                      ),
                ),
                monto(r.monto),
              ),
            )
          : vacio('Aún sin detectar', 'Aparecen cuando un comercio cobra algo parecido 3 meses seguidos.'),
        recurrentes.length
          ? h(
              'p',
              { class: 'nota con-cifras' },
              `En total, ${formatear(recurrentes.reduce((t, r) => t + r.monto, 0))} al mes en cobros fijos (${formatear(recurrentes.reduce((t, r) => t + r.costoAnual, 0))} al año).`,
            )
          : null,
      ),
      prog.nodos,
    );
  }

  /**
   * Programados: cobros o ingresos que no avisan por correo (arriendo, débitos automáticos,
   * suscripciones en tarjeta). Se registran solos cuando llega su día.
   */
  function seccionProgramados(datos) {
    datos.programados ??= [];
    const dia = hoy();
    const medios = [
      ...datos.accounts.map((a) => [`a:${a.id}`, a.name]),
      ...datos.tarjetas
        .filter((t) => t.estado !== 'cerrada')
        .map((t) => [`t:${t.id}`, `Tarjeta ${t.alias || `*${t.ultimos4 ?? ''}`}`]),
    ];
    const nombre = h('input', { type: 'text', placeholder: 'Arriendo, Netflix, sueldo…', maxlength: '60' });
    const tipo = selector(
      [
        ['expense', 'Gasto'],
        ['income', 'Ingreso'],
      ],
      'expense',
    );
    const valor = entradaMonto({ placeholder: 'Monto' });
    const categoria = h('input', { type: 'text', list: 'expenseCategoryList', placeholder: 'Categoría' });
    tipo.addEventListener('change', () => {
      categoria.setAttribute('list', tipo.value === 'income' ? 'incomeCategoryList' : 'expenseCategoryList');
    });
    const medio = selector(medios, medios[0]?.[0] ?? '');
    const diaMes = h('input', {
      type: 'number',
      inputmode: 'numeric',
      min: '1',
      max: '31',
      placeholder: '1 a 31',
    });
    const formulario = h(
      'details',
      { class: 'detalle', id: 'formProgramado' },
      h('summary', {}, 'Agregar programado'),
      h(
        'div',
        { class: 'formulario' },
        campo('Nombre', nombre),
        campo('Tipo', tipo),
        campo('Monto', valor),
        campo('Categoría', categoria),
        campo('Cuenta o tarjeta', medio),
        campo('Día del mes', diaMes),
        h(
          'p',
          { class: 'nota' },
          'Se registra solo ese día. Si el banco también envía el correo, se une con este y no se cuenta doble.',
        ),
        h(
          'button',
          {
            class: 'btn-accent',
            onclick: accion(async () => {
              if (!medios.length) throw new Error('Primero agrega una cuenta en Ahorro');
              const [clase, id] = medio.value.split(':');
              const nuevo = crearProgramado({
                id: ctx.uid('pr'),
                nombre: nombre.value,
                tipo: tipo.value,
                monto: valor.value,
                categoria: categoria.value,
                accountId: clase === 'a' ? id : null,
                tarjetaId: clase === 't' ? id : null,
                dia: diaMes.value,
                hoy: dia,
              });
              datos.programados.push(nuevo);
              const creados = aplicarProgramados(datos, dia, () => ctx.uid('t'));
              await ctx.guardar();
              ctx.toast(
                creados.length
                  ? `${nuevo.nombre}: registrado hoy`
                  : `${nuevo.nombre}: se registrará el ${proximoProgramado(nuevo, dia)}`,
              );
              ctx.renderAll();
            }),
          },
          'Guardar programado',
        ),
      ),
    );
    const prellenar = (r) => {
      nombre.value = r.comercio;
      tipo.value = 'expense';
      valor.value = String(r.monto);
      diaMes.value = String(r.dia);
      formulario.open = true;
      formulario.scrollIntoView({ block: 'center' });
      nombre.focus();
    };
    const yaProgramado = (comercio) =>
      datos.programados.some((p) => normalizarComercio(p.nombre) === normalizarComercio(comercio));
    const nombreMedio = (p) => {
      const m = medios.find(([v]) => v === (p.tarjetaId ? `t:${p.tarjetaId}` : `a:${p.accountId}`));
      return m ? m[1] : 'cuenta eliminada';
    };
    const nodos = [
      encabezado('Programados', 'sin correo'),
      h(
        'div',
        { class: 'card', id: 'listaProgramados' },
        datos.programados.length
          ? datos.programados.map((p) => {
              const proximo = proximoProgramado(p, dia);
              return h(
                'div',
                { class: 'fila-simple programado' },
                h(
                  'div',
                  {},
                  h('b', {}, p.nombre),
                  h(
                    'div',
                    { class: 'nota' },
                    `${p.tipo === 'income' ? 'Ingreso' : 'Gasto'} · día ${p.dia} · ${nombreMedio(p)}`,
                  ),
                  h(
                    'div',
                    { class: 'nota' },
                    proximo ? `Próximo: ${proximo} (${textoDias(diasEntre(dia, proximo))})` : 'En pausa',
                  ),
                  h(
                    'div',
                    { class: 'fila-acciones' },
                    h(
                      'button',
                      {
                        class: 'btn-mini',
                        onclick: accion(async () => {
                          alternarProgramado(p, dia);
                          await ctx.guardar();
                          ctx.renderAll();
                        }),
                      },
                      p.activo ? 'Pausar' : 'Reanudar',
                    ),
                    h(
                      'button',
                      {
                        class: 'btn-mini peligro',
                        onclick: accion(async () => {
                          if (!(await ctx.preguntar(`¿Quitar "${p.nombre}"? Lo ya registrado se conserva.`)))
                            return;
                          datos.programados = datos.programados.filter((x) => x.id !== p.id);
                          await ctx.guardar();
                          ctx.renderAll();
                        }),
                      },
                      'Quitar',
                    ),
                  ),
                ),
                h('span', { class: 'monto' }, formatear(p.tipo === 'income' ? p.monto : -p.monto)),
              );
            })
          : vacio(
              'Nada programado',
              'Para lo que no avisa por correo: arriendo, débitos automáticos, suscripciones en la tarjeta o tu sueldo.',
            ),
        formulario,
      ),
    ];
    return { nodos, prellenar, yaProgramado };
  }

  function renderAjustes() {
    const datos = ctx.datos();
    const discreto = h('input', {
      type: 'checkbox',
      role: 'switch',
      checked: !!datos.settings.discreto,
      onchange: accion(async (e) => {
        datos.settings.discreto = e.target.checked;
        document.body.classList.toggle('discreto', e.target.checked);
        await ctx.guardar();
      }),
    });
    const pin = h('input', {
      type: 'password',
      inputmode: 'numeric',
      maxlength: '8',
      autocomplete: 'new-password',
      placeholder: '4 a 8 dígitos',
    });
    const guardarPin = accion(async () => {
      if (!/^\d{4,8}$/.test(pin.value)) throw new Error('El PIN debe tener de 4 a 8 dígitos');
      const { hash, sal, iteraciones } = await hashPin(pin.value);
      Object.assign(datos.settings, { pinHash: hash, pinSal: sal, pinIteraciones: iteraciones });
      await ctx.guardar();
      ctx.toast('PIN activado');
      ctx.renderAll();
    });
    const quitarPin = accion(async () => {
      if (
        !(await ctx.preguntar(
          [
            '¿Quitar el PIN?',
            datos.settings.biometria ? `También se apagará ${BIO}.` : '',
            cifradoActivo() ? 'Tus datos dejarán de estar cifrados en este celular.' : '',
          ]
            .filter(Boolean)
            .join(' '),
        ))
      )
        return;
      // Sin PIN no hay con qué abrir los datos cifrados: primero se guardan sin cifrar.
      if (cifradoActivo()) await desactivarCifrado(datos);
      delete datos.settings.pinHash;
      delete datos.settings.pinSal;
      delete datos.settings.pinIteraciones;
      delete datos.settings.biometria;
      await ctx.guardar();
      ctx.renderAll();
    });
    const activarBio = accion(async () => {
      try {
        datos.settings.biometria = await activarBiometria();
      } catch (err) {
        if (err?.name === 'NotAllowedError') throw new Error(`Se canceló la activación de ${BIO}`);
        throw new Error(`No se pudo activar ${BIO}: ${err.message}`);
      }
      await ctx.guardar();
      if (cifradoActivo()) {
        const ok = await vincularHuella(datos).catch(() => false);
        ctx.toast(
          ok
            ? `${BIO} activada: abre la app y tus datos cifrados`
            : `${BIO} activada para volver a la app; al abrirla se pedirá el PIN`,
        );
      } else ctx.toast(`${BIO} activado: la próxima vez entras con ${BIO}`);
      ctx.renderAll();
    });
    const quitarBio = accion(async () => {
      delete datos.settings.biometria;
      await quitarHuellaCifrado(datos);
      await ctx.guardar();
      ctx.toast(`${BIO} desactivado; se sigue pidiendo el PIN`);
      ctx.renderAll();
    });
    /* ---------- Cifrado de los datos en este celular (6.5) ---------- */
    const pinCifrar = h('input', {
      type: 'password',
      inputmode: 'numeric',
      maxlength: '8',
      autocomplete: 'off',
      placeholder: 'Tu PIN',
      id: 'pinCifrar',
      'aria-label': 'Escribe tu PIN para cifrar',
    });
    const copiaReciente = () =>
      Date.now() - Date.parse(datos.settings.ultimaCopia ?? '') < HORAS_COPIA_CIFRAR * 3600_000;
    const cifrar = accion(async () => {
      if (!copiaReciente())
        throw new Error(
          'Primero haz una copia (Copias › "Copiar ahora" o "Descargar copia"). Si olvidas el PIN, esa copia es la única forma de recuperar tus datos.',
        );
      const { pinHash, pinSal, pinIteraciones } = datos.settings;
      const { hash } = await hashPin(pinCifrar.value, pinSal, pinIteraciones ?? ITERACIONES_PIN_LEGADO);
      if (hash !== pinHash) throw new Error('Ese no es tu PIN');
      // Si el guardado está bloqueado (datos que no se pudieron abrir) esto lanza y no se cifra nada.
      await ctx.guardar();
      await activarCifrado(datos, pinCifrar.value);
      pinCifrar.value = '';
      let conHuella = false;
      if (datos.settings.biometria) conHuella = await vincularHuella(datos).catch(() => false);
      ctx.toast(
        datos.settings.biometria && !conHuella
          ? `Datos cifrados. Este celular no permite abrirlos con ${BIO}: al abrir la app se pedirá el PIN.`
          : 'Datos cifrados en este celular',
      );
      ctx.renderAll();
    });
    const descifrar = accion(async () => {
      if (
        !(await ctx.preguntar('¿Dejar de cifrar? Tus datos quedarán guardados sin cifrar en este celular.'))
      )
        return;
      await desactivarCifrado(datos);
      ctx.toast('Los datos ya no están cifrados');
      ctx.renderAll();
    });
    const reintentarHuella = accion(async () => {
      if (!(await vincularHuella(datos)))
        throw new Error(`Este celular no permite abrir los datos con ${BIO}`);
      ctx.toast(`Listo: ${BIO} abre tus datos cifrados`);
      ctx.renderAll();
    });
    const filaCifrado = !datos.settings.pinHash
      ? h('p', { class: 'nota' }, 'Activa un PIN para poder cifrar los datos de este celular.')
      : cifradoActivo()
        ? h(
            'div',
            { class: 'formulario', id: 'vistaCifrado' },
            h(
              'p',
              { class: 'nota' },
              huellaEnCifrado()
                ? `🔒 Datos cifrados en este celular. Se abren con tu PIN o ${BIO}.`
                : '🔒 Datos cifrados en este celular. Se abren con tu PIN.',
            ),
            datos.settings.biometria && !huellaEnCifrado()
              ? h('button', { class: 'btn-ghost', onclick: reintentarHuella }, `Abrir los datos con ${BIO}`)
              : null,
            h('button', { class: 'btn-ghost', id: 'descifrarDatos', onclick: descifrar }, 'Dejar de cifrar'),
          )
        : h(
            'div',
            { class: 'formulario', id: 'vistaCifrado' },
            h(
              'p',
              { class: 'nota' },
              'Cifrar guarda tus datos ilegibles en este celular; solo tu PIN (o la huella, si el celular lo permite) los abre. ' +
                'Si olvidas el PIN, solo los recuperas desde una copia.',
            ),
            copiaReciente()
              ? null
              : h(
                  'p',
                  { class: 'nota' },
                  'Necesitas una copia de hoy (en la nube o descargada) antes de cifrar.',
                ),
            campo('Confirma tu PIN', pinCifrar),
            h(
              'button',
              { class: 'btn-ghost', id: 'cifrarDatos', onclick: cifrar },
              'Cifrar datos en este celular',
            ),
          );
    // Face ID va sobre el PIN: si falla o cambias de celular, el PIN sigue abriendo la app.
    const filaBiometria = !datos.settings.pinHash
      ? hayBiometria
        ? h('p', { class: 'nota' }, `Activa primero un PIN para poder entrar con ${BIO}.`)
        : null
      : datos.settings.biometria
        ? h(
            'div',
            { class: 'formulario' },
            llaveAntigua(datos.settings.biometria)
              ? h(
                  'p',
                  { class: 'nota', id: 'notaLlaveAntigua' },
                  `Tu ${BIO} usa una llave antigua: en Android suele pedir el código del celular. ` +
                    `Vuelve a registrarla para que use la ${BIO}.`,
                )
              : null,
            llaveAntigua(datos.settings.biometria)
              ? h(
                  'button',
                  { class: 'btn-accent', id: 'reRegistrarBiometria', onclick: activarBio },
                  `Volver a registrar ${BIO}`,
                )
              : null,
            h('button', { class: 'btn-ghost', onclick: quitarBio }, `Dejar de usar ${BIO}`),
          )
        : hayBiometria
          ? h('button', { class: 'btn-accent', onclick: activarBio }, `Entrar con ${BIO}`)
          : null;
    const exportarCsv = accion(async () => {
      const archivos = archivosCsv(tablasPowerBi(datos, hoy()));
      for (const [nombre, contenido] of Object.entries(archivos))
        ctx.descargar(nombre, `﻿${contenido}`, 'text/csv;charset=utf-8');
      ctx.toast(`${Object.keys(archivos).length} archivos CSV descargados`);
    });
    const exportarJson = () =>
      ctx.descargar(
        `finanzas-powerbi-${hoy()}.json`,
        JSON.stringify(tablasPowerBi(datos, hoy()), null, 2),
        'application/json',
      );
    const errores = datos.log
      .filter((l) => l.nivel === 'error')
      .slice(-5)
      .reverse();
    const uso = selector(
      [
        ['0', 'Sin guía'],
        ['1', 'Mostrar guía inicial'],
      ],
      datos.settings.onboardingOculto ? '0' : '1',
      {
        onchange: accion(async (e) => {
          datos.settings.onboardingOculto = e.target.value === '0';
          await ctx.guardar();
          ctx.renderAll();
        }),
      },
    );
    const bloqueo = selector(
      [
        ['30', '30 segundos'],
        ['60', '1 minuto'],
        ['120', '2 minutos'],
        ['300', '5 minutos'],
        ['900', '15 minutos'],
      ],
      String(datos.settings.bloqueoSegundos ?? 120),
      {
        id: 'bloqueoSegundos',
        onchange: accion(async (e) => {
          datos.settings.bloqueoSegundos = Number(e.target.value);
          await ctx.guardar();
          ctx.toast('Tiempo de bloqueo guardado');
        }),
      },
    );
    const tema = selector(
      [
        ['auto', 'Automático (como el celular)'],
        ['claro', 'Claro'],
        ['oscuro', 'Oscuro'],
      ],
      datos.settings.tema ?? 'auto',
      {
        onchange: accion(async (e) => {
          datos.settings.tema = e.target.value;
          await ctx.guardar();
          ctx.renderAll();
        }),
      },
    );
    const metaEl = h('input', {
      type: 'number',
      inputmode: 'numeric',
      min: '5',
      max: '80',
      step: '1',
      value: String(metaAhorro(datos)),
      onchange: accion(async (e) => {
        const valor = Math.round(Number(e.target.value));
        if (!(valor >= 5 && valor <= 80)) {
          e.target.value = String(metaAhorro(datos));
          throw new Error('La meta de ahorro debe estar entre 5 % y 80 %');
        }
        datos.settings.metaAhorro = valor;
        await ctx.guardar();
        ctx.toast(`Meta de ahorro: ${valor} % del ingreso`);
        ctx.renderAll();
      }),
    });
    montar(
      'vistaAjustes',
      encabezado('Preferencias', 'a tu medida'),
      h(
        'div',
        { class: 'card formulario' },
        campo('Apariencia', tema),
        campo('Meta de ahorro (% del ingreso)', metaEl),
        h(
          'p',
          { class: 'nota' },
          'La meta de ahorro define cuánto puedes gastar hoy y cómo se califica tu tasa de ahorro. 20 % es la referencia más usada; súbela si quieres llegar antes a tus metas.',
        ),
      ),
      encabezado('Ingesta automática', 'correos de Bancolombia'),
      h('div', { class: 'card', id: 'vistaAjustesIngesta' }),
      encabezado('Seguridad', 'privacidad'),
      h(
        'div',
        { class: 'card formulario' },
        h('label', { class: 'campo-check' }, discreto, 'Modo discreto: ocultar montos'),
        datos.settings.pinHash
          ? h('button', { class: 'btn-ghost', onclick: quitarPin }, 'Quitar PIN')
          : h(
              'div',
              { class: 'formulario' },
              campo('PIN de bloqueo', pin),
              h('button', { class: 'btn-ghost', onclick: guardarPin }, 'Activar PIN'),
            ),
        datos.settings.pinHash ? campo('Volver a pedir el PIN tras salir de la app por', bloqueo) : null,
        filaBiometria,
        hayBiometria && avisoBiometria() ? h('p', { class: 'nota' }, avisoBiometria()) : null,
        filaCifrado,
        cifradoActivo()
          ? null
          : h(
              'p',
              { class: 'nota' },
              datos.settings.biometria
                ? `El PIN y ${BIO} evitan miradas casuales; sin cifrar, los datos quedan legibles en el celular. Usa también el bloqueo del celular.`
                : 'El PIN evita miradas casuales; sin cifrar, los datos quedan legibles en el celular. Usa también el bloqueo del celular.',
            ),
        campo('Guía inicial', uso),
      ),
      encabezado('Exportar', 'Power BI'),
      h(
        'div',
        { class: 'card formulario' },
        h('button', { class: 'btn-ghost', onclick: exportarCsv }, 'Descargar CSV (6 archivos)'),
        h('button', { class: 'btn-ghost', onclick: exportarJson }, 'Descargar JSON'),
      ),
      encabezado('Diagnóstico', `v${VERSION_APP}`),
      h(
        'div',
        { class: 'card' },
        h(
          'dl',
          { class: 'diagnostico' },
          h('dt', {}, 'Versión'),
          h('dd', {}, VERSION_APP),
          h('dt', {}, 'Esquema'),
          h('dd', {}, String(datos.schemaVersion ?? VERSION_ACTUAL)),
          h('dt', {}, 'Última sincronización'),
          h('dd', {}, datos.settings.sync?.ultima ?? 'nunca'),
          h('dt', {}, 'Almacenamiento'),
          h('dd', {}, ctx.estadoAlmacenamiento?.() ?? 'desconocido'),
          h('dt', {}, 'Última copia'),
          h('dd', {}, datos.settings.ultimaCopia ? datos.settings.ultimaCopia.slice(0, 10) : 'nunca'),
          h('dt', {}, 'Tamaño de la base'),
          h('dd', {}, `${Math.ceil(tamanoDatos(datos) / 1024)} KB`),
          h('dt', {}, 'Movimientos'),
          h('dd', {}, String(datos.transactions.length)),
          h('dt', {}, 'Reglas aprendidas'),
          h('dd', {}, String(datos.reglas.length + datos.reglasParser.length)),
        ),
        h('h3', {}, 'Errores recientes'),
        errores.length
          ? h(
              'ul',
              { class: 'lista-errores' },
              errores.map((e) => h('li', {}, `${e.fecha.slice(0, 16)}: ${e.mensaje}`)),
            )
          : h('p', { class: 'nota' }, 'Sin errores.'),
      ),
    );
    ingesta.renderAjustes();
  }

  function renderOnboarding() {
    const datos = ctx.datos();
    const pasos = [
      [datos.accounts.length > 0, 'Agrega tu cuenta y sus últimos 4 dígitos', 'ahorro'],
      [datos.tarjetas.length > 0, 'Agrega tus tarjetas de crédito', 'tarjetas'],
      [datos.settings.ingesta.activa, 'Conecta los correos de Bancolombia', 'mas'],
    ];
    if (datos.settings.onboardingOculto || pasos.every(([hecho]) => hecho)) {
      montar('vistaOnboarding');
      return;
    }
    montar(
      'vistaOnboarding',
      h(
        'div',
        { class: 'card onboarding' },
        h('h2', {}, 'Para empezar'),
        pasos.map(([hecho, texto, tab]) =>
          h(
            'button',
            {
              class: `btn-ghost ancho${hecho ? ' hecho' : ''}`,
              onclick: () => document.dispatchEvent(new CustomEvent('ir-a', { detail: tab })),
            },
            `${hecho ? '✓' : '○'} ${texto}`,
          ),
        ),
        h(
          'button',
          {
            class: 'btn-ghost ancho',
            onclick: accion(async () => {
              datos.settings.onboardingOculto = true;
              await ctx.guardar();
              ctx.renderAll();
            }),
          },
          'Ocultar',
        ),
      ),
    );
  }

  /** Pide Face ID / huella (si está activo) o el PIN antes de mostrar la app. */
  let pidiendoPin = null;
  function exigirPin() {
    const { pinHash, pinSal, biometria } = ctx.datos().settings;
    if (!pinHash) return Promise.resolve();
    if (pidiendoPin) return pidiendoPin;
    pidiendoPin = new Promise((resolve) => {
      const caja = document.getElementById('overlayPin');
      const entrada = h('input', {
        type: 'password',
        inputmode: 'numeric',
        maxlength: '8',
        'aria-label': 'PIN',
        autocomplete: 'off',
      });
      const mensaje = h('p', { role: 'alert', class: 'nota' });
      const abrir = () => {
        caja.hidden = true;
        guardarFallosPin(null);
        pidiendoPin = null;
        resolve();
      };
      const validar = async () => {
        const freno = leerFallosPin();
        const faltan = Math.ceil((freno.hasta - Date.now()) / 1000);
        if (faltan > 0) {
          mensaje.textContent = `Demasiados intentos. Espera ${faltan} s y vuelve a probar.`;
          entrada.value = '';
          return;
        }
        const iteraciones = ctx.datos().settings.pinIteraciones ?? ITERACIONES_PIN_LEGADO;
        const { hash } = await hashPin(entrada.value, pinSal, iteraciones);
        if (hash === pinHash) {
          if (iteraciones < ITERACIONES_PIN) {
            const nuevo = await hashPin(entrada.value);
            Object.assign(ctx.datos().settings, {
              pinHash: nuevo.hash,
              pinSal: nuevo.sal,
              pinIteraciones: nuevo.iteraciones,
            });
            await ctx.guardar().catch(() => {});
          }
          return abrir();
        }
        const fallos = freno.fallos + 1;
        const espera = esperaPin(fallos);
        guardarFallosPin({ fallos, hasta: espera ? Date.now() + espera : 0 });
        mensaje.textContent = espera
          ? `PIN incorrecto. Espera ${Math.round(espera / 1000)} s antes de otro intento.`
          : 'PIN incorrecto';
        entrada.value = '';
      };
      let intentando = false;
      const conBiometria = async (automatico = false) => {
        if (intentando) return;
        intentando = true;
        try {
          await desbloquearConBiometria(biometria);
          abrir();
        } catch (err) {
          // El intento automático al abrir puede fallar solo porque el navegador pide un toque.
          if (automatico && err?.name === 'NotAllowedError') return;
          mensaje.textContent =
            err?.name === 'NotAllowedError'
              ? `${BIO} cancelado. Inténtalo de nuevo o escribe tu PIN.`
              : `${BIO} no funcionó (${err.message}). Escribe tu PIN.`;
        } finally {
          intentando = false;
        }
      };
      entrada.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') validar();
      });
      montar(
        caja,
        h(
          'div',
          { class: 'pin-caja' },
          h('h2', {}, 'Finanzas'),
          biometria
            ? h(
                'button',
                { class: 'btn-accent', id: 'entrarBiometria', onclick: () => conBiometria() },
                `Entrar con ${BIO}`,
              )
            : null,
          biometria && llaveAntigua(biometria) && !pedirAlAbrir()
            ? h(
                'p',
                { class: 'nota', id: 'avisoLlaveAntigua' },
                `Si Android te pide el código del celular en vez de la ${BIO}, entra con tu PIN y vuelve a registrar la ${BIO} en Más › Seguridad.`,
              )
            : null,
          entrada,
          mensaje,
          h(
            'button',
            { class: biometria ? 'btn-ghost' : 'btn-accent', onclick: validar },
            biometria ? 'Entrar con PIN' : 'Entrar',
          ),
        ),
      );
      caja.hidden = false;
      // En iPhone o Mac se intenta solo al abrir. En Android se espera el toque en el botón.
      if (biometria && pedirAlAbrir()) conBiometria(true);
      else if (!biometria) entrada.focus();
    });
    return pidiendoPin;
  }

  return { renderHoy, renderPanel, renderPresupuesto, renderAjustes, renderOnboarding, exigirPin };
}
