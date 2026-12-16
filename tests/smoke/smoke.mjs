/**
 * Pruebas de humo en un navegador real contra el mock.
 * Uso: CHROMIUM=/ruta/chrome npm run test:smoke   (sale con 1 si alguna falla)
 */
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { crearMock, TOKEN_MOCK } from '../../integraciones/apps_script/mock/server.js';
import { datosReales } from '../fixtures/datos-reales.mjs';

const SALIDA = process.env.SMOKE_SALIDA;
if (SALIDA) mkdirSync(SALIDA, { recursive: true });

function buscarChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = join(homedir(), '.cache/ms-playwright');
  const carpeta = readdirSync(base).find((n) => /^chromium-\d+/.test(n));
  return join(base, carpeta, 'chrome-linux64/chrome');
}

// SMOKE_RAIZ=dist prueba la versión minificada que se publica (npm run build).
const RAIZ_APP = process.env.SMOKE_RAIZ ? resolve(process.env.SMOKE_RAIZ) : undefined;
const { servidor, estado } = crearMock({ servirApp: true, raiz: RAIZ_APP });
await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${servidor.address().port}/`;
const navegador = await chromium.launch({ executablePath: buscarChromium() });

const errores = [];
async function nuevaPagina(opciones = {}) {
  const contexto = await navegador.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    ...opciones,
  });
  const pagina = await contexto.newPage();
  pagina.on('pageerror', (e) => errores.push(`pageerror: ${e.message}`));
  pagina.on('console', (m) => {
    if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text() + m.location().url))
      errores.push(`console: ${m.text()}`);
  });
  return { contexto, pagina };
}
const tab = (p, nombre) => p.locator('#navInferior button', { hasText: nombre }).click();
const foto = async (p, nombre) => {
  if (SALIDA) await p.screenshot({ path: join(SALIDA, `${nombre}.png`), fullPage: true });
};
const datos = (p) =>
  p.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('finanzas-tracker-db', 1);
        r.onsuccess = () => {
          const g = r.result.transaction('kv').objectStore('kv').get('finance-data');
          g.onsuccess = () => res(JSON.parse(g.result));
        };
      }),
  );

const pruebas = [];
const prueba = (n, f) => pruebas.push([n, f]);
const COMPARTIDO = {};

prueba('abre datos v4 sin pérdida y conserva un respaldo', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  const v4 = readFileSync(new URL('../fixtures/export-v4-sintetico.json', import.meta.url), 'utf8');
  await p.addInitScript((d) => {
    if (!localStorage.getItem('sembrado')) {
      localStorage.setItem('finance-data', d);
      localStorage.setItem('sembrado', '1');
    }
  }, v4);
  await p.goto(BASE);
  await p.waitForSelector('#vistaPanel .patrimonio-neto');
  const d = await datos(p);
  assert.equal(d.schemaVersion, 3);
  assert.equal(d.transactions.length, 6);
  assert.equal(await p.textContent('#headerTotalBalance'), '$2.919.999', 'saldo de ahorros y efectivo');
  assert.ok(
    await p.evaluate(() => localStorage.getItem('finance-data.respaldo.v1')),
    'hay instantánea previa',
  );
  await foto(p, '01-inicio');
  await contexto.close();
});

prueba('flujo completo: mensaje del script → pendiente → confirmado → ack', async () => {
  const { pagina: p } = await nuevaPagina();
  COMPARTIDO.p = p;
  await p.goto(BASE);
  await tab(p, 'Ahorro');
  await p.click('#accFormToggle');
  await p.fill('#accName', 'Ahorros');
  await p.fill('#accBalance', '1000000');
  await p.fill('#accUltimos4', '1234');
  await p.click('#addAccBtn');
  await p.waitForSelector('.acc-row');
  assert.ok(!(await p.textContent('#accountsList')).includes('undefined'));

  estado.agregar(
    'gmail',
    'g1',
    '2026-11-07T07:58:12-05:00',
    'Bancolombia: Pagaste $5,500.00 a COMUNICACION CELULAR COMCEL S desde tu producto 1234 el 05/11/2026 07:02:40.',
  );
  estado.agregar(
    'gmail',
    'g2',
    '2026-11-07T07:58:12-05:00',
    'Bancolombia: Recibiste una transferencia por $116,500 de <img src=x onerror=alert(1)> EJEMPLO en tu cuenta **1234, el 01/11/2026 a las 14:23.',
  );
  // Llega "ayer": con fecha fija, la app borraba el texto a los 30 días y la prueba fallaba.
  const ayer = new Date(Date.now() - 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
  estado.agregar('gmail', 'g3', ayer, 'Bancolombia: formato <b>desconocido</b> nunca visto');

  await tab(p, 'Más');
  const url = p.locator('#vistaAjustesIngesta input[type=url]');
  await url.fill(`${BASE}exec`);
  await p.locator('#vistaAjustesIngesta input[type=password]').fill(TOKEN_MOCK);
  await p.getByRole('button', { name: 'Probar conexión y activar' }).click();
  await p.waitForFunction(
    () =>
      document.querySelector('.nav-badge') &&
      !document.querySelector('[aria-label*="por revisar"] .nav-badge')?.hidden,
  );
  await tab(p, 'Movs');
  await foto(p, '02-pendientes');
  assert.equal(estado.filas.filter((f) => f.estado === 'nuevo').length, 0, 'ack tras guardar');
  const d = await datos(p);
  assert.equal(d.transactions.find((t) => t.amount === 5500).estado, 'confirmado');
  assert.equal(d.transactions.find((t) => t.amount === 116500).estado, 'pendiente_revision');
  assert.equal(await p.locator('#vistaIngesta img').count(), 0, 'sin HTML inyectado');
  assert.ok(
    !JSON.stringify(d.ingesta.find((i) => i.rowId === 'r_000001')).includes('COMCEL'),
    'sin texto crudo',
  );

  const fila = p.locator('.fila-pendiente').first();
  assert.equal(await fila.getByLabel('Cuenta de destino').isVisible(), false);
  await fila.getByLabel('Tipo').selectOption('transferencia');
  assert.equal(
    await fila.getByLabel('Cuenta de destino').isVisible(),
    true,
    'el campo aparece al cambiar el tipo',
  );
  await fila.getByLabel('Tipo').selectOption('income');
  await p.getByRole('button', { name: 'Confirmar' }).click();
  await p.waitForFunction(() => document.querySelectorAll('.subtab')[0].textContent.includes('(0)'));
  assert.equal((await datos(p)).transactions.find((t) => t.amount === 116500).estado, 'confirmado');
  await p.locator('.subtab', { hasText: 'No reconocidos' }).click();
  assert.ok((await p.textContent('#vistaIngesta')).includes('<b>desconocido</b>'), 'se ve como texto');
  await p.getByRole('button', { name: 'Ignorar' }).click();

  // Latido: si el disparador de Gmail lleva horas sin correr, Inicio lo dice; al volver, se va.
  const sincronizar = () => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  estado.ultimaCaptura = new Date(Date.now() - 5 * 3600_000).toISOString();
  await sincronizar();
  await tab(p, 'Inicio');
  await p.locator('#avisoScriptCaido', { hasText: 'desde hace 5 h' }).waitFor();
  estado.ultimaCaptura = new Date().toISOString();
  await sincronizar();
  await p.locator('#avisoScriptCaido').waitFor({ state: 'detached' });
});

prueba('tarjeta: compra a cuotas y pago no cuentan doble', async () => {
  const p = COMPARTIDO.p;
  await tab(p, 'Tarjetas');
  await p.locator('summary', { hasText: 'Agregar tarjeta' }).click();
  const v = p.locator('#vistaTarjetas');
  await v.getByLabel('Alias').fill('Visa prueba');
  await v.getByLabel('Últimos 4 dígitos').fill('5566');
  await v.getByLabel('Cupo total').fill('2000000');
  await v.getByLabel('Día de corte').fill('15');
  await v.getByLabel('Día límite de pago').fill('30');
  await v.getByLabel('Tasa efectiva anual (%)').first().fill('26.82');
  await p.getByRole('button', { name: 'Guardar tarjeta' }).click();
  await p.waitForSelector('.tarjeta-visual');

  await tab(p, 'Movs');
  await p.locator('.type-pill.expense').click();
  await p.fill('#txAmount', '600000');
  await p.fill('#txCategory', 'Otros');
  await p.selectOption('#txAccount', { label: 'Tarjeta Visa prueba' });
  await p.fill('#txCuotas', '6');
  await p.fill('#txComercio', 'ALKOSTO');
  await p.click('#addTxBtn');
  await p.waitForFunction(
    () => document.querySelector('#historyList').textContent.includes('ALKOSTO') || true,
  );

  await tab(p, 'Tarjetas');
  await p.locator('summary', { hasText: 'Registrar pago' }).click();
  await p.getByLabel('Monto del pago').fill('100000');
  await p.getByRole('button', { name: 'Registrar pago' }).dblclick();
  await p.waitForTimeout(300);
  await foto(p, '03-tarjetas');

  const d = await datos(p);
  assert.equal(d.comprasDiferidas.length, 1);
  assert.ok(d.transactions.some((t) => t.type === 'pago_tarjeta' && t.amount === 100000));
  assert.ok(
    (await p.textContent('#vistaTarjetas .tarjeta-visual')).includes('$500.000'),
    'deuda = compra − pago',
  );
  await tab(p, 'Inicio');
  const panel = await p.textContent('#vistaPanel');
  assert.ok(panel.includes('$500.000'), 'la deuda aparece en pasivos');
  await foto(p, '04-panel');
});

prueba('pegado manual y registro funcionan sin conexión, y el SW sirve la app', async () => {
  const { pagina: p, contexto } = await nuevaPagina({ serviceWorkers: 'allow' });
  await p.goto(BASE);
  await p.waitForSelector('#vistaPanel .patrimonio-neto');
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.waitForFunction(() => navigator.serviceWorker.controller);
  await contexto.setOffline(true);
  await p.reload();
  await p.waitForSelector('#vistaPanel .patrimonio-neto');
  await tab(p, 'Movs');
  await p.locator('.subtab', { hasText: 'Importar' }).click();
  await p
    .getByLabel('Mensajes del banco')
    .fill(
      'Bancolombia: Transferiste $19,000 desde tu cuenta *1234 a la cuenta *00000000000 el 06/11/2026 a las 16:01.\n\nBancolombia: Recargaste 30,000.00 a Tarjeta Civica desde tu cuenta *1234 el 04/11/2026 16:52',
    );
  await p.getByRole('button', { name: 'Importar mensajes' }).click();
  await p.waitForFunction(() => document.querySelectorAll('.subtab')[0].textContent.includes('(2)'));
  await p.fill('#txAmount', '1000');
  await p.click('#addTxBtn');
  await p.waitForTimeout(200);
  assert.equal((await datos(p)).transactions.length, 3);
  await contexto.close();
});

prueba('sin scroll horizontal en ninguna pestaña y objetivos táctiles de 48 px', async () => {
  const p = COMPARTIDO.p;
  for (const t of ['Inicio', 'Movs', 'Tarjetas', 'Ahorro', 'Más']) {
    await tab(p, t);
    const desborde = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (desborde > 0) {
      const culpables = await p.evaluate(() =>
        [...document.querySelectorAll('main *')]
          .filter((e) => e.offsetParent && e.getBoundingClientRect().right > window.innerWidth + 1)
          .slice(0, 5)
          .map((e) => `${e.tagName}#${e.id}.${e.className}`),
      );
      assert.fail(`${t} desborda ${desborde}px: ${culpables.join(' ')}`);
    }
    const pequenos = await p.evaluate(() =>
      [...document.querySelectorAll('button.btn-accent, button.btn-ghost, .nav-btn')]
        .filter((b) => b.offsetParent && b.getBoundingClientRect().height < 47)
        .map((b) => b.textContent.slice(0, 30)),
    );
    assert.deepEqual(pequenos, [], `botones pequeños en ${t}`);
    await foto(p, `05-${t}`);
  }
});

