# Spec Delta

## Purpose

Permite elegir el renderizador sin cambiar la partida ni perder compatibilidad con los navegadores actuales.

## ADDED Requirements

### Requirement: Selección efectiva
El juego SHALL identificar la API solicitada, la efectiva y el motivo de cualquier sustitución antes de presentar la escena.

#### Scenario: WebGPU disponible
- **WHEN** se elige WebGPU en un contexto seguro con adaptador, límites y dispositivo suficientes
- **THEN** la pista y la ciudad se pueden iniciar en WebGPU real y el diagnóstico identifica el adaptador.

#### Scenario: Dispositivo no disponible
- **WHEN** falta la API, se deniega el dispositivo o falla la preparación de una función imprescindible
- **THEN** se inicia WebGL2 sin cambiar la calidad guardada y la captura no se contabiliza como WebGPU.

#### Scenario: Selección explícita de WebGL2
- **WHEN** el jugador fuerza WebGL2 en un equipo compatible con ambas API
- **THEN** se usa la ruta WebGL2 sin inicializar un dispositivo WebGPU.

### Requirement: Continuidad de sesión
El renderizador SHALL conservar un único planificador bajo demanda y mantener la sesión independiente de los recursos gráficos.

#### Scenario: Pérdida durante conducción
- **WHEN** se pierde el dispositivo WebGPU con una partida activa
- **THEN** se invalida la medición, se liberan recursos y se reconstruye la vista en WebGL2 sin reiniciar coche, cámara, conexión ni simulación.

#### Scenario: Pausa y desmontaje
- **WHEN** se pausa la partida, se agotan los cuadros de estabilización y luego se desmonta la vista
- **THEN** no hay dibujos continuos en pausa ni consultas, trabajadores gráficos o recursos de la generación anterior en uso tras el cierre.

### Requirement: Paridad visual
Ambos renderizadores SHALL conservar las características visibles del preset, las cámaras y los controles en los dos escenarios.

#### Scenario: Día y noche
- **WHEN** se comparan vistas exterior, interior con retrovisor y libre en pista y ciudad con las mismas poses y hora
- **THEN** se conservan materiales, reflejos, geometría, exposición, oclusión, sombras, luces y transparencias sin objetos ausentes ni halos que atraviesen la carrocería.

#### Scenario: Cambio de tamaño
- **WHEN** se cambia el tamaño de ventana o la calidad durante la sesión
- **THEN** se reconstruyen adjuntos, resolución e historial según la nueva selección y se invalida la captura anterior.
