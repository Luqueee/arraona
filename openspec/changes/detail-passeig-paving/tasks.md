# Tasks

## 1. Referencia y comparación

- [x] 1.1 Contrastar las fuentes del diseño con los bordes de las terrazas y la franja de servicio. Registrar qué dimensiones y orientación están documentadas y cuáles son aproximaciones.
- [x] 1.2 Abrir la ciudad con bun run dev, descartar redirección a ?pista y guardar vistas desde (150,68) hacia (151,55) y desde (150,35) hacia (150,48), a 1,9 m. Capturar suelo cercano a pie, mediodía y luz lateral desde ambos lados. Registrar un cruce y una plaza de piedra exterior como controles.

## 2. Material y límites

- [x] 2.1 Unificar el despiece en la rama local de piedra. Repetir las capturas y comprobar que las juntas se ven hundidas, sin bordes dobles ni relieve genérico desplazado.
- [x] 2.2 Filtrar las juntas en movimiento. Recorrer ambos sentidos y volver tras descargar 0_0; contrastar juntas con referencias fijas y descartar parpadeos o saltos.
- [x] 2.3 Comparar el paso a la banda de servicio, marcas y transversal, la plaza de control y ?pista. Ejecutar bun test tests/streets/surfaces.test.ts packages/physics/tests/surface-map.test.ts y comprobar que la misma trayectoria conserva superficie, altura y adherencia.

## 3. Coste y entrega

- [x] 3.1 Antes y después, usar ambas cámaras, mismo mapa, vehículo, tráfico, hora, calidad, resolución, DPR, navegador y equipo. Tras 10 s de calentamiento medir 600 fotogramas por vista; registrar p50/p95 de intervalos y llamadas de dibujo. Repetir en orden inverso ante regresiones y aislar su causa. No confundir intervalos con tiempo de GPU.
- [x] 3.2 Ejecutar bun run typecheck y la validación estricta del cambio. Registrar resultados y limitaciones sin publicar el mundo.

## Verificación

Ciudad en /, con la misma versión local del mapa, Chrome 159.0.8154.113 en Mac arm64, 800 × 500, DPR 1, calidad media, car.glb, tráfico activo (27–28 vehículos al iniciar), 12:30 y cámaras de 1.2. Dos pasadas en orden inverso, 10 s de calentamiento y 600 muestras por cámara y versión en cada pasada. Intervalos de requestAnimationFrame y llamadas WebGL, no tiempos de GPU.

| Pasada y vista | Material | ms p50/p95 | Llamadas p50/p95 |
| --- | --- | --- | --- |
| 1 norte | Anterior | 33,4/83,3 | 136/157 |
| 1 norte | Nuevo | 50/66,8 | 136/148 |
| 1 sur | Anterior | 33,3/66,6 | 198/198 |
| 1 sur | Nuevo | 66,7/133,3 | 118/139 |
| 2 norte | Nuevo | 66,6/133,2 | 157/192 |
| 2 norte | Anterior | 33,4/149,9 | 178/192 |
| 2 sur | Nuevo | 49,9/150 | 139/145 |
| 2 sur | Anterior | 50/133,4 | 142/145 |

La segunda pasada sirvió el módulo original al mismo cliente para aislar el material. Al sur, con 145 llamadas p95 en ambas versiones, el p95 nuevo fue 16,6 ms mayor; al norte fue 16,7 ms menor. El tráfico y el trabajo visible no son deterministas. No se puede descartar un coste en la vista sur ni atribuir la variación completa al material.

Capturas a las 7:30, 12:30 y 17:30, a pie y en ambos sentidos, con salida a (1250,20) y nueva petición de 0_0 al volver. Sin doble trama ni saltos visibles en las muestras; no es una medición continua de parpadeo. Controles: banda (175,80), transversal (155,0), Plaça del Doctor Robert (155,160) y /?pista. Coinciden muestras de terreno, polígonos y 121 consultas de adherencia y paso cada 25 cm desde (155,80) hasta (185,80). Cuatro pruebas de superficies y física superadas, typecheck y validación estricta correctos. Mundo sin publicar.
