# Finanzas Tracker

PWA de finanzas personales para Colombia. Los datos viven en tu dispositivo: sin backend ni servidor propio. Lo único que sale del celular es una copia **cifrada** (si la activas) hacia tu propia cuenta de Google.

Publicada en GitHub Pages: <https://alejandroperez8.github.io/finanzas-tracker/>.

## Qué hace

- Cuentas, bolsillos, metas de ahorro y CDT, con saldos que se recalculan solos a partir del historial de movimientos (nada se guarda como número suelto).
- **Ingesta automática de Bancolombia** (correos de Gmail): reconoce los mensajes del banco, los categoriza y los concilia, sin copiar nada a mano.
- **Tarjetas y deudas**: cupos, ciclos de corte y pago, amortización de cuota fija real (sistema francés), y simulador avalancha/bola de nieve para decidir cómo pagar más rápido.
- **Comparador con CDT**: qué conviene más, pagar la tarjeta o invertir, con la retención de impuestos ya incluida en la cuenta.
- **Salud financiera y gasto diario**: puntaje de 0 a 100, fondo de emergencia, tasa de ahorro, uso de tarjetas y carga de deuda con meta y qué hacer, más cuánto puedes gastar hoy sin pasarte del mes.
- **Análisis del mes**: cierre estimado del gasto, cada categoría frente a su promedio, próximos pagos de 30 días y evolución del patrimonio neto.
- **Tema claro y oscuro**, tipografía e iconos propios: no pide nada a servidores externos.
- Reportes mensuales con análisis local (sin IA, sin conexión) y exportación lista para Power BI.
- **Copia automática cifrada** cada semana en tu Google (la misma hoja privada del script de ingesta), **verificada cada mes**, para no perder nada si pierdes el celular.
- **Simulador de escalera de CDT** y **avisos por correo** cuando un CDT está por vencer.
- Seguridad pensada desde el diseño: CSP estricta sin `innerHTML` con datos del usuario, PIN con **Face ID / huella**, **cifrado opcional de los datos en el celular** (6.5), modo discreto, verificación DKIM de los correos del banco y copias cifradas. Ver [Seguridad](docs/SEGURIDAD.md).

## Capturas

Con datos inventados (`npm run capturas` las vuelve a generar).

| Inicio | Movimientos | Tarjetas | Ahorro | Tema oscuro |
|---|---|---|---|---|
| ![Inicio](capturas/inicio.png) | ![Movimientos](capturas/movs.png) | ![Tarjetas](capturas/tarjetas.png) | ![Ahorro](capturas/ahorro.png) | ![Inicio en tema oscuro](capturas/inicio-oscuro.png) |

## Ejecutar
```bash
npm install
npm start        # App y mock del script en http://localhost:8787/
npm run check    # Lint, pruebas y cobertura (≥ 85 % en domain y services)
npm run test:smoke   # Navegador real (ajusta CHROMIUM si hace falta), incluye 320/360/390 px
npm run test:vivo    # Verificación de punta a punta contra el sitio publicado
npm run build        # dist/: lo que se publica (empaquetado y minificado)
SMOKE_RAIZ=dist npm run test:smoke   # Humo contra dist/
npm run release -- 6.5.0   # Prepara una versión (ver abajo)
npm run capturas     # Capturas del README con datos inventados
```
Para producción sirve la carpeta en HTTPS (GitHub Pages sirve tal cual).

GitHub Actions corre lint, pruebas, humo en Chrome y Lighthouse en cada cambio, y además **todos
los días a las 6:17 a. m.** (más una verificación del sitio publicado). Si algo falla, GitHub te
avisa por correo.

## Documentación
- [Conectar la ingesta](docs/GUIA_INGESTA.md)
- [Contrato del endpoint](docs/API_INGESTA.md)
- [Arquitectura](docs/ARQUITECTURA_ACTUAL.md) y [decisiones](docs/DECISIONES.md)
- [Seguridad](docs/SEGURIDAD.md)
- [Power BI](docs/EXPORT_POWERBI.md)
- [Dominio propio](docs/DOMINIO_PROPIO.md) (cabeceras de seguridad reales)
- [Hoja de ruta](docs/ROADMAP.md), [cambios](CHANGELOG.md) e [historia](docs/historia/)

Los formatos de mensajes se editan en `js/parsers/bancolombia/patrones.json`, sin tocar código.

## Estructura

