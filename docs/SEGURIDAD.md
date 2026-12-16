# Seguridad y privacidad

Los datos viven en el dispositivo. La ingesta nace apagada y solo habla con `script.google.com` por HTTPS. Los mensajes del banco sí pasan por la cuenta de Google del usuario: su Gmail y una hoja privada. Desde 6.3, si se activa, también una copia **cifrada** de los datos.

| Amenaza | Mitigación | Riesgo restante |
|---|---|---|
| Token filtrado | ≥ 32 caracteres; viaja en el cuerpo de un POST, nunca en la URL (desde 5.2; desde 6.1 el script ni siquiera atiende GET); enmascarado, fuera de exportes y registro; `rotarToken()` | Quien lo tenga lee los textos pendientes y puede crear mensajes falsos hasta rotarlo |
| URL expuesta | Sin token solo responde `unauthorized`; límite de 60 peticiones por minuto | El límite es global: alguien podría bloquear temporalmente la sincronización |
| Mensaje malicioso | Desde 6.1, solo cuenta como del banco un correo de sus dominios **con firma DKIM verificada por Gmail**; lo demás llega como "Remitente no verificado" y nunca se confirma solo. Validación de esquema; casos dudosos y transferencias siempre se revisan | Si el banco cambia de dominio, sus correos llegarían por revisar hasta ajustar `DOMINIOS_BANCO` (no se pierden) |
| XSS por comercio | Desde 6.3 ninguna pantalla usa `innerHTML` con datos: todo pasa por `dom.js` (nodos de texto). El análisis del mes se guarda como texto, no como HTML, y los reportes viejos en HTML se rehacen sin interpretarlos. CSP sin scripts ni estilos en línea; pruebas de humo con nombres que llevan HTML | Ninguno conocido |
| Clickjacking (la app dentro de un iframe ajeno) | Desde 6.1, `js/tema.js` oculta la app si no es la ventana principal; prueba de humo. CSP con `frame-ancestors` no aplica en `<meta>`, por eso la defensa es por JavaScript | GitHub Pages no permite enviar cabeceras HTTP (`frame-ancestors`, `X-Frame-Options`): la defensa sigue siendo solo JavaScript. Se probó Cloudflare Pages para tenerlas y se descartó (6.5.1) para mantener todo en GitHub |
| Robo del dispositivo | PIN opcional (PBKDF2-SHA256, 600.000 iteraciones desde 6.2) con bloqueo opaco que vuelve tras un tiempo en segundo plano (2 min por defecto; desde 6.5.1 se elige entre 30 s y 15 min), freno tras 5 fallos (30 s que se duplican, tope 15 min) y, sobre él, **Face ID / huella** (WebAuthn: la llave privada no sale del chip seguro; la app verifica la firma, el desafío, el sitio y la verificación del usuario). Desde 6.5 es una llave de acceso (en Android, del Administrador de contraseñas de Google, que se sincroniza cifrada de extremo a extremo con tu cuenta de Google) y en Android el aviso del sistema solo se abre al tocar el botón. Modo discreto que oculta toda cifra de dinero, copias cifradas con AES-GCM. Desde 6.5, **cifrado opcional de los datos en el celular** (ver abajo) | Sin activar el cifrado, ni el PIN ni la huella cifran la base local. Con el cifrado activo, ver sus límites abajo. La protección de fondo sigue siendo el bloqueo y el cifrado del propio celular |
| Permisos de Google | El código solo busca, lee y etiqueta correos del banco | El permiso cubre toda la bandeja. Conviene una cuenta dedicada con reenvío |
| Copia de seguridad (archivo) | Sin token, URL, PIN, llave de Face ID ni frase de la copia automática. Cifrado opcional (también con copias grandes desde 6.1). HTML guardado se descarta al restaurar. Recordatorio a los 30 días sin copia y almacenamiento persistente pedido al navegador | Sin clave, el archivo queda legible |
| Copia automática en tu Google (6.3) | Se cifra en el celular (AES-GCM, PBKDF2-SHA256 de 310.000 iteraciones) antes de salir; el script **rechaza** todo lo que no venga cifrado (`not_encrypted`) y solo acepta nombres `finanzas-AAAA-MM-DD.cifrado.json`. Usa la hoja que el script ya tenía: **ningún permiso nuevo** (DriveApp habría pedido acceso a todo el Drive). Frase de ≥ 12 caracteres | La frase se guarda en el celular para que la copia sea automática: quien tenga el celular desbloqueado y la app abierta ya ve los datos, así que no agrega exposición. Si se olvida la frase, las copias en Google no se pueden abrir |

