# Costos y créditos

Precios públicos consultados el 1 de enero de 2027. Hoy todo cabe en los planes gratis: 0 $.

## Lo que cuesta cada cosa

| Servicio | Costo real | Créditos |
|---|---|---|
| Crear un APK | 1 a 3 min de Linux en GitHub Actions, a 0,006 $/min: hasta 0,018 $ | 60 |
| Crear un programa de Windows | 1 min de Windows, a 0,010 $/min | 40 |
| Una acción de una IA por MCP o un comando de terminal | 2 o 3 llamadas a funciones: unos 0,000006 $ | 0,5 |
| Publicar en la Store | Guardar el archivo en Cloudflare R2: 10 GB gratis, luego 0,015 $/GB al mes. Descargas: 0 $ | 5 + 1 por MB |

Un crédito son unos 0,0003 $. El APK se cobra por su caso peor. El programa de Windows lleva margen porque GitHub redondea al minuto siguiente. Las acciones de IA cuestan mucho menos que su precio: el límite está para que unas pocas cuentas no gasten las 500.000 llamadas al mes del plan gratis (con 2.000 acciones por cuenta, unas 6.000 llamadas). En la Store el precio ya no cubre descargas: sirve para que nadie llene el espacio gratis.

## Archivos de la Store

- Los APK y EXE están en R2 (`icegloo-store`, privado). Las páginas, los iconos y lo que suban las versiones anteriores a la beta 13 siguen en Supabase.
- `store-files` da un enlace de subida que dura 15 minutos y solo admite un archivo de ese tamaño exacto, sin reemplazarlo. También redirige las descargas.
- `store_files` apunta cada archivo. Al llegar a 9 GB se dejan de admitir, antes de los 10 GB gratis. Cada cuenta, 500 MB y 20 subidas por hora.
- Lo que ya no usa ninguna publicación se borra solo, pasada una hora, cuando alguien sube otra cosa.
- El tope es de espacio. R2 regala también 1 millón de escrituras y 10 millones de lecturas al mes: eso no lo corta IceGloo.

## Cuánto tiene cada cuenta

- Gratis: 1.000 al mes, 0,30 $ como mucho.
- Pro: 3.000 al mes, 0,90 $ como mucho. Lo da un administrador.
- Se renuevan el día 1 de cada mes (UTC). No se acumulan. Lo que falla al compilar se devuelve.
- Sigue el tope de 1 programa o 2 APK cada 3 días, para que nadie gaste todo de golpe.

Los precios están en `private.credit_prices()`. Se cambian con una migración nueva; las apps los leen del servidor.
