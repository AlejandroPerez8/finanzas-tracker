/** Une las pantallas nuevas con la app: navegación, recursos, versión nueva y entrada rápida. */

import { h, montar, snackbar } from './dom.js';
import { aplicarProgramados } from '../domain/programados.js';
import { diaBogota } from '../domain/fechas.js';
import { formatear } from '../domain/money.js';
import { icono } from './iconos.js';
import { crearIngestaUI } from './ingesta.js';
import { crearTarjetasUI } from './tarjetas.js';
import { crearPanelUI } from './panel.js';
import { crearCopiasUI } from './copias.js';
import { crearInstalarUI } from './instalar.js';
import { crearRapidoUI } from './rapido.js';
import { crearEscaleraUI } from './escalera.js';

const PESTANAS = [
  ['inicio', 'Inicio', 'inicio'],
  ['movimientos', 'Movs', 'movimientos'],
  ['tarjetas', 'Tarjetas', 'tarjeta'],
  ['ahorro', 'Ahorro', 'ahorro'],
  ['mas', 'Más', 'mas'],
];

/**
 * Aplica el tema ('auto' sigue al sistema) y guarda una copia que js/tema.js lee antes de pintar.
 * El color de la barra del sistema acompaña al fondo de la pantalla.
 */
export function aplicarTema(tema = 'auto') {
  const raiz = document.documentElement;
  if (tema === 'claro') raiz.setAttribute('data-theme', 'light');
  else if (tema === 'oscuro') raiz.setAttribute('data-theme', 'dark');
  else raiz.removeAttribute('data-theme');
  try {
    localStorage.setItem('finanzas-tema', tema);
  } catch {
    // Sin localStorage el tema se aplica igual al cargar los datos.
  }
  const fondo = window.getComputedStyle(raiz).getPropertyValue('--bg').trim();
  if (fondo) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', fondo);
}

/** Carga patrones y diccionario; sin ellos, la app sigue funcionando sin reconocer mensajes. */
async function cargarRecursos(ctx) {
  const leer = async (ruta, respaldo) => {
    try {
      const r = await fetch(ruta);
      if (!r.ok) throw new Error(`${ruta}: ${r.status}`);
      return await r.json();
    } catch (err) {
      ctx.datos().log.push({
        nivel: 'error',
        mensaje: `No se pudo cargar ${ruta}: ${err.message}`,
        fecha: new Date().toISOString(),
      });
      return respaldo;
    }
  };
  const [patrones, comercios] = await Promise.all([
    leer('./js/parsers/bancolombia/patrones.json', { patrones: [] }),
    leer('./data/comercios.json', {}),
  ]);
  return { patrones, comercios };
}

function crearNavegacion(alCambiar) {
  let actual = 'inicio';
  const botones = new Map();
  const nav = montar(
    'navInferior',
    PESTANAS.map(([id, texto, nombreIcono]) => {
      const badge = h('span', { class: 'nav-badge', hidden: true });
      const boton = h(
        'button',
        { class: 'nav-btn', 'aria-label': texto, onclick: () => ir(id) },
        icono(nombreIcono),
        h('span', {}, texto),
        badge,
      );
      botones.set(id, { boton, badge });
      return boton;
    }),
  );
  function aplicar() {
    document.querySelectorAll('[data-tab]').forEach((el) => {
      el.classList.toggle('oculto-tab', el.dataset.tab !== actual);
    });
    // Desde aquí manda .oculto-tab; antes, el CSS ya mostraba solo Inicio (sin salto al abrir).
    document.documentElement.classList.add('pestanas-listas');
    for (const [id, { boton }] of botones) {
      if (id === actual) boton.setAttribute('aria-current', 'page');
      else boton.removeAttribute('aria-current');
    }
  }
  function ir(id, { desdeHistorial = false } = {}) {
    if (!desdeHistorial && id !== actual) window.history.pushState({ ft: 'tab', tab: id }, '');
    actual = id;
    aplicar();
    window.scrollTo(0, 0);
    alCambiar?.(id);
  }
  aplicar();
  atrasDeAndroid(() => actual, ir);
  return {
    ir,
    nav,
    marcarInsignia: (id, n) => {
      const { badge, boton } = botones.get(id);
      const texto = PESTANAS.find(([p]) => p === id)[1];
      badge.hidden = !n;
      badge.textContent = n > 99 ? '99+' : String(n);
      boton.setAttribute('aria-label', n ? `${texto}: ${n} por revisar` : texto);
    },
  };
}

export const BUSCAR_VERSION_MS = 30 * 60_000;

