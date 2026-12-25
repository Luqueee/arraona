# Spec Delta

## Purpose

Reduce el trabajo de renderizado de la ciudad sin eliminar detalle visible ni afectar a la simulación.

## ADDED Requirements

### Requirement: Sombras reutilizables
La caché de sombras SHALL producir oclusión actualizada para elementos móviles y estáticos con la distancia, resolución y filtrado del preset.

#### Scenario: Movimiento con fondo fijo
- **WHEN** un coche y un peatón cruzan una sombra estática
- **THEN** sus sombras se desplazan sin copias residuales y el fondo válido se reutiliza.

#### Scenario: Cambio de proyección
- **WHEN** se cruza una cascada, cambia el sol o se descarga un edificio
- **THEN** la zona afectada se reconstruye antes de usarla sin costuras ni sombras huérfanas.

### Requirement: Visibilidad conservadora
La selección por GPU SHALL conservar todo elemento potencialmente visible en cada vista y mantener la física independiente de los descartes.

#### Scenario: Oclusión y giro
- **WHEN** una fachada oculta una calle y la cámara gira hasta descubrirla
- **THEN** los grupos ocultos dejan de enviarse al pase de color y los descubiertos aparecen en el primer cuadro visible, también en el espejo.

#### Scenario: Límites y cambios de detalle
- **WHEN** la cámara atraviesa un borde de celda o se llena la lista indirecta
- **THEN** no aparecen agujeros ni desaparecen grupos por falta de capacidad; la colisión y las rutas permanecen iguales.

### Requirement: Datos gráficos opcionales
El cargador SHALL admitir el mundo existente y comprobar versión y compatibilidad de geometría auxiliar y texturas comprimidas.

#### Scenario: Datos incompatibles
- **WHEN** el derivado pertenece a otra versión de celda o el formato comprimido no se puede usar
- **THEN** se emplean los recursos originales sin mezclar versiones ni perder materiales.

### Requirement: Iluminación e historial
Las rutas optimizadas SHALL mantener las contribuciones visibles de las luces y rechazar datos temporales caducados.

#### Scenario: Calle iluminada
- **WHEN** las luces de coches y farolas superan la capacidad de un grupo nocturno
- **THEN** las luces excedentes se procesan sin apagar focos visibles ni omitir transparencias.

#### Scenario: Corte temporal
- **WHEN** se cambia de cámara, se teletransporta el coche o se revela fondo en la variante temporal
- **THEN** no se reutilizan muestras incompatibles ni quedan estelas de la vista anterior.