prueba('montos de millones en 320, 360 y 390 px: sin desbordes ni cifras recortadas', async () => {
  const json = JSON.stringify(datosReales());
  for (const ancho of [320, 360, 390]) {
    const { pagina: p, contexto } = await nuevaPagina({ viewport: { width: ancho, height: 800 } });
    await p.goto(BASE);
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
      json,
    );
    await p.reload();
    await p.waitForSelector('#vistaPanel .patrimonio-neto');
    for (const t of ['Inicio', 'Movs', 'Tarjetas', 'Ahorro', 'Más']) {
      await tab(p, t);
      await p.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      const r = await p.evaluate(() => ({
        desborde: document.documentElement.scrollWidth - window.innerWidth,
        // Una cifra de dinero nunca debe quedar cortada con "…".
        cifrasCortadas: [...document.querySelectorAll('.monto, .kpi-valor, .sum-card .val')]
          .filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.textContent.trim()),
        // Ni partida en dos líneas ("$3.200.0" / "00").
        cifrasPartidas: [...document.querySelectorAll('.monto, .kpi-valor, .sum-card .val')]
          .filter((e) => e.offsetParent && /\$\s?[\d.]+/.test(e.textContent))
          .filter((e) => {
            const rango = document.createRange();
            rango.selectNodeContents(e);
            return new Set([...rango.getClientRects()].map((x) => Math.round(x.top))).size > 1;
          })
          .map((e) => e.textContent.trim()),
      }));
      assert.ok(r.desborde <= 0, `${ancho}px ${t}: desborde de ${r.desborde}px`);
      assert.deepEqual(r.cifrasCortadas, [], `${ancho}px ${t}: cifras recortadas`);
      assert.deepEqual(r.cifrasPartidas, [], `${ancho}px ${t}: cifras partidas en dos líneas`);
    }
    await contexto.close();
  }
});

prueba(
  'celular en otra zona horaria (Punta Cana, UTC): todas las pantallas usan el día de Bogotá',
  async () => {
    // 23:30 del 30 de noviembre en Bogotá ya es 1 de diciembre en Punta Cana y en UTC.
    const instante = Date.parse('2026-11-30T23:30:00-05:00');
    for (const zona of ['America/Santo_Domingo', 'UTC']) {
      const { pagina: p, contexto } = await nuevaPagina({ timezoneId: zona });
      await contexto.addInitScript((ms) => {
        const D = Date;
        Date = class extends D {
          constructor(...a) {
            super(...(a.length ? a : [ms]));
          }
          static now() {
            return ms;
          }
        };
      }, instante);
      await p.goto(BASE);
      await p.waitForSelector('#vistaPanel .patrimonio-neto');
      const r = await p.evaluate(() => ({
        titular: document.getElementById('monthHeadline').textContent,
        historial: document.getElementById('historyMonth').value,
        registro: document.getElementById('txDate').value,
      }));
      assert.match(r.titular, /noviembre/, `${zona}: ${r.titular}`);
      assert.equal(r.historial, '2026-11', zona);
      assert.equal(r.registro, '2026-11-30', zona);
      await contexto.close();
    }
  },
);

prueba('duplicar un movimiento del banco crea una copia manual que sí se concilia', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  await p.goto(BASE);
  await p.waitForSelector('#vistaPanel .patrimonio-neto');
  await tab(p, 'Ahorro');
  await p.click('#accFormToggle');
  await p.fill('#accName', 'Ahorros');
  await p.fill('#accBalance', '500000');
  await p.fill('#accUltimos4', '1234');
  await p.fill('#accUltimos4Debito', '5678');
  await p.click('#addAccBtn');
  await tab(p, 'Movs');
  const hoy = await p.inputValue('#txDate');
  const [a, m, d] = hoy.split('-');
  const alerta = (comercio) =>
    `Bancolombia: Compraste $18.000,00 en ${comercio} con tu T.Deb **5678, el ${d}/${m}/${a} a las 12:30.`;
  await p.locator('.subtab', { hasText: 'Importar' }).click();
  await p.getByLabel('Mensajes del banco').fill(alerta('ALMUERZO EJEMPLO'));
  await p.getByRole('button', { name: 'Importar mensajes' }).click();
  await p.waitForTimeout(300);
  const original = (await datos(p)).transactions.find((t) => t.amount === 18000);
  const duplicar = p.locator(`button[data-act="dup"][data-id="${original.id}"]`);
  await p.locator('#historyList details.fila', { has: duplicar }).locator('summary').click();
  await duplicar.click();
  await p.waitForTimeout(300);
  const copia = (await datos(p)).transactions.find((t) => t.amount === 18000 && t.id !== original.id);
  assert.equal(copia.origen, 'manual');
  assert.deepEqual(copia.fuentes, []);
  // Más tarde llega el mensaje real de ese segundo almuerzo: se propone conciliar, no se duplica.
  await p.locator('.subtab', { hasText: 'Importar' }).click();
  await p.getByLabel('Mensajes del banco').fill(alerta('OTRO ALMUERZO'));
  await p.getByRole('button', { name: 'Importar mensajes' }).click();
  await p.waitForTimeout(300);
  const nuevo = (await datos(p)).transactions.find(
    (t) => t.amount === 18000 && t.id !== original.id && t.id !== copia.id,
  );
  assert.equal(nuevo.conciliarCon, copia.id);
  await contexto.close();
});

