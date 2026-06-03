/**
 * Pruebas de arranque con la semilla, persistencia e integración del maestro.
 */
'use strict';
var fs = require('fs');
var path = require('path');
var H = require('./_harness.js');
var test = H.test, assert = H.assert, same = H.same, invOK = H.invOK, makeEngine = H.makeEngine;
var C = H.C, Seed = H.Seed, LZ = H.LZ, Engine = H.Engine, X = H.X;
var EST = C.ESTADOS;

test('Semilla: arranca, reconstruye ciclos, recalcula estados y respeta invariantes', function () {
  var eng = makeEngine();
  eng.bootstrapDatos(Seed);
  var st = eng.getState();
  assert(st.equipos.length === 10, '10 equipos');
  invOK(eng);
  // Estados derivados esperados de la semilla.
  same(eng.getEquipo('INV-001').estado, EST.OPERATIVO, 'INV-001 operativo');
  same(eng.getEquipo('INV-003').estado, EST.NO_OPERATIVO, 'INV-003 no operativo (C3)');
  same(eng.getEquipo('INV-004').estado, EST.OPERATIVO, 'INV-004 reparado');
  same(eng.getEquipo('INV-007').estado, EST.EN_ST, 'INV-007 en servicio técnico');
  same(eng.getEquipo('INV-009').estado, EST.NO_OPERATIVO, 'INV-009 Si pero no operativo');
  same(eng.getEquipo('INV-010').estado, EST.BAJA, 'INV-010 baja');
  // Ciclos reconstruidos desde eventos.
  var ab = eng.ciclosAbiertos();
  assert(ab.length === 1 && ab[0].inv === 'INV-007', 'un ciclo abierto: INV-007');
  // INV-004 con su ciclo correctivo cerrado.
  var c004 = st.ciclos.filter(function (c) { return c.inv === 'INV-004'; })[0];
  assert(c004 && c004.estado === 'cerrado', 'ciclo de INV-004 cerrado');
});

test('Semilla: carta gantt derivada (reprogramación marca el mes siguiente)', function () {
  var eng = makeEngine();
  eng.bootstrapDatos(Seed);
  // INV-005 tuvo C6 en abril -> mayo marcado "R".
  same(eng.getEquipo('INV-005').registro.May.P, 'R', 'mayo reprogramado');
  // INV-001 enero R="Si".
  same(eng.getEquipo('INV-001').registro.Ene.R, 'Si');
});

test('Persistencia: save -> load reproduce el estado (LZv1 + base64)', function () {
  var eng = makeEngine();
  eng.bootstrapDatos(Seed);
  var antes = JSON.stringify(eng.getState().equipos.map(function (e) { return [e.inv, e.estado]; }));
  var s = eng.save();
  assert(s.ok, 'guardado ok');

  // Carga desde el mismo almacenamiento (serializa -> comprime -> descomprime -> migra).
  var l = eng.load();
  assert(l.ok, 'cargado ok');
  var despues = JSON.stringify(eng.getState().equipos.map(function (e) { return [e.inv, e.estado]; }));
  same(despues, antes, 'estados idénticos tras load');
  invOK(eng);
});

test('Persistencia: payload local lleva prefijo LZv1:', function () {
  var captured = null;
  var storage = {
    _m: {},
    getItem: function (k) { return this._m[k] || null; },
    setItem: function (k, v) { this._m[k] = v; if (k === 'sigem:data') captured = v; },
    removeItem: function (k) { delete this._m[k]; }
  };
  var compressor = { compress: function (x) { return LZ.compressToBase64(x); }, decompress: function (x) { return LZ.decompressFromBase64(x); } };
  var eng = Engine.createEngine({ storage: storage, compressor: compressor, xlsx: X }, {});
  eng.bootstrapDatos(Seed);
  eng.save();
  assert(captured && captured.indexOf('LZv1:') === 0, 'prefijo LZv1: presente');
});

