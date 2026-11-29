import { AsyncLocalStorage } from "node:async_hooks";
import { HOJAS_CON_HISTORIAL, igual, type Entrada, type Fila, type HojaHistorial } from "./historialLogica";

// Recoge, durante una petición, cada cambio que se escribe en Ingresos, Cobros o Programados.
// Lo llaman las funciones de escritura de lib/sheets.ts (por ahí pasa TODO: app, Telegram,
// sincronización con tus hojas y el cron), así que no se escapa ninguno. Al terminar la
// petición, lib/historial.ts los guarda en la pestaña «Historial».

interface Registro {
  origen: string;
  grupo: string;
  entradas: Entrada[]; // compartido por toda la petición (también por los subgrupos)
}

const almacen = new AsyncLocalStorage<Registro>();
const nuevoGrupo = () => "G" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();

/** Abre el registro de una petición. Devuelve lo apuntado para guardarlo al terminar. */
export async function conRegistro<T>(origen: string, fn: () => Promise<T>, alTerminar: (es: Entrada[]) => Promise<void>): Promise<T> {
  const r: Registro = { origen, grupo: nuevoGrupo(), entradas: [] };
  try {
    return await almacen.run(r, fn);
  } finally {
    if (r.entradas.length) await alTerminar(r.entradas);
  }
}

/** Lo que pasa dentro va como otra acción, con su propio origen (p. ej. lo que entra de tu hoja). */
export function conOrigen<T>(origen: string, fn: () => Promise<T>): Promise<T> {
  const r = almacen.getStore();
  if (!r) return fn();
  return almacen.run({ origen, grupo: nuevoGrupo(), entradas: r.entradas }, fn);
}

export const origenActual = () => almacen.getStore()?.origen || "";
export const grupoActual = () => almacen.getStore()?.grupo || "";

const esHoja = (h: string): h is HojaHistorial => (HOJAS_CON_HISTORIAL as readonly string[]).includes(h);

/** Apunta un cambio (si es de una pestaña con historial y cambia algo de verdad). */
export function apuntar(hoja: string, accion: Entrada["accion"], id: string, antes: Fila | null, despues: Fila | null) {
  const r = almacen.getStore();
  if (!r || !esHoja(hoja) || !id) return;
  if (accion === "modificar" && igual(antes, despues)) return; // solo la foto de la sincronización
  r.entradas.push({ fecha: new Date().toISOString(), grupo: r.grupo, origen: r.origen, hoja, id, accion, antes, despues });
}

/** Fila (array) → objeto por cabecera. */
export const aFila = (cab: string[], celdas: string[]): Fila => Object.fromEntries(cab.map((c, i) => [c, celdas[i] ?? ""]).filter(([c]) => c));
