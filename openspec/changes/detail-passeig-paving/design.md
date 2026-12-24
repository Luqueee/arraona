# Design

## Context

En apps/web/src/app/world/ground/materials.ts, stone usa first con vGround y después sustituye el color con una cuadrícula girada basada en vPlan, pero conserva el 35 % de la pendiente original. bake-textures.ts genera losas a matajunta. No basta con oscurecer las líneas.

## Goals / Non-Goals

Una sola trama estable desde el coche y a pie. No cambiar el generador de calles, texturas compartidas, materiales de otros barrios ni el mapa físico.

## Decisions

- El [proyecto municipal](https://web.sabadell.cat/noticies-districtes-historic/item/el-passeig-de-la-placa-major-guanyara-superficie-verda-comptara-amb-mes-arbres-brolladors-d-aigua-i-una-cortina-d-aigua-i-llum) distingue granito y banda de servicio. Contrastar el aparejo con la [galería de reapertura de 2022](https://www.diaridesabadell.com/sabadell/2022/11/24/fotos-nou-passeig-sabadell/). Sin evidencia suficiente, conservar los 60 × 40 cm y la alineación actuales como aproximación. No incorporar fotos al juego.
- Dentro de la máscara actual de piedra de 0_0, derivar tono, junta y pendiente de borde de la misma coordenada local. Transformar la pendiente a la base del material y sustituir la normal de junta genérica. Conservar grano fino sin otro dibujo de losas. Fuera, mantener la ruta original.
- Calcular la huella de píxel antes de las discontinuidades de celda y atenuar relieve y contraste juntos. Evitar planos superpuestos, nuevas texturas y trabajo por fotograma en CPU.

## Referencias comprobadas

Las vistas de [Roger Benet](https://radiosabadell.fm/sites/default/files/styles/imatge_fitxa_noticia/public/2024-04/DSC_6665_Roger%20Benet.jpg?itok=ueDdPiSB) y [David Chao](https://d5r1tkwwv7d5g.cloudfront.net/articulos/articulos-520623.jpg) muestran juntas rectas junto a las terrazas y piedra gris clara bajo distinta iluminación. El proyecto municipal separa la banda de circulación. Ni el ángulo, ni el aparejo completo, ni el tono calibrado, ni las dimensiones están acreditados: se mantiene como aproximación la trama de 60 × 40 cm con giro de unos 3,7°.
## Risks / Trade-offs

Una pendiente invertida convierte ranuras en resaltes: verificar con luz desde ambos lados. El filtrado excesivo borra detalles cercanos: comparar planos fijos y conducción. Si aumenta el coste, simplificar el perfil antes de añadir muestras. Revertir solo la rama local si falla la comprobación.