prueba(
  'nombres e ids con HTML (de un respaldo o escritos por el usuario) se muestran como texto',
  async () => {
    const mal = '<img src=x data-inyectado=1><b data-inyectado=1>X</b>';
    const datosMal = datosReales();
    datosMal.pockets[0].name = `Bolsillo ${mal}`;
    datosMal.investments[0].entity = `CDT ${mal}`;
    datosMal.goals[0] = {
      ...datosMal.goals[0],
      id: 'g" data-inyectado="1',
      name: `Meta ${mal}`,
      pocketIds: ['p1'],
      investmentIds: ['i1'],
    };
    datosMal.accounts[0].name = `Cuenta ${mal}`;
    datosMal.tarjetas[0].alias = `Visa ${mal}`;
    const { pagina: p, contexto } = await nuevaPagina();
    await p.goto(BASE);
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
      JSON.stringify(datosMal),
    );
    await p.reload();
    await p.waitForSelector('#vistaPanel .patrimonio-neto');
    for (const t of ['Inicio', 'Movs', 'Tarjetas', 'Ahorro', 'Más']) {
      await tab(p, t);
      await p.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      assert.equal(await p.locator('[data-inyectado]').count(), 0, `HTML inyectado en ${t}`);
    }
    await contexto.close();
  },
);

prueba('modo discreto oculta toda cifra de dinero y el bloqueo con PIN es opaco', async () => {
  const d = datosReales();
  d.settings.discreto = true;
  const { pagina: p, contexto } = await nuevaPagina();
  await p.goto(BASE);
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
    JSON.stringify(d),
  );
  await p.reload();
  await p.waitForSelector('#vistaPanel .patrimonio-neto');
  for (const t of ['Inicio', 'Movs', 'Tarjetas', 'Ahorro', 'Más']) {
    await tab(p, t);
    const fugas = await p.evaluate(() => {
      const oculto = (e) => {
        for (let n = e; n; n = n.parentElement)
          if (window.getComputedStyle(n).filter.includes('blur')) return true;
        return false;
      };
      return [...document.querySelectorAll('header *, main *')]
        .filter(
          (e) =>
            e.offsetParent &&
            [...e.childNodes].some((n) => n.nodeType === 3 && /\$\s?\d/.test(n.textContent)),
        )
        .filter((e) => !oculto(e))
        .map((e) => e.textContent.trim().slice(0, 40));
    });
    assert.deepEqual(fugas, [], `cifras visibles en modo discreto (${t})`);
  }
  await tab(p, 'Más');
  await p.getByPlaceholder('4 a 8 dígitos').fill('2580');
  await p.getByRole('button', { name: 'Activar PIN' }).click();
  await p.waitForTimeout(500);
  await p.reload();
  await p.waitForSelector('input[aria-label="PIN"]');
  const fondo = await p.evaluate(
    () => window.getComputedStyle(document.getElementById('overlayPin')).backgroundColor,
  );
  assert.ok(!/rgba\(.*,\s*0?\.\d+\)/.test(fondo), `bloqueo translúcido: ${fondo}`);

  // Cinco PIN errados frenan los intentos, incluso el PIN correcto, aunque se recargue.
  const pin = p.locator('input[aria-label="PIN"]');
  const mensaje = p.locator('#overlayPin [role="alert"]');
  for (let i = 0; i < 5; i++) {
    await pin.fill('0000');
    await pin.press('Enter');
    await p.waitForFunction((n) => {
      const r = JSON.parse(localStorage.getItem('finanzas-pin-fallos') || '{}');
      return r.fallos === n;
    }, i + 1);
  }
  await mensaje.filter({ hasText: 'Espera 30 s' }).waitFor();
  await p.reload();
  await pin.fill('2580');
  await pin.press('Enter');
  await mensaje.filter({ hasText: 'Demasiados intentos' }).waitFor();
  assert.ok(!(await p.locator('#overlayPin').isHidden()), 'el freno dejó pasar el PIN');

  // Pasada la espera, el PIN correcto abre y borra el freno.
  await p.evaluate(() => {
    const r = JSON.parse(localStorage.getItem('finanzas-pin-fallos'));
    localStorage.setItem('finanzas-pin-fallos', JSON.stringify({ ...r, hasta: 0 }));
  });
  await pin.fill('2580');
  await pin.press('Enter');
  await p.locator('#overlayPin').waitFor({ state: 'hidden' });
  assert.equal(await p.evaluate(() => localStorage.getItem('finanzas-pin-fallos')), null);

  // Más de 2 minutos en segundo plano: al volver se pide el PIN otra vez.
  const cambiarVisibilidad = (estado, adelantoMs = 0) =>
    p.evaluate(
      ([e, ms]) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => e });
        if (ms) {
          const real = Date.now;
          Date.now = () => real() + ms;
        }
        document.dispatchEvent(new Event('visibilitychange'));
      },
      [estado, adelantoMs],
    );
  await cambiarVisibilidad('hidden');
  await cambiarVisibilidad('visible', 30_000);
  assert.ok(await p.locator('#overlayPin').isHidden(), 'se bloqueó tras solo 30 s fuera');
  await cambiarVisibilidad('hidden');
  await cambiarVisibilidad('visible', 3 * 60_000);
  await p.locator('#overlayPin').waitFor({ state: 'visible' });
  await pin.fill('2580');
  await pin.press('Enter');
  await p.locator('#overlayPin').waitFor({ state: 'hidden' });
  assert.equal((await datos(p)).settings.pinIteraciones, 600000, 'PIN nuevo con 600.000 iteraciones');

  // El tiempo se elige en Más › Seguridad: con 30 s, 40 s fuera ya bloquea.
  await tab(p, 'Más');
  await p.selectOption('#bloqueoSegundos', '30');
  await p.waitForSelector('text=Tiempo de bloqueo guardado');
  assert.equal((await datos(p)).settings.bloqueoSegundos, 30);
  await cambiarVisibilidad('hidden');
  await cambiarVisibilidad('visible', 20_000);
  assert.ok(await p.locator('#overlayPin').isHidden(), '20 s no alcanza');
  await cambiarVisibilidad('hidden');
  await cambiarVisibilidad('visible', 40_000);
  await p.locator('#overlayPin').waitFor({ state: 'visible' });
  await pin.fill('2580');
  await pin.press('Enter');
  await p.locator('#overlayPin').waitFor({ state: 'hidden' });

  // Un PIN de antes de 6.2 (200.000 iteraciones, sin pinIteraciones) abre y se rehace con 600.000.
  const legado = await datos(p);
  const { hash, sal } = await p.evaluate(async () => {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const clave = await crypto.subtle.importKey('raw', new TextEncoder().encode('2580'), 'PBKDF2', false, [
      'deriveBits',
    ]);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: sal, iterations: 200000, hash: 'SHA-256' },
      clave,
      256,
    );
    const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
    return { hash: b64(bits), sal: b64(sal) };
  });
  Object.assign(legado.settings, { pinHash: hash, pinSal: sal });
  delete legado.settings.pinIteraciones;
  await sembrar(p, JSON.stringify(legado));
  await p.reload();
  await pin.fill('2580');
  await pin.press('Enter');
  await p.locator('#overlayPin').waitFor({ state: 'hidden' });
  const migrado = (await datos(p)).settings;
  assert.equal(migrado.pinIteraciones, 600000, 'el PIN viejo se rehízo');
  assert.notEqual(migrado.pinHash, hash);
  await contexto.close();
});

