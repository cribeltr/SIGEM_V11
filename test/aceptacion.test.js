/**
 * Criterios de aceptación §12 — casos de prueba (entrada -> resultado).
 */
'use strict';
var H = require('./_harness.js');
var test = H.test, assert = H.assert, same = H.same, invOK = H.invOK;
var makeEngine = H.makeEngine, unEquipo = H.unEquipo, parsed = H.parsed;
var mpsVigentes = H.mpsVigentes, pendVigentes = H.pendVigentes;
var C = H.C, U = H.U, X = H.X;
var EST = C.ESTADOS;

function reprog(eng, inv) {
  return pendVigentes(eng, inv).filter(function (p) { return p.tipo === 'reprogramacion'; });
}

// ===================== MP y estado =====================
test('1. MP Si -> operativo; registro[mes].R="Si"', function () {
  var eng = unEquipo({ Jun: 'X' });
  var r = eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'Si', ejecutor: 'Juan Pérez' });
  assert(r.ok, 'registrar ok');
  var equ = eng.getEquipo('INV-T');
  same(equ.estado, EST.OPERATIVO, 'estado');
  same(equ.registro.Jun.R, 'Si', 'registro R');
  invOK(eng);
});

test('2. MP Si con indicación "no operativo" -> no_operativo', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'Si', ejecutor: 'Juan Pérez', estadoSi: 'no operativo' });
  same(eng.getEquipo('INV-T').estado, EST.NO_OPERATIVO);
  same(eng.getEquipo('INV-T').registro.Jun.R, 'Si');
  invOK(eng);
});

test('3. MP C2 -> en_servicio_tecnico + pendiente reprogramación (sin plazo) + "R" mes siguiente', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'C2', ejecutor: 'Juan Pérez' });
  var equ = eng.getEquipo('INV-T');
  same(equ.estado, EST.EN_ST, 'estado en servicio técnico');
  var ps = reprog(eng, 'INV-T');
  assert(ps.length === 1, 'una reprogramación');
  same(ps[0].proxRecord, null, 'C2 sin plazo');
  same(equ.registro.Jul.P, 'R', 'marca R en julio');
  invOK(eng);
});

test('4. MP C3 -> no_operativo + pendiente reprogramación', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'C3', ejecutor: 'Juan Pérez' });
  same(eng.getEquipo('INV-T').estado, EST.NO_OPERATIVO);
  assert(reprog(eng, 'INV-T').length === 1, 'reprogramación');
  invOK(eng);
});

test('5. MP C6 -> estado sin cambios + reprogramación con vencimiento hoy+30', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'C6', ejecutor: 'Juan Pérez' });
  same(eng.getEquipo('INV-T').estado, EST.OPERATIVO, 'sin cambios');
  var ps = reprog(eng, 'INV-T');
  assert(ps.length === 1);
  same(ps[0].proxRecord, U.addDays('2026-06-15', 30), 'vence hoy+30');
  invOK(eng);
});

test('6. MP C1 -> estado sin cambios + reprogramación hoy+30', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'C1', ejecutor: 'Juan Pérez' });
  same(eng.getEquipo('INV-T').estado, EST.OPERATIVO);
  same(reprog(eng, 'INV-T')[0].proxRecord, U.addDays('2026-06-15', 30));
  invOK(eng);
});

test('7. MP NU -> no_operativo + pendiente "Localizar equipo"', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'NU', ejecutor: 'Juan Pérez' });
  same(eng.getEquipo('INV-T').estado, EST.NO_OPERATIVO);
  var ps = pendVigentes(eng, 'INV-T');
  assert(ps.length === 1 && /Localizar/i.test(ps[0].desc), 'pendiente localizar');
  invOK(eng);
});

test('8. MP FS -> no_operativo', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'FS', ejecutor: 'Juan Pérez' });
  same(eng.getEquipo('INV-T').estado, EST.NO_OPERATIVO);
  invOK(eng);
});

test('9. MP Baja -> baja (prioridad sobre todo)', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'Baja', ejecutor: 'Juan Pérez' });
  same(eng.getEquipo('INV-T').estado, EST.BAJA);
  invOK(eng);
});

test('10. MP No -> sin cambios de estado, sin pendiente', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'No', ejecutor: 'Juan Pérez' });
  same(eng.getEquipo('INV-T').estado, EST.OPERATIVO);
  assert(pendVigentes(eng, 'INV-T').length === 0, 'sin pendiente');
  invOK(eng);
});

