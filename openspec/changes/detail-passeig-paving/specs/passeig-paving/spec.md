# Spec Delta

## Purpose

Representar una única superficie de granito reconocible en el Passeig de la Plaça Major.

## ADDED Requirements

### Requirement: Despiece coherente
El pavimento del Passeig SHALL mostrar las mismas juntas en el color y en el relieve bajo distintas luces y mantener su posición respecto a los edificios.

#### Scenario: Luz rasante junto a las terrazas
- **WHEN** se observa el suelo desde un mismo punto a mediodía y con luz lateral
- **THEN** los bordes iluminados corresponden a las divisiones visibles sin otra retícula superpuesta

#### Scenario: Aproximación y recarga
- **WHEN** el jugador recorre el paseo en ambos sentidos, sale de la celda y vuelve
- **THEN** las juntas recuperan la misma posición y pierden contraste gradualmente a distancia sin parpadeos

### Requirement: Alcance peatonal
El cambio SHALL afectar únicamente al aspecto de la piedra ya delimitada en el Passeig y conservar la respuesta física de todas las superficies.

#### Scenario: Cruce del límite
- **WHEN** el vehículo pasa de la plataforma a la banda de servicio y a una transversal
- **THEN** el asfalto y las marcas conservan su aspecto y no cambian la altura ni la adherencia respecto a la versión anterior

#### Scenario: Entornos ajenos
- **WHEN** se visita otra plaza de piedra o la pista de pruebas
- **THEN** se conserva su pavimento anterior
