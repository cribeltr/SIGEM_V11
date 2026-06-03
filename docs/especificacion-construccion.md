# SIGEM · Especificación de construcción (sin interfaz)

> **Brief para entregar a una IA** que reconstruya la **lógica** del programa de Gestión de
> Equipos Críticos HHHA: motor de negocio, modelo de datos, reglas, persistencia y backend.
> La **capa visual queda fuera de alcance** y a criterio de quien construya.
> Junio de 2026.

## 0. Cómo usar este documento

- Este es el **contrato funcional**. Lo no negociable son las **reglas de negocio** (§6),
  los **invariantes** (§10) y los **criterios de aceptación** (§12). Lo demás admite
  decisiones de implementación.
- **Entregar junto a este documento:**
  - `pseudocodigo.md` — las reglas de negocio completas, función por función.
  - `seed-data.js` — el dataset semilla (datos reales/representativos).
  - `ejemplos/maestro-ejemplo.xlsx` — formato del archivo maestro de conciliación.
- **Qué debe producir la IA:** ver §14 (motor + build + pruebas + backend).

## 1. Objetivo y contexto

Aplicación para la **gestión y control diario de equipos biomédicos críticos** de un
hospital: seguimiento de **mantenimiento preventivo (MP)**, **eventos correctivos**,
**pendientes** y **estado operativo** de cada equipo. La meta es **mantener los equipos
operativos** y garantizar la **trazabilidad de cada gestión**. Debe funcionar **offline**,
en un solo archivo, con almacenamiento opcional en Google Sheets.

## 2. Arquitectura y restricciones (no visuales)

- **Motor de negocio puro, desacoplado de la interfaz**: sin acceso al DOM. Recibe por
  inyección un entorno `ENV { storage, compressor, xlsx }` y una `UI { notify, confirm, prompt, onChange }`.
- **JavaScript vanilla**, sin frameworks ni dependencias de red. Debe correr desde `file://`.
- **Determinismo**: el estado del equipo nunca se escribe a mano; se **recalcula** desde los eventos.
- **Reproducible y empaquetable** en un único archivo HTML (build que inlina los módulos).
- **Superficie pública esperada** (nombres orientativos): un objeto/módulo que exponga, al
  menos: `getState, bootstrapDatos, save, load`; el motor de estados (`recalcEstadoEquipo`,
  `aplicarEfectosEvento`); operaciones de MP, eventos, pendientes, baja, contactos; y la
  conciliación. Ver §7.

## 3. Glosario del dominio

| Término | Significado |
|---|---|
| Equipo | Activo biomédico bajo control. |
| Evento | Hecho registrado sobre un equipo (MP, visita, falla, envío, etc.). |
| MP | Mantención preventiva (mantenimiento programado). |
| Causal (C1–C8) | Motivo por el que no se pudo hacer la MP; obliga a reprogramar. |
| Caso / ciclo correctivo | Conjunto de gestiones para reparar un equipo, de la solicitud al cierre. |
| Pendiente | Tarea de seguimiento (manual o automática), con subtareas y seguimientos. |
| Estado | Situación del equipo: operativo, no operativo, en servicio técnico, baja. |
| Oficial / borrador | Evento validado con respaldo (oficial) o recién registrado (borrador). |
| Maestro | Archivo Excel oficial de programación y registro de MP del año. |

## 4. Modelo de datos (tipos estrictos)

> Fechas como texto local `"AAAA-MM-DD"`; marcas de tiempo como ISO 8601. `null` = ausente.

