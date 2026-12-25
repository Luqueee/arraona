# Design

## Context

En env/environment.tsx el cielo, la luna, la luz difusa urbana y la exposición dependen de la altura solar. buildings/view.ts usa franjas horarias distintas para las fachadas. props/materials.ts ilumina la propia lámpara. facade-shader.ts selecciona ventanas individuales y passeig-jets.ts calcula el color del agua sin consultar la luz de la escena.

## Goals / Non-Goals

Mejorar lectura de la calle a pie y desde el coche, sin iluminar todas las superficies por igual. No simular interiores reales, lluvia, trazado de rayos ni sombras dinámicas individuales. No introducir otro bucle ni alterar la pista.

## Decisions

- Usar como base los reflejos de `origin/main` (`7a40b8f`). Mantener `paint-material.ts`, `surface-detail.ts`, `WINDOW_GLASS` y la atenuación de oclusión rasante de `NearFadeAO`. La luz ambiental debe llegar al vehículo mediante su iluminación existente, sin sumar una segunda capa especular. El cálculo del cristal usa coordenadas del habitáculo: no trasladarlo a fachadas. Evaluar los reflejos desde el interior y el exterior al girar la cámara.

- Usar una transición urbana continua basada en altura solar, compartida por edificios, mobiliario, suelo y agua. Separar intensidad indirecta y exposición; ajustar el relleno en sombras antes de subir exposición. Mantener el camino diurno y el comportamiento de pista.
- En el trabajador de celda obtener centros de luminarias y frentes comerciales de la misma geometría que se dibuja (walls.ts y shopfronts.ts). Conservar normal exterior, anchura, persiana y semilla de encendido. No inferir el estado por color de píxel.
- Rasterizar contribuciones locales en una textura RG8 lineal por celda, un canal por familia, inicialmente 1024² (2 MiB sin mipmaps). Luces de farola con caída suave y escaparates con lóbulo orientado hacia fuera. Recortar por altura y superficie para no iluminar puentes o interiores desde abajo. Evitar luces Three.js por emisor: su coste crecería con cada calle.
- Registrar huellas que cruzan el borde en ambas celdas con coordenadas globales y margen de filtrado. Al cargar, descargar, romper o restaurar una farola, reconstruir solo regiones afectadas desde las fuentes restantes. Mantener los materiales compartidos y seleccionar la textura del lote al dibujar. Liberar texturas y registros al retirar celdas, también si se cancela la carga.
- Agrupar ventanas por fachada, planta y tramo como aproximación visual a una vivienda. Usar semilla estable común en los niveles de detalle, variando cortinas por apertura. Mantener el estado de cada comercio coherente entre emisión y huella. Modular reflejos según rugosidad y luz disponible; ajustar el agua antes del mapeo tonal, sin modificar horarios.

## Risks / Trade-offs

Una textura por celda consume memoria y puede perder detalle en aceras estrechas. Medir coste por celda, carga y bandas en bordes antes de aumentar resolución. Comparar vistas estáticas con máscaras de cielo, acera y vidrio para separar cambios de exposición de la luz local. Controlar el coste en el Passeig contra la versión con surtidores, no contra una versión anterior sin ellos.