// ===================== Correctivo =====================
test('11. Solicitud de trabajo -> no_operativo + ciclo abierto', function () {
  var eng = unEquipo();
  eng.crear_evento({ inv: 'INV-T', tipo: 'Solicitud de trabajo', fecha: '2026-06-01' });
  same(eng.getEquipo('INV-T').estado, EST.NO_OPERATIVO);
  assert(eng.ciclosAbiertos().length === 1, 'ciclo abierto');
  invOK(eng);
});

test('12. Reparación con estado operativo -> cierra ciclo; equipo operativo', function () {
  var eng = unEquipo();
  eng.crear_evento({ inv: 'INV-T', tipo: 'Solicitud de trabajo', fecha: '2026-06-01' });
  eng.crear_evento({ inv: 'INV-T', tipo: 'Reparación', fecha: '2026-06-03', estado: 'operativo' });
  same(eng.getEquipo('INV-T').estado, EST.OPERATIVO);
  assert(eng.ciclosAbiertos().length === 0, 'ciclo cerrado');
  invOK(eng);
});

test('13. Envío a servicio técnico -> en_servicio_tecnico', function () {
  var eng = unEquipo();
  eng.crear_evento({ inv: 'INV-T', tipo: 'Envío a servicio técnico', fecha: '2026-06-02' });
  same(eng.getEquipo('INV-T').estado, EST.EN_ST);
  invOK(eng);
});

test('14. Recepción operativa -> cierra ciclo; operativo', function () {
  var eng = unEquipo();
  eng.crear_evento({ inv: 'INV-T', tipo: 'Solicitud de trabajo', fecha: '2026-06-01' });
  eng.crear_evento({ inv: 'INV-T', tipo: 'Recepción', fecha: '2026-06-10', estado: 'operativo' });
  same(eng.getEquipo('INV-T').estado, EST.OPERATIVO);
  assert(eng.ciclosAbiertos().length === 0);
  invOK(eng);
});

test('15. Segunda Solicitud con ciclo abierto -> pide confirmación', function () {
  var asked = 0;
  var eng = makeEngine({ ui: { confirm: function () { asked++; return false; } } });
  eng.bootstrapDatos({ equipos: [{ inv: 'INV-T', equipo: 'x' }] });
  eng.crear_evento({ inv: 'INV-T', tipo: 'Solicitud de trabajo', fecha: '2026-06-01' });
  var r2 = eng.crear_evento({ inv: 'INV-T', tipo: 'Solicitud de trabajo', fecha: '2026-06-05' });
  assert(asked === 1, 'se pidió confirmación');
  assert(r2.cancelado === true, 'cancelado al rechazar');
  assert(eng.ciclosAbiertos().length === 1, 'sigue un solo ciclo');
  invOK(eng);
});

// ===================== Ciclo de vida y anulación =====================
test('16. Evento nuevo nace oficial="No"; oficializar -> "Sí"', function () {
  var eng = unEquipo();
  var r = eng.crear_evento({ inv: 'INV-T', tipo: 'Visita técnica', fecha: '2026-06-01', tipoVisita: 'diagnóstica' });
  same(r.evento.oficial, 'No');
  eng.oficializar_evento(r.evento);
  same(eng.getEvento(r.evento.id).oficial, 'Sí');
  invOK(eng);
});

test('17. Anular la Solicitud -> ciclo anulado; estado recalculado', function () {
  var eng = unEquipo();
  var r = eng.crear_evento({ inv: 'INV-T', tipo: 'Solicitud de trabajo', fecha: '2026-06-01' });
  eng.anular_evento({ evento: r.evento, motivo: 'creada por error' });
  same(eng.getEquipo('INV-T').estado, EST.OPERATIVO, 'recalculado a operativo');
  var ciclos = eng.getState().ciclos.filter(function (c) { return c.inv === 'INV-T'; });
  assert(ciclos.length === 1 && ciclos[0].estado === 'anulado', 'ciclo anulado');
  invOK(eng);
});

