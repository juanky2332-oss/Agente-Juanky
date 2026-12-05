import "server-only";
import { n8n, ErrorN8n } from "./n8n";
import { recordadas, recordar, generacionActual, enCamino, apuntarEnCamino } from "./lecturas";
import { apuntar, aFila } from "./historialRegistro";

// Acceso a las pestañas del documento del bot (1L7cua...). Todas las escrituras
// localizan cada campo por el NOMBRE de su columna (patrón GUIA GASTRO): así añadir
// o mover columnas no rompe nada, y nunca se repite el bug del schema por índice.

export const GID = {
  GestorIA: 2074967448,
  "Notas Juanky": 983856189,
  "tarjetas visitas": 1975661256,
  "Trabajos taller": 1462469805,
  "Trabajos flownexion": 1690395527,
  Restaurantes: 344812185,
  Vinos: 1816726944,
  "Bebé": 1978565139,
  "Referencias precios": 156382067,
  Ingresos: 1373825627,
  Cobros: 1617010252,
  Programados: 728492008,
  "Filtros correo": 1270686954,
  Borradores: 276141440,
  "Clientes ERP": 322314537,
} as const;

export type Celda = string;
export interface Tabla {
  nombre: string;
  cabecera: string[];
  filaCabecera: number; // 1-based
  filas: { fila: number; celdas: Celda[] }[]; // fila = número real en la hoja (1-based)
}

const q = (t: string) => encodeURIComponent(`'${t}'`);

/** Hora de la última escritura en cada pestaña (lo usa la sincronización con «Trabajos taller»). */
export const ultimaEscritura: Record<string, number> = {};
const escrito = (nombre: string) => {
  ultimaEscritura[nombre] = Date.now();
};

async function pedirRangos(rangos: string[], render: string) {
  const path =
    "/values:batchGet?valueRenderOption=" + render + "&" +
    rangos.map((r) => "ranges=" + encodeURIComponent(r)).join("&");
  const d = await n8n<{ valueRanges: { range: string; values?: string[][] }[] }>({ op: "sheets", method: "GET", path });
  if (d.valueRanges?.length !== rangos.length) throw new ErrorN8n("Google no ha devuelto todas las pestañas pedidas", 502);
  return d.valueRanges.map((v) => v.values || []);
}

/**
 * Rangos que han vuelto LLENOS hasta su última fila (p. ej. A1:Z3000 con 3.000 filas): puede que
 * haya más debajo. Devuelve el mismo rango con 4 veces más filas. Las lecturas cortas (cabeceras,
 * menos de 50 filas) no cuentan.
 */
export function rangosLlenos(rangos: string[], valores: string[][][]): { i: number; rango: string }[] {
  const out: { i: number; rango: string }[] = [];
  rangos.forEach((r, i) => {
    const m = r.match(/^(.*![A-Z]+\d+:[A-Z]+)(\d+)$/);
    if (!m) return;
    const fin = +m[2];
    if (fin >= 50 && (valores[i]?.length || 0) >= fin && fin < 200000) out.push({ i, rango: m[1] + Math.min(fin * 4, 200000) });
  });
  return out;
}

export async function leerRangos(rangos: string[], render: "FORMATTED_VALUE" | "FORMULA" | "UNFORMATTED_VALUE" = "FORMATTED_VALUE") {
  // Lo ya leído en esta misma petición (sin escrituras entre medias) no se vuelve a pedir.
  const ya = recordadas(render, rangos);
  const pedidas = enCamino(render, rangos);
  const faltan = rangos.filter((_, i) => !ya[i] && !pedidas[i]);
  if (!faltan.length && ya.every(Boolean)) return ya as string[][][];
  const gen = generacionActual();
  let nuevos: Promise<string[][][]> = Promise.resolve([]);
  if (faltan.length) {
    nuevos = leerSinMemoria(faltan, render);
    apuntarEnCamino(render, faltan, nuevos);
  }
  const listos = await nuevos;
  recordar(render, faltan, listos, gen);
  let k = 0;
  return Promise.all(rangos.map((_, i) => ya[i] ?? pedidas[i] ?? listos[k++]));
}

