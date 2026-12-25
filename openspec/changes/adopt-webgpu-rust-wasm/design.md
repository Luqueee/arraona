# Design

## Context

`game-canvas.tsx` crea el contexto WebGL2; `frame-driver.tsx` solicita cuadros y `effects.tsx` ejecuta el compositor. Hay materiales GLSL personalizados, parches de Three.js, N8AO, bloom HDR y un retrovisor que también necesita dibujar. Cambiar solo el constructor del renderizador no porta esos recursos. `simulation.ts` ya integra Rapier WASM en un paso fijo con interpolación. El perfil actual distingue envío de CPU y tiempo de GPU; el comparador rechaza cambios de backend. Las mediciones exploratorias en desarrollo no son la línea base de aceptación.

## Goals / Non-Goals

**Goals:**

- Alcanzar el presupuesto de 60 Hz en Ultra nativo en el M5 de referencia, manteniendo distancia, detalle, tráfico, interacción y legibilidad nocturna.
- Introducir WebGPU y un núcleo Rust ejecutable tanto en navegador como en escritorio. Medir su contribución por separado y permitir revertir cualquiera de los dos.

**Non-Goals:**

- No sustituir React, reescribir todo Three.js, mantener dos simulaciones activas, cambiar la autoridad de red ni crear un instalador nativo. No contar cuadros interpolados artificialmente ni bajar DPR para aprobar.

## Decisions

### Un solo dueño del cuadro

El equipo de renderizado mantiene en `apps/web` dos adaptadores sobre una instantánea de cámara, luces, celdas y transformaciones interpoladas. React mantiene interfaz y preferencias. `FrameDriver` conserva la planificación bajo demanda; el adaptador activo recibe una instantánea por cuadro, prepara recursos, dibuja vistas auxiliares y presenta una sola vez. No habrá un segundo bucle ni lecturas síncronas de GPU. Los recursos pertenecen a una generación de dispositivo y se destruyen al sustituirla.

Seleccionar antes de adquirir el contexto del lienzo. Empezar con WebGL2 por defecto y WebGPU explícito, usando `WebGPURenderer` de Three.js con su backend WebGPU verificado, materiales TSL y cómputo WGSL integrado en el mismo dispositivo. No dar por hecho que el camino WebGL interno de Three reproduce el compositor existente. Separar los accesos WebGL de Fiber, calentamiento, perfilado, retrovisor y carga de mallas. En fallo, crear otro lienzo para el adaptador anterior y reconstruir desde datos de celdas, no desde buffers GPU perdidos. Mantener fuera del lienzo la sesión, la simulación y el estado de entrada. Si falla también WebGL2, mostrar el error recuperable existente sin reintentos infinitos.

Portar primero la pista con coche y cámara; después suelo, edificios, escaparates, vegetación, tráfico, peatones, agua y luces urbanas. Establecer paridad de color lineal, exposición AgX, profundidad, MSAA 4×, oclusión a resolución completa, bloom, transparencias, espejos y sombras antes de activar optimizaciones experimentales. Comparar capturas emparejadas y vídeo en movimiento; no exigir igualdad binaria entre rasterizadores.

### Reducir trabajo antes de cambiar algoritmos

1. En WebGL2 medir por separado la generación y lectura de sombras. Probar caché por cascada con proyección estabilizada, versión de celdas y dirección solar. Combinar profundidad estática y dinámica antes del filtrado PCF. Invalidar al cambiar proyección, hora, calidad o geometría; no congelar vehículos, animaciones ni vegetación móvil. Medir memoria y coste de copia frente a regenerar.
2. Generar en `tools/world` datos auxiliares opcionales por celda: grupos pequeños de triángulos con cotas y error geométrico, niveles jerárquicos y texturas KTX2. Versionar contra el contenido original según `packages/shared/src/data/contracts.ts`. Conservar materiales, bordes y procedencia. Transcodificar según formatos admitidos, separar color de datos lineales y recuperar originales si faltan derivados. Probar con `--draft`; no tocar colisionadores.
3. En WebGPU, dibujar oclusores opacos estables, reducir profundidad conservadora del cuadro actual en Hi-Z según la convención de profundidad y compactar instancias visibles mediante cómputo. Emitir dibujos indirectos agrupados por material sin leer contadores en CPU. Usar error proyectado e histéresis para el detalle. Ante cotas inciertas, desbordamiento o falta de funciones usar los lotes visibles convencionales. No compartir visibilidad entre cámara, retrovisor y sol.
4. Partir de iluminación directa por grupos espaciales: construir listas de luces por región de pantalla y profundidad, con segunda pasada para excedentes. Comparar con renderizado diferido de opacos bajo alta densidad de luces, conservando transparencias en pase directo. Medir ancho de banda de los adjuntos en Metal. Probar iluminación indirecta precalculada solo para geometría estática y validar transiciones horarias. Evaluar TAA a tamaño nativo con vectores de movimiento, rechazo por profundidad y límites de vecindad; descartar historial en cortes. No sustituir MSAA en la serie de aceptación ni promover variantes que dejen estelas.

