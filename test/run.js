/**
 * Punto de entrada de las pruebas: `node test/run.js`.
 * Arranca con la semilla, recorre las operaciones y verifica los invariantes.
 */
'use strict';
require('./aceptacion.test.js');
require('./invariantes.test.js');
var ok = require('./_harness.js').run();
process.exit(ok ? 0 : 1);