/** Service Worker con actualización controlada por el usuario. */
function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const avisar = (registro) => {
    const banner = document.getElementById('bannerVersion');
    montar(
      banner,
      h('span', {}, 'Hay una versión nueva. '),
      h(
        'button',
        { class: 'btn-ghost', onclick: () => registro.waiting?.postMessage('ACTUALIZAR') },
        'Actualizar',
      ),
    );
    banner.classList.add('show');
  };
  navigator.serviceWorker
    .register('./service-worker.js', { scope: './' })
    .then((registro) => {
      if (registro.waiting) avisar(registro);
      // Android deja la app instalada viva en segundo plano y el navegador solo busca versiones
      // al cargar la página: al volver a la app también se busca (como mucho cada 30 min).
      let ultimaBusqueda = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || Date.now() - ultimaBusqueda < BUSCAR_VERSION_MS) return;
        ultimaBusqueda = Date.now();
        registro.update().catch(() => {});
      });
      registro.addEventListener('updatefound', () => {
        const nuevo = registro.installing;
        nuevo?.addEventListener('statechange', () => {
          if (nuevo.state === 'installed' && navigator.serviceWorker.controller) avisar(registro);
        });
      });
    })
    .catch((err) => console.warn('No se pudo registrar el Service Worker:', err));
  // La primera instalación también cambia el controlador, pero ahí no hay nada que recargar.
  const habiaControlador = !!navigator.serviceWorker.controller;
  let recargando = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (recargando || !habiaControlador) return;
    recargando = true;
    location.reload();
  });
}

/**
 * @param {{render:Function, alEliminar:Function}} interfaz ganchos que usa la app original
 * @param {object} ctx acceso a datos y utilidades de la app
 */
export async function iniciarInterfaz(interfaz, ctx) {
  const recursos = await cargarRecursos(ctx);
  const ingesta = crearIngestaUI(ctx, recursos);
  const tarjetas = crearTarjetasUI(ctx);
  const copias = crearCopiasUI(ctx);
  const instalar = crearInstalarUI();
  const rapido = crearRapidoUI(ctx, recursos);
  const escalera = crearEscaleraUI(ctx);
  ctx.estadoAlmacenamiento = copias.estadoAlmacenamiento;
  const panel = crearPanelUI(ctx, ingesta);
  const nav = crearNavegacion();

  interfaz.alEliminar = (mensaje, deshacer) => snackbar(mensaje, 'Deshacer', deshacer);
  interfaz.render = () => {
    const datos = ctx.datos();
    document.body.classList.toggle('discreto', !!datos.settings.discreto);
    aplicarTema(datos.settings.tema);
    const ojo = document.getElementById('discretoBtn');
    ojo.replaceChildren(icono(datos.settings.discreto ? 'ojoCerrado' : 'ojo'));
    ojo.setAttribute('aria-pressed', String(!!datos.settings.discreto));
    ojo.setAttribute('aria-label', datos.settings.discreto ? 'Mostrar cifras' : 'Ocultar cifras');
    copias.renderRecordatorio();
    copias.renderNube();
    copias.renderAvisos();
    instalar.render();
    panel.renderHoy();
    panel.renderPanel();
    panel.renderOnboarding();
    ingesta.render();
    rapido.render();
    tarjetas.render();
    panel.renderPresupuesto();
    panel.renderAjustes();
    nav.marcarInsignia('movimientos', ingesta.contarPendientes());
    indiceMas();
    const comercios = [
      ...new Set(
        datos.transactions
          .slice(-200)
          .map((t) => t.comercio)
          .filter(Boolean),
      ),
    ];
    montar(
      'listaComercios',
      comercios.map((c) => h('option', { value: c })),
    );
  };

  document.addEventListener('ir-a', (e) => nav.ir(e.detail));
  document.getElementById('fabRegistrar').append(icono('sumar'));
  // El ojo de la portada alterna el modo discreto sin entrar a Ajustes.
  document.getElementById('discretoBtn').addEventListener('click', async () => {
    const datos = ctx.datos();
    datos.settings.discreto = !datos.settings.discreto;
    try {
      await ctx.guardar();
    } catch (err) {
      ctx.toast(err.message);
    }
    ctx.renderAll();
  });
  document.getElementById('fabRegistrar').addEventListener('click', () => {
    nav.ir('movimientos');
    rapido.abrir();
  });

  copias.iniciar();
  escalera.iniciar();
  instalar.iniciar();
  // Con datos cifrados el PIN ya se pidió para abrirlos: no se pide dos veces.
  if (!ctx.yaDesbloqueado) await panel.exigirPin();
  bloquearAlVolver(panel, () => registrarProgramados(ctx), ctx);
  // Después del PIN: el aviso nombra el cobro y no debe verse con la app bloqueada.
  await registrarProgramados(ctx);
  // Primer pintado completo y, recién ahí, se muestra el contenido (sin saltos al abrir; ver
  // css/styles.css). Antes de esto nada dentro de #principal puede recibir el foco.
  ctx.renderAll();
  document.documentElement.classList.add('app-lista');
  // Atajo del ícono en Android (mantener presionado → "Registrar rápido").
  if (new URLSearchParams(location.search).has('rapido')) {
    window.history.replaceState(window.history.state, '', location.pathname);
    nav.ir('movimientos');
    rapido.abrir();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') registrarProgramados(ctx);
  });
  registrarServiceWorker();
  ingesta.iniciar();
}

