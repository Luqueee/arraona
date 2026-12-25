# Tasks

## 1. Emplazamiento y referencia

- [x] 1.1 Registrar dos hitos fijos, ortofoto y vista posterior a la obra según design.md. Verificar los extremos, orientación y huella contra superficie peatonal, banda de servicio, árboles y terrazas. Detenerse si no se puede identificar el emplazamiento.
- [x] 1.2 Abrir la ciudad con bun run dev, descartar redirección a ?pista y guardar cámaras desde ambos extremos, dentro de la fuente y fuera de vista. Tomar línea base de 3.2 y del cruce a pie y en coche.

## 2. Fuente y funcionamiento

- [x] 2.1 Preparar la distribución local y probar con Bun las tres filas de 24 puntos distintos, las dimensiones, las alturas máximas y el apoyo en la piedra. Verificar el intervalo activo antes, durante y después de cada límite, medianoche y saltos hacia atrás.
- [x] 2.2 Integrar salidas enrasadas, chorros y pulverización con el ciclo de la ciudad. Comprobar de cerca y a distancia a las 12:00, 15:00, 20:00 y 22:00, sin recargar. Revisar ambos extremos y la visibilidad desde dentro.
- [x] 2.3 Descargar 0_0 y volver en otra franja tres veces. Verificar posición estable, una sola instalación, liberación de recursos y ausencia de trabajo dinámico fuera de vista. Ejecutar bun test tests/world/stream.test.ts tests/world/terraces.test.ts y las pruebas nuevas.

## 3. Integración y coste

- [x] 3.1 Repetir ambos cruces en marcha y en reposo, comparar altura, adherencia, paso y ausencia de inmersión. Ejecutar bun test packages/physics/tests/surface-map.test.ts y comprobar por separado ?pista y las fuentes de beber.
- [x] 3.2 Comparar antes y después en cada cámara con el mismo mapa, hora, tráfico, vehículo, calidad, resolución, DPR, navegador y equipo. Tras 10 s de calentamiento registrar 600 fotogramas por vista, p50/p95 de intervalos y llamadas de dibujo. Aislar regresiones repitiendo en orden inverso. No presentar intervalos como tiempo de GPU.
- [x] 3.3 Ejecutar bun run typecheck, bun run architecture:check, bun run api:check, bun run lint y validación estricta del cambio. Registrar resultados y límites sin publicar el mundo.
