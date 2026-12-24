# Tasks

## 1. Captura de fotogramas

- [x] 1.1 Añadir ventanas acotadas al perfil y verificar con Bun los percentiles, series vacías, el umbral exacto de 60 Hz y dos capturas consecutivas sin contaminación.
- [x] 1.2 Conectar inicio y cierre a la automatización y comprobar en Chrome que la pausa y la pérdida de visibilidad invalidan la ventana y que sin `?perfil` no se guarda historial.

## 2. GPU del compositor

- [x] 2.1 Envolver el render en consultas asíncronas opcionales y comprobar que la ausencia de extensión conserva intervalos y CPU sin inventar tiempos de GPU.
- [x] 2.2 Verificar con pruebas de la cola los resultados tardíos, saturación, discontinuidad del reloj y liberación al cerrar o perder contexto. Comprobar en Chrome compatible que hay muestras válidas en ms y que pausar no fuerza dibujos.

## 3. Comparación de versiones

- [x] 3.1 Automatizar las dos escenas con Bun y Playwright. Probar la redirección por falta de mundo y el límite de tiempo: ambos deben producir un informe incompleto.
- [x] 3.2 Emitir JSON y comparar informes. Verificar con entradas conocidas que una diferencia de dispositivo, backend, navegador, escenario, mundo o calidad bloquea el cálculo de mejoras.
- [ ] 3.3 Ejecutar tres repeticiones por versión y escena en el mismo equipo con los ajustes del diseño. Guardar recuentos, medianas y dispersión, y contrastar el coste de activar el perfil frente a una captura externa de intervalos sin perfil.
