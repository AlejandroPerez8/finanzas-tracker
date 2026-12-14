/**
 * Avisos de vencimiento de CDT por correo (6.4). La app le manda al script de ingesta solo el
 * nombre y la fecha de vencimiento de cada CDT vigente, nunca montos ni tasas; el disparador
 * diario del script escribe a tu propio correo a 7 días, 1 día y el mismo día.
 */
import { vencimiento } from '../domain/escalera.js';

// Aunque nada cambie, se reenvía cada semana: si el script se reinstaló, vuelve a tener la lista.
export const DIAS_REENVIO = 7;

/** CDT que todavía no han vencido, del más próximo al más lejano. */
export function listaVencimientos(datos, hoy) {
  return (datos.investments ?? [])
    .filter((i) => i.startDate && Number(i.termMonths) > 0)
    .map((i) => ({
      id: String(i.id),
      nombre: String(i.entity || 'CDT').slice(0, 60),
      fecha: vencimiento(i.startDate, Number(i.termMonths)),
    }))
    .filter((v) => v.fecha >= hoy)
    .sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
}

const huella = (lista) => JSON.stringify(lista);

/** ¿Hay que mandarle la lista al script? (cambió, o hace una semana que no se manda). */
export function tocaEnviarAvisos(settings, lista, ahora = new Date()) {
  const a = settings?.avisosCdt;
  const i = settings?.ingesta;
  if (!a?.activos || !i?.url || !i?.token) return false;
  const ultima = Date.parse(a.enviado ?? '');
  return a.huella !== huella(lista) || !Number.isFinite(ultima) || ahora - ultima >= DIAS_REENVIO * 86400000;
}

/** Manda la lista (o una vacía para apagar) y lo anota en settings. */
export async function enviarAvisos({ cliente, settings, lista, ahora = new Date() }) {
  const r = await cliente.avisos(lista);
  settings.avisosCdt = {
    ...settings.avisosCdt,
    huella: huella(lista),
    enviado: ahora.toISOString(),
  };
  delete settings.avisosCdt.error;
  return r;
}