### Rust por lotes, no por objeto

El equipo de motor propone un núcleo Rust sin DOM ni GPU, un adaptador WASM de `packages/engine` y un ejecutable de prueba nativo. Registrar responsables, entradas públicas y dependencias explícitas según ADR 0001 antes de añadirlas. Fijar toolchain, Cargo.lock y herramientas de enlace; Bun orquesta compilación reproducible y carga diferida. El navegador no descarga el binario nativo.

Primer trabajo real: calcular cotas y agrupar geometría indexada de celdas en un trabajador, con salida utilizable por ambos renderizadores. Comparar contra la ruta TypeScript con los mismos datos, incluyendo arranque, copia, espera y subida. Usar bloques contiguos versionados, tamaños validados, propiedad exclusiva, identificador de celda y generación. Reutilizar memoria, renovar vistas tras crecimiento de WASM y no transferir el único original si hace falta recuperar. Descartar respuestas obsoletas, limitar cola y finalizar trabajadores al desmontar.

Cargar WASM escalar como base, seleccionar SIMD por detección y probar paralelismo solo bajo aislamiento de origen con memoria compartida disponible. No imponer COOP/COEP sin comprobar modelos, mods, audio y recursos externos. Sin aislamiento usar mensajes transferibles. Si falla el módulo, repetir el lote pendiente en TypeScript una sola vez.

Evaluar en perfiles separados navegación, vecinos de tráfico y peatones, preparación de colisiones y cálculos de vehículo. Migrar solo cálculos medidos con entradas y salidas deterministas; no trasladar el reloj, duplicar Rapier ni esperar un trabajador en mitad de un paso. Los trabajos que afecten a simulación se resuelven para el mismo tick y en orden estable, con referencia síncrona si llegan tarde. Verificar también el servidor y las correcciones de red antes de habilitarlos.

### Prueba de escritorio

El ejecutable Rust con `wgpu` sobre Metal carga una celda real, comparte el núcleo, los datos normalizados y los shaders WGSL portables, y permite mover la cámara. No se presupone que los materiales TSL o la interfaz React se puedan enlazar directamente en Rust. Comparar salidas geométricas y capturas del subconjunto común, nunca sus FPS contra los del juego web completo. Vulkan y DX12 quedan como destinos posteriores del mismo contrato.

### Evidencia y despliegue

Extender `tools/performance` con una serie Ultra independiente. Conservar la serie de alta de `measure-frame-budget` y su rechazo de comparaciones incompatibles. Registrar API gráfica y adaptador físico por separado. Publicar series por backend en paralelo, sin porcentajes cruzados del comparador estricto. Aislar TypeScript frente a WASM y cada optimización con una sola variable por experimento. Usar consultas de marca temporal opcionales en WebGPU y el temporizador existente en WebGL2; sin soporte informar ausencia. Medir intervalos sin instrumentación aparte. Definir manifestaciones de ruta con semilla, entradas por tick, puntos de control, cámara y versión del mundo; rechazar recorridos divergentes.

Activar primero por selección explícita. Una variante solo se promueve tras paridad, mejora superior a la dispersión de referencia en la métrica objetivo y ausencia de regresiones de p95 superiores al 5 % en los demás recorridos. Para seleccionar WebGPU automáticamente en el perfil objetivo se exige además el criterio de `ultra-performance`. Mantener la selección manual de WebGL2. Si no se alcanza la meta, conservar resultados negativos y la opción estable, sin declarar 60 FPS.

## Risks / Trade-offs

- Dos rutas visuales pueden divergir: compartir datos y pruebas, no objetos de GPU; revisar especialmente cristales, sombras y conducción nocturna.
- Hi-Z, históricos, cachés y G-buffer pueden agotar memoria unificada: registrar bytes y picos por recurso, acotar colas y liberar celdas. Desactivar la optimización antes que reducir el preset.
- WASM puede aumentar latencia por copias o compilación. Separar coste frío y caliente y conservar la referencia si el lote completo no mejora.
- La frecuencia del monitor y la cuantización de tiempos afectan al umbral de 60 Hz. Registrar frecuencia, duración y distribución, sin confundir mediana con estabilidad ni espera del navegador con tiempo de GPU.
