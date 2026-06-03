# SIGEM · Gestión de Equipos Críticos (HHHA)

Aplicación para la **gestión y control diario de equipos biomédicos críticos** de un hospital:
seguimiento de **mantenimiento preventivo (MP)**, **eventos correctivos**, **pendientes** y
**estado operativo** de cada equipo, con **trazabilidad** completa. Funciona **offline**, en un
**único archivo HTML**, con almacenamiento opcional en Google Sheets.

Implementa el contrato funcional de [`docs/especificacion-construccion.md`](docs/especificacion-construccion.md):
modelo de datos (§4), reglas de negocio (§6), operaciones (§7), conciliación con el maestro (§8),
persistencia y backend (§9), invariantes (§10) y los **32 criterios de aceptación** (§12).

## Principio de diseño: determinismo

El **estado del equipo y la carta gantt nunca se escriben a mano**: se **recalculan** desde los
eventos vigentes. Esto hace el sistema reproducible y auto-consistente. Lo único imperativo son
los **pendientes** (tienen ciclo de vida propio) y los campos manuales del ciclo correctivo.
El motor es **puro y sin DOM**: recibe por inyección `ENV { storage, compressor, xlsx }` y
`UI { notify, confirm, prompt, onChange }`.

## Estructura

```
src/
  constants.js   Catálogos y constantes del dominio (§5)
  util.js        Fechas, normalización, clonado, orden
  lzstring.js    Compresión LZString (persistencia LZv1:)
  xlsx.js        Lectura/escritura XLSX sin dependencias (inflate incluido)
  engine.js      ★ Motor de negocio: §4–§10 y la API de §7
  seed-data.js   Datos semilla representativos (§11)
  ui.js          Capa visual (vanilla, fuera del contrato — §14.5)
test/
  aceptacion.test.js    Casos de aceptación §12 (1–32)
  invariantes.test.js   Semilla, persistencia e integración con el maestro real
  run.js                Ejecuta toda la batería
build/
  build.js       Empaqueta todo en un único HTML reproducible (§14.3)
  serve.js       Servidor estático opcional para desarrollo
backend/         Backend opcional (Google Apps Script Web App, §9)
docs/
  especificacion-construccion.md   El contrato funcional
  pseudocodigo.md                  Reglas de negocio, función por función (§0)
ejemplos/
  maestro-ejemplo.xlsx / .md       Formato del maestro de conciliación
index.html       Shell de desarrollo (carga los módulos de src/)
dist/sigem.html  Artefacto empaquetado (generado por el build)
```

## Uso rápido

```bash
npm test        # corre los 37 tests (32 criterios §12 + semilla + persistencia + integración)
npm run build   # genera dist/sigem.html (un solo archivo, reproducible)
npm run serve   # opcional: http://localhost:8080  (la app también abre desde file://)
```

Para usar la aplicación: abre **`dist/sigem.html`** en cualquier navegador (doble clic, `file://`).
Arranca con datos de demostración, persiste automáticamente en el navegador (estado comprimido
con prefijo `LZv1:`) y permite importar/exportar el maestro Excel.

## El motor (API de §7)

