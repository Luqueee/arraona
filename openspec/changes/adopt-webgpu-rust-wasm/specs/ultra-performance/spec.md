# Spec Delta

## Purpose

Determina si la conducción a resolución nativa sostiene 60 FPS sin confundir una prueba aislada con una mejora general.

## ADDED Requirements

### Requirement: Protocolo de medición
La herramienta SHALL guardar series independientes de producción en Apple M5, Chrome con aceleración, Ultra manual, Vallesa, cámara exterior, ventana 1440 × 900, DPR 2 y dibujo 2880 × 1800 sin reescalado.

#### Scenario: Recorridos
- **WHEN** se evalúa una variante
- **THEN** se ejecutan por separado pista, ciudad con cruce de celdas a las 14:00 y la misma ruta urbana a las 22:00, con semilla y entradas fijas, tres repeticiones por caso, 120 cuadros de calentamiento y 600 intervalos activos por repetición.

#### Scenario: Condiciones inválidas
- **WHEN** hay redirección, pausa, pérdida de foco, divergencia de ruta, fallo de recursos necesarios o cambio de tamaño, calidad o dispositivo
- **THEN** la serie queda incompleta, se explica la causa y no cuenta como aprobada.

### Requirement: Resultados comparables
Los informes SHALL separar intervalos externos sin perfil, envío de CPU, medición GPU opcional, coste total de lotes y memoria de recursos.

#### Scenario: Sin temporizador
- **WHEN** no hay marcas temporales disponibles en el dispositivo
- **THEN** se conserva la medición externa y la GPU se indica como no disponible, nunca como cero.

#### Scenario: Comparación incompatible
- **WHEN** cambian API gráfica, navegador, dispositivo, mapa, ruta o preset
- **THEN** se identifican las diferencias y no se calcula mejora porcentual entre series incompatibles.

### Requirement: Aceptación de Ultra
El sistema SHALL declarar 60 FPS estables solo si cada repetición externa válida de los tres recorridos alcanza al menos 59,5 FPS efectivos, p95 ≤ 17 ms y p99 ≤ 25 ms, con paridad visual y de simulación.

#### Scenario: Evaluación del presupuesto
- **WHEN** se procesan los intervalos activos
- **THEN** se publican tamaño de muestra, FPS por duración total, p50, p95, p99, fracción estrictamente superior a 1000/60 ms y dispersión entre repeticiones; los 17 ms admiten redondeo del reloj sin alterar el recuento estricto.

#### Scenario: Mediana engañosa
- **WHEN** la mediana cumple el presupuesto pero una repetición incumple un límite o falta evidencia de paridad
- **THEN** no se declara el objetivo conseguido ni se activa automáticamente la variante candidata.
