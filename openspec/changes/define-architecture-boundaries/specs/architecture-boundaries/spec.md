## ADDED Requirements

### Requirement: Límites explícitos

El repositorio SHALL registrar las dependencias entre espacios de trabajo y entre módulos, y comprobar que las importaciones respetan dichos límites y sus entradas públicas.

#### Scenario: Dependencia no autorizada

- **WHEN** una importación cruza un límite sin una dependencia registrada
- **THEN** la comprobación de arquitectura falla

### Requirement: Nombres de componentes nuevos

Los paquetes y módulos nuevos SHALL usar nombres en kebab-case; los módulos SHALL exponer su API mediante `index.ts`.

#### Scenario: Nombre inválido

- **WHEN** se solicita una propuesta con un nombre que no es kebab-case
- **THEN** la herramienta rechaza la solicitud sin modificar archivos

### Requirement: Propuestas sin autorización implícita

Las herramientas de scaffold SHALL exigir responsable, propósito y dependencias explícitas, y SHALL producir únicamente una propuesta revisable sin crear archivos ni modificar el registro.

#### Scenario: Propuesta con dependencias

- **WHEN** se solicita una propuesta válida con dependencias existentes
- **THEN** la herramienta muestra la entrada propuesta para el registro sin autorizarla

#### Scenario: Dependencia inexistente

- **WHEN** una dependencia indicada no tiene una entrada pública existente
- **THEN** la herramienta rechaza la propuesta

### Requirement: Verificación continua

CI SHALL ejecutar las comprobaciones de calidad, arquitectura y API, las pruebas y la compilación.

#### Scenario: Cambio en una rama

- **WHEN** se ejecuta CI para un cambio
- **THEN** las comprobaciones, pruebas y compilación determinan el resultado
