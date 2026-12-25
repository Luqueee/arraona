# Spec Delta

## Purpose

Mantener coherentes los datos técnicos, la respuesta del motor, el sonido y los efectos visibles de cada variante conducible.

## ADDED Requirements

### Requirement: Ficha individual verificable
Cada coche base, público o local instalado MUST tener un único archivo editable de motor identificado por variante. La ficha SHALL distinguir datos documentados, con su fuente, de estimaciones e incluir arquitectura, cilindrada, potencia, curva de par, régimen de ralentí y corte, aspiración, sonido y escape con unidades explícitas.

#### Scenario: Variante preparada
- **WHEN** se modifica la ficha de una preparación que comparte motor con otro coche
- **THEN** el motor de serie conserva sus valores y efectos

#### Scenario: Datos incompletos o contradictorios
- **WHEN** falta una ficha, se repite su identificador, la curva no está ordenada o un atmosférico declara presión de turbo
- **THEN** la validación identifica el vehículo y el error sin sustituir el motor por el de otro coche

### Requirement: Selección coherente
La simulación, el sonido y los efectos SHALL aplicar la misma variante seleccionada en pista y ciudad sin conservar el estado del coche anterior.

#### Scenario: Cambio desde un turbo a un atmosférico
- **WHEN** se pasa de un motor con presión acumulada a un atmosférico
- **THEN** no se reproducen descargas ni estallidos pendientes del coche anterior y se aplica la curva de par del nuevo motor

#### Scenario: Instalación pública
- **WHEN** se genera el catálogo sin mods locales
- **THEN** funcionan todos los coches distribuidos sin requerir ni incluir las fichas privadas

### Requirement: Admisión y escape independientes
El sistema MUST respetar por separado la descarga de admisión, los petardeos de escape y las llamas autorizados por la ficha. La presión por sí sola no SHALL habilitar estos efectos.

#### Scenario: Supra RZ japonés de serie de 1997
- **WHEN** se acelera con los dos turbos secuenciales, se cambia a plena carga y se suelta el acelerador a altas revoluciones
- **THEN** se oye la descarga amortiguada sin ráfagas intensas, explosiones programadas ni llamaradas

#### Scenario: Preparación con petardeos pero sin llamas
- **WHEN** se cumplen los umbrales de un petardeo autorizado y las llamas están desactivadas
- **THEN** se escucha el estallido sin fuego visible, incluso a presión máxima