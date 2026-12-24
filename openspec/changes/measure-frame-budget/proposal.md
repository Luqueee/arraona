# Proposal

## Why

El perfil actual mide cuánto tarda la CPU en enviar el renderizado, no cuándo termina la GPU. Antes de reducir calidad o migrar cálculos a WASM necesitamos distinguir los fotogramas lentos de las esperas de carga y comparar cambios bajo las mismas condiciones.

## What Changes

- Ampliar `?perfil` con intervalos entre fotogramas y tiempo de GPU cuando esté disponible, manteniendo las métricas actuales.
- Generar informes comparables de pista y ciudad con percentiles, contexto de ejecución y muestras válidas.
- Quedan fuera los cambios de calidad gráfica, físicas, multijugador, WebGPU y nuevas migraciones a WASM.

## Capabilities

### New Capabilities

- `frame-profiling`: diagnóstico opcional de la fluidez y comparación reproducible entre versiones.

### Modified Capabilities

Ninguna.

## Impact

Afecta al perfil del cliente, al bucle de renderizado y a las herramientas de navegador de Bun y Playwright. No exige nuevas dependencias de ejecución ni cambios en el servidor.
