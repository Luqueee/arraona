# Design

## Context

El [pliego municipal, sección 3.1](https://contractaciopublica.cat/portal-api/descarrega-document/302589414/3D3E5E1826A0F2AECD51BC5BDA0FFDF0#page=14) distingue la fuente transitable de la parabólica. Documenta tres filas, dimensiones aproximadas y alturas, no coordenadas de juego. La [crónica de apertura](https://www.3cat.cat/3catinfo/sabadell-estrena-placa-freda-de-dia-elegant-de-nit/noticia/3198267/) sitúa los surtidores ante la cortina del sector norte. No confundirlos con las fuentes de beber de tools/world/stages/props.ts.

En la ortofoto ICGC posterior a la obra de 0_0 (4000 px/km), la trama clara de tres filas empieza en el píxel (2648,6; 2155,4) y termina cerca de (2656,2; 2267,1). Eje local estimado (162,15; 38,85) → (164,05; 66,79) m, incertidumbre aproximada de 0,5 m. La salida de emergencia y el ascensor FGC al oeste permiten distinguir los extremos en la [planta municipal, pp. 29–31](https://contractaciopublica.cat/portal-api/descarrega-document/302391650/A7A8A743FEC9F87B7D9FAF4B1F1E86E5#page=29). La envolvente hidráulica de 28,20 × 2,80 m contiene la zona activa de 28 × 2,4 m. En el mapa local las 8.207 muestras a intervalos de 10 cm de la envolvente caen sobre piedra; el centro de mobiliario más cercano es un banco a 0,95 m del borde, y el tronco más cercano queda a 5 m.

## Goals / Non-Goals

Reproducir la escala y diferencia entre chorros y niebla, con la piedra visible en reposo. No simular hidráulica, proyecciones de luz, coreografías ni calendario festivo.

## Decisions

- Contrastar los extremos con dos hitos fijos de ortofoto y una vista posterior a la obra en 0_0. Registrar coordenadas y margen de incertidumbre. No deducir el centro de la máscara del granito ni desplazar mobiliario para hacer sitio. Si faltan anclajes fiables, detener la colocación y solicitar una referencia.
- Adoptar como ciclo diario la franja común del [horario municipal de verano de 2025](https://web.sabadell.cat/noticies-historic/ajuntament/item/sabadell-torna-a-obrir-les-fonts-ornamentals). No extrapolar la ampliación hasta las 23:00 de viernes y sábado ni usar la fecha del dispositivo. Recalcular el estado al cambiar la hora de la escena.
- Asociar el grupo a la carga y retirada de la celda en apps/web/src/app/world/city.tsx. Muestrear la superficie terminada de cada salida una vez. No crear un volumen de agua, modificar el raster ni reutilizar las salpicaduras de vehículos.
- Agrupar salidas, chorros y pulverizadores por instancias con geometría compartida, cotas de recorte que incluyan los chorros y fase calculada en el material. Usar el reloj y el ciclo de render existentes. Sin bucle adicional, luces por salida ni asignaciones por fotograma. Fuera de cámara o alcance, omitir dibujo y trabajo dinámico; en reposo conservar solo las salidas. Liberar recursos propios al retirar el grupo.

## Risks / Trade-offs

La transparencia puede tapar vehículos o costar demasiado de cerca: probar desde dentro y reducir solapamiento antes de añadir detalle. El terreno inclinado puede ocultar salidas: comprobar ambos extremos. Si el nivel de detalle cambia bruscamente, atenuar la pulverización a distancia sin mover los anclajes.