prueba('traslado entre cuentas, abono a una deuda y buscador del historial', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  await p.goto(BASE);
  await p.waitForSelector('#vistaPanel .patrimonio-neto');
  await tab(p, 'Ahorro');
  for (const [nombre, tipo, saldo] of [
    ['Ahorros', 'Ahorros', '1000000'],
    ['Billetera', 'Efectivo', '0'],
  ]) {
    await p.click('#accFormToggle');
    await p.fill('#accName', nombre);
    await p.selectOption('#accType', tipo);
    await p.fill('#accBalance', saldo);
    await p.click('#addAccBtn');
    await p.waitForFunction(
      (n) => document.querySelectorAll('.acc-row').length === n,
      nombre === 'Ahorros' ? 1 : 2,
    );
  }

  // Traslado: mueve dinero entre cuentas propias y no es ingreso ni gasto.
  await tab(p, 'Movs');
  await p.locator('.type-pill.transfer').click();
  assert.equal(await p.locator('#txCategory').isVisible(), false, 'un traslado no lleva categoría');
  await p.fill('#txAmount', '200000');
  await p.selectOption('#txAccount', { label: 'Ahorros' });
  await p.selectOption('#txDestino', { label: 'Billetera' });
  await p.click('#addTxBtn');
  await p.waitForFunction(() => document.querySelectorAll('#historyList details.fila').length === 1);
  let d = await datos(p);
  const traslado = d.transactions.find((t) => t.type === 'transferencia');
  assert.equal(traslado.amount, 200000);
  assert.ok(
    traslado.accountId && traslado.cuentaDestinoId && traslado.accountId !== traslado.cuentaDestinoId,
  );
  assert.equal(await p.textContent('#headerTotalBalance'), '$1.000.000', 'el total no cambia');
  assert.equal(await p.textContent('#sumExpense'), '$0', 'no cuenta como gasto');

  // Abono a un préstamo: el capital baja la deuda y solo el interés es gasto.
  await tab(p, 'Tarjetas');
  const v = p.locator('#vistaTarjetas');
  await p.locator('summary', { hasText: 'Agregar deuda' }).click();
  await v.getByLabel('Nombre').fill('Libranza');
  await v.getByLabel('Saldo', { exact: true }).fill('4000000');
  await v.getByLabel('Tasa efectiva anual (%)').last().fill('18');
  await v.getByLabel('Pago mínimo', { exact: true }).fill('300000');
  await p.getByRole('button', { name: 'Guardar deuda' }).click();
  await p.locator('summary', { hasText: 'Registrar abono a Libranza' }).click();
  await v.getByLabel('Valor total que pagaste').fill('300000');
  await v.getByLabel('De ese valor, intereses').fill('20000');
  await p.getByRole('button', { name: 'Registrar abono' }).click();
  await p.waitForFunction(() => document.getElementById('vistaTarjetas').textContent.includes('$3.720.000'));
  d = await datos(p);
  assert.equal(d.transactions.find((t) => t.type === 'pago_deuda').amount, 280000);
  assert.equal(d.transactions.find((t) => t.type === 'interes').amount, 20000);
  await tab(p, 'Inicio');
  assert.equal(await p.textContent('#sumExpense'), '$20.000', 'solo el interés es gasto');
  assert.equal(await p.textContent('#headerTotalBalance'), '$700.000');
  assert.ok(
    (await p.textContent('#vistaHoy')).includes('Próximos pagos') === false,
    'la cuota del mes ya se abonó',
  );

  // Buscador y filtros del historial.
  await tab(p, 'Movs');
  await p.fill('#historySearch', 'libranza');
  await p.waitForFunction(() => document.querySelectorAll('#historyList details.fila').length === 2);
  await p.fill('#historySearch', '');
  await p.locator('#historyFilters .filtro', { hasText: 'Gastos' }).click();
  await p.waitForFunction(() => document.querySelectorAll('#historyList details.fila').length === 1);
  assert.ok((await p.textContent('#historySummary')).includes('salieron $20.000'));
  await contexto.close();
});

/** Guarda `json` como datos de la app y recarga. */
prueba('dentro de un iframe de otro sitio la app no se muestra (antimarcos)', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  COMPARTIDO.p = p;
  // Una página en blanco (otro origen) que mete la app en un marco.
  await p.setContent(`<iframe src="${BASE}" width="390" height="600"></iframe>`);
  const marco = await (await p.waitForSelector('iframe')).contentFrame();
  await marco.waitForLoadState('load');
  const visible = await marco.evaluate(() => window.getComputedStyle(document.documentElement).display);
  if (visible !== 'none') throw new Error(`la app se ve dentro del marco (display: ${visible})`);
  await contexto.close();
});

prueba('programado sin correo se registra solo una vez y el ajuste de saldo trae los intereses', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  COMPARTIDO.p = p;
  await p.goto(BASE);
  await tab(p, 'Ahorro');
  await p.click('#accFormToggle');
  await p.fill('#accName', 'Ahorros');
  await p.fill('#accBalance', '2000000');
  await p.click('#addAccBtn');
  await p.waitForSelector('.acc-row');

  // Programado con el día de hoy (Bogotá): se registra al guardarlo.
  const diaHoy = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', day: 'numeric' }).format(new Date()),
  );
  await tab(p, 'Más');
  const form = p.locator('#formProgramado');
  await form.locator('summary').click();
  await form.getByLabel('Nombre').fill('Arriendo');
  await form.getByLabel('Monto').fill('1200000');
  await form.getByLabel('Categoría').fill('Vivienda');
  await form.getByLabel('Día del mes').fill(String(diaHoy));
  await form.getByRole('button', { name: 'Guardar programado' }).click();
  await p.locator('#listaProgramados .programado', { hasText: 'Arriendo' }).waitFor();
  const programados = (d) => d.transactions.filter((t) => t.programadoId);
  let d = await datos(p);
  assert.equal(programados(d).length, 1, 'se registró hoy');
  assert.equal(programados(d)[0].amount, 1200000);
  await p.reload();
  await p.waitForSelector('#vistaPanel .patrimonio-neto');
  d = await datos(p);
  assert.equal(programados(d).length, 1, 'recargar no lo duplica');

  // Pausar y quitar.
  await tab(p, 'Más');
  const fila = p.locator('#listaProgramados .programado', { hasText: 'Arriendo' });
  await fila.getByRole('button', { name: 'Pausar' }).click();
  await fila.getByText('En pausa').waitFor();

  // Ajuste de saldo: el banco muestra 1234 pesos más (intereses).
  await tab(p, 'Ahorro');
  const cuenta = p.locator('#accountsList .acc-row').first();
  await cuenta.evaluate((d) => (d.open = true));
  await cuenta.locator('.aj-real').fill(String(2000000 - 1200000 + 1234));
  await cuenta.locator('.aj-btn').click();
  await p.click('#confirmOkBtn');
  await p.waitForFunction(() => document.body.textContent.includes('Saldo ajustado'));
  d = await datos(p);
  const ajuste = d.transactions.find((t) => t.origen === 'ajuste');
  assert.equal(ajuste.type, 'income');
  assert.equal(ajuste.amount, 1234);
  assert.equal(ajuste.category, 'Intereses');
  await cuenta.evaluate((d) => (d.open = true));
  await cuenta.locator('.aj-real').fill(String(2000000 - 1200000 + 1234));
  await cuenta.locator('.aj-btn').click();
  await p.waitForFunction(() => document.body.textContent.includes('ya coincide'));
  await contexto.close();
});