```
finanzas-tracker/
├── index.html, manifest.json, service-worker.js
├── css/                    tokens y base (styles.css) y componentes (componentes.css)
├── fonts/                  tipografía Manrope servida por la app
├── js/
│   ├── app.js              arranque y renderAll
│   ├── pantallas/          pantallas originales, una por archivo (cuentas, metas, CDT, historial...)
│   ├── db.js               IndexedDB con respaldo en localStorage
│   ├── domain/             reglas de dinero puras: montos, fechas, tarjetas, deudas, presupuesto, salud, análisis
│   ├── parsers/            reconocimiento de mensajes; formatos en bancolombia/patrones.json
│   ├── services/           ingesta, sincronización, deduplicación, respaldos, exportes
│   └── ui/                 pantallas (inicio, tarjetas, revisión de movimientos) e iconos
├── data/comercios.json     diccionario comercio → categoría
├── integraciones/apps_script/  script de Gmail y su mock local
├── scripts/                release (versión + APP_SHELL + modulepreload) y capturas
├── tests/                  unitarias, integración y humo en navegador
├── capturas/               imágenes del README (datos inventados)
├── _headers                cabeceras de seguridad para Cloudflare Pages (GitHub Pages las ignora)
├── lighthouserc.json       presupuestos de velocidad y accesibilidad
└── docs/                   arquitectura, contrato, seguridad, decisiones; historia/ para lo viejo
```

### Asociar mensajes a tus cuentas
En cada cuenta registra **dos** juegos de dígitos: los últimos 4 de la cuenta (aparecen en
transferencias, pagos QR y recargas) y los de la **tarjeta débito** (aparecen como `T.Deb **1234`
en compras y retiros). Para que un retiro en cajero se registre solo, crea además una cuenta de
tipo **Efectivo**: el retiro mueve el dinero del banco a efectivo y no cuenta como gasto.

## Publicar en GitHub Pages

1. Crea un repositorio en GitHub (o usa el que ya tienes).
2. Sube **todos** los archivos de esta carpeta a la raíz del repositorio,
   **conservando la carpeta `icons/`** (no subas los PNG sueltos en la raíz).
3. Ve a **Settings → Pages**.
4. En **Build and deployment**, selecciona **Deploy from a branch**.
5. Selecciona la rama `main` y la carpeta `/ (root)`.
6. Guarda y espera el despliegue (puede tardar 1-2 minutos).
7. Abre la URL HTTPS que te entregue GitHub Pages.

Las rutas del `manifest.json` y del `service-worker.js` son relativas (`./`),
así que funcionan igual si tu sitio queda en `usuario.github.io` o en
`usuario.github.io/nombre-repo/` — no hace falta cambiar nada según el nombre
del repositorio.

## Instalación en el celular

- **Android (Chrome/Edge):** abre la URL, el navegador debería ofrecer
  "Instalar app" automáticamente, o puedes buscarlo en el menú ⋮.
- **iPhone/iPad (Safari):** botón compartir → "Añadir a pantalla de inicio".

## Publicar una versión

```bash
npm run release -- 6.5.0      # o --revisar para ver qué cambiaría sin escribir
```
Cambia la versión en `package.json`, `package-lock.json`, `service-worker.js` y `js/ui/panel.js`,
rehace `APP_SHELL` (lo que la app guarda para abrir sin conexión) y la lista de módulos que
`index.html` precarga, a partir de los archivos reales. Escribe en `CHANGELOG.md` qué cambió (el
script avisa si falta) y corre `npm run check` y `npm run test:smoke`. Una prueba falla si alguno de
esos archivos quedó desactualizado, así que no se puede publicar a medias.

Al unir a `main`, GitHub Actions (`publicar.yml`) arma `dist/`, corre las pruebas contra él y lo
publica. En el celular aparece "Hay una versión nueva" → **Actualizar**. Además, `version.yml` publica
la versión en GitHub (pestaña **Releases**, etiqueta `vX.Y.Z`) con sus notas del CHANGELOG.

La rama `main` está protegida: solo se une un PR si pasan `check`, `smoke` y `lighthouse`.

## Sobre tus datos

Los datos se guardan **en tu dispositivo** (IndexedDB con respaldo en localStorage). Si cambias de
celular o borras los datos del navegador, se pierden, salvo que tengas una copia:

- **Copia automática en tu Google** (Más > Recordatorios y copias): cada 7 días la app cifra todo en el
  celular con una frase tuya y lo guarda en la pestaña "Copias" de la hoja privada del script de
  ingesta. Google solo ve texto cifrado. Se conservan las 4 más recientes. **Anota la frase**: sin
  ella, la copia no se puede abrir en otro celular.
- **Copia manual**: descarga un archivo (cifrado si escribes una clave) desde la misma sección.

Cada 30 días la app baja la última copia de tu Google, la descifra y la valida sin tocar tus datos:
verás "Última copia verificada" o una alerta si algo falla.
