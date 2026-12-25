# Tasks

## 1. Referencia y adaptación

- [x] 1.0 Incorporar `7a40b8f` de `origin/main` conservando los surtidores locales antes de medir. Usar esa misma base en ambas capturas. Comprobar pintura, cristales desde dentro y fuera y ausencia de manchas fijas al inclinar la cámara sobre la calzada, tanto a las 12:00 como a las 22:00.

- [x] 1.1 Capturar con bun run dev la ciudad real sin redirección a ?pista. Guardar cámaras y máscaras del Passeig (160, 41; hacia 162,6, 43), un frente comercial y una calle residencial a las 06:30, 12:00, 20:00 y 22:00. Registrar la referencia de 3.2 con los surtidores presentes.
- [x] 1.2 Unificar la transición nocturna urbana y ajustar la luz ambiental. Probar ambos sentidos, medianoche y saltos manuales. Comparar contraste entre bordillo y acera en sombra, cielo y control diurno antes y después.

## 2. Iluminación local y materiales

- [x] 2.1 Extraer emisores de farolas y comercios y generar huellas por celda. Probar caída de intensidad, solapamiento, orientación exterior, persiana cerrada y ausencia de luz sobre otra altura. Ejecutar bun test packages/engine/tests/shopfronts.test.ts y las pruebas nuevas.
- [x] 2.2 Integrar la textura en el suelo. Cruzar un límite de celda de noche, derribar y restaurar una luminaria y repetir tres cargas y descargas. Comprobar continuidad, ausencia de luz residual y liberación de recursos con bun test tests/world/stream.test.ts y en navegador.
- [x] 2.3 Agrupar ventanas y coordinar emisión comercial y reflejos entre niveles de detalle. Ejecutar bun test tests/world/buildings/{facades,shopfronts}.test.ts. Alejarse y volver a la misma hora para comparar estados y tonos.
- [x] 2.4 Adaptar vidrio, piedra y surtidores a la luz disponible. Ejecutar bun test tests/world/passeig-jets.test.ts. Comparar fondo visible, píxeles saturados y rugosidad aparente desde ambos extremos a las 20:00 y 22:00.

## 3. Regresión y entrega

- [x] 3.1 Repetir 1.1 a pie y en coche, comprobar por separado ?pista y adjuntar capturas emparejadas con hora y URL final.
- [x] 3.2 Medir antes y después en el mismo equipo, navegador, mapa, cámara, vehículo, tráfico, hora, calidad, resolución y DPR. Separar 10 s de calentamiento y 600 fotogramas por vista; registrar p50/p95 de intervalos y llamadas, memoria por celda y tiempo de carga. Repetir en orden inverso si hay regresión. No confundir intervalos con tiempo de GPU.
- [x] 3.3 Ejecutar bun run typecheck, bun run architecture:check, bun run api:check, bun run lint y validación estricta de OpenSpec. Separar fallos previos de regresiones.
