/**
 * Arnés de pruebas mínimo (sin dependencias). Node.
 */
'use strict';
var Engine = require('../src/engine.js');
var LZ = require('../src/lzstring.js');
var X = require('../src/xlsx.js');
var U = require('../src/util.js');
var C = require('../src/constants.js');
var Seed = require('../src/seed-data.js');

var tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

function assert(cond, msg) { if (!cond) throw new Error(msg || 'aserción falló'); }
function same(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error((msg || 'no son iguales') + ' — esperado ' + JSON.stringify(b) + ', obtuvo ' + JSON.stringify(a));
  }
}
function invOK(eng) {
  var errs = eng.validarInvariantes();
  if (errs.length) throw new Error('invariantes violados:\n   - ' + errs.join('\n   - '));
}

function fixedClock(day) {
  var n = 0; var base = day || '2026-06-15';
  return {
    hoy: function () { return base; },
    nowISO: function () { n++; var ms = (n < 10 ? '00' : n < 100 ? '0' : '') + n; return base + 'T00:00:00.' + ms + 'Z'; }
  };
}
function makeEngine(opts) {
  opts = opts || {};
  var compressor = { compress: function (s) { return LZ.compressToBase64(s); }, decompress: function (s) { return LZ.decompressFromBase64(s); } };
  return Engine.createEngine({ compressor: compressor, xlsx: X, clock: fixedClock(opts.day) }, opts.ui || {});
}
function unEquipo(prog, inv) {
  var eng = makeEngine();
  eng.bootstrapDatos({ equipos: [{ inv: inv || 'INV-T', equipo: 'Equipo prueba', prog: prog || {} }] });
  return eng;
}
function parsed(o) {
  o = o || {};
  return { ok: true, year: o.year || 2026, equipos: o.equipos || {}, pmp: o.pmp || {}, registro: o.registro || {} };
}
function mpsVigentes(eng, inv) {
  return eng.getState().eventos.filter(function (e) { return e.inv === inv && e.tipo === 'Mantención preventiva' && !e.anulado; });
}
function pendVigentes(eng, inv) {
  return eng.getState().pendientes.filter(function (p) { return p.inv === inv && !p.anulado; });
}

async function run() {
  var pass = 0, fail = 0, fails = [];
  for (var i = 0; i < tests.length; i++) {
    try { await tests[i].fn(); pass++; process.stdout.write('.'); }
    catch (e) { fail++; fails.push({ name: tests[i].name, err: e }); process.stdout.write('F'); }
  }
  process.stdout.write('\n\n');
  for (var j = 0; j < fails.length; j++) {
    console.log('✗ ' + fails[j].name);
    console.log('   ' + (fails[j].err && fails[j].err.message ? fails[j].err.message : fails[j].err));
  }
  console.log('\n' + pass + ' pasaron · ' + fail + ' fallaron · ' + tests.length + ' total');
  if (fail > 0) process.exitCode = 1;
  return fail === 0;
}

module.exports = {
  test: test, assert: assert, same: same, invOK: invOK,
  makeEngine: makeEngine, unEquipo: unEquipo, parsed: parsed,
  mpsVigentes: mpsVigentes, pendVigentes: pendVigentes, run: run,
  Engine: Engine, LZ: LZ, X: X, U: U, C: C, Seed: Seed
};
