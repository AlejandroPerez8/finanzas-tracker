# Cambios

## 6.5.1
### Nuevo
- **Tiempo de bloqueo a tu gusto** (Más › Seguridad, con PIN activo): volver a pedir el PIN o la
  huella tras 30 s, 1, 2 (como antes), 5 o 15 minutos fuera de la app. El mínimo es 30 s para que
  el aviso de la huella o el selector de archivos no vuelvan a bloquearla.

### Repositorio
- Cada versión nueva que llega a `main` se publica sola en GitHub (Releases, `vX.Y.Z`) con sus
  notas del CHANGELOG (`.github/workflows/version.yml`, `scripts/notas_version.mjs`).
- Rama `main` protegida: solo se une un PR si pasan `check`, `smoke` y `lighthouse`.
- Alertas y actualizaciones de seguridad de Dependabot activadas.
- Cloudflare Pages retirado: la app vive solo en GitHub Pages (después se borraron `_headers` y
  `docs/DOMINIO_PROPIO.md`).

## 6.5.0
### Arreglado
- **Android pedía el código del celular en vez de la huella.** Dos causas: la app abría el aviso
  de Android apenas arrancaba, sin un toque, y usaba una llave "no descubrible", que en Android
  va por el camino antiguo de Google Play Services. Ahora en Android el aviso solo se abre al tocar
  **Entrar con huella**, y la llave nueva es una **llave de acceso** del Administrador de
  contraseñas de Google (la misma que usa la huella y la que permite abrir los datos cifrados).
  Si tu huella usa la llave antigua, Más › Seguridad muestra **Volver a registrar huella**.

### Nuevo
- **Cifrar los datos en este celular** (Ajustes › Seguridad, opcional): todo queda ilegible en el
  almacenamiento del navegador, incluidos el token del script y la frase de las copias. Se abre
  con el PIN o, si el celular lo permite (WebAuthn PRF), con la huella. Exige PIN y una copia de
  las últimas 24 h; al activar se comprueba leyendo y descifrando antes de borrar los respaldos
  sin cifrar. Quitar el PIN o "Dejar de cifrar" vuelven a guardar sin cifrar.
- **"Olvidé el PIN"** en la pantalla de datos cifrados: borra los datos de este celular (hay que
  escribir BORRAR) para recuperarlos desde la copia.
- Límites explicados en `docs/SEGURIDAD.md`: con un PIN corto el cifrado se puede romper por
  fuerza bruta fuera del navegador.

### Por dentro
- `js/services/cifrado_local.js` (clave de datos envuelta por PIN y por huella),
  `js/ui/desbloqueo.js`, `js/services/freno_pin.js` (freno a intentos compartido).
- Pruebas nuevas: cifrado (PIN correcto/incorrecto, huella, datos alterados), base de datos
  cifrada (activar, reabrir, migrar cifrado, borrar) y tres pruebas en Chrome con autenticador
  virtual con y sin PRF.

## 6.4.1
- **"Enviar correo de prueba"** en Avisos de CDT por correo: el script te escribe en el momento,
  así sabes que los avisos llegan (y si caen en spam) sin esperar a que venza un CDT. Como mucho
  uno cada 5 minutos; la app muestra a qué dirección salió, enmascarada (j***@gmail.com).
- Hay que pegar el `Code.gs` nuevo y volver a implementarlo.

## 6.4.0
### Nuevo
- **Simulador de escalera de CDT** (Ahorro > Inversiones): repartes un monto en varios CDT que
  vencen uno cada 1, 2, 3, 6 o 12 meses, con la tasa de cada plazo. Muestra cuánto recibes en cada
  vencimiento (neto, con la misma fórmula y retención que los CDT registrados), la tasa promedio y
  la comparación con poner todo al plazo corto o al largo. Si ya los abriste, los registra.
- **Avisos de CDT por correo**: tu script de Google te escribe a 7 días, 1 día y el mismo día del
  vencimiento, aunque no abras la app. Al script solo llegan nombre y fecha; no pide permisos nuevos.
- **La copia en tu Google se verifica cada 30 días**: la app la baja, la descifra, la valida y la
  migra en memoria, sin tocar tus datos. "Última copia verificada" o una alerta clara; botón
  "Verificar" para hacerlo a mano.

### Por dentro
- **`js/app.js` partido en `js/pantallas/`**, una pantalla por archivo (de 2.451 líneas a 68 en
  `app.js`). Se movió cada sentencia tal cual y se comprobó que las 127 quedaron idénticas.
  Prueba nueva que revisa que todo `import` apunte a un archivo y nombre que existan.
