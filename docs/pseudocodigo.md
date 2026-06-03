# SIGEM · Pseudocódigo de las reglas de negocio (función por función)

> Entregable nombrado en §0 de la especificación: «`pseudocodigo.md` — las reglas de
> negocio completas, función por función». Este documento describe la lógica **tal como
> está implementada** en el motor (`src/engine.js`), apoyándose en los catálogos de
> `src/constants.js` y las utilidades de `src/util.js`. La fuente de verdad es el código;
> el pseudocódigo lo refleja con los mismos nombres de función y las mismas decisiones.

## Cómo leer este documento

- Cada sección documenta **una función** del motor con su nombre real. El pseudocódigo va
  en bloques ```text``` y es deliberadamente cercano al código (mismos nombres de
  variables y mismas ramas de decisión).
- El **principio rector** (§2 «Determinismo») es: el `estado` del equipo y la carta gantt
  (`registro`) **nunca se escriben a mano**; se **recalculan** desde los eventos vigentes.
  Lo único imperativo son: los **pendientes** (ciclo de vida y seguimientos propios), los
  **campos manuales** del ciclo correctivo y la **programación** `prog` del equipo.
- Convenciones de nombres usadas abajo:
  - `E` = `ESTADOS` (enum de estado del equipo: `desconocido`, `operativo`,
    `no_operativo`, `en_servicio_tecnico`, `baja`).
  - `T` = `TIPOS_EVENTO` (etiquetas exactas: `Solicitud de trabajo`, `Visita técnica`,
    `Orden de Compra`, `Envío a servicio técnico`, `Recepción`, `Reparación`,
    `Mantención preventiva`).
  - `EP` = `ESTADO_PENDIENTE` (`no_iniciado`, `en_proceso`, `cerrado`).
  - `EC` = `ESTADO_CICLO` (`abierto`, `cerrado`, `anulado`).
- Un evento es **vigente** cuando `anulado == false`. Casi todo el cálculo opera sobre
  «eventos vigentes del equipo» ordenados cronológicamente por `(fecha, ts)` mediante
  `U.cmpFechaTs` (la `fecha` rompe el empate primero; el `ts` de creación después).
- Las referencias **(§12·N)** apuntan a los criterios de aceptación (casos 1–32) para que
  un lector mapee cada regla con su prueba.
- Tras cualquier mutación relevante, las operaciones llaman a `commit()` (incrementa la
  revisión, hace autosave si está activado y notifica a la UI por `onChange`). No se
  repite en cada bloque salvo cuando es relevante.

## Tabla de contenidos

