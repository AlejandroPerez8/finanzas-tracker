/**
 * Capturas del README con datos inventados (tests/fixtures/datos-reales.mjs), nunca los tuyos.
 * Uso: CHROMIUM=/ruta/chrome npm run capturas   → capturas/*.png
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { crearMock } from '../integraciones/apps_script/mock/server.js';
import { datosReales } from '../tests/fixtures/datos-reales.mjs';

const SALIDA = new URL('../capturas/', import.meta.url);
mkdirSync(SALIDA, { recursive: true });

const { servidor } = crearMock({ servirApp: true });
await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${servidor.address().port}/`;
const navegador = await chromium.launch({ executablePath: process.env.CHROMIUM });

try {
  for (const tema of ['claro', 'oscuro']) {
    const contexto = await navegador.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      serviceWorkers: 'block',
      colorScheme: tema === 'oscuro' ? 'dark' : 'light',
    });
    const p = await contexto.newPage();
    await p.goto(BASE);
    const datos = datosReales();
    // Sin guía inicial ni recordatorio de copia: la captura muestra la app en uso.
    Object.assign(datos.settings, { onboardingOculto: true, ultimaCopia: new Date().toISOString() });
    await p.evaluate(
      (valor) =>
        new Promise((res) => {
          const r = indexedDB.open('finanzas-tracker-db', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('kv');
          r.onsuccess = () => {
            const tx = r.result.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(valor, 'finance-data');
            tx.oncomplete = res;
          };
        }),
      JSON.stringify(datos),
    );
    await p.reload();
    await p.waitForSelector('html.app-lista');
    // Al abrir se genera el reporte del mes anterior y sale un aviso: que no tape la captura.
    await p.waitForTimeout(400);
    await p.waitForFunction(() => !document.getElementById('toast').classList.contains('show'));
    await p.waitForTimeout(400);
    const pestanas = tema === 'claro' ? ['Inicio', 'Movs', 'Tarjetas', 'Ahorro'] : ['Inicio'];
    for (const nombre of pestanas) {
      await p.locator('#navInferior button', { hasText: nombre }).click();
      await p.waitForTimeout(300);
      const archivo = `${nombre.toLowerCase()}${tema === 'oscuro' ? '-oscuro' : ''}.png`;
      await p.screenshot({ path: new URL(archivo, SALIDA).pathname });
      console.log(`capturas/${archivo}`);
    }
    await contexto.close();
  }
} finally {
  await navegador.close();
  servidor.close();
}
