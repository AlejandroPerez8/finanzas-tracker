/**
 * Copias de seguridad: descargar, restaurar, recordatorio en Inicio y almacenamiento permanente.
 * (Antes vivía dentro de js/app.js.)
 */

import { h, montar, seguro, campo } from './dom.js';
import {
  exportable,
  validarCopia,
  cifrar,
  descifrar,
  estaCifrado,
  recordatorioCopia,
} from '../services/backup.js';
import { migrar } from '../services/migraciones.js';
import { diaBogota } from '../domain/fechas.js';
import { crearCliente } from '../services/sync.js';
import {
  subirCopia,
  listarCopias,
  bajarCopia,
  tocaCopiaNube,
  tocaVerificar,
  verificarUltimaCopia,
  validarFrase,
  MIN_FRASE,
  DIAS_COPIA_NUBE,
} from '../services/copia_nube.js';
import { registrar } from '../services/registro.js';
import { listaVencimientos, tocaEnviarAvisos, enviarAvisos } from '../services/avisos.js';

const DIAS_POSPONER = 7;
// Tras un fallo de la copia automática, no se reintenta en cada apertura de la app.
const ESPERA_TRAS_FALLO_MS = 6 * 3600_000;

/**
 * @param {{datos:()=>object, reemplazarDatos:(d:object)=>void, guardar:()=>Promise<void>, renderAll:()=>void,
 *   toast:(m:string)=>void, preguntar:(m:string)=>Promise<boolean>, descargar:Function}} ctx
 */
