# Proposal

## Why

El motor ya distingue edificios por año, uso y plantas, pero aplica el mismo repertorio a viviendas recientes bajas y altas. Una casa entre medianeras y un bloque de ocho plantas pueden compartir proporciones y balcones impropios de su escala.

## What Changes

- Afinar las fachadas residenciales de toda Sabadell según época, plantas y anchura del frente, con referencias locales contrastables.
- Diferenciar huecos, balcones, acabados y accesos sin inventar comercios concretos. Usar la fecha disponible en el mapa, que puede ser una estimación.
- Conservar hitos, usos no residenciales y geometría física. Quedan fuera la reconstrucción individual, las calles, la vegetación y la pista.

## Capabilities

### New Capabilities
- `residential-facades`: composición reproducible de fachadas residenciales a escala urbana.

### Modified Capabilities
Ninguna.

## Impact

Afecta al estilo y la generación de paredes en `packages/engine/src/world/buildings` y a sus pruebas. Reutiliza el mapa y los materiales actuales, sin publicar datos ni modificar la simulación.