# Proposal

## Why

En el M5, la prueba exploratoria en ciudad con Ultra a 2880 × 1800 mejoró de 29 a 51 FPS en reposo, pero no demostró 60 FPS estables al conducir. Necesitamos reducir el trabajo de GPU sin perder nitidez y separar ese coste del de preparar la ciudad y simular el tráfico.

## What Changes

- **BREAKING**: WebGPU pasa a ser el único renderizador y se retira WebGL2. Materiales, sombras, reflejos y posprocesado mantienen en pista y ciudad el aspecto de la última versión WebGL2 (commit `2880806`), que queda solo como referencia visual. Sin WebGPU el juego no arranca y lo explica.
- Optimizar sombras estáticas, visibilidad, geometría, texturas e iluminación por etapas. Evaluar por separado el renderizado diferido y el antialiasing temporal sin reescalado.
- Introducir código propio en Rust compilado a WASM y nativo. Empezar por lotes de geometría de celdas y evaluar después navegación, tráfico y física sin duplicar Rapier.
- Medir fluidez, coste de transferencia, memoria y fidelidad con recorridos repetibles. Probar en escritorio una escena interactiva con el mismo núcleo Rust y wgpu.
- Fuera de alcance: reducir la resolución de Ultra, modificar la jugabilidad o el protocolo, publicar el mundo o distribuir un cliente de escritorio completo.

## Capabilities

### New Capabilities

- `render-backends`: arranque en WebGPU, paridad visual y recuperación del dispositivo.
- `scene-rendering`: visibilidad, sombras, iluminación, texturas y estabilidad temporal.
- `portable-engine-kernels`: ejecución por lotes en Rust/WASM y reutilización nativa.
- `ultra-performance`: criterio reproducible de 60 FPS y promoción de variantes.

### Modified Capabilities

Ninguna. Se reutiliza el perfilado de la propuesta abierta `measure-frame-budget` sin cambiar su comparación estricta.

## Impact

Afecta a la aplicación web, el motor, la generación de mundo, las herramientas de medición y compilación y, solo para cálculos compartidos, al servidor. Incorpora Cargo, compilación WASM, recursos WGSL y una prueba nativa de escritorio. Las nuevas dependencias requieren revisión según el ADR 0001. Las partidas y los mapas actuales siguen siendo compatibles. Los navegadores sin WebGPU dejan de estar soportados.