- **Publicación empaquetada y minificada**: `npm run build` arma `dist/` (un solo archivo de JS en
  vez de ~60 módulos; 434 KB → 222 KB). Lighthouse: LCP 2,8 s → 2,0 s, rendimiento 97–99. Las
  pruebas en Chrome corren también contra `dist/`, y `publicar.yml` no publica si fallan.
- Hay que pegar el `Code.gs` nuevo (avisos) y volver a implementarlo.

## 6.3.0
### Copia automática en tu Google
- **Cada 7 días la app guarda sola una copia cifrada** en la pestaña "Copias" de la hoja privada del
  script de ingesta. Se cifra en el celular (AES-GCM) con una frase tuya; el script rechaza todo lo
  que no llegue cifrado y conserva las 4 más recientes. No pide ningún permiso nuevo a Google.
- En **Más > Recordatorios y copias**: activar, "Copiar ahora", "Ver copias guardadas" y
  restaurar en otro celular con la frase. La frase nunca viaja dentro de una copia.
- Hay que pegar el `Code.gs` nuevo y volver a implementarlo (docs/GUIA_INGESTA.md, paso 5b).

### Más seguro
- **`js/app.js` ya no usa `innerHTML`**: cuentas, bolsillos, metas, CDT, historial, edición,
  gráficos y reportes se arman con nodos. El análisis local del mes se guarda como texto, y los
  reportes viejos guardados como HTML se rehacen al abrirlos sin interpretar ese HTML.
- `_headers` listo para Cloudflare Pages (`frame-ancestors`, HSTS y más) y guía "Dominio propio"
  (ambos retirados después de 6.5.1, cuando se descartó Cloudflare).
- Las pruebas usan una tarjeta y un cajero inventados en lugar de datos que parecían reales.

### Más rápida
- **La pantalla ya no salta al abrir** (Lighthouse: CLS de 0,33 a 0,01): solo se ve Inicio mientras
  carga y el contenido aparece completo de una vez.
- Los módulos se precargan en paralelo (`modulepreload`). Rendimiento en Lighthouse: de 79 a 95.

### Para publicar sin olvidos
- `npm run release -- x.y.z` cambia la versión en los 4 archivos y rehace `APP_SHELL` y los
  `modulepreload` desde los archivos reales; una prueba falla si algo quedó desactualizado.
- GitHub Actions corre todo **cada mañana** además de en cada cambio, revisa el sitio publicado y
  mide con Lighthouse (presupuestos en `lighthouserc.json`).

### Pruebas y documentos
- Pruebas nuevas: copia en la nube (script, servicio y navegador), pantallas migradas, reportes y
  Power BI (ramas cubiertas de reportes.js: 67 % → 100 %; exportacion.js: 78 % → 92 %).
- Corregido: el calendario de Power BI se estiraba hasta fechas de movimientos pendientes o
  descartados, que no se exportan.
- Capturas en el README (`npm run capturas`, con datos inventados). Arquitectura y seguridad al
  día; lo histórico pasó a `docs/historia/` y se retiraron las notas internas de `delegacion/`.

## 6.2.1
### Entrar con huella (Android)
- **El botón dice "huella" en Android, no "huella o rostro"**. Android solo deja usar llaves de
  acceso (WebAuthn) con biometría de clase 3: la huella casi siempre lo es, pero el rostro de casi
  todos los Android (Samsung, Xiaomi, Motorola...) no, y por eso el sistema pedía el PIN del
  celular. Ajustes > Seguridad ahora lo explica, y aclara que "github.io" en ese aviso es la
  dirección de la app, no GitHub.
- La llave se pide directo al propio celular (`transports: internal` y `hints: client-device`):
  Android deja de ofrecer "usar otro dispositivo" o un código QR antes de la huella. Las llaves
  activadas antes siguen sirviendo.

### Ícono de la app instalada
- **El manifiesto y los íconos se piden primero a la red.** Con caché primero, mientras el celular
  no tocara "Actualizar", el service worker viejo le entregaba a Chrome el manifiesto viejo y el
  ícono nunca cambiaba. Sin conexión siguen saliendo de la caché.
- La app busca versiones nuevas también al volver a ella (como mucho cada 30 min): Android la deja
  viva en segundo plano y antes solo se buscaban al recargarla.