### equipo
| Campo | Tipo | Oblig. | Valores / formato |
|---|---|---|---|
| inv | texto | sí | Clave natural (N° inventario). Única. |
| id | entero | sí | Correlativo persistente asignado por el sistema. |
| equipo | texto | sí | Nombre del equipo. |
| fam, servicio, unidad, ubic, proc, marca, modelo, serie, ano, vur, clasif, freq, carpeta | texto | no | Descriptivos. Normalizar a texto (el Excel a veces los trae como número). |
| estado | enum | sí (derivado) | `desconocido` \| `operativo` \| `no_operativo` \| `en_servicio_tecnico` \| `baja` |
| estadoDesde | fecha\|null | no | Desde cuándo está en ese estado. |
| subestado | texto\|null | no | Detalle (ver SUBESTADOS en §5). |
| encargado | texto\|null | no | Responsable del equipo. |
| notas | lista\|null | no | `{ fecha, texto, autor }` |
| prog | objeto | no | `{ mes(Ene..Dic) → código }` (códigos de programación: `X`, `R`, `RA`, `PM`). |
| registro | objeto | no | `{ mes → { P: código\|null, R: resultado\|null } }` (carta gantt P/R). |
| adjuntos | lista | no | Metadatos de archivos en Drive. |

### evento
| Campo | Tipo | Oblig. | Valores / formato |
|---|---|---|---|
| id | entero | sí | Único. |
| inv | texto | sí | Equipo (FK). |
| tipo | enum | sí | Uno de TIPOS_EVENTO (etiqueta exacta, §5). |
| fecha | fecha | sí | Fecha del evento. |
| fechaReg | fecha | no | Fecha de captura. |
| resultado | enum\|null | solo MP | Uno de RESULTADOS_MP (§5). |
| ejecutor, ejecutor2 | texto\|null | no | De EJECUTORES. |
| estado | texto\|null | no | `"operativo"` \| `"no operativo"` \| `"en servicio técnico"` \| `"baja"` (con espacios; distinto del enum del equipo). |
| obs | texto\|null | no | Observación. |
| oficial | enum | sí | `"Sí"` \| `"No"` (nace `"No"`). |
| anulado | booleano | sí | |
| folio | texto\|null | no | Vincula el ciclo correctivo. |
| tipoVisita | enum\|null | no | `"diagnóstica"` \| `"correctiva"` (en Visita técnica). |
| nEnvio, nOC, nCotiz, empresa, tecnico, via, folioInformeTD, repuestos | texto\|null | no | Campos informativos. |
| origen | texto\|null | no | p. ej. `"conciliacion"`, `"conciliacion_auto"`. |
| motivoAnulacion, fechaAnulacion | texto\|null | no | Al anular. |
| ts | ISO datetime | sí | Orden de creación (hoja "Registro"). |

### ciclo (correctivo)
| Campo | Tipo | Valores |
|---|---|---|
| id | entero | único |
| folio | texto\|null | empareja eventos del caso |
| inv | texto | equipo |
| fechaApertura | fecha | |
| fechaCierre | fecha\|null | |
| estado | enum | `abierto` \| `cerrado` \| `anulado` |
| ingenieroAsignado | texto\|null | |
| descripcionInicial, motivoCierre | texto\|null | |

### pendiente
| Campo | Tipo | Valores |
|---|---|---|
| id | entero | único |
| inv | texto | equipo |
| tipo | enum | uno de TIPO_PENDIENTE (§5) |
| desc | texto | obligatorio |
| ejecutor | texto\|null | responsable |
| estado | enum | `no_iniciado` \| `en_proceso` \| `cerrado` |
| fechaCrea, fechaComp, proxRecord, fechaCierre | fecha\|null | |
| seguimientos | lista | `{ autor, fecha, texto }` |
| tareas | lista de id | referencias a `tarea` |
| eventoOrigen | entero\|null | evento que lo generó |
| origen | enum | `manual` \| `auto_mp_causal` |
| anulado | booleano | |

### tarea
`{ id, pendId, inv, equipo, desc, estado: abierto|cerrado, fechaCierre? }`

