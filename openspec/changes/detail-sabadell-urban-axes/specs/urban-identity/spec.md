# Spec Delta

## Purpose

Permitir que quien conduce reconozca tramos de Sabadell por su arquitectura, pavimento y mobiliario sin modificar el espacio transitable.

## ADDED Requirements

### Requirement: Voltes de l’Oliver

El juego SHALL mostrar un frente porticado con cinco arcos de medio punto y fondo retranqueado en el Casal Pere Quart de la Rambla.

#### Scenario: Aproximación oblicua por la Rambla
- **WHEN** se observa el Casal desde ambos sentidos a corta distancia
- **THEN** se distinguen los cinco intradoses y el fondo detrás de los pilares, sin puertas superpuestas en el plano delantero
- **AND** se conservan el balcón central de tres vanos y la coronación sin abrir un paso conducible

### Requirement: Plataforma del Passeig

La ciudad SHALL diferenciar el granito enlosado de la zona peatonal del Passeig de la Plaça Major de la franja asfaltada de servicio.

#### Scenario: Encuentro entre pavimentos
- **WHEN** se recorre el tramo entre el Racó del Campanar y el extremo del passeig de Manresa
- **THEN** las losas tienen juntas continuas en el área peatonal y no cubren la calzada, los pasos señalizados ni los parterres
- **AND** las calles transversales mantienen su acabado fuera de la zona documentada

### Requirement: Información de parada en Francesc Macià

La ciudad SHALL representar un teleindicador distinguible de la cartelería impresa en cada una de las marquesinas 013 y 049, sin indicar llegadas simuladas como reales.

#### Scenario: Ambos sentidos de la avenida
- **WHEN** se observan de cerca las dos paradas de Francesc Macià de día y de noche
- **THEN** cada marquesina presenta un único indicador con contraste de pantalla, orientado hacia el usuario, y conserva su identificación y líneas
- **AND** las marquesinas interurbanas contiguas no adquieren ese tratamiento

### Requirement: Alcance visual y persistencia

Los detalles SHALL limitarse a sus emplazamientos, sin alterar colisiones, circulación, daños sincronizados ni la pista de pruebas.

#### Scenario: Cambio de distancia y recarga
- **WHEN** el jugador se aleja, vuelve a cargar la zona y se aproxima otra vez
- **THEN** reaparecen los mismos detalles sin duplicados, paneles flotantes ni superficies solapadas
- **AND** los límites transitables y la respuesta a impactos coinciden con los anteriores al cambio