async function leerSinMemoria(rangos: string[], render: string) {
  const valores = await pedirRangos(rangos, render);
  // Una pestaña que ha crecido más que el rango pedido se vuelve a leer más grande: nunca se pierden filas.
  let pedidos = [...rangos];
  for (let vuelta = 0; vuelta < 3; vuelta++) {
    const llenos = rangosLlenos(pedidos, valores);
    if (!llenos.length) break;
    const otra = await pedirRangos(llenos.map((x) => x.rango), render);
    pedidos = [...pedidos];
    llenos.forEach((x, k) => {
      valores[x.i] = otra[k];
      pedidos[x.i] = x.rango;
    });
  }
  return valores;
}

/** Lee una pestaña entera. `buscarCabecera` escanea las 12 primeras filas (Trabajos no la tiene en la 1). */
export async function leerTabla(nombre: string, opts: { hasta?: string; buscarCabecera?: RegExp } = {}): Promise<Tabla> {
  const [valores] = await leerRangos([`'${nombre}'!A1:${opts.hasta || "Z3000"}`]);
  return aTabla(nombre, valores, opts.buscarCabecera);
}

export function aTabla(nombre: string, valores: string[][], buscarCabecera?: RegExp): Tabla {
  let hi = 0;
  if (buscarCabecera) {
    const k = valores.slice(0, 12).findIndex((f) => (f || []).some((c) => buscarCabecera.test(String(c || ""))));
    if (k >= 0) hi = k;
  }
  const cabecera = (valores[hi] || []).map((c) => String(c ?? "").trim());
  const filas = valores
    .slice(hi + 1)
    .map((celdas, i) => ({ fila: hi + 2 + i, celdas: (celdas || []).map((c) => String(c ?? "")) }))
    .filter((f) => f.celdas.some((c) => c.trim() !== ""));
  return { nombre, cabecera, filaCabecera: hi + 1, filas };
}

export function col(t: Tabla, nombre: string | RegExp): number {
  return t.cabecera.findIndex((c) => (typeof nombre === "string" ? c.toLowerCase() === nombre.toLowerCase() : nombre.test(c)));
}

export function aObjeto(t: Tabla, celdas: Celda[]): Record<string, string> {
  const o: Record<string, string> = {};
  t.cabecera.forEach((c, i) => {
    if (c) o[c] = celdas[i] ?? "";
  });
  return o;
}