### Otras estructuras
- **asignacionesMP**: `{ "AAAA-MM" → { inv → ejecutor } }` (responsable de la MP por mes).
- **conflicto**: `{ id, tipo: equipo_nuevo|equipo_faltante|mp_diferencia, inv, equipo, hoja:PMP|Registro, mes, campo:P|R, year, valorPrograma, valorMaestro, datosMaestro?, estado: pendiente|pospuesto|resuelto_maestro|resuelto_manual|resuelto_programa, importacionId, fechaDeteccion, accionAplicada? }`.
- **contacto**: `{ id, servicio, nombre, apellido, anexo, correo, cargo }`.
- **audit**: `{ id, entidad, idEnt, campo, valorAnterior, valorNuevo, usuario, ts }`.
- **counters**: `{ evento, pend, tarea, ciclo, audit, conflicto, importacion, contacto, equipo }`.
- **prefs**: preferencias (`ultimoEjecutor`, `ultimoResultadoMP`, …).

## 5. Catálogos y constantes

```text
MESES = [Ene, Feb, Mar, Abr, May, Jun, Jul, Ago, Sep, Oct, Nov, Dic]

TIPOS_EVENTO (etiqueta exacta):
  Solicitud de trabajo · Visita técnica · Orden de Compra ·
  Envío a servicio técnico · Recepción · Reparación · Mantención preventiva

RESULTADOS_MP = { Si, C1, C2, C3, C4, C5, C6, C7, C8, FS, NU, Baja, No }

CAUSALES (descripción · ¿reprogramar en 30 días?):
  C1  Imposibilidad de desocupar el equipo del paciente ............ SÍ
  C2  Equipo en servicio técnico .................................... NO
  C3  Equipo no operativo, espera de repuestos/accesorios ........... NO
  C4  Equipo en préstamo a otro hospital ............................ NO
  C5  No disponibilidad de HH funcionario (carga laboral) ........... SÍ
  C6  No disponibilidad de servicio técnico externo ................. SÍ
  C7  Ausencia funcionario > 15 días ................................ SÍ
  C8  Contingencia hospitalaria ..................................... SÍ

MAPA_CAUSAL_ESTADO (resultado MP → estado del equipo):
  C2 → en_servicio_tecnico ;  C3 → no_operativo ;
  FS → no_operativo ; NU → no_operativo ; Baja → baja
  (C1, C4–C8 y "No" NO cambian el estado;  "Si" → operativo / no_operativo)

ESTADOS = { desconocido, operativo, no_operativo, en_servicio_tecnico, baja }
SUBESTADOS (no operativo) = { esperando_visita_tecnica, esperando_cotizacion,
  esperando_OC, esperando_repuestos, en_reparacion_interna, otro }
SUBESTADOS (servicio técnico) = { enviado, cotizacion_pendiente, OC_emitida,
  en_reparacion_externa, despachado_de_regreso }

TIPO_PENDIENTE = { documento_faltante, firma_faltante, reprogramacion,
  recomendacion_tecnica, pauta_monitoreo, gestion_general, seguimiento }

CÓDIGOS DE PROGRAMACIÓN (prog[mes]) que cuentan como "programado": X, R, RA, PM
EJECUTORES = lista cerrada de personas (ver seed-data.js)
```

## 6. Reglas de negocio (resumen — detalle completo en `pseudocodigo.md`)

1. **Recálculo del estado** (`recalcEstadoEquipo`): prioridad de la baja → último evento que
   declara estado (una MP manda por su resultado/causal) → inferir de la carta gantt → operativo.
2. **Efectos de un evento** (`aplicarEfectosEvento`):
   - `Solicitud de trabajo` → abre ciclo + equipo "no operativo".
   - `Reparación`/`Recepción`/`Visita correctiva` con estado "operativo" → cierra el ciclo.
   - `Envío a servicio técnico` → equipo "en servicio técnico".
   - `MP`: escribe `registro[mes].R`; **C1–C8** → pendiente "reprogramación" (+30 días si la
     causal lo exige) y marca "R" en el mes siguiente; **NU** → pendiente "Localizar equipo";
     **Baja** → equipo "baja".