test('Integración: parsear y conciliar el maestro de ejemplo real', function () {
  var eng = makeEngine();
  // Programa con los 3 equipos del registro del maestro (INV-100 no está -> equipo_nuevo).
  eng.bootstrapDatos({
    equipos: [
      { inv: 'INV-001', equipo: 'Monitor multiparámetros', prog: { Ene: 'X', Jun: 'X' } },
      { inv: 'INV-002', equipo: 'Ventilador mecánico', prog: { Mar: 'X', Sep: 'X' } },
      { inv: 'INV-003', equipo: 'Desfibrilador', prog: { Ene: 'X' } }
    ]
  });
  var bytes = fs.readFileSync(path.join(__dirname, '..', 'ejemplos', 'maestro-ejemplo.xlsx'));
  var parsed = eng.parsear_maestro(bytes);
  assert(parsed.ok, 'maestro parseado');
  same(parsed.year, 2026, 'año detectado');
  assert(parsed.equipos['INV-100'], 'lee el equipo nuevo del maestro');

  var res = eng.comparar_maestro(parsed);
  // INV-100 es equipo_nuevo.
  assert(res.conflictos.some(function (c) { return c.tipo === 'equipo_nuevo' && c.inv === 'INV-100'; }), 'INV-100 equipo_nuevo');
  // INV-001 ene R=Si sin evento -> evento sintético; jun C6 sin evento -> evento sintético.
  var mp001 = H.mpsVigentes(eng, 'INV-001');
  assert(mp001.length >= 1, 'eventos sintéticos creados para INV-001');
  // INV-003 ene R=NU sin evento -> sintético -> equipo no operativo.
  same(eng.getEquipo('INV-003').estado, EST.NO_OPERATIVO, 'INV-003 NU -> no operativo');
  invOK(eng);

  // Aceptar el alta del equipo nuevo.
  var confNuevo = eng.conflictosPendientes().filter(function (c) { return c.tipo === 'equipo_nuevo'; })[0];
  eng.resolver_conflicto(confNuevo, 'aceptar_maestro');
  assert(eng.getEquipo('INV-100'), 'INV-100 dado de alta');
  invOK(eng);
});

test('Adjuntos: agregar, listar, eliminar y persistir tras save/load', function () {
  var eng = makeEngine();
  eng.bootstrapDatos(Seed);
  var r = eng.agregar_adjunto({ inv: 'INV-001', nombre: 'informe-MP.pdf', mime: 'application/pdf', size: 2048, data: 'data:application/pdf;base64,JVBERi0=', origen: 'local' });
  assert(r.ok && r.adjunto.id, 'adjunto creado');
  same(eng.listar_adjuntos('INV-001').length, 1, 'listado');
  // metadatos correctos
  same(eng.getEquipo('INV-001').adjuntos[0].name, 'informe-MP.pdf');
  // persiste comprimido y se recupera
  eng.save(); eng.load();
  same(eng.getEquipo('INV-001').adjuntos.length, 1, 'persiste tras save/load');
  same(eng.getEquipo('INV-001').adjuntos[0].origen, 'local');
  // eliminar
  same(eng.eliminar_adjunto({ inv: 'INV-001', id: r.adjunto.id }).ok, true);
  same(eng.listar_adjuntos('INV-001').length, 0, 'eliminado');
  invOK(eng);
});

test('Backend client: modo offline sin Apps Script y rechazo de subida', function () {
  var Backend = require('../src/backend-client.js');
  var b = Backend.create({});
  same(b.modo(), 'offline', 'sin google.script.run -> offline');
  return b.subirArchivo({ inv: 'X', nombre: 'a', mime: 'text/plain', dataB64: '' })
    .then(function () { throw new Error('no debió resolver'); }, function (e) { assert(/Apps Script/.test(String(e)), 'rechaza con mensaje claro'); });
});

test('Conciliación acepta .xlsm (macro-enabled; mismo OOXML que .xlsx)', function () {
  var eng = makeEngine();
  eng.bootstrapDatos({
    equipos: [
      { inv: 'INV-001', equipo: 'Monitor multiparámetros', prog: { Ene: 'X', Jun: 'X' } },
      { inv: 'INV-002', equipo: 'Ventilador mecánico', prog: { Mar: 'X', Sep: 'X' } },
      { inv: 'INV-003', equipo: 'Desfibrilador', prog: { Ene: 'X' } }
    ]
  });
  var bytes = fs.readFileSync(path.join(__dirname, '..', 'ejemplos', 'maestro-ejemplo.xlsm'));
  var parsed = eng.parsear_maestro(bytes);
  assert(parsed.ok && parsed.year === 2026, 'parsea el .xlsm');
  assert(parsed.equipos['INV-100'], 'lee equipos del .xlsm (con vbaProject.bin presente)');
  var res = eng.comparar_maestro(parsed);
  assert(res.conflictos.some(function (c) { return c.tipo === 'equipo_nuevo' && c.inv === 'INV-100'; }), 'concilia igual que .xlsx');
  invOK(eng);
});

test('Exportar/leer XLSX: build de hojas legibles y vuelta a parsear', function () {
  var bytes = X.build([
    { name: 'PMP_2026', rows: [['N° Inventario', 'Equipo', 'Ene'], ['INV-001', 'Monitor', 'X']] },
    { name: '_SIGEM_DATA', rows: [['k', 'v']], hidden: true }
  ]);
  var wb = X.parse(bytes);
  same(wb.sheets['PMP_2026'].rows[1], ['INV-001', 'Monitor', 'X']);
});
