# Design

## Context

`style.ts` ya elige materiales por referencia y época. Antes de 1988 distingue casas bajas de bloques; después agrupa toda la vivienda reciente. `walls.ts` recibe la distribución de plantas compartida. El generador sustituye fechas ausentes por la mediana local: el mapa no distingue fechas observadas de imputadas.

## Goals / Non-Goals

**Goals:** Mejorar la lectura de la escala desde el coche y mantener la continuidad de cada finca al recargar la zona.

**Non-Goals:** No deducir la fachada exacta de una dirección, imponer estilos por barrio ni cambiar archivos del mundo.

## Decisions

- Calibrar con referencias de uso permitido del Centre, Ca n’Oriac y entorno del Eix Macià. Registrar procedencia, proporción ventana/frente, acabado y extensión de balcones. Comparar por tipología, no por código postal: una calle puede mezclar épocas.
- Conservar la semilla por finca y los cortes de 1950 y 1988. Distinguir una o dos plantas de tres o más también en vivienda reciente. En casas recientes usar huecos más contenidos, acceso individual y balcones puntuales o ausentes; reservar la repetición modular y balcones corridos para bloques recientes. Mantener el tratamiento de hitos antes de aplicar estas reglas.
- Resolver el ajuste horizontal por tramo de calle al generar geometría, sin alterar la altura compartida. Priorizar acceso en planta baja cuando corresponda, reducir módulos antes de estrechar huecos y omitir los que no quepan. No añadir materiales por finca ni trabajo por fotograma.

## Risks / Trade-offs

- Fecha imputada → tratar el resultado como aproximación; no atribuir reformas o negocios concretos.
- Mayor densidad geométrica → comparar triángulos, llamadas de dibujo y tiempos de fotograma en vistas fijas; reducir detalle si se supera el presupuesto.
- Frentes partidos → comprobar esquinas, medianeras y pasos cubiertos con geometría real y casos sintéticos.