3. **Corregir MP** (ej. C6→C3): revierte efectos previos, aplica los nuevos, recalcula; sin duplicar.
4. **Antiduplicado**: registrar una MP sobre un mes que ya tiene una **actualiza** la existente.
5. **Anulación = reversión total**: limpia R del mes, recalcula estado, anula/reabre ciclo,
   anula pendientes automáticos del evento.
6. **Baja**: registra MP "Baja", cierra ciclos abiertos y pendientes, limpia meses posteriores.

## 7. Operaciones (superficie del motor)

| Operación | Entrada | Devuelve | Efectos / validaciones clave |
|---|---|---|---|
| registrar_MP | inv, fecha, resultado, ejecutor, obs, estadoSi | {ok, evento} | valida ejecutor; aviso si mes sin programación; aplica efectos; fija responsable del mes |
| corregir_MP | evento, {resultado, fecha, ejecutor, obs} | {ok, evento} | revierte + aplica + recalcula; sin duplicar |
| crear_evento | inv, tipo, fecha, … | {ok, evento} | antiduplicado MP; abre/cierra ciclo; estado |
| oficializar_evento / editar_evento | evento (+cambios) | {ok} | editar NO toca estado ni resultado |
| anular_evento | evento, motivo | {ok, revertidos[]} | motor de reversión (§6.5) |
| registrar_MP_masiva | invs[], fecha, resultado, ejecutor | {creados, omitidos} | omite duplicados |
| consolidar_MP_duplicadas | — | nº anuladas | deja una MP por equipo/mes |
| crear_pendiente / actualizar / cerrar / anular | datos / pendiente | {ok} | estados no_iniciado→en_proceso→cerrado; reabrir limpia cierre |
| agregar_tarea / toggle_tarea | pendiente / tarea | {todasCerradas} | si todas cerradas, ofrecer cerrar pendiente |
| agregar_seguimiento / registrar_gestion_equipo | pendiente / datos | {ok} | fija próximo recordatorio |
| asignar_encargado / agregar_nota_equipo | equipo, valor | {ok} | |
| dar_de_baja | equipo, motivo | {ok, evento} | §6.6 |
| contactos: agregar / actualizar / eliminar | datos | {ok} | |
| conciliación: parsear_maestro / comparar_maestro / resolver_conflicto | archivo / parsed / conflicto+acción | ver §8 | |

## 8. Conciliación con el archivo maestro (Excel)

**Formato esperado** (ver `ejemplos/maestro-ejemplo.xlsx`):

- **Hoja `PMP_AAAA`** (programación): una fila de encabezado que contenga la columna
  **`N° Inventario`** y columnas de mes con nombre exacto `Ene`…`Dic`. Cada fila: inventario +
  el código de programación por mes.
- **Hoja `Registro_MP-AAAA`** (resultados): encabezado con **`N° Inventario`** seguido de **12
  pares de columnas `P`/`R`** (una pareja por mes, en orden). Cada fila: inventario + los pares
  P (programado) / R (resultado) por mes.

**Reglas de comparación** (`comparar_maestro`):
1. Inventario en el maestro y no en el programa → conflicto **`equipo_nuevo`**.
2. Inventario en el programa y no en el maestro (y no dado de baja) → conflicto **`equipo_faltante`**.
3. Diferencia celda a celda (P y R): si el programa está **vacío** y el maestro tiene valor →
   **auto-completar** (sin conflicto). Si una **R** del maestro coincide con un evento MP en
   borrador → **oficializarlo**. Si una **R** nueva válida no tiene evento → **crear evento
   sintético** (oficial). En otro caso → conflicto **`mp_diferencia`**.

**Resolución** (`resolver_conflicto`, acción ∈ `aceptar_maestro | manual | mantener_programa | posponer`):
- `mp_diferencia` aceptar/manual: escribe el valor; si es R, **anula** las MP del mes que
  difieren y **oficializa/crea** la coincidente. `mantener_programa`: conserva la app (oficializa si coincide).
