/**
 * SIGEM · Datos semilla (§11).
 *
 * Expone SEED = { ejecutores, equipos[], eventos[], pendientes[], tareas[], contactos[] }
 * con datos representativos y ANONIMIZADOS de un hospital. Al arrancar, el motor
 * parte de la semilla, reconstruye los ciclos desde los eventos, recalcula
 * estados y carta gantt, y normaliza descriptivos.
 *
 * Los estados y la carta gantt NO se incluyen: son derivados. Sí se incluyen los
 * pendientes (manuales y los automáticos coherentes con sus eventos de origen).
 */
;(function (root, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.SIGEM = root.SIGEM || {};
    root.SIGEM.Seed = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function ts(s) { return '2026-01-01T00:00:' + (s < 10 ? '0' + s : s) + '.000Z'; }

  var equipos = [
    { inv: 'INV-001', id: 1, equipo: 'Monitor multiparámetros', fam: 'Monitorización', servicio: 'UCI', marca: 'Philips', modelo: 'IntelliVue MX450', serie: 'DE12345', ano: '2019', clasif: 'Crítico', encargado: 'María González', prog: { Ene: 'X', Jun: 'X' } },
    { inv: 'INV-002', id: 2, equipo: 'Ventilador mecánico', fam: 'Soporte vital', servicio: 'Pabellón', marca: 'Dräger', modelo: 'Evita V300', serie: 'DR98765', ano: '2020', clasif: 'Crítico', prog: { Mar: 'X', Sep: 'X' } },
    { inv: 'INV-003', id: 3, equipo: 'Desfibrilador', fam: 'Cardiología', servicio: 'Urgencia', marca: 'Zoll', modelo: 'R Series', serie: 'ZO55512', ano: '2018', clasif: 'Crítico', prog: { Ene: 'X' } },
    { inv: 'INV-004', id: 4, equipo: 'Bomba de infusión', fam: 'Infusión', servicio: 'UCI', marca: 'B.Braun', modelo: 'Infusomat Space', serie: 'BB22items', ano: '2021', clasif: 'Importante', prog: { Feb: 'X', Ago: 'X' } },
    { inv: 'INV-005', id: 5, equipo: 'Electrobisturí', fam: 'Cirugía', servicio: 'Pabellón', marca: 'Valleylab', modelo: 'Force FX', serie: 'VL10090', ano: '2017', clasif: 'Crítico', prog: { Abr: 'X' } },
    { inv: 'INV-006', id: 6, equipo: 'Incubadora neonatal', fam: 'Neonatología', servicio: 'Neonatología', marca: 'GE', modelo: 'Giraffe', serie: 'GE77001', ano: '2020', clasif: 'Crítico', prog: { May: 'X', Nov: 'X' } },
    { inv: 'INV-007', id: 7, equipo: 'Máquina de anestesia', fam: 'Anestesia', servicio: 'Pabellón', marca: 'Mindray', modelo: 'WATO EX-65', serie: 'MR30210', ano: '2019', clasif: 'Crítico', prog: { Mar: 'X' } },
    { inv: 'INV-008', id: 8, equipo: 'Ecógrafo', fam: 'Imagenología', servicio: 'Imagenología', marca: 'Samsung', modelo: 'HS50', serie: 'SM44120', ano: '2022', clasif: 'Importante', prog: { Jun: 'X' } },
    { inv: 'INV-009', id: 9, equipo: 'Bomba de jeringa', fam: 'Infusión', servicio: 'UCI', marca: 'B.Braun', modelo: 'Perfusor Space', serie: 'BB55321', ano: '2021', clasif: 'Importante', prog: { Feb: 'X' } },
    { inv: 'INV-010', id: 10, equipo: 'Central de monitoreo', fam: 'Monitorización', servicio: 'UCI', marca: 'Philips', modelo: 'PIIC iX', serie: 'PH90011', ano: '2015', clasif: 'Importante', prog: { Ene: 'X' } }
  ];

  var eventos = [
    // INV-001: MP de enero OK.
    { id: 1, inv: 'INV-001', tipo: 'Mantención preventiva', fecha: '2026-01-15', resultado: 'Si', estado: 'operativo', ejecutor: 'María González', oficial: 'Sí', obs: 'MP anual sin novedades', ts: ts(1) },
    // INV-002: MP de marzo OK.
    { id: 2, inv: 'INV-002', tipo: 'Mantención preventiva', fecha: '2026-03-12', resultado: 'Si', estado: 'operativo', ejecutor: 'Pedro Soto', oficial: 'Sí', ts: ts(2) },
    // INV-003: MP de enero con causal C3 (no operativo, espera repuestos).
    { id: 3, inv: 'INV-003', tipo: 'Mantención preventiva', fecha: '2026-01-20', resultado: 'C3', ejecutor: 'Diego Rojas', oficial: 'Sí', obs: 'Falla módulo de carga; se solicitan repuestos', ts: ts(3) },
    // INV-004: ciclo correctivo CERRADO (solicitud -> envío -> recepción operativo).
    { id: 4, inv: 'INV-004', tipo: 'Solicitud de trabajo', fecha: '2026-02-05', estado: 'no operativo', oficial: 'Sí', obs: 'No enciende', ts: ts(4) },
    { id: 5, inv: 'INV-004', tipo: 'Envío a servicio técnico', fecha: '2026-02-06', folio: 'F-2026-004', empresa: 'B.Braun Chile', oficial: 'Sí', ts: ts(5) },
    { id: 6, inv: 'INV-004', tipo: 'Recepción', fecha: '2026-02-20', estado: 'operativo', folio: 'F-2026-004', oficial: 'Sí', obs: 'Reparado y probado', ts: ts(6) },
    // INV-005: MP de abril con causal C6 (sin cambio de estado; reprogramación a 30 días).
    { id: 7, inv: 'INV-005', tipo: 'Mantención preventiva', fecha: '2026-04-10', resultado: 'C6', ejecutor: 'Servicio Técnico Externo', oficial: 'Sí', obs: 'ST externo no disponible esta semana', ts: ts(7) },
    // INV-006: MP de mayo OK.
    { id: 8, inv: 'INV-006', tipo: 'Mantención preventiva', fecha: '2026-05-08', resultado: 'Si', estado: 'operativo', ejecutor: 'Carla Muñoz', oficial: 'Sí', ts: ts(8) },
    // INV-007: ciclo correctivo ABIERTO, equipo enviado a servicio técnico.
    { id: 9, inv: 'INV-007', tipo: 'Solicitud de trabajo', fecha: '2026-06-01', estado: 'no operativo', oficial: 'Sí', obs: 'Fuga en circuito', ts: ts(9) },
    { id: 10, inv: 'INV-007', tipo: 'Envío a servicio técnico', fecha: '2026-06-02', folio: 'F-2026-007', empresa: 'Mindray', oficial: 'Sí', ts: ts(10) },
    // INV-009: MP de febrero "Si" pero con indicación de no operativo.
    { id: 11, inv: 'INV-009', tipo: 'Mantención preventiva', fecha: '2026-02-14', resultado: 'Si', estado: 'no operativo', ejecutor: 'Francisca Díaz', oficial: 'Sí', obs: 'Operativa con observación: batería al 60%', ts: ts(11) },
    // INV-010: equipo dado de baja en marzo.
    { id: 12, inv: 'INV-010', tipo: 'Mantención preventiva', fecha: '2026-03-03', resultado: 'Baja', estado: 'baja', ejecutor: 'Juan Pérez', oficial: 'Sí', obs: 'Obsolescencia; reemplazado', ts: ts(12) }
  ];

  var pendientes = [
    // Auto: reprogramación de INV-003 (causal C3, sin plazo).
    { id: 1, inv: 'INV-003', tipo: 'reprogramacion', desc: 'Reprogramar MP de Ene — causal C3: Equipo no operativo, espera de repuestos/accesorios', estado: 'en_proceso', ejecutor: 'Diego Rojas', fechaCrea: '2026-01-20', eventoOrigen: 3, origen: 'auto_mp_causal', seguimientos: [{ autor: 'Diego Rojas', fecha: '2026-02-01', texto: 'Repuestos cotizados, en espera de OC' }] },
    // Auto: reprogramación de INV-005 (causal C6, vence a 30 días).
    { id: 2, inv: 'INV-005', tipo: 'reprogramacion', desc: 'Reprogramar MP de Abr — causal C6: No disponibilidad de servicio técnico externo', estado: 'no_iniciado', ejecutor: 'Servicio Técnico Externo', fechaCrea: '2026-04-10', proxRecord: '2026-05-10', eventoOrigen: 7, origen: 'auto_mp_causal' },
    // Manual: documento faltante con subtareas (INV-008).
    { id: 3, inv: 'INV-008', tipo: 'documento_faltante', desc: 'Falta protocolo de puesta en marcha y certificado de calibración', estado: 'en_proceso', ejecutor: 'Carla Muñoz', fechaCrea: '2026-05-20', tareas: [1, 2], origen: 'manual' },
    // Manual: recomendación técnica (INV-001).
    { id: 4, inv: 'INV-001', tipo: 'recomendacion_tecnica', desc: 'Recomendación del fabricante: actualizar firmware a v2.3', estado: 'no_iniciado', fechaCrea: '2026-01-16', origen: 'manual' }
  ];

  var tareas = [
    { id: 1, pendId: 3, inv: 'INV-008', equipo: 'Ecógrafo', desc: 'Solicitar manual de servicio al proveedor', estado: 'abierto' },
    { id: 2, pendId: 3, inv: 'INV-008', equipo: 'Ecógrafo', desc: 'Adjuntar certificado de calibración', estado: 'cerrado', fechaCierre: '2026-05-28' }
  ];

  var contactos = [
    { id: 1, servicio: 'UCI', nombre: 'Ana', apellido: 'Riquelme', anexo: '2451', correo: 'ana.riquelme@hospital.cl', cargo: 'Enfermera supervisora' },
    { id: 2, servicio: 'Pabellón', nombre: 'Luis', apellido: 'Carrasco', anexo: '2310', correo: 'luis.carrasco@hospital.cl', cargo: 'Arsenalero' },
    { id: 3, servicio: 'Servicio Técnico', nombre: 'Soporte', apellido: 'Mindray', anexo: '-', correo: 'soporte@mindray.cl', cargo: 'Ingeniería de servicio' }
  ];

  var ejecutores = ['Juan Pérez', 'María González', 'Pedro Soto', 'Carla Muñoz', 'Diego Rojas', 'Francisca Díaz', 'Servicio Técnico Externo'];

  return { ejecutores: ejecutores, equipos: equipos, eventos: eventos, pendientes: pendientes, tareas: tareas, contactos: contactos };
});
