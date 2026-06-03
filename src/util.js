/**
 * SIGEM · Utilidades puras (fechas, normalización, clonado, orden).
 *
 * Fechas como texto local "AAAA-MM-DD"; marcas de tiempo como ISO 8601 (§4).
 * Sin estado ni dependencias. Node + navegador.
 */
;(function (root, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.SIGEM = root.SIGEM || {};
    root.SIGEM.Util = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** Date -> "AAAA-MM-DD" en hora local. */
  function fechaLocal(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /** Hoy como "AAAA-MM-DD". */
  function hoy() { return fechaLocal(new Date()); }

  /** Marca de tiempo ISO 8601. */
  function nowISO(d) { return (d || new Date()).toISOString(); }

  /** "AAAA-MM-DD" -> Date local (medianoche). Acepta Date directo. */
  function parseFecha(s) {
    if (s instanceof Date) return s;
    if (typeof s !== 'string') return null;
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  /** Suma n días a una fecha "AAAA-MM-DD" y devuelve texto. */
  function addDays(fecha, n) {
    var d = parseFecha(fecha);
    if (!d) return null;
    d.setDate(d.getDate() + n);
    return fechaLocal(d);
  }

  /** Índice de mes 0..11 a partir de una fecha. -1 si inválida. */
  function mesIndex(fecha) {
    var d = parseFecha(fecha);
    return d ? d.getMonth() : -1;
  }

  /** Código de mes (Ene..Dic) a partir de una fecha. */
  function mesCode(fecha) {
    var i = mesIndex(fecha);
    return i >= 0 ? MESES[i] : null;
  }

  /** Código del mes siguiente (con vuelta de Dic -> Ene). */
  function nextMesCode(mes) {
    var i = MESES.indexOf(mes);
    if (i < 0) return null;
    return MESES[(i + 1) % 12];
  }

  function mesCodeFromIndex(i) { return MESES[((i % 12) + 12) % 12]; }

  function yearOf(fecha) {
    var d = parseFecha(fecha);
    return d ? d.getFullYear() : null;
  }

  /** Normaliza cualquier valor a texto recortado ('' para null/undefined). */
  function norm(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(v);
    return String(v).trim();
  }

  /** Normaliza a texto o null (cadena vacía -> null). */
  function normOrNull(v) {
    var s = norm(v);
    return s === '' ? null : s;
  }

  /** Clon profundo. */
  function clone(o) {
    if (o === undefined || o === null) return o;
    if (typeof structuredClone === 'function') {
      try { return structuredClone(o); } catch (e) { /* fallback */ }
    }
    return JSON.parse(JSON.stringify(o));
  }

  function cmp(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }

  /** Orden cronológico estable por fecha y luego por ts (creación). */
  function cmpFechaTs(a, b) {
    var c = cmp(a.fecha || '', b.fecha || '');
    if (c) return c;
    return cmp(a.ts || '', b.ts || '');
  }

  function isProgCode(code) {
    return ['X', 'R', 'RA', 'PM'].indexOf(norm(code)) >= 0;
  }

  return {
    MESES: MESES,
    pad2: pad2,
    fechaLocal: fechaLocal,
    hoy: hoy,
    nowISO: nowISO,
    parseFecha: parseFecha,
    addDays: addDays,
    mesIndex: mesIndex,
    mesCode: mesCode,
    nextMesCode: nextMesCode,
    mesCodeFromIndex: mesCodeFromIndex,
    yearOf: yearOf,
    norm: norm,
    normOrNull: normOrNull,
    clone: clone,
    cmp: cmp,
    cmpFechaTs: cmpFechaTs,
    isProgCode: isProgCode
  };
});