- `equipo_nuevo` aceptar → **alta** del equipo con la prog/registro del maestro.
- `equipo_faltante` aceptar → **baja** del equipo en el programa.

## 9. Persistencia y contrato del backend

**Local (siempre):** serializar el estado a JSON, **comprimir** (LZString) con prefijo `LZv1:` y
guardar en almacenamiento del navegador. Al cargar, descomprimir y, si la versión difiere,
**migrar** (no destructivo). Avisos de respaldo y poda de conflictos resueltos si el
almacenamiento se llena.

**Backend opcional (Google Apps Script Web App)** — contrato a implementar:

```text
// Mismo origen (google.script.run):
apiRead()                       → { ok, dataB64, updated }
apiSave({ dataB64, sheets[] })  → { ok, ts }     // estado oculto + hojas legibles
apiSaveData(dataB64) / apiSaveSheets(sheets)     // equivalentes por separado

// HTTP (app servida fuera de Apps Script):
GET  ?api=read&token=…          → { ok, dataB64, updated }
POST { token, dataB64, sheets } → { ok, ts }

// Archivos en Drive (carpeta raíz + subcarpeta por inventario):
apiSubirArchivo({ inv, nombre, mime, dataB64 }) → { ok, archivo:{id,name,url,fecha,size} }
apiArchivosDe(inv)              → { ok, archivos:[…] }
apiEliminarArchivo({ id })      → { ok }

// Almacenamiento en el Sheet:
//  · _SIGEM_DATA (oculta): estado comprimido en base64, troceado por celda (≤45.000 chars).
//  · _SIGEM_META (oculta): clave/valor (updated, driveRoot).
//  · Hojas legibles: la app envía [{ name, rows, hidden, headerRow }]; el backend las escribe
//    visibles (encabezado fijo y en negrita), oculta las de sistema ("_") y poda hojas
//    SIGEM retiradas (lista blanca). Token compartido opcional.
```

## 10. Invariantes (criterios de correctitud)

```text
1. equipo.estado  ==  recalcular_estado(equipo)   (siempre derivado)
2. IDs de evento y de pendiente únicos
3. ningún ciclo "abierto" con el equipo operativo ni en baja
4. MP con causal determinista (C2/C3/FS/NU/Baja) ⇒ estado coherente
5. pendiente cerrado ⇒ tiene fechaCierre;  reabierto ⇒ se limpia
6. una sola MP vigente por equipo y mes
7. anular un evento ⇒ revierte TODOS sus efectos (R, estado, ciclo, pendientes auto)
```

## 11. Datos semilla

Entregar `seed-data.js`: expone `SEED = { equipos[], eventos[], pendientes[], tareas[] }` con
datos representativos (puede ir anonimizado). Al arrancar, el motor parte de la semilla,
reconstruye los ciclos desde los eventos, recalcula estados y normaliza.

## 12. Criterios de aceptación — casos de prueba (entrada → resultado)

**MP y estado**
1. MP `Si` → equipo `operativo`; `registro[mes].R = "Si"`.
2. MP `Si` con indicación "no operativo" → equipo `no_operativo`.
3. MP `C2` → `en_servicio_tecnico` + pendiente reprogramación (sin plazo) + marca "R" mes siguiente.
4. MP `C3` → `no_operativo` + pendiente reprogramación.
5. MP `C6` → estado **sin cambios** + pendiente reprogramación con vencimiento **hoy+30**.
6. MP `C1` → estado sin cambios + pendiente reprogramación hoy+30.
7. MP `NU` → `no_operativo` + pendiente "Localizar equipo".
8. MP `FS` → `no_operativo`.
9. MP `Baja` → `baja` (prioridad sobre todo).
10. MP `No` → sin cambios de estado, sin pendiente.

