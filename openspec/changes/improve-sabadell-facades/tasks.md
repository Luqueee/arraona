# Tasks

## 1. Referencias y línea base

- [x] 1.1 Seleccionar seis frentes residenciales que cubran las dos escalas y las tres épocas entre el Centre, Ca n’Oriac y el entorno del Eix Macià. Registrar para cada uno referencia catastral, fuente permitida, fecha, acabado, proporción de huecos y extensión de balcones. Distinguir estimaciones de observaciones.
- [x] 1.2 Capturar las seis vistas antes del cambio con `bun run dev`, guardar posiciones y orientación reproducibles y medir según 3.2. Confirmar que la URL final corresponde a la ciudad y no a `?pista`.

## 2. Composición residencial

- [x] 2.1 Ajustar perfiles en `style.ts` según las referencias. Con `bun test tests/world/buildings/facades.test.ts` comprobar diferencias visibles en 1930, 1960 y 2005, límites 1949/1950, 1987/1988 y dos/tres plantas, y conservar hitos, oficinas y naves.
- [x] 2.2 Adaptar módulos y accesos en `walls.ts`. En el mismo archivo de pruebas comprobar geometría de casa y bloque de 2005, frente de un solo acceso, esquina, medianera y paso cubierto. Ejecutar `bun test tests/world/buildings` para incluir colisiones.
- [x] 2.3 Comprobar con una finca de alturas distintas que al reconstruir la celda se repiten huecos y acabados y coinciden las cotas comunes. Ejecutar `bun test tests/world/buildings/facades.test.ts` y `bun run typecheck`.

## 3. Verificación en ciudad

- [x] 3.1 Repetir las seis capturas y contrastar con las fuentes. Exigir menos discrepancias totales de acabado, tipo de balcón y proporción de huecos que antes, sin empeorar ninguna de las dos escalas. Revisar también un hito y un paso cubierto desde el coche.
- [x] 3.2 Comparar antes y después manteniendo mapa, escena, cámara, vehículo, calidad, resolución, DPR, navegador y dispositivo. Tras 10 s de calentamiento por vista, recoger 600 fotogramas, informar p50/p95 de tiempo de fotograma, triángulos y llamadas de dibujo. Investigar y corregir aumentos reproducibles del p95 superiores al 5 % antes de aceptar.