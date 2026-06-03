/**
 * SIGEM · Backend (Google Apps Script Web App) — OPCIONAL.
 *
 * Persiste el estado de la aplicación SIGEM (gestión de equipos críticos) en una
 * hoja de cálculo de Google y los archivos adjuntos en Google Drive.
 *
 * Implementa el contrato de la §9 de la especificación:
 *
 *   // Mismo origen (google.script.run), desde el HTML servido por este Web App:
 *   apiRead()                        -> { ok, dataB64, updated }
 *   apiSave({ dataB64, sheets[] })   -> { ok, ts }       // estado oculto + hojas legibles
 *   apiSaveData(dataB64)             -> { ok, ts }        // solo estado
 *   apiSaveSheets(sheets)            -> { ok, ts }        // solo hojas legibles
 *
 *   // HTTP (app servida fuera de Apps Script):
 *   GET  ?api=read&token=...         -> { ok, dataB64, updated }
 *   POST { token, dataB64, sheets }  -> { ok, ts }
 *
 *   // Archivos en Drive (carpeta raíz + una subcarpeta por N° de inventario):
 *   apiSubirArchivo({ inv, nombre, mime, dataB64 }) -> { ok, archivo:{id,name,url,fecha,size} }
 *   apiArchivosDe(inv)               -> { ok, archivos:[...] }
 *   apiEliminarArchivo({ id })       -> { ok }
 *
 * Almacenamiento en el Sheet:
 *   · _SIGEM_DATA (oculta): el estado comprimido en base64 ("LZv1:..."), troceado por
 *     celda en la columna A (filas sucesivas, <= 45.000 chars cada una). Se reconstruye
 *     por concatenación al leer.
 *   · _SIGEM_META (oculta): pares clave/valor (al menos `updated`, `driveRoot` y
 *     `sheetsSIGEM`).
 *   · Hojas legibles: la app envía [{ name, rows, hidden, headerRow }]; se escriben
 *     visibles (encabezado fijo, en negrita y congelado), se ocultan las de sistema
 *     (nombre que empieza por "_") y se podan las hojas SIGEM retiradas (lista blanca).
 *
 * Runtime V8. Sin librerías externas. Comentarios en español; identificadores según §9.
 */

'use strict';

// ============================================================================
// CONFIGURACIÓN
// ============================================================================

var CONFIG = {
  /**
   * Token compartido opcional. Si queda en '' (vacío) NO se exige autenticación.
   * Si se define, todas las llamadas HTTP (doGet/doPost) deben enviar el mismo
   * valor en `token`; en caso contrario se responde { ok:false, error:'token' }.
   * Las llamadas vía google.script.run (mismo origen) NO requieren token, porque
   * ya están protegidas por la sesión/permisos del Web App.
   */
  SHARED_TOKEN: '',

  /** Nombre de la carpeta raíz en Drive donde se guardan los adjuntos. */
  DRIVE_ROOT_NAME: 'SIGEM_Adjuntos',

  /**
   * ID de la hoja de cálculo para despliegues "standalone" (proyecto NO enlazado
   * a un documento). Si el proyecto está enlazado a una hoja
   * (SpreadsheetApp.getActiveSpreadsheet() devuelve algo), se ignora este valor.
   * Reemplazar por el ID real si se usa un proyecto independiente.
   */
  SPREADSHEET_ID: ''
};

// Nombres de las hojas de sistema (ocultas). Empiezan por "_".
var SHEET_DATA = '_SIGEM_DATA';
var SHEET_META = '_SIGEM_META';

// Tamaño máximo de texto por celda. El límite duro de Sheets es 50.000 caracteres;
// usamos 45.000 con margen de seguridad.
var MAX_CHARS_CELDA = 45000;

// Claves usadas en _SIGEM_META.
var META_UPDATED = 'updated';         // marca de tiempo ISO de la última escritura.
var META_DRIVE_ROOT = 'driveRoot';    // id de la carpeta raíz de Drive (cache).
var META_SHEETS_SIGEM = 'sheetsSIGEM'; // lista blanca (coma) de hojas legibles "propias".

// ============================================================================
// PUNTOS DE ENTRADA HTTP (app servida fuera de Apps Script)
// ============================================================================

