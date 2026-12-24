# Spec Delta

## Purpose

Permite comparar la fluidez de Arraona entre versiones sin confundir el trabajo de CPU con el de GPU ni con las esperas de carga.

## ADDED Requirements

### Requirement: Perfil opcional compatible
El juego SHALL mantener las métricas existentes y recoger las nuevas únicamente con `?perfil`.

#### Scenario: Partida normal
- **WHEN** se juega sin el parámetro de perfil
- **THEN** no se inicia ninguna medición adicional de GPU ni se guarda un historial de fotogramas.

#### Scenario: Diagnóstico activo
- **WHEN** se captura una partida con perfil
- **THEN** el informe distingue intervalos entre fotogramas, envío de renderizado por CPU y tiempos de GPU, sin sumar tiempos solapados ni mezclar la carga de ciudad con la simulación.

### Requirement: Validez de los tiempos de GPU
El perfil SHALL distinguir muestras válidas, pendientes y descartadas sin bloquear la partida.

#### Scenario: Medición no compatible
- **WHEN** el navegador no ofrece temporización de GPU
- **THEN** el informe marca la GPU como no disponible, sin sustituir el dato por cero ni perder los tiempos de CPU.

#### Scenario: Interrupción del reloj
- **WHEN** el reloj de GPU pierde validez durante la captura
- **THEN** las consultas afectadas no contribuyen a los percentiles ni se atribuyen a la siguiente captura.

### Requirement: Comparación reproducible
La herramienta SHALL producir informes JSON independientes por escenario con versión, dispositivo, navegador, configuración gráfica, número de muestras y percentiles p50, p95 y p99 en milisegundos para intervalos y tiempos válidos de GPU.

#### Scenario: Captura estable
- **WHEN** se completa una captura de pista o ciudad
- **THEN** solo se incluyen intervalos consecutivos de juego activo posteriores al calentamiento y se indica la proporción que supera 1000/60 ms.

#### Scenario: Captura interrumpida
- **WHEN** se pierde la visibilidad, se pausa la partida o no se carga el escenario dentro del plazo
- **THEN** la ejecución se identifica como incompleta y se excluye de la comparación.

#### Scenario: Ciudad sin datos locales
- **WHEN** se solicita la ciudad pero faltan sus datos o el servidor redirige a la pista
- **THEN** la herramienta notifica el fallo de escenario sin publicar resultados de pista como ciudad.

#### Scenario: Condiciones diferentes
- **WHEN** cambian la escena, el dispositivo, el navegador o los ajustes gráficos entre dos informes
- **THEN** la herramienta identifica las diferencias y no calcula una mejora porcentual entre ellos.
