# Publicar en Cloudflare Pages

**Desde diciembre de 2026 la app está publicada en <https://finanzas-tracker-5xd.pages.dev>**, con
las cabeceras de abajo comprobadas. `alejandroperez8.github.io/finanzas-tracker/` sigue publicada
como respaldo (GitHub Pages no deja enviar cabeceras HTTP, así que allí algunas defensas solo
existen en JavaScript). En Cloudflare Pages el archivo `_headers` del repositorio activa:

| Cabecera | Para qué |
|---|---|
| `frame-ancestors 'none'` y `X-Frame-Options: DENY` | Nadie puede meter la app en un iframe para engañarte con clics (hoy lo frena `js/tema.js`) |
| `Strict-Transport-Security` | El navegador nunca vuelve a abrir la app por HTTP |
| `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` | Cierran filtraciones y permisos que la app no usa |
| `Cache-Control: no-cache` en el service worker | El celular ve las versiones nuevas sin esperar la caché |

Además, el aviso de la huella mostraría tu dominio en vez de `github.io`.

## Antes de cambiar: lo que se pierde
Para el navegador, una dirección nueva es **otra app**. En la dirección nueva no estarán tus datos,
ni la huella activada, ni la app instalada. Por eso, en este orden:

1. En la app actual: **Más > Recordatorios y copias > Copiar ahora** (copia en tu Google) y además
   **Descargar copia** con clave. Verifica que tienes la frase.
2. Publica en la dirección nueva (abajo) y ábrela en el celular.
3. Conecta la ingesta (misma URL y token del script) y **Ver copias guardadas → Restaurar**.
4. Activa otra vez la huella e instala la app desde la dirección nueva.
5. Cuando todo esté bien, desinstala la app vieja. No borres el repositorio: GitHub Pages puede
   seguir publicado como respaldo.

## Cloudflare Pages (cómo quedó configurado)
1. **Workers & Pages → Crear → Pages → Conectar a Git**, repositorio
   `AlejandroPerez8/finanzas-tracker`, rama de producción `main`. La app de Cloudflare en GitHub
   tiene acceso solo a ese repositorio.
2. Comando de compilación **`npm run build`**, directorio de salida **`dist`** y variable
   `NODE_VERSION=24` (la misma versión empaquetada y minificada que publica GitHub Actions).
3. Queda en `https://finanzas-tracker-5xd.pages.dev`. Si compras un dominio, agrégalo en
   **Dominios personalizados**.
4. Comprueba las cabeceras: en Chrome, F12 → Red → `index.html` → Encabezados de respuesta.

Cada `git push` a `main` publica solo. GitHub Actions sigue corriendo las pruebas igual.

## ¿Y un dominio propio en GitHub Pages?
Sirve para tener una dirección bonita, pero **no** permite cabeceras: no mejora la seguridad.
