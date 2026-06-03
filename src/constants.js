/**
 * SIGEM · Catálogos y constantes del dominio (§5 de la especificación).
 *
 * Módulo de datos puros, sin estado ni dependencias. Funciona en Node
 * (module.exports) y en navegador (global SIGEM.Constants), de modo que el
 * mismo archivo sirve para las pruebas y para el build de un único HTML.
 */
;(function (root, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.SIGEM = root.SIGEM || {};
    root.SIGEM.Constants = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Versión del esquema de datos persistido (para migraciones, §9).
  var SCHEMA_VERSION = 1;

  var MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  // Etiquetas EXACTAS de los tipos de evento (§5). Se usan como valor en datos.
  var TIPOS_EVENTO = {
    SOLICITUD: 'Solicitud de trabajo',
    VISITA: 'Visita técnica',
    OC: 'Orden de Compra',
    ENVIO: 'Envío a servicio técnico',
    RECEPCION: 'Recepción',
    REPARACION: 'Reparación',
    MP: 'Mantención preventiva'
  };
  var TIPOS_EVENTO_LIST = [
    TIPOS_EVENTO.SOLICITUD, TIPOS_EVENTO.VISITA, TIPOS_EVENTO.OC,
    TIPOS_EVENTO.ENVIO, TIPOS_EVENTO.RECEPCION, TIPOS_EVENTO.REPARACION, TIPOS_EVENTO.MP
  ];

  var RESULTADOS_MP = ['Si', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'FS', 'NU', 'Baja', 'No'];

  // Causales C1–C8: descripción y si obligan a reprogramar dentro de 30 días.
  var CAUSALES = {
    C1: { desc: 'Imposibilidad de desocupar el equipo del paciente', reprog30: true },
    C2: { desc: 'Equipo en servicio técnico', reprog30: false },
    C3: { desc: 'Equipo no operativo, espera de repuestos/accesorios', reprog30: false },
    C4: { desc: 'Equipo en préstamo a otro hospital', reprog30: false },
    C5: { desc: 'No disponibilidad de HH funcionario (carga laboral)', reprog30: true },
    C6: { desc: 'No disponibilidad de servicio técnico externo', reprog30: true },
    C7: { desc: 'Ausencia funcionario > 15 días', reprog30: true },
    C8: { desc: 'Contingencia hospitalaria', reprog30: true }
  };

  var ESTADOS = {
    DESCONOCIDO: 'desconocido',
    OPERATIVO: 'operativo',
    NO_OPERATIVO: 'no_operativo',
    EN_ST: 'en_servicio_tecnico',
    BAJA: 'baja'
  };
  var ESTADOS_LIST = [ESTADOS.DESCONOCIDO, ESTADOS.OPERATIVO, ESTADOS.NO_OPERATIVO, ESTADOS.EN_ST, ESTADOS.BAJA];

  // resultado MP -> estado del equipo (null = no cambia el estado).
  // "Si" se maneja aparte (operativo, salvo indicación "no operativo").
  // C1, C4–C8 y "No" no cambian el estado.
  var MAPA_CAUSAL_ESTADO = {
    C2: ESTADOS.EN_ST,
    C3: ESTADOS.NO_OPERATIVO,
    FS: ESTADOS.NO_OPERATIVO,
    NU: ESTADOS.NO_OPERATIVO,
    Baja: ESTADOS.BAJA
  };

  // evento.estado (texto con espacios, §4) -> estado enum del equipo.
  var ESTADO_EVENTO_A_ENUM = {
    'operativo': ESTADOS.OPERATIVO,
    'no operativo': ESTADOS.NO_OPERATIVO,
    'en servicio técnico': ESTADOS.EN_ST,
    'en servicio tecnico': ESTADOS.EN_ST,
    'baja': ESTADOS.BAJA
  };
  var ENUM_A_ESTADO_EVENTO = {};
  ENUM_A_ESTADO_EVENTO[ESTADOS.OPERATIVO] = 'operativo';
  ENUM_A_ESTADO_EVENTO[ESTADOS.NO_OPERATIVO] = 'no operativo';
  ENUM_A_ESTADO_EVENTO[ESTADOS.EN_ST] = 'en servicio técnico';
  ENUM_A_ESTADO_EVENTO[ESTADOS.BAJA] = 'baja';

  var SUBESTADOS_NO_OP = ['esperando_visita_tecnica', 'esperando_cotizacion', 'esperando_OC', 'esperando_repuestos', 'en_reparacion_interna', 'otro'];
  var SUBESTADOS_ST = ['enviado', 'cotizacion_pendiente', 'OC_emitida', 'en_reparacion_externa', 'despachado_de_regreso'];

  var TIPO_PENDIENTE = ['documento_faltante', 'firma_faltante', 'reprogramacion', 'recomendacion_tecnica', 'pauta_monitoreo', 'gestion_general', 'seguimiento'];

  // Códigos de programación que cuentan como "programado" (§5).
  var CODIGOS_PROG = ['X', 'R', 'RA', 'PM'];

  var ESTADO_PENDIENTE = { NO_INICIADO: 'no_iniciado', EN_PROCESO: 'en_proceso', CERRADO: 'cerrado' };
  var ESTADO_TAREA = { ABIERTO: 'abierto', CERRADO: 'cerrado' };
  var ESTADO_CICLO = { ABIERTO: 'abierto', CERRADO: 'cerrado', ANULADO: 'anulado' };

  var TIPO_CONFLICTO = { NUEVO: 'equipo_nuevo', FALTANTE: 'equipo_faltante', MP_DIF: 'mp_diferencia' };
  var ESTADO_CONFLICTO = {
    PENDIENTE: 'pendiente', POSPUESTO: 'pospuesto',
    RES_MAESTRO: 'resuelto_maestro', RES_MANUAL: 'resuelto_manual', RES_PROGRAMA: 'resuelto_programa'
  };
  var ACCION_CONFLICTO = { ACEPTAR: 'aceptar_maestro', MANUAL: 'manual', MANTENER: 'mantener_programa', POSPONER: 'posponer' };

  var ORIGEN_PENDIENTE = { MANUAL: 'manual', AUTO: 'auto_mp_causal' };

  // Lista cerrada de ejecutores (personas). El seed puede ampliarla.
  var EJECUTORES = [
    'Juan Pérez', 'María González', 'Pedro Soto', 'Carla Muñoz',
    'Diego Rojas', 'Francisca Díaz', 'Servicio Técnico Externo'
  ];

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    MESES: MESES,
    TIPOS_EVENTO: TIPOS_EVENTO,
    TIPOS_EVENTO_LIST: TIPOS_EVENTO_LIST,
    RESULTADOS_MP: RESULTADOS_MP,
    CAUSALES: CAUSALES,
    ESTADOS: ESTADOS,
    ESTADOS_LIST: ESTADOS_LIST,
    MAPA_CAUSAL_ESTADO: MAPA_CAUSAL_ESTADO,
    ESTADO_EVENTO_A_ENUM: ESTADO_EVENTO_A_ENUM,
    ENUM_A_ESTADO_EVENTO: ENUM_A_ESTADO_EVENTO,
    SUBESTADOS_NO_OP: SUBESTADOS_NO_OP,
    SUBESTADOS_ST: SUBESTADOS_ST,
    TIPO_PENDIENTE: TIPO_PENDIENTE,
    CODIGOS_PROG: CODIGOS_PROG,
    ESTADO_PENDIENTE: ESTADO_PENDIENTE,
    ESTADO_TAREA: ESTADO_TAREA,
    ESTADO_CICLO: ESTADO_CICLO,
    TIPO_CONFLICTO: TIPO_CONFLICTO,
    ESTADO_CONFLICTO: ESTADO_CONFLICTO,
    ACCION_CONFLICTO: ACCION_CONFLICTO,
    ORIGEN_PENDIENTE: ORIGEN_PENDIENTE,
    EJECUTORES: EJECUTORES
  };
});
