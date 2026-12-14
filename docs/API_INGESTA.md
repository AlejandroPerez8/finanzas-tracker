# Contrato del endpoint de ingesta (versión 1)

Implementado por `integraciones/apps_script/Code.gs` y `integraciones/apps_script/mock/server.js`.

Base: `https://script.google.com/macros/s/<ID>/exec`. Siempre usar `fetch(url, { redirect: 'follow' })`.

**Autenticación:** Apps Script no lee cabeceras personalizadas, así que el token viaja **en el cuerpo JSON de un POST** (mínimo 32 caracteres). Desde 5.2 la app nunca lo pone en la URL, donde quedaría en registros de servidores y proxies. Todas las acciones se envían como:

```
POST <base>   Content-Type: text/plain;charset=utf-8
{ "token": "T", "action": "ping" | "pending" | "ack" | "backup_put" | "backup_list" | "backup_get" | "avisos_put" | "avisos_prueba", ... }
```

`text/plain` evita el preflight de CORS, que Apps Script no responde. **Desde 6.1 no hay modo GET:**
cualquier `GET` responde `use_post` sin mirar el token, y la app ya no intenta pasarse a GET. Rota
el token con `rotarToken()` si sospechas que se filtró.

## Probar conexión (extensión de esta implementación)
`{ "action": "ping" }` → `{ "ok": true, "version": 1, "serverTime": "…", "ultimaCaptura": "…", "pendientes": 3 }`

## Consultar nuevos
`{ "action": "pending", "cursor": "C", "limit": 50 }` (`limit` entre 1 y 100)
```json
{ "ok": true, "version": 1, "serverTime": "2026-11-07T08:00:00-05:00",
  "ultimaCaptura": "2026-11-07T07:50:03-05:00", "cursor": "123",
  "items": [{ "rowId": "r_000123", "source": "gmail", "messageId": "opaque-id",
    "receivedAt": "2026-11-07T07:58:12-05:00", "senderTag": "bancolombia",
    "textoRelevante": "Máximo 600 caracteres, sin enlaces" }] }
```
`senderTag` es `bancolombia` solo si el correo viene de un dominio del banco (`DOMINIOS_BANCO`) **y**
Gmail verificó su firma DKIM; si no, `no_verificado`. La app nunca confirma sola un `no_verificado`:
lo deja por revisar con el aviso "Remitente no verificado". Si el banco cambia de dominio, ejecuta
`diagnosticarRemitentes()` en el editor para ver qué llega.

`ultimaCaptura` (desde 6.1) es el fin de la última pasada completa de `capturarGmail`, o `null` si
nunca ha corrido. La app la compara con `serverTime` (ambas del reloj del script) y, si pasa más de
una hora, avisa en Inicio que el disparador dejó de correr. Un script sin este campo no genera avisos.

Solo devuelve filas sin confirmar. El cursor es opaco (en Code.gs, el número del último `rowId` revisado, así que no se corre cuando se archivan filas). Una respuesta sin elementos significa que no hay más.

## Confirmar importados
`{ "action": "ack", "ids": "r_000123,r_000124" }` (también acepta una lista) → `{ "ok": true, "acked": 2 }`. Es idempotente. La app solo lo llama **después de guardar**.

## Sin entrada de mensajes
El endpoint no recibe mensajes: la única fuente es Gmail, que el propio script lee con su disparador.
Un `POST` sin `action` responde `bad_request`.

## Archivo de filas viejas
La purga diaria (`purgarTexto`, 3 a. m.) borra el texto de lo importado con más de `DIAS_PURGA`
días (30) y **elimina** las filas importadas con más de `DIAS_ARCHIVO` días (90), para que la hoja
no crezca sin límite. Los `rowId` salen de la propiedad `ULTIMO_ROW` y nunca se repiten.

## Copias cifradas (6.3)
La app guarda aquí su copia automática. **Siempre llega cifrada** desde el celular; el script no
tiene cómo leerla y rechaza cualquier cosa que no tenga el formato cifrado.

- **Guardar:** `{ "action": "backup_put", "nombre": "finanzas-2026-12-14.cifrado.json", "contenido": "<JSON cifrado>" }`
  → `{ "ok": true, "id": "…", "nombre": "…", "bytes": 182344, "guardadas": 4 }`.
  `contenido` debe ser el JSON de `cifrar()` (`formato: "finanzas-cifrado-v1"`, con `sal`, `iv` y
  `datos`), de hasta 15 MB. El nombre lleva el día de Bogotá: una copia del mismo día reemplaza a
  la anterior, así que reintentar es seguro. Se conservan las `MAX_COPIAS` más recientes (propiedad
  opcional del script; por defecto 4).
- **Listar:** `{ "action": "backup_list" }` → `{ "ok": true, "copias": [{ "id", "nombre", "creada", "bytes" }] }`, de la más nueva a la más vieja.
- **Leer:** `{ "action": "backup_get", "id": "…" }` → `{ "ok": true, "nombre": "…", "contenido": "<JSON cifrado>" }`.

Se guardan en la pestaña **Copias** de la misma hoja, partidas en trozos de 45.000 caracteres (una
celda admite 50.000), con columnas `copiaId, nombre, creada, parte, partes, bytes, datos`. Así no
hace falta ningún permiso de Google nuevo. Un script anterior a 6.3 responde `bad_request` a estas
acciones, y la app pide actualizarlo.

## Avisos de CDT (6.4)
`{ "action": "avisos_put", "vencimientos": [{ "id": "i123", "nombre": "Banco X", "fecha": "2027-03-14" }] }`
→ `{ "ok": true, "guardados": 1 }`. Reemplaza la lista entera (una vacía apaga los avisos); máximo
50. Solo se guardan `id`, `nombre` (60 caracteres) y `fecha`: cualquier otro campo se descarta.

El disparador diario de las 3 a. m. (`purgarTexto`) escribe un correo a tu propia cuenta cuando a un
CDT le faltan 7 días, 1 día o es el día del vencimiento, una sola vez por cada uno. La dirección es
la propiedad opcional `CORREO_AVISOS` o, si no existe, el remitente de tu último correo enviado: así
no hace falta el permiso para leer tu perfil. Enviar usa el permiso de Gmail que el script ya tiene.

`{ "action": "avisos_prueba" }` → `{ "ok": true, "para": "j***@gmail.com" }` manda un correo de
prueba en el momento (6.4.1). Uno cada 5 minutos como máximo (`rate_limited`); `not_found` si no
hay dirección.

## Errores
`{ "ok": false, "error": "unauthorized" | "bad_request" | "rate_limited" | "internal" | "use_post" | "not_found" | "too_large" | "not_encrypted" }`

Apps Script responde HTTP 200 también en errores: hay que leer `ok`. Si llega HTML (inicio de sesión de Google o despliegue incorrecto), la app lo trata como error sin reintentos y lo explica.
