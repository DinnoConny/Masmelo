import { L, P, E, C, R, F, S } from '../path.js';

const bolt = (x, y, s) => P(x + 0.56 * s, y, x + 0.16 * s, y + 0.56 * s, x + 0.46 * s, y + 0.56 * s, x + 0.38 * s, y + s, x + 0.84 * s, y + 0.4 * s, x + 0.54 * s, y + 0.4 * s);
const led = (x, y) => F(C(x, y, 2.6));
const text = (x, y, ...widths) => widths.map((w, i) => S(L(x, y + i * 10, x + w, y + i * 10)));
const drum = (x, y, w, h, ry) => [E(x + w / 2, y + ry, w / 2, ry), `M${x} ${y + ry}V${y + h - ry}A${w / 2} ${ry} 0 0 0 ${x + w} ${y + h - ry}V${y + ry}`];
const ring = (x, y, w, ry) => `M${x} ${y}A${w / 2} ${ry} 0 0 0 ${x + w} ${y}`;
const head = (x, y, deg, s = 9) => {
  const a = (deg * Math.PI) / 180;
  return L(x - s * Math.cos(a + 0.65), y - s * Math.sin(a + 0.65), x, y, x - s * Math.cos(a - 0.65), y - s * Math.sin(a - 0.65));
};