**Correctivo**
11. `Solicitud de trabajo` → `no_operativo` + ciclo `abierto`.
12. `Reparación` con estado operativo → cierra el ciclo; equipo `operativo`.
13. `Envío a servicio técnico` → `en_servicio_tecnico`.
14. `Recepción` operativa → cierra ciclo; `operativo`.
15. Segunda `Solicitud` con ciclo abierto → pide confirmación.

**Ciclo de vida y anulación**
16. Evento nuevo nace `oficial="No"`; oficializar → `"Sí"`.
17. Anular la `Solicitud` (sin otros correctivos) → ciclo `anulado`; estado recalculado.
18. Anular el cierre → ciclo `reabierto`.
19. Anular MP causal `C6` → su pendiente auto se anula; R del mes limpiada; estado recalculado.
20. Corregir MP `C6→C3` → no duplica; pendiente C6 anulado; equipo `no_operativo`; un solo evento.

**Antiduplicado / consolidación**
21. Registrar MP en un mes que ya tiene MP → **actualiza** la existente (no crea segunda).
22. `consolidar_MP_duplicadas` con 2 MP del mismo mes → deja 1, anula la otra.

**Pendientes y baja**
23. Cerrar pendiente → `cerrado` + `fechaCierre`; reabrir → `fechaCierre = null`.
24. Cerrar todas las subtareas → devuelve `todasCerradas = true`.
25. `dar_de_baja` → `baja`; ciclos abiertos cerrados; pendientes cerrados; meses posteriores limpiados.

**Conciliación**
26. Programa vacío + valor en maestro → **auto-completa** (sin conflicto).
27. R del maestro sin evento → **crea evento sintético** oficial.
28. `aceptar_maestro` sobre R distinta → anula la MP divergente y oficializa/crea la coincidente.
29. Equipo en maestro y no en programa → `equipo_nuevo`; aceptar → **alta**.
30. Equipo en programa y no en maestro → `equipo_faltante`; aceptar → **baja**.

**Invariantes (siempre)**
31. Tras cualquier operación: `equipo.estado == recalcular_estado(equipo)`.
32. No existe ciclo `abierto` en un equipo `operativo` o en `baja`.

## 13. Ejemplos resueltos

**A. Reversión por anulación.** Equipo operativo. Se registra `Solicitud` → queda `no_operativo`
y se abre el ciclo C. Se registra `Reparación` (operativo) → cierra C; equipo `operativo`. Se
**anula la Reparación** → C vuelve a `abierto`; el estado se recalcula al último evento vigente
(la Solicitud) → `no_operativo`.

**B. Corrección C6 → C3.** MP de junio con resultado `C6`: equipo sin cambio de estado, con
pendiente "reprogramar (hoy+30)" y "R" marcada en julio. Se **corrige a `C3`**: se anula el
pendiente de C6, se ajusta la marca de julio, el resultado de junio pasa a `C3` y el estado del
equipo pasa a `no_operativo`. Sigue habiendo **un solo** evento MP de junio.

**C. Conciliación de una R nueva.** El maestro trae `R = Si` en marzo para un equipo sin evento
ese mes. `comparar_maestro` lo **auto-completa** y **crea un evento sintético** MP (oficial,
origen "conciliacion_auto"). Si en cambio existiera una MP de marzo con `R = C3`, se genera un
conflicto `mp_diferencia`; al `aceptar_maestro`, la MP `C3` se **anula** y se crea/oficializa la `Si`.

## 14. Entregables esperados de la IA

1. **Motor de negocio** (módulo sin DOM) que implemente §4–§10 y exponga la API de §7.
2. **Capa de persistencia** local (comprimida + migración) y, opcional, el **backend** de §9.
3. **Herramienta de build** que empaquete todo en un archivo único reproducible.
4. **Batería de pruebas** que cubra §12 y verifique los invariantes de §10 (arranque con la
   semilla, recorrido de operaciones, 0 errores).
5. (Fuera de alcance, libre) la interfaz de usuario.