### Pruebas
- La prueba de humo del flujo completo usaba una fecha fija y, pasados 30 días, la app borraba el
  texto del mensaje no reconocido (como debe): ahora el mensaje llega "ayer".
- Prueba unitaria de las opciones de WebAuthn (biometria.js: 67 % → 92 % de líneas).

## 6.2.0
### Android
- **"Atrás" funciona como en una app nativa**: cierra la ventana abierta, vuelve a la pestaña
  anterior y, desde Inicio, sale. Antes el gesto o botón atrás cerraba la app desde cualquier pantalla.
- **Atajo en el ícono**: mantén presionado el ícono de la app y toca "Registrar rápido".
- **El logo nuevo llega a la app instalada**: los íconos cambian de nombre (`*-v6.png`), así Chrome
  ve un ícono distinto en el manifiesto y no puede recibir el viejo desde la caché del celular.

### Registrar
- **Registro rápido en una línea** (Movs, y el botón +): "almuerzo 18k efectivo", "+1,2M nómina",
  "uber 12.500 nequi ayer", "mercado 250 mil tc 3 cuotas". Entiende k, mil, M y "palos", hoy/ayer/
  dd-mm, la cuenta por su nombre, "efectivo", "tc" o la tarjeta, y cuotas. Muestra qué va a guardar
  antes de guardarlo.
- **Confirmar en lote** los pendientes completos. Quedan fuera, para revisar uno a uno, los correos
  de remitente no verificado, los posibles duplicados y los que no tienen cuenta.

### Finanzas
- **"Puedes gastar hoy" descuenta los cobros fijos que faltan** este mes (programados y recurrentes
  como el arriendo) y lo dice. Antes, el día 1 te dejaba gastar el dinero del arriendo del día 5.
- El cierre estimado y Próximos pagos incluyen los programados (también el sueldo, como dinero que
  entra) sin contar dos veces un recurrente que además está programado.

### Seguridad
- El PIN usa 600.000 iteraciones de PBKDF2-SHA256 (antes 200.000), como recomienda OWASP. Un PIN
  existente se actualiza solo la próxima vez que lo escribes bien.

### Diseño
- Más tiene un índice arriba para ir directo a cada sección.
- Las filas desplegables responden al toque.

### Pruebas
- 19 flujos de humo (nuevos: atrás de Android, registro rápido y atajo, confirmar en lote, PIN
  viejo que se actualiza). La prueba de caché offline también exige los íconos del manifiesto.

## 6.1.0
### Seguridad
- **Entrar con Face ID o huella** (Más > Seguridad, con el PIN activo). Usa WebAuthn: la llave
  privada nunca sale del chip seguro del celular y la app verifica la firma, el desafío, el sitio y
  que el equipo te haya reconocido. Si falla o lo cancelas, el PIN sigue abriendo la app.
- **Correos falsos de "Bancolombia"**: el nombre visible del remitente se puede falsificar. El
  script ahora exige un dominio del banco **con firma DKIM verificada por Gmail**; lo demás llega
  como "Remitente no verificado", nunca se confirma solo y se marca en rojo al revisarlo.
- **El token ya no puede viajar en la URL**: el script dejó de atender GET y la app dejó de intentarlo.
- **La app se vuelve a bloquear** tras 2 minutos en segundo plano (en el iPhone la app instalada
  sigue abierta; antes, quien tomara el teléfono la veía sin PIN).
- **Freno a los PIN al azar**: tras 5 intentos fallidos hay que esperar 30 s, y la espera se
  duplica con cada fallo (tope 15 min). Recargar la página no la borra.
- **Antimarcos**: si otro sitio mete la app en un iframe (para engañarte al tocar o escribir el
  PIN), la app no se muestra. GitHub Pages no permite la cabecera que lo haría.
- GitHub Actions al día (Node 24, acciones fijadas por SHA, permisos de solo lectura, Dependabot
  para acciones y npm). `npm audit` sin vulnerabilidades.

### Lo que no llega por correo
- **Programados** (Más > Programados): arriendo, débitos automáticos, suscripciones en la tarjeta o
  el sueldo. Se registran solos cuando llega su día (al abrir la app); si el banco también envía
  el correo, se une con el programado y no se cuenta doble. Se pueden pausar (al reanudar no se
  cobran los meses en pausa) y los recurrentes detectados tienen un botón "Programar".
