# IceGloo

Un espacio para crear páginas y juegos, trabajar en equipo (también con tus IA) y publicarlos en una Store. Funciona en la web, en Windows y en Android con el mismo código.

- **Web:** <https://luisjadiel446-pk.github.io/icegGoo/>, servida por GitHub Pages desde `main`.
- **Windows:** `IceGloo-Setup.exe`. Instala por usuario, sin pedir administrador.
- **Android:** `IceGloo.apk`.

## Dónde está cada cosa

| Carpeta | Qué contiene |
| --- | --- |
| `index.html` | Todas las pantallas. `oauth.html` es el permiso para conectar una IA y `runner.html` el visor aislado. |
| `css/base.css` | Colores y piezas comunes. **Para cambiar el aspecto, empieza por sus variables.** |
| `css/acceso.css`, `css/app.css` | Portada y acceso; aplicación. |
| `js/ui.js` | Utilidades que usan las demás secciones. |
| `js/plataforma.js` | Lo que cambia entre web, Windows y Android. |
| `js/app.js` | Inicio de sesión. |
| `js/ice-code.js`, `js/vivo.js` | Studio, navegación y vista previa en vivo. |
| `js/paginas.js` | Inicio, Colaborar, Analíticas e Historial. |
| `js/store.js`, `grupos.js`, `mcp.js`, `conectores.js`, `termux.js`, `secciones.js`, `apk.js`, `admin.js` | Una sección cada uno. |
| `android/` | App de Android (`com.icegloo.app`). |
| `windows/` | App de Windows (WebView2) y su instalador. |
| `cli/` | Herramienta de terminal `icegloo`. |
| `supabase/` | Migraciones de la base de datos y funciones del servidor, también las de la app nativa. `pendiente/` es lo que aún no se ha aplicado. |
| `tests/` | Pruebas de la web, la terminal, la base de datos y las dos apps. |

## Terminal para las IA

`icegloo servir` conecta un equipo (Termux, Linux, macOS o Windows) con las IA del usuario. Se instala con `cli/instalar.sh` o `cli/instalar.ps1`.

- Cada IA necesita permiso una vez: «Permitir todo» en IceGloo (Chat IA o Termux) o el código de la terminal, que el usuario escribe en el chat de esa IA y ella usa con `terminal_authorize`. Ninguna IA puede darse permiso sola.
- El permiso vale para esa sesión del servidor. Se acaba al cerrarlo o al quitarlo desde la app.
- Con permiso, la IA puede hacer lo mismo que el usuario en ese equipo. `icegloo terminal` sigue preguntando por cada comando.

## Trabajar en local

```sh
npm start          # abre http://localhost:4173
npm test           # web y terminal
npm run test:db    # migraciones y permisos en un Postgres vacío
npm run sync:www   # copia la web a las dos apps
```

No hay paso de compilación: se edita y se recarga. Si añades un archivo a la web, ponlo también en `index.html` y en `sw.js`; las pruebas avisan si falta.

## Publicar una versión

1. Cambia `version` en `package.json` y ejecuta `npm run version:sync`.
2. Añade la novedad arriba en `NEWS` (`js/secciones.js`).
3. Sube los cambios a `main`.

GitHub compila y prueba las dos apps en Windows y Android. Si la firma está configurada, crea la versión con los dos instaladores, y las apps instaladas avisan de la actualización.

### Firma de Android

Android solo actualiza una app si la versión nueva lleva la misma firma. En **Settings → Secrets and variables → Actions** del repositorio hacen falta `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` y `ANDROID_KEY_PASSWORD`. Guarda una copia de la clave: si se pierde, no se podrá actualizar la app instalada. Nunca la subas al repositorio.

## Base de datos

Cada cambio va en un archivo nuevo de `supabase/migrations/`; los ya aplicados no se editan. Las tablas llevan RLS: cada persona solo alcanza lo suyo y lo que comparten con ella. `js/config.js` lleva la clave *publishable*, que es pública. Las claves `service_role` nunca van en la web ni en las apps.

En Supabase → Authentication → URL Configuration debe estar permitida la dirección de la web. Las apps entran con Google por esa misma página, que las vuelve a abrir con `icegloo://login`.
