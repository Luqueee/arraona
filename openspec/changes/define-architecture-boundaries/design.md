## Context

El monorepo necesita límites comprobables sin convertir la generación de archivos en autorización implícita.

## Goals / Non-Goals

Los objetivos son explicitar dependencias, proteger entradas públicas y facilitar propuestas revisables. No se pretende generar comportamiento ficticio ni migrar nombres históricos sin relación con el cambio.

## Decisions

El registro usa rutas relativas a la raíz para espacios de trabajo y módulos. Cada módulo es un directorio directo de `packages/<paquete>/src` con una entrada pública `index.ts`. Los nombres nuevos utilizan kebab-case. Las propuestas exigen responsable, propósito y lista explícita de dependencias; se imprimen sin modificar el repositorio ni el registro. Las comprobaciones forman parte del comando de calidad y CI.

## Risks / Trade-offs

El registro requiere mantenimiento manual. El coste se acepta a cambio de revisar cada nueva dependencia y evitar autorización accidental.
