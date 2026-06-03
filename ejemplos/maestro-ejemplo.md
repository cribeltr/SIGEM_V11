# Formato del archivo maestro de conciliación

`maestro-ejemplo.xlsx` es el formato oficial que espera la conciliación (§8). Tiene
**dos hojas**, una de programación y otra de registro de resultados, ambas con el año en el nombre.

## Hoja `PMP_AAAA` — programación

Encabezado en la primera fila con la columna **`N° Inventario`** y columnas de mes con el
nombre exacto `Ene`…`Dic`. Pueden existir columnas descriptivas intermedias (p. ej. `Equipo`,
`Servicio`); se ignoran salvo para el alta de equipos nuevos. Cada celda de mes lleva el código
de programación (`X`, `R`, `RA`, `PM`).

| N° Inventario | Equipo | Servicio | Ene | Feb | Mar | … | Dic |
|---|---|---|---|---|---|---|---|
| INV-001 | Monitor multiparámetros | UCI | X | | | | |
| INV-002 | Ventilador mecánico | Pabellón | | | X | | |
| INV-100 | Bomba de infusión (NUEVO) | UTI | X | | | | |

## Hoja `Registro_MP-AAAA` — resultados

Encabezado con **`N° Inventario`** (y opcionalmente `Equipo`) seguido de **12 pares de columnas
`P`/`R`**, una pareja por mes y en orden (Ene…Dic). `P` es lo programado y `R` el resultado de la
MP (`Si`, `C1`…`C8`, `FS`, `NU`, `Baja`, `No`).

| N° Inventario | Equipo | P | R | P | R | … (12 pares) |
|---|---|---|---|---|---|---|
| INV-001 | Monitor multiparámetros | X | Si | | | … (Jun: X / C6) |
| INV-003 | Desfibrilador | X | NU | | | … |

## Qué demuestra este ejemplo

- **`INV-100`** aparece sólo en `PMP_2026` (no en el programa de la app) → conflicto
  **`equipo_nuevo`**; al aceptarlo se da de **alta** con su programación.
- **`INV-001`** trae `R = Si` en enero y `R = C6` en junio sin evento previo → se crean
  **eventos sintéticos** oficiales (`origen = "conciliacion_auto"`).
- **`INV-003`** trae `R = NU` en enero → evento sintético `NU` → el equipo queda **no operativo**.

Genera o reemplaza este archivo desde la app con **Exportar XLSX** (botón de la cabecera), que
produce exactamente estas dos hojas a partir del estado actual.

> **Formatos aceptados:** `.xlsx` y `.xlsm` (Excel con macros). Ambos son el mismo paquete OOXML
> (ZIP); la conciliación lee las hojas e **ignora** `vbaProject.bin` y demás partes de macros.
> `maestro-ejemplo.xlsm` es el mismo ejemplo en formato macro-enabled, usado como fixture de prueba.
