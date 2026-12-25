# Spec Delta

## Purpose

Reconocer la fuente lineal del Passeig al recorrerla a pie o en coche sin cambiar la conducción.

## ADDED Requirements

### Requirement: Fuente lineal transitable
La ciudad SHALL presentar una única instalación enrasada de aproximadamente 28 × 2,4 m en el emplazamiento contrastado del Passeig, con tres filas paralelas de 24 salidas cada una.

#### Scenario: Fuente en marcha
- **WHEN** se observa de cerca durante el horario activo
- **THEN** las dos filas exteriores producen chorros verticales de hasta unos 2,5 m y la central pulveriza hasta 1 m, sin invadir terrazas ni la banda de servicio

#### Scenario: Cruzar la instalación
- **WHEN** una persona o un coche atraviesa la fuente encendida o apagada
- **THEN** conserva la altura, adherencia y paso originales sin colisiones ni efectos de inmersión

### Requirement: Funcionamiento por hora del juego
La fuente SHALL mostrar agua solo de 10:00 a 14:00 y de 17:00 a 22:00, con inicio incluido y fin excluido, según el reloj de la escena.

#### Scenario: Cambio de hora manual
- **WHEN** se salta de 13:59 a 14:00 o de 21:59 a 22:00
- **THEN** cesan los efectos de agua y permanecen las salidas a ras del suelo

#### Scenario: Apertura y reapertura
- **WHEN** el reloj alcanza las 10:00 o las 17:00 con la fuente a la vista
- **THEN** el agua vuelve sin recargar la ciudad

### Requirement: Presencia local
La instalación SHALL aparecer solo en el Passeig y conservar su posición al volver a la zona.

#### Scenario: Regreso a la plaza
- **WHEN** se descarga la celda y se vuelve durante otra franja horaria
- **THEN** aparece una sola instalación en el mismo sitio con el estado de la hora nueva

#### Scenario: Pista de pruebas
- **WHEN** se entra en la pista
- **THEN** no aparece la instalación ni se altera ninguna fuente de beber