prueba(
  'Android: "atrás" cierra la ventana, vuelve de pestaña y el índice de Más lleva a cada sección',
  async () => {
    const { pagina: p, contexto } = await nuevaPagina();
    COMPARTIDO.p = p;
    await p.goto(BASE);
    await p.waitForSelector('#vistaPanel .patrimonio-neto');
    await tab(p, 'Tarjetas');
    await tab(p, 'Más');
    const visible = (sel) => p.locator(sel).first().isVisible();
    await p.goBack();
    await p.waitForFunction(() =>
      document.querySelector('[aria-current="page"]')?.textContent.includes('Tarjetas'),
    );
    await p.goBack();
    await p.waitForFunction(() =>
      document.querySelector('[aria-current="page"]')?.textContent.includes('Inicio'),
    );
    assert.ok(p.url().startsWith(BASE), 'sigue en la app');

    // Con una ventana abierta, "atrás" la cierra y no cambia de pestaña.
    await tab(p, 'Ahorro');
    await p.click('#accFormToggle');
    await p.fill('#accName', 'Ahorros');
    await p.fill('#accBalance', '1000');
    await p.click('#addAccBtn');
    const fila = p.locator('#accountsList .acc-row').first();
    await fila.evaluate((d) => (d.open = true));
    await fila.locator('.acc-del-btn').click();
    await p.locator('#confirmOverlay.show').waitFor();
    await p.goBack();
    await p.locator('#confirmOverlay.show').waitFor({ state: 'detached' });
    assert.ok(await visible('#accountsList .acc-row'), 'cancelar no borró la cuenta');
    assert.ok(
      await p.evaluate(() => document.querySelector('[aria-current="page"]').textContent.includes('Ahorro')),
      'sigue en Ahorro',
    );

    // Índice de Más.
    await tab(p, 'Más');
    const chips = p.locator('#indiceMas .chip-indice');
    assert.ok((await chips.count()) >= 8, 'una entrada por sección');
    await chips.filter({ hasText: 'Seguridad' }).click();
    await p.waitForFunction(() => {
      const t = [...document.querySelectorAll('.section-head h2')].find((h) => h.textContent === 'Seguridad');
      const y = t.getBoundingClientRect().top;
      return y >= 0 && y < 120;
    });
    await contexto.close();
  },
);

prueba('registro rápido en una línea, botón + y atajo del ícono (?rapido)', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  COMPARTIDO.p = p;
  await p.goto(BASE);
  await tab(p, 'Ahorro');
  await p.click('#accFormToggle');
  await p.fill('#accName', 'Ahorros');
  await p.fill('#accBalance', '500000');
  await p.click('#addAccBtn');
  await p.waitForSelector('.acc-row');

  // El + lleva al registro rápido con el cursor puesto.
  await tab(p, 'Inicio');
  await p.click('#fabRegistrar');
  await p.waitForFunction(() => document.activeElement?.id === 'entradaRapida');
  const entrada = p.locator('#entradaRapida');
  await entrada.fill('almuerzo');
  await p.locator('#previaRapida.error', { hasText: 'Falta el monto' }).waitFor();
  assert.ok(await p.locator('#seccionRapido button.btn-accent').isDisabled());
  await entrada.fill('almuerzo 18k ayer');
  await p.locator('#previaRapida', { hasText: 'Gasto' }).waitFor();
  await entrada.press('Enter');
  await p.waitForFunction(() => document.getElementById('entradaRapida').value === '');
  const d = await datos(p);
  const mov = d.transactions.find((t) => t.comercio === 'Almuerzo');
  assert.equal(mov.amount, 18000);
  assert.equal(mov.type, 'expense');

  // Atajo del ícono: abre directo en el registro rápido y limpia la URL.
  await p.goto(`${BASE}?rapido`);
  await p.waitForFunction(() => document.activeElement?.id === 'entradaRapida');
  assert.ok(!p.url().includes('rapido'), 'la URL queda limpia');
  await contexto.close();
});

prueba('confirmar en lote deja fuera el remitente no verificado y los posibles duplicados', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  COMPARTIDO.p = p;
  await p.goto(BASE);
  const d = datosReales();
  const cuentaId = d.accounts[0].id;
  const base = {
    type: 'expense',
    accountId: cuentaId,
    estado: 'pendiente_revision',
    fuentes: [],
    origen: 'gmail',
    category: 'Otros',
  };
  d.transactions.push(
    { ...base, id: 'l1', amount: 11000, date: '2026-12-01', comercio: 'UNO' },
    { ...base, id: 'l2', amount: 22000, date: '2026-12-02', comercio: 'DOS' },
    { ...base, id: 'l3', amount: 33000, date: '2026-12-03', comercio: 'FALSO', remitenteNoVerificado: true },
  );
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
    JSON.stringify(d),
  );
  await p.reload();
  await tab(p, 'Movs');
  const boton = p.locator('#confirmarLote');
  await boton.waitFor();
  assert.match(await boton.textContent(), /Confirmar 2 completos/);
  await boton.click();
  await p.click('#confirmOkBtn');
  await p.waitForFunction(() => !document.getElementById('confirmarLote'));
  const estados = Object.fromEntries(
    (await datos(p)).transactions.filter((t) => /^l\d$/.test(t.id)).map((t) => [t.id, t.estado]),
  );
  assert.deepEqual(estados, { l1: 'confirmado', l2: 'confirmado', l3: 'pendiente_revision' });
  await contexto.close();
});

async function sembrar(p, json) {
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
    json,
  );
  await p.reload();
}

prueba('copia cifrada grande (~700 movimientos): se descarga, se abre y apaga el recordatorio', async () => {
  const { pagina: p, contexto } = await nuevaPagina({ acceptDownloads: true });
  COMPARTIDO.p = p;
  await p.goto(BASE);
  await sembrar(p, JSON.stringify(datosReales({ cantidadExtra: 700 })));
  await p.waitForSelector('#vistaCopia .recordatorio-copia');
  assert.match(await p.textContent('#vistaCopia'), /Aún no has descargado ninguna copia/);
  await p.click('#vistaCopia .btn-accent');
  await p.waitForFunction(() => document.activeElement?.id === 'exportBtn');
  await p.fill('#exportClave', 'clave-de-prueba-larga');
  const [descarga] = await Promise.all([p.waitForEvent('download'), p.click('#exportBtn')]);
  const paquete = JSON.parse(readFileSync(await descarga.path(), 'utf8'));
  assert.equal(paquete.formato, 'finanzas-cifrado-v1');
  assert.ok(paquete.datos.length > 200_000, `la copia pesa ${paquete.datos.length} caracteres`);
  // Se abre con la misma clave, en el navegador (como al restaurar).
  const movimientos = await p.evaluate(async (pq) => {
    const { descifrar } = await import('./js/services/backup.js');
    return (await descifrar(pq, 'clave-de-prueba-larga')).transactions.length;
  }, paquete);
  assert.ok(movimientos > 700);
  await p.waitForFunction(() => !document.querySelector('#vistaCopia .recordatorio-copia'));
  assert.ok((await datos(p)).settings.ultimaCopia, 'anotó la fecha de la copia');
  await contexto.close();
});

