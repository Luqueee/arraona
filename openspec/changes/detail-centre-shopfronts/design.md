# Design

## Context

`tools/world/stages/shop-fronts.ts` proyecta puntos de interés sobre aristas de calle y conserva categorías, no nombres. `frontage.ts` admite puntos a 5 cm del plano y los agrupa por vano; el último sobrescribe al anterior en caso de coincidencia. `walls.ts` divide la longitud en tramos iguales de hasta 4,8 m, reserva un extremo para puerta si está libre y sortea el toldo. Una proyección no indica dónde acaba el negocio ni si existe portal.

## Goals / Non-Goals

**Goals:** ajustar frentes concretos sin cambiar la secuencia visual de las plantas altas ni de otras caras. Identificar cada caso mediante dirección, geometría y evidencia de calle.

**Non-Goals:** deducir el comercio actual de una foto histórica, copiar marcas o imágenes, ampliar el generador de ciudad o sustituir el tratamiento general de vivienda y monumentos.

## Decisions

1. **Cruzar fuentes antes de seleccionar una cara.** Las coordenadas siguientes son de `0_0`. `public/world/addresses.json` aproxima números postales, no anchuras ni el uso de cada puerta. Contrastar la orientación y los límites con `buildings.json`, la calle y una vista fechada. Registrar URL, fecha, rasgos observados y proporciones estimadas. No usar el nombre del negocio como clave.
   - **Rambla:** [iSabadell, 25-02-2025](https://www.isabadell.cat/sabadell/economia/comerc/la-rambla-botigues-292475/) documenta cambios de local, fotos y actividad de moda. No atribuir la foto del 109 al 43. Para un bajo mixto, comprobar primero `5998017DF2959H.4`, frente entre (274.86, 380.95) y (277.58, 388.80), con categoría 27 y números 51 y 53 próximos. Su uso residencial no demuestra la posición del portal. Exigir evidencia frontal específica antes de modelarlo; si no coincide, elegir otro frente mixto acreditado de la Rambla.
   - **Passeig, 66:** [dirección del establecimiento](https://merceriacasatraveria.com/ca/contacte/) y [descripción de 2024](https://www.isabadell.cat/sabadell/economia/comerc/casa-traveria-premi-establiment-centenari-premi-nacional-comerc-284127/): madera y toldo rojo. El punto (176.5, 2.2) está junto a `5802809DG2050B.1`, con dos caras de calle. Verificar la esquina de la Palanca; no extender el toldo a las dos por defecto. No hay un punto de mercería confirmado en esa parte: admitir la categoría genérica acreditada por ambas fuentes, sin mover un punto vecino.
   - **Passeig, lado opuesto:** `5702028DG2050B.8` tiene un único frente de 12,31 m entre (142.66, 57.51) y (143.83, 45.26). Heladería (142.72, 56.90) y restaurante (143.68, 46.86) ya se proyectan en vanos distintos. El reparto actual puede introducir una puerta en el vano libre; contrastar los números 39, 41 y 43 antes de decidir si conservarla. No confundir este caso con dos puntos en un mismo vano, que se probará por separado.
2. **Resolver los intervalos antes de agrupar por vano.** Usar una selección local por parte y extremos orientados, no un rectángulo sobre toda la calle. Proyectar los anclajes sobre el frente, ordenarlos y repartir el ancho de acuerdo con las divisiones observadas. Reservar primero los portales confirmados. Ante identidad dudosa, datos contradictorios o imposibilidad de encajar los huecos, conservar el frente original completo. No editar `shop-fronts.json` ni otros datos generados.
3. **Reutilizar los materiales de fachada.** Componer paños de vidrio, marcos, acceso diferenciado y banda de rótulo con las capas existentes. Adaptar el vuelo y la caída del toldo al dintel y al balcón; omitirlo si no cabe. Mantener el atlas por categoría y la relación de aspecto. Evitar planos duplicados y objetos por local. Generar solo al construir la celda, con decisiones locales que no desplacen el azar compartido de otras plantas o paredes.

## Risks / Trade-offs

- Referencias desactualizadas → identificar la fecha representada, descartar obras desaparecidas y no presentar decoraciones estimadas como mediciones.
- Cambios de catastro o esquinas ambiguas → desactivar solo la selección afectada si deja de coincidir la arista; retirar una selección no exige republicar el mundo.
- Más geometría o solapamientos → comparar vistas oblicuas y recargas, medir con cámaras fijas y mantener los límites de calidad actuales.