- **Ajustar saldo** (Ahorro > abrir una cuenta): escribes el saldo que muestra el banco y la
  diferencia queda como **Intereses** (a favor) o **Cobros bancarios** (4x1000, cuota de manejo).
  Nueva categoría de ingreso "Intereses".

### Ingesta
- **Aviso si el script de Gmail deja de correr**: el script guarda la hora de su última pasada y
  la app, si lleva más de una hora sin latido (permiso de Google vencido, activador borrado), lo
  dice en Inicio y en Más > Ingesta, con qué revisar. Antes los movimientos simplemente dejaban de
  llegar sin ningún aviso.

### Copias de seguridad
- **Arreglo importante**: la copia **cifrada** fallaba ("Maximum call stack size exceeded") con
  unos 600 movimientos o más. Ahora funciona con copias de varios MB (probado con ~5.000).
- **Recordatorio en Inicio** si nunca has hecho una copia o la última tiene más de 30 días
  ("Más tarde" lo pospone 7 días). Diagnóstico muestra la fecha de la última copia.
- La app pide al navegador **almacenamiento permanente**, para que no borre tus datos por espacio o
  inactividad (Diagnóstico muestra si lo concedió).
- Restaurar una copia ya no apaga tu PIN ni Face ID de este dispositivo.

### Diseño y textos
- Las opciones de encender/apagar de Ajustes (confirmar solo con confianza alta, guardar texto,
  modo discreto) son interruptores, como el del recordatorio diario.
- El análisis local del mes usa **tu meta de ahorro** (no un 10-20 % fijo), no calcula tasa de
  ahorro en un mes sin ingresos y, si en promedio gastas más de lo que entra, lo dice en vez de
  hablar de "capacidad de ahorro negativa".
- La guía inicial usa el nivel de encabezado correcto (lectores de pantalla) y la lista de
  reportes dice "sin ingresos" en vez de "0 % ahorro" cuando no hubo ingresos.
- Fin de los "día(s)", "mensaje(s)" e "indicador(es)": "corte hoy", "límite de pago mañana",
  "1 movimiento por revisar", "4 indicadores".

### Interno
- Prueba que exige que todo módulo esté en la caché offline del service worker.
- Copias e instalación salen de `js/app.js` a `js/ui/copias.js` y `js/ui/instalar.js` (sin
  `innerHTML`).
- El script escribe los correos nuevos en lote (una lectura y una escritura de la hoja por pasada).
- Las pruebas de humo (15 flujos en Chrome, ahora con programados y ajuste de saldo, ahora con copia cifrada grande, Face ID simulado, freno del PIN, bloqueo al volver y antimarcos)
  corren también en GitHub Actions.

## 6.0.1
- **Icono nuevo** en los verdes de la app (el anterior era morado sobre negro). Incluye versión
  adaptable (`maskable`) para que Android lo recorte sin borde blanco. El celular puede tardar en
  cambiarlo; si no cambia, desinstala la app y vuelve a instalarla desde el navegador.
- **Portada más limpia**: se quitan la racha de días y el contador de metas.
- **Nombres completos al abrir una fila**: cuentas, bolsillos y movimientos con nombres largos ya no
  quedan cortados con "…" cuando la fila está abierta; los próximos pagos muestran el nombre entero.
- **Accesibilidad**: el texto secundario sobre el verde de la portada y de las tarjetas sube de
  contraste (4,3:1 → 4,9:1) y los interruptores de Ajustes tienen 48 px de alto para el dedo.
- Pruebas: `test:vivo` buscaba "Puedes gastar hoy" y el aviso de efectivo en el panel anterior.

## 6.0.0
Rediseño completo, análisis financiero nuevo y la ingesta queda solo por correo.

### Diseño
- **Identidad nueva**: verde como marca y como "dinero que entra"; el gasto normal va en el color del
  texto con su signo y el rojo queda solo para lo que pide actuar (déficit, límites, pagos vencidos).
- **Tema claro y oscuro**, automático según el celular o elegido en Más > Preferencias. Todos los
  pares de texto y fondo cumplen contraste AA en ambos.
- **Tipografía propia (Manrope) servida desde la app**: funciona sin conexión y la app ya no pide
  nada a Google Fonts. La CSP queda más estricta (`style-src` y `font-src` solo `'self'`).
- **Iconos de línea propios** en lugar de símbolos y emojis, que cambiaban de un celular a otro.
- **Inicio reordenado por utilidad**: disponible hoy → cuánto puedes gastar hoy → próximos pagos →
  el mes (con cierre estimado) → salud financiera con puntaje → patrimonio con su evolución.