test('18. Anular el cierre -> ciclo reabierto', function () {
  var eng = unEquipo();
  eng.crear_evento({ inv: 'INV-T', tipo: 'Solicitud de trabajo', fecha: '2026-06-01' });
  var rep = eng.crear_evento({ inv: 'INV-T', tipo: 'Reparación', fecha: '2026-06-03', estado: 'operativo' });
  assert(eng.ciclosAbiertos().length === 0, 'cerrado tras reparación');
  eng.anular_evento({ evento: rep.evento, motivo: 'reparación no válida' });
  assert(eng.ciclosAbiertos().length === 1, 'reabierto');
  same(eng.getEquipo('INV-T').estado, EST.NO_OPERATIVO, 'vuelve a no operativo');
  invOK(eng);
});

test('19. Anular MP causal C6 -> pendiente auto anulado; R limpiada; estado recalculado', function () {
  var eng = unEquipo({ Jun: 'X' });
  var r = eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'C6', ejecutor: 'Juan Pérez' });
  assert(reprog(eng, 'INV-T').length === 1, 'pendiente creado');
  eng.anular_evento({ evento: r.evento, motivo: 'mal registrada' });
  assert(reprog(eng, 'INV-T').length === 0, 'pendiente auto anulado');
  same(eng.getEquipo('INV-T').registro.Jun.R, null, 'R limpiada');
  same(eng.getEquipo('INV-T').registro.Jul.P, null, 'marca de julio limpiada');
  same(eng.getEquipo('INV-T').estado, EST.OPERATIVO);
  invOK(eng);
});

test('20. Corregir MP C6->C3 -> no duplica; pendiente C6 anulado; no_operativo; un solo evento', function () {
  var eng = unEquipo({ Jun: 'X' });
  var r = eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-15', resultado: 'C6', ejecutor: 'Juan Pérez' });
  eng.corregir_MP({ evento: r.evento, resultado: 'C3' });
  var vig = mpsVigentes(eng, 'INV-T');
  assert(vig.length === 1 && vig[0].resultado === 'C3', 'un solo evento, ahora C3');
  var pv = pendVigentes(eng, 'INV-T');
  assert(pv.length === 1 && /C3/.test(pv[0].desc), 'pendiente C3 vigente');
  var anul = eng.getState().pendientes.filter(function (p) { return p.inv === 'INV-T' && p.anulado; });
  assert(anul.length === 1, 'pendiente C6 anulado');
  same(eng.getEquipo('INV-T').estado, EST.NO_OPERATIVO);
  invOK(eng);
});