/**
 * GET HTTP. Soporta `?api=read&token=...` que equivale a apiRead().
 * Cualquier otra cosa devuelve un pequeño ping de estado.
 */
function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var api = params.api || '';

    if (api === 'read') {
      var authErr = checkToken_(params.token);
      if (authErr) return jsonOut_(authErr);
      return jsonOut_(apiRead());
    }

    // Ping por defecto: confirma que el Web App está vivo sin exponer datos.
    return jsonOut_({ ok: true, service: 'SIGEM', api: 'ready' });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

/**
 * POST HTTP. Cuerpo JSON: { token, dataB64, sheets }.
 * Guarda el estado y/o las hojas y devuelve { ok, ts }.
 */
function doPost(e) {
  try {
    var body = parseBody_(e);
    var authErr = checkToken_(body.token);
    if (authErr) return jsonOut_(authErr);

    // Reutiliza la misma lógica transaccional que apiSave (con bloqueo).
    var res = apiSave({ dataB64: body.dataB64, sheets: body.sheets });
    return jsonOut_(res);
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

// ============================================================================
// API DE ESTADO (mismo origen — google.script.run)
// ============================================================================

/**
 * Lee el estado almacenado.
 * @return {{ok:boolean, dataB64:string, updated:string}}
 */
function apiRead() {
  try {
    var ss = getSpreadsheet_();
    var dataB64 = leerDataChunks_(ss);
    var updated = metaGet_(ss, META_UPDATED) || '';
    return { ok: true, dataB64: dataB64, updated: updated };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Guarda el estado oculto y/o las hojas legibles en una sola operación.
 * @param {{dataB64:(string|undefined), sheets:(Array|undefined)}} payload
 * @return {{ok:boolean, ts:string}}
 */
function apiSave(payload) {
  payload = payload || {};
  var lock = LockService.getScriptLock();
  try {
    // Evita corrupción por escrituras concurrentes. Espera hasta 30 s.
    lock.waitLock(30000);

    var ss = getSpreadsheet_();

    if (typeof payload.dataB64 === 'string') {
      escribirDataChunks_(ss, payload.dataB64);
    }
    if (payload.sheets && payload.sheets.length != null) {
      escribirHojas_(ss, payload.sheets);
    }

    var ts = new Date().toISOString();
    metaSet_(ss, META_UPDATED, ts);
    SpreadsheetApp.flush();
    return { ok: true, ts: ts };
  } catch (err) {
    return { ok: false, error: String(err) };
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/**
 * Guarda solo el estado oculto (equivalente parcial de apiSave).
 * @param {string} dataB64
 * @return {{ok:boolean, ts:string}}
 */
function apiSaveData(dataB64) {
  return apiSave({ dataB64: dataB64 });
}

/**
 * Guarda solo las hojas legibles (equivalente parcial de apiSave).
 * @param {Array<{name:string, rows:Array, hidden:(boolean|undefined), headerRow:(number|undefined)}>} sheets
 * @return {{ok:boolean, ts:string}}
 */
function apiSaveSheets(sheets) {
  return apiSave({ sheets: sheets });
}

// ============================================================================
// API DE ARCHIVOS (Drive)
// ============================================================================

/**
 * Sube un archivo a la subcarpeta del inventario indicado.
 * @param {{inv:string, nombre:string, mime:string, dataB64:string}} p
 * @return {{ok:boolean, archivo:{id:string,name:string,url:string,fecha:string,size:number}}}
 */
function apiSubirArchivo(p) {
  p = p || {};
  try {
    if (!p.inv) throw new Error('Falta el inventario (inv).');
    if (!p.dataB64) throw new Error('Falta el contenido (dataB64).');

    var nombre = p.nombre || ('adjunto_' + Date.now());
    var mime = p.mime || 'application/octet-stream';

    var bytes = Utilities.base64Decode(p.dataB64);
    var blob = Utilities.newBlob(bytes, mime, nombre);

    var carpeta = getSubcarpetaInv_(p.inv);
    var file = carpeta.createFile(blob);

    return { ok: true, archivo: fileMeta_(file) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Lista los archivos adjuntos de un inventario.
 * @param {string} inv
 * @return {{ok:boolean, archivos:Array<{id,name,url,fecha,size}>}}
 */
function apiArchivosDe(inv) {
  try {
    if (!inv) throw new Error('Falta el inventario (inv).');

    var archivos = [];
    var root = getDriveRoot_();
    // Busca la subcarpeta sin crearla (si no existe, simplemente no hay adjuntos).
    var subIt = root.getFoldersByName(String(inv));
    if (subIt.hasNext()) {
      var carpeta = subIt.next();
      var it = carpeta.getFiles();
      while (it.hasNext()) {
        archivos.push(fileMeta_(it.next()));
      }
    }
    // Orden estable: más recientes primero.
    archivos.sort(function (a, b) { return (a.fecha < b.fecha) ? 1 : (a.fecha > b.fecha ? -1 : 0); });
    return { ok: true, archivos: archivos };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Elimina (envía a la papelera) un archivo por su id.
 * @param {{id:string}} p
 * @return {{ok:boolean}}
 */
function apiEliminarArchivo(p) {
  p = p || {};
  try {
    if (!p.id) throw new Error('Falta el id del archivo.');
    DriveApp.getFileById(p.id).setTrashed(true);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

// ============================================================================
// HOJA DE CÁLCULO — acceso y utilidades de sistema
// ============================================================================

/**
 * Obtiene la hoja de cálculo activa (proyecto enlazado) o, en su defecto, la
 * indicada por CONFIG.SPREADSHEET_ID (despliegue standalone).
 * @return {Spreadsheet}
 */
function getSpreadsheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  if (CONFIG.SPREADSHEET_ID) return SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  throw new Error('No hay hoja de cálculo: enlaza el proyecto a una hoja o define CONFIG.SPREADSHEET_ID.');
}

/**
 * Devuelve la hoja con el nombre dado, creándola si no existe.
 * @param {Spreadsheet} ss
 * @param {string} nombre
 * @return {Sheet}
 */
function getOrCreateSheet_(ss, nombre) {
  var sh = ss.getSheetByName(nombre);
  if (!sh) sh = ss.insertSheet(nombre);
  return sh;
}

/**
 * Garantiza que exista al menos una hoja visible (requisito de Sheets).
 * Si todas están ocultas, crea/usa una hoja "SIGEM" visible como marcador.
 * @param {Spreadsheet} ss
 */
function asegurarHojaVisible_(ss) {
  var hojas = ss.getSheets();
  var hayVisible = false;
  for (var i = 0; i < hojas.length; i++) {
    if (!hojas[i].isSheetHidden()) { hayVisible = true; break; }
  }
  if (!hayVisible) {
    var ph = getOrCreateSheet_(ss, 'SIGEM');
    ph.showSheet();
  }
}

// ============================================================================
// _SIGEM_DATA — estado comprimido troceado por celdas
// ============================================================================

/**
 * Escribe `dataB64` troceado en celdas de la columna A de _SIGEM_DATA.
 * Limpia el contenido anterior antes de escribir. Mantiene la hoja oculta.
 * @param {Spreadsheet} ss
 * @param {string} dataB64
 */
function escribirDataChunks_(ss, dataB64) {
  var sh = getOrCreateSheet_(ss, SHEET_DATA);

  // Limpia todo el contenido previo (filas viejas que pudieran sobrar).
  sh.clearContents();

  var texto = dataB64 || '';
  if (texto.length > 0) {
    var trozos = trocear_(texto, MAX_CHARS_CELDA);
    // Una fila por trozo, columna A. Cada celda se fuerza como texto plano para
    // que Sheets no intente interpretarla (evita comerse "+", ceros, etc.).
    var valores = [];
    for (var i = 0; i < trozos.length; i++) valores.push([trozos[i]]);

    var rango = sh.getRange(1, 1, valores.length, 1);
    rango.setNumberFormat('@'); // texto puro
    rango.setValues(valores);
  }

  // La hoja de estado siempre permanece oculta.
  sh.hideSheet();
}

/**
 * Reconstruye el estado leyendo todas las celdas no vacías de la columna A.
 * @param {Spreadsheet} ss
 * @return {string} dataB64 reconstruido (cadena vacía si no hay datos).
 */
function leerDataChunks_(ss) {
  var sh = ss.getSheetByName(SHEET_DATA);
  if (!sh) return '';

  var ultima = sh.getLastRow();
  if (ultima < 1) return '';

  var valores = sh.getRange(1, 1, ultima, 1).getValues();
  var partes = [];
  for (var i = 0; i < valores.length; i++) {
    var v = valores[i][0];
    if (v === '' || v == null) continue;
    partes.push(String(v));
  }
  return partes.join('');
}

/**
 * Trocea una cadena en segmentos de a lo más `tam` caracteres.
 * @param {string} s
 * @param {number} tam
 * @return {Array<string>}
 */
function trocear_(s, tam) {
  var out = [];
  for (var i = 0; i < s.length; i += tam) {
    out.push(s.substr(i, tam));
  }
  return out;
}

// ============================================================================
// _SIGEM_META — pares clave/valor
// ============================================================================

/**
 * Devuelve (creándola si hace falta) la hoja _SIGEM_META, oculta.
 * @param {Spreadsheet} ss
 * @return {Sheet}
 */
function getMetaSheet_(ss) {
  var sh = ss.getSheetByName(SHEET_META);
  if (!sh) {
    sh = ss.insertSheet(SHEET_META);
    sh.getRange(1, 1, 1, 2).setValues([['clave', 'valor']]);
  }
  sh.hideSheet();
  return sh;
}

/**
 * Lee el valor de una clave de _SIGEM_META, o null si no existe.
 * @param {Spreadsheet} ss
 * @param {string} clave
 * @return {?string}
 */
function metaGet_(ss, clave) {
  var sh = ss.getSheetByName(SHEET_META);
  if (!sh) return null;
  var ultima = sh.getLastRow();
  if (ultima < 2) return null;
  var valores = sh.getRange(2, 1, ultima - 1, 2).getValues();
  for (var i = 0; i < valores.length; i++) {
    if (String(valores[i][0]) === clave) return String(valores[i][1]);
  }
  return null;
}

/**
 * Escribe (o actualiza) el valor de una clave en _SIGEM_META.
 * @param {Spreadsheet} ss
 * @param {string} clave
 * @param {string} valor
 */
function metaSet_(ss, clave, valor) {
  var sh = getMetaSheet_(ss);
  var ultima = sh.getLastRow();
  if (ultima >= 2) {
    var valores = sh.getRange(2, 1, ultima - 1, 1).getValues();
    for (var i = 0; i < valores.length; i++) {
      if (String(valores[i][0]) === clave) {
        sh.getRange(i + 2, 2).setValue(valor);
        return;
      }
    }
  }
  // No existía: la agrega al final.
  sh.getRange(ultima + 1, 1, 1, 2).setValues([[clave, valor]]);
}

// ============================================================================
// HOJAS LEGIBLES — escritura, ocultamiento y poda (lista blanca)
// ============================================================================

/**
 * Escribe/reemplaza las hojas legibles enviadas por la app y poda las hojas
 * SIGEM que fueron retiradas, usando una lista blanca persistida en _SIGEM_META.
 *
 * Cada elemento: { name, rows, hidden, headerRow }.
 *   · rows: matriz de filas (cada fila, arreglo de celdas).
 *   · hidden: si es true la hoja queda oculta (las de sistema "_" siempre se ocultan).
 *   · headerRow: nº de filas de encabezado (por defecto 1) que se ponen en negrita
 *     y se congelan.
 *
 * @param {Spreadsheet} ss
 * @param {Array} sheets
 */
function escribirHojas_(ss, sheets) {
  var entrantes = {};      // nombres recibidos en esta llamada.
  var legiblesNuevas = []; // nombres legibles (no "_") que pasamos a "poseer".

  for (var i = 0; i < sheets.length; i++) {
    var spec = sheets[i] || {};
    var nombre = spec.name;
    if (!nombre) continue;

    entrantes[nombre] = true;
    var esSistema = nombre.charAt(0) === '_';
    if (!esSistema) legiblesNuevas.push(nombre);

    escribirUnaHoja_(ss, spec, esSistema);
  }

  // Poda conservadora: solo borra hojas legibles que ANTES poseíamos (lista
  // blanca en META) y que ya NO vinieron en esta llamada. Así nunca eliminamos
  // una hoja ajena del usuario.
  var listaPrev = (metaGet_(ss, META_SHEETS_SIGEM) || '').split(',');
  for (var k = 0; k < listaPrev.length; k++) {
    var prev = listaPrev[k].trim();
    if (!prev) continue;
    if (prev.charAt(0) === '_') continue;       // nunca tratamos de sistema aquí.
    if (entrantes[prev]) continue;              // sigue presente: se conserva.
    var sh = ss.getSheetByName(prev);
    if (sh) borrarHojaSegura_(ss, sh);          // poseída y retirada: se elimina.
  }

  // Actualiza la lista blanca con las hojas legibles vigentes.
  metaSet_(ss, META_SHEETS_SIGEM, legiblesNuevas.join(','));
}

/**
 * Escribe una hoja concreta: limpia, vuelca filas, formatea el encabezado y
 * ajusta visibilidad.
 * @param {Spreadsheet} ss
 * @param {{name:string, rows:Array, hidden:(boolean|undefined), headerRow:(number|undefined)}} spec
 * @param {boolean} esSistema  true si el nombre empieza por "_".
 */
function escribirUnaHoja_(ss, spec, esSistema) {
  var sh = getOrCreateSheet_(ss, spec.name);
  var rows = normalizarRows_(spec.rows);
  var headerRow = (spec.headerRow == null) ? 1 : Number(spec.headerRow);
  if (isNaN(headerRow) || headerRow < 0) headerRow = 1;

  // Limpia contenido y formato previos para reescribir de cero.
  sh.clear();
  // Descongela antes de redimensionar para evitar conflictos.
  try { sh.setFrozenRows(0); } catch (e) {}

  if (rows.length > 0) {
    var nCols = anchoMaximo_(rows);
    var matriz = rectangular_(rows, nCols);
    sh.getRange(1, 1, matriz.length, nCols).setValues(matriz);

    // Encabezado: negrita + congelado.
    var nh = Math.min(headerRow, matriz.length);
    if (nh > 0) {
      sh.getRange(1, 1, nh, nCols).setFontWeight('bold');
      try { sh.setFrozenRows(nh); } catch (e2) {}
    }
  }

  // Visibilidad: las de sistema siempre ocultas; el resto según `hidden`.
  if (esSistema || spec.hidden === true) {
    sh.hideSheet();
  } else {
    sh.showSheet();
  }
}

/**
 * Elimina una hoja de forma segura, garantizando que nunca se borre la última
 * hoja visible del libro (requisito de Sheets).
 * @param {Spreadsheet} ss
 * @param {Sheet} sh
 */
function borrarHojaSegura_(ss, sh) {
  // Si esta hoja es visible y es la única visible, primero crea un marcador.
  if (!sh.isSheetHidden()) {
    var visibles = 0;
    var hojas = ss.getSheets();
    for (var i = 0; i < hojas.length; i++) {
      if (!hojas[i].isSheetHidden()) visibles++;
    }
    if (visibles <= 1) {
      var ph = getOrCreateSheet_(ss, 'SIGEM');
      ph.showSheet();
    }
  }
  ss.deleteSheet(sh);
}

/**
 * Normaliza `rows` a una matriz (arreglo de arreglos). Acepta null/objeto.
 * @param {*} rows
 * @return {Array<Array>}
 */
function normalizarRows_(rows) {
  if (!rows || rows.length == null) return [];
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r == null) { out.push([]); }
    else if (r.length != null && typeof r !== 'string') { out.push(r); } // ya es arreglo
    else { out.push([r]); }                                              // escalar -> 1 celda
  }
  return out;
}

/**
 * Ancho (nº de columnas) máximo de una matriz de filas.
 * @param {Array<Array>} rows
 * @return {number}
 */
function anchoMaximo_(rows) {
  var max = 0;
  for (var i = 0; i < rows.length; i++) {
    var n = rows[i] ? rows[i].length : 0;
    if (n > max) max = n;
  }
  return max < 1 ? 1 : max;
}

/**
 * Convierte una matriz irregular en rectangular (rellena con '' las celdas
 * faltantes y normaliza valores no soportados a texto).
 * @param {Array<Array>} rows
 * @param {number} nCols
 * @return {Array<Array>}
 */
function rectangular_(rows, nCols) {
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var fila = rows[i] || [];
    var nueva = new Array(nCols);
    for (var j = 0; j < nCols; j++) {
      nueva[j] = normalizarCelda_(j < fila.length ? fila[j] : '');
    }
    out.push(nueva);
  }
  return out;
}

/**
 * Normaliza una celda a un tipo que setValues() admite (string/number/boolean/Date).
 * Objetos/arreglos/undefined se convierten a texto JSON o ''.
 * @param {*} v
 * @return {(string|number|boolean|Date)}
 */
function normalizarCelda_(v) {
  if (v == null) return '';
  var t = typeof v;
  if (t === 'string' || t === 'number' || t === 'boolean') return v;
  if (v instanceof Date) return v;
  try { return JSON.stringify(v); } catch (e) { return String(v); }
}

// ============================================================================
// DRIVE — carpeta raíz cacheada + subcarpeta por inventario
// ============================================================================

/**
 * Obtiene (o crea) la carpeta raíz de adjuntos. El id se cachea en _SIGEM_META
 * bajo `driveRoot` para no recorrer Drive por nombre en cada llamada.
 * @return {Folder}
 */
function getDriveRoot_() {
  var ss = getSpreadsheet_();
  var id = metaGet_(ss, META_DRIVE_ROOT);

  if (id) {
    try {
      var folder = DriveApp.getFolderById(id);
      // Verifica que no esté en la papelera; si lo está, se recrea.
      if (!folder.isTrashed()) return folder;
    } catch (e) {
      // El id cacheado ya no es válido: se recrea más abajo.
    }
  }

  // Busca por nombre o crea una nueva.
  var it = DriveApp.getFoldersByName(CONFIG.DRIVE_ROOT_NAME);
  var root = it.hasNext() ? it.next() : DriveApp.createFolder(CONFIG.DRIVE_ROOT_NAME);

  metaSet_(ss, META_DRIVE_ROOT, root.getId());
  return root;
}

/**
 * Obtiene (o crea) la subcarpeta correspondiente a un inventario dentro de la raíz.
 * @param {string} inv
 * @return {Folder}
 */
function getSubcarpetaInv_(inv) {
  var root = getDriveRoot_();
  var nombre = String(inv);
  var it = root.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : root.createFolder(nombre);
}

/**
 * Construye los metadatos públicos de un archivo de Drive.
 * @param {File} file
 * @return {{id:string,name:string,url:string,fecha:string,size:number}}
 */
function fileMeta_(file) {
  return {
    id: file.getId(),
    name: file.getName(),
    url: file.getUrl(),
    fecha: file.getLastUpdated().toISOString(),
    size: file.getSize()
  };
}

// ============================================================================
// AUXILIARES HTTP (token, parseo de cuerpo, salida JSON)
// ============================================================================

/**
 * Verifica el token compartido cuando CONFIG.SHARED_TOKEN no está vacío.
 * @param {*} token  token recibido en la petición.
 * @return {?Object} objeto de error { ok:false, error:'token' } si no coincide; null si OK.
 */
function checkToken_(token) {
  if (!CONFIG.SHARED_TOKEN) return null; // sin token configurado: acceso libre.
  if (String(token || '') === CONFIG.SHARED_TOKEN) return null;
  return { ok: false, error: 'token' };
}

/**
 * Extrae el cuerpo JSON de un POST. Tolera cuerpo vacío o parámetros de formulario.
 * @param {Object} e  evento de doPost.
 * @return {{token:(string|undefined), dataB64:(string|undefined), sheets:(Array|undefined)}}
 */
function parseBody_(e) {
  if (e && e.postData && e.postData.contents) {
    try {
      var obj = JSON.parse(e.postData.contents);
      if (obj && typeof obj === 'object') return obj;
    } catch (err) {
      // No era JSON; cae al parseo por parámetros más abajo.
    }
  }
  // Fallback: parámetros de formulario (?token=...&dataB64=...).
  var p = (e && e.parameter) ? e.parameter : {};
  var out = { token: p.token, dataB64: p.dataB64 };
  if (p.sheets) {
    try { out.sheets = JSON.parse(p.sheets); } catch (e2) {}
  }
  return out;
}

/**
 * Serializa un objeto a una respuesta JSON de ContentService.
 * @param {Object} obj
 * @return {TextOutput}
 */
function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