- **Filas que se abren**: cuentas, bolsillos y movimientos muestran lo esencial y, al tocarlas, sus
  acciones. El historial se agrupa por día, con buscador y filtros (ingresos, gastos, traslados).
- **Escritorio**: desde 1000 px la barra inferior pasa a un riel lateral.
- Ojo en la portada para activar el modo discreto sin entrar a Ajustes.

### Finanzas
- **Cierre estimado del mes**: proyecta el gasto separando los cobros fijos que aún no llegan del
  gasto variable (al ritmo actual, mezclado con tu promedio en los primeros días), y dice cuánto
  ahorrarías frente a tu meta.
- **Cada categoría frente a su promedio** de los últimos meses, con su parte del gasto del mes.
- **Próximos pagos (30 días)**: mínimos de tarjetas, cobros recurrentes con su día habitual, cuotas
  de otras deudas y CDT que vencen.
- **Meta de ahorro configurable** (5 % a 80 %; 20 % por defecto): define "puedes gastar hoy", el
  anillo de la portada y la calificación de la tasa de ahorro.
- **Puntaje de salud financiera** de 0 a 100 a partir de los indicadores con datos.
- **Evolución del patrimonio neto** de los últimos 6 meses y composición de los activos.
- **Abonos a otras deudas**: cada pago se separa en capital (baja la deuda, no es gasto) e intereses
  (gasto del mes). Antes el saldo de un préstamo no bajaba nunca.
- **Traslados entre cuentas propias** desde Registrar (p. ej. banco → Nequi o efectivo): no cuentan
  como ingreso ni gasto.
- Ingresos y gastos de los últimos 6 meses lado a lado, en vez de una sola línea de balance.
- Eliminar una meta o un CDT ahora pide confirmación; al editar un movimiento se puede corregir el
  comercio.

### Eliminado
- **Toda la ingesta por SMS**: el parser, la entrada `POST` del script y del mock, la guía de
  MacroDroid/Tasker/Atajos y sus pruebas. Los correos de Gmail y el pegado manual siguen igual.
  La migración a esquema 3 convierte lo que hubiera entrado por SMS en importación manual.
- Atajos del manifiesto que apuntaban a anclas inexistentes.

### Para publicar
- El script de Apps Script publicado sigue aceptando la entrada vieja hasta que se actualice
  (`clasp push` + nueva versión de la implementación). La app funciona igual con ambos.

## 5.3.6
Verificación definitiva: 40 rondas (R1–R40) en dos pasadas completas limpias.

### Corregido
- **Modo discreto dejaba cifras a la vista**: saldo total del encabezado, ingresos y gastos del mes,
  "Puedes gastar hoy", consejos de salud financiera, avisos de tarjetas, botón "Mínimo $…", deudas,
  comparador, recurrentes y reportes. Ahora ninguna cifra de dinero queda legible en ninguna pestaña.
- **El bloqueo con PIN era translúcido** (72 % con desenfoque leve): con el celular bloqueado se
  podían adivinar cifras detrás. Ahora es opaco.

### Pruebas
- Humo: modo discreto sin cifras visibles en las 5 pestañas y bloqueo con PIN opaco (falla sin el arreglo).

### Verificado sin hallazgos (rondas nuevas R15–R40)
- Asociación con varias cuentas y dígitos de débito, nómina por tipo de cuenta, dígitos desconocidos
  a revisión; transferencias propias; deduplicación SMS/correo; presupuestos y recurrentes; flujo de
  caja; confirmación automática y umbral; rechazos; avances; cuota de manejo, intereses y 4x1000;
  compras a cuotas; idempotencia por mensaje.
- Edición de gastos con tarjeta; restauración del respaldo v4; errores de sincronización (token,
  servidor caído, sin conexión); lote de 250 mensajes con confirmaciones de máximo 100; insignia de
  pendientes; tableta y escritorio; "Para empezar" oculto; recordatorio diario; avisos de CDT a 5/15/30
  días; plan de metas; flujo de caja; copia sin secretos; pendientes fuera del gasto.

## 5.3.5
Tercera verificación iterativa (enseñar, conciliar, ahorro, seguridad y exportes).

