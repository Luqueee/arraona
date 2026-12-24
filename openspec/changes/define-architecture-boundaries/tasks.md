## 1. Límites y nombres

- [ ] Registrar y comprobar las dependencias entre espacios de trabajo y módulos.
- [ ] Comprobar las entradas públicas y documentar las reglas de nombres.

## 2. Propuestas de scaffold

- [ ] Generar propuestas de paquete y módulo sin escribir archivos ni autorizar dependencias.
- [ ] Comprobar con `bun test tools/scaffold/proposal.test.ts` los nombres, dependencias, colisiones y ausencia de escrituras.

## 3. Integración

- [ ] Ejecutar `bun run check`, incluidas las comprobaciones de arquitectura y API.
- [ ] Ejecutar `bun run test` y `bun run build` en CI.
- [ ] Validar este cambio con OpenSpec antes de archivarlo.