| Avisos de CDT por correo (6.4) | Opcionales. Al script solo van id, nombre y fecha de vencimiento (el script descarta cualquier otro campo); el correo sale de tu cuenta hacia tu cuenta con el permiso de Gmail que ya tenía | Quien vea tu correo ve en qué banco tienes CDT y cuándo vencen, no por cuánto |

**No se guarda:** número completo de tarjeta o cuenta, CVV, claves. Solo últimos 4 y alias. Tras importar se guardan el hash y los campos extraídos; el texto solo si el usuario lo activa, o si no se reconoció (para enseñarlo), con borrado a los N días.

**La hoja de Google sí conserva textos** hasta `DIAS_PURGA` (30) después de importados, y las filas importadas se eliminan a los `DIAS_ARCHIVO` (90). Ahí se enmascaran los números de 8 o más dígitos, pero siguen los nombres.

**Reportes con IA:** el prompt solo lleva totales por categoría y agregados, sin comercios, nombres de metas ni de entidades. Hay una prueba automática.

**Credenciales locales del instalador:** `.local/ingesta.env` y `~/.clasprc.json` dan acceso al script. No se versionan.

## Cifrado de los datos en el celular (6.5, opcional)

Ajustes › Seguridad › **Cifrar datos en este celular**. Exige PIN y una copia de las últimas 24 h
(en la nube o descargada), y pide confirmar el PIN.

- **Cómo funciona.** Una clave de datos aleatoria de 256 bits cifra todo con AES-GCM (IV nuevo en
  cada guardado). Esa clave se guarda solo *envuelta*: una vez con una clave derivada del PIN
  (PBKDF2-SHA256, 600.000 iteraciones, sal propia) y, si el celular lo permite, otra con la huella
  (extensión **PRF** de WebAuthn: el chip seguro entrega un secreto que no sale de la llave, y de
  él se deriva la clave con HKDF). Lo guardado en IndexedDB y en localStorage es
  `{formato:'finanzas-local-v1', pin, huella?, iv, datos}`: nada legible, tampoco el token del
  script ni la frase de las copias, que viven dentro de los datos.
- **Al abrir la app** se pide el PIN (o la huella con PRF) antes de leer nada; los datos solo
  existen descifrados en memoria. Mismo freno a intentos que el bloqueo normal.
- **Al activar** se cifra, se escribe, se vuelve a leer y se descifra para comprobar; solo
  entonces se borran los respaldos de migración que habían quedado sin cifrar. Si algo falla, los
  datos quedan como estaban. Los respaldos de migraciones posteriores quedan cifrados.
- **Quitar el PIN** primero guarda los datos sin cifrar. **Dejar de cifrar** hace lo mismo.
- **"Olvidé el PIN"** en la pantalla de bloqueo: tras escribir BORRAR, borra los datos de este
  celular. Se recuperan con la copia en la nube (conectar otra vez el script con la misma URL y
  token, y la frase) o con un archivo de copia.

**Límites, dichos sin rodeos:**
- Con un PIN de 4 a 8 dígitos, quien copie los datos del celular puede probar todos los PIN fuera
  del navegador: con 600.000 iteraciones, un PIN de 4 dígitos cae en horas y uno de 6 en semanas o
  meses con una GPU. El cifrado protege sobre todo contra quien lee los archivos del navegador sin
  ese esfuerzo (copias del perfil, otra app con acceso al almacenamiento, un celular de segunda
  mano mal borrado). Con huella PRF no hay nada que adivinar, pero el PIN sigue siendo la otra
  puerta: un PIN de 8 dígitos sube mucho el costo.
- Con la app abierta y desbloqueada los datos están en memoria; el bloqueo al volver de segundo
  plano los oculta en pantalla, no los vuelve a cifrar en memoria.
- Si el celular no soporta PRF (o la llave de huella se creó antes de 6.5 y no se puede volver a
  registrar con PRF), la huella sigue sirviendo para el bloqueo al volver a la app, pero al abrirla
  se pide el PIN. La app lo avisa al cifrar.
- Olvidar el PIN sin tener copia = perder los datos. Por eso se exige una copia reciente.
