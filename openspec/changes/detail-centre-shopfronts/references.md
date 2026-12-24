# Referencias de planta baja

Vistas desde la acera, de izquierda a derecha. Coordenadas de la celda `0_0` y portales de `addresses.json`; anchos estimados a partir de los paños y no mediciones de obra. Fechas de las fotos de la Dirección General del Catastro según EXIF. Se usan como referencia, no se distribuyen las imágenes ni se reproducen marcas.

- **Rambla, 51–53** (277,1;383,5 y 278,4;387,1). 5998017DF2959H.4, de (274,86;380,95) a (277,58;388,80). [Catastro, 26-11-2015](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=5998017DF2959H) y [Enric, 31-10-2022](https://commons.wikimedia.org/wiki/File:70_Cases_a_la_Rambla,_51-57_(Sabadell).jpg): dos vitrinas flanquean la entrada, portal independiente a la derecha (aprox. un cuarto del frente). [Contracampo](https://commons.wikimedia.org/wiki/File:64_Cases_a_la_Rambla,_43-53_(Sabadell).jpg). Se conserva la categoría cartográfica 27, no el inquilino de 2022.
- **Passeig de la Plaça Major, 66** (176,5;2,2). 5802809DG2050B.1, de (174,17;2,55) a (177,88;4,49). [Catastro de la finca contigua, 22-11-2015](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=5802810DG2050B) permite identificar el giro hacia Palanca por el edificio amarillo vecino; la foto de la propia parcela muestra otra calle. [Estudio, p. 2, curso 2015–16](https://diposit.eina.cat/bitstream/handle/20.500.12082/678/2015_2016_celada_prior_guillem_annex.pdf?isAllowed=y&sequence=2): acceso acristalado junto al pilar de esquina, franjas verticales. [Dirección](https://merceriacasatraveria.com/ca/contacte/) y [descripción de 20-11-2024](https://www.isabadell.cat/sabadell/economia/comerc/casa-traveria-premi-establiment-centenari-premi-nacional-comerc-284127/): mercería, madera y toldo rojo. Se estima un tercio para el acceso. Sin extrapolar a Palanca.
- **Passeig, 39–43** (141,7;55,9, 142;51,6 y 142,4;47,4). 5702028DG2050B.8, de (142,66;57,51) a (143,83;45,26). [Catastro, 25-11-2015](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=5702028DG2050B) y [encuadre lateral](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=5702027DG2050B): [heladería](https://www.viudaasensi.com/es/empresa) con toldo granate, paso estrecho bajo arco, persiana azul cerrada y bar a la derecha. Se reservan aproximadamente los tercios exteriores a las dos categorías del inventario (24, 22). Se conserva el cierre central sin asignarle una actividad del atlas que no le corresponde. No se presupone que el paso sea residencial. La distribución interior tras las persianas no es visible.

## Comprobación en ciudad

Celda 0_0, SHA-256 de buildings.json: bd04983d660351c7de2cc2b923d23c79049f98e6e79da33c7112fb0fdc179345. Apple M5, Chrome 159.0.8154.113, calidad media, 800 × 500, DPR 1, car.glb detenido, 12:30, 28 vehículos activos al inicio de cada muestra. Cámara (x,z,altura) → objetivo: Rambla (269;387,3;1,9) → (276,22;384,87;2); Passeig (172,7;9,7;1,8) → (176;3,5;1,8). Calentamiento de 10 s por vista y 600 intervalos de requestAnimationFrame por fila. Percentiles p50 / p95, no tiempos de GPU. Llamadas WebGL y triángulos de toda la escena por fotograma.

| Cámara | Versión | Intervalo (ms) | Llamadas | Triángulos |
| --- | --- | ---: | ---: | ---: |
| Rambla | Antes | 33,4 / 66,7 | 117 / 124 | 603560 / 635048 |
| Rambla | Después | 66,6 / 66,7 | 100 / 118 | 588840 / 601756 |
| Rambla | Repetición | 16,7 / 83,3 | 103 / 103 | 511576 / 543064 |
| Passeig | Antes | 50,0 / 66,7 | 154 / 174 | 666314 / 711968 |
| Passeig | Después | 33,4 / 83,3 | 152 / 155 | 619638 / 659694 |
| Passeig | Repetición | 33,3 / 66,7 | 151 / 151 | 592780 / 592780 |

El aumento del p95 al pasar de 66,7 a 83,3 ms cambia de cámara al repetir. El tráfico sigue circulando y las posiciones no son idénticas. No se puede atribuir ese salto al cambio ni concluir que se mantengan los FPS. Aislando las tres parcelas sobre terrain.bin, sin tráfico, la geometría pasa de 4084 a 4154 triángulos (+4, +64 y +2, respectivamente) con igual número de rangos de dibujo.

Comprobadas siete vistas a las 12:30 y 23:45, incluida Palanca. En tres capturas sucesivas por frente a cámara fija no se apreció parpadeo. Al volver de 3_2 se volvió a solicitar 0_0 y reaparecieron los mismos huecos. Diferencias horizontales de posición del coche al empujar contra cada frente durante 3,2 s: 9,6 mm, 1,2 mm y 3,0 mm. Pista independiente en ?pista. Sesión local sin servidor multijugador.
