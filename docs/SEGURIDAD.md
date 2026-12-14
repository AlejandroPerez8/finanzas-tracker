# Seguridad y privacidad

Los datos viven en el dispositivo. La ingesta nace apagada y solo habla con `script.google.com` por HTTPS. Los mensajes del banco sí pasan por la cuenta de Google del usuario: su Gmail y una hoja privada. Desde 6.3, si se activa, también una copia **cifrada** de los datos.

| Amenaza | Mitigación | Riesgo restante |
|---|---|---|
| Token filtrado | ≥ 32 caracteres; viaja en el cuerpo de un POST, nunca en la URL (desde 5.2; desde 6.1 el script ni siquiera atiende GET); enmascarado, fuera de exportes y registro; `rotarToken()` | Quien lo tenga lee los textos pendientes y puede crear mensajes falsos hasta rotarlo |
| URL expuesta | Sin token solo responde `unauthorized`; límite de 60 peticiones por minuto | El límite es global: alguien podría bloquear temporalmente la sincronización |
| Mensaje malicioso | Desde 6.1, solo cuenta como del banco un correo de sus dominios **con firma DKIM verificada por Gmail**; lo demás llega como "Remitente no verificado" y nunca se confirma solo. Validación de esquema; casos dudosos y transferencias siempre se revisan | Si el banco cambia de dominio, sus correos llegarían por revisar hasta ajustar `DOMINIOS_BANCO` (no se pierden) |
| XSS por comercio | Desde 6.3 ninguna pantalla usa `innerHTML` con datos: todo pasa por `dom.js` (nodos de texto). El análisis del mes se guarda como texto, no como HTML, y los reportes viejos en HTML se rehacen sin interpretarlos. CSP sin scripts ni estilos en línea; pruebas de humo con nombres que llevan HTML | Ninguno conocido |
| Clickjacking (la app dentro de un iframe ajeno) | Desde 6.1, `js/tema.js` oculta la app si no es la ventana principal; prueba de humo. Desde 6.3 el repositorio trae `_headers` con `frame-ancestors 'none'` y `X-Frame-Options: DENY` para Cloudflare Pages | En GitHub Pages esas cabeceras no se pueden enviar y la defensa sigue siendo solo JavaScript. Ver [Dominio propio](DOMINIO_PROPIO.md) |
| Robo del dispositivo | PIN opcional (PBKDF2-SHA256, 600.000 iteraciones desde 6.2) con bloqueo opaco que vuelve tras 2 min en segundo plano, freno tras 5 fallos (30 s que se duplican, tope 15 min) y, sobre él, **Face ID / huella** (WebAuthn: la llave privada no sale del chip seguro; la app verifica la firma, el desafío, el sitio y la verificación del usuario). Modo discreto que oculta toda cifra de dinero, copias cifradas con AES-GCM | **Ni el PIN ni Face ID cifran la base local.** Decisión deliberada: un PIN de 4 a 6 dígitos se adivina por fuerza bruta en minutos fuera del navegador, y olvidarlo haría perder todos los datos. La protección real es el bloqueo y el cifrado del propio celular |
| Permisos de Google | El código solo busca, lee y etiqueta correos del banco | El permiso cubre toda la bandeja. Conviene una cuenta dedicada con reenvío |
| Copia de seguridad (archivo) | Sin token, URL, PIN, llave de Face ID ni frase de la copia automática. Cifrado opcional (también con copias grandes desde 6.1). HTML guardado se descarta al restaurar. Recordatorio a los 30 días sin copia y almacenamiento persistente pedido al navegador | Sin clave, el archivo queda legible |
| Copia automática en tu Google (6.3) | Se cifra en el celular (AES-GCM, PBKDF2-SHA256 de 310.000 iteraciones) antes de salir; el script **rechaza** todo lo que no venga cifrado (`not_encrypted`) y solo acepta nombres `finanzas-AAAA-MM-DD.cifrado.json`. Usa la hoja que el script ya tenía: **ningún permiso nuevo** (DriveApp habría pedido acceso a todo el Drive). Frase de ≥ 12 caracteres | La frase se guarda en el celular para que la copia sea automática: quien tenga el celular desbloqueado y la app abierta ya ve los datos, así que no agrega exposición. Si se olvida la frase, las copias en Google no se pueden abrir |

| Avisos de CDT por correo (6.4) | Opcionales. Al script solo van id, nombre y fecha de vencimiento (el script descarta cualquier otro campo); el correo sale de tu cuenta hacia tu cuenta con el permiso de Gmail que ya tenía | Quien vea tu correo ve en qué banco tienes CDT y cuándo vencen, no por cuánto |

**No se guarda:** número completo de tarjeta o cuenta, CVV, claves. Solo últimos 4 y alias. Tras importar se guardan el hash y los campos extraídos; el texto solo si el usuario lo activa, o si no se reconoció (para enseñarlo), con borrado a los N días.

**La hoja de Google sí conserva textos** hasta `DIAS_PURGA` (30) después de importados, y las filas importadas se eliminan a los `DIAS_ARCHIVO` (90). Ahí se enmascaran los números de 8 o más dígitos, pero siguen los nombres.

**Reportes con IA:** el prompt solo lleva totales por categoría y agregados, sin comercios, nombres de metas ni de entidades. Hay una prueba automática.

**Credenciales locales del instalador:** `.local/ingesta.env` y `~/.clasprc.json` dan acceso al script. No se versionan.
