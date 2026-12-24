## Why

Los límites entre paquetes y módulos deben ser explícitos y revisables para evitar dependencias accidentales y superficies públicas inestables.

## What Changes

- Registrar las dependencias autorizadas y comprobar los límites y las API públicas.
- Adoptar nombres nuevos en kebab-case y entradas públicas por módulo.
- Ofrecer propuestas de scaffold que no crean implementaciones vacías ni autorizan dependencias.
- Ejecutar las comprobaciones en integración continua junto con pruebas y compilación.

## Capabilities

### New Capabilities

- `architecture-boundaries`: límites, nombres y propuestas de paquetes y módulos.

### Modified Capabilities

Ninguna.

## Impact

Afecta a herramientas de arquitectura, scripts de calidad y CI. Quedan fuera los cambios funcionales del juego y la autorización automática de dependencias.