prueba('bolsillo, meta, CDT, edición y reportes se arman sin HTML (también reportes viejos)', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  await p.goto(BASE);
  await tab(p, 'Ahorro');
  await p.click('#accFormToggle');
  await p.fill('#accName', 'Banco <b>uno</b>');
  await p.fill('#accBalance', '2000000');
  await p.click('#addAccBtn');
  await p.waitForSelector('.acc-row');

  // Bolsillo: crear, abonar y editar.
  await p.click('#pocketFormToggle');
  await p.fill('#pocketName', 'Viaje <img src=x>');
  await p.fill('#pocketBalance', '0');
  await p.click('#addPocketBtn');
  const bolsillo = p.locator('.pocket-row').first();
  await bolsillo.locator('summary').click();
  await bolsillo.locator('.mini-amt-input').fill('150000');
  await bolsillo.locator('.mini-abono-btn').click();
  await p.waitForFunction(() => document.querySelector('.pocket-row .bal')?.textContent.includes('150.000'));
  assert.equal(await p.locator('.pocket-row img').count(), 0, 'el nombre se ve como texto');
  assert.match(await bolsillo.locator('.name').textContent(), /Viaje <img src=x>/);
  await p.locator('.pocket-row').first().locator('summary').click();
  await p.locator('.pocket-row .pocket-edit-btn').first().click();
  assert.equal(await p.inputValue('#editPocketName'), 'Viaje <img src=x>');
  await p.fill('#editPocketName', 'Viaje a Brasil');
  await p.click('#editModalSaveBtn');
  await p.waitForSelector('.pocket-row >> text=Viaje a Brasil');

  // Meta que cuenta el bolsillo, con plan mensual, abono y edición.
  await p.click('#goalFormToggle');
  await p.fill('#goalName', 'Brasil');
  await p.fill('#goalTarget', '3000000');
  await p.fill('#goalDate', '2027-06-30');
  await p.check('.goal-pocket-check');
  await p.click('#addGoalBtn');
  const meta = p.locator('.goal-card').first();
  await meta.waitFor();
  assert.match(await meta.textContent(), /150\.000.*de.*3\.000\.000/s);
  assert.match(
    await meta.locator('.goal-plan').textContent(),
    /Necesitas ahorrar|Vas bien|Ajustado|En riesgo/,
  );
  assert.equal(await meta.locator('.goal-progress-fill').evaluate((e) => e.style.width), '5%');
  await meta.locator('details.detalle summary').click();
  await meta.locator('.mini-amt-input').fill('50000');
  await meta.locator('.mini-abono-btn').click();
  await p.waitForFunction(() => document.querySelector('.goal-card')?.textContent.includes('200.000'));
  await p.locator('.goal-card .goal-edit-btn').click();
  assert.equal(await p.isChecked('.edit-goal-pocket-check'), true, 'el bolsillo sigue elegido');
  assert.equal(await p.inputValue('#editGoalTarget'), '3000000');
  await p.click('#editModalCancelBtn');

  // CDT con su proyección neta y edición.
  await p.click('#invFormToggle');
  await p.fill('#invEntity', 'Banco CDT');
  await p.fill('#invAmount', '1000000');
  await p.fill('#invRate', '10');
  await p.fill('#invTerm', '12');
  await p.click('#addInvBtn');
  const cdt = p.locator('.inv-card').first();
  await cdt.waitFor();
  assert.match(await cdt.textContent(), /Recibirás al vencimiento \(neto\)\$\s?1\.09\d\.\d{3}/);
  await cdt.locator('.inv-edit-btn').click();
  assert.equal(await p.inputValue('#editInvRate'), '10');
  await p.click('#editModalCancelBtn');

  // Reporte: el análisis local sale con títulos, viñetas y negritas reales, sin "**".
  await tab(p, 'Más');
  await p.click('#genReportBtn');
  const reporte = p.locator('.report-card .ai-box').first();
  await reporte.waitFor();
  assert.equal(await reporte.locator('h3').first().textContent(), 'Diagnóstico del mes');
  assert.ok((await reporte.locator('li').count()) >= 1);
  assert.ok((await reporte.locator('b').count()) >= 1);
  assert.ok(!(await reporte.textContent()).includes('**'));

  // Un reporte guardado por una versión vieja (HTML) se rehace como texto, sin ejecutar nada.
  await p.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('finanzas-tracker-db', 1);
        r.onsuccess = () => {
          const st = r.result.transaction('kv', 'readwrite').objectStore('kv');
          const g = st.get('finance-data');
          g.onsuccess = () => {
            const d = JSON.parse(g.result);
            d.reports.push({
              id: 'viejo',
              monthKey: '2026-01',
              income: 1000000,
              expense: 400000,
              balance: 600000,
              savingsRate: 60,
              byCategory: { Comida: 400000 },
              aiHtml: '<img src=x onerror="window.__inyectado=1"><p>viejo</p>',
            });
            st.put(JSON.stringify(d), 'finance-data').onsuccess = res;
          };
        };
      }),
  );
  await p.reload();
  await tab(p, 'Más');
  await p.waitForSelector('.report-card >> text=Análisis local (sin IA)');
  assert.equal(await p.locator('#reportsList img').count(), 0);
  assert.equal(await p.evaluate(() => window.__inyectado), undefined);
  assert.equal(await p.locator('#reportsList p', { hasText: 'viejo' }).count(), 0);
  await contexto.close();
});

prueba('escalera de CDT: simula, cabe en 320 px y registra los CDT', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  await p.setViewportSize({ width: 320, height: 760 });
  await p.goto(BASE);
  await tab(p, 'Ahorro');
  await p.click('#escaleraDetalle summary');
  await p.fill('#escMonto', '10000000');
  await p.click('#escSimular');
  await p.waitForSelector('text=Escribe la tasa EA a 3 meses');
  const tasas = { 3: '8.5', 6: '9.2', 9: '9.6', 12: '10' };
  for (const [plazo, tasa] of Object.entries(tasas))
    await p.fill(`#escTasas input[data-plazo="${plazo}"]`, tasa);
  await p.click('#escSimular');
  await p.waitForSelector('.tabla-escalera tbody tr');
  assert.equal(await p.locator('.tabla-escalera tbody tr').count(), 4);
  assert.match(await p.locator('#escResultado').textContent(), /Cada 3 meses se libera un CDT/);
  const ancho = await p.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  assert.ok(ancho[0] <= ancho[1], `sin scroll horizontal: ${ancho}`);
  // Cambiar el intervalo conserva las tasas ya escritas de los plazos que se repiten.
  await p.selectOption('#escIntervalo', '6');
  assert.equal(await p.inputValue('#escTasas input[data-plazo="12"]'), '10');
  await p.selectOption('#escIntervalo', '3');
  await p.click('#escSimular');
  await p.click('#escRegistrar');
  await p.click('#confirmOkBtn');
  await p.waitForFunction(() => document.querySelectorAll('.inv-card').length === 4);
  const d = await datos(p);
  assert.deepEqual(
    d.investments.map((i) => [i.termMonths, i.amount, i.rate]),
    [
      [3, 2500000, 8.5],
      [6, 2500000, 9.2],
      [9, 2500000, 9.6],
      [12, 2500000, 10],
    ],
  );
  assert.deepEqual(d.settings.escalera.tasas, { 3: 8.5, 6: 9.2, 9: 9.6, 12: 10 }, 'recuerda las tasas');
  await contexto.close();
});

prueba('avisos de CDT por correo: el script recibe nombre y fecha, nunca montos', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  estado.avisos = null;
  await p.goto(BASE);
  await tab(p, 'Ahorro');
  await p.click('#invFormToggle');
  await p.fill('#invEntity', 'Banco Aviso');
  await p.fill('#invAmount', '4321000');
  await p.fill('#invRate', '9.75');
  await p.fill('#invTerm', '3');
  await p.click('#addInvBtn');
  await p.waitForSelector('.inv-card');
  await tab(p, 'Más');
  assert.equal(await p.locator('#vistaAvisosCdt').isHidden(), true, 'sin script no se ofrece');
  await p.locator('#vistaAjustesIngesta input[type=url]').fill(`${BASE}exec`);
  await p.locator('#vistaAjustesIngesta input[type=password]').fill(TOKEN_MOCK);
  await p.getByRole('button', { name: 'Probar conexión y activar' }).click();
  await p.check('#avisosCdtSwitch');
  await p.waitForFunction(() =>
    document.querySelector('#vistaAvisosCdt')?.textContent.includes('Próximo: Banco Aviso'),
  );
  for (let i = 0; i < 50 && !estado.avisos?.length; i++) await p.waitForTimeout(100);
  assert.equal(estado.avisos.length, 1);
  assert.deepEqual(Object.keys(estado.avisos[0]).sort(), ['fecha', 'id', 'nombre']);
  assert.equal(estado.avisos[0].nombre, 'Banco Aviso');
  assert.ok(
    !JSON.stringify(estado.avisos).includes('4321000') && !JSON.stringify(estado.avisos).includes('9.75'),
  );
  // Correo de prueba: confirma que los avisos llegan sin esperar un vencimiento.
  await p.click('#avisoPruebaBtn');
  await p.waitForSelector('text=Correo de prueba enviado a y***@ejemplo.com');
  assert.equal(estado.pruebasAviso, 1);
  // Al apagarlos, el script recibe una lista vacía.
  await p.uncheck('#avisosCdtSwitch');
  for (let i = 0; i < 50 && estado.avisos.length; i++) await p.waitForTimeout(100);
  assert.deepEqual(estado.avisos, []);
  await contexto.close();
});

