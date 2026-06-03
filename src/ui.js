/**
 * SIGEM · Capa visual (fuera del contrato; libre, §14.5).
 *
 * UI en JavaScript vanilla, sin frameworks, que consume el motor de negocio a
 * través de su API pública. El motor sigue siendo puro: la UI sólo inyecta
 * `ENV { storage, compressor, xlsx }` y `UI { notify, confirm, prompt, onChange }`
 * y dibuja el estado que devuelve `getState()`.
 */
;(function (root, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require('./engine.js'), require('./constants.js'), require('./util.js'), require('./lzstring.js'), require('./xlsx.js'), require('./seed-data.js'), require('./backend-client.js'));
  } else {
    root.SIGEM = root.SIGEM || {};
    root.SIGEM.UI = factory(root.SIGEM.Engine, root.SIGEM.Constants, root.SIGEM.Util, root.SIGEM.LZString, root.SIGEM.Xlsx, root.SIGEM.Seed, root.SIGEM.Backend);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine, C, U, LZ, X, Seed, Backend) {
  'use strict';

  var engine = null, rootEl = null, view = null, raf = null, pendingConc = null, backend = null;

  // ---------- utilidades DOM ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function opciones(lista, sel) {
    return lista.map(function (v) { return '<option value="' + esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
  }
  var ESTADO_LABEL = {
    desconocido: 'Desconocido', operativo: 'Operativo', no_operativo: 'No operativo',
    en_servicio_tecnico: 'En servicio técnico', baja: 'Baja'
  };
  function badge(estado) {
    return '<span class="badge b-' + estado + '">' + esc(ESTADO_LABEL[estado] || estado) + '</span>';
  }

  function toast(tipo, msg) {
    var t = document.createElement('div');
    t.className = 'toast t-' + (tipo || 'info');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('show'); }, 10);
    setTimeout(function () { t.classList.remove('show'); setTimeout(function () { t.remove(); }, 300); }, 3200);
  }

  function modal(titulo, campos, onOK) {
    // campos: [{name,label,type,options,value,placeholder}]
    var body = campos.map(function (f) {
      var inp;
      if (f.type === 'select') inp = '<select name="' + f.name + '">' + opciones(f.options, f.value) + '</select>';
      else if (f.type === 'textarea') inp = '<textarea name="' + f.name + '" placeholder="' + esc(f.placeholder || '') + '">' + esc(f.value || '') + '</textarea>';
      else inp = '<input name="' + f.name + '" type="' + (f.type || 'text') + '" value="' + esc(f.value || '') + '" placeholder="' + esc(f.placeholder || '') + '">';
      return '<label class="fld"><span>' + esc(f.label) + '</span>' + inp + '</label>';
    }).join('');
    var ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = '<div class="modal"><h3>' + esc(titulo) + '</h3><form>' + body +
      '<div class="acts"><button type="button" class="btn ghost" data-x="cancel">Cancelar</button><button type="submit" class="btn">Aceptar</button></div></form></div>';
    document.body.appendChild(ov);
    var form = ov.querySelector('form');
    form.querySelector('[data-x=cancel]').onclick = function () { ov.remove(); };
    ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    form.onsubmit = function (e) {
      e.preventDefault();
      var vals = {};
      campos.forEach(function (f) { var el = form.elements[f.name]; if (el) vals[f.name] = el.value; });
      var keep = onOK(vals);
      if (keep !== false) ov.remove();
    };
    var first = form.querySelector('input,select,textarea'); if (first) first.focus();
  }

  // ---------- arranque ----------
  function safeStorage() {
    try {
      var k = '__sigem_test__'; window.localStorage.setItem(k, '1'); window.localStorage.removeItem(k);
      return window.localStorage;
    } catch (e) { return Engine.memStorage(); }
  }

  function boot(opts) {
    opts = opts || {};
    rootEl = opts.root || document.body;
    var compressor = { compress: function (s) { return LZ.compressToBase64(s); }, decompress: function (s) { return LZ.decompressFromBase64(s); } };
    engine = Engine.createEngine(
      { storage: opts.storage || safeStorage(), compressor: compressor, xlsx: X },
      {
        notify: function (t, m) { toast(t, m); },
        confirm: function (m) { return window.confirm(m); },
        prompt: function (m, d) { return window.prompt(m, d); },
        onChange: function () { scheduleRender(); }
      }
    );
    backend = Backend ? Backend.create(opts.backend || {}) : null;
    var l = engine.load();
    if (!l.ok) { engine.bootstrapDatos(Seed || {}); toast('info', 'Datos de demostración cargados.'); }
    engine.getState().prefs.autosave = true;
    view = { tab: 'equipos', inv: null, fEstado: '', fServ: '', q: '' };
    rootEl.addEventListener('click', onClick);
    rootEl.addEventListener('change', onChangeEl);
    rootEl.addEventListener('input', onInput);
    render();
    if (opts.expose !== false) root_SIGEM().engine = engine;
  }
  function root_SIGEM() { return (typeof window !== 'undefined' ? window : globalThis).SIGEM = (typeof window !== 'undefined' ? window : globalThis).SIGEM || {}; }

  function scheduleRender() { if (raf) return; raf = requestAnimationFrame(function () { raf = null; render(); }); }

  // ---------- render principal ----------
  function render() {
    var st = engine.getState();
    rootEl.innerHTML =
      header(st) +
      '<main class="wrap">' +
      tabs() +
      (view.tab === 'equipos' ? viewEquipos(st) :
        view.tab === 'pendientes' ? viewPendientes(st) :
          view.tab === 'conciliacion' ? viewConciliacion(st) :
            view.tab === 'contactos' ? viewContactos(st) : '') +
      '</main>';
  }

  function header(st) {
    var por = {};
    C.ESTADOS_LIST.forEach(function (e) { por[e] = 0; });
    st.equipos.forEach(function (e) { por[e.estado] = (por[e.estado] || 0) + 1; });
    var stats = C.ESTADOS_LIST.filter(function (e) { return e !== 'desconocido' || por[e]; }).map(function (e) {
      return '<span class="stat s-' + e + '"><b>' + (por[e] || 0) + '</b>' + esc(ESTADO_LABEL[e]) + '</span>';
    }).join('');
    return '<header class="top"><div class="brand">🏥 SIGEM <small>Gestión de Equipos Críticos · HHHA</small></div>' +
      '<div class="stats">' + stats + '</div>' +
      '<div class="tools">' +
      '<button class="btn ghost" data-act="importar">Importar maestro</button>' +
      '<button class="btn ghost" data-act="exportar">Exportar XLSX</button>' +
      '<button class="btn" data-act="guardar">Guardar</button>' +
      '</div></header>';
  }

  function tabs() {
    var st = engine.getState();
    var nPend = engine.pendientesAbiertos().length;
    var nConf = engine.conflictosPendientes().length;
    var defs = [['equipos', 'Equipos (' + st.equipos.length + ')'], ['pendientes', 'Pendientes (' + nPend + ')'],
    ['conciliacion', 'Conciliación' + (nConf ? ' (' + nConf + ')' : '')], ['contactos', 'Contactos (' + st.contactos.length + ')']];
    return '<nav class="tabs">' + defs.map(function (d) {
      return '<button class="tab' + (view.tab === d[0] ? ' active' : '') + '" data-act="tab" data-tab="' + d[0] + '">' + esc(d[1]) + '</button>';
    }).join('') + '</nav>';
  }

  // ---------- vista Equipos ----------
  function viewEquipos(st) {
    var servicios = uniq(st.equipos.map(function (e) { return e.servicio; }).filter(Boolean)).sort();
    var filtros = '<div class="filtros">' +
      '<input class="search" data-act="q" placeholder="Buscar inventario o equipo…" value="' + esc(view.q) + '">' +
      '<select data-act="fEstado"><option value="">Todos los estados</option>' +
      C.ESTADOS_LIST.map(function (e) { return '<option value="' + e + '"' + (view.fEstado === e ? ' selected' : '') + '>' + esc(ESTADO_LABEL[e]) + '</option>'; }).join('') + '</select>' +
      '<select data-act="fServ"><option value="">Todos los servicios</option>' + opciones(servicios, view.fServ) + '</select>' +
      '</div>';

    var q = view.q.toLowerCase();
    var rows = st.equipos.filter(function (e) {
      if (view.fEstado && e.estado !== view.fEstado) return false;
      if (view.fServ && e.servicio !== view.fServ) return false;
      if (q && (e.inv + ' ' + e.equipo).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var tabla = '<table class="grid"><thead><tr><th>Inventario</th><th>Equipo</th><th>Servicio</th><th>Estado</th><th>Encargado</th><th>Pend.</th></tr></thead><tbody>' +
      rows.map(function (e) {
        var np = engine.getState().pendientes.filter(function (p) { return p.inv === e.inv && !p.anulado && p.estado !== 'cerrado'; }).length;
        return '<tr data-act="abrir" data-inv="' + esc(e.inv) + '" class="' + (view.inv === e.inv ? 'sel' : '') + '">' +
          '<td class="mono">' + esc(e.inv) + '</td><td>' + esc(e.equipo) + '</td><td>' + esc(e.servicio || '—') + '</td>' +
          '<td>' + badge(e.estado) + '</td><td>' + esc(e.encargado || '—') + '</td><td class="num">' + (np || '') + '</td></tr>';
      }).join('') + '</tbody></table>';
    if (!rows.length) tabla = '<p class="empty">Sin equipos que coincidan con el filtro.</p>';

    return '<section>' + filtros + tabla + '</section>' + (view.inv ? detalle(st) : '');
  }

  function detalle(st) {
    var e = engine.getEquipo(view.inv);
    if (!e) return '';
    var info = ['marca', 'modelo', 'serie', 'ano', 'clasif', 'ubic', 'proc'].map(function (k) {
      return e[k] ? '<span><b>' + k + ':</b> ' + esc(e[k]) + '</span>' : '';
    }).join('');
    var acciones = '<div class="acts">' +
      '<button class="btn" data-act="mp" data-inv="' + esc(e.inv) + '">Registrar MP</button>' +
      '<button class="btn ghost" data-act="evento" data-inv="' + esc(e.inv) + '">Nuevo evento</button>' +
      '<button class="btn ghost" data-act="pendiente" data-inv="' + esc(e.inv) + '">Nuevo pendiente</button>' +
      '<button class="btn ghost" data-act="encargado" data-inv="' + esc(e.inv) + '">Encargado</button>' +
      '<button class="btn ghost" data-act="nota" data-inv="' + esc(e.inv) + '">Nota</button>' +
      (e.estado !== 'baja' ? '<button class="btn danger" data-act="baja" data-inv="' + esc(e.inv) + '">Dar de baja</button>' : '') +
      '<button class="btn ghost" data-act="cerrarDet">✕</button>' +
      '</div>';
    return '<section class="detalle"><div class="det-head"><h2>' + esc(e.equipo) + ' <span class="mono">' + esc(e.inv) + '</span> ' + badge(e.estado) + '</h2>' + acciones + '</div>' +
      '<div class="info">' + info + (e.estadoDesde ? '<span><b>desde:</b> ' + esc(e.estadoDesde) + '</span>' : '') + (e.subestado ? '<span><b>subestado:</b> ' + esc(e.subestado) + '</span>' : '') + '</div>' +
      gantt(e) +
      '<div class="cols">' + timeline(e) + pendientesDe(e) + '</div>' +
      adjuntosDe(e) + notas(e) + '</section>';
  }

  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function adjuntosDe(e) {
    var as = e.adjuntos || [];
    var modo = backend ? backend.modo() : 'offline';
    var items = as.map(function (a) {
      var link = a.url || a.data || '#';
      var dl = a.origen === 'drive' ? '' : ' download="' + esc(a.name) + '"';
      return '<li><a href="' + esc(link) + '" target="_blank"' + dl + '>' + esc(a.name) + '</a>' +
        ' <small>' + fmtSize(a.size) + ' · ' + esc(a.fecha) + (a.origen === 'drive' ? ' · Drive' : ' · local') + '</small>' +
        ' <button class="lnk" data-act="delAdjunto" data-inv="' + esc(e.inv) + '" data-id="' + a.id + '">eliminar</button></li>';
    }).join('');
    return '<div class="adj"><h4>Adjuntos ' +
      '<button class="lnk" data-act="adjuntar" data-inv="' + esc(e.inv) + '">+ adjuntar archivo</button>' +
      ' <small class="modo">(' + (modo === 'apps_script' ? 'Drive' : 'local, sin backend') + ')</small></h4>' +
      '<ul class="adj-list">' + (items || '<li class="empty">Sin archivos.</li>') + '</ul></div>';
  }

  function gantt(e) {
    var celdas = U.MESES.map(function (m) {
      var c = (e.registro && e.registro[m]) || { P: null, R: null };
      var cls = c.R ? 'g-r' : (c.P ? 'g-p' : '');
      return '<td class="' + cls + '"><div class="gm">' + esc(m) + '</div><div class="gp">' + esc(c.P || '·') + '</div><div class="gr">' + esc(c.R || '·') + '</div></td>';
    }).join('');
    return '<div class="gantt"><h4>Carta gantt ' + (U.yearOf(U.hoy()) || '') + ' <small>(P = programado · R = resultado)</small></h4><table><tr>' + celdas + '</tr></table></div>';
  }

  function timeline(e) {
    var evs = engine.eventosDeEquipo(e.inv).slice().reverse();
    var items = evs.map(function (ev) {
      var meta = [ev.resultado, ev.estado, ev.ejecutor, ev.empresa, ev.folio].filter(Boolean).join(' · ');
      return '<li class="' + (ev.anulado ? 'anul' : '') + '"><div class="ev-h"><b>' + esc(ev.tipo) + '</b><span class="mono">' + esc(ev.fecha) + '</span></div>' +
        '<div class="ev-m">' + esc(meta) + (ev.oficial === 'Sí' ? ' <span class="of">oficial</span>' : ' <span class="bo">borrador</span>') + '</div>' +
        (ev.obs ? '<div class="ev-o">' + esc(ev.obs) + '</div>' : '') +
        '<div class="ev-a">' +
        (ev.anulado ? '<em>anulado: ' + esc(ev.motivoAnulacion || '') + '</em>' :
          ((ev.oficial !== 'Sí' ? '<button class="lnk" data-act="oficializar" data-id="' + ev.id + '">oficializar</button>' : '') +
            '<button class="lnk" data-act="anular" data-id="' + ev.id + '">anular</button>')) +
        '</div></li>';
    }).join('');
    return '<div class="tl"><h4>Historial de eventos</h4><ul>' + (items || '<li class="empty">Sin eventos.</li>') + '</ul></div>';
  }

  function pendientesDe(e) {
    var ps = engine.getState().pendientes.filter(function (p) { return p.inv === e.inv && !p.anulado; });
    return '<div class="pl"><h4>Pendientes</h4><ul>' + (ps.map(pendItem).join('') || '<li class="empty">Sin pendientes.</li>') + '</ul></div>';
  }
  function pendItem(p) {
    var subt = (p.tareas || []).map(function (id) {
      var t = engine.getState().tareas.filter(function (x) { return x.id === id; })[0];
      if (!t) return '';
      return '<li class="' + (t.estado === 'cerrado' ? 'done' : '') + '"><label><input type="checkbox" data-act="toggleTarea" data-id="' + t.id + '"' + (t.estado === 'cerrado' ? ' checked' : '') + '> ' + esc(t.desc) + '</label></li>';
    }).join('');
    return '<li><div class="pd-h"><b>' + esc(p.tipo) + '</b> <span class="est e-' + p.estado + '">' + esc(p.estado) + '</span>' +
      (p.proxRecord ? '<span class="rec">⏰ ' + esc(p.proxRecord) + '</span>' : '') + '</div>' +
      '<div>' + esc(p.desc) + '</div>' +
      (subt ? '<ul class="subt">' + subt + '</ul>' : '') +
      '<div class="pd-a">' +
      (p.estado !== 'cerrado' ? '<button class="lnk" data-act="cerrarPend" data-id="' + p.id + '">cerrar</button>' : '<button class="lnk" data-act="reabrirPend" data-id="' + p.id + '">reabrir</button>') +
      '<button class="lnk" data-act="seguimiento" data-id="' + p.id + '">seguimiento</button>' +
      '<button class="lnk" data-act="tarea" data-id="' + p.id + '">+ tarea</button>' +
      '</div>' +
      ((p.seguimientos || []).length ? '<ul class="seg">' + p.seguimientos.map(function (s) { return '<li><span class="mono">' + esc(s.fecha) + '</span> ' + esc(s.autor) + ': ' + esc(s.texto) + '</li>'; }).join('') + '</ul>' : '') +
      '</li>';
  }
  function notas(e) {
    if (!e.notas || !e.notas.length) return '';
    return '<div class="notas"><h4>Notas</h4><ul>' + e.notas.map(function (n) { return '<li><span class="mono">' + esc(n.fecha) + '</span> ' + esc(n.autor) + ': ' + esc(n.texto) + '</li>'; }).join('') + '</ul></div>';
  }

  // ---------- vista Pendientes ----------
  function viewPendientes(st) {
    var ps = engine.pendientesAbiertos().slice().sort(function (a, b) { return (a.proxRecord || '9999') < (b.proxRecord || '9999') ? -1 : 1; });
    if (!ps.length) return '<section><p class="empty">No hay pendientes abiertos. 🎉</p></section>';
    return '<section><table class="grid"><thead><tr><th>Equipo</th><th>Tipo</th><th>Descripción</th><th>Estado</th><th>Recordatorio</th><th></th></tr></thead><tbody>' +
      ps.map(function (p) {
        var e = engine.getEquipo(p.inv);
        return '<tr><td class="mono" data-act="abrir" data-inv="' + esc(p.inv) + '">' + esc(p.inv) + '<br><small>' + esc(e ? e.equipo : '') + '</small></td>' +
          '<td>' + esc(p.tipo) + '</td><td>' + esc(p.desc) + '</td><td><span class="est e-' + p.estado + '">' + esc(p.estado) + '</span></td>' +
          '<td class="mono">' + esc(p.proxRecord || '—') + '</td>' +
          '<td><button class="lnk" data-act="cerrarPend" data-id="' + p.id + '">cerrar</button></td></tr>';
      }).join('') + '</tbody></table></section>';
  }

  // ---------- vista Conciliación ----------
  function viewConciliacion(st) {
    var head = '<section><div class="conc-top"><h2>Conciliación con el maestro</h2>' +
      '<label class="btn">Cargar archivo .xlsx / .xlsm<input type="file" accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12" data-act="archivo" hidden></label></div>';
    var resumen = '';
    if (pendingConc) {
      resumen = '<div class="aplicados"><b>' + pendingConc.aplicados.length + '</b> cambios auto-aplicados (auto-completar / oficializar / eventos sintéticos).</div>';
    }
    var confs = engine.conflictosPendientes();
    var lista;
    if (!confs.length) lista = '<p class="empty">Sin conflictos pendientes.</p>';
    else lista = '<table class="grid"><thead><tr><th>Tipo</th><th>Equipo</th><th>Detalle</th><th>Programa</th><th>Maestro</th><th>Acción</th></tr></thead><tbody>' +
      confs.map(function (c) {
        var detalle = c.tipo === 'mp_diferencia' ? (c.campo + ' ' + (c.mes || '')) : (c.tipo === 'equipo_nuevo' ? 'alta sugerida' : 'baja sugerida');
        return '<tr><td>' + esc(c.tipo) + '</td><td class="mono">' + esc(c.inv) + '</td><td>' + esc(detalle) + '</td>' +
          '<td>' + esc(c.valorPrograma == null ? '—' : c.valorPrograma) + '</td><td>' + esc(c.valorMaestro == null ? '—' : c.valorMaestro) + '</td>' +
          '<td class="conc-acts">' +
          '<button class="lnk" data-act="resolver" data-id="' + c.id + '" data-acc="aceptar_maestro">aceptar maestro</button>' +
          '<button class="lnk" data-act="resolver" data-id="' + c.id + '" data-acc="mantener_programa">mantener</button>' +
          '<button class="lnk" data-act="resolver" data-id="' + c.id + '" data-acc="posponer">posponer</button>' +
          '</td></tr>';
      }).join('') + '</tbody></table>';
    return head + resumen + lista + '</section>';
  }

  // ---------- vista Contactos ----------
  function viewContactos(st) {
    var rows = st.contactos.map(function (c) {
      return '<tr><td>' + esc(c.servicio || '—') + '</td><td>' + esc((c.nombre || '') + ' ' + (c.apellido || '')) + '</td><td>' + esc(c.cargo || '—') + '</td><td>' + esc(c.anexo || '—') + '</td><td>' + esc(c.correo || '—') + '</td>' +
        '<td><button class="lnk" data-act="delContacto" data-id="' + c.id + '">eliminar</button></td></tr>';
    }).join('');
    return '<section><div class="conc-top"><h2>Contactos por servicio</h2><button class="btn" data-act="addContacto">Agregar contacto</button></div>' +
      '<table class="grid"><thead><tr><th>Servicio</th><th>Nombre</th><th>Cargo</th><th>Anexo</th><th>Correo</th><th></th></tr></thead><tbody>' + (rows || '') + '</tbody></table></section>';
  }

  // ---------- interacción ----------
  function onClick(ev) {
    var el = ev.target.closest('[data-act]'); if (!el) return;
    var act = el.getAttribute('data-act');
    var inv = el.getAttribute('data-inv');
    var id = el.getAttribute('data-id');
    var H = {
      tab: function () { view.tab = el.getAttribute('data-tab'); render(); },
      abrir: function () { view.tab = 'equipos'; view.inv = inv; render(); },
      cerrarDet: function () { view.inv = null; render(); },
      guardar: function () { var r = engine.save(); toast(r.ok ? 'ok' : 'error', r.ok ? 'Guardado (' + r.bytes + ' bytes).' : 'No se pudo guardar.'); },
      importar: function () { view.tab = 'conciliacion'; render(); },
      exportar: exportar,
      mp: function () { formMP(inv); },
      evento: function () { formEvento(inv); },
      pendiente: function () { formPendiente(inv); },
      encargado: function () { formEncargado(inv); },
      nota: function () { formNota(inv); },
      adjuntar: function () { adjuntar(inv); },
      delAdjunto: function () { delAdjunto(inv, Number(id)); },
      baja: function () { formBaja(inv); },
      oficializar: function () { engine.oficializar_evento(Number(id)); },
      anular: function () { var m = window.prompt('Motivo de anulación:'); if (m != null) engine.anular_evento({ evento: Number(id), motivo: m }); },
      cerrarPend: function () { engine.cerrar_pendiente(Number(id)); },
      reabrirPend: function () { engine.reabrir_pendiente(Number(id)); },
      toggleTarea: function () { var r = engine.toggle_tarea(Number(id)); if (r.todasCerradas && window.confirm('Todas las subtareas están cerradas. ¿Cerrar el pendiente?')) engine.cerrar_pendiente(r.pendiente); },
      seguimiento: function () { var t = window.prompt('Seguimiento:'); if (t) engine.agregar_seguimiento({ pendiente: Number(id), texto: t, autor: 'usuario' }); },
      tarea: function () { var d = window.prompt('Nueva subtarea:'); if (d) engine.agregar_tarea({ pendiente: Number(id), desc: d }); },
      resolver: function () { engine.resolver_conflicto(Number(id), el.getAttribute('data-acc')); },
      addContacto: formContacto,
      delContacto: function () { if (window.confirm('¿Eliminar contacto?')) engine.eliminar_contacto(Number(id)); },
      archivo: function () {}, q: function () {}, fEstado: function () {}, fServ: function () {}
    };
    if (H[act]) H[act]();
  }
  function onChangeEl(ev) {
    var el = ev.target.closest('[data-act]'); if (!el) return;
    var act = el.getAttribute('data-act');
    if (act === 'fEstado') { view.fEstado = el.value; render(); }
    else if (act === 'fServ') { view.fServ = el.value; render(); }
    else if (act === 'archivo') { cargarArchivo(el.files && el.files[0]); }
  }
  function onInput(ev) {
    var el = ev.target.closest('[data-act]'); if (!el) return;
    if (el.getAttribute('data-act') === 'q') { view.q = el.value; var pos = el.selectionStart; render(); var s = rootEl.querySelector('.search'); if (s) { s.focus(); try { s.setSelectionRange(pos, pos); } catch (e) {} } }
  }

  // ---------- formularios ----------
  function formMP(inv) {
    var st = engine.getState();
    modal('Registrar MP · ' + inv, [
      { name: 'fecha', label: 'Fecha', type: 'date', value: U.hoy() },
      { name: 'resultado', label: 'Resultado', type: 'select', options: C.RESULTADOS_MP, value: st.prefs.ultimoResultadoMP || 'Si' },
      { name: 'estadoSi', label: 'Si "Si": estado', type: 'select', options: ['operativo', 'no operativo'], value: 'operativo' },
      { name: 'ejecutor', label: 'Ejecutor', type: 'select', options: [''].concat(st.ejecutores), value: st.prefs.ultimoEjecutor || '' },
      { name: 'obs', label: 'Observación', type: 'textarea' }
    ], function (v) {
      var r = engine.registrar_MP({ inv: inv, fecha: v.fecha, resultado: v.resultado, ejecutor: v.ejecutor || null, obs: v.obs, estadoSi: v.estadoSi });
      if (!r.ok) { toast('error', r.error); return false; }
    });
  }
  function formEvento(inv) {
    var tipos = C.TIPOS_EVENTO_LIST.filter(function (t) { return t !== C.TIPOS_EVENTO.MP; });
    modal('Nuevo evento · ' + inv, [
      { name: 'tipo', label: 'Tipo', type: 'select', options: tipos, value: tipos[0] },
      { name: 'fecha', label: 'Fecha', type: 'date', value: U.hoy() },
      { name: 'estado', label: 'Estado declarado', type: 'select', options: ['', 'operativo', 'no operativo', 'en servicio técnico'], value: '' },
      { name: 'tipoVisita', label: 'Tipo de visita (si aplica)', type: 'select', options: ['', 'diagnóstica', 'correctiva'], value: '' },
      { name: 'obs', label: 'Observación', type: 'textarea' }
    ], function (v) {
      var r = engine.crear_evento({ inv: inv, tipo: v.tipo, fecha: v.fecha, estado: v.estado || null, tipoVisita: v.tipoVisita || null, obs: v.obs });
      if (!r.ok && !r.cancelado) { toast('error', r.error || 'No creado'); return false; }
    });
  }
  function formPendiente(inv) {
    modal('Nuevo pendiente · ' + inv, [
      { name: 'tipo', label: 'Tipo', type: 'select', options: C.TIPO_PENDIENTE, value: 'gestion_general' },
      { name: 'desc', label: 'Descripción', type: 'textarea' },
      { name: 'ejecutor', label: 'Responsable', type: 'select', options: [''].concat(engine.getState().ejecutores), value: '' },
      { name: 'proxRecord', label: 'Próximo recordatorio', type: 'date', value: '' }
    ], function (v) {
      if (!v.desc) { toast('error', 'La descripción es obligatoria'); return false; }
      engine.crear_pendiente({ inv: inv, tipo: v.tipo, desc: v.desc, ejecutor: v.ejecutor || null, proxRecord: v.proxRecord || null });
    });
  }
  function formEncargado(inv) {
    modal('Asignar encargado · ' + inv, [{ name: 'encargado', label: 'Encargado', type: 'select', options: [''].concat(engine.getState().ejecutores), value: (engine.getEquipo(inv) || {}).encargado || '' }],
      function (v) { engine.asignar_encargado({ inv: inv, encargado: v.encargado || null }); });
  }
  function formNota(inv) {
    modal('Agregar nota · ' + inv, [{ name: 'texto', label: 'Nota', type: 'textarea' }],
      function (v) { if (v.texto) engine.agregar_nota_equipo({ inv: inv, texto: v.texto, autor: 'usuario' }); });
  }
  function formBaja(inv) {
    modal('Dar de baja · ' + inv, [
      { name: 'fecha', label: 'Fecha', type: 'date', value: U.hoy() },
      { name: 'motivo', label: 'Motivo', type: 'textarea' }
    ], function (v) {
      if (!window.confirm('Esto registrará una MP "Baja", cerrará ciclos y pendientes y limpiará los meses posteriores. ¿Continuar?')) return false;
      engine.dar_de_baja({ inv: inv, fecha: v.fecha, motivo: v.motivo });
    });
  }
  function formContacto() {
    modal('Nuevo contacto', [
      { name: 'servicio', label: 'Servicio' }, { name: 'nombre', label: 'Nombre' }, { name: 'apellido', label: 'Apellido' },
      { name: 'cargo', label: 'Cargo' }, { name: 'anexo', label: 'Anexo' }, { name: 'correo', label: 'Correo', type: 'email' }
    ], function (v) { engine.agregar_contacto(v); });
  }

  // ---------- adjuntos ----------
  function adjuntar(inv) {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.onchange = function () { var f = inp.files && inp.files[0]; if (f) subirAdjunto(inv, f); };
    inp.click();
  }
  function subirAdjunto(inv, f) {
    var fr = new FileReader();
    fr.onload = function () {
      var dataUrl = String(fr.result);
      var b64 = dataUrl.indexOf(',') >= 0 ? dataUrl.slice(dataUrl.indexOf(',') + 1) : '';
      if (backend && backend.modo() === 'apps_script') {
        backend.subirArchivo({ inv: inv, nombre: f.name, mime: f.type, dataB64: b64 }).then(function (r) {
          if (r && r.ok && r.archivo) {
            engine.agregar_adjunto({ inv: inv, nombre: r.archivo.name, mime: f.type, size: r.archivo.size || f.size, url: r.archivo.url, driveId: r.archivo.id, origen: 'drive', fecha: r.archivo.fecha });
            toast('ok', 'Archivo subido a Drive.');
          } else { toast('error', 'No se pudo subir el archivo.'); }
        }).catch(function (e) { toast('error', 'Drive: ' + e); });
      } else {
        if (f.size > 2 * 1024 * 1024 && !window.confirm('El archivo pesa ' + fmtSize(f.size) + '. Sin backend se guarda dentro del navegador (límite ~5 MB total). ¿Continuar?')) return;
        engine.agregar_adjunto({ inv: inv, nombre: f.name, mime: f.type, size: f.size, data: dataUrl, origen: 'local' });
        toast('ok', 'Archivo adjuntado (local).');
      }
    };
    fr.readAsDataURL(f);
  }
  function delAdjunto(inv, id) {
    var eq = engine.getEquipo(inv);
    var a = (eq.adjuntos || []).filter(function (x) { return x.id === id; })[0];
    if (!a || !window.confirm('¿Eliminar “' + a.name + '”?')) return;
    if (a.origen === 'drive' && backend && backend.modo() === 'apps_script') {
      backend.eliminarArchivo({ id: a.driveId }).then(function () { engine.eliminar_adjunto({ inv: inv, id: id }); toast('ok', 'Eliminado de Drive.'); })
        .catch(function (e) { toast('error', 'Drive: ' + e); });
    } else {
      engine.eliminar_adjunto({ inv: inv, id: id });
    }
  }

  // ---------- conciliación / archivos ----------
  function cargarArchivo(file) {
    if (!file) return;
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var parsed = engine.parsear_maestro(fr.result);
        if (!parsed.ok) { toast('error', 'No se pudo leer el maestro.'); return; }
        pendingConc = engine.comparar_maestro(parsed);
        toast('ok', 'Maestro ' + (parsed.year || '') + ' conciliado: ' + pendingConc.conflictos.length + ' conflicto(s).');
        render();
      } catch (e) { toast('error', 'Error al procesar: ' + e.message); }
    };
    fr.readAsArrayBuffer(file);
  }

  function exportar() {
    var st = engine.getState();
    var year = U.yearOf(U.hoy());
    var pmp = [['N° Inventario', 'Equipo', 'Servicio'].concat(U.MESES)];
    var reg = [['N° Inventario', 'Equipo'].concat(flatten(U.MESES.map(function () { return ['P', 'R']; })))];
    st.equipos.forEach(function (e) {
      pmp.push([e.inv, e.equipo, e.servicio || ''].concat(U.MESES.map(function (m) { return (e.prog && e.prog[m]) || ''; })));
      var fila = [e.inv, e.equipo];
      U.MESES.forEach(function (m) { var c = (e.registro && e.registro[m]) || {}; fila.push(c.P || '', c.R || ''); });
      reg.push(fila);
    });
    var bytes = X.build([{ name: 'PMP_' + year, rows: pmp }, { name: 'Registro_MP-' + year, rows: reg }]);
    descargar('SIGEM_maestro_' + year + '.xlsx', bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }

  function descargar(nombre, bytes, mime) {
    try {
      var blob = new Blob([bytes], { type: mime });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = nombre;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 100);
      toast('ok', 'Archivo generado.');
    } catch (e) { toast('error', 'No se pudo descargar: ' + e.message); }
  }

  // ---------- helpers ----------
  function uniq(a) { var s = {}, o = []; a.forEach(function (x) { if (!s[x]) { s[x] = 1; o.push(x); } }); return o; }
  function flatten(a) { return a.reduce(function (acc, x) { return acc.concat(x); }, []); }

  return { boot: boot };
});