### Corregido
- **"Enseñar a la app" tomaba la sigla PSE como comercio.** En "pago PSE por $X a ETB COLOMBIA" el
  movimiento quedaba con comercio "PSE" y la regla aprendida solo servía para ETB: el siguiente pago
  PSE a otro comercio no se reconocía. Ahora se elige el nombre que sigue a "a/en/para/de/con" y se
  descartan siglas (PSE, QR, ACH…); también nombres pegados como "DLO*Didi".
- **Duplicar un movimiento del banco heredaba su fuente.** La copia quedaba marcada como llegada por
  SMS/correo y el mensaje real de ese nuevo gasto no se conciliaba con ella: se contaba dos veces.
  Ahora la copia es un registro manual limpio y el mensaje se ofrece para conciliar.
- **Inyección de HTML** en el formulario y la tarjeta de metas (nombres de bolsillos y CDT sin escapar)
  y en atributos con ids de un respaldo importado. La CSP ya impedía ejecutar scripts; ahora tampoco
  entra marcado.
- **Exporte de Power BI sin cuenta destino**: los retiros (banco → efectivo) no permitían reconstruir el
  saldo del efectivo. Nueva columna `movimientos.cuenta_destino_id` y guía de saldos en
  `docs/EXPORT_POWERBI.md`.

### Pruebas
- Humo: duplicar crea copia manual que se concilia; nombres e ids con HTML se muestran como texto.
- Unidad: elección de comercio al enseñar; cuenta destino en el exporte.

### Verificado sin hallazgos
- Conciliación ("Es el mismo" deja un movimiento y descuenta una vez), dividir (y su error por exceso),
  bolsillos/metas/CDT con doble contabilidad, editar, borrar con deshacer, borrar un abono (ambos lados),
  sin IndexedDB (respaldo en localStorage), datos corruptos (aviso claro, nunca se sobrescriben),
  reporte mensual y prompt sin datos personales, CSV con BOM.

## 5.3.4
Segunda verificación iterativa completa (actualización del celular, tarjetas, fechas y accesibilidad).

### Corregido
- **Pagar la tarjeta de crédito se contaba como gasto.** Un mensaje "Pagaste $X a tu T.Cred / VISA /
  MASTERCARD … desde tu producto" coincidía con *pago de servicio* (confianza 0,95) y se confirmaba
  solo como gasto, contando dos veces lo ya gastado con la tarjeta. Ahora es *pago de tarjeta* y pasa
  por revisión; los servicios con nombres parecidos ("VISAJES…") siguen siendo servicios.
- **Ciclo de tarjeta no quedaba pagado** si el pago llegaba por mensaje del banco o si el extracto se
  registraba después del pago: pasada la fecha límite habría aparecido la alerta urgente "venció el
  pago sin cubrir el mínimo". El estado se recalcula en cada guardado y es reversible si se borra el pago.
- **Celular en otra zona horaria** (p. ej. de viaje en Punta Cana, o Android en UTC): cerca de la
  medianoche el inicio, el historial y el registro usaban otro día o mes que el panel. Toda la app usa
  ahora el día de Bogotá, como los mensajes del banco.