function letra(n: number): string {
  let s = "";
  n++;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function montarFila(cabecera: string[], datos: Record<string, unknown>, base: Celda[] = []): Celda[] {
  const fila = cabecera.map((_, i) => base[i] ?? "");
  const desconocidos: string[] = [];
  for (const [k, v] of Object.entries(datos)) {
    const i = cabecera.findIndex((c) => c.toLowerCase() === k.toLowerCase());
    if (i < 0) {
      desconocidos.push(k);
      continue;
    }
    fila[i] = v === null || v === undefined ? "" : String(v);
  }
  if (desconocidos.length) throw new ErrorN8n("Columnas que no existen en la hoja: " + desconocidos.join(", "), 400);
  return fila;
}

export async function anadirFila(nombre: string, datos: Record<string, unknown>, cabecera?: string[]) {
  const cab = cabecera || (await leerTabla(nombre, { hasta: "Z1" })).cabecera;
  const fila = montarFila(cab, datos);
  const r = await n8n<{ updates?: { updatedRange?: string } }>({
    op: "sheets",
    method: "POST",
    path: `/values/${q(nombre)}!A1:${letra(cab.length - 1)}1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    body: { values: [fila] },
  });
  const rango = r.updates?.updatedRange || "";
  if (!rango) throw new ErrorN8n("Google no confirmó la escritura", 502);
  escrito(nombre);
  apuntar(nombre, "crear", String(datos.ID ?? ""), null, aFila(cab, fila));
  const m = rango.match(/!A(\d+)/);
  return { fila: m ? +m[1] : 0 };
}

/**
 * Modifica una fila: lee-modifica-escribe la fila entera. `comprobar` valida que la fila
 * sigue siendo la que el usuario vio (borrar filas desplaza los números) antes de escribir.
 */
export async function modificarFila(
  nombre: string,
  fila: number,
  cambios: Record<string, unknown>,
  comprobar?: (actual: Record<string, string>) => boolean,
  buscarCabecera?: RegExp,
) {
  const t = await leerTabla(nombre, { buscarCabecera });
  const f = t.filas.find((x) => x.fila === fila);
  if (!f) throw new ErrorN8n(`La fila ${fila} ya no existe en ${nombre}. Recarga.`, 409);
  if (comprobar && !comprobar(aObjeto(t, f.celdas)))
    throw new ErrorN8n(`La fila ${fila} de ${nombre} ha cambiado desde que la cargaste (alguien la tocó desde Telegram). Recarga y repite.`, 409);
  const nueva = montarFila(t.cabecera, cambios, f.celdas);
  const r = await n8n<{ updatedRange?: string }>({
    op: "sheets",
    method: "PUT",
    path: `/values/${q(nombre)}!A${fila}:${letra(t.cabecera.length - 1)}${fila}?valueInputOption=RAW`,
    body: { values: [nueva] },
  });
  if (!r.updatedRange) throw new ErrorN8n("Google no confirmó la escritura", 502);
  escrito(nombre);
  return { fila };
}

/** Escribe celdas sueltas (sin tocar el resto de la fila: útil en hojas con fórmulas). */
export async function escribirCelda(nombre: string, a1: string, valor: string, userEntered = true) {
  const r = await n8n<{ updatedRange?: string }>({
    op: "sheets",
    method: "PUT",
    path: `/values/${q(nombre)}!${a1}?valueInputOption=${userEntered ? "USER_ENTERED" : "RAW"}`,
    body: { values: [[valor]] },
  });
  if (!r.updatedRange) throw new ErrorN8n("Google no confirmó la escritura", 502);
  escrito(nombre);
}

export async function borrarFila(nombre: keyof typeof GID, fila: number, comprobar?: (actual: Record<string, string>) => boolean) {
  const t = await leerTabla(nombre);
  const f = t.filas.find((x) => x.fila === fila);
  if (!f) throw new ErrorN8n(`La fila ${fila} ya no existe. Recarga.`, 409);
  if (comprobar && !comprobar(aObjeto(t, f.celdas)))
    throw new ErrorN8n("Esa fila ha cambiado desde que la cargaste. Recarga y repite.", 409);
  const r = await n8n<{ replies?: unknown[] }>({
    op: "sheets",
    method: "POST",
    path: ":batchUpdate",
    body: { requests: [{ deleteDimension: { range: { sheetId: GID[nombre], dimension: "ROWS", startIndex: fila - 1, endIndex: fila } } }] },
  });
  if (!r.replies) throw new ErrorN8n("Google no confirmó el borrado", 502);
  escrito(nombre);
}

/** Añade varias filas de una vez (una sola escritura). */
export async function anadirFilas(nombre: string, datos: Record<string, unknown>[], cabecera?: string[]) {
  if (!datos.length) return { filas: 0 };
  const cab = cabecera || (await leerTabla(nombre, { hasta: "Z1" })).cabecera;
  const r = await n8n<{ updates?: { updatedRange?: string; updatedRows?: number } }>({
    op: "sheets",
    method: "POST",
    path: `/values/${q(nombre)}!A1:${letra(cab.length - 1)}1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    body: { values: datos.map((d) => montarFila(cab, d)) },
  });
  if (!r.updates?.updatedRange) throw new ErrorN8n("Google no confirmó la escritura", 502);
  escrito(nombre);
  for (const d of datos) apuntar(nombre, "crear", String(d.ID ?? ""), null, aFila(cab, montarFila(cab, d)));
  return { filas: r.updates.updatedRows || datos.length };
}

/** Busca por la columna ID (no por número de fila: borrar filas desplaza los números). */
export function filaPorId(t: Tabla, id: string) {
  const i = col(t, "ID");
  if (i < 0) throw new ErrorN8n(`La hoja ${t.nombre} no tiene columna ID`, 500);
  return t.filas.find((f) => (f.celdas[i] || "").trim() === id.trim());
}

/** Siguiente ID correlativo con prefijo: I001, I002... (legible para decirlo por Telegram). */
export function siguienteId(t: Tabla, prefijo: string, ancho = 3) {
  const i = col(t, "ID");
  let max = 0;
  for (const f of t.filas) {
    const m = (f.celdas[i] || "").match(new RegExp(`^${prefijo}(\\d+)$`));
    if (m) max = Math.max(max, +m[1]);
  }
  return prefijo + String(max + 1).padStart(ancho, "0");
}

/** Modifica una fila localizada por ID. */
export async function modificarPorId(nombre: string, id: string, cambios: Record<string, unknown>) {
  const t = await leerTabla(nombre);
  const f = filaPorId(t, id);
  if (!f) throw new ErrorN8n(`${id} ya no existe en ${nombre}. Recarga.`, 409);
  const nueva = montarFila(t.cabecera, cambios, f.celdas);
  const r = await n8n<{ updatedRange?: string }>({
    op: "sheets",
    method: "PUT",
    path: `/values/${q(nombre)}!A${f.fila}:${letra(t.cabecera.length - 1)}${f.fila}?valueInputOption=RAW`,
    body: { values: [nueva] },
  });
  if (!r.updatedRange) throw new ErrorN8n("Google no confirmó la escritura", 502);
  escrito(nombre);
  apuntar(nombre, "modificar", id, aFila(t.cabecera, f.celdas), aFila(t.cabecera, nueva));
  return { fila: f.fila, antes: aObjeto(t, f.celdas) };
}

/** Modifica varias filas localizadas por ID en una sola escritura (todas o ninguna si falta alguna). */
export async function modificarVariosPorId(nombre: string, cambios: Map<string, Record<string, unknown>>, pre?: Tabla) {
  if (!cambios.size) return { filas: 0, antes: new Map<string, Record<string, string>>() };
  const t = pre || (await leerTabla(nombre));
  const data: { range: string; values: string[][] }[] = [];
  const antes = new Map<string, Record<string, string>>();
  const paraHistorial: [string, string[], string[]][] = [];
  for (const [id, c] of cambios) {
    const f = filaPorId(t, id);
    if (!f) throw new ErrorN8n(`${id} ya no existe en ${nombre}. Recarga.`, 409);
    antes.set(id, aObjeto(t, f.celdas));
    const nueva = montarFila(t.cabecera, c, f.celdas);
    paraHistorial.push([id, f.celdas, nueva]);
    data.push({ range: `${q(nombre)}!A${f.fila}:${letra(t.cabecera.length - 1)}${f.fila}`, values: [nueva] });
  }
  const r = await n8n<{ totalUpdatedRows?: number; responses?: unknown[] }>({ op: "sheets", method: "POST", path: "/values:batchUpdate", body: { valueInputOption: "RAW", data } });
  if (!r.responses && !r.totalUpdatedRows) throw new ErrorN8n("Google no confirmó la escritura", 502);
  escrito(nombre);
  for (const [id, a, d] of paraHistorial) apuntar(nombre, "modificar", id, aFila(t.cabecera, a), aFila(t.cabecera, d));
  return { filas: data.length, antes };
}

/** Borra varias filas por ID en una sola llamada (de abajo arriba para no descolocar). */
export async function borrarPorIds(nombre: keyof typeof GID, ids: string[]) {
  if (!ids.length) return 0;
  const t = await leerTabla(nombre);
  const filas = ids.map((id) => filaPorId(t, id)?.fila).filter((x): x is number => !!x).sort((a, b) => b - a);
  if (!filas.length) return 0;
  const r = await n8n<{ replies?: unknown[] }>({
    op: "sheets",
    method: "POST",
    path: ":batchUpdate",
    body: { requests: filas.map((f) => ({ deleteDimension: { range: { sheetId: GID[nombre], dimension: "ROWS", startIndex: f - 1, endIndex: f } } })) },
  });
  if (!r.replies) throw new ErrorN8n("Google no confirmó el borrado", 502);
  escrito(nombre);
  for (const id of ids) {
    const f = filaPorId(t, id);
    if (f) apuntar(nombre, "borrar", id, aFila(t.cabecera, f.celdas), null);
  }
  return filas.length;
}

export { letra };
