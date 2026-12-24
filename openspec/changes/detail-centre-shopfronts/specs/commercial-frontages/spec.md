# Spec Delta

## Purpose

Permitir que quien conduce reconozca los bajos comerciales del centro de Sabadell por la composición de sus escaparates, accesos, rótulos y toldos.

## ADDED Requirements

### Requirement: Escaparates y accesos del centro

La ciudad SHALL mostrar al menos un frente documentado en la Rambla y otro en el Passeig de la Plaça Major, con la distribución relativa de accesos y cristaleras de sus referencias.

#### Scenario: Frente mixto en la Rambla
- **WHEN** se observa desde ambos sentidos un bajo seleccionado con portal residencial documentado
- **THEN** el portal se distingue del acceso comercial y el escaparate no lo ocupa
- **AND** se conservan los huecos y balcones superiores

#### Scenario: Locales contiguos en el Passeig
- **WHEN** dos negocios documentados comparten frente y se distinguen sus límites
- **THEN** ambos conservan su orden sobre la calle y cada uno muestra su propio rótulo de categoría
- **AND** no aparece un portal residencial entre ellos sin evidencia

### Requirement: Rotulación y protección solar

Cada local seleccionado SHALL usar rotulación por categoría sin nombres reales ni logotipos y mostrar un toldo solo si está documentado y cabe en el espacio disponible.

#### Scenario: Local con toldo documentado
- **WHEN** el frente tiene espacio suficiente para el toldo observado
- **THEN** se aprecia su vuelo desde una vista oblicua sin invadir el local vecino, el portal ni el primer balcón
- **AND** la categoría se distingue de frente sin rótulos superpuestos

#### Scenario: Hueco estrecho o sin evidencia de toldo
- **WHEN** falta altura, anchura o evidencia para el toldo
- **THEN** se omite el toldo y se mantiene el acceso sin deformar la rotulación

### Requirement: Alcance y persistencia de los frentes

El detalle comercial SHALL limitarse a las caras identificadas y mantenerse estable al recargar la zona sin abrir pasos transitables.

#### Scenario: Esquina o ubicación dudosa
- **WHEN** la referencia solo acredita una cara o no permite identificar ninguna con seguridad
- **THEN** las caras no confirmadas mantienen su aspecto anterior, sin duplicar la tienda en la transversal
- **AND** no cambian los monumentos, los patios ni las medianeras

#### Scenario: Regreso al centro
- **WHEN** se descarga la zona, se vuelve y se aproxima el coche al escaparate
- **THEN** reaparecen los mismos locales con idénticos accesos, rótulos y toldos, sin duplicados ni parpadeos
- **AND** el límite de colisión se mantiene en su posición anterior