/*
 * La app instalada sigue viva en segundo plano: sin esto, quien tome el teléfono la ve abierta
 * sin PIN. Tras un rato fuera (2 min por defecto; Más › Seguridad lo cambia) se vuelve a pedir el
 * PIN, la huella o Face ID.
 */
export const BLOQUEO_FONDO_MS = 2 * 60_000;
/** Opciones de Más › Seguridad, en segundos. El mínimo es 30 s: el aviso de la huella o el
 * selector de archivos también sacan la app de primer plano y no deben volver a bloquearla. */
export const OPCIONES_BLOQUEO = [30, 60, 120, 300, 900];
export function msBloqueo(settings) {
  const s = Number(settings?.bloqueoSegundos);
  return OPCIONES_BLOQUEO.includes(s) ? s * 1000 : BLOQUEO_FONDO_MS;
}
function bloquearAlVolver(panel, alAbrir, ctx) {
  let oculto = null;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      // Con el bloqueo ya en pantalla no hay nada que medir.
      oculto = document.getElementById('overlayPin')?.hidden === false ? null : Date.now();
      return;
    }
    if (oculto !== null && Date.now() - oculto >= msBloqueo(ctx.datos().settings))
      panel.exigirPin().then(alAbrir);
    oculto = null;
  });
}

/** Registra los programados cuyo día ya llegó (al abrir y al volver a la app). */
async function registrarProgramados(ctx) {
  if (!document.getElementById('overlayPin').hidden) return;
  const datos = ctx.datos();
  const creados = aplicarProgramados(datos, diaBogota(), () => ctx.uid('t'));
  if (!creados.length) return;
  try {
    await ctx.guardar();
  } catch (err) {
    ctx.toast(err.message);
    return;
  }
  ctx.toast(
    creados.length === 1
      ? `Se registró solo: ${creados[0].comercio}${datos.settings.discreto ? '' : ` (${formatear(creados[0].amount)})`}`
      : `Se registraron ${creados.length} movimientos programados`,
  );
  ctx.renderAll();
}

/*
 * Botón / gesto "atrás" de Android: primero cierra la ventana abierta, luego vuelve a la pestaña
 * anterior y, desde Inicio, sale de la app como cualquier app nativa. Sin esto, "atrás" cerraba la
 * app desde cualquier pantalla. Una entrada base en el historial deja atrapar el primer "atrás".
 */
function atrasDeAndroid(pestanaActual, ir) {
  if (window.history.state?.ft !== 'tab') {
    window.history.replaceState({ ft: 'base' }, '');
    window.history.pushState({ ft: 'tab', tab: pestanaActual() }, '');
  }
  const quedarse = () => window.history.pushState({ ft: 'tab', tab: pestanaActual() }, '');
  window.addEventListener('popstate', (e) => {
    // Con el bloqueo puesto, "atrás" no hace nada: ni sale ni muestra nada detrás.
    if (!document.getElementById('overlayPin').hidden) return quedarse();
    const ventana = document.querySelector('.modal-overlay.show');
    if (ventana) {
      ventana.querySelector('#confirmCancelBtn, #editModalCancelBtn, .modal-close')?.click();
      return quedarse();
    }
    if (e.state?.ft === 'tab') return ir(e.state.tab, { desdeHistorial: true });
    if (pestanaActual() !== 'inicio') {
      ir('inicio', { desdeHistorial: true });
      return quedarse();
    }
    window.history.back();
  });
}

/** Índice de Más: una fila de accesos a cada sección, para no recorrer 4.000 px de ajustes. */
function indiceMas() {
  const titulos = [...document.querySelectorAll('section[data-tab="mas"] .section-head h2')];
  montar(
    'indiceMas',
    titulos.map((t) => {
      const ancla = t.closest('.section-head');
      ancla.id ||= `mas-${t.textContent
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}`;
      return h(
        'button',
        {
          type: 'button',
          class: 'chip-indice',
          onclick: () => ancla.scrollIntoView({ block: 'start' }),
        },
        t.textContent,
      );
    }),
  );
}
