# Contraste urbano

Consulta: 24-12-2026. Las ortofotos ICGC de `streets_ortho.jpg` de las celdas locales tienen 4 píxeles por metro. La fecha de consulta no es la del vuelo. No se distribuyen las fotos como recursos del juego.

- **Rambla.** La [ficha de las Voltes de l’Oliver](https://www.poblesdecatalunya.cat/element.php?e=1496) distingue los cinco arcos construidos de los diecisiete previstos. La foto local del 28-01-2011 muestra fondo acristalado y balcón central compartido. El arbolado oculta parte del frente en la ortofoto. En `0_0` la única arista de calle de `5998023DF2959H.6` mide 19,89 m. El retranqueo es una aproximación visual, no una cota levantada.
- **Passeig.** El [proyecto municipal](https://web.sabadell.cat/noticies-districtes-historic/item/el-passeig-de-la-placa-major-guanyara-superficie-verda-comptara-amb-mes-arbres-brolladors-d-aigua-i-una-cortina-d-aigua-i-llum) prevé granito en vez de asfalto rojo salvo el carril de servicio. En la ortofoto de `0_0` se distingue una explanada clara al oeste de la franja de circulación, interrumpida por arbolado, accesos y un cruce en torno a z = 155. La imagen no permite certificar el despiece ni el material de cada losa. La vía 82485278 no es el contorno del pavimento.
- **Francesc Macià.** El [estudio de movilidad municipal](https://fitxers.sabadell.cat/urbanisme/EAMG_Francesc_Macia_signat.pdf#page=18), tabla 5 y fotos de la página impresa 14, documenta marquesina y teleindicador en ambas paradas. La ortofoto de `-1_-1` permite identificar las dos aceras entre pasos de peatones, no leer los paneles. Las variantes 4 y 21 en (230,56; 282,91) y (252,48; 280,91) locales corresponden a 013 y 049. Las líneas se toman del inventario TUS del juego, no de la tabla histórica. Las marquesinas adyacentes de variante 0 no se identifican como esas paradas.

## Verificación local

Ciudad `/` en Chrome 159.0.8154.113, Apple M5, 800 × 500, DPR 1, calidad media, `/models/car.glb`, 12:30 y capturas nocturnas a las 23:45. Mismo mapa local, sin regeneración. Cámaras (x, z, altura) → objetivo en metros:

- Rambla: (274, 415, 2.1) → (291, 428, 4.4) y (284, 440, 2) → (291, 428, 3.8).
- Passeig: (173, 24, 2.5) → (162, 46, 0) y (181, 146, 2.5) → (165, 127, 0).
- Macià: (−766, −717, 1.9) → (−769.44, −717.09, 2.15) y (−751, −719, 1.9) → (−747.52, −719.09, 2.15).

Se volvió desde `3_2` y se observaron nuevas solicitudes de `0_0` y `-1_-1`. El coche se detuvo ante el arco central. Tras el impacto en la 013 el indicador permaneció unido a la estructura. Los dos niveles de detalle contienen una cara de pantalla por variante objetivo y ninguna para 0 o 158. La pista se abrió por separado. Sin servidor multijugador, no se comprobó la replicación entre clientes.

Primera cámara de cada eje: 10 s de calentamiento y 600 intervalos de `requestAnimationFrame` por versión y vista. Pares p50/p95. Llamadas WebGL y estimación de triángulos enviados, no tiempos de GPU. Mismo límite de tráfico, 28 vehículos activos al inicio de cada muestra, sin sincronizar sus posiciones.

| Vista | Versión | Intervalo (ms) | Llamadas | Triángulos |
| --- | --- | ---: | ---: | ---: |
| Rambla | Antes | 50,0/66,7 | 167/182 | 855912/937460 |
| Rambla | Después | 50,0/66,7 | 141/165 | 753254/838640 |
| Passeig | Antes | 66,6/66,8 | 138/141 | 649282/680770 |
| Passeig | Después | 50,0/66,7 | 135/152 | 636610/732878 |
| Macià | Antes | 16,7/83,4 | 127/148 | 1055728/1106059 |
| Macià | Después | 33,3/83,3 | 127/127 | 1055748/1055748 |
| Passeig | Repetición después | 50,1/66,7 | 170/197 | 785540/897116 |
| Passeig | Control emparejado antes | 49,9/83,4 | 144/181 | 668977/823751 |
| Passeig | Control emparejado después | 66,6/83,3 | 144/165 | 668981/745799 |

En el Passeig los dos contadores p95 subieron más del 5 % en la primera comparación. Al cargar directamente la vista con el mismo mecanismo de entrega para los recursos originales y modificados, la subida no se reprodujo. El acabado de piedra reutiliza la misma geometría. No se deduce una mejora de velocidad: la mediana del intervalo empeoró en Macià y varió entre pasadas en el Passeig.
