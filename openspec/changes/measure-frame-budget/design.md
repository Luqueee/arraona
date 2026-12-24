# Design

## Context

`FrameDriver` dibuja bajo demanda. `Effects` controla el render final y `profile.ts` acumula contadores que `window.__arraona.state()` clona. `City` sube geometría antes del compositor. `tools/play.ts` puede redirigir una ciudad sin datos a la pista.

## Goals / Non-Goals

**Goals:** obtener ventanas comparables sin sondear el estado completo en cada fotograma.

**Non-Goals:** medir presentación física, atribuir todo el tiempo de GPU al compositor o garantizar una tasa de FPS.

## Decisions

- Con `?perfil`, ofrecer inicio y cierre de captura desde la API de automatización. Mantener los buffers fuera del estado clonado. Tomar marcas monotónicas al entrar en `Effects` durante juego visible y enfocado; ignorar la primera referencia. Calcular diferencias de totales y recuentos CPU entre extremos, no restar picos ni sumar tráfico a simulación.
- Medir solo `composer.render` con `EXT_disjoint_timer_query_webgl2`. Conservar `renderSubmission` como CPU. Usar hasta ocho consultas con identificador de captura y fotograma. Leer en vueltas posteriores solo resultados disponibles y válidos; convertir ns a ms. Si se llena la cola, contar omisiones en lugar de esperar. Descartar pendientes ante discontinuidad del reloj. Al cerrar, contar pendientes y liberar consultas sin forzar dibujos; invalidar la captura al perder contexto, cambiar calidad o desmontar. Reiniciar recursos al restaurar contexto. Sin extensión o sin consultas utilizables, indicar indisponibilidad.
- Reutilizar Bun y Playwright de `tools/screenshots/capture.ts` sobre una compilación de producción. Abrir `?pista&perfil` y `?perfil` en sesiones separadas; comprobar modo efectivo y recursos del mundo. Fijar coche Vallesa, hora 17,5, calidad alta, 1280×720 y DPR 1. Mantener el coche en reposo en la salida de la recta y en el punto inicial de ciudad, con cámara normal. Registrar pose, versión del mundo, navegador, dispositivo y backend gráfico. No forzar SwiftShader.
- Esperar `playing`, calentar 120 fotogramas y recoger 600 intervalos por ejecución, con límite total de 90 s. Abortar ante cambio de fase, pérdida de foco, error de recursos o escenario incorrecto. Calcular percentiles por rango superior (`ceil(p·n)` desde 1), sin valor para series vacías. Intercalar tres repeticiones por versión y comparar medianas de p95 por escenario con condiciones idénticas. Registrar la revisión sin exigir que coincida.

## Risks / Trade-offs

- Sincronización vertical y ruido térmico → informar dispersión y no inferir saturación de GPU solo a partir de FPS.
- `public/world` no está versionado → preparar la misma copia de datos para ambas versiones; una pista no sustituye a la ciudad.
- Las vistas fijas no miden tirones al cruzar celdas → reservar los recorridos con control de trayectoria para el análisis de streaming.
