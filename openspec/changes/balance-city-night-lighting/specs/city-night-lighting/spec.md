# Spec Delta

## Purpose

Distinguir el trazado de las calles de Sabadell de noche sin borrar las diferencias entre superficies iluminadas y zonas de sombra.

## ADDED Requirements

### Requirement: Farolas sobre superficies urbanas
La ciudad SHALL mostrar una caída gradual de luz desde las farolas encendidas hacia el suelo de su entorno inmediato.

#### Scenario: Paso entre luminarias
- **WHEN** se conduce entre dos farolas a las 22:00
- **THEN** la acera y la calzada cercanas a cada foco reciben más luz que el tramo intermedio sin círculos de borde duro ni cortes al cruzar celdas

### Requirement: Escaparates y aceras
El comercio SHALL iluminar la acera delante de su cristal solo cuando esté encendido y descubierto.

#### Scenario: Comercios contiguos
- **WHEN** un escaparate encendido linda con una persiana bajada
- **THEN** la luz del primero se atenúa hacia los lados y no nace un segundo foco bajo la persiana ni detrás del muro

### Requirement: Viviendas coherentes
Las ventanas SHALL compartir un estado de ocupación y gama de color por grupo residencial con variación entre grupos.

#### Scenario: Retorno a la misma hora
- **WHEN** se aleja la cámara, se descarga la celda y se vuelve a la misma fachada a la misma hora
- **THEN** los mismos grupos permanecen encendidos sin que cambie su tono dominante al cambiar de detalle

### Requirement: Adaptación ambiental
La iluminación urbana SHALL mantener legibles los bordillos y fachadas en sombra sin convertir el cielo nocturno en diurno.

#### Scenario: Cambio de hora
- **WHEN** se recorre el amanecer y el anochecer en ambos sentidos y se vuelve a mediodía
- **THEN** la transición es gradual, a igual hora se recupera el mismo balance y a mediodía no queda luz nocturna añadida

#### Scenario: Control de pista
- **WHEN** se abre la pista de pruebas a la misma hora
- **THEN** conserva su iluminación previa sin contribuciones urbanas

### Requirement: Respuesta de materiales
El vidrio, la piedra y el agua SHALL responder al ambiente nocturno sin perder su apariencia diferenciada.

#### Scenario: Passeig al anochecer
- **WHEN** se observa lateralmente la fuente a las 20:00 y después a las 22:00
- **THEN** primero se distingue el fondo a través de los chorros sin columnas blancas saturadas y después solo quedan las salidas; el vidrio refleja el entorno y la piedra seca conserva una respuesta mate
