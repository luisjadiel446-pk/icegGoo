# IceGloo: servidor, terminal y página de enlaces

IceGloo es una app para Android y Windows. El código de las apps está en [`IceGloo-App`](https://github.com/luisjadiel446-pk/IceGloo-App); aquí está lo que comparten. La versión web y las apps 2.0.0 se retiraron el 1 de enero de 2027 y siguen en el historial, hasta el commit `38e98ee`.

## Dónde está cada cosa

| Carpeta | Qué contiene |
| --- | --- |
| `index.html`, `pagina.js`, `pagina.css` | La página de enlaces. |
| `descargar.html`, `.js`, `.css` | La página de descarga de las dos apps. |
| `oauth.html` | Dirección a la que llegan las IA para pedir permiso; lleva a la página de enlaces. |
| `sw.js` | Quita del navegador lo que dejó instalado la versión web. |
| `cli/` | Herramienta de terminal `icegloo`. |
| `supabase/` | Migraciones de la base de datos y funciones del servidor. `pendiente/` es lo que aún no se ha aplicado. |
| `apk-builder/` | Copia del compilador que usa Studio, que vive en `icegGloo-apk`. |
| `tests/` | Pruebas de la página, la terminal, la administración y la base de datos. |

## La página de enlaces

<https://luisjadiel446-pk.github.io/icegGoo/>, servida por GitHub Pages desde `main`. Hace solo lo que una app no puede hacer sin navegador:

| Llega | Hace |
| --- | --- |
| `?code=…` | Vuelta de Google: abre la app con `icegloo://login`. Solo la app que lo pidió puede usar ese código. |
| `#access_token=…&type=…` | Enlaces de los correos: confirmar la cuenta, cambiar de correo o de contraseña (con código si la cuenta tiene dos pasos). |
| `oauth.html?request=…` | Permiso para que una IA use la cuenta. |
| `#app=…` | Ficha compartida de la Store, que se abre en la app con `icegloo://app`. |
| Nada | Lleva a `descargar.html`. |

Las descargas salen de la última versión de `IceGloo-App`. Para publicar otra: Actions → «Publicar versión», con los números de las ejecuciones de Android y Windows ya probadas.

No guarda sesiones: la que usa vive en memoria y se cierra al terminar. **La dirección no debe cambiar**: la usan las apps, Supabase (Authentication → URL Configuration), `mcp-oauth`, `admin` y los enlaces ya compartidos. El repositorio tiene que seguir siendo público y con GitHub Pages activo.

## Terminal para las IA

`icegloo servir` conecta un equipo (Termux, Linux, macOS o Windows) con las IA del usuario. Se instala con `cli/instalar.sh` o `cli/instalar.ps1`.

- Cada IA necesita permiso una vez: «Permitir todo» en IceGloo (Chat IA o Termux) o el código de la terminal, que el usuario escribe en el chat de esa IA y ella usa con `terminal_authorize`. Ninguna IA puede darse permiso sola.
- El permiso vale para esa sesión del servidor. Se acaba al cerrarlo o al quitarlo desde la app.
- Con permiso, la IA puede hacer lo mismo que el usuario en ese equipo. `icegloo terminal` sigue preguntando por cada comando.

## Trabajar en local

```sh
npm install        # una vez: el navegador de las pruebas
npm start          # abre http://localhost:4173
npm test           # página, terminal y administración
npm run test:db    # migraciones y permisos en un Postgres vacío
```

No hay paso de compilación: se edita y se recarga.

## Base de datos

Cada cambio va en un archivo nuevo de `supabase/migrations/`; los ya aplicados no se editan. Las tablas llevan RLS: cada persona solo alcanza lo suyo y lo que comparten con ella. `pagina.js` lleva la clave *publishable*, que es pública. Las claves `service_role` nunca van en la página ni en las apps.
