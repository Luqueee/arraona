# Spec Delta

## Purpose

Comparte operaciones de motor por lotes entre navegador y escritorio sin acoplar la simulación al renderizador.

## ADDED Requirements

### Requirement: Geometría portátil
El núcleo Rust SHALL procesar geometría indexada real por celda en WASM y nativo con un contrato versionado de entrada y salida.

#### Scenario: Equivalencia
- **WHEN** se ejecutan los mismos lotes vacíos, de borde y urbanos en TypeScript, WASM y Rust nativo
- **THEN** la cobertura de triángulos y materiales coincide, las cotas contienen todos los vértices y la diferencia de extremos no supera 0,001 m.

#### Scenario: Entrada inválida
- **WHEN** un lote tiene versión desconocida, índices fuera de rango o longitud truncada
- **THEN** se rechaza sin publicar geometría parcial y se conserva la última versión válida.

### Requirement: Ejecución recuperable
El navegador SHALL elegir una variante soportada sin exigir memoria compartida, SIMD ni aislamiento de origen.

#### Scenario: Compatibilidad
- **WHEN** no hay SIMD ni aislamiento o falla la carga del módulo
- **THEN** se procesa el lote con WASM escalar transferible si está disponible y con TypeScript en caso contrario.

#### Scenario: Cancelación
- **WHEN** se descarga una celda antes de que responda el trabajador o se cierra la sesión
- **THEN** se descarta el resultado antiguo, se recuperan los recursos y no se vuelve a crear la celda.

### Requirement: Simulación independiente
Toda operación de simulación migrada SHALL respetar paso fijo, interpolación, autoridad y orden de aplicación de entradas.

#### Scenario: Trabajador tardío
- **WHEN** el resultado no está listo en el tick previsto y llega después de ejecutar la referencia
- **THEN** la simulación avanza una sola vez con la referencia y el resultado tardío no modifica el estado.

#### Scenario: Repetición cruzada
- **WHEN** se reproducen los mismos ticks con distintas tasas de dibujo y en cliente y servidor
- **THEN** coinciden decisiones discretas, contactos y marcha; los estados numéricos cumplen las tolerancias fijadas antes de la migración en las pruebas de conducción.

### Requirement: Prueba nativa
El ejecutable nativo SHALL dibujar una celda compartida mediante wgpu sin depender de un navegador.

#### Scenario: Escena interactiva
- **WHEN** se abre la misma celda en Metal y en la ruta web
- **THEN** puede moverse la cámara y se verifican geometría y materiales del subconjunto común, identificando el resultado como prueba parcial.
