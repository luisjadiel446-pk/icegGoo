# Costos y créditos

Precios públicos consultados el 1 de enero de 2027. Hoy todo cabe en los planes gratis: 0 $.

## Lo que cuesta cada cosa

| Servicio | Costo real | Créditos |
|---|---|---|
| Crear un APK | 1 a 3 min de Linux en GitHub Actions, a 0,006 $/min: hasta 0,018 $ | 60 |
| Crear un programa de Windows | 1 min de Windows, a 0,010 $/min | 40 |
| Una acción de una IA por MCP o un comando de terminal | 2 o 3 llamadas a funciones: unos 0,000006 $ | 0,5 |
| Publicar en la Store | Guardar el archivo (0,0213 $/GB al mes) y sus descargas (0,09 $/GB) | 5 + 2 por MB |

Un crédito son unos 0,0003 $. El APK se cobra por su caso peor. El programa de Windows lleva margen porque GitHub redondea al minuto siguiente. Las acciones de IA cuestan mucho menos que su precio: el límite está para que unas pocas cuentas no gasten las 500.000 llamadas al mes del plan gratis (con 2.000 acciones por cuenta, unas 6.000 llamadas). En la Store pesa más la descarga que el guardado: un archivo de 50 MB cuesta 105 créditos, unos 0,03 $, lo que valen unas 7 descargas.

## Cuánto tiene cada cuenta

- Gratis: 1.000 al mes, 0,30 $ como mucho.
- Pro: 3.000 al mes, 0,90 $ como mucho. Lo da un administrador.
- Se renuevan el día 1 de cada mes (UTC). No se acumulan. Lo que falla al compilar se devuelve.
- Sigue el tope de 1 programa o 2 APK cada 3 días, para que nadie gaste todo de golpe.

Los precios están en `private.credit_prices()`. Se cambian con una migración nueva; las apps los leen del servidor.
