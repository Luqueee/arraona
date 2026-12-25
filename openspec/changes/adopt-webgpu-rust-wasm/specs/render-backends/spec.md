# Spec Delta

## Purpose

Dibuja el juego con WebGPU, sin otro renderizador de reserva, y conserva la partida ante fallos del dispositivo.

## ADDED Requirements

### Requirement: Selección efectiva
El juego SHALL dibujar exclusivamente con WebGPU e identificar el adaptador antes de presentar la escena.

#### Scenario: WebGPU disponible
- **WHEN** se abre el juego en un contexto seguro con adaptador, límites y dispositivo suficientes
- **THEN** la pista y la ciudad se inician en WebGPU y el diagnóstico identifica el adaptador.

#### Scenario: Dispositivo no disponible
- **WHEN** falta la API, se deniega el dispositivo o falla la preparación de una función imprescindible
- **THEN** no se crea ningún contexto alternativo y el jugador ve en su idioma que necesita un navegador con WebGPU y el motivo.

### Requirement: Continuidad de sesión
El renderizador SHALL conservar un único planificador bajo demanda y mantener la sesión independiente de los recursos gráficos.

#### Scenario: Pérdida durante conducción
- **WHEN** se pierde el dispositivo WebGPU con una partida activa
- **THEN** se invalida la medición, se liberan recursos y se reconstruye la vista con un dispositivo nuevo sin reiniciar coche, cámara, conexión ni simulación; si no se obtiene, se muestra el error sin reintentos en bucle.

#### Scenario: Pausa y desmontaje
- **WHEN** se pausa la partida, se agotan los cuadros de estabilización y luego se desmonta la vista
- **THEN** no hay dibujos continuos en pausa ni consultas, trabajadores gráficos o recursos de la generación anterior en uso tras el cierre.

### Requirement: Paridad visual
El renderizador SHALL conservar las características visibles de cada preset de la referencia WebGL2, las cámaras y los controles en los dos escenarios.

#### Scenario: Día y noche
- **WHEN** se comparan vistas exterior, interior con retrovisor y libre en pista y ciudad con las mismas poses y hora
- **THEN** se conservan materiales, reflejos, geometría, exposición, oclusión, sombras, luces y transparencias sin objetos ausentes ni halos que atraviesen la carrocería.

#### Scenario: Cambio de tamaño
- **WHEN** se cambia el tamaño de ventana o la calidad durante la sesión
- **THEN** se reconstruyen adjuntos, resolución e historial según la nueva selección y se invalida la captura anterior.
