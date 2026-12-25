# Proposal

## Why

El juego reproduce el granito y las terrazas del Passeig de la Plaça Major, pero falta la fuente lineal integrada en el suelo. Las fuentes de beber existentes no representan esta instalación.

## What Changes

- Representar las tres filas de la fuente lineal con salidas enrasadas, chorros verticales y pulverización diferenciados.
- Alternar agua y reposo según la hora del juego. Conservar la superficie transitable incluso con la fuente activa.
- Quedan fuera la cortina vertical, la fuente parabólica independiente, espectáculos, sonido, restricciones municipales en tiempo real y cambios físicos.

## Capabilities

### New Capabilities
- `passeig-water-jets`: presencia, horario y visibilidad de la fuente lineal del Passeig.

### Modified Capabilities
Ninguna.

## Impact

Escena urbana del cliente web, ciclo de vida de la celda 0_0 y pruebas de localización, horario y coste. Sin modificar el mundo publicado, la simulación, el protocolo ni la pista.
