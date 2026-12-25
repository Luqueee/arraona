# Tasks

## 1. Fichas y validación

- [x] 1.1 Definir el contrato de identidad, referencias, unidades, física, síntesis y efectos. Probar con `bun test ./tests/vehicle/engine-profiles.test.ts` que se rechazan duplicados, ausencias, curvas desordenadas y presión en atmosféricos.
- [x] 1.2 Extraer una ficha para cada base, coche público y mod local instalado. Comparar conjuntos de IDs, curvas, régimen y presión con las fuentes originales en la misma prueba y verificar que cambiar una variante no modifica otra.

## 2. Generación y consumo

- [x] 2.1 Generar catálogos y perfiles de audio web y nativo; integrar desarrollo, compilación y conducción. Ejecutar dos veces la generación con las mismas entradas y comparar salidas; ejecutar `bun run build` en instalación pública y verificar que no incluye datos privados.
- [x] 2.2 Migrar simulación, mezclador, worklet y efectos al perfil seleccionado y retirar registros manuales duplicados. Ejecutar `bun run typecheck`, `bun run architecture:check` y `bun run test:models`.
- [x] 2.3 Separar permisos de descarga, estallidos y llamas. Añadir a `bun test ./tests/vehicle/engine-profiles.test.ts` casos a plena carga del Supra de serie, un atmosférico y una preparación con petardeos sin llamas.

## 3. Verificación en conducción

- [x] 3.1 Ejecutar `bun run test:driving <id>` para cada variante instalada y comparar aceleración y velocidad con el registro previo. Identificar las que no tienen referencias externas.
- [x] 3.2 En Chrome, probar `?pista` y ciudad verificando la URL final. Acelerar el Supra RZ hasta la entrada del segundo turbo, subir marcha y soltar gas; registrar audio y vídeo para comprobar descarga moderada sin ráfagas, explosiones ni fuego.
- [x] 3.3 Repetir con una variante que permita estallidos, cambiar en plena descarga a un atmosférico y comprobar que no quedan sonidos ni llamas del coche anterior. Recargar y verificar la selección.