```js
const engine = SIGEM.Engine.createEngine(
  { storage, compressor, xlsx },                 // ENV (todo opcional)
  { notify, confirm, prompt, onChange }          // UI (todo opcional)
);
engine.bootstrapDatos(SEED);                     // arranca; reconstruye ciclos y recalcula estados

// MP
engine.registrar_MP({ inv, fecha, resultado, ejecutor, obs, estadoSi });
engine.corregir_MP({ evento, resultado });       // revierte + reaplica, sin duplicar
engine.registrar_MP_masiva({ invs, fecha, resultado, ejecutor });
engine.consolidar_MP_duplicadas();

// Eventos
engine.crear_evento({ inv, tipo, fecha, estado });
engine.oficializar_evento(evento);
engine.editar_evento({ evento, cambios });       // NO toca estado ni resultado
engine.anular_evento({ evento, motivo });        // reversión total (§6.5)

// Pendientes / tareas
engine.crear_pendiente({ inv, tipo, desc });
engine.cerrar_pendiente(p); engine.reabrir_pendiente(p);
engine.agregar_tarea({ pendiente, desc }); engine.toggle_tarea(tarea);
engine.agregar_seguimiento({ pendiente, texto, autor });

// Equipo
engine.asignar_encargado({ inv, encargado });
engine.agregar_nota_equipo({ inv, texto });
engine.dar_de_baja({ inv, motivo, fecha });      // §6.6

// Adjuntos (metadatos de archivos; §4/§9)
engine.agregar_adjunto({ inv, nombre, mime, size, data });  // data = data-URL si es offline
engine.listar_adjuntos(inv);
engine.eliminar_adjunto({ inv, id });

// Conciliación (§8)
const parsed = engine.parsear_maestro(arrayBuffer);
const { conflictos, aplicados } = engine.comparar_maestro(parsed);
engine.resolver_conflicto(conflicto, 'aceptar_maestro'); // | manual | mantener_programa | posponer

// Persistencia y verificación
engine.save(); engine.load();
engine.validarInvariantes();                     // [] cuando todo es coherente (§10)
```

## Invariantes garantizados (§10)

1. `equipo.estado === recalcular_estado(equipo)` (siempre derivado).
2. IDs de evento y de pendiente únicos.
3. Ningún ciclo `abierto` con el equipo `operativo` ni en `baja`.
4. MP con causal determinista (C2/C3/FS/NU/Baja) ⇒ estado coherente.
5. Pendiente `cerrado` ⇒ tiene `fechaCierre`; reabierto ⇒ se limpia.
6. Una sola MP vigente por equipo y mes.
7. Anular un evento ⇒ revierte **todos** sus efectos (R, estado, ciclo, pendientes automáticos).

`engine.validarInvariantes()` comprueba 1, 2, 3, 5 y 6 sobre el estado completo; 4 y 7 se
preservan por construcción y se verifican en la batería de pruebas.

## Adjuntos por equipo (archivos en Drive)

Desde la ficha del equipo se pueden **adjuntar, abrir y eliminar archivos**. Funciona en dos modos
automáticos (`src/backend-client.js`):

- **Drive** — si la app se sirve dentro de Apps Script (`google.script.run`), sube/lista/elimina
  vía `apiSubirArchivo` / `apiArchivosDe` / `apiEliminarArchivo` (§9). El motor sólo guarda los
  **metadatos** (`{ id, name, url, fecha, size }`).
- **Local (offline)** — sin backend, el archivo viaja **embebido** (data-URL) dentro del estado,
  así sigue disponible al abrir el `sigem.html` sin conexión. Se avisa si supera ~2 MB.

## Backend opcional (Google Apps Script)

`backend/` implementa el contrato de §9 (estado oculto comprimido en `_SIGEM_DATA`, metadatos en
`_SIGEM_META`, hojas legibles, archivos en Drive y token compartido). Es **opcional**: la app
funciona por completo offline. Ver [`backend/README.md`](backend/README.md) para el despliegue.

## Entregables (§14)

| # | Entregable | Ubicación |
|---|---|---|
| 1 | Motor de negocio (sin DOM) | `src/engine.js`, `src/constants.js`, `src/util.js` |
| 2 | Persistencia local + backend | `src/engine.js` (save/load), `src/lzstring.js`, `backend/` |
| 3 | Build de un único archivo | `build/build.js` → `dist/sigem.html` |
| 4 | Batería de pruebas | `test/` (37 pruebas, 0 errores) |
| 5 | Interfaz de usuario (libre) | `src/ui.js`, `index.html` |
| — | `pseudocodigo.md`, `seed-data.js`, maestro | `docs/`, `src/`, `ejemplos/` |

Licencia MIT.
