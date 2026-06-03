/**
 * SIGEM · Motor de negocio (sin DOM).
 *
 * Implementa el modelo de datos (§4), las reglas (§6), las operaciones (§7),
 * la conciliación (§8) y mantiene los invariantes (§10).
 *
 * Principio rector (§2 «Determinismo»): el estado del equipo y la carta gantt
 * NUNCA se escriben a mano; se RECALCULAN desde los eventos vigentes. Lo único
 * imperativo son los pendientes (tienen ciclo de vida y seguimientos propios) y
 * los campos manuales del ciclo correctivo.
 *
 * Se inyecta `ENV { storage, compressor, xlsx, clock }` y
 * `UI { notify, confirm, prompt, onChange }`. Todo es opcional.
 */
;(function (root, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require('./constants.js'), require('./util.js'));
  } else {
    root.SIGEM = root.SIGEM || {};
    root.SIGEM.Engine = factory(root.SIGEM.Constants, root.SIGEM.Util);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C, U) {
  'use strict';

  var E = C.ESTADOS;
  var T = C.TIPOS_EVENTO;
  var EP = C.ESTADO_PENDIENTE;
  var EC = C.ESTADO_CICLO;
  var KEY_DATA = 'sigem:data';
  var KEY_BACKUP = 'sigem:backup';

  /** Estado vacío con todas las colecciones y contadores (§4). */
  function nuevoEstado() {
    return {
      version: C.SCHEMA_VERSION,
      equipos: [],
      eventos: [],
      ciclos: [],
      pendientes: [],
      tareas: [],
      asignacionesMP: {},
      conflictos: [],
      contactos: [],
      importaciones: [],
      audit: [],
      ejecutores: C.EJECUTORES.slice(),
      counters: {
        evento: 0, pend: 0, tarea: 0, ciclo: 0, audit: 0,
        conflicto: 0, importacion: 0, contacto: 0, equipo: 0, adjunto: 0
      },
      prefs: {}
    };
  }

  /** Memoria volátil que imita la API de localStorage (Node / pruebas). */
  function memStorage() {
    var m = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; }
    };
  }

  // ====================================================================
  // FÁBRICA DEL MOTOR
  // ====================================================================
  function createEngine(ENV, UI) {
    ENV = ENV || {};
    UI = UI || {};
    var storage = ENV.storage || memStorage();
    var compressor = ENV.compressor || null;
    var xlsx = ENV.xlsx || null;
    var clock = ENV.clock || { hoy: U.hoy, nowISO: U.nowISO };
    var notify = UI.notify || function () {};
    var confirmFn = UI.confirm || function () { return true; };
    var onChange = UI.onChange || function () {};

    var state = nuevoEstado();
    var rev = 0;

    function hoy() { return clock.hoy ? clock.hoy() : U.hoy(); }
    function nowISO() { return clock.nowISO ? clock.nowISO() : U.nowISO(); }

    // ---- identificadores y auditoría --------------------------------
    function nextId(kind) {
      state.counters[kind] = (state.counters[kind] || 0) + 1;
      return state.counters[kind];
    }
    function audit(entidad, idEnt, campo, antes, despues) {
      state.audit.push({
        id: nextId('audit'), entidad: entidad, idEnt: idEnt, campo: campo,
        valorAnterior: antes === undefined ? null : antes,
        valorNuevo: despues === undefined ? null : despues,
        usuario: (state.prefs && state.prefs.usuario) || 'sistema', ts: nowISO()
      });
    }

    // ---- búsquedas --------------------------------------------------
    function getEquipo(inv) {
      for (var i = 0; i < state.equipos.length; i++) if (state.equipos[i].inv === inv) return state.equipos[i];
      return null;
    }
    function getEvento(id) {
      for (var i = 0; i < state.eventos.length; i++) if (state.eventos[i].id === id) return state.eventos[i];
      return null;
    }
    function getPendiente(id) {
      for (var i = 0; i < state.pendientes.length; i++) if (state.pendientes[i].id === id) return state.pendientes[i];
      return null;
    }
    function getTarea(id) {
      for (var i = 0; i < state.tareas.length; i++) if (state.tareas[i].id === id) return state.tareas[i];
      return null;
    }
    function getConflicto(id) {
      for (var i = 0; i < state.conflictos.length; i++) if (state.conflictos[i].id === id) return state.conflictos[i];
      return null;
    }
    function eventosDe(inv) { return state.eventos.filter(function (e) { return e.inv === inv; }); }
    function eventosVigentesDe(inv) { return state.eventos.filter(function (e) { return e.inv === inv && !e.anulado; }); }
    function mpVigenteEnMes(inv, mes) {
      var lst = eventosVigentesDe(inv).filter(function (e) { return e.tipo === T.MP && U.mesCode(e.fecha) === mes; });
      lst.sort(U.cmpFechaTs);
      return lst.length ? lst[lst.length - 1] : null;
    }
    function resolveEvento(ref) { return (ref && typeof ref === 'object' && ref.id != null) ? (getEvento(ref.id) || ref) : getEvento(ref); }
    function resolvePendiente(ref) { return (ref && typeof ref === 'object' && ref.id != null) ? (getPendiente(ref.id) || ref) : getPendiente(ref); }

    function ejecutorValido(nombre) {
      if (!nombre) return true; // ejecutor opcional
      return state.ejecutores.indexOf(nombre) >= 0;
    }

    // ================================================================
    // DERIVACIÓN: estado, carta gantt y ciclos (todo recalculable)
    // ================================================================

    /** Estado que DECLARA un evento vigente (o null si no declara). */
    function estadoDeclaradoPorEvento(ev) {
      if (ev.anulado) return null;
      if (ev.tipo === T.MP) {
        var r = ev.resultado;
        if (r === 'Si') {
          var en = ev.estado ? C.ESTADO_EVENTO_A_ENUM[String(ev.estado).toLowerCase().trim()] : null;
          return en === E.NO_OPERATIVO ? E.NO_OPERATIVO : E.OPERATIVO;
        }
        return C.MAPA_CAUSAL_ESTADO[r] || null; // C2/C3/FS/NU/Baja, o null (C1,C4-C8,No)
      }
      if (ev.tipo === T.SOLICITUD) return E.NO_OPERATIVO;
      if (ev.tipo === T.ENVIO) return E.EN_ST;
      if (ev.estado) {
        var en2 = C.ESTADO_EVENTO_A_ENUM[String(ev.estado).toLowerCase().trim()];
        if (en2) return en2;
      }
      return null;
    }

    /** ¿Este evento cierra un ciclo correctivo? (corrección con equipo operativo) */
    function cierraCiclo(ev) {
      var esCierre = ev.tipo === T.REPARACION || ev.tipo === T.RECEPCION ||
        (ev.tipo === T.VISITA && ev.tipoVisita === 'correctiva');
      if (!esCierre) return false;
      var en = ev.estado ? C.ESTADO_EVENTO_A_ENUM[String(ev.estado).toLowerCase().trim()] : null;
      return en === E.OPERATIVO;
    }

    function inferirDeGantt(eq) {
      if (!eq.registro) return null;
      for (var i = 11; i >= 0; i--) {
        var m = U.MESES[i];
        var cell = eq.registro[m];
        if (cell && cell.R) {
          var en = cell.R === 'Si' ? E.OPERATIVO : (C.MAPA_CAUSAL_ESTADO[cell.R] || null);
          if (en) return { estado: en, desde: null };
        }
      }
      return null;
    }

    /** Calcula (sin mutar) el estado del equipo a partir de sus eventos. §6.1 */
    function computeEstado(inv) {
      var eq = getEquipo(inv);
      if (!eq) return { estado: E.DESCONOCIDO, desde: null };
      var evs = eventosVigentesDe(inv).slice().sort(U.cmpFechaTs);
      // 1. La baja tiene prioridad sobre todo.
      for (var i = 0; i < evs.length; i++) {
        if (estadoDeclaradoPorEvento(evs[i]) === E.BAJA) return { estado: E.BAJA, desde: evs[i].fecha };
      }
      // 2. Último evento que declara estado.
      var estado = null, desde = null;
      for (var j = 0; j < evs.length; j++) {
        var en = estadoDeclaradoPorEvento(evs[j]);
        if (en) { estado = en; desde = evs[j].fecha; }
      }
      // 3. Inferir de la carta gantt.
      if (!estado) {
        var inf = inferirDeGantt(eq);
        if (inf) { estado = inf.estado; desde = inf.desde; }
      }
      // 4. Por defecto, operativo.
      if (!estado) estado = E.OPERATIVO;
      return { estado: estado, desde: desde };
    }

    function recalcEstadoEquipo(inv) {
      var eq = getEquipo(inv);
      if (!eq) return null;
      var r = computeEstado(inv);
      eq.estado = r.estado;
      eq.estadoDesde = r.desde || eq.estadoDesde || null;
      if (eq.estado === E.OPERATIVO || eq.estado === E.BAJA) eq.subestado = null;
      return eq.estado;
    }

    /** Reconstruye registro[mes] = {P,R} desde prog + eventos MP vigentes. */
    function recalcGantt(eq) {
      var reg = {};
      var m, i;
      for (i = 0; i < U.MESES.length; i++) {
        m = U.MESES[i];
        var p = (eq.prog && eq.prog[m]) ? eq.prog[m] : null;
        reg[m] = { P: p, R: null };
      }
      var mps = eventosVigentesDe(eq.inv).filter(function (e) { return e.tipo === T.MP; }).sort(U.cmpFechaTs);
      for (i = 0; i < mps.length; i++) {
        var ev = mps[i];
        m = U.mesCode(ev.fecha);
        if (!reg[m]) reg[m] = { P: null, R: null };
        reg[m].R = ev.resultado;
        if (!reg[m].P && eq.prog && eq.prog[m]) reg[m].P = eq.prog[m];
        // Causal C1–C8: marca «R» (reprogramado) en el mes siguiente.
        if (C.CAUSALES[ev.resultado]) {
          var next = U.nextMesCode(m);
          if (reg[next] && !reg[next].P) reg[next].P = 'R';
        }
      }
      eq.registro = reg;
    }

    /** Reconcilia los ciclos correctivos de un equipo con sus eventos vigentes. */
    function reconciliarCiclos(inv) {
      var evs = eventosVigentesDe(inv).slice().sort(U.cmpFechaTs);
      var segs = [], cur = null, i;
      for (i = 0; i < evs.length; i++) {
        var ev = evs[i];
        if (ev.tipo === T.SOLICITUD) {
          if (!cur) { cur = { apertura: ev, cierre: null, eventos: [ev.id] }; segs.push(cur); }
          else cur.eventos.push(ev.id);
        } else {
          if (cur) cur.eventos.push(ev.id);
          if (cierraCiclo(ev) && cur && !cur.cierre) { cur.cierre = ev; cur = null; }
        }
      }
      var prev = state.ciclos.filter(function (c) { return c.inv === inv; });
      var usados = {};
      var nuevos = [];
      for (i = 0; i < segs.length; i++) {
        var s = segs[i];
        var c = null, k;
        for (k = 0; k < prev.length; k++) if (prev[k].eventoApertura === s.apertura.id) { c = prev[k]; break; }
        if (!c) {
          c = {
            id: nextId('ciclo'), folio: s.apertura.folio || null, inv: inv,
            ingenieroAsignado: null, descripcionInicial: s.apertura.obs || null, motivoCierre: null
          };
        }
        usados[c.id] = true;
        c.eventoApertura = s.apertura.id;
        c.fechaApertura = s.apertura.fecha;
        c.eventos = s.eventos.slice();
        if (s.cierre) {
          c.estado = EC.CERRADO; c.fechaCierre = s.cierre.fecha; c.eventoCierre = s.cierre.id;
          if (!c.motivoCierre) c.motivoCierre = s.cierre.obs || ('Cierre por ' + s.cierre.tipo);
        } else {
          c.estado = EC.ABIERTO; c.fechaCierre = null; c.eventoCierre = null;
        }
        nuevos.push(c);
      }
      // Ciclos previos cuya apertura ya no está vigente => anulados.
      for (i = 0; i < prev.length; i++) {
        if (!usados[prev[i].id]) { prev[i].estado = EC.ANULADO; nuevos.push(prev[i]); }
      }
      state.ciclos = state.ciclos.filter(function (c) { return c.inv !== inv; }).concat(nuevos);
    }

    /** Recalcula TODO lo derivado de un equipo y aplica el invariante 3. */
    function recompute(inv) {
      var eq = getEquipo(inv);
      if (!eq) return;
      recalcGantt(eq);
      reconciliarCiclos(inv);
      recalcEstadoEquipo(inv);
      // Invariante 3: ningún ciclo abierto con equipo operativo ni en baja.
      if (eq.estado === E.OPERATIVO || eq.estado === E.BAJA) {
        for (var i = 0; i < state.ciclos.length; i++) {
          var c = state.ciclos[i];
          if (c.inv === inv && c.estado === EC.ABIERTO) {
            c.estado = EC.CERRADO;
            c.fechaCierre = eq.estadoDesde || hoy();
            if (!c.motivoCierre) c.motivoCierre = eq.estado === E.BAJA ? 'Equipo dado de baja' : 'Equipo operativo';
          }
        }
      }
      // Subestado de servicio técnico por defecto.
      if (eq.estado === E.EN_ST && !eq.subestado) eq.subestado = 'enviado';
    }

    function recomputeAll() {
      for (var i = 0; i < state.equipos.length; i++) recompute(state.equipos[i].inv);
    }

    // ================================================================
    // EFECTOS DE EVENTOS (pendientes automáticos, baja)
    // ================================================================
    function nuevoPendiente(d) {
      return {
        id: nextId('pend'), inv: d.inv, tipo: d.tipo, desc: d.desc,
        ejecutor: d.ejecutor || null, estado: d.estado || EP.NO_INICIADO,
        fechaCrea: d.fechaCrea || hoy(), fechaComp: d.fechaComp || null,
        proxRecord: d.proxRecord || null, fechaCierre: d.fechaCierre || null,
        seguimientos: d.seguimientos || [], tareas: d.tareas || [],
        eventoOrigen: d.eventoOrigen != null ? d.eventoOrigen : null,
        origen: d.origen || C.ORIGEN_PENDIENTE.MANUAL, anulado: false
      };
    }

    function crearPendienteReprogramacion(ev) {
      var mes = U.mesCode(ev.fecha);
      var causal = ev.resultado;
      var reprog30 = C.CAUSALES[causal].reprog30;
      var prox = reprog30 ? U.addDays(ev.fecha, 30) : null;
      var p = nuevoPendiente({
        inv: ev.inv, tipo: 'reprogramacion',
        desc: 'Reprogramar MP de ' + mes + ' — causal ' + causal + ': ' + C.CAUSALES[causal].desc,
        ejecutor: ev.ejecutor || null, proxRecord: prox,
        eventoOrigen: ev.id, origen: C.ORIGEN_PENDIENTE.AUTO
      });
      state.pendientes.push(p);
      return p;
    }

    function crearPendienteLocalizar(ev) {
      var p = nuevoPendiente({
        inv: ev.inv, tipo: 'gestion_general',
        desc: 'Localizar equipo (MP no ubicada — NU)',
        ejecutor: ev.ejecutor || null, eventoOrigen: ev.id, origen: C.ORIGEN_PENDIENTE.AUTO
      });
      state.pendientes.push(p);
      return p;
    }

    /** §6.6 Baja: cierra ciclos abiertos y pendientes; limpia meses posteriores. */
    function ejecutarBaja(eq, ev, motivo) {
      var i, c, p;
      for (i = 0; i < state.ciclos.length; i++) {
        c = state.ciclos[i];
        if (c.inv === eq.inv && c.estado === EC.ABIERTO) {
          c.estado = EC.CERRADO; c.fechaCierre = ev.fecha;
          c.motivoCierre = motivo || 'Equipo dado de baja';
        }
      }
      for (i = 0; i < state.pendientes.length; i++) {
        p = state.pendientes[i];
        if (p.inv === eq.inv && !p.anulado && p.estado !== EP.CERRADO) {
          p.estado = EP.CERRADO; p.fechaCierre = ev.fecha;
          (p.seguimientos = p.seguimientos || []).push({ autor: 'sistema', fecha: ev.fecha, texto: 'Cerrado por baja del equipo' });
        }
      }
      var mi = U.mesIndex(ev.fecha);
      for (i = mi + 1; i < 12; i++) {
        var m = U.MESES[i];
        if (eq.prog && eq.prog[m]) delete eq.prog[m];
      }
    }

    /** Crea los efectos «de una vez» de una MP (pendientes / baja). */
    function aplicarEfectosPendientesMP(ev) {
      var eq = getEquipo(ev.inv);
      var r = ev.resultado;
      if (C.CAUSALES[r]) crearPendienteReprogramacion(ev);
      else if (r === 'NU') crearPendienteLocalizar(ev);
      else if (r === 'Baja') ejecutarBaja(eq, ev, ev.obs || 'MP Baja');
    }

    /** Anula los pendientes automáticos generados por un evento. */
    function revertirPendientesAuto(ev) {
      var rev = [];
      for (var i = 0; i < state.pendientes.length; i++) {
        var p = state.pendientes[i];
        if (p.eventoOrigen === ev.id && p.origen === C.ORIGEN_PENDIENTE.AUTO && !p.anulado) {
          p.anulado = true; rev.push(p.id);
        }
      }
      return rev;
    }

    /**
     * Aplica los efectos de un evento recién creado y recalcula lo derivado.
     * Punto de entrada único para que los pendientes automáticos no se dupliquen.
     */
    function aplicarEfectosEvento(ev) {
      var eq = getEquipo(ev.inv);
      if (!eq) return;
      if (ev.tipo === T.MP) aplicarEfectosPendientesMP(ev);
      recompute(ev.inv);
    }

    function nuevoEvento(d) {
      return {
        id: d.id != null ? d.id : nextId('evento'),
        inv: d.inv, tipo: d.tipo,
        fecha: d.fecha || hoy(), fechaReg: d.fechaReg || hoy(),
        resultado: d.resultado !== undefined ? d.resultado : null,
        ejecutor: d.ejecutor || null, ejecutor2: d.ejecutor2 || null,
        estado: d.estado !== undefined ? d.estado : null,
        obs: d.obs || null, oficial: d.oficial || 'No', anulado: false,
        folio: d.folio || null, tipoVisita: d.tipoVisita || null,
        nEnvio: d.nEnvio || null, nOC: d.nOC || null, nCotiz: d.nCotiz || null,
        empresa: d.empresa || null, tecnico: d.tecnico || null, via: d.via || null,
        folioInformeTD: d.folioInformeTD || null, repuestos: d.repuestos || null,
        origen: d.origen || null, motivoAnulacion: null, fechaAnulacion: null,
        ts: d.ts || nowISO()
      };
    }

    function estadoEventoFromResultado(resultado, estadoSi) {
      if (resultado === 'Si') {
        var no = estadoSi === 'no operativo' || estadoSi === 'no_operativo' || estadoSi === false;
        return no ? 'no operativo' : 'operativo';
      }
      return null;
    }

    function setAsignacionMP(fecha, inv, ejecutor) {
      if (!ejecutor) return;
      var d = U.parseFecha(fecha);
      if (!d) return;
      var key = d.getFullYear() + '-' + U.pad2(d.getMonth() + 1);
      state.asignacionesMP[key] = state.asignacionesMP[key] || {};
      state.asignacionesMP[key][inv] = ejecutor;
    }

    // ================================================================
    // OPERACIONES · MP (§7)
    // ================================================================
    function registrar_MP(args) {
      args = args || {};
      var inv = args.inv;
      var eq = getEquipo(inv);
      if (!eq) return { ok: false, error: 'Equipo no existe' };
      if (args.ejecutor && !ejecutorValido(args.ejecutor)) return { ok: false, error: 'Ejecutor no válido: ' + args.ejecutor };
      if (C.RESULTADOS_MP.indexOf(args.resultado) < 0) return { ok: false, error: 'Resultado MP no válido: ' + args.resultado };
      var fecha = args.fecha || hoy();
      var mes = U.mesCode(fecha);
      if (!(eq.prog && eq.prog[mes])) notify('warn', 'El mes ' + mes + ' no tiene programación para ' + inv);

      // Antiduplicado (§6.4): si ya hay MP vigente ese mes, se ACTUALIZA.
      var existente = mpVigenteEnMes(inv, mes);
      if (existente) {
        return corregir_MP({ evento: existente, resultado: args.resultado, fecha: fecha, ejecutor: args.ejecutor, obs: args.obs, estadoSi: args.estadoSi });
      }

      var ev = nuevoEvento({
        inv: inv, tipo: T.MP, fecha: fecha, resultado: args.resultado,
        ejecutor: args.ejecutor, obs: args.obs,
        estado: estadoEventoFromResultado(args.resultado, args.estadoSi),
        oficial: args.oficial || 'No', origen: args.origen || null
      });
      state.eventos.push(ev);
      aplicarEfectosEvento(ev);
      setAsignacionMP(fecha, inv, args.ejecutor);
      if (args.ejecutor) state.prefs.ultimoEjecutor = args.ejecutor;
      state.prefs.ultimoResultadoMP = args.resultado;
      commit();
      return { ok: true, evento: ev };
    }

    function corregir_MP(args) {
      args = args || {};
      var ev = resolveEvento(args.evento);
      if (!ev) return { ok: false, error: 'Evento no existe' };
      if (ev.tipo !== T.MP) return { ok: false, error: 'No es una MP' };
      if (args.ejecutor && !ejecutorValido(args.ejecutor)) return { ok: false, error: 'Ejecutor no válido' };
      revertirPendientesAuto(ev);
      if (args.resultado !== undefined) ev.resultado = args.resultado;
      if (args.fecha !== undefined) ev.fecha = args.fecha;
      if (args.ejecutor !== undefined) ev.ejecutor = args.ejecutor;
      if (args.obs !== undefined) ev.obs = args.obs;
      ev.estado = estadoEventoFromResultado(ev.resultado, args.estadoSi);
      aplicarEfectosPendientesMP(ev);
      setAsignacionMP(ev.fecha, ev.inv, ev.ejecutor);
      recompute(ev.inv);
      commit();
      return { ok: true, evento: ev };
    }

    function registrar_MP_masiva(args) {
      args = args || {};
      var invs = args.invs || [];
      var creados = [], omitidos = [];
      for (var i = 0; i < invs.length; i++) {
        var inv = invs[i];
        var mes = U.mesCode(args.fecha || hoy());
        if (mpVigenteEnMes(inv, mes)) { omitidos.push(inv); continue; }
        var r = registrar_MP({ inv: inv, fecha: args.fecha, resultado: args.resultado, ejecutor: args.ejecutor, obs: args.obs });
        if (r.ok) creados.push(r.evento); else omitidos.push(inv);
      }
      return { creados: creados, omitidos: omitidos };
    }

    function consolidar_MP_duplicadas() {
      var grupos = {};
      for (var i = 0; i < state.eventos.length; i++) {
        var ev = state.eventos[i];
        if (ev.tipo !== T.MP || ev.anulado) continue;
        var key = ev.inv + '|' + U.mesCode(ev.fecha);
        (grupos[key] = grupos[key] || []).push(ev);
      }
      var anuladas = 0, invsAfectados = {};
      for (var k in grupos) {
        var lst = grupos[k];
        if (lst.length <= 1) continue;
        lst.sort(U.cmpFechaTs); // la última (más reciente) se conserva
        for (var j = 0; j < lst.length - 1; j++) {
          lst[j].anulado = true; lst[j].motivoAnulacion = 'Consolidación de MP duplicadas';
          lst[j].fechaAnulacion = hoy(); revertirPendientesAuto(lst[j]); anuladas++;
          invsAfectados[lst[j].inv] = true;
        }
      }
      for (var inv in invsAfectados) recompute(inv);
      commit();
      return anuladas;
    }

    // ================================================================
    // OPERACIONES · eventos genéricos (§7)
    // ================================================================
    function crear_evento(data) {
      data = data || {};
      var eq = getEquipo(data.inv);
      if (!eq) return { ok: false, error: 'Equipo no existe' };
      if (C.TIPOS_EVENTO_LIST.indexOf(data.tipo) < 0) return { ok: false, error: 'Tipo de evento no válido' };
      if (data.tipo === T.MP) {
        return registrar_MP({
          inv: data.inv, fecha: data.fecha, resultado: data.resultado,
          ejecutor: data.ejecutor, obs: data.obs, estadoSi: data.estadoSi, oficial: data.oficial, origen: data.origen
        });
      }
      // Segunda solicitud con ciclo abierto -> confirmación (§ test 15).
      if (data.tipo === T.SOLICITUD) {
        var abierto = state.ciclos.filter(function (c) { return c.inv === data.inv && c.estado === EC.ABIERTO; })[0];
        if (abierto) {
          var ok = confirmFn('Ya existe un ciclo correctivo abierto para ' + data.inv + '. ¿Registrar otra solicitud?');
          if (!ok) return { ok: false, cancelado: true };
        }
      }
      var ev = nuevoEvento(data);
      state.eventos.push(ev);
      aplicarEfectosEvento(ev);
      commit();
      return { ok: true, evento: ev };
    }

    function oficializar_evento(ref) {
      var ev = resolveEvento(ref);
      if (!ev) return { ok: false };
      audit('evento', ev.id, 'oficial', ev.oficial, 'Sí');
      ev.oficial = 'Sí';
      commit();
      return { ok: true, evento: ev };
    }

    function editar_evento(args) {
      args = args || {};
      var ev = resolveEvento(args.evento);
      if (!ev) return { ok: false };
      var cambios = args.cambios || {};
      // editar NO toca estado, resultado, tipo, inv, id ni anulado.
      var prohibidos = { estado: 1, resultado: 1, tipo: 1, inv: 1, id: 1, anulado: 1, ts: 1 };
      for (var k in cambios) {
        if (prohibidos[k]) continue;
        audit('evento', ev.id, k, ev[k], cambios[k]);
        ev[k] = cambios[k];
      }
      commit();
      return { ok: true, evento: ev };
    }

    function anular_evento(args) {
      args = args || {};
      var ev = resolveEvento(args.evento);
      if (!ev) return { ok: false };
      if (ev.anulado) return { ok: true, revertidos: [] };
      var revertidos = [];
      ev.anulado = true;
      ev.motivoAnulacion = args.motivo || null;
      ev.fechaAnulacion = hoy();
      var pends = revertirPendientesAuto(ev);
      for (var i = 0; i < pends.length; i++) revertidos.push({ tipo: 'pendiente', id: pends[i] });
      recompute(ev.inv); // limpia R, recalcula estado, reabre/anula ciclos
      revertidos.push({ tipo: 'evento', id: ev.id });
      commit();
      return { ok: true, revertidos: revertidos };
    }

    // ================================================================
    // OPERACIONES · pendientes y tareas (§7)
    // ================================================================
    function crear_pendiente(data) {
      data = data || {};
      if (!getEquipo(data.inv)) return { ok: false, error: 'Equipo no existe' };
      if (!data.desc) return { ok: false, error: 'Descripción obligatoria' };
      if (data.tipo && C.TIPO_PENDIENTE.indexOf(data.tipo) < 0) return { ok: false, error: 'Tipo de pendiente no válido' };
      var p = nuevoPendiente({
        inv: data.inv, tipo: data.tipo || 'gestion_general', desc: data.desc,
        ejecutor: data.ejecutor, estado: data.estado, proxRecord: data.proxRecord,
        origen: C.ORIGEN_PENDIENTE.MANUAL
      });
      state.pendientes.push(p);
      commit();
      return { ok: true, pendiente: p };
    }

    function actualizar_pendiente(args) {
      args = args || {};
      var p = resolvePendiente(args.pendiente);
      if (!p) return { ok: false };
      var cambios = args.cambios || {};
      for (var k in cambios) {
        if (k === 'id' || k === 'inv') continue;
        if (k === 'estado') {
          setEstadoPendiente(p, cambios.estado);
        } else {
          p[k] = cambios[k];
        }
      }
      commit();
      return { ok: true, pendiente: p };
    }

    function setEstadoPendiente(p, estado) {
      if (estado === EP.CERRADO) {
        p.estado = EP.CERRADO;
        if (!p.fechaCierre) p.fechaCierre = hoy();
      } else {
        // reabrir limpia el cierre (invariante 5).
        p.estado = estado;
        p.fechaCierre = null;
      }
    }

    function cerrar_pendiente(ref) {
      var p = resolvePendiente(ref);
      if (!p) return { ok: false };
      setEstadoPendiente(p, EP.CERRADO);
      commit();
      return { ok: true, pendiente: p };
    }

    function reabrir_pendiente(ref) {
      var p = resolvePendiente(ref);
      if (!p) return { ok: false };
      setEstadoPendiente(p, EP.EN_PROCESO);
      commit();
      return { ok: true, pendiente: p };
    }

    function anular_pendiente(ref) {
      var p = resolvePendiente(ref);
      if (!p) return { ok: false };
      p.anulado = true;
      commit();
      return { ok: true, pendiente: p };
    }

    function agregar_tarea(args) {
      args = args || {};
      var p = resolvePendiente(args.pendiente);
      if (!p) return { ok: false };
      var eq = getEquipo(p.inv);
      var t = {
        id: nextId('tarea'), pendId: p.id, inv: p.inv,
        equipo: eq ? eq.equipo : null, desc: args.desc || '',
        estado: C.ESTADO_TAREA.ABIERTO, fechaCierre: null
      };
      state.tareas.push(t);
      p.tareas = p.tareas || [];
      p.tareas.push(t.id);
      commit();
      return { ok: true, tarea: t, todasCerradas: false };
    }

    function toggle_tarea(ref) {
      var t = (ref && typeof ref === 'object' && ref.id != null) ? (getTarea(ref.id) || ref) : getTarea(ref);
      if (!t) return { ok: false };
      if (t.estado === C.ESTADO_TAREA.ABIERTO) { t.estado = C.ESTADO_TAREA.CERRADO; t.fechaCierre = hoy(); }
      else { t.estado = C.ESTADO_TAREA.ABIERTO; t.fechaCierre = null; }
      var p = getPendiente(t.pendId);
      var todas = false;
      if (p) {
        var abiertas = state.tareas.filter(function (x) { return x.pendId === p.id && x.estado === C.ESTADO_TAREA.ABIERTO; });
        todas = (p.tareas && p.tareas.length > 0 && abiertas.length === 0);
      }
      commit();
      return { ok: true, tarea: t, todasCerradas: todas, pendiente: p };
    }

    function agregar_seguimiento(args) {
      args = args || {};
      var p = resolvePendiente(args.pendiente);
      if (!p) return { ok: false };
      p.seguimientos = p.seguimientos || [];
      p.seguimientos.push({ autor: args.autor || 'sistema', fecha: args.fecha || hoy(), texto: args.texto || '' });
      if (args.proxRecord !== undefined) p.proxRecord = args.proxRecord;
      if (p.estado === EP.NO_INICIADO) p.estado = EP.EN_PROCESO;
      commit();
      return { ok: true, pendiente: p };
    }

    function registrar_gestion_equipo(args) {
      args = args || {};
      var inv = args.inv;
      if (!getEquipo(inv)) return { ok: false, error: 'Equipo no existe' };
      var p;
      if (args.pendiente) {
        p = resolvePendiente(args.pendiente);
        if (!p) return { ok: false };
      } else {
        var r = crear_pendiente({ inv: inv, tipo: args.tipo || 'gestion_general', desc: args.desc || args.texto || 'Gestión', ejecutor: args.ejecutor });
        p = r.pendiente;
      }
      return agregar_seguimiento({ pendiente: p, texto: args.texto, autor: args.autor, proxRecord: args.proxRecord });
    }

    // ================================================================
    // OPERACIONES · equipo (§7)
    // ================================================================
    function asignar_encargado(args) {
      args = args || {};
      var eq = getEquipo(args.inv);
      if (!eq) return { ok: false };
      audit('equipo', eq.inv, 'encargado', eq.encargado, args.encargado);
      eq.encargado = args.encargado || null;
      commit();
      return { ok: true, equipo: eq };
    }

    function agregar_nota_equipo(args) {
      args = args || {};
      var eq = getEquipo(args.inv);
      if (!eq) return { ok: false };
      eq.notas = eq.notas || [];
      eq.notas.push({ fecha: args.fecha || hoy(), texto: args.texto || '', autor: args.autor || 'sistema' });
      commit();
      return { ok: true, equipo: eq };
    }

    function dar_de_baja(args) {
      args = args || {};
      var eq = getEquipo(args.inv);
      if (!eq) return { ok: false, error: 'Equipo no existe' };
      var r = registrar_MP({ inv: args.inv, fecha: args.fecha || hoy(), resultado: 'Baja', ejecutor: args.ejecutor, obs: args.motivo || 'Baja', oficial: 'Sí' });
      if (r.ok && r.evento) { r.evento.oficial = 'Sí'; commit(); }
      return { ok: true, evento: r.evento };
    }

    function alta_equipo(data) {
      data = data || {};
      if (!data.inv) return { ok: false, error: 'inv obligatorio' };
      if (getEquipo(data.inv)) return { ok: false, error: 'Equipo ya existe' };
      var eq = normalizarEquipo(data);
      if (!eq.id) eq.id = nextId('equipo');
      state.equipos.push(eq);
      recompute(eq.inv);
      commit();
      return { ok: true, equipo: eq };
    }

    // ================================================================
    // OPERACIONES · adjuntos (metadatos de archivos en Drive, §4/§9)
    // ================================================================
    // El motor sólo guarda METADATOS. La subida/baja real del archivo la hace
    // la capa que tenga acceso a Drive (backend) o, sin backend, el archivo
    // viaja embebido (data URL) en `data` para funcionar 100% offline.
    function agregar_adjunto(args) {
      args = args || {};
      var eq = getEquipo(args.inv);
      if (!eq) return { ok: false, error: 'Equipo no existe' };
      eq.adjuntos = eq.adjuntos || [];
      var a = {
        id: args.id != null ? args.id : nextId('adjunto'),
        name: args.nombre || args.name || 'archivo',
        mime: args.mime || null,
        size: args.size || 0,
        fecha: args.fecha || hoy(),
        origen: args.origen || (args.driveId ? 'drive' : 'local'),
        url: args.url || null,
        driveId: args.driveId || null,
        data: args.data || null
      };
      eq.adjuntos.push(a);
      audit('equipo', eq.inv, 'adjunto+', null, a.name);
      commit();
      return { ok: true, adjunto: a };
    }
    function eliminar_adjunto(args) {
      args = args || {};
      var eq = getEquipo(args.inv);
      if (!eq) return { ok: false };
      var id = (args.id != null) ? args.id : (args.adjunto && args.adjunto.id);
      var antes = (eq.adjuntos || []).length;
      eq.adjuntos = (eq.adjuntos || []).filter(function (a) { return a.id !== id; });
      audit('equipo', eq.inv, 'adjunto-', id, null);
      commit();
      return { ok: eq.adjuntos.length < antes };
    }
    function listar_adjuntos(inv) {
      var eq = getEquipo(inv);
      return eq ? (eq.adjuntos || []).slice() : [];
    }

    // ================================================================
    // OPERACIONES · contactos (§7)
    // ================================================================
    function agregar_contacto(data) {
      data = data || {};
      var c = {
        id: nextId('contacto'), servicio: data.servicio || null, nombre: data.nombre || null,
        apellido: data.apellido || null, anexo: data.anexo || null, correo: data.correo || null, cargo: data.cargo || null
      };
      state.contactos.push(c);
      commit();
      return { ok: true, contacto: c };
    }
    function actualizar_contacto(args) {
      args = args || {};
      var c = null;
      for (var i = 0; i < state.contactos.length; i++) if (state.contactos[i].id === (args.id != null ? args.id : (args.contacto && args.contacto.id))) c = state.contactos[i];
      if (!c) return { ok: false };
      var cambios = args.cambios || {};
      for (var k in cambios) if (k !== 'id') c[k] = cambios[k];
      commit();
      return { ok: true, contacto: c };
    }
    function eliminar_contacto(ref) {
      var id = (ref && typeof ref === 'object') ? ref.id : ref;
      var antes = state.contactos.length;
      state.contactos = state.contactos.filter(function (c) { return c.id !== id; });
      commit();
      return { ok: state.contactos.length < antes };
    }

    // ================================================================
    // CONCILIACIÓN CON EL MAESTRO (§8)
    // ================================================================

    /** Lee un archivo maestro y devuelve la estructura interpretada. */
    function parsear_maestro(file) {
      if (!xlsx || !xlsx.parse) return { ok: false, error: 'ENV.xlsx no disponible' };
      var wb = xlsx.parse(file);
      return interpretarMaestro(wb);
    }

    /** Interpreta un workbook ya leído (hojas con filas) al formato SIGEM. */
    function interpretarMaestro(wb) {
      var sheets = wb.sheets || wb;
      var pmpName = null, regName = null, year = null;
      for (var name in sheets) {
        var mPmp = name.match(/^PMP[_-](\d{4})$/i);
        var mReg = name.match(/^Registro[_-]?MP[_-](\d{4})$/i);
        if (mPmp) { pmpName = name; year = Number(mPmp[1]); }
        if (mReg) { regName = name; year = Number(mReg[1]); }
      }
      var parsed = { ok: true, year: year, equipos: {}, pmp: {}, registro: {} };

      if (pmpName) {
        var rowsP = sheets[pmpName].rows || sheets[pmpName];
        var headP = rowsP[0] || [];
        var idxInvP = headerIndex(headP, ['N° Inventario', 'N°Inventario', 'Inventario', 'inv']);
        var idxEqP = headerIndex(headP, ['Equipo']);
        var idxServP = headerIndex(headP, ['Servicio']);
        var mesCols = {};
        for (var ci = 0; ci < headP.length; ci++) {
          var h = U.norm(headP[ci]);
          if (U.MESES.indexOf(h) >= 0) mesCols[h] = ci;
        }
        for (var r = 1; r < rowsP.length; r++) {
          var rowP = rowsP[r] || [];
          var invP = U.norm(rowP[idxInvP]);
          if (!invP) continue;
          parsed.equipos[invP] = parsed.equipos[invP] || {};
          parsed.equipos[invP].equipo = U.normOrNull(rowP[idxEqP]) || parsed.equipos[invP].equipo || null;
          if (idxServP >= 0) parsed.equipos[invP].servicio = U.normOrNull(rowP[idxServP]) || parsed.equipos[invP].servicio || null;
          parsed.pmp[invP] = {};
          for (var mm in mesCols) parsed.pmp[invP][mm] = U.normOrNull(rowP[mesCols[mm]]);
        }
      }

      if (regName) {
        var rowsR = sheets[regName].rows || sheets[regName];
        var headR = rowsR[0] || [];
        var idxInvR = headerIndex(headR, ['N° Inventario', 'N°Inventario', 'Inventario', 'inv']);
        var idxEqR = headerIndex(headR, ['Equipo']);
        // Tras inventario/equipo vienen 12 pares P/R en orden.
        var firstPair = Math.max(idxInvR, idxEqR) + 1;
        for (var rr = 1; rr < rowsR.length; rr++) {
          var rowR = rowsR[rr] || [];
          var invR = U.norm(rowR[idxInvR]);
          if (!invR) continue;
          parsed.equipos[invR] = parsed.equipos[invR] || {};
          if (!parsed.equipos[invR].equipo) parsed.equipos[invR].equipo = U.normOrNull(rowR[idxEqR]);
          parsed.registro[invR] = {};
          for (var mi = 0; mi < 12; mi++) {
            var pc = firstPair + mi * 2;
            parsed.registro[invR][U.MESES[mi]] = {
              P: U.normOrNull(rowR[pc]),
              R: U.normOrNull(rowR[pc + 1])
            };
          }
        }
      }
      return parsed;
    }

    function headerIndex(head, names) {
      for (var i = 0; i < head.length; i++) {
        var h = U.norm(head[i]).toLowerCase().replace(/\s+/g, ' ');
        for (var j = 0; j < names.length; j++) {
          if (h === names[j].toLowerCase()) return i;
        }
      }
      return -1;
    }

    function nuevoConflicto(d) {
      return {
        id: nextId('conflicto'), tipo: d.tipo, inv: d.inv, equipo: d.equipo || null,
        hoja: d.hoja || null, mes: d.mes || null, campo: d.campo || null, year: d.year || null,
        valorPrograma: d.valorPrograma !== undefined ? d.valorPrograma : null,
        valorMaestro: d.valorMaestro !== undefined ? d.valorMaestro : null,
        datosMaestro: d.datosMaestro || null, estado: C.ESTADO_CONFLICTO.PENDIENTE,
        importacionId: d.importacionId, fechaDeteccion: hoy(), accionAplicada: null
      };
    }

    function datosMaestroDe(parsed, inv) {
      var prog = {};
      if (parsed.pmp[inv]) for (var m in parsed.pmp[inv]) if (parsed.pmp[inv][m]) prog[m] = parsed.pmp[inv][m];
      var registro = parsed.registro[inv] || {};
      return {
        equipo: parsed.equipos[inv] ? parsed.equipos[inv].equipo : null,
        servicio: parsed.equipos[inv] ? parsed.equipos[inv].servicio : null,
        prog: prog, registro: registro
      };
    }

    function fechaDeMes(year, mes) {
      var mi = U.MESES.indexOf(mes);
      if (mi < 0) mi = 0;
      return year + '-' + U.pad2(mi + 1) + '-15';
    }

    /**
     * Compara el maestro con el programa. Auto-completa lo que puede,
     * oficializa/crea eventos sintéticos y genera conflictos (§8).
     */
    function comparar_maestro(parsed) {
      if (!parsed || !parsed.ok) return { ok: false, error: 'maestro no válido' };
      var imp = { id: nextId('importacion'), year: parsed.year, fecha: hoy(), ts: nowISO() };
      state.importaciones.push(imp);
      var res = { ok: true, importacionId: imp.id, conflictos: [], aplicados: [] };

      var enPrograma = {};
      for (var i = 0; i < state.equipos.length; i++) enPrograma[state.equipos[i].inv] = state.equipos[i];

      // 1. equipo_nuevo: en maestro y no en programa.
      for (var inv in parsed.equipos) {
        if (!enPrograma[inv]) {
          var c = nuevoConflicto({
            tipo: C.TIPO_CONFLICTO.NUEVO, inv: inv, equipo: parsed.equipos[inv].equipo, hoja: 'PMP',
            year: parsed.year, importacionId: imp.id, datosMaestro: datosMaestroDe(parsed, inv)
          });
          state.conflictos.push(c); res.conflictos.push(c);
        }
      }
      // 2. equipo_faltante: en programa y no en maestro (y no dado de baja).
      for (i = 0; i < state.equipos.length; i++) {
        var eq = state.equipos[i];
        if (eq.estado === E.BAJA) continue;
        if (!parsed.equipos[eq.inv]) {
          var cf = nuevoConflicto({
            tipo: C.TIPO_CONFLICTO.FALTANTE, inv: eq.inv, equipo: eq.equipo, hoja: 'PMP',
            year: parsed.year, importacionId: imp.id
          });
          state.conflictos.push(cf); res.conflictos.push(cf);
        }
      }
      // 3. celda a celda para equipos en ambos.
      for (inv in parsed.equipos) {
        if (enPrograma[inv]) compararCeldas(parsed, inv, imp, res);
      }
      commit();
      return res;
    }

    function compararCeldas(parsed, inv, imp, res) {
      var eq = getEquipo(inv);
      var m, i;
      // --- Programación (P) desde la hoja PMP ---
      var pmp = parsed.pmp[inv] || {};
      for (i = 0; i < U.MESES.length; i++) {
        m = U.MESES[i];
        var mv = pmp[m];
        if (!mv) continue;
        var pv = eq.prog && eq.prog[m] ? eq.prog[m] : null;
        if (!pv) {
          eq.prog = eq.prog || {};
          eq.prog[m] = mv;
          res.aplicados.push({ inv: inv, mes: m, campo: 'P', accion: 'auto_completar', valor: mv });
        } else if (pv !== mv) {
          var cP = nuevoConflicto({
            tipo: C.TIPO_CONFLICTO.MP_DIF, inv: inv, equipo: eq.equipo, hoja: 'PMP', mes: m, campo: 'P',
            year: parsed.year, valorPrograma: pv, valorMaestro: mv, importacionId: imp.id
          });
          state.conflictos.push(cP); res.conflictos.push(cP);
        }
      }
      // --- Resultados (R) desde la hoja Registro_MP ---
      var registro = parsed.registro[inv] || {};
      for (i = 0; i < U.MESES.length; i++) {
        m = U.MESES[i];
        var cell = registro[m];
        var rv = cell ? cell.R : null;
        if (!rv) continue;
        if (C.RESULTADOS_MP.indexOf(rv) < 0) continue; // valor de R no reconocido
        var mp = mpVigenteEnMes(inv, m);
        if (!mp) {
          // R nueva sin evento -> crear evento sintético oficial.
          crearMPSintetica(inv, m, rv, parsed.year, 'conciliacion_auto');
          res.aplicados.push({ inv: inv, mes: m, campo: 'R', accion: 'crear_sintetico', valor: rv });
        } else if (mp.resultado === rv) {
          if (mp.oficial !== 'Sí') { oficializar_evento(mp); res.aplicados.push({ inv: inv, mes: m, campo: 'R', accion: 'oficializar', valor: rv }); }
        } else {
          var cR = nuevoConflicto({
            tipo: C.TIPO_CONFLICTO.MP_DIF, inv: inv, equipo: eq.equipo, hoja: 'Registro', mes: m, campo: 'R',
            year: parsed.year, valorPrograma: mp.resultado, valorMaestro: rv, importacionId: imp.id
          });
          state.conflictos.push(cR); res.conflictos.push(cR);
        }
      }
    }

    function crearMPSintetica(inv, mes, resultado, year, origen) {
      var ev = nuevoEvento({
        inv: inv, tipo: T.MP, fecha: fechaDeMes(year || U.yearOf(hoy()), mes),
        resultado: resultado, estado: estadoEventoFromResultado(resultado, null),
        oficial: 'Sí', origen: origen || 'conciliacion'
      });
      state.eventos.push(ev);
      aplicarEfectosEvento(ev);
      return ev;
    }

    /** Escribe una R del maestro: anula las MP divergentes y oficializa/crea la coincidente. */
    function escribirRMaestro(inv, mes, valor, year) {
      var mp = mpVigenteEnMes(inv, mes);
      if (mp && mp.resultado !== valor) {
        anular_evento({ evento: mp, motivo: 'Conciliación: difiere del maestro' });
        mp = null;
      }
      if (!mp) {
        // ¿existe borrador con ese valor? (raro tras anular) -> oficializar; si no, crear.
        crearMPSintetica(inv, mes, valor, year, 'conciliacion');
      } else if (mp.oficial !== 'Sí') {
        oficializar_evento(mp);
      }
    }

    function altaDesdeMaestro(c) {
      var dm = c.datosMaestro || {};
      var r = alta_equipo({ inv: c.inv, equipo: dm.equipo, servicio: dm.servicio, prog: U.clone(dm.prog || {}) });
      if (!r.ok) return r;
      // Crear eventos sintéticos para cada R del maestro.
      if (dm.registro) {
        for (var m in dm.registro) {
          var rv = dm.registro[m] ? dm.registro[m].R : null;
          if (rv && C.RESULTADOS_MP.indexOf(rv) >= 0) crearMPSintetica(c.inv, m, rv, c.year, 'conciliacion');
        }
      }
      recompute(c.inv);
      return r;
    }

    function resolver_conflicto(ref, accion) {
      var c = (ref && typeof ref === 'object' && ref.id != null) ? (getConflicto(ref.id) || ref) : getConflicto(ref);
      if (!c) return { ok: false, error: 'Conflicto no existe' };
      var A = C.ACCION_CONFLICTO;
      if (accion === A.POSPONER) { c.estado = C.ESTADO_CONFLICTO.POSPUESTO; commit(); return { ok: true, conflicto: c }; }

      if (c.tipo === C.TIPO_CONFLICTO.NUEVO) {
        if (accion === A.ACEPTAR) { altaDesdeMaestro(c); c.estado = C.ESTADO_CONFLICTO.RES_MAESTRO; c.accionAplicada = 'alta'; }
        else { c.estado = C.ESTADO_CONFLICTO.RES_PROGRAMA; c.accionAplicada = 'ignorar'; }
      } else if (c.tipo === C.TIPO_CONFLICTO.FALTANTE) {
        if (accion === A.ACEPTAR) {
          dar_de_baja({ inv: c.inv, motivo: 'Conciliación: ausente en maestro ' + c.year });
          c.estado = C.ESTADO_CONFLICTO.RES_MAESTRO; c.accionAplicada = 'baja';
        } else { c.estado = C.ESTADO_CONFLICTO.RES_PROGRAMA; c.accionAplicada = 'mantener'; }
      } else { // mp_diferencia
        resolverMpDif(c, accion);
      }
      commit();
      return { ok: true, conflicto: c };
    }

    function resolverMpDif(c, accion) {
      var A = C.ACCION_CONFLICTO;
      var eq = getEquipo(c.inv);
      if (accion === A.MANTENER) {
        // conserva la app; si una MP vigente coincide con el maestro, oficializa.
        if (c.campo === 'R') {
          var mp = mpVigenteEnMes(c.inv, c.mes);
          if (mp && mp.resultado === c.valorMaestro && mp.oficial !== 'Sí') oficializar_evento(mp);
        }
        c.estado = C.ESTADO_CONFLICTO.RES_PROGRAMA; c.accionAplicada = 'mantener_programa';
        return;
      }
      // aceptar_maestro | manual: escribe el valor del maestro.
      if (c.campo === 'P') {
        eq.prog = eq.prog || {};
        eq.prog[c.mes] = c.valorMaestro;
        recompute(c.inv);
      } else { // R
        escribirRMaestro(c.inv, c.mes, c.valorMaestro, c.year);
      }
      c.estado = (accion === A.MANUAL) ? C.ESTADO_CONFLICTO.RES_MANUAL : C.ESTADO_CONFLICTO.RES_MAESTRO;
      c.accionAplicada = accion;
    }

    // ================================================================
    // NORMALIZACIÓN / BOOTSTRAP / PERSISTENCIA
    // ================================================================
    function normalizarEquipo(e) {
      var eq = {
        inv: U.norm(e.inv), id: e.id || null, equipo: U.norm(e.equipo),
        fam: U.normOrNull(e.fam), servicio: U.normOrNull(e.servicio), unidad: U.normOrNull(e.unidad),
        ubic: U.normOrNull(e.ubic), proc: U.normOrNull(e.proc), marca: U.normOrNull(e.marca),
        modelo: U.normOrNull(e.modelo), serie: U.normOrNull(e.serie), ano: U.normOrNull(e.ano),
        vur: U.normOrNull(e.vur), clasif: U.normOrNull(e.clasif), freq: U.normOrNull(e.freq),
        carpeta: U.normOrNull(e.carpeta),
        estado: e.estado || E.DESCONOCIDO, estadoDesde: e.estadoDesde || null, subestado: e.subestado || null,
        encargado: U.normOrNull(e.encargado), notas: e.notas || [],
        prog: e.prog || {}, registro: e.registro || {}, adjuntos: e.adjuntos || []
      };
      return eq;
    }
    function normalizarEvento(ev) { return nuevoEvento(ev); }
    function normalizarPendiente(p) { return nuevoPendiente(p); }
    function normalizarTarea(t) {
      return {
        id: t.id || null, pendId: t.pendId, inv: t.inv, equipo: t.equipo || null,
        desc: t.desc || '', estado: t.estado || C.ESTADO_TAREA.ABIERTO, fechaCierre: t.fechaCierre || null
      };
    }

    function asegurarIds() {
      var i;
      for (i = 0; i < state.equipos.length; i++) if (!state.equipos[i].id) state.equipos[i].id = nextId('equipo');
      for (i = 0; i < state.eventos.length; i++) if (state.eventos[i].id == null) state.eventos[i].id = nextId('evento');
      for (i = 0; i < state.pendientes.length; i++) if (state.pendientes[i].id == null) state.pendientes[i].id = nextId('pend');
      for (i = 0; i < state.tareas.length; i++) if (state.tareas[i].id == null) state.tareas[i].id = nextId('tarea');
    }

    function bootstrapDatos(seed) {
      state = nuevoEstado();
      seed = seed || {};
      if (seed.ejecutores && seed.ejecutores.length) state.ejecutores = seed.ejecutores.slice();
      var i;
      for (i = 0; i < (seed.equipos || []).length; i++) {
        var eq = normalizarEquipo(seed.equipos[i]);
        state.equipos.push(eq);
        if (eq.id) state.counters.equipo = Math.max(state.counters.equipo, eq.id);
      }
      for (i = 0; i < (seed.eventos || []).length; i++) {
        var ev = normalizarEvento(seed.eventos[i]);
        state.eventos.push(ev);
        if (ev.id) state.counters.evento = Math.max(state.counters.evento, ev.id);
      }
      for (i = 0; i < (seed.pendientes || []).length; i++) {
        var p = normalizarPendiente(seed.pendientes[i]);
        state.pendientes.push(p);
        if (p.id) state.counters.pend = Math.max(state.counters.pend, p.id);
      }
      for (i = 0; i < (seed.tareas || []).length; i++) {
        var t = normalizarTarea(seed.tareas[i]);
        state.tareas.push(t);
        if (t.id) state.counters.tarea = Math.max(state.counters.tarea, t.id);
      }
      for (i = 0; i < (seed.contactos || []).length; i++) {
        var c = seed.contactos[i];
        if (c.id == null) c.id = nextId('contacto'); else state.counters.contacto = Math.max(state.counters.contacto, c.id);
        state.contactos.push(c);
      }
      asegurarIds();
      recomputeAll(); // reconstruye ciclos, recalcula estados y carta gantt (§11)
      commit();
      return getState();
    }

    function migrar(data) {
      var base = nuevoEstado();
      for (var k in base) {
        if (data[k] === undefined) data[k] = base[k];
      }
      // mezcla de contadores por si faltan claves.
      for (var ck in base.counters) if (data.counters[ck] === undefined) data.counters[ck] = base.counters[ck];
      data.version = C.SCHEMA_VERSION;
      return data;
    }

    function serializable() {
      return {
        version: state.version, equipos: state.equipos, eventos: state.eventos, ciclos: state.ciclos,
        pendientes: state.pendientes, tareas: state.tareas, asignacionesMP: state.asignacionesMP,
        conflictos: state.conflictos, contactos: state.contactos, importaciones: state.importaciones,
        audit: state.audit, ejecutores: state.ejecutores, counters: state.counters, prefs: state.prefs
      };
    }

    function podarConflictosResueltos() {
      state.conflictos = state.conflictos.filter(function (c) { return c.estado === C.ESTADO_CONFLICTO.PENDIENTE || c.estado === C.ESTADO_CONFLICTO.POSPUESTO; });
    }

    function save() {
      var json = JSON.stringify(serializable());
      var payload = (compressor && compressor.compress) ? 'LZv1:' + compressor.compress(json) : json;
      state.prefs.updated = nowISO();
      try {
        storage.setItem(KEY_DATA, payload);
        storage.setItem(KEY_BACKUP, payload);
        return { ok: true, bytes: payload.length };
      } catch (e) {
        podarConflictosResueltos();
        try {
          payload = (compressor && compressor.compress) ? 'LZv1:' + compressor.compress(JSON.stringify(serializable())) : JSON.stringify(serializable());
          storage.setItem(KEY_DATA, payload);
          notify('warn', 'Almacenamiento ajustado: se podaron conflictos resueltos.');
          return { ok: true, bytes: payload.length, podado: true };
        } catch (e2) {
          notify('error', 'No se pudo guardar: almacenamiento lleno.');
          return { ok: false, error: 'almacenamiento lleno' };
        }
      }
    }

    function load() {
      var raw = storage.getItem(KEY_DATA);
      if (!raw) return { ok: false, vacio: true };
      var json;
      if (raw.indexOf('LZv1:') === 0) {
        json = (compressor && compressor.decompress) ? compressor.decompress(raw.slice(5)) : null;
      } else {
        json = raw;
      }
      if (!json) return { ok: false, error: 'no se pudo descomprimir' };
      var data;
      try { data = JSON.parse(json); } catch (e) { return { ok: false, error: 'JSON inválido' }; }
      state = migrar(data);
      recomputeAll();
      commit();
      return { ok: true };
    }

    // ================================================================
    // INVARIANTES (§10) — verificación de correctitud
    // ================================================================
    function validarInvariantes() {
      var errores = [];
      var i, j;
      // 1. estado derivado.
      for (i = 0; i < state.equipos.length; i++) {
        var eq = state.equipos[i];
        var esperado = computeEstado(eq.inv).estado;
        if (eq.estado !== esperado) errores.push('Inv1: ' + eq.inv + ' estado=' + eq.estado + ' esperado=' + esperado);
      }
      // 2. IDs únicos de evento y pendiente.
      errores = errores.concat(idsUnicos(state.eventos, 'evento'));
      errores = errores.concat(idsUnicos(state.pendientes, 'pendiente'));
      // 3. ningún ciclo abierto con equipo operativo o en baja.
      for (i = 0; i < state.ciclos.length; i++) {
        var c = state.ciclos[i];
        if (c.estado === EC.ABIERTO) {
          var e2 = getEquipo(c.inv);
          if (e2 && (e2.estado === E.OPERATIVO || e2.estado === E.BAJA)) errores.push('Inv3: ciclo ' + c.id + ' abierto con equipo ' + e2.estado);
        }
      }
      // 5. pendiente cerrado => fechaCierre; reabierto => sin fechaCierre.
      for (i = 0; i < state.pendientes.length; i++) {
        var p = state.pendientes[i];
        if (p.anulado) continue;
        if (p.estado === EP.CERRADO && !p.fechaCierre) errores.push('Inv5: pendiente ' + p.id + ' cerrado sin fechaCierre');
        if (p.estado !== EP.CERRADO && p.fechaCierre) errores.push('Inv5: pendiente ' + p.id + ' abierto con fechaCierre');
      }
      // 6. una sola MP vigente por equipo y mes.
      var vistos = {};
      for (i = 0; i < state.eventos.length; i++) {
        var ev = state.eventos[i];
        if (ev.tipo !== T.MP || ev.anulado) continue;
        var key = ev.inv + '|' + U.mesCode(ev.fecha);
        if (vistos[key]) errores.push('Inv6: MP duplicada vigente ' + key);
        vistos[key] = true;
      }
      return errores;
    }
    function idsUnicos(arr, etiqueta) {
      var vistos = {}, errs = [];
      for (var i = 0; i < arr.length; i++) {
        if (vistos[arr[i].id]) errs.push('Inv2: id ' + etiqueta + ' duplicado ' + arr[i].id);
        vistos[arr[i].id] = true;
      }
      return errs;
    }

    // ================================================================
    // COMMIT / consultas
    // ================================================================
    function commit() {
      rev++;
      if (state.prefs && state.prefs.autosave) save();
      try { onChange(state, rev); } catch (e) { /* la UI no debe romper el motor */ }
    }
    function getState() { return state; }
    function getRev() { return rev; }

    // Consultas de conveniencia (la capa visual las usa; no son del contrato).
    function listarEquipos() { return state.equipos.slice(); }
    function equiposPorEstado(estado) { return state.equipos.filter(function (e) { return e.estado === estado; }); }
    function eventosDeEquipo(inv) { return eventosDe(inv).slice().sort(U.cmpFechaTs); }
    function pendientesAbiertos() { return state.pendientes.filter(function (p) { return !p.anulado && p.estado !== EP.CERRADO; }); }
    function ciclosAbiertos() { return state.ciclos.filter(function (c) { return c.estado === EC.ABIERTO; }); }
    function conflictosPendientes() { return state.conflictos.filter(function (c) { return c.estado === C.ESTADO_CONFLICTO.PENDIENTE; }); }

    // ---- Superficie pública (§2 / §7) -------------------------------
    return {
      // núcleo
      getState: getState, getRev: getRev, bootstrapDatos: bootstrapDatos, save: save, load: load,
      recalcEstadoEquipo: recalcEstadoEquipo, aplicarEfectosEvento: aplicarEfectosEvento,
      computeEstado: computeEstado, recompute: recompute, recomputeAll: recomputeAll,
      validarInvariantes: validarInvariantes,
      // MP
      registrar_MP: registrar_MP, corregir_MP: corregir_MP,
      registrar_MP_masiva: registrar_MP_masiva, consolidar_MP_duplicadas: consolidar_MP_duplicadas,
      // eventos
      crear_evento: crear_evento, oficializar_evento: oficializar_evento,
      editar_evento: editar_evento, anular_evento: anular_evento,
      // pendientes / tareas
      crear_pendiente: crear_pendiente, actualizar_pendiente: actualizar_pendiente,
      cerrar_pendiente: cerrar_pendiente, reabrir_pendiente: reabrir_pendiente, anular_pendiente: anular_pendiente,
      agregar_tarea: agregar_tarea, toggle_tarea: toggle_tarea,
      agregar_seguimiento: agregar_seguimiento, registrar_gestion_equipo: registrar_gestion_equipo,
      // equipo
      asignar_encargado: asignar_encargado, agregar_nota_equipo: agregar_nota_equipo,
      dar_de_baja: dar_de_baja, alta_equipo: alta_equipo,
      // adjuntos
      agregar_adjunto: agregar_adjunto, eliminar_adjunto: eliminar_adjunto, listar_adjuntos: listar_adjuntos,
      // contactos
      agregar_contacto: agregar_contacto, actualizar_contacto: actualizar_contacto, eliminar_contacto: eliminar_contacto,
      // conciliación
      parsear_maestro: parsear_maestro, interpretarMaestro: interpretarMaestro,
      comparar_maestro: comparar_maestro, resolver_conflicto: resolver_conflicto,
      // consultas
      getEquipo: getEquipo, getEvento: getEvento, getPendiente: getPendiente, getConflicto: getConflicto,
      listarEquipos: listarEquipos, equiposPorEstado: equiposPorEstado, eventosDeEquipo: eventosDeEquipo,
      pendientesAbiertos: pendientesAbiertos, ciclosAbiertos: ciclosAbiertos, conflictosPendientes: conflictosPendientes
    };
  }

  return { createEngine: createEngine, nuevoEstado: nuevoEstado, memStorage: memStorage };
});