1. [Catálogos y mapeos clave (constants.js)](#1-catálogos-y-mapeos-clave-constantsjs)
2. [Helpers de búsqueda y utilidades](#2-helpers-de-búsqueda-y-utilidades)
3. [Núcleo de derivación determinista](#3-núcleo-de-derivación-determinista)
   - [estadoDeclaradoPorEvento](#estadodeclaradoporevento)
   - [cierraCiclo](#cierraciclo)
   - [inferirDeGantt](#inferirdegantt)
   - [computeEstado](#computeestado)
   - [recalcEstadoEquipo](#recalcestadoequipo)
   - [recalcGantt](#recalcgantt)
   - [reconciliarCiclos](#reconciliarciclos)
   - [recompute (orquestador + invariante 3)](#recompute-orquestador--invariante-3)
4. [Efectos de eventos (§6.2)](#4-efectos-de-eventos-62)
   - [crearPendienteReprogramacion / crearPendienteLocalizar](#crearpendientereprogramacion--crearpendientelocalizar)
   - [ejecutarBaja (§6.6)](#ejecutarbaja-66)
   - [aplicarEfectosPendientesMP](#aplicarefectospendientesmp)
   - [revertirPendientesAuto](#revertirpendientesauto)
   - [aplicarEfectosEvento](#aplicarefectosevento)
5. [Operaciones de MP (§7)](#5-operaciones-de-mp-7)
   - [registrar_MP](#registrar_mp)
   - [corregir_MP](#corregir_mp)
   - [registrar_MP_masiva](#registrar_mp_masiva)
   - [consolidar_MP_duplicadas](#consolidar_mp_duplicadas)
6. [Eventos genéricos (§7)](#6-eventos-genéricos-7)
   - [crear_evento](#crear_evento)
   - [oficializar_evento](#oficializar_evento)
   - [editar_evento](#editar_evento)
   - [anular_evento (§6.5)](#anular_evento-65)
7. [Pendientes y tareas (§7)](#7-pendientes-y-tareas-7)
8. [Operaciones de equipo (§7)](#8-operaciones-de-equipo-7)
9. [Conciliación con el maestro (§8)](#9-conciliación-con-el-maestro-8)
10. [Persistencia: save / load / migrar (§9)](#10-persistencia-save--load--migrar-9)
11. [Invariantes (§10) y validarInvariantes](#11-invariantes-10-y-validarinvariantes)

---

## 1. Catálogos y mapeos clave (constants.js)

Estos mapeos rigen toda la derivación. Se citan literalmente porque las decisiones del
motor dependen de ellos.

```text
RESULTADOS_MP = { Si, C1, C2, C3, C4, C5, C6, C7, C8, FS, NU, Baja, No }

CAUSALES (solo C1..C8) → { desc, reprog30 }
  reprog30 = SÍ  para  C1, C5, C6, C7, C8   (pendiente de reprogramación con plazo +30 días)
  reprog30 = NO  para  C2, C3, C4           (pendiente de reprogramación SIN plazo)

MAPA_CAUSAL_ESTADO (resultado MP → estado del equipo; ausente = no cambia el estado):
  C2   → en_servicio_tecnico
  C3   → no_operativo
  FS   → no_operativo
  NU   → no_operativo
  Baja → baja
  (C1, C4, C5, C6, C7, C8 y "No" NO aparecen ⇒ no declaran estado)
  ("Si" se trata aparte: operativo, salvo indicación "no operativo")

ESTADO_EVENTO_A_ENUM (texto del campo evento.estado → enum del equipo):
  "operativo"             → operativo
  "no operativo"          → no_operativo
  "en servicio técnico"   → en_servicio_tecnico  (también "en servicio tecnico")
  "baja"                  → baja

CODIGOS_PROG (cuentan como "programado"): X, R, RA, PM
ORIGEN_PENDIENTE: MANUAL = "manual" ; AUTO = "auto_mp_causal"
```

Nota sutil pero importante: **`CAUSALES`** abarca C1–C8 (todas crean pendiente de
reprogramación), mientras que **`MAPA_CAUSAL_ESTADO`** solo abarca el subconjunto que
declara estado (C2, C3, FS, NU, Baja). Por eso C1 y C4–C8 crean pendiente pero **no**
cambian el estado.

---

## 2. Helpers de búsqueda y utilidades

```text
getEquipo(inv)         → equipo con ese inv, o null
getEvento(id)          → evento con ese id, o null
getPendiente(id)       → pendiente con ese id, o null
getTarea(id) / getConflicto(id) → análogos

eventosDe(inv)             → todos los eventos de un equipo (incluye anulados)
eventosVigentesDe(inv)     → eventos del equipo con anulado == false
mpVigenteEnMes(inv, mes):
    filtra MP vigentes del equipo cuyo mesCode(fecha) == mes
    ordena por (fecha, ts)
    devuelve la ÚLTIMA (la más reciente) o null   // garante del invariante 6

resolveEvento(ref) / resolvePendiente(ref):
    aceptan un id o un objeto {id}; devuelven la entidad viva del estado
    (o el propio objeto si no se encuentra)

ejecutorValido(nombre):
    si nombre vacío → true (ejecutor es opcional)
    si no → true solo si está en state.ejecutores (lista cerrada)

nextId(kind)   → incrementa state.counters[kind] y lo devuelve
audit(...)     → registra un cambio { entidad, idEnt, campo, antes, despues, usuario, ts }
```

Utilidades de fecha (`util.js`) usadas por el motor: `mesCode(fecha)` (Ene..Dic),
`mesIndex(fecha)` (0..11), `nextMesCode(mes)` (con vuelta Dic→Ene), `addDays(fecha, n)`,
`cmpFechaTs(a,b)` (orden cronológico estable), `norm/normOrNull` (normalización a texto).

---

## 3. Núcleo de derivación determinista

### estadoDeclaradoPorEvento

Devuelve el **estado del equipo que declara un evento vigente**, o `null` si el evento no
declara estado. Es el ladrillo base de `computeEstado`.

```text
estadoDeclaradoPorEvento(ev):
    si ev.anulado → return null

    si ev.tipo == MP:
        r = ev.resultado
        si r == "Si":
            en = ESTADO_EVENTO_A_ENUM[lower(trim(ev.estado))]   // si trae estado textual
            return (en == no_operativo) ? no_operativo : operativo   // (§12·1, §12·2)
        return MAPA_CAUSAL_ESTADO[r] || null
            // C2→en_st, C3/FS/NU→no_op, Baja→baja ; C1,C4..C8,"No" → null

    si ev.tipo == "Solicitud de trabajo" → return no_operativo      // (§12·11)
    si ev.tipo == "Envío a servicio técnico" → return en_servicio_tecnico   // (§12·13)

    // resto de tipos (Reparación, Recepción, Visita, OC): por su campo estado textual
    si ev.estado:
        en = ESTADO_EVENTO_A_ENUM[lower(trim(ev.estado))]
        si en → return en
    return null
```

### cierraCiclo

Indica si un evento **cierra** un ciclo correctivo: ha de ser `Reparación`, `Recepción` o
`Visita técnica` con `tipoVisita == "correctiva"`, **y** dejar el equipo `operativo` (según
su campo `estado` textual). (§12·12, §12·14)

```text
cierraCiclo(ev):
    esCierre = (ev.tipo == Reparación) o (ev.tipo == Recepción)
               o (ev.tipo == Visita técnica  y  ev.tipoVisita == "correctiva")
    si no esCierre → return false
    en = ESTADO_EVENTO_A_ENUM[lower(trim(ev.estado))]
    return (en == operativo)
```

### inferirDeGantt

Si ningún evento declara estado, se intenta inferir desde la carta gantt: se recorre
**de Dic a Ene** y se toma el primer mes con `R` (resultado) que mapee a un estado.

```text
inferirDeGantt(eq):
    si no eq.registro → return null
    para m de Dic..Ene (índice 11..0):
        cell = eq.registro[m]
        si cell y cell.R:
            en = (cell.R == "Si") ? operativo : (MAPA_CAUSAL_ESTADO[cell.R] || null)
            si en → return { estado: en, desde: null }
    return null
```

### computeEstado

Calcula (sin mutar) el estado del equipo. Implementa la **prioridad de §6.1**:
**baja → último evento que declara estado → inferencia de gantt → operativo**.

```text
computeEstado(inv):
    eq = getEquipo(inv); si no eq → return { estado: desconocido, desde: null }
    evs = eventosVigentesDe(inv) ordenados por (fecha, ts)

    // 1) La BAJA tiene prioridad sobre todo (primer evento que declare baja).  (§12·9)
    para cada ev en evs:
        si estadoDeclaradoPorEvento(ev) == baja → return { estado: baja, desde: ev.fecha }

    // 2) ÚLTIMO evento (cronológico) que declara estado.
    estado = null; desde = null
    para cada ev en evs (en orden):
        en = estadoDeclaradoPorEvento(ev)
        si en → { estado = en; desde = ev.fecha }    // el último gana

    // 3) Si nadie declaró, inferir de la carta gantt.
    si estado == null:
        inf = inferirDeGantt(eq); si inf → { estado = inf.estado; desde = inf.desde }

    // 4) Por defecto, OPERATIVO.
    si estado == null → estado = operativo
    return { estado, desde }
```

### recalcEstadoEquipo

Escribe en el equipo el estado calculado por `computeEstado` y normaliza el subestado.

```text
recalcEstadoEquipo(inv):
    eq = getEquipo(inv); si no eq → return null
    r = computeEstado(inv)
    eq.estado = r.estado
    eq.estadoDesde = r.desde || eq.estadoDesde || null
    si eq.estado ∈ { operativo, baja } → eq.subestado = null   // estados sin subestado
    return eq.estado
```

### recalcGantt

Reconstruye `eq.registro[mes] = { P, R }` desde la **programación** `eq.prog` (P) y los
**eventos MP vigentes** (R). Además, una causal C1–C8 marca **`R` (reprogramado)** como `P`
del **mes siguiente** si ese mes no tiene ya programación. (§12·3 «marca R mes siguiente»)

```text
recalcGantt(eq):
    reg = {}
    para cada m en MESES:
        reg[m] = { P: eq.prog[m] || null, R: null }

    mps = MP vigentes del equipo, ordenadas por (fecha, ts)
    para cada ev en mps:
        m = mesCode(ev.fecha)
        si no reg[m] → reg[m] = { P: null, R: null }
        reg[m].R = ev.resultado
        si reg[m].P vacío y eq.prog[m] → reg[m].P = eq.prog[m]
        si CAUSALES[ev.resultado] existe:          // resultado ∈ C1..C8
            next = nextMesCode(m)                   // Dic → Ene
            si reg[next] existe y reg[next].P vacío → reg[next].P = "R"
    eq.registro = reg
```

Como dos MP vigentes del mismo mes nunca coexisten (invariante 6), `reg[m].R` queda
determinado por la única MP vigente de ese mes.

### reconciliarCiclos

Reconstruye los **ciclos correctivos** del equipo a partir de sus eventos vigentes. Un
ciclo **abre** con `Solicitud de trabajo` y **cierra** con un evento que `cierraCiclo`.
Solo hay un ciclo «en curso» a la vez (las solicitudes extra se anexan al ciclo abierto).
(§13·A, §12·17, §12·18)

```text
reconciliarCiclos(inv):
    evs = eventosVigentesDe(inv) ordenados por (fecha, ts)
    segs = []; cur = null
    para cada ev en evs:
        si ev.tipo == Solicitud de trabajo:
            si cur == null → cur = { apertura: ev, cierre: null, eventos: [ev.id] }; segs.push(cur)
            si no → cur.eventos.push(ev.id)         // segunda solicitud se anexa al ciclo abierto
        si no:
            si cur → cur.eventos.push(ev.id)
            si cierraCiclo(ev) y cur y no cur.cierre → { cur.cierre = ev; cur = null }

    prev = ciclos existentes del equipo
    usados = {}; nuevos = []
    para cada s en segs:
        c = ciclo previo cuyo eventoApertura == s.apertura.id   // reusar si existe
        si no c:
            c = { id: nextId(ciclo), folio: s.apertura.folio, inv,
                  ingenieroAsignado: null, descripcionInicial: s.apertura.obs, motivoCierre: null }
        usados[c.id] = true
        c.eventoApertura = s.apertura.id ; c.fechaApertura = s.apertura.fecha
        c.eventos = copia(s.eventos)
        si s.cierre:
            c.estado = CERRADO ; c.fechaCierre = s.cierre.fecha ; c.eventoCierre = s.cierre.id
            si c.motivoCierre vacío → c.motivoCierre = s.cierre.obs o ("Cierre por " + s.cierre.tipo)
        si no:
            c.estado = ABIERTO ; c.fechaCierre = null ; c.eventoCierre = null
        nuevos.push(c)

    // Ciclos previos cuya apertura ya no es vigente (p. ej. se anuló la Solicitud) → ANULADO.
    para cada p en prev:
        si no usados[p.id] → { p.estado = ANULADO ; nuevos.push(p) }   // (§12·17)

    state.ciclos = (ciclos de otros equipos) + nuevos
```

Observaciones:
- Reabrir un cierre se logra anulando el evento de cierre: al no haber `cierre`, el ciclo se
  reconstruye `ABIERTO` y conserva su `id` y campos manuales (§12·18).
- Anular la solicitud de apertura deja el ciclo sin segmento → se marca `ANULADO` (§12·17).

### recompute (orquestador + invariante 3)

Punto único que **recalcula todo lo derivado** de un equipo y aplica el **invariante 3**.
El orden importa: primero gantt, luego ciclos, luego estado, luego la guardia de invariante.

```text
recompute(inv):
    eq = getEquipo(inv); si no eq → return
    recalcGantt(eq)
    reconciliarCiclos(inv)
    recalcEstadoEquipo(inv)

    // INVARIANTE 3: ningún ciclo ABIERTO con el equipo operativo o en baja.  (§12·32, §10·3)
    si eq.estado ∈ { operativo, baja }:
        para cada ciclo c del equipo con estado ABIERTO:
            c.estado = CERRADO
            c.fechaCierre = eq.estadoDesde || hoy()
            si c.motivoCierre vacío:
                c.motivoCierre = (eq.estado == baja) ? "Equipo dado de baja" : "Equipo operativo"

    // Subestado por defecto en servicio técnico.
    si eq.estado == en_servicio_tecnico y eq.subestado vacío → eq.subestado = "enviado"

recomputeAll():  para cada equipo → recompute(eq.inv)
```

---

## 4. Efectos de eventos (§6.2)

Los efectos «de una vez» (crear pendientes automáticos, ejecutar baja) se aplican **solo al
crear/corregir** el evento, no en cada `recompute`. Esto evita duplicar pendientes.

### crearPendienteReprogramacion / crearPendienteLocalizar

```text
crearPendienteReprogramacion(ev):    // se llama cuando ev.resultado ∈ C1..C8
    mes    = mesCode(ev.fecha)
    causal = ev.resultado
    prox   = CAUSALES[causal].reprog30 ? addDays(ev.fecha, 30) : null   // +30 solo si reprog30
    p = nuevoPendiente({
          inv: ev.inv, tipo: "reprogramacion",
          desc: "Reprogramar MP de <mes> — causal <causal>: <descripción>",
          ejecutor: ev.ejecutor, proxRecord: prox,
          eventoOrigen: ev.id, origen: AUTO ("auto_mp_causal") })
    state.pendientes.push(p)

crearPendienteLocalizar(ev):         // se llama cuando ev.resultado == "NU"
    p = nuevoPendiente({
          inv: ev.inv, tipo: "gestion_general",
          desc: "Localizar equipo (MP no ubicada — NU)",
          ejecutor: ev.ejecutor, eventoOrigen: ev.id, origen: AUTO })
    state.pendientes.push(p)
```

Resumen de plazos: `proxRecord = fecha + 30` para **C1, C5, C6, C7, C8** (§12·5, §12·6);
`proxRecord = null` para **C2, C3, C4** (§12·3, §12·4).

### ejecutarBaja (§6.6)

Efecto de una MP con resultado `Baja` (y de `dar_de_baja`). Cierra ciclos abiertos y
pendientes, y limpia la programación de los meses **posteriores** a la baja. (§12·25)

```text
ejecutarBaja(eq, ev, motivo):
    // 1) cerrar ciclos abiertos del equipo
    para cada ciclo c del equipo con estado ABIERTO:
        c.estado = CERRADO ; c.fechaCierre = ev.fecha
        c.motivoCierre = motivo || "Equipo dado de baja"
    // 2) cerrar pendientes vivos del equipo (no anulados y no ya cerrados)
    para cada pendiente p del equipo con (no anulado y estado != cerrado):
        p.estado = cerrado ; p.fechaCierre = ev.fecha
        p.seguimientos.push({ autor: "sistema", fecha: ev.fecha, texto: "Cerrado por baja del equipo" })
    // 3) limpiar programación de los meses POSTERIORES al mes de la baja
    mi = mesIndex(ev.fecha)
    para i de (mi+1)..11:  borrar eq.prog[MESES[i]]
```

### aplicarEfectosPendientesMP

Despacha el efecto según el resultado de la MP.

```text
aplicarEfectosPendientesMP(ev):
    eq = getEquipo(ev.inv); r = ev.resultado
    si CAUSALES[r] existe   → crearPendienteReprogramacion(ev)   // C1..C8  (§12·3..6)
    si no si r == "NU"      → crearPendienteLocalizar(ev)        // (§12·7)
    si no si r == "Baja"    → ejecutarBaja(eq, ev, ev.obs || "MP Baja")   // (§12·9)
    // "Si", "FS", "No" no generan pendientes
```

### revertirPendientesAuto

Anula los pendientes **automáticos** (`origen == AUTO`) generados por un evento concreto.
Se usa al corregir, anular o consolidar una MP. (§12·19, §12·20)

```text
revertirPendientesAuto(ev):
    revertidos = []
    para cada pendiente p con (p.eventoOrigen == ev.id  y  p.origen == AUTO  y  no p.anulado):
        p.anulado = true ; revertidos.push(p.id)
    return revertidos
```

### aplicarEfectosEvento

Punto de entrada único tras crear un evento: aplica efectos de MP (si aplica) y recalcula
lo derivado. Que sea único garantiza que los pendientes automáticos no se dupliquen.

```text
aplicarEfectosEvento(ev):
    eq = getEquipo(ev.inv); si no eq → return
    si ev.tipo == MP → aplicarEfectosPendientesMP(ev)
    recompute(ev.inv)      // gantt + ciclos + estado + invariante 3
```

---

## 5. Operaciones de MP (§7)

### registrar_MP

Crea (o, si ya hay MP del mes, **actualiza**) una mantención preventiva. (§12·1, §12·21)

```text
registrar_MP(args):
    eq = getEquipo(args.inv); si no eq → { ok:false, error:"Equipo no existe" }
    si args.ejecutor y no ejecutorValido(args.ejecutor) → { ok:false, error:"Ejecutor no válido: ..." }
    si args.resultado ∉ RESULTADOS_MP → { ok:false, error:"Resultado MP no válido: ..." }
    fecha = args.fecha || hoy()
    mes   = mesCode(fecha)
    si eq.prog[mes] vacío → notify("warn", "El mes <mes> no tiene programación para <inv>")

    // ANTIDUPLICADO (§6.4 / §12·21): si ya hay MP vigente ese mes, se ACTUALIZA vía corregir_MP.
    existente = mpVigenteEnMes(inv, mes)
    si existente:
        return corregir_MP({ evento: existente, resultado, fecha, ejecutor, obs, estadoSi })

    ev = nuevoEvento({ inv, tipo: MP, fecha, resultado: args.resultado,
                       ejecutor, obs,
                       estado: estadoEventoFromResultado(args.resultado, args.estadoSi),
                       oficial: args.oficial || "No", origen: args.origen })
    state.eventos.push(ev)
    aplicarEfectosEvento(ev)             // pendientes/baja + recompute
    setAsignacionMP(fecha, inv, ejecutor)   // responsable de la MP del mes (asignacionesMP[AAAA-MM][inv])
    si args.ejecutor → state.prefs.ultimoEjecutor = args.ejecutor
    state.prefs.ultimoResultadoMP = args.resultado
    commit()
    return { ok:true, evento: ev }
```

Auxiliar `estadoEventoFromResultado(resultado, estadoSi)`: si `resultado == "Si"` devuelve
`"no operativo"` cuando `estadoSi ∈ {"no operativo","no_operativo", false}`, si no
`"operativo"`; para cualquier otro resultado devuelve `null` (el estado lo decide la causal).

### corregir_MP

Corrige una MP existente **sin duplicar**: revierte los pendientes automáticos previos,
aplica los nuevos valores, regenera efectos y recalcula. Caso típico: C6→C3. (§12·20, §13·B)

```text
corregir_MP(args):
    ev = resolveEvento(args.evento); si no ev → { ok:false, error:"Evento no existe" }
    si ev.tipo != MP → { ok:false, error:"No es una MP" }
    si args.ejecutor y no ejecutorValido(args.ejecutor) → { ok:false, error:"Ejecutor no válido" }

    revertirPendientesAuto(ev)           // anula el pendiente auto anterior (p. ej. el de C6)
    si args.resultado definido → ev.resultado = args.resultado
    si args.fecha     definido → ev.fecha     = args.fecha
    si args.ejecutor  definido → ev.ejecutor  = args.ejecutor
    si args.obs       definido → ev.obs       = args.obs
    ev.estado = estadoEventoFromResultado(ev.resultado, args.estadoSi)

    aplicarEfectosPendientesMP(ev)       // crea el pendiente nuevo (p. ej. el de C3)
    setAsignacionMP(ev.fecha, ev.inv, ev.ejecutor)
    recompute(ev.inv)                    // re-deriva gantt/ciclos/estado → equipo no_operativo si C3
    commit()
    return { ok:true, evento: ev }       // sigue siendo UN solo evento del mes
```

### registrar_MP_masiva

Registra la misma MP para varios inventarios, **omitiendo** los que ya tienen MP ese mes.

```text
registrar_MP_masiva(args):
    creados = []; omitidos = []
    para cada inv en args.invs:
        mes = mesCode(args.fecha || hoy())
        si mpVigenteEnMes(inv, mes) → omitidos.push(inv); continuar
        r = registrar_MP({ inv, fecha, resultado, ejecutor, obs })
        si r.ok → creados.push(r.evento)  si no → omitidos.push(inv)
    return { creados, omitidos }
```

### consolidar_MP_duplicadas

Restaura el invariante 6 si por datos heredados hay >1 MP vigente por equipo/mes: conserva
la más reciente y anula las demás. (§12·22)

```text
consolidar_MP_duplicadas():
    grupos = agrupar MP vigentes por clave (inv + "|" + mesCode(fecha))
    anuladas = 0; invsAfectados = {}
    para cada grupo:
        si tamaño <= 1 → continuar
        ordenar por (fecha, ts)              // la última se conserva
        para cada evento salvo el último:
            ev.anulado = true
            ev.motivoAnulacion = "Consolidación de MP duplicadas"; ev.fechaAnulacion = hoy()
            revertirPendientesAuto(ev); anuladas++; invsAfectados[ev.inv] = true
    para cada inv en invsAfectados → recompute(inv)
    commit()
    return anuladas
```

---

## 6. Eventos genéricos (§7)

### crear_evento

Crea un evento de cualquier tipo. Delega MP a `registrar_MP` (para heredar el
antiduplicado) y exige confirmación si hay una segunda solicitud con ciclo abierto. (§12·15)

```text
crear_evento(data):
    eq = getEquipo(data.inv); si no eq → { ok:false, error:"Equipo no existe" }
    si data.tipo ∉ TIPOS_EVENTO_LIST → { ok:false, error:"Tipo de evento no válido" }

    si data.tipo == MP:
        return registrar_MP({ inv, fecha, resultado, ejecutor, obs, estadoSi, oficial, origen })

    // Segunda Solicitud con ciclo abierto → pedir confirmación (§12·15).
    si data.tipo == Solicitud de trabajo:
        abierto = primer ciclo del equipo con estado ABIERTO
        si abierto:
            ok = confirmFn("Ya existe un ciclo correctivo abierto para <inv>. ¿Registrar otra solicitud?")
            si no ok → { ok:false, cancelado:true }

    ev = nuevoEvento(data)
    state.eventos.push(ev)
    aplicarEfectosEvento(ev)     // p. ej. Solicitud → abre ciclo y no_operativo; Envío → en_st
    commit()
    return { ok:true, evento: ev }
```

Un evento **nace `oficial = "No"`** (borrador). (§12·16)

### oficializar_evento

```text
oficializar_evento(ref):
    ev = resolveEvento(ref); si no ev → { ok:false }
    audit("evento", ev.id, "oficial", ev.oficial, "Sí")
    ev.oficial = "Sí"          // (§12·16)
    commit(); return { ok:true, evento: ev }
```

### editar_evento

Edita campos informativos. **No toca** `estado`, `resultado`, `tipo`, `inv`, `id`, `anulado`
ni `ts` (campos que romperían la derivación). (§7)

```text
editar_evento(args):
    ev = resolveEvento(args.evento); si no ev → { ok:false }
    prohibidos = { estado, resultado, tipo, inv, id, anulado, ts }
    para cada k en args.cambios:
        si prohibidos[k] → saltar
        audit("evento", ev.id, k, ev[k], cambios[k])
        ev[k] = cambios[k]
    commit(); return { ok:true, evento: ev }
```

### anular_evento (§6.5)

**Reversión total**: marca el evento anulado, anula sus pendientes automáticos y
`recompute` limpia la `R` del mes, recalcula el estado y reabre/anula el ciclo según
corresponda. (§12·17, §12·18, §12·19, §10·7)

```text
anular_evento(args):
    ev = resolveEvento(args.evento); si no ev → { ok:false }
    si ev.anulado → { ok:true, revertidos: [] }       // idempotente
    ev.anulado = true ; ev.motivoAnulacion = args.motivo ; ev.fechaAnulacion = hoy()

    pends = revertirPendientesAuto(ev)                 // anula pendientes auto del evento
    revertidos = pends como { tipo:"pendiente", id }
    recompute(ev.inv)                                  // limpia R, recalcula estado, reabre/anula ciclos
    revertidos.push({ tipo:"evento", id: ev.id })
    commit(); return { ok:true, revertidos }
```

Como `recalcGantt` solo mira MP **vigentes** y `computeEstado`/`reconciliarCiclos` solo
miran eventos **vigentes**, anular un evento revierte automáticamente su `R`, su estado y su
efecto sobre el ciclo, cumpliendo el invariante 7 sin lógica adicional ad-hoc.

---

## 7. Pendientes y tareas (§7)

```text
crear_pendiente(data):
    si no getEquipo(data.inv) → { ok:false, error:"Equipo no existe" }
    si no data.desc → { ok:false, error:"Descripción obligatoria" }
    si data.tipo y data.tipo ∉ TIPO_PENDIENTE → { ok:false, error:"Tipo de pendiente no válido" }
    p = nuevoPendiente({ inv, tipo: data.tipo || "gestion_general", desc, ejecutor,
                         estado, proxRecord, origen: MANUAL })
    state.pendientes.push(p); commit(); return { ok:true, pendiente: p }

actualizar_pendiente(args):
    p = resolvePendiente(args.pendiente); si no p → { ok:false }
    para cada k en args.cambios:
        si k ∈ {id, inv} → saltar
        si k == "estado" → setEstadoPendiente(p, cambios.estado)   // respeta invariante 5
        si no → p[k] = cambios[k]
    commit(); return { ok:true, pendiente: p }

setEstadoPendiente(p, estado):           // guarda del INVARIANTE 5
    si estado == cerrado:
        p.estado = cerrado
        si p.fechaCierre vacío → p.fechaCierre = hoy()
    si no:                               // reabrir limpia el cierre
        p.estado = estado ; p.fechaCierre = null

cerrar_pendiente(ref):  setEstadoPendiente(p, cerrado)        // (§12·23)
reabrir_pendiente(ref): setEstadoPendiente(p, en_proceso)     // (§12·23) → fechaCierre = null
anular_pendiente(ref):  p.anulado = true
```

Tareas (subtareas de un pendiente):

```text
agregar_tarea(args):
    p = resolvePendiente(args.pendiente); si no p → { ok:false }
    t = { id: nextId(tarea), pendId: p.id, inv: p.inv, equipo: <nombre>,
          desc: args.desc, estado: ABIERTO, fechaCierre: null }
    state.tareas.push(t); p.tareas.push(t.id)
    commit(); return { ok:true, tarea: t, todasCerradas: false }

toggle_tarea(ref):                        // alterna abierto/cerrado
    t = getTarea(ref)
    si t.estado == ABIERTO → { t.estado = CERRADO; t.fechaCierre = hoy() }
    si no                  → { t.estado = ABIERTO; t.fechaCierre = null }
    p = getPendiente(t.pendId)
    todas = (p tiene tareas)  y  (no quedan tareas ABIERTAS de p)    // (§12·24)
    commit(); return { ok:true, tarea: t, todasCerradas: todas, pendiente: p }
```

`todasCerradas == true` (cuando un pendiente tiene tareas y todas quedan cerradas) es la
señal para que la UI ofrezca cerrar el pendiente; el motor **no** lo cierra solo.

Seguimientos y gestión:

```text
agregar_seguimiento(args):
    p = resolvePendiente(args.pendiente); si no p → { ok:false }
    p.seguimientos.push({ autor: args.autor || "sistema", fecha: args.fecha || hoy(), texto: args.texto })
    si args.proxRecord definido → p.proxRecord = args.proxRecord     // fija próximo recordatorio
    si p.estado == no_iniciado → p.estado = en_proceso               // avanza el ciclo de vida
    commit(); return { ok:true, pendiente: p }

registrar_gestion_equipo(args):
    si no getEquipo(args.inv) → { ok:false, error:"Equipo no existe" }
    si args.pendiente → p = resolvePendiente(args.pendiente)
    si no → p = crear_pendiente({ inv, tipo: args.tipo || "gestion_general",
                                  desc: args.desc || args.texto || "Gestión", ejecutor }).pendiente
    return agregar_seguimiento({ pendiente: p, texto: args.texto, autor: args.autor, proxRecord })
```

---

## 8. Operaciones de equipo (§7)

```text
asignar_encargado(args):
    eq = getEquipo(args.inv); si no eq → { ok:false }
    audit("equipo", eq.inv, "encargado", eq.encargado, args.encargado)
    eq.encargado = args.encargado || null; commit(); return { ok:true, equipo: eq }

agregar_nota_equipo(args):
    eq = getEquipo(args.inv); si no eq → { ok:false }
    eq.notas.push({ fecha: args.fecha || hoy(), texto: args.texto, autor: args.autor || "sistema" })
    commit(); return { ok:true, equipo: eq }

dar_de_baja(args):    // §6.6 — se implementa como una MP "Baja" oficial
    eq = getEquipo(args.inv); si no eq → { ok:false, error:"Equipo no existe" }
    r = registrar_MP({ inv, fecha: args.fecha || hoy(), resultado: "Baja",
                       ejecutor, obs: args.motivo || "Baja", oficial: "Sí" })
    si r.ok y r.evento → { r.evento.oficial = "Sí"; commit() }
    return { ok:true, evento: r.evento }     // ejecutarBaja corre como efecto de la MP (§12·25)

alta_equipo(data):
    si no data.inv → { ok:false, error:"inv obligatorio" }
    si getEquipo(data.inv) → { ok:false, error:"Equipo ya existe" }
    eq = normalizarEquipo(data); si no eq.id → eq.id = nextId(equipo)
    state.equipos.push(eq)
    recompute(eq.inv)            // deriva estado inicial (típicamente operativo) y carta gantt
    commit(); return { ok:true, equipo: eq }
```

Contactos (CRUD simple, sin reglas de derivación): `agregar_contacto`,
`actualizar_contacto` (no permite cambiar `id`), `eliminar_contacto` (filtra por `id`).

---

## 9. Conciliación con el maestro (§8)

### parsear_maestro / interpretarMaestro

`parsear_maestro(file)` usa `ENV.xlsx.parse` y delega en `interpretarMaestro(wb)`.

```text
interpretarMaestro(wb):
    detecta hoja PMP_AAAA       (regex /^PMP[_-](\d{4})$/i)        → pmpName, year
    detecta hoja Registro_MP-AAAA (regex /^Registro[_-]?MP[_-](\d{4})$/i) → regName, year
    parsed = { ok:true, year, equipos:{}, pmp:{}, registro:{} }

    si hay PMP:
        localiza columnas por encabezado: N° Inventario, Equipo, Servicio, y meses Ene..Dic
        para cada fila:
            inv = norm(celda inventario); si vacío → saltar
            parsed.equipos[inv].equipo/servicio  (normalizados)
            parsed.pmp[inv][mes] = código de cada columna de mes

    si hay Registro_MP:
        localiza N° Inventario y Equipo; tras ellos vienen 12 pares P/R en orden
        para cada fila:
            inv = norm(celda inventario); si vacío → saltar
            para mi de 0..11:  parsed.registro[inv][MESES[mi]] = { P: col, R: col+1 }
    return parsed
```

`headerIndex(head, nombres)` localiza una columna por nombre (insensible a mayúsculas y a
espacios colapsados).

### comparar_maestro

Compara el maestro con el programa. **Auto-completa** lo que puede, **oficializa/crea**
eventos sintéticos y deja **conflictos** para lo divergente. Registra una `importacion`.

```text
comparar_maestro(parsed):
    si no parsed.ok → { ok:false, error:"maestro no válido" }
    imp = { id: nextId(importacion), year, fecha: hoy(), ts }; state.importaciones.push(imp)
    res = { ok:true, importacionId: imp.id, conflictos: [], aplicados: [] }
    enPrograma = índice {inv → equipo} del programa actual

    // 1) equipo_nuevo: en maestro y NO en programa.  (§12·29)
    para cada inv en parsed.equipos sin equipo en programa:
        crear conflicto { tipo: equipo_nuevo, inv, equipo, hoja:"PMP",
                          datosMaestro: datosMaestroDe(parsed, inv) }

    // 2) equipo_faltante: en programa y NO en maestro, salvo si está en baja.  (§12·30)
    para cada eq del programa:
        si eq.estado == baja → saltar
        si parsed.equipos[eq.inv] ausente → crear conflicto { tipo: equipo_faltante, inv, equipo }

    // 3) celda a celda para los equipos presentes en ambos.
    para cada inv presente en ambos → compararCeldas(parsed, inv, imp, res)
    commit(); return res
```

### compararCeldas

```text
compararCeldas(parsed, inv, imp, res):
    eq = getEquipo(inv)

    // --- Programación (P), desde la hoja PMP ---
    para cada mes con valor mv en parsed.pmp[inv]:
        pv = eq.prog[mes] || null
        si pv vacío:
            eq.prog[mes] = mv                              // AUTO-COMPLETAR (sin conflicto)  (§12·26)
            res.aplicados += { inv, mes, campo:"P", accion:"auto_completar", valor: mv }
        si no si pv != mv:
            crear conflicto { tipo: mp_diferencia, hoja:"PMP", mes, campo:"P",
                              valorPrograma: pv, valorMaestro: mv }

    // --- Resultados (R), desde la hoja Registro_MP ---
    para cada mes con valor rv = registro[mes].R:
        si rv ∉ RESULTADOS_MP → saltar                    // valor de R no reconocido
        mp = mpVigenteEnMes(inv, mes)
        si no mp:
            crearMPSintetica(inv, mes, rv, year, "conciliacion_auto")   // CREAR SINTÉTICO  (§12·27, §13·C)
            res.aplicados += { inv, mes, campo:"R", accion:"crear_sintetico", valor: rv }
        si no si mp.resultado == rv:
            si mp.oficial != "Sí" → oficializar_evento(mp)             // OFICIALIZAR borrador coincidente
            res.aplicados += { ..., accion:"oficializar" }
        si no:
            crear conflicto { tipo: mp_diferencia, hoja:"Registro", mes, campo:"R",
                              valorPrograma: mp.resultado, valorMaestro: rv }
```

`crearMPSintetica(inv, mes, resultado, year, origen)` crea una MP **oficial** con fecha
`AAAA-MM-15`, estado derivado de `estadoEventoFromResultado`, y aplica sus efectos.

### resolver_conflicto

Acción ∈ { `aceptar_maestro`, `manual`, `mantener_programa`, `posponer` }.

```text
resolver_conflicto(ref, accion):
    c = getConflicto(ref); si no c → { ok:false, error:"Conflicto no existe" }
    si accion == posponer → { c.estado = pospuesto; commit(); return { ok:true } }

    si c.tipo == equipo_nuevo:
        si accion == aceptar_maestro → altaDesdeMaestro(c); c.estado = resuelto_maestro; accionAplicada="alta"  (§12·29)
        si no → c.estado = resuelto_programa; accionAplicada = "ignorar"

    si no si c.tipo == equipo_faltante:
        si accion == aceptar_maestro:
            dar_de_baja({ inv, motivo:"Conciliación: ausente en maestro <year>" })   // (§12·30)
            c.estado = resuelto_maestro; accionAplicada = "baja"
        si no → c.estado = resuelto_programa; accionAplicada = "mantener"

    si no:  // mp_diferencia
        resolverMpDif(c, accion)
    commit(); return { ok:true, conflicto: c }
```

```text
resolverMpDif(c, accion):
    eq = getEquipo(c.inv)
    si accion == mantener_programa:
        // conserva la app; si una MP vigente coincide con el maestro, la oficializa
        si c.campo == "R":
            mp = mpVigenteEnMes(c.inv, c.mes)
            si mp y mp.resultado == c.valorMaestro y mp.oficial != "Sí" → oficializar_evento(mp)
        c.estado = resuelto_programa; accionAplicada = "mantener_programa"; return

    // aceptar_maestro | manual: escribe el valor del maestro
    si c.campo == "P":
        eq.prog[c.mes] = c.valorMaestro; recompute(c.inv)
    si no:  // R
        escribirRMaestro(c.inv, c.mes, c.valorMaestro, c.year)     // (§12·28)
    c.estado = (accion == manual) ? resuelto_manual : resuelto_maestro
    c.accionAplicada = accion
```

```text
escribirRMaestro(inv, mes, valor, year):     // (§12·28, §13·C)
    mp = mpVigenteEnMes(inv, mes)
    si mp y mp.resultado != valor:
        anular_evento({ evento: mp, motivo:"Conciliación: difiere del maestro" })   // ANULA la divergente
        mp = null
    si no mp → crearMPSintetica(inv, mes, valor, year, "conciliacion")              // CREA la coincidente
    si no si mp.oficial != "Sí" → oficializar_evento(mp)                            // u oficializa la existente

altaDesdeMaestro(c):                         // (§12·29)
    r = alta_equipo({ inv: c.inv, equipo, servicio, prog: clon(datosMaestro.prog) })
    si no r.ok → return r
    para cada mes con R válida en datosMaestro.registro → crearMPSintetica(inv, mes, R, year, "conciliacion")
    recompute(c.inv); return r
```

---

## 10. Persistencia: save / load / migrar (§9)

Formato local: JSON **comprimido** (LZString) con prefijo **`LZv1:`**. Si no hay
compresor, se guarda JSON plano.

```text
serializable():  proyección del estado a las colecciones persistibles
                 (version, equipos, eventos, ciclos, pendientes, tareas, asignacionesMP,
                  conflictos, contactos, importaciones, audit, ejecutores, counters, prefs)

save():
    json    = JSON.stringify(serializable())
    payload = compressor ? ("LZv1:" + compressor.compress(json)) : json
    state.prefs.updated = nowISO()
    intentar:
        storage.setItem(KEY_DATA, payload); storage.setItem(KEY_BACKUP, payload)
        return { ok:true, bytes: payload.length }
    si falla (almacenamiento lleno):
        podarConflictosResueltos()     // deja solo conflictos pendiente/pospuesto
        reintentar guardar solo KEY_DATA
        si ok → { ok:true, podado:true }   si no → { ok:false, error:"almacenamiento lleno" }

load():
    raw = storage.getItem(KEY_DATA); si no raw → { ok:false, vacio:true }
    si raw empieza con "LZv1:" → json = compressor.decompress(raw.slice(5))
    si no → json = raw
    si no json → { ok:false, error:"no se pudo descomprimir" }
    data = JSON.parse(json)   // si lanza → { ok:false, error:"JSON inválido" }
    state = migrar(data)
    recomputeAll()            // reconstruye ciclos, recalcula estados y carta gantt
    commit(); return { ok:true }

migrar(data):                 // no destructivo
    base = nuevoEstado()
    para cada clave de base ausente en data → data[clave] = base[clave]
    para cada contador de base ausente → completarlo
    data.version = SCHEMA_VERSION
    return data
```

`bootstrapDatos(seed)` arranca desde la semilla: normaliza equipos/eventos/pendientes/
tareas/contactos, ajusta `counters`, llama `asegurarIds()` y `recomputeAll()` (§11), y
`commit()`.

---

## 11. Invariantes (§10) y validarInvariantes

El motor preserva los invariantes **por construcción** (el estado y la carta gantt se
derivan; `recompute` aplica la guardia de ciclos; `mpVigenteEnMes` garante de unicidad por
mes; `setEstadoPendiente` cuida la coherencia cierre/fechaCierre). `validarInvariantes()`
los **verifica** y devuelve la lista de errores (vacía si todo es coherente). (§12·31, §12·32)

```text
validarInvariantes():
    errores = []
    // Inv1: estado siempre derivado.  (§12·31)
    para cada equipo: si eq.estado != computeEstado(eq.inv).estado → error "Inv1"
    // Inv2: IDs únicos de evento y de pendiente.
    errores += idsUnicos(eventos); errores += idsUnicos(pendientes)
    // Inv3: ningún ciclo ABIERTO con equipo operativo o en baja.  (§12·32)
    para cada ciclo ABIERTO: si equipo ∈ {operativo, baja} → error "Inv3"
    // Inv5: pendiente cerrado ⇒ fechaCierre; reabierto ⇒ sin fechaCierre.
    para cada pendiente no anulado:
        si cerrado y sin fechaCierre → error "Inv5"
        si no cerrado y con fechaCierre → error "Inv5"
    // Inv6: una sola MP vigente por equipo y mes.
    para cada MP vigente: si (inv|mes) ya visto → error "Inv6"
    return errores
```

Mapeo invariante → mecanismo que lo sostiene:

| Inv | Enunciado (§10) | Cómo lo preserva el código |
|---|---|---|
| 1 | `estado == recalcular_estado` | `recalcEstadoEquipo`/`computeEstado`; nunca se escribe el estado a mano |
| 2 | IDs de evento y pendiente únicos | `nextId(kind)` correlativo; `asegurarIds` al cargar |
| 3 | sin ciclo abierto en equipo operativo/baja | guardia final de `recompute`; `ejecutarBaja` |
| 4 | causal determinista ⇒ estado coherente | `MAPA_CAUSAL_ESTADO` aplicado en `estadoDeclaradoPorEvento` |
| 5 | cerrado ⇒ fechaCierre; reabierto ⇒ limpia | `setEstadoPendiente` |
| 6 | una sola MP vigente por equipo/mes | antiduplicado de `registrar_MP`; `consolidar_MP_duplicadas` |
| 7 | anular ⇒ revierte todos los efectos | `anular_evento` + `revertirPendientesAuto` + `recompute` (derivación sobre vigentes) |

---

### Apéndice · Mapa rápido caso de aceptación → función

| §12 | Caso | Función(es) clave |
|---|---|---|
| 1, 2 | MP `Si` (operativo / no operativo) | `estadoEventoFromResultado`, `estadoDeclaradoPorEvento` |
| 3 | MP `C2` (en_st + reprog + marca R) | `aplicarEfectosPendientesMP`, `crearPendienteReprogramacion`, `recalcGantt` |
| 4 | MP `C3` (no_op + reprog) | idem (reprog30 = NO) |
| 5, 6 | MP `C6`/`C1` (sin cambio + reprog hoy+30) | `crearPendienteReprogramacion` (reprog30 = SÍ) |
| 7 | MP `NU` (no_op + Localizar) | `crearPendienteLocalizar` |
| 8 | MP `FS` (no_op) | `MAPA_CAUSAL_ESTADO` |
| 9 | MP `Baja` (prioridad) | `computeEstado` paso 1, `ejecutarBaja` |
| 10 | MP `No` (sin cambios) | resultado fuera de `CAUSALES`/`MAPA_CAUSAL_ESTADO` |
| 11 | Solicitud (no_op + ciclo abierto) | `estadoDeclaradoPorEvento`, `reconciliarCiclos` |
| 12, 14 | Reparación/Recepción operativa (cierra) | `cierraCiclo`, `reconciliarCiclos` |
| 13 | Envío (en_st) | `estadoDeclaradoPorEvento` |
| 15 | 2ª Solicitud con ciclo abierto | `crear_evento` (confirmFn) |
| 16 | nace `No`; oficializar → `Sí` | `nuevoEvento`, `oficializar_evento` |
| 17 | anular Solicitud → ciclo anulado | `anular_evento`, `reconciliarCiclos` |
| 18 | anular cierre → ciclo reabierto | `anular_evento`, `reconciliarCiclos` |
| 19 | anular MP `C6` (pendiente anulado, R limpia) | `anular_evento`, `revertirPendientesAuto`, `recalcGantt` |
| 20 | corregir `C6→C3` (sin duplicar) | `corregir_MP` |
| 21 | MP en mes con MP → actualiza | `registrar_MP` (antiduplicado) |
| 22 | consolidar duplicadas | `consolidar_MP_duplicadas` |
| 23 | cerrar/reabrir pendiente | `setEstadoPendiente` |
| 24 | todas las subtareas cerradas | `toggle_tarea` |
| 25 | `dar_de_baja` | `dar_de_baja`, `ejecutarBaja` |
| 26 | auto-completar P | `compararCeldas` |
| 27 | crear evento sintético | `crearMPSintetica` |
| 28 | `aceptar_maestro` R distinta | `escribirRMaestro` |
| 29 | equipo_nuevo → alta | `altaDesdeMaestro` |
| 30 | equipo_faltante → baja | `resolver_conflicto` |
| 31, 32 | invariantes siempre | `validarInvariantes`, `recompute` |
