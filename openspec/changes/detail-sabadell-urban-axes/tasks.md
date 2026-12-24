# Tasks

## 1. Referencias y línea base

- [x] 1.1 Contrastar el frente de la parte `.6`, los límites peatonales y las paradas 013/049 con las fuentes de `design.md`, la ortofoto y las celdas locales. Registrar procedencia, fecha y diferencias entre proyecto y obra visible, sin copiar fotos al juego.
- [x] 1.2 Con `bun run dev` abrir la ciudad `/`, descartar redirecciones a `?pista` y guardar cámaras, capturas y mediciones iniciales según 3.2. Incluir los dos ángulos del Casal, ambos extremos del Passeig y las dos paradas de día y de noche.

## 2. Intervenciones independientes

- [x] 2.1 Modelar las cinco arcadas de la Rambla. En `tests/world/buildings/` comprobar profundidad del fondo respecto de los pilares, conservación de balcones y ausencia de cambios en otra parte de la finca. Ejecutar `bun test tests/world/buildings`.
- [x] 2.2 Aplicar el granito solo a la plataforma del Passeig. Probar con `bun test` el recorte de una superficie que cruce el límite, la continuidad entre fragmentos, la exclusión de calzada, pasos y parterres y la igualdad del raster físico antes y después.
- [x] 2.3 Adaptar el panel de las dos marquesinas de Francesc Macià y regenerar los recursos afectados con las herramientas del proyecto. Contrastar las variantes 4 y 21 con la 0 y otra parada urbana: nombre y líneas legibles, una pantalla por parada objetivo, ninguna en los controles. Ejecutar `bun test tests/world/prop-field.test.ts` y comprobar que el panel acompaña al objeto al ocultarse o sufrir daños.

## 3. Integración en ciudad

- [x] 3.1 Repetir las vistas de 1.2 desde el coche, alejarse hasta descargar cada celda y volver. Contrastar con las fuentes y comprobar que no se duplican detalles, no se abre un paso en el Casal y se mantienen circulación, impactos y pista. Ejecutar `bun run typecheck`, `bun run architecture:check`, `bun run api:check` y `bun run lint`.
- [x] 3.2 Comparar antes y después una cámara fija por eje manteniendo mapa, hora, tráfico controlado, vehículo, calidad, resolución, DPR, navegador y dispositivo. Tras 10 s de calentamiento recoger 600 fotogramas por vista y versión; informar p50/p95 de intervalos de fotograma, llamadas y triángulos. Aislar y corregir cualquier subida reproducible del p95 superior al 5 % atribuible al cambio.
