# Design

## Context

`sites.ts` identifica el Casal por parte, no por el nombre del edificio. `monuments.ts` dibuja cinco puertas arqueadas en una banda. El suelo se construye por superficies sin nombre de calle; su clasificación también se usa en física. Las marquesinas ya tienen cristal, panel suspendido y un atlas por parada. El generador reserva la variante cero para las no identificadas.

## Goals / Non-Goals

**Goals:** usar las selecciones existentes, preparar el detalle al construir cada celda y mantener la representación lejana y el ciclo de vida de sus objetos.

**Non-Goals:** crear un clasificador general de barrios, introducir otro bucle de renderizado, reproducir fotografías como texturas o modificar `props.json`, `streets.json` o los volúmenes catastrales.

## Decisions

1. **Rambla, celda `0_0`.** En la cara principal de `5998023DF2959H.6`, entre (287,86; 418,46) y (294,39; 437,25), sustituir la banda plana inferior por pilares, arcos con intradós y un fondo cerrado. Compartir la división en cinco con los balcones. Limitar el retranqueo al volumen disponible, sin desplazar el frente a la acera. Evitar arcos superpuestos a las puertas actuales. Contrastar las proporciones con la [ficha del Casal](https://www.poblesdecatalunya.cat/element.php?e=1496) y el [repertorio municipal](https://www.sabadell.cat/ca/fitxes-repertori?id=102607&option=com_content&view=article).
2. **Passeig, celda `0_0`.** Delimitar en coordenadas del mundo la plataforma mediante la ortofoto y los contornos existentes, tomando la vía 82485278 como referencia, no como polígono. Aplicar una máscara solo sobre superficie peatonal en la preparación visual del suelo, con juntas ancladas al mundo. Conservar prioridades de señalización y bordes, sin añadir planos coplanares ni cambiar el raster físico. La [descripción municipal](https://web.sabadell.cat/noticies-districtes-historic/item/el-passeig-de-la-placa-major-guanyara-superficie-verda-comptara-amb-mes-arbres-brolladors-d-aigua-i-una-cortina-d-aigua-i-llum) distingue granito y asfalto; no permite deducir las dimensiones exactas de cada losa.
3. **Eix Macià, celda `-1_-1`.** El [estudio de movilidad](https://fitxers.sabadell.cat/urbanisme/EAMG_Francesc_Macia_signat.pdf) es la referencia para el equipamiento. Contrastar las fotos con las marquesinas locales (230,56; 282,91) y (252,48; 280,91). `tools/world/data/tus-stops.json` asocia las referencias 13 y 49 a las variantes actuales 4 y 21. Resolver por referencia al preparar el atlas, no fijar esos índices como identidad permanente. Reutilizar la cara del panel suspendido de `tools/blender/props.py`, diferenciando el área de pantalla de la placa de líneas. Usar información estática de la parada. Mantener el panel en la misma instancia; no añadir otro poste ni otra fuente de luz.

## Risks / Trade-offs

- El relieve puede hacer pensar que se puede entrar. Mantener un fondo visible y comprobar la perspectiva a nivel del coche; no representar un túnel.
- Un polígono completo puede atravesar el borde del Passeig. Recortar el efecto con la máscara en vez de recolorear por centroide o por calle más próxima.
- El atlas comparte regiones entre postes y marquesinas. Aislar el área de pantalla y comprobar otras variantes y ambos niveles de detalle. Si faltan datos de identificación, mantener el aspecto genérico.
- Verificar las fotos y conservar su procedencia sin redistribuirlas. No presentar dimensiones aproximadas ni planes municipales como mediciones de obra ejecutada. Cada tratamiento debe poder retirarse sin regenerar la ciudad.
