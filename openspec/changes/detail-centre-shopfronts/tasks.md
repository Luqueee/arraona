# Tasks

## 1. Referencias y línea base

- [x] 1.1 Contrastar el frente mixto de la Rambla, el 66 del Passeig y los locales del lado opuesto con los candidatos de `design.md`, direcciones municipales, partes y vistas de calle fechadas. Registrar fuente, cara, orden de accesos y rasgos confirmados por frente, sin copiar fotos. Verificar al menos un frente por eje y un toldo documentado; sustituir cualquier candidato ambiguo por otro acreditado del mismo eje.
- [x] 1.2 Con `bun run dev` abrir `/` y descartar una redirección a `?pista`. Guardar vistas frontales y oblicuas de cada selección y una transversal de control, posición de contacto del coche y mediciones iniciales según 3.2.

## 2. Composición de la planta baja

- [x] 2.1 Seleccionar por parte y cara, ordenar los locales y reservar portales acreditados. Probar con `bun test tests/world/buildings` dos anclajes en un vano en ambos órdenes, categoría cero, cara transversal, arista desplazada y evidencia insuficiente. Comprobar que no se pierde un negocio ni se decora otra cara.
- [x] 2.2 Componer cristaleras, acceso comercial y portal de la Rambla. Verificar en los buffers de `buildBuildings` y con `bun test tests/world/buildings` que los huecos no se solapan y se conservan plantas altas, otras caras, medianeras, patios y las cinco arcadas del Casal.
- [x] 2.3 Ajustar el frente de madera y el toldo del Passeig, así como la separación de locales y rótulos por categoría. Con `bun test tests/world/buildings` comprobar límites laterales y verticales, ausencia de portal inventado, rótulos sin duplicación y omisión del toldo si falta evidencia o espacio. Contrastar las vistas oblicuas con las referencias.

## 3. Integración y coste

- [x] 3.1 Repetir las cámaras de 1.2 de día y noche, descargar `0_0` y volver. Comprobar orden, legibilidad, ausencia de parpadeos y duplicados, misma posición de contacto y pista independiente. Ejecutar `bun run typecheck`, `bun run architecture:check`, `bun run api:check` y `bun run lint`.
- [x] 3.2 Comparar antes y después una cámara fija por eje, con el mismo mapa, hora, tráfico controlado, vehículo, calidad, resolución, DPR, navegador y dispositivo. Tras 10 s de calentamiento recoger 600 fotogramas por vista y versión. Informar p50/p95 de intervalos de fotograma, llamadas y triángulos; aislar y corregir cualquier subida reproducible del p95 superior al 5 % atribuible al cambio.
