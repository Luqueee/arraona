# Referencias de fachadas

Fuente: Dirección General del Catastro, [fotografía de fachada](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=5502209DG2050B) (sustituir la referencia al final de la URL). Consulta visual el 24-12-2026; no se incorporan las fotos al juego. Año y plantas proceden del mapa generado a partir de INSPIRE, no datan la foto ni acreditan la última reforma. Los acabados son aparentes. La fracción de huecos estima visualmente la suma de anchos de ventanas y balconeras dividida por el frente en una planta representativa, no superficie acristalada.

| Referencia | Año / plantas | Acabado observado | Huecos estimados | Balcón observado |
| --- | --- | --- | --- | --- |
| 5502209DG2050B | 1885 / 2 | Revoco rosado | 40–55 % | Puntual, con reja |
| 5601003DG2050B | 1900 / 4 | Despiece pétreo | 35–50 % | Sin vuelo en el frente central |
| 4617610DG2041A | 1959 / 2 | Ladrillo visto | 40–60 % | Galería retranqueada entre pilastras |
| 4717609DG2041A | 1957 / 5 | Revoco claro | 25–40 % | Sin vuelo visible |
| 4911704DG2041A | 1995 / 2 | Revoco blanco | 35–55 % | Sin vuelo |
| 4911331DG2041A | 2007 / 3 | Aplacado claro | 40–55 % | Rejas individuales a ras |

La celda `-1_-2` no está publicada en el mapa local. Para contrastar la zona norte se consultaron además las parcelas de esa celda en el GML catastral: 4323831DG2042A (1960, revoco, persianas y sin vuelo visible, en torno a un tercio de huecos) y 4322005DG2042A (1968, acabado claro, ventanas sin vuelo en el paño central, en torno al 40 %). No se cuentan como vistas jugables de Ca n’Oriac: las dos mediciones de posguerra se hacen en el entorno de la avinguda de la Concòrdia.

## Reproducción

`bun run dev`, ciudad `/`, Conducir. En orden de la tabla, usar `window.__arraona.teleport(x,z,Math.atan2(x-tx,z-tz))` y después `window.__arraona.frame(x,z,h,tx,tz,th)` esperando ambas promesas. Coordenadas en metros, redondeadas al centímetro:

| Cámara x, z, h | Objetivo tx, tz, th |
| --- | --- |
| −26, −40, 2.1 | −31.78, −37.63, 2.7 |
| 38, 55, 3 | 32.72, 58.77, 5.4 |
| −1007.17, −1440.83, 3.4 | −1011.48, −1434.09, 2.7 |
| −985.86, −1475.54, 3.5 | −976.60, −1467.92, 6.75 |
| −674, −880, 2.1 | −681, −877, 3.8 |
| −705, −944, 2.6 | −702.89, −937.37, 4.05 |

Comparar por categoría de acabado, tipo de balcón y fracción de huecos dentro del intervalo estimado. No puntuar rasgos ocultos o frentes no homologables. Son ejemplos de calibración, no una estimación estadística de toda la ciudad.

## Resultado visual

Se cuenta una discrepancia por categoría, no por ventana. El acabado se compara por familia de material, no por tono exacto. Los anchos del juego se calculan sobre la geometría de una planta, sumando los tramos del frente.

| Vista | Huecos antes → después | Discrepancias antes → después | Contraste |
| --- | --- | --- | --- |
| 1 | 45 → 45 % | 0 → 0 | Mantiene revoco y balcones individuales; no coincide el número exacto. |
| 2 | 45 → 47 % | 2 → 2 | Siguen faltando el despiece pétreo y el frente central sin vuelo. |
| 3 | 37 → 37 % | 3 → 2 | Se reconoce el ladrillo; quedan dos balcones en lugar de galería y huecos estrechos. |
| 4 | 65 → 42 % | 3 → 1 | Revoco sin vuelos; los huecos aún superan el intervalo estimado. |
| 5 | 74 → 44 % | 2 → 0 | Ventanas en vez de balconeras con vidrio; se conserva el revoco. |
| 6 | — | — | El encuadre muestra un paño ciego sobre la planta baja. No se puede homologar a la foto. |

Casas: 5 → 2; bloques comparables: 5 → 3. Desde el coche en `/` se ven los arcos del Ajuntament desde (185, 196) y el vano libre del paso de Muntaner desde (−1179, −1198). No se evalúa la conectividad multijugador.

## Coste observado

Chrome 159.0.8154.113, Apple M5, Metal, 800 × 500, DPR 1, calidad predeterminada de perfil nuevo, `/models/car.glb`, mismo mapa local y cámaras anteriores. Diez segundos de calentamiento por vista y 600 intervalos de `requestAnimationFrame` por serie. Cada pareja indica p50/p95, antes → después. Los intervalos no son tiempos de GPU. Llamadas y triángulos incluyen toda la escena WebGL.

| Vista | Intervalo (ms) | Llamadas | Triángulos |
| --- | --- | --- | --- |
| 1 | 49,9/66,7 → 33,3/66,6 | 128/131 → 139/166 | 719659/728227 → 772561/879523 |
| 2 | 33,3/83,4 → 49,9/66,7 | 93/105 → 78/78 | 504571/583693 → 363445/367729 |
| 3 | 33,3/66,7 → 50,1/66,7 | 175/178 → 198/211 | 1462066/1490354 → 1492232/1529580 |
| 4 | 50,0/66,7 → 50,0/83,4 | 187/215 → 215/221 | 1445583/1526685 → 1632810/1716656 |
| 5 | 66,6/66,7 → 33,3/66,6 | 153/168 → 160/178 | 1170102/1237804 → 1242979/1307391 |
| 6 | 33,2/83,4 → 33,4/66,6 | 183/186 → 203/206 | 1094516/1098800 → 1193003/1201571 |

El aumento del p95 de intervalo en la vista 4 no se repitió en otra serie de 600 fotogramas (16,8/66,6 ms, 242/251 llamadas y 1710600/1720292 triángulos). Hubo tráfico, reconexiones y movimiento del vehículo aun con cámara fija. Los contadores globales variaron incluso entre ejecuciones del mismo código; no permiten atribuir el cambio al coste de las fachadas.

Como control, se reconstruyeron sin tráfico las mismas partes de la celda con algún vértice a menos de 70 m del objetivo, en detalle cercano. En orden de vista: 39209 → 38861, 39627 → 39165, 38893 → 36429, 33266 → 29484, 24506 → 24424 y 25888 → 25822 triángulos. Cuatro lotes no vacíos en todos los casos. Este control aísla la geometría de edificios; no garantiza el coste de la escena completa.