export const software = {
  id: 'software', name: 'Diagramas de software', description: 'UML, flujo e infraestructura', size: 2, ref: 100,
  objects: [
    ['Actor', 'uml persona caso de uso', C(50, 16, 13), L(50, 29, 50, 64), L(24, 42, 76, 42), L(27, 97, 50, 64, 73, 97)],
    ['Caso de uso', 'uml elipse', E(50, 50, 50, 29), text(28, 46, 44), text(36, 56, 28)],
    ['Clase', 'uml objeto tabla', R(10, 4, 80, 92), L(10, 26, 90, 26), L(10, 60, 90, 60), S(L(32, 15, 68, 15)), text(18, 37, 50, 38), text(18, 72, 42, 56)],
    ['Interfaz UML', 'uml contrato piruleta', R(40, 24, 60, 52), L(40, 50, 21, 50), C(12, 50, 9), text(52, 46, 36, 24)],
    ['Paquete', 'uml módulo carpeta', R(0, 30, 100, 58), L(0, 30, 0, 14, 42, 14, 42, 30)],
    ['Base de datos', 'almacén sql tabla datos', drum(14, 4, 72, 92, 13), ring(14, 39, 72, 13), ring(14, 61, 72, 13)],
    ['Servidor', 'rack máquina backend', [8, 38, 68].map((y) => [R(8, y, 84, 24, 5), led(20, y + 12), led(30, y + 12), S(L(54, y + 12, 82, y + 12))])],
    ['Nube', 'cloud internet red', 'M26 80C10 80 2 70 2 58C2 46 11 38 22 37C24 22 36 14 49 14C62 14 72 22 75 34C89 34 98 44 98 57C98 70 89 80 75 80Z'],
    ['API', 'servicio interfaz endpoint rest', R(6, 22, 88, 56, 12), L(22, 62, 31, 38, 40, 62), L(25.4, 53, 36.6, 53), 'M50 62V38H57A7.5 7.5 0 0 1 57 53H50', L(76, 38, 76, 62)],
    ['Cliente', 'escritorio pc monitor ordenador', R(2, 10, 96, 62, 6), L(40, 72, 36, 90), L(60, 72, 64, 90), L(26, 90, 74, 90), S(L(2, 60, 98, 60))],
    ['Portátil', 'laptop cliente ordenador', R(14, 16, 72, 50, 5), P(14, 66, 86, 66, 100, 84, 0, 84), S(L(40, 76, 60, 76))],
    ['Móvil', 'teléfono celular cliente app', R(24, 2, 52, 96, 9), L(43, 11, 57, 11), S(L(41, 90, 59, 90))],
    ['Navegador', 'web ventana página frontend', R(0, 10, 100, 80, 7), L(0, 29, 100, 29), led(9, 19.5), led(18, 19.5), led(27, 19.5), S(R(37, 15, 55, 9, 4.5)), L(41, 48, 30, 59, 41, 70), L(59, 48, 70, 59, 59, 70)],
    ['Cola', 'mensajes queue broker kafka', 'M14 26H86A10 24 0 0 1 86 74H14A10 24 0 0 1 14 26Z', 'M86 26A10 24 0 0 0 86 74', [32, 48, 64].map((x) => S(`M${x} 26A10 24 0 0 0 ${x} 74`))],
    ['Componente', 'uml módulo pieza', L(18, 26, 18, 12, 98, 12, 98, 88, 18, 88, 18, 74), L(18, 42, 18, 58), R(2, 26, 32, 16), R(2, 58, 32, 16)],
    ['Decisión', 'flujo rombo si condición', P(50, 6, 98, 50, 50, 94, 2, 50), 'M41 42A9 9 0 1 1 54 50C51 52 50 54 50 58', led(50, 67)],
    ['Proceso', 'flujo paso acción', R(0, 22, 100, 56), text(22, 45, 56), text(32, 56, 36)],
    ['Subproceso', 'flujo predefinido función', R(0, 22, 100, 56), L(13, 22, 13, 78), L(87, 22, 87, 78), text(30, 45, 40), text(36, 56, 28)],
    ['Inicio o fin', 'flujo terminal', R(2, 28, 96, 44, 22), S(L(32, 50, 68, 50))],
    ['Documento', 'flujo archivo informe', 'M10 8H90V84C76 74 64 74 50 84C36 94 24 94 10 84Z', text(24, 28, 52, 52, 34)],
    ['Contenedor', 'docker caja imagen', P(0, 36, 22, 20, 100, 20, 100, 66, 78, 82, 0, 82), L(0, 36, 78, 36, 78, 82), L(78, 36, 100, 20), [13, 26, 39, 52, 65].map((x) => S(L(x, 45, x, 73)))],
    ['Balanceador', 'carga reparto proxy load balancer', C(40, 50, 26), L(0, 50, 54, 50), L(30, 50, 42, 36, 90, 20), L(30, 50, 42, 64, 90, 80), L(54, 50, 94, 50), head(92, 19.5, -18), head(96, 50, 0), head(92, 80.5, 18)],
    ['Caché', 'memoria rápida redis', drum(12, 14, 76, 72, 13), bolt(34, 36, 40)],
    ['Usuario', 'cuenta perfil persona', C(50, 50, 46), C(50, 38, 16), 'M19 84C23 66 35 60 50 60C65 60 77 66 81 84'],
    ['Llave', 'clave acceso token secreto', C(24, 50, 21), C(18, 50, 5), L(45, 50, 99, 50, 99, 66), L(83, 50, 83, 62), L(70, 50, 70, 59)],
    ['Candado', 'seguridad cerrado privado', R(14, 42, 72, 52, 9), 'M29 42V27A21 21 0 0 1 71 27V42', F(C(50, 64, 6)), L(50, 66, 50, 79)],
    ['Webhook', 'gancho aviso http evento', C(62, 13, 9), 'M62 22V64A23 23 0 0 1 16 64V50', L(4, 62, 16, 49, 28, 62), S('M80 12A26 26 0 0 1 80 42'), S('M90 4A42 42 0 0 1 90 50')],
    ['Repositorio', 'git código rama versión', 'M14 84V14A10 10 0 0 1 24 4H86V74H24A10 10 0 0 0 24 96H86V74', C(40, 22, 6), C(40, 56, 6), C(66, 30, 6), L(40, 28, 40, 50), 'M66 36C66 46 54 44 42 51'],
    ['Nota', 'uml comentario papel', P(6, 14, 70, 14, 94, 38, 94, 86, 6, 86), L(70, 14, 70, 38, 94, 38), text(20, 48, 58, 58, 36)],
    ['Evento', 'rayo disparador señal', C(50, 50, 46), bolt(21, 20, 60)],
    ['Terminal', 'consola comando shell', R(0, 12, 100, 76, 8), L(16, 34, 32, 48, 16, 62), L(42, 64, 64, 64)],
    ['Almacén', 'bucket cubo archivos s3', E(50, 18, 42, 12), 'M8 18L20 86A30 8 0 0 0 80 86L92 18', S('M12.5 42A38 10 0 0 0 87.5 42')],
    ['Cortafuegos', 'firewall muro red seguridad', R(4, 14, 92, 72), L(4, 38, 96, 38), L(4, 62, 96, 62), L(36, 14, 36, 38), L(68, 14, 68, 38), L(20, 38, 20, 62), L(52, 38, 52, 62), L(82, 38, 82, 62), L(36, 62, 36, 86), L(68, 62, 68, 86)],
    ['Reloj', 'tiempo cron tarea programada', C(50, 50, 45), L(50, 22, 50, 50, 69, 61), S(L(50, 5, 50, 11)), S(L(95, 50, 89, 50)), S(L(50, 95, 50, 89)), S(L(5, 50, 11, 50))],
  ],
};
