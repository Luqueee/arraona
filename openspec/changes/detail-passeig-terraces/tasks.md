# Tasks

## 1. Referencias y línea base

- [x] 1.1 Contrastar dos grupos del Passeig según design.md con otra vista fechada. Registrar enlaces, dos hitos fijos por grupo, orientación, cubierta, huecos, accesos, posiciones estimadas y correspondencia con los puntos generados. No copiar fotografías ni atribuir grupos dudosos.
- [x] 1.2 Abrir la ciudad con bun run dev, comprobar que la URL no contiene ?pista y guardar cámaras desde ambos sentidos y desde la fachada. Registrar inventario original, pasos y medidas según 3.2.

## 2. Conjuntos y distribución

- [x] 2.1 Revisar el contrato y las variantes usadas. Preparar la mesa descubierta reutilizando piezas y materiales. Con bun test tests/world/prop-field.test.ts y pruebas específicas de ambos niveles verificar cuatro sillas, ausencia de poste y lona, colores anteriores intactos y una identidad por conjunto.
- [x] 2.2 Sincronizar la variante con la respuesta de impacto. Con bun test packages/simulation/tests y casos específicos de daño comprobar que se desprenden mesa y cuatro sillas y solo en la variante cubierta un parasol. Verificar los mismos índices y piezas en cliente y servidor sin cambiar mensajes.
- [x] 2.3 Sustituir solo los grupos acreditados en el generador. Añadir y ejecutar bun test tests/world/terraces.test.ts con doble origen local/plaza, grupo incierto, obstáculo, alcorque, paso de servicio, cubiertas contiguas y acceso peatonal de 1,2 m. Confirmar que no se rellena una posición descartada ni se alteran grupos ajenos.
- [x] 2.4 Generar dos veces con bun tools/world/build.ts --draft sobre las mismas fuentes. Comparar coordenadas, variantes, índices y ausencia de duplicados en 0_0; contrastar con el original fuera de las áreas seleccionadas y una celda vecina. No publicar.

## 3. Integración y coste

- [x] 3.1 Servir el borrador aislado y verificar que se carga su inventario. Repetir las cámaras de 1.2 de día y noche, cruzar los 22 m de cambio de detalle, descargar y recargar la celda, caminar hasta los accesos y conducir por el paso de servicio. Golpear una mesa de cada variante, pasar por un emplazamiento liberado y comprobar por separado el objetivo de terraza en ?pista.
- [x] 3.2 Comparar antes y después en cada sentido con idénticas fuentes de mapa, cámara, vehículo, tráfico, hora, calidad, resolución, DPR, navegador y dispositivo. Tras 10 s de calentamiento recoger 600 fotogramas por vista y versión; informar p50/p95 de intervalos, llamadas y triángulos. Aislar cualquier aumento reproducible superior al 5 % del p95 atribuible a las terrazas y corregirlo.
- [x] 3.3 Ejecutar bun run typecheck, bun run architecture:check, bun run api:check, bun run lint y la validación estricta del cambio. Registrar resultados y limitaciones.

## Verificación

Dos generaciones con --same-buildings --same-ground --draft: controles superados e inventarios idénticos byte a byte en las 13 celdas. Sin duplicados de terraza en 0_0. Antes de despejar las puertas de eventos, la comparación aislada con el generador anterior cambia solo cinco conjuntos entre 3296 objetos; conserva 2886 árboles y la celda 1_0. Posiciones estimadas, sin publicar. Comprobados día, noche, acceso, impactos, recarga y pista en Chrome. Blender: cuatro sillas por mesa, con uniones al arco en ambos niveles y sin poste para la variante 4. 12 pruebas superadas; typecheck, arquitectura, API, lint (1193 diagnósticos existentes, sin nuevas infracciones de límites) y validación estricta correctos.

Chrome 159.0.8154.113 en el mismo Mac arm64, 800 × 500, DPR 1, calidad media, 12:30, car.glb, tráfico activo (28 al inicio), mismas fuentes. Cámaras desde (150,68) y (150,35) hacia (151,55) y (150,48). Tras 10 s, 600 fotogramas por vista y versión. p50/p95 de intervalos de animación, no tiempos de GPU, y contadores WebGL:

| Vista | Versión | ms | Llamadas | Triángulos |
| --- | --- | --- | --- | --- |
| Norte | Anterior | 33,3/66,6 | 159/161 | 684068/708502 |
| Norte | Nueva | 33,4/83,3 | 156/184 | 698706/814110 |
| Sur | Anterior | 50/66,7 | 145/145 | 567997/580328 |
| Sur | Nueva | 33,3/50,1 | 144/164 | 580274/693060 |

Al invertir el orden sin generar mapa, el p95 norte pasó de 66,6 a 66,8 ms y el sur de 66,7 a 83,3 ms. El aumento cambió de sentido; el tráfico dinámico varió entre 27 y 28 vehículos. No se pudo atribuir una regresión temporal reproducible a las terrazas. Sí crece la geometría cubierta cercana de 3688 a 6634 triángulos; a distancia baja de 766 a 752. En 0_0, antes del descarte por cámara, el incremento por distancia es de 13528 triángulos al norte y 4186 al sur.
