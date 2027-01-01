// Paquetes incluidos. Dibujos propios de Masmelo.
// Definición: { id, name, description, size, unit?, ref?, settings?, objects: [[nombre, 'etiquetas', ...partes]] }
//   ref      lado de referencia: todos los objetos del paquete guardan su proporción entre sí
//   unit     unidades del mundo por unidad de dibujo
import { formas } from './formas.js';
import { flechas } from './flechas.js';
import { software } from './software.js';
import { interfaz } from './interfaz.js';
import { personas } from './personas.js';
import { muebles } from './muebles.js';
import { globos } from './globos.js';
import { naturaleza } from './naturaleza.js';

export const BUILTIN = [formas, flechas, software, interfaz, personas, muebles, globos, naturaleza];
