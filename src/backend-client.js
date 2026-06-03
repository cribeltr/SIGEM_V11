/**
 * SIGEM · Cliente del backend (§9), enfocado en ADJUNTOS en Drive.
 *
 * Adapta las llamadas del contrato a tres modos, detectados en tiempo de uso:
 *   · `apps_script` — la app está servida dentro de Apps Script (HtmlService);
 *      se usa `google.script.run` (única vía del §9 para archivos en Drive).
 *   · `http`        — backend remoto por URL+token (sólo estado: read/save).
 *   · `offline`     — sin backend; los adjuntos viajan embebidos en el estado.
 *
 * Devuelve Promesas. No depende del motor ni del DOM.
 */
;(function (root, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.SIGEM = root.SIGEM || {};
    root.SIGEM.Backend = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function tieneAppsScript() {
    return typeof google !== 'undefined' && google.script && google.script.run;
  }

  // Envuelve una llamada google.script.run.<fn>(arg) en una Promesa.
  function gsr(fn, arg) {
    return new Promise(function (resolve, reject) {
      try {
        google.script.run
          .withSuccessHandler(resolve)
          .withFailureHandler(function (e) { reject(e && e.message ? e.message : String(e)); })[fn](arg);
      } catch (e) { reject(String(e)); }
    });
  }

  function create(opts) {
    opts = opts || {};
    var baseUrl = opts.url || null;
    var token = opts.token || '';

    function modo() {
      if (tieneAppsScript()) return 'apps_script';
      if (baseUrl) return 'http';
      return 'offline';
    }
    function exigeAppsScript() {
      if (!tieneAppsScript()) return Promise.reject('Los adjuntos en Drive requieren el backend de Apps Script (google.script.run).');
      return null;
    }

    // ---- Adjuntos en Drive (apiSubirArchivo/apiArchivosDe/apiEliminarArchivo) ----
    function subirArchivo(a) { return exigeAppsScript() || gsr('apiSubirArchivo', a); }
    function archivosDe(inv) { return exigeAppsScript() || gsr('apiArchivosDe', inv); }
    function eliminarArchivo(a) { return exigeAppsScript() || gsr('apiEliminarArchivo', a); }

    // ---- Estado (read/save): Apps Script o HTTP (incluido por completitud) ----
    function leer() {
      if (tieneAppsScript()) return gsr('apiRead');
      if (baseUrl) return fetch(baseUrl + '?api=read&token=' + encodeURIComponent(token)).then(function (r) { return r.json(); });
      return Promise.reject('Sin backend configurado.');
    }
    function guardar(payload) {
      if (tieneAppsScript()) return gsr('apiSave', payload);
      if (baseUrl) {
        return fetch(baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita preflight CORS
          body: JSON.stringify(Object.assign({ token: token }, payload))
        }).then(function (r) { return r.json(); });
      }
      return Promise.reject('Sin backend configurado.');
    }
    function configurar(o) {
      o = o || {};
      if (o.url !== undefined) baseUrl = o.url;
      if (o.token !== undefined) token = o.token;
    }

    return {
      modo: modo,
      subirArchivo: subirArchivo, archivosDe: archivosDe, eliminarArchivo: eliminarArchivo,
      leer: leer, guardar: guardar, configurar: configurar
    };
  }

  return { create: create, tieneAppsScript: tieneAppsScript };
});
