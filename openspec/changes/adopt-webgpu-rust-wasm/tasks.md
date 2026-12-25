# Tasks

## 1. Referencia reproducible

- [x] 1.1 Registrar responsables y revisar en el ADR 0001 los límites entre renderizado, núcleo Rust, adaptador WASM y ejecutable nativo. Verificar las dependencias aprobadas con `bun run architecture:check` sin relajar límites.
- [x] 1.2 Añadir a `tools/performance` el perfil Ultra de producción, entradas por tick, semilla y puntos de control en pista y ciudad de día y noche. Probar con `bun test tests/benchmark-report.test.ts` que se rechazan escenas, rutas, API, resoluciones y versiones incompatibles y que se mantiene la serie de calidad alta.
- [x] 1.3 Automatizar los límites de `ultra-performance` con series conocidas, incluidos umbrales exactos, muestras incompletas y una repetición lenta. Verificar los percentiles, el cociente de cuadros fuera de presupuesto y los FPS por duración.
- [ ] 1.4 Capturar la referencia WebGL2 y TypeScript en el M5 con tres repeticiones por recorrido, sin perfil y con perfil por separado. Guardar condiciones, dispersión, memoria y capturas emparejadas de las tres cámaras; comprobar URL y versión del mundo.

## 2. Referencia WebGL2 y separación del renderizado

- [ ] 2.1 Separar la instantánea de escena de los recursos gráficos. Reproducir carga, pausa, menú, conducción, retrovisor, redimensionado y cierre en WebGL2; verificar una presentación por cuadro y ausencia de trabajo continuo en pausa.
- [ ] 2.2 Medir coste de generación, copia y muestreo de sombras. Probar caché estática por cascada con invalidación por cámara, hora, calidad y celdas. Comparar con regeneración completa al cruzar sombras con vehículos y peatones; conservarla solo si mejora el coste total sin artefactos.

## 3. WebGPU

- [x] 3.1 Inicializar WebGPU antes de ocupar el lienzo y registrar API efectiva. Probar selección manual, contexto no seguro, ausencia de adaptador, límites insuficientes, fallo de inicialización y WebGL2 forzado en Chrome.
- [ ] 3.2 Portar la pista, el coche y las cámaras a WebGPU con materiales TSL, profundidad, HDR y MSAA. Comparar las tres vistas con la referencia WebGL2 y comprobar que la simulación no cambia al alternar backend.
- [ ] 3.3 Portar terreno, fachadas, comercios, mobiliario, vegetación, tráfico, peatones y agua. Recorrer y volver a cargar las mismas celdas; comprobar ausencia de mallas perdidas, fugas y cambios de colisión.
- [ ] 3.4 Portar sombras, oclusión, reflejos, retrovisor, exposición AgX, bloom y transparencias. Comparar capturas y movimiento a las 14:00 y 22:00, incluyendo faros ocultos, cristales, interior y cambios de tamaño.
- [x] 3.5 Añadir consultas GPU asíncronas opcionales. Verificar con y sin marcas temporales, saturación, resultados tardíos y pérdida de dispositivo; comprobar que `?perfil` ausente no reserva historial ni consultas.
- [ ] 3.6 Forzar la pérdida de dispositivo en partida local y multijugador. Verificar un único reintento con dispositivo nuevo sin segundo planificador ni reconexión, descarte de trabajos antiguos, liberación de recursos y error recuperable si falla.
- [ ] 3.7 Retirar WebGL2: materiales GLSL, `onBeforeCompile`, compositor `postprocessing`/N8AO, selección de renderizador y `runtime.webgpu`. Sin WebGPU se muestra un mensaje al jugador. Verificar con `bun run check`, `bun run test`, `bun run build` y capturas contra la referencia.

## 4. Rust y WASM por lotes (puede empezar tras la fase 1)