prueba('copia automática en tu Google: cifrada, semanal y se restaura en otro celular', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  estado.copias = [];
  await p.goto(BASE);
  await tab(p, 'Ahorro');
  await p.click('#accFormToggle');
  await p.fill('#accName', 'Cuenta Secreta Nube');
  await p.fill('#accBalance', '777000');
  await p.click('#addAccBtn');
  await p.waitForSelector('.acc-row');
  await tab(p, 'Más');
  await p.waitForSelector('#vistaCopiaNube >> text=Conecta primero');
  await p.locator('#vistaAjustesIngesta input[type=url]').fill(`${BASE}exec`);
  await p.locator('#vistaAjustesIngesta input[type=password]').fill(TOKEN_MOCK);
  await p.getByRole('button', { name: 'Probar conexión y activar' }).click();
  await p.waitForSelector('#vistaCopiaNube input[aria-label="Frase para cifrar las copias"]');
  await p.fill('#vistaCopiaNube input[aria-label="Frase para cifrar las copias"]', 'corta');
  await p.click('#guardarFraseNube');
  await p.waitForSelector('text=al menos 12');
  await p.fill('#vistaCopiaNube input[aria-label="Frase para cifrar las copias"]', 'frase de prueba larga');
  await p.click('#guardarFraseNube');
  // Al guardar la frase se activa y hace la primera copia sola.
  await p.waitForFunction(() => document.querySelector('#vistaCopiaNube')?.textContent.includes('Última: '));
  await p.waitForFunction(
    () => !document.querySelector('#vistaCopiaNube')?.textContent.includes('Última: nunca'),
  );
  assert.equal(estado.copias.length, 1);
  const guardado = estado.copias[0].contenido;
  assert.ok(!guardado.includes('Cuenta Secreta Nube') && !guardado.includes('777000'), 'llega cifrada');
  const d = await datos(p);
  assert.ok(d.settings.copiaNube.ultima && d.settings.ultimaCopia, 'anota la fecha');
  // Justo después de la primera copia la app la baja y comprueba que se abre.
  await p.waitForSelector('#vistaCopiaNube >> text=Última copia verificada');
  assert.equal((await datos(p)).settings.copiaNube.verificada.cuentas, 1);
  // Si la copia guardada se daña, "Verificar" lo dice.
  const paquete = JSON.parse(estado.copias[0].contenido);
  paquete.datos = paquete.datos.slice(0, -8) + 'AAAAAAAA';
  estado.copias[0].contenido = JSON.stringify(paquete);
  await p.click('#verificarCopiaNube');
  await p.waitForSelector('#vistaCopiaNube [role=alert] >> text=No se pudo abrir la última copia');
  estado.copias[0].contenido = guardado;
  await contexto.close();

  // "Otro celular": navegador limpio, sin la frase guardada.
  const otro = await nuevaPagina();
  const q = otro.pagina;
  await q.goto(BASE);
  await tab(q, 'Más');
  await q.locator('#vistaAjustesIngesta input[type=url]').fill(`${BASE}exec`);
  await q.locator('#vistaAjustesIngesta input[type=password]').fill(TOKEN_MOCK);
  await q.getByRole('button', { name: 'Probar conexión y activar' }).click();
  await q.click('#vistaCopiaNube button:has-text("Ver copias guardadas")');
  await q.waitForSelector('#vistaCopiaNube button:has-text("Restaurar")');
  await q.fill('#vistaCopiaNube input[aria-label="Frase para abrir la copia"]', 'frase equivocada!!');
  await q.click('#vistaCopiaNube button:has-text("Restaurar")');
  await q.waitForSelector('text=Clave incorrecta');
  await q.fill('#vistaCopiaNube input[aria-label="Frase para abrir la copia"]', 'frase de prueba larga');
  await q.click('#vistaCopiaNube button:has-text("Restaurar")');
  await q.click('#confirmOkBtn');
  await tab(q, 'Ahorro');
  await q.waitForSelector('.acc-row >> text=Cuenta Secreta Nube');
  assert.equal((await datos(q)).settings.ingesta.token, TOKEN_MOCK, 'conserva la conexión de este celular');
  await otro.contexto.close();
});

prueba('Face ID / huella: se activa sobre el PIN, abre la app y si falla queda el PIN', async () => {
  const { pagina: p, contexto } = await nuevaPagina();
  COMPARTIDO.p = p;
  // WebAuthn no acepta una IP como sitio: esta prueba entra por "localhost".
  const local = BASE.replace('127.0.0.1', 'localhost');
  const cdp = await contexto.newCDPSession(p);
  // Chrome solo atiende WebAuthn en la pestaña con el foco; las otras pruebas dejan pestañas abiertas.
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await p.goto(local);
  await tab(p, 'Más');
  // Sin PIN no se ofrece: Face ID siempre va con el PIN de respaldo.
  await p.waitForSelector('#vistaAjustes >> text=Activa primero un PIN');
  await p.fill('#vistaAjustes input[placeholder="4 a 8 dígitos"]', '2468');
  await p.click('#vistaAjustes button:has-text("Activar PIN")');
  await p.click('#vistaAjustes button:has-text("Entrar con huella o rostro")');
  await p.waitForSelector('#vistaAjustes button:has-text("Dejar de usar huella o rostro")');
  const bio = (await datos(p)).settings.biometria;
  assert.ok(bio?.id && bio?.clave, 'guardó la llave pública');

  // Al volver a abrir, entra solo con la biometría.
  await p.reload();
  await p.waitForFunction(() => document.getElementById('overlayPin').hidden);

  // Si el equipo no verifica a la persona, la app sigue cerrada y el PIN la abre.
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  await p.reload();
  await p.waitForSelector('#overlayPin:not([hidden]) #entrarBiometria');
  await p.waitForTimeout(800);
  assert.equal(await p.locator('#overlayPin').isHidden(), false, 'sin verificación no abre');
  await p.fill('#overlayPin input[type=password]', '2468');
  await p.click('#overlayPin button:has-text("Entrar con PIN")');
  await p.waitForFunction(() => document.getElementById('overlayPin').hidden);
  await contexto.close();
});

prueba(
  'Android: la huella espera el toque, crea llave de acceso y avisa si la llave es antigua',
  async () => {
    const ANDROID =
      'Mozilla/5.0 (Linux; Android 15; 24117RK2CG) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
    const { pagina: p, contexto } = await nuevaPagina({ userAgent: ANDROID });
    COMPARTIDO.p = p;
    const local = BASE.replace('127.0.0.1', 'localhost');
    const cdp = await contexto.newCDPSession(p);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        ctap2Version: 'ctap2_1',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    await p.goto(local);
    await tab(p, 'Más');
    await p.fill('#vistaAjustes input[placeholder="4 a 8 dígitos"]', '2468');
    await p.click('#vistaAjustes button:has-text("Activar PIN")');
    await p.waitForSelector('#vistaAjustes >> text=una sola vez el código del celular');
    await p.click('#vistaAjustes button:has-text("Entrar con huella")');
    await p.waitForSelector('#vistaAjustes button:has-text("Dejar de usar huella")');
    let bio = (await datos(p)).settings.biometria;
    assert.equal(bio.tipo, 'llave-acceso');
    const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
    assert.equal(credentials.length, 1);
    assert.equal(credentials[0].isResidentCredential, true, 'es una llave de acceso (descubrible)');
    assert.equal(await p.locator('#notaLlaveAntigua').count(), 0);

    // Al abrir, no salta el aviso de Android: espera el toque en "Entrar con huella".
    await p.reload();
    await p.waitForSelector('#overlayPin:not([hidden]) #entrarBiometria');
    await p.waitForTimeout(1000);
    assert.equal(await p.locator('#overlayPin').isHidden(), false, 'no se lanzó solo');
    assert.equal(await p.locator('#avisoLlaveAntigua').count(), 0);
    await p.click('#entrarBiometria');
    await p.waitForFunction(() => document.getElementById('overlayPin').hidden);

    // Una llave de antes de 6.5 (sin "tipo"): se avisa y se puede volver a registrar.
    const viejos = await datos(p);
    delete viejos.settings.biometria.tipo;
    await sembrar(p, JSON.stringify(viejos));
    await p.waitForSelector('#overlayPin:not([hidden]) #avisoLlaveAntigua');
    await p.fill('#overlayPin input[type=password]', '2468');
    await p.click('#overlayPin button:has-text("Entrar con PIN")');
    await p.waitForFunction(() => document.getElementById('overlayPin').hidden);
    await tab(p, 'Más');
    await p.waitForSelector('#notaLlaveAntigua');
    await p.click('#reRegistrarBiometria');
    await p.waitForFunction(() => !document.getElementById('notaLlaveAntigua'));
    bio = (await datos(p)).settings.biometria;
    assert.equal(bio.tipo, 'llave-acceso');
    await contexto.close();
  },
);

// Lo que queda guardado tal cual en el celular (sin interpretar).
const crudo = (p) =>
  p.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('finanzas-tracker-db', 1);
        r.onsuccess = () => {
          const g = r.result.transaction('kv').objectStore('kv').get('finance-data');
          g.onsuccess = () => res({ idb: g.result ?? '', ls: localStorage.getItem('finance-data') ?? '' });
        };
      }),
  );
const sinCopia = () => {
  const d = datosReales();
  delete d.settings.ultimaCopia;
  return JSON.stringify(d);
};
const CUENTA = 'Bancolombia Ahorros Nómina Principal';

