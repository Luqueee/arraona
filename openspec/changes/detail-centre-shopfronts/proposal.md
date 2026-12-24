# Proposal

## Why

Desde el coche, dos locales contiguos pueden parecer el mismo escaparate. El mapa ya sitúa comercios por categoría, pero reparte el frente en módulos iguales, elige toldos al azar y puede perder un local si dos puntos caen en el mismo módulo.

## What Changes

- Dar a la Rambla y al Passeig de la Plaça Major al menos un frente comercial documentado por eje, con proporciones de escaparate, posición de acceso y rotulación propias del lugar.
- Distinguir las entradas de vivienda de las comerciales. Representar toldos solo donde haya evidencia y espacio suficientes en los frentes seleccionados.
- Conservar los dos locales si comparten fachada y se pueden distinguir. Mantener el tratamiento actual cuando no se pueda identificar la cara de calle con seguridad.
- Quedan fuera las marcas y logotipos reales, los interiores visitables, el resto de la ciudad, la modificación de monumentos, la pista y las colisiones.

## Capabilities

### New Capabilities

- `commercial-frontages`: representación de locales y accesos documentados en planta baja, estable al aproximarse y al volver a cargar la calle.

### Modified Capabilities

Ninguna.

## Impact

Construcción de fachadas en `packages/engine/src/world/buildings/` y pruebas en `tests/world/buildings/`. Se aprovecharán el inventario de categorías y los materiales actuales. Sin cambios previstos en el formato del mapa, dependencias, simulación ni protocolo de red.
