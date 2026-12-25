# Design

## Context

`car-specs.ts` y los dos `cars.json` definen la conducción. `engine-profiles.h`, `engine-worklet.js` y `engine-voice.ts` mantienen otros registros por ID. La lógica de descarga, `Backfire` y la presentación de llamas pueden contradecir esos datos.

## Goals / Non-Goals

**Goals:** Una fuente editable por variante, sin consultas en cada fotograma, con la misma selección para la simulación y el audio.

**Non-Goals:** No cambiar las relaciones de cambio, importar modelos nuevos ni atribuir precisión de banco a una síntesis estimada.

## Decisions

- Usar `packages/vehicles/engines/<id>.json` para las bases y `public/race-cars/<id>/engine.json` o `mods/<id>/engine.json` para los catálogos respectivos. El ID identifica la variante, no el bloque motor. Frente a una tabla global, dos versiones del mismo motor pueden divergir de forma explícita.
- Separar identidad (año, mercado, variante y preparación), referencias y estimaciones, física, síntesis y efectos. Modelar cilindros o rotores según proceda, orden de encendido, geometría, admisión, par en N·m por rpm, potencia en CV, presión en bar y transición de turbos. Identificar si la curva incluye sobrealimentación para no duplicarla. Distinguir recirculación, descarga libre y ausencia de turbo.
- Generar con Bun los bloques de catálogo, datos base y tablas de síntesis web y nativa desde las mismas fichas validadas. Conservar los metadatos ajenos al motor en fuentes separadas, no leer como entrada las salidas generadas. Integrar la generación en desarrollo, compilación y pruebas de conducción. Usar salidas locales ignoradas para la compilación con mods; la pública parte solo de las bases y del catálogo distribuido. Evitar cargar JSON por coche durante la partida o editar WASM a mano.
- Resolver la ficha al seleccionar coche. El paso fijo decide los eventos según permisos y umbrales de esa variante. El mezclador y las llamas consumen esos eventos, sin inferir permisos por presión o intensidad. Al cambiar, cancelar ráfagas y efectos pendientes. No añadir condiciones por nombre en la simulación.

## Risks / Trade-offs

- Fuentes incompletas → distinguir estimaciones de mediciones y desactivar efectos deportivos sin evidencia para coches de serie.
- Desfase entre binario y catálogo → comprobar generación reproducible y coincidencia de identificadores antes de empaquetar.
- Dependencia de archivos privados → probar una compilación limpia sin `mods/` y otra local con los mods instalados.

## Migration Plan

Extraer primero las fichas y comparar curvas y regímenes con los originales. Migrar conjuntamente los consumidores y retirar las tablas manuales. Validar por separado las correcciones de fidelidad. Para revertir, restaurar generador, catálogos, consumidores y binario de la misma revisión sin tocar modelos ni preferencias.