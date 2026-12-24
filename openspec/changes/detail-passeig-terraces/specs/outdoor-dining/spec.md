# Spec Delta

## Purpose

Reconocer las terrazas del Passeig de la Plaça Major al conducir y conservar los recorridos peatonales y de servicio.

## ADDED Requirements

### Requirement: Grupos de mesas reconocibles

La ciudad SHALL mostrar al menos dos agrupaciones de mesas con sillas y parasoles en ubicaciones documentadas del Passeig, respetando el lado de la calle, la orientación de las filas y su separación visible.

#### Scenario: Aproximación por ambos sentidos
- **WHEN** se observan los grupos seleccionados desde los dos sentidos del paseo
- **THEN** se distinguen los conjuntos y los huecos entre ellos según las referencias, sin parasoles superpuestos ni mobiliario duplicado
- **AND** se distinguen las mesas descubiertas de las agrupadas bajo parasoles claros según la vista acreditada

#### Scenario: Referencia incierta
- **WHEN** la evidencia no permite asociar un grupo a un tramo concreto
- **THEN** ese tramo conserva su colocación habitual sin atribuir mesas a un negocio por mera proximidad

### Requirement: Paso libre y acceso a los locales

Las terrazas seleccionadas SHALL conservar una ruta peatonal continua de al menos 1,2 m, los accesos desde el paseo y la vía de servicio, sin invadir alcorques, mobiliario fijo ni pasos señalizados.

#### Scenario: Acceso desde la plaza
- **WHEN** un peatón recorre la fachada y gira hacia un portal o comercio del tramo seleccionado
- **THEN** puede llegar sin atravesar mesas ni sillas y la circulación de servicio mantiene su espacio libre

#### Scenario: Conflicto espacial
- **WHEN** un conjunto documentado no cabe sin cortar un paso o invadir un obstáculo
- **THEN** se descarta la posición conflictiva sin trasladar la mesa a otro frente ni ocupar el hueco con una copia automática

### Requirement: Continuidad de la terraza

Cada conjunto SHALL mantener la correspondencia entre mobiliario visible, posición de impacto y piezas desprendidas, sin alterar la pista ni los emplazamientos ajenos a la selección.

#### Scenario: Regreso a la plaza
- **WHEN** se descarga la zona intacta y se vuelve desde otra celda
- **THEN** reaparecen los mismos grupos, colores y orientaciones, sin duplicados al cambiar de distancia

#### Scenario: Impacto con una mesa
- **WHEN** el coche golpea el centro de una mesa recolocada
- **THEN** la reacción se produce en la posición visible y no queda un obstáculo invisible en el emplazamiento anterior
- **AND** solo las mesas cubiertas desprenden un parasol