- [x] 4.1 Fijar toolchain, dependencias Cargo y compilación desde Bun. Construir en limpio con lockfiles, probar el núcleo con `cargo test --locked` y verificar carga diferida de los binarios WASM en navegador.
- [x] 4.2 Implementar agrupación y cotas de triángulos por celda en Rust y conectar la salida al render. Comparar TypeScript, WASM y nativo con lotes vacíos, bordes y ciudad; comprobar cobertura y tolerancia de 1 mm, además del rechazo de versiones, tamaños e índices inválidos.
- [x] 4.3 Acotar cola, memoria y ciclo de vida de trabajadores. Descargar una celda durante el cálculo, reabrirla, forzar crecimiento de memoria y fallo de WASM; comprobar recuperación única, descarte de respuestas caducadas y cierre sin buffers retenidos.
- [ ] 4.4 Comparar WASM escalar, SIMD, transferencias y memoria compartida con y sin aislamiento. Medir carga fría, espera, copia, cálculo y subida para el mismo conjunto de celdas. Verificar recursos externos, audio y mods antes de activar aislamiento.
- [ ] 4.5 Perfilar por separado navegación, vecinos de tráfico y peatones, preparación de colisiones y cálculos de vehículo. Migrar los lotes con beneficio neto demostrado; documentar los descartes y comprobar que solo existe un mundo Rapier por simulación.
- [ ] 4.6 Reproducir entradas idénticas a 30, 60 y 120 Hz con respuestas de trabajador tardías y desordenadas. Comparar ticks, interpolación y correcciones cliente-servidor en pista y ciudad; ejecutar `bun run test:driving` y las pruebas de red afectadas.

## 5. Visibilidad y materiales de ciudad

- [ ] 5.1 Generar grupos jerárquicos, cotas y texturas KTX2 opcionales con `bun run world --draft`. Verificar contratos, procedencia, versión de origen, espacios de color y recuperación del mapa anterior ante derivados ausentes o incompatibles.
- [ ] 5.2 Implementar selección por error proyectado, histéresis y lotes indirectos de WebGPU. Comparar con dibujo sin descartes al cruzar bordes, cambiar de nivel, mirar atrás y saturar la capacidad de instancias.
- [ ] 5.3 Construir Hi-Z conservador de opacos y compactar grupos por vista en GPU. Probar giros rápidos, fondos recién descubiertos, cristales, espejo y sol; registrar grupos descartados y tiempos por pase sin lectura síncrona.
- [ ] 5.4 Integrar sombras reutilizables en WebGPU y comparar invalidaciones y consumo de memoria con sombras completas en la misma ruta. Verificar transición de cascadas en movimiento y cambios de hora.

## 6. Iluminación y estabilidad temporal

- [x] 6.1 Agrupar luces por pantalla y profundidad con tratamiento de excedentes. Saturar un grupo nocturno y comparar luces y transparencias contra la referencia sin límite de grupo.
- [ ] 6.2 Comparar por separado iluminación directa agrupada, diferida para opacos e indirecta precalculada. Medir tiempo GPU y memoria de adjuntos con idéntica cámara y luces; revisar transiciones al anochecer.
- [x] 6.3 Probar TAA nativo como variante separada. Grabar giros, frenadas, cambios de cámara, teletransporte y desoclusiones; descartar variantes con estelas o pérdida de detalle y mantener MSAA 4× en la serie de aceptación.

## 7. Escritorio y decisión de activación

- [ ] 7.1 Construir el ejecutable Rust con wgpu sobre Metal, cargar una celda real con el núcleo compartido y recorrerla con cámara interactiva. Comparar cotas, materiales y capturas con la misma celda web y etiquetar la prueba como parcial.
- [x] 7.2 Ejecutar `bun run typecheck`, `bun run architecture:check`, pruebas Bun de los consumidores afectados y pruebas Cargo. Verificar la combinación de WebGL2 y WebGPU con TypeScript y WASM, incluida la reversión independiente de ambas opciones.
- [ ] 7.3 Intercalar tres repeticiones de referencia y candidata por recorrido con las condiciones de la fase 1. Publicar series separadas por API, p50/p95/p99, FPS, intervalos fuera de presupuesto, dispersión y evidencias visuales; no calcular porcentajes entre backends distintos.
- [x] 7.4 Aplicar los criterios de promoción del diseño y `ultra-performance`. Verificar que un resultado insuficiente conserva el valor estable y que la selección manual de WebGL2 sigue funcionando incluso si WebGPU pasa a ser automático.
