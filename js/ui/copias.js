/**
 * Copias de seguridad: descargar, restaurar, recordatorio en Inicio y almacenamiento permanente.
 * (Antes vivía dentro de js/app.js.)
 */

import { h, montar, seguro } from './dom.js';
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

const DIAS_POSPONER = 7;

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
    validarCopia(leida);
    if (!(await ctx.preguntar('Esto reemplazará tus datos actuales en esta app. ¿Continuar?'))) return;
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
    for (const clave of ['pinHash', 'pinSal', 'pinIteraciones', 'biometria']) {
      if (actual[clave]) nuevos.settings[clave] = actual[clave];
    }
    // Acabas de usar una copia: cuenta como copia reciente.
    nuevos.settings.ultimaCopia = new Date().toISOString();
    ctx.reemplazarDatos(nuevos);
    await ctx.guardar();
    ctx.renderAll();
    ctx.toast('Datos restaurados');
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
  }

  return {
    iniciar,
    renderRecordatorio,
    estadoAlmacenamiento: () => almacenamiento,
    pedirAlmacenamientoPermanente,
  };
}
