# Design

## Context

En la celda 0_0, la versión 28b4a64 contiene dos mesas en x=149,26 y z=43,70–46,80 y tres en x=151,22–154,32 y z=57,04–60,14. Son candidatos, no mediciones reales. En tools/world/stages/props.ts cada punto de restauración propone de tres a seis conjuntos a paso de 3,1 m y las plazas pueden añadir otros cinco. La variante elige el color. En tools/blender/props.py cada conjunto agrupa una mesa, cuatro sillas y un parasol centrado; el colisionador intacto representa la mesa.

## Goals / Non-Goals

**Goals:** reproducir dos agrupaciones verificadas, su separación, presencia o ausencia de cubierta y orientación, manteniendo paso y respuesta física.

**Non-Goals:** no simular la ocupación según hora, licencias, clientes sentados, pilas de sillas ni publicidad. No inferir el aforo real contando personas.

## Decisions

1. **Situar antes de mover.** [Ràdio Sabadell, 22-04-2024](https://radiosabadell.fm/noticia/les-assegurances-i-la-contaminacio-acustica-principals-queixes-dels-sabadellencs) publica una [foto de Roger Benet](https://radiosabadell.fm/sites/default/files/styles/imatge_fitxa_noticia/public/2024-04/DSC_6665_Roger%20Benet.jpg?itok=ueDdPiSB) con mesas descubiertas delante, parasoles claros agrupados detrás y un paso lateral. [iSabadell, 19-08-2025](https://www.isabadell.cat/sabadell/economia/comerc/nou-passeig-de-la-placa-major-306547/) sitúa restauración en poniente. Son fechas de publicación. Contrastar el acceso al metro, alineación de árboles y fachadas con otra vista posterior a la reforma de 2022. Exigir dos referencias espaciales fijas por grupo. Si no encaja el 37–43, buscar otro tramo del mismo Passeig; si no se acreditan dos grupos, detener la selección y comunicarlo.
2. **Sustituir en origen.** Declarar posiciones locales, orientación y cubierta por agrupación en el generador. Vincularlas a los puntos y polígonos contrastados, no al nombre ni a un rectángulo de todo el paseo. Conservar el orden de generación; evitar tanto la segunda siembra por local como el relleno posterior de plaza en la zona reservada. No borrar elementos ya estampados ni filtrar solo en pantalla: las reservas y los índices de impacto quedarían desfasados. No modificar datos publicados a mano.
3. **Comprobar el espacio ocupado.** Reutilizar las validaciones de colocación sobre coordenadas redondeadas: huella de 2,5 m de lado en pavimento peatonal, márgenes actuales de muro y bordillo de 1,3 y 1 m, reservas y obstáculos. Mantener el rechazo de centros a menos de 3 m del eje de servicio y verificar el paso efectivo entre bordes. Reservar rutas de 1,2 m hasta los accesos, además del control local de continuidad. Comprobar el vuelo de radio 1,42 m frente a otros parasoles y obstáculos altos. Rechazar posiciones inseguras sin rellenarlas aleatoriamente.
4. **Reutilizar piezas y física.** Mantener el conjunto actual para mesas cubiertas. Para las descubiertas componer la mesa y las cuatro sillas existentes como una única variante de conjunto, sin poste ni lona en ninguno de los dos niveles de detalle. Comprobar primero el dominio de variantes en packages/shared/src/data/contracts.ts y sus consumidores. Reservar un valor libre compatible sin reinterpretar colores previos. Conservar un índice y un colisionador de mesa por conjunto; derivar del mismo dato las piezas de daño, sin crear un parasol al romper una mesa descubierta. Mantener paridad entre cliente y servidor. Si exige un cambio de formato o protocolo, detenerse y revisar el alcance antes de hacerlo.

## References and placement

La [segunda vista, David Chao, Diari de Sabadell, 30-07-2023](https://d5r1tkwwv7d5g.cloudfront.net/articulos/articulos-520623.jpg) muestra una fila bajo parasoles paralela a los escaparates y arbolado. No identifica los números. La configuración de cubierta se estima a partir de la vista de Benet; ni el color ni los centros son mediciones. Las dos fotos aportadas por el usuario definen el mobiliario común de la ciudad: silla de aluminio con arco y tres bandas, mesa cuadrada con patas dobles en las esquinas. Esta corrección no cambia el modelo de circulación.

En la celda 0_0, el ascensor FGC (OSM 13578203636, 153,28; 55,18) separa los dos frentes occidentales. Al norte, frente al punto 5484118062 (143,06; 46,80), se estiman dos mesas descubiertas a 3,1 m entre sí; al sur, frente al 5484136626 (141,92; 57,04), tres cubiertas al norte del almez (149,74; 65,04). Se conservan el paso longitudinal junto a la fachada y la aproximación transversal al ascensor. La asociación con los dos puntos es geométrica, no atribuye la explotación a los comercios. Se sustituye tras la distribución ordinaria para no desplazar mobiliario ajeno. Si falta un hito o se desplaza más de un metro, rige la distribución ordinaria.

## Risks / Trade-offs

- Las mesas cambian por temporada. Representar una configuración fechada y distinguir proporciones estimadas de posiciones confirmadas.
- Añadir una variante puede multiplicar lotes o afectar la pista. Reutilizar materiales, instancias y distancias actuales; medir con la misma cámara. Sin trabajo extra por mesa en cada fotograma.
- Validar en un borrador de mundo aislado. Distribuir datos y recursos compatibles juntos solo al publicar; no incluir public/world ni cachés en el repositorio.