// ===================== Antiduplicado / consolidación =====================
test('21. Registrar MP en un mes que ya tiene MP -> actualiza la existente', function () {
  var eng = unEquipo({ Jun: 'X' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-10', resultado: 'C3', ejecutor: 'Juan Pérez' });
  eng.registrar_MP({ inv: 'INV-T', fecha: '2026-06-12', resultado: 'Si', ejecutor: 'Juan Pérez', estadoSi: 'operativo' });
  var vig = mpsVigentes(eng, 'INV-T');
  assert(vig.length === 1 && vig[0].resultado === 'Si', 'una sola MP, actualizada a Si');
  assert(reprog(eng, 'INV-T').length === 0, 'pendiente C3 previo anulado');
  same(eng.getEquipo('INV-T').estado, EST.OPERATIVO);
  invOK(eng);
});

test('22. consolidar_MP_duplicadas con 2 MP del mismo mes -> deja 1, anula la otra', function () {
  var eng = makeEngine();
  eng.bootstrapDatos({
    equipos: [{ inv: 'INV-T', equipo: 'x', prog: { Jun: 'X' } }],
    eventos: [
      { id: 1, inv: 'INV-T', tipo: 'Mantención preventiva', fecha: '2026-06-10', resultado: 'Si', estado: 'operativo', oficial: 'Sí', ts: '2026-06-10T00:00:00.001Z' },
      { id: 2, inv: 'INV-T', tipo: 'Mantención preventiva', fecha: '2026-06-20', resultado: 'Si', estado: 'operativo', oficial: 'No', ts: '2026-06-20T00:00:00.002Z' }
    ]
  });
  assert(mpsVigentes(eng, 'INV-T').length === 2, 'parten 2 duplicadas');
  var n = eng.consolidar_MP_duplicadas();
  same(n, 1, 'una anulada');
  assert(mpsVigentes(eng, 'INV-T').length === 1, 'queda 1');
  invOK(eng);
});

// ===================== Pendientes y baja =====================
test('23. Cerrar pendiente -> cerrado + fechaCierre; reabrir -> fechaCierre null', function () {
  var eng = unEquipo();
  var r = eng.crear_pendiente({ inv: 'INV-T', tipo: 'documento_faltante', desc: 'Falta firma' });
  eng.cerrar_pendiente(r.pendiente);
  var p = eng.getPendiente(r.pendiente.id);
  same(p.estado, 'cerrado');
  assert(p.fechaCierre, 'tiene fechaCierre');
  eng.reabrir_pendiente(p);
  same(eng.getPendiente(p.id).estado, 'en_proceso');
  same(eng.getPendiente(p.id).fechaCierre, null, 'cierre limpiado');
  invOK(eng);
});

test('24. Cerrar todas las subtareas -> devuelve todasCerradas=true', function () {
  var eng = unEquipo();
  var r = eng.crear_pendiente({ inv: 'INV-T', tipo: 'gestion_general', desc: 'Checklist' });
  var t1 = eng.agregar_tarea({ pendiente: r.pendiente, desc: 'Tarea 1' });
  var t2 = eng.agregar_tarea({ pendiente: r.pendiente, desc: 'Tarea 2' });
  var a = eng.toggle_tarea(t1.tarea);
  same(a.todasCerradas, false, 'aún falta una');
  var b = eng.toggle_tarea(t2.tarea);
  same(b.todasCerradas, true, 'todas cerradas');
  invOK(eng);
});

test('25. dar_de_baja -> baja; ciclos cerrados; pendientes cerrados; meses posteriores limpiados', function () {
  var eng = unEquipo({ Mar: 'X', Ago: 'X', Dic: 'X' });
  eng.crear_evento({ inv: 'INV-T', tipo: 'Solicitud de trabajo', fecha: '2026-03-01' });
  eng.crear_pendiente({ inv: 'INV-T', tipo: 'gestion_general', desc: 'Pendiente abierto' });
  eng.dar_de_baja({ inv: 'INV-T', motivo: 'Obsolescencia', fecha: '2026-05-15' });
  var equ = eng.getEquipo('INV-T');
  same(equ.estado, EST.BAJA);
  assert(eng.ciclosAbiertos().length === 0, 'ciclos cerrados');
  assert(pendVigentes(eng, 'INV-T').filter(function (p) { return p.estado !== 'cerrado'; }).length === 0, 'pendientes cerrados');
  assert(!equ.prog.Ago && !equ.prog.Dic, 'meses posteriores limpiados');
  invOK(eng);
});

// ===================== Conciliación =====================
test('26. Programa vacío + valor en maestro -> auto-completa (sin conflicto)', function () {
  var eng = makeEngine();
  eng.bootstrapDatos({ equipos: [{ inv: 'INV-001', equipo: 'Monitor', prog: {} }] });
  var res = eng.comparar_maestro(parsed({ equipos: { 'INV-001': { equipo: 'Monitor' } }, pmp: { 'INV-001': { Ene: 'X' } } }));
  same(res.conflictos.length, 0, 'sin conflicto');
  same(eng.getEquipo('INV-001').prog.Ene, 'X', 'auto-completado');
  assert(res.aplicados.some(function (a) { return a.accion === 'auto_completar'; }), 'registrado como aplicado');
  invOK(eng);
});

test('27. R del maestro sin evento -> crea evento sintético oficial', function () {
  var eng = makeEngine();
  eng.bootstrapDatos({ equipos: [{ inv: 'INV-001', equipo: 'Monitor', prog: { Mar: 'X' } }] });
  var res = eng.comparar_maestro(parsed({ equipos: { 'INV-001': {} }, registro: { 'INV-001': { Mar: { P: 'X', R: 'Si' } } } }));
  same(res.conflictos.length, 0, 'sin conflicto');
  var vig = mpsVigentes(eng, 'INV-001');
  assert(vig.length === 1 && vig[0].resultado === 'Si' && vig[0].oficial === 'Sí', 'MP sintética oficial');
  same(vig[0].origen, 'conciliacion_auto');
  invOK(eng);
});

test('28. aceptar_maestro sobre R distinta -> anula la divergente y oficializa/crea la coincidente', function () {
  var eng = makeEngine();
  eng.bootstrapDatos({
    equipos: [{ inv: 'INV-001', equipo: 'Monitor', prog: { Mar: 'X' } }],
    eventos: [{ id: 1, inv: 'INV-001', tipo: 'Mantención preventiva', fecha: '2026-03-10', resultado: 'C3', oficial: 'Sí', ts: '2026-03-10T00:00:00.001Z' }]
  });
  var res = eng.comparar_maestro(parsed({ equipos: { 'INV-001': {} }, registro: { 'INV-001': { Mar: { P: 'X', R: 'Si' } } } }));
  var conf = res.conflictos.filter(function (c) { return c.tipo === 'mp_diferencia' && c.campo === 'R'; })[0];
  assert(conf, 'genera mp_diferencia');
  eng.resolver_conflicto(conf, 'aceptar_maestro');
  var vig = mpsVigentes(eng, 'INV-001');
  assert(vig.length === 1 && vig[0].resultado === 'Si', 'queda la coincidente Si');
  var anul = eng.getState().eventos.filter(function (e) { return e.resultado === 'C3'; })[0];
  same(anul.anulado, true, 'la C3 quedó anulada');
  same(eng.getEquipo('INV-001').estado, EST.OPERATIVO);
  invOK(eng);
});

test('29. Equipo en maestro y no en programa -> equipo_nuevo; aceptar -> alta', function () {
  var eng = makeEngine();
  eng.bootstrapDatos({ equipos: [{ inv: 'INV-001', equipo: 'Monitor', prog: { Ene: 'X' } }] });
  var res = eng.comparar_maestro(parsed({
    equipos: { 'INV-001': {}, 'INV-100': { equipo: 'Bomba (NUEVO)', servicio: 'UTI' } },
    pmp: { 'INV-100': { Ene: 'X' } }, registro: { 'INV-100': { Ene: { P: 'X', R: 'Si' } } }
  }));
  var conf = res.conflictos.filter(function (c) { return c.tipo === 'equipo_nuevo' && c.inv === 'INV-100'; })[0];
  assert(conf, 'detecta equipo_nuevo');
  eng.resolver_conflicto(conf, 'aceptar_maestro');
  var nuevo = eng.getEquipo('INV-100');
  assert(nuevo, 'equipo dado de alta');
  same(nuevo.prog.Ene, 'X', 'con su programación');
  invOK(eng);
});

test('30. Equipo en programa y no en maestro -> equipo_faltante; aceptar -> baja', function () {
  var eng = makeEngine();
  eng.bootstrapDatos({ equipos: [{ inv: 'INV-001', equipo: 'Monitor', prog: { Ene: 'X' } }, { inv: 'INV-002', equipo: 'Ventilador', prog: { Mar: 'X' } }] });
  var res = eng.comparar_maestro(parsed({ equipos: { 'INV-001': {} }, pmp: { 'INV-001': { Ene: 'X' } } }));
  var conf = res.conflictos.filter(function (c) { return c.tipo === 'equipo_faltante' && c.inv === 'INV-002'; })[0];
  assert(conf, 'detecta equipo_faltante');
  eng.resolver_conflicto(conf, 'aceptar_maestro');
  same(eng.getEquipo('INV-002').estado, EST.BAJA, 'dado de baja');
  invOK(eng);
});

// ===================== Invariantes globales =====================
test('31/32. Invariantes se mantienen tras una secuencia de operaciones', function () {
  var eng = makeEngine();
  eng.bootstrapDatos({ equipos: [{ inv: 'A', equipo: 'A', prog: { Jun: 'X' } }, { inv: 'B', equipo: 'B', prog: { Jun: 'X' } }] });
  eng.registrar_MP({ inv: 'A', fecha: '2026-06-15', resultado: 'C2', ejecutor: 'Juan Pérez' }); invOK(eng);
  eng.crear_evento({ inv: 'B', tipo: 'Solicitud de trabajo', fecha: '2026-06-01' }); invOK(eng);
  eng.crear_evento({ inv: 'B', tipo: 'Reparación', fecha: '2026-06-05', estado: 'operativo' }); invOK(eng);
  eng.registrar_MP({ inv: 'A', fecha: '2026-06-16', resultado: 'Si', ejecutor: 'Juan Pérez', estadoSi: 'operativo' }); invOK(eng);
  same(eng.getEquipo('A').estado, EST.OPERATIVO);
  same(eng.getEquipo('B').estado, EST.OPERATIVO);
  // Invariante 32 explícito: ningún ciclo abierto con equipo operativo/baja.
  assert(eng.ciclosAbiertos().length === 0, 'sin ciclos abiertos');
});
