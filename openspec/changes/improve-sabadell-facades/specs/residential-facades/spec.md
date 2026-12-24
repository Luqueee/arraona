# Spec Delta

## Purpose

Representar la diversidad de la vivienda de Sabadell mediante fachadas coherentes con la época, la altura y el frente disponible.

## ADDED Requirements

### Requirement: Escala y época de la vivienda
El mapa SHALL diferenciar casas de una o dos plantas y bloques de tres o más en los periodos anterior a 1950, de 1950 a 1987 y desde 1988, sin sustituir el tratamiento de hitos ni de otros usos.

#### Scenario: Casa y bloque recientes
- **WHEN** se comparan viviendas de 2005 de dos y ocho plantas con el mismo frente amplio y sin local comercial
- **THEN** la casa presenta un acceso individual, huecos más estrechos y ningún balcón corrido, mientras el bloque repite módulos alineados en altura

#### Scenario: Cambio de época
- **WHEN** se comparan casas de dos plantas de 1930, 1960 y 2005 con el mismo ancho y semilla
- **THEN** se distinguen por al menos un rasgo de carpintería, recercado o cornisa entre cada par, no solo por el color

#### Scenario: Edificios excluidos
- **WHEN** se carga un hito, una oficina o una nave industrial
- **THEN** conserva su composición anterior sin recibir accesos ni balcones residenciales nuevos

### Requirement: Adaptación al espacio disponible
Cada fachada residencial SHALL respetar los límites del frente, la continuidad de la finca y los huecos de circulación existentes.

#### Scenario: Frente estrecho
- **WHEN** solo cabe un acceso en planta baja y no hay local
- **THEN** se conserva el acceso sin superponer ventanas ni extender huecos o balcones más allá de las esquinas

#### Scenario: Finca compuesta
- **WHEN** se descarga y vuelve a cargar una finca de varias partes con distinta altura
- **THEN** se mantienen los acabados y la alineación de las plantas comunes y se reproduce la misma distribución de huecos

#### Scenario: Paso cubierto y medianera
- **WHEN** el frente incluye un paso cubierto y linda con una medianera ciega
- **THEN** el paso queda visual y físicamente libre y la medianera sigue sin ventanas ni balcones