- **Contraste**: verde de ingresos (#14AD14) y rojo de gastos (#EB6E6E) pasan WCAG AA (≥ 4,5:1) sobre
  todos los fondos; antes quedaban en 4,49 y 4,15.
- **Cifras partidas en dos líneas** ("$3.200.0" / "00") en el resumen del mes, y "Usado/Disponible/
  Cupo" de la tarjeta a 320 px: una cifra de dinero nunca se parte; bajo 390 px las cifras de la
  tarjeta pasan a filas tipo extracto y el resumen reacomoda sus casillas.
- Presupuestos: el monto "$416.500 de $450.000" va debajo de la barra, siempre en una línea.
- Reportes: "Octubre de 2026" en vez de "Octubre De 2026".
- Campos sin nombre accesible: fecha del movimiento, mes del historial, cuenta y monto de abonos y la
  hora del recordatorio.

### Pruebas
- Humo: celular en Punta Cana y en UTC usa el día de Bogotá en todas las pantallas.
- Humo: ninguna cifra de dinero se recorta ni se parte en dos líneas (320/360/390 px).
- Unidad: ciclos recalculados en ambos sentidos; pagos de tarjeta nunca como servicio.

### Verificado sin hallazgos
- Actualización real del celular: 5.3.2 instalada con datos de antes de 5.2 → aviso "Hay una versión
  nueva" → actualizar → sin pérdida de datos, caché nueva y funcionando sin conexión.

## 5.3.3
Resultado de una verificación iterativa completa (pantallas, flujos, mensajes, cifras y rendimiento).

### Corregido
- **Cifras de dinero recortadas con "…"** en Patrimonio (p. ej. "$19.225.1…") en celulares de 320
  y 360 px: el tamaño se ajusta al ancho y, bajo 360 px, los indicadores pasan a una columna.
- **Resumen del mes desbordaba Inicio** (24 px a 390, 54 a 360 y 94 a 320) con montos de 7 dígitos.
- El paso "Agrega tu cuenta y sus últimos 4 dígitos" de *Para empezar* desbordaba a 320 px.
- En revisión, el comercio se ve en hasta dos líneas en vez de cortarse en una.
- Botones de editar, duplicar y borrar pasan de 32 a 40 px de alto (más fáciles de tocar), con
  relleno lateral mínimo para no quitarle espacio al comercio ni al nombre de la cuenta.
- En revisión, el campo Categoría se oculta para transferencias propias y pagos de tarjeta, que no
  son gasto (antes mostraba "Alimentación" de ejemplo en un retiro).
- Dos cifras distintas se llamaban "Tasa de ahorro": ahora son **"Ahorro del mes"** (rueda y
  panel) y **"Ahorro promedio (3 meses)"** (salud financiera).

### Pruebas
- Prueba de humo nueva con 6 meses de datos realistas en 320, 360 y 390 px: falla si algo
  desborda o si una cifra de dinero queda recortada (`tests/fixtures/datos-reales.mjs`).

### Verificado sin hallazgos
- Sincronización desde el navegador con el script nuevo (token nunca en la URL) y con el anterior;
  SMS + correo del mismo retiro = un solo movimiento.
- Revisión, aprendizaje de dígitos, edición de cuenta, modo discreto, exportes, respaldo cifrado
  de ida y vuelta, clave equivocada y PIN.
- 29 variantes de mensajes (formatos, rechazos, publicidad, claves dinámicas, mensajes personales)
  y el enmascarado de `Code.gs` antes del parser.
- Cada cifra en pantalla coincide con el cálculo del dominio; con 15.059 movimientos la app carga
  en 1,8 s y cambia de pestaña en menos de 0,3 s.

## 5.3.2
### Corregido
- Al confirmar a mano una compra con una tarjeta de crédito no registrada eligiendo una cuenta de
  ahorros, la cuenta "aprendía" los dígitos de la tarjeta de crédito como si fueran de la débito.
  Ahora solo se aprenden dígitos de mensajes de cuenta o débito (`tipoMensaje` en el movimiento).

## 5.3.1
### Corregido
- El aviso de "efectivo sin rastrear" no partía líneas y desbordaba la pantalla de Inicio 688 px
  hacia la derecha. Encontrado al verificar la 5.3.0 publicada.

### Nuevo
- `npm run test:vivo`: verificación de punta a punta contra la app publicada (o `VIVO_URL`), con
  los mensajes reales de Bancolombia, en un perfil temporal de Chrome.

## 5.3.0
### Nuevo
- **Salud financiera** en Inicio (`js/domain/salud.js`): fondo de emergencia (meses de gastos
  cubiertos por cuentas, efectivo y bolsillos), tasa de ahorro promedio, uso de tarjetas y carga
  de deuda (pagos mínimos frente al ingreso). Cada indicador trae su meta, un estado
  (Bien / Atención / Actúa) y qué hacer con cifras concretas. Usa promedios de los últimos 3
  meses cerrados para que un mes a medias no distorsione.
- **"Puedes gastar hoy"**: lo que queda de tus presupuestos (o, sin presupuestos, del 80 % de tu
  ingreso promedio) dividido entre los días que faltan del mes.

## 5.2.0
### Nuevo
- Retiros en cajero con el formato real de Bancolombia ("Retiraste $X en CAJERO de tu T.Deb **1234 el …"),
  que antes llegaba a "No reconocidos". Patrón `retiro_cajero_verificado`, confianza 0.95.
- Cada cuenta acepta los últimos 4 de la **tarjeta débito** además de los de la cuenta: compras y
  retiros traen los de la T.Deb, y transferencias y pagos los de la cuenta. Al confirmar a mano un
  mensaje con dígitos desconocidos, la cuenta los aprende.
- Aviso de **efectivo sin rastrear** en el panel: lo retirado en el mes frente a lo registrado como
  gasto en efectivo. Un retiro no es gasto, así que sin este aviso la tasa de ahorro se veía inflada.
- El CDT muestra rendimiento bruto, retención en la fuente (4 %) y el **neto** que llega a la cuenta.

### Corregido
- Compras con el formato "Compraste $X con tu tarjeta … en COMERCIO" guardaban "CON" como comercio,
  lo que dañaba la categorización. Las pruebas de fixtures ahora verifican el comercio.
- En revisión ya no se puede confirmar una transferencia sin cuenta de destino (el dinero salía de la
  cuenta sin llegar a ninguna parte) ni con origen igual al destino.
- La rueda de inicio decía "0 %" de ahorro mientras el panel decía "-420 %": ambas usan ahora el
  mismo texto, y un déficit mayor al 100 % se muestra como "Déficit".
- `db.js`: si IndexedDB fallaba y localStorage no, la siguiente carga leía la versión vieja.
- Subpestañas de revisión en cuadrícula 2×2 ("Importar" quedaba oculta en 390 px) y textos de
  formulario que se cortaban.
- `VERSION_APP` decía 5.0.1 con la app en 5.1.0.

### Cambiado
- Los parsers (`js/parsers/**`) entran en el umbral de cobertura de `npm run check`.
- **Token fuera de la URL:** `ping`, `pending` y `ack` viajan por POST con el token en el cuerpo
  (`text/plain`, sin preflight). Con un `Code.gs` anterior, la app detecta el `bad_request` y usa
  GET, así que sigue funcionando hasta que se actualice el script (ver `docs/GUIA_INGESTA.md`, 6b).
- **La hoja de ingesta ya no crece sin límite:** la purga diaria elimina las filas importadas con
  más de 90 días (`DIAS_ARCHIVO`). El cursor pasa a ser el número del último `rowId`, que coincide
  con el valor anterior y no se corre al archivar; los `rowId` salen de la propiedad `ULTIMO_ROW`.
- Pruebas de `Code.gs` con dobles de las APIs de Apps Script (`tests/integration/apps_script.test.js`).

## 5.1.0
### Nuevo
- Combobox táctil (`js/ui/combobox.js`) para categoría y comercio en iOS Safari, que no muestra
  sugerencias de `<datalist>`. Solo se activa en iOS; en el resto de navegadores sigue igual.
- Licencia MIT (`LICENSE`).

### Cambiado
- `style-src` de la CSP ya no incluye `'unsafe-inline'`: todos los estilos dinámicos pasan por
  CSSOM (`el.style.setProperty`) y los estilos fijos que antes iban como atributo `style=""` ahora
  son clases en `css/componentes.css`.
- README reordenado: la propuesta de valor y el espacio para capturas quedan antes de las
  instrucciones de instalación; las notas de la migración v4 → v5 se movieron al final.

### Corregido
- Se quitó del repositorio (público) el correo de una cuenta de prueba que había quedado
  documentado en `docs/RESUMEN_FINAL.md`.

## 5.0.1
### Cambiado
- Nueva paleta de color: violeta como acento de marca (antes verde lima), verde reservado para ingresos/estados positivos, rojo para gastos/peligro, ámbar para precaución. Los mensajes puramente informativos (antes azules) pasan al acento violeta en vez de compartir color con los ingresos.
- Los colores por categoría de gasto y el gráfico avalancha/bola de nieve ahora usan un conjunto fijo de tonos validados por contraste y daltonismo, en vez de un tono aleatorio por texto.
- Ícono de la app (`icons/icon-192.png`, `icons/icon-512.png`) regenerado en violeta para combinar con la nueva paleta; mismo motivo de barras ascendentes y resplandor neón.

## 5.0.0
### Nuevo
- Ingesta de Bancolombia por Gmail y SMS, con script de Apps Script, deduplicación, revisión, conciliación y pegado manual.
- Tarjetas de crédito, compras a cuotas, deudas, simulador avalancha y bola de nieve, flujo de caja y comparador con CDT.
- Panel de patrimonio, presupuesto por categoría, detección de recurrentes y exportación para Power BI.
- PIN, modo discreto, copias cifradas, diagnóstico y navegación inferior.

### Cambiado
- Montos en enteros (migración automática con respaldo previo).
- Código separado en módulos, con CSP y sin scripts en línea.
- El prompt de reportes solo incluye agregados.
- Actualización controlada de la app.

### Corregido
- Nombres sin escapar en varias pantallas.
- La importación de copias ahora valida el archivo y migra su formato.
- Errores de guardado que antes se perdían sin aviso.