export function crearCopiasUI(ctx) {
  const accion = (fn) => seguro(fn, ctx.toast);
  const claveEl = () => document.getElementById('exportClave');
  let almacenamiento = 'desconocido';

  const descargarCopia = accion(async () => {
    const datos = ctx.datos();
    const clave = claveEl().value;
    const contenido = clave ? await cifrar(exportable(datos), clave) : exportable(datos);
    ctx.descargar(
      `finanzas-backup-${diaBogota()}${clave ? '.cifrado' : ''}.json`,
      JSON.stringify(contenido, null, 2),
      'application/json',
    );
    claveEl().value = '';
    datos.settings.ultimaCopia = new Date().toISOString();
    delete datos.settings.copiaPospuestaHasta;
    await ctx.guardar();
    ctx.toast(clave ? 'Copia cifrada descargada' : 'Copia descargada');
    ctx.renderAll();
  });

  async function restaurar(archivo) {
    let leida = JSON.parse(await archivo.text());
    if (estaCifrado(leida)) leida = await descifrar(leida, claveEl().value);
    await aplicarCopia(validarCopia(leida));
  }

  /** Reemplaza los datos por los de una copia ya descifrada y validada. */
  async function aplicarCopia(leida) {
    if (!(await ctx.preguntar('Esto reemplazará tus datos actuales en esta app. ¿Continuar?'))) return false;
    const actual = ctx.datos().settings ?? {};
    const nuevos = migrar(leida).datos;
    // El HTML guardado de un archivo externo no es confiable; el análisis se puede regenerar.
    nuevos.reports.forEach((r) => {
      delete r.aiHtml;
    });
    // Lo que pertenece a ESTE dispositivo nunca viaja en las copias: se conserva.
    if (actual.ingesta) {
      nuevos.settings.ingesta = {
        ...nuevos.settings.ingesta,
        url: actual.ingesta.url,
        token: actual.ingesta.token,
      };
    }
    for (const clave of ['pinHash', 'pinSal', 'pinIteraciones', 'biometria', 'copiaNube']) {
      if (actual[clave]) nuevos.settings[clave] = actual[clave];
    }
    // Acabas de usar una copia: cuenta como copia reciente.
    nuevos.settings.ultimaCopia = new Date().toISOString();
    ctx.reemplazarDatos(nuevos);
    await ctx.guardar();
    ctx.renderAll();
    ctx.toast('Datos restaurados');
    return true;
  }

  /* ---------- Copia automática en tu Google (6.3) ---------- */

  let subiendo = false;
  let copiasNube = null; // lista abierta en pantalla, o null
  const clienteNube = () => {
    const c = ctx.datos().settings.ingesta ?? {};
    // Una copia de varios MB tarda más que una consulta normal.
    return crearCliente({ url: c.url, token: c.token, timeoutMs: 120000, reintentos: 1 });
  };
  const conectado = () => {
    const c = ctx.datos().settings.ingesta;
    return Boolean(c?.url && c?.token);
  };
  /** Un script anterior a 6.3 responde bad_request a las acciones de copia. */
  const explicar = (err) =>
    err?.codigo === 'bad_request'
      ? 'Tu script de Google es de una versión anterior: pega el Code.gs nuevo y vuelve a implementarlo (docs/GUIA_INGESTA.md).'
      : err?.message || 'No se pudo completar';

  async function copiarANube({ manual = false } = {}) {
    const datos = ctx.datos();
    if (subiendo) return;
    subiendo = true;
    try {
      const r = await subirCopia({ cliente: clienteNube(), datos });
      registrar(datos.log, 'info', `Copia en tu Google: ${r.nombre}`);
      if (manual) ctx.toast('Copia cifrada guardada en tu Google');
    } catch (err) {
      const conf = (datos.settings.copiaNube ??= {});
      conf.ultimoError = explicar(err);
      conf.ultimoIntento = new Date().toISOString();
      registrar(datos.log, 'error', `Copia en tu Google: ${conf.ultimoError}`);
      if (manual) ctx.toast(conf.ultimoError);
    } finally {
      subiendo = false;
      await ctx.guardar().catch(() => {});
      ctx.renderAll();
    }
  }

  let verificando = false;
  /** Baja la última copia y comprueba que se abre con la frase, sin tocar los datos. */
  async function verificarNube({ manual = false } = {}) {
    const datos = ctx.datos();
    if (verificando || subiendo) return;
    verificando = true;
    try {
      const v = await verificarUltimaCopia({ cliente: clienteNube(), datos });
      registrar(datos.log, 'info', `Copia verificada: ${v.nombre} (${v.movimientos} movimientos)`);
      if (manual) ctx.toast(`La copia se abre bien: ${v.movimientos} movimientos`);
    } catch (err) {
      const conf = (datos.settings.copiaNube ??= {});
      conf.errorVerificacion = explicar(err);
      conf.intentoVerificacion = new Date().toISOString();
      registrar(datos.log, 'error', `Verificación de la copia: ${conf.errorVerificacion}`);
      if (manual) ctx.toast(conf.errorVerificacion);
    } finally {
      verificando = false;
      await ctx.guardar().catch(() => {});
      ctx.renderAll();
    }
  }

  const esperandoTrasFallo = (error, intento) =>
    error && Date.now() - Date.parse(intento ?? '') < ESPERA_TRAS_FALLO_MS;

  /** Copia semanal y revisión mensual, sin preguntar, si toca y hay conexión. */
  async function copiaAutomatica() {
    const settings = ctx.datos().settings;
    sincronizarAvisos();
    if (navigator.onLine === false || !settings.copiaNube) return;
    const conf = settings.copiaNube;
    if (tocaCopiaNube(settings) && !esperandoTrasFallo(conf.ultimoError, conf.ultimoIntento))
      await copiarANube();
    if (tocaVerificar(settings) && !esperandoTrasFallo(conf.errorVerificacion, conf.intentoVerificacion))
      await verificarNube();
  }

  /* ---------- Avisos de CDT por correo (6.4) ---------- */
  let enviandoAvisos = false;
  async function sincronizarAvisos({ forzar = false } = {}) {
    const datos = ctx.datos();
    const settings = datos.settings;
    const activos = !!settings.avisosCdt?.activos;
    const lista = activos ? listaVencimientos(datos, diaBogota()) : [];
    if (enviandoAvisos || !conectado() || navigator.onLine === false) return;
    if (!forzar && !tocaEnviarAvisos(settings, lista)) return;
    // Tras un fallo no se reintenta en cada pintado: espera 6 h (o a que el usuario toque el interruptor).
    if (!forzar && esperandoTrasFallo(settings.avisosCdt?.error, settings.avisosCdt?.intento)) return;
    enviandoAvisos = true;
    try {
      await enviarAvisos({ cliente: clienteNube(), settings, lista });
    } catch (err) {
      settings.avisosCdt = { ...settings.avisosCdt, error: explicar(err), intento: new Date().toISOString() };
      registrar(datos.log, 'error', `Avisos de CDT: ${settings.avisosCdt.error}`);
    } finally {
      enviandoAvisos = false;
      await ctx.guardar().catch(() => {});
      ctx.renderAll();
    }
  }
  let avisosProgramados = null;
  // Tras cualquier cambio (un CDT nuevo, editado o borrado) se revisa en 2 s si hay que avisar.
  const programarAvisos = () => {
    clearTimeout(avisosProgramados);
    avisosProgramados = setTimeout(() => sincronizarAvisos(), 2000);
  };

  function renderAvisos() {
    const caja = document.getElementById('vistaAvisosCdt');
    if (!caja) return;
    const settings = ctx.datos().settings;
    const a = settings.avisosCdt ?? {};
    caja.hidden = !conectado();
    if (caja.hidden) return;
    const interruptor = h('input', {
      type: 'checkbox',
      role: 'switch',
      id: 'avisosCdtSwitch',
      checked: !!a.activos,
      'aria-label': 'Avisarme por correo cuando venza un CDT',
      onchange: accion(async (e) => {
        settings.avisosCdt = { ...a, activos: e.target.checked };
        await ctx.guardar();
        // Al apagarlos se manda una lista vacía: el script deja de avisar.
        await sincronizarAvisos({ forzar: true });
      }),
    });
    const proximos = listaVencimientos(ctx.datos(), diaBogota());
    const desc = a.error
      ? h('div', { class: 'desc texto-alerta', role: 'alert' }, `No se pudo avisar al script: ${a.error}`)
      : h(
          'div',
          { class: 'desc' },
          a.activos
            ? `Te llega un correo a 7 días, 1 día y el mismo día. ${proximos.length ? `Próximo: ${proximos[0].nombre}, ${fechaCorta(`${proximos[0].fecha}T12:00:00-05:00`)}.` : 'Ahora no tienes CDT por vencer.'} Al script solo van el nombre y la fecha, nunca montos.`
            : 'Tu script de Google te escribe cuando un CDT está por vencer, aunque no abras la app.',
        );
    const probar = accion(async () => {
      let r;
      try {
        r = await crearCliente({
          ...ctx.datos().settings.ingesta,
          timeoutMs: 30000,
          reintentos: 0,
        }).avisoPrueba();
      } catch (err) {
        if (err?.codigo === 'rate_limited')
          throw new Error('Ya enviaste un correo de prueba hace poco: espera 5 minutos');
        if (err?.codigo === 'not_found')
          throw new Error(
            'El script no encontró tu correo: agrega la propiedad CORREO_AVISOS (guía de ingesta, 5c)',
          );
        throw new Error(explicar(err));
      }
      ctx.toast(`Correo de prueba enviado a ${r.para}. Si no llega en unos minutos, revisa spam.`);
    });
    montar(
      caja,
      h(
        'div',
        {},
        h('div', { class: 'lbl' }, 'Avisos de CDT por correo'),
        desc,
        a.activos
          ? h(
              'button',
              { class: 'btn-mini margen-arriba-chico', id: 'avisoPruebaBtn', onclick: probar },
              'Enviar correo de prueba',
            )
          : null,
      ),
      interruptor,
    );
    if (a.activos) programarAvisos();
  }

  const fechaCorta = (iso) =>
    iso
      ? new Intl.DateTimeFormat('es-CO', {
          timeZone: 'America/Bogota',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }).format(new Date(iso))
      : 'nunca';

  function renderNube() {
    const caja = document.getElementById('vistaCopiaNube');
    if (!caja) return;
    const datos = ctx.datos();
    const conf = datos.settings.copiaNube ?? {};
    const titulo = h('div', { class: 'lbl' }, 'Copia automática en tu Google');
    if (!conectado()) {
      montar(
        caja,
        titulo,
        h(
          'p',
          { class: 'desc' },
          'Conecta primero los correos de Bancolombia (Más > Ingesta): la copia viaja cifrada al mismo script y queda en su hoja privada.',
        ),
      );
      return;
    }
    const interruptor = h('input', {
      type: 'checkbox',
      role: 'switch',
      checked: !!conf.activa,
      disabled: !conf.frase,
      'aria-label': 'Copia semanal automática',
      onchange: accion(async (e) => {
        datos.settings.copiaNube = { ...conf, activa: e.target.checked };
        await ctx.guardar();
        ctx.renderAll();
        if (e.target.checked) copiaAutomatica();
      }),
    });
    const frase = h('input', {
      type: 'password',
      autocomplete: 'new-password',
      placeholder: `Frase de al menos ${MIN_FRASE} caracteres`,
      'aria-label': 'Frase para cifrar las copias',
    });
    const guardarFrase = accion(async () => {
      validarFrase(frase.value);
      const primera = !conf.frase;
      datos.settings.copiaNube = { ...conf, frase: frase.value, activa: primera ? true : !!conf.activa };
      delete datos.settings.copiaNube.ultimoError;
      await ctx.guardar();
      ctx.toast('Frase guardada. Anótala en un lugar seguro: sin ella no se abre la copia en otro celular.');
      ctx.renderAll();
      if (primera) copiaAutomatica();
    });
    const verificacion = !conf.ultima
      ? null
      : conf.errorVerificacion
        ? h(
            'p',
            { class: 'desc texto-alerta', role: 'alert' },
            `No se pudo abrir la última copia: ${conf.errorVerificacion}. Haz una copia nueva y descarga también una copia en archivo.`,
          )
        : conf.verificada
          ? h(
              'p',
              { class: 'desc' },
              `✓ Última copia verificada: ${fechaCorta(conf.verificada.fecha)} (se abre bien, ${conf.verificada.movimientos} movimientos).`,
            )
          : null;
    const estado = conf.ultimoError
      ? h('p', { class: 'desc texto-alerta', role: 'alert' }, `La última copia falló: ${conf.ultimoError}`)
      : h(
          'p',
          { class: 'desc' },
          conf.activa
            ? `Cada ${DIAS_COPIA_NUBE} días, cifrada en este celular antes de salir. Última: ${fechaCorta(conf.ultima)}. Se guardan las 4 más recientes.`
            : 'Apagada. Guarda una frase para activarla.',
        );
    const fraseNube = h('input', {
      type: 'password',
      autocomplete: 'off',
      placeholder: 'Frase de la copia',
      'aria-label': 'Frase para abrir la copia',
      value: conf.frase ?? '',
    });
    const abrirLista = accion(async () => {
      try {
        copiasNube = await listarCopias(clienteNube());
      } catch (err) {
        throw new Error(explicar(err));
      }
      if (!copiasNube.length) ctx.toast('Aún no hay copias guardadas en tu Google');
      renderNube();
    });
    const restaurarNube = (copia) =>
      accion(async () => {
        validarFrase(fraseNube.value);
        let leida;
        try {
          leida = await bajarCopia(clienteNube(), copia.id, fraseNube.value);
        } catch (err) {
          throw new Error(explicar(err));
        }
        if (await aplicarCopia(leida)) copiasNube = null;
      });
    const lista = copiasNube?.length
      ? h(
          'div',
          { class: 'formulario' },
          campo('Frase con la que se cifró', fraseNube),
          ...copiasNube.map((c) =>
            h(
              'div',
              { class: 'settings-row' },
              h(
                'div',
                {},
                h('div', { class: 'lbl' }, fechaCorta(c.creada || `${c.nombre.slice(9, 19)}T12:00:00Z`)),
                c.bytes ? h('div', { class: 'desc' }, `${Math.max(1, Math.round(c.bytes / 1024))} KB`) : null,
              ),
              h('button', { class: 'btn-ghost', onclick: restaurarNube(c) }, 'Restaurar'),
            ),
          ),
        )
      : null;
    montar(
      caja,
      h(
        'div',
        { class: 'settings-row sin-borde-inferior' },
        h('div', {}, titulo, estado, verificacion),
        interruptor,
      ),
      conf.frase
        ? null
        : h(
            'div',
            { class: 'btn-row boton-ancho' },
            frase,
            h(
              'button',
              { class: 'btn-ghost flex-uno', id: 'guardarFraseNube', onclick: guardarFrase },
              'Guardar frase',
            ),
          ),
      h(
        'div',
        { class: 'btn-row boton-ancho' },
        conf.frase
          ? h(
              'button',
              { class: 'btn-ghost flex-uno', onclick: accion(() => copiarANube({ manual: true })) },
              subiendo ? 'Copiando…' : 'Copiar ahora',
            )
          : null,
        h('button', { class: 'btn-ghost flex-uno', onclick: abrirLista }, 'Ver copias guardadas'),
        conf.frase && conf.ultima
          ? h(
              'button',
              {
                class: 'btn-ghost flex-uno',
                id: 'verificarCopiaNube',
                onclick: accion(() => verificarNube({ manual: true })),
              },
              verificando ? 'Revisando…' : 'Verificar',
            )
          : null,
        conf.frase
          ? h(
              'button',
              {
                class: 'btn-ghost flex-uno',
                onclick: accion(async () => {
                  if (
                    !(await ctx.preguntar(
                      '¿Cambiar la frase? Las copias anteriores se siguen abriendo con la frase vieja.',
                    ))
                  )
                    return;
                  datos.settings.copiaNube = { ...conf, frase: undefined, activa: false };
                  delete datos.settings.copiaNube.frase;
                  await ctx.guardar();
                  ctx.renderAll();
                }),
              },
              'Cambiar frase',
            )
          : null,
      ),
      lista,
    );
  }

  /** Pide al navegador que no borre los datos por falta de espacio o por inactividad. */
  async function pedirAlmacenamientoPermanente(nav = navigator) {
    try {
      if (!nav.storage?.persist) {
        almacenamiento = 'no soportado';
        return almacenamiento;
      }
      const ya = await nav.storage.persisted();
      const ok = ya || (await nav.storage.persist());
      almacenamiento = ok ? 'permanente' : 'el navegador podría borrarlo';
    } catch {
      almacenamiento = 'desconocido';
    }
    return almacenamiento;
  }

  function irACopia() {
    document.dispatchEvent(new CustomEvent('ir-a', { detail: 'mas' }));
    const boton = document.getElementById('exportBtn');
    boton.scrollIntoView({ block: 'center' });
    boton.focus();
  }

  /** Tarjeta en Inicio cuando hace falta una copia. */
  function renderRecordatorio() {
    const datos = ctx.datos();
    const r = recordatorioCopia(datos);
    if (!r) {
      montar('vistaCopia');
      return;
    }
    const texto =
      r.dias == null
        ? 'Aún no has descargado ninguna copia. Tus datos viven solo en este dispositivo: si lo pierdes o se borra el navegador, se pierden.'
        : `Tu última copia es de hace ${r.dias} días. Descarga una nueva para no perder lo que has registrado desde entonces.`;
    montar(
      'vistaCopia',
      h(
        'div',
        { class: 'card recordatorio-copia', role: 'status' },
        h('h3', {}, 'Haz una copia de seguridad'),
        h('p', { class: 'nota' }, texto),
        h(
          'div',
          { class: 'btn-row' },
          h('button', { class: 'btn-accent', onclick: irACopia }, 'Hacer copia ahora'),
          h(
            'button',
            {
              class: 'btn-ghost',
              onclick: accion(async () => {
                datos.settings.copiaPospuestaHasta = new Date(
                  Date.now() + DIAS_POSPONER * 86400000,
                ).toISOString();
                await ctx.guardar();
                renderRecordatorio();
              }),
            },
            'Más tarde',
          ),
        ),
      ),
    );
  }

  function iniciar() {
    document.getElementById('exportBtn').addEventListener('click', descargarCopia);
    const archivo = document.getElementById('importFile');
    document.getElementById('importBtn').addEventListener('click', () => archivo.click());
    archivo.addEventListener('change', async (e) => {
      const elegido = e.target.files[0];
      if (!elegido) return;
      e.target.value = '';
      try {
        await restaurar(elegido);
      } catch (err) {
        ctx.toast(err.message || 'Archivo inválido');
      }
    });
    pedirAlmacenamientoPermanente().then(() => ctx.renderAll());
    copiaAutomatica();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') copiaAutomatica();
    });
    window.addEventListener('online', copiaAutomatica);
  }

  return {
    iniciar,
    renderRecordatorio,
    renderNube,
    renderAvisos,
    estadoAlmacenamiento: () => almacenamiento,
    pedirAlmacenamientoPermanente,
  };
}