prueba(
  'cifrado con PIN: exige copia y PIN, guarda ilegible, abre con PIN y "Olvidé el PIN" borra',
  async () => {
    const { pagina: p, contexto } = await nuevaPagina({ acceptDownloads: true });
    COMPARTIDO.p = p;
    await p.goto(BASE);
    await sembrar(p, sinCopia());
    await tab(p, 'Más');
    await p.waitForSelector('#vistaAjustes >> text=Activa un PIN para poder cifrar');
    await p.fill('#vistaAjustes input[placeholder="4 a 8 dígitos"]', '2468');
    await p.click('#vistaAjustes button:has-text("Activar PIN")');

    // Sin copia reciente no cifra.
    await p.fill('#pinCifrar', '2468');
    await p.click('#cifrarDatos');
    await p.waitForSelector('text=Primero haz una copia');
    assert.ok((await crudo(p)).idb.includes(CUENTA), 'nada cambió');

    // Con copia descargada, pero con otro PIN, tampoco.
    const descarga = p.waitForEvent('download');
    await p.click('#exportBtn');
    await descarga;
    await p.waitForSelector('#vistaCifrado:not(:has-text("Necesitas una copia"))');
    await p.fill('#pinCifrar', '1111');
    await p.click('#cifrarDatos');
    await p.waitForSelector('text=Ese no es tu PIN');

    await p.fill('#pinCifrar', '2468');
    await p.click('#cifrarDatos');
    await p.waitForSelector('#vistaCifrado >> text=Datos cifrados en este celular. Se abren con tu PIN.');
    let guardado = await crudo(p);
    for (const texto of [guardado.idb, guardado.ls]) {
      assert.ok(texto.includes('finanzas-local-v1'), 'quedó en el formato cifrado');
      assert.ok(!texto.includes(CUENTA) && !texto.includes('Nequi'), 'sin nombres legibles');
    }

    // Un cambio después de cifrar se guarda cifrado.
    await p.check('#vistaAjustes .campo-check input');
    guardado = await crudo(p);
    assert.ok(guardado.idb.includes('finanzas-local-v1') && !guardado.idb.includes('"discreto"'));

    // Al abrir: PIN equivocado no entra; el correcto sí, sin pedirlo dos veces.
    await p.reload();
    await p.waitForSelector('#overlayPin:not([hidden]) >> text=Tus datos están cifrados');
    await p.fill('#pinCifrado', '9999');
    await p.click('#entrarPinCifrado');
    await p.waitForSelector('#mensajeCifrado >> text=PIN incorrecto');
    await p.fill('#pinCifrado', '2468');
    await p.click('#entrarPinCifrado');
    await p.waitForFunction(() => document.getElementById('overlayPin').hidden);
    await tab(p, 'Ahorro');
    await p.waitForSelector(`.acc-row >> text=${CUENTA}`);

    // Olvidé el PIN: pide BORRAR y deja la app vacía.
    await p.reload();
    await p.click('#olvidePin');
    await p.click('#borrarCifrados');
    await p.waitForSelector('#overlayPin >> text=Escribe BORRAR para confirmar');
    await p.fill('#confirmarBorrado', 'borrar');
    await Promise.all([p.waitForEvent('load'), p.click('#borrarCifrados')]);
    await p.waitForFunction(() => document.documentElement.classList.contains('app-lista'));
    assert.equal(await p.locator('#overlayPin').isHidden(), true, 'sin datos no hay nada que abrir');
    assert.equal((await crudo(p)).idb.includes(CUENTA), false);
    await contexto.close();
  },
);

for (const conPrf of [true, false]) {
  prueba(
    `cifrado + huella ${conPrf ? 'con' : 'sin'} PRF: ${conPrf ? 'la huella abre los datos' : 'avisa y pide el PIN'}`,
    async () => {
      const { pagina: p, contexto } = await nuevaPagina({ acceptDownloads: true });
      COMPARTIDO.p = p;
      const local = BASE.replace('127.0.0.1', 'localhost');
      const cdp = await contexto.newCDPSession(p);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await cdp.send('WebAuthn.enable');
      const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          ctap2Version: 'ctap2_1',
          transport: 'internal',
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
          hasPrf: conPrf,
        },
      });
      await p.goto(local);
      await sembrar(p, sinCopia());
      await tab(p, 'Más');
      await p.fill('#vistaAjustes input[placeholder="4 a 8 dígitos"]', '2468');
      await p.click('#vistaAjustes button:has-text("Activar PIN")');
      await p.click('#vistaAjustes button:has-text("Entrar con huella o rostro")');
      await p.waitForSelector('#vistaAjustes button:has-text("Dejar de usar huella o rostro")');
      const descarga = p.waitForEvent('download');
      await p.click('#exportBtn');
      await descarga;
      // La pantalla se vuelve a pintar tras la copia: escribir antes perdería el PIN.
      await p.waitForSelector('#vistaCifrado:not(:has-text("Necesitas una copia"))');
      await p.fill('#pinCifrar', '2468');
      await p.click('#cifrarDatos');
      if (conPrf) {
        await p.waitForSelector('#vistaCifrado >> text=Se abren con tu PIN o huella o rostro');
        const sobre = JSON.parse((await crudo(p)).idb);
        assert.ok(sobre.huella?.id && sobre.huella?.salPrf, 'guardó la segunda llave');
        // Al abrir entra solo con la huella, y los datos están.
        await p.reload();
        await p.waitForFunction(() => document.getElementById('overlayPin').hidden);
        await tab(p, 'Ahorro');
        await p.waitForSelector(`.acc-row >> text=${CUENTA}`);
        // Si la huella no verifica, el PIN sigue abriendo.
        await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
        await p.reload();
        await p.waitForSelector('#overlayPin:not([hidden]) #entrarHuellaCifrado');
        await p.waitForTimeout(800);
        assert.equal(await p.locator('#overlayPin').isHidden(), false);
        await p.fill('#pinCifrado', '2468');
        await p.click('#entrarPinCifrado');
        await p.waitForFunction(() => document.getElementById('overlayPin').hidden);
        // Quitar el PIN deja de cifrar y conserva los datos.
        await tab(p, 'Más');
        await p.click('#vistaAjustes button:has-text("Quitar PIN")');
        await p.waitForSelector('#confirmText >> text=dejarán de estar cifrados');
        await p.click('#confirmOkBtn');
        await p.waitForSelector('#vistaAjustes >> text=Activa un PIN para poder cifrar');
        assert.ok((await crudo(p)).idb.includes(CUENTA), 'datos legibles otra vez');
        await p.reload();
        await p.waitForFunction(() => document.getElementById('overlayPin').hidden);
      } else {
        await p.waitForSelector('text=no permite abrirlos con huella o rostro');
        await p.waitForSelector('#vistaCifrado >> text=Se abren con tu PIN.');
        await p.waitForSelector('#vistaCifrado button:has-text("Abrir los datos con huella o rostro")');
        await p.reload();
        await p.waitForSelector('#overlayPin:not([hidden]) #pinCifrado');
        assert.equal(
          await p.locator('#entrarHuellaCifrado').count(),
          0,
          'sin PRF no ofrece la huella al abrir',
        );
        await p.fill('#pinCifrado', '2468');
        await p.click('#entrarPinCifrado');
        await p.waitForFunction(() => document.getElementById('overlayPin').hidden);
      }
      await contexto.close();
    },
  );
}

let fallos = 0;
// SMOKE_SOLO=texto corre solo las pruebas cuyo nombre lo contiene (para depurar).
const SOLO = process.env.SMOKE_SOLO;
for (const [nombre, fn] of pruebas) {
  if (SOLO && !nombre.includes(SOLO)) continue;
  try {
    await fn();
    console.log(`✔ ${nombre}`);
  } catch (err) {
    fallos++;
    console.error(`✖ ${nombre}\n  ${err.message}`);
    if (COMPARTIDO.p && SALIDA)
      await COMPARTIDO.p
        .screenshot({ path: join(SALIDA, `fallo-${fallos}.png`), fullPage: true })
        .catch(() => {});
  }
}
if (errores.length) {
  fallos++;
  console.error('✖ Errores en el navegador:\n' + [...new Set(errores)].join('\n'));
}
await navegador.close();
servidor.close();
console.log(fallos ? `${fallos} fallo(s)` : 'Humo correcto');
process.exit(fallos ? 1 : 0);
