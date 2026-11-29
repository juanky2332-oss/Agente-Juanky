import "server-only";
// Historial de cambios de Ingresos, Cobros y Programados (pestaña «Historial» de la hoja del bot)
// y «deshacer lo último». Lo que se apunta lo recoge lib/historialRegistro.ts; aquí se guarda,
// se lee y se deshace.
import { n8n, ErrorN8n } from "./n8n";
import { leerRangos, aTabla, aObjeto, filaPorId, anadirFilas, borrarPorIds, modificarVariosPorId, type Tabla } from "./sheets";
import { conOrigen } from "./historialRegistro";
import { agrupar, describir, planDeshacer, ultimaDeshacible, HOJAS_CON_HISTORIAL, type Entrada, type Grupo, type HojaHistorial, type Op } from "./historialLogica";

const HOJA = "Historial";
const CAB = ["FECHA", "FECHA_ISO", "GRUPO", "ORIGEN", "HOJA", "ID", "ACCION", "RESUMEN", "ANTES", "DESPUES", "DESHECHO"];
let existe = false;

const madrid = (iso: string) =>
  new Date(iso).toLocaleString("es-ES", { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

async function asegurarHoja() {
  if (existe) return;
  try {
    const [v] = await leerRangos([`'${HOJA}'!A1:K1`]);
    if (v[0]?.[0] === "FECHA") return void (existe = true);
  } catch {
    await n8n({ op: "sheets", method: "POST", path: ":batchUpdate", body: { requests: [{ addSheet: { properties: { title: HOJA, gridProperties: { rowCount: 2000, columnCount: CAB.length, frozenRowCount: 1 } } } }] } });
  }
  await n8n({ op: "sheets", method: "PUT", path: `/values/${encodeURIComponent(`'${HOJA}'!A1:K1`)}?valueInputOption=RAW`, body: { values: [CAB] } });
  existe = true;
}

/** Guarda lo que ha hecho una petición. Si falla, se avisa en la consola pero no rompe nada. */
export async function guardarHistorial(es: Entrada[]) {
  try {
    await asegurarHoja();
    await anadirFilas(
      HOJA,
      es.map((e) => ({
        FECHA: madrid(e.fecha), FECHA_ISO: e.fecha, GRUPO: e.grupo, ORIGEN: e.origen, HOJA: e.hoja, ID: e.id, ACCION: e.accion,
        RESUMEN: describir(e), ANTES: e.antes ? JSON.stringify(e.antes) : "", DESPUES: e.despues ? JSON.stringify(e.despues) : "", DESHECHO: "",
      })),
      CAB,
    );
  } catch (err) {
    console.error("[historial] no se ha podido guardar:", err instanceof Error ? err.message : err, JSON.stringify(es).slice(0, 2000));
  }
}

async function leerGrupos(): Promise<Grupo[]> {
  let v: string[][];
  try {
    [v] = await leerRangos([`'${HOJA}'!A1:K20000`]);
  } catch {
    return []; // todavía no hay historial
  }
  const t = aTabla(HOJA, v);
  return agrupar(t.filas.map((f) => ({ fila: f.fila, o: aObjeto(t, f.celdas) })));
}

export interface AccionHistorial {
  grupo: string;
  fecha: string; // ya en hora de Madrid
  origen: string;
  lineas: string[];
  deshecho: string;
  deshacible: boolean;
}

/** Las últimas acciones, de la más reciente a la más antigua. */
export async function historial(limite = 30): Promise<AccionHistorial[]> {
  const gs = await leerGrupos();
  const ult = ultimaDeshacible(gs)?.grupo;
  return gs.slice(0, limite).map((g) => ({ grupo: g.grupo, fecha: madrid(g.fecha), origen: g.origen, lineas: g.lineas, deshecho: g.deshecho, deshacible: g.grupo === ult }));
}

export interface PlanDeshacer {
  grupo: string;
  fecha: string;
  origen: string;
  lineas: string[];
  conflictos: string[];
  ops: Op[];
}

async function preparar(grupo?: string): Promise<PlanDeshacer> {
  const gs = await leerGrupos();
  const g = grupo ? gs.find((x) => x.grupo === grupo) : ultimaDeshacible(gs);
  if (!g) throw new ErrorN8n(grupo ? "No encuentro esa acción en el historial." : "No hay nada que deshacer.", 404);
  if (g.deshecho) throw new ErrorN8n(`Esa acción ya se deshizo (${g.deshecho}).`, 409);
  if (g.origen.startsWith("deshacer")) throw new ErrorN8n("Eso ya era un «deshacer».", 409);
  const vs = await leerRangos(HOJAS_CON_HISTORIAL.map((h) => `'${h}'!A1:Z5000`));
  const tablas = new Map<HojaHistorial, Tabla>(HOJAS_CON_HISTORIAL.map((h, i) => [h, aTabla(h, vs[i])]));
  const actual = (h: HojaHistorial, id: string) => {
    const t = tablas.get(h)!;
    const f = filaPorId(t, id);
    return f ? aObjeto(t, f.celdas) : null;
  };
  const tc = tablas.get("Cobros")!;
  const pagosDe = (ing: string) => tc.filas.map((f) => aObjeto(tc, f.celdas)).filter((o) => o.INGRESO === ing).map((o) => o.ID);
  const { ops, conflictos } = planDeshacer(g.entradas, actual, pagosDe);
  return { grupo: g.grupo, fecha: madrid(g.fecha), origen: g.origen, lineas: g.lineas, conflictos, ops };
}

/** Qué se desharía (no escribe nada). */
export const verDeshacer = (grupo?: string) => preparar(grupo);

/**
 * Deshace una acción (por defecto, la última). Comprueba antes que nada haya cambiado después;
 * si algo cambió, no toca NADA y explica qué. `grupo` tiene que ser el que se enseñó al preguntar.
 */
export async function deshacer(grupo: string, desde: string): Promise<PlanDeshacer> {
  if (!grupo) throw new ErrorN8n("Falta qué acción deshacer.", 400);
  const p = await preparar(grupo);
  if (p.conflictos.length) throw new ErrorN8n("No lo deshago para no pisar cambios posteriores: " + p.conflictos.join(" · "), 409);
  if (!p.ops.length) throw new ErrorN8n("No hay nada que deshacer en esa acción.", 409);
  await conOrigen(`deshacer · ${p.grupo} (${desde})`, async () => {
    const de = (tipo: Op["tipo"], h: HojaHistorial) => p.ops.filter((o) => o.tipo === tipo && o.hoja === h);
    // 1) Quitar lo que se creó (pagos antes que sus ingresos).
    for (const h of ["Cobros", "Ingresos", "Programados"] as const) {
      const ids = de("borrar", h).map((o) => o.id);
      if (ids.length) await borrarPorIds(h, ids);
    }
    // 2) Volver a los valores de antes.
    for (const h of HOJAS_CON_HISTORIAL) {
      const vs = de("volver", h) as Extract<Op, { tipo: "volver" }>[];
      if (!vs.length) continue;
      const [v] = await leerRangos([`'${h}'!A1:Z5000`]);
      const t = aTabla(h, v);
      const solo = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([k]) => t.cabecera.includes(k)));
      await modificarVariosPorId(h, new Map(vs.map((o) => [o.id, solo(o.valores)])), t);
    }
    // 3) Volver a poner lo que se borró (ingresos antes que sus pagos).
    for (const h of ["Ingresos", "Programados", "Cobros"] as const) {
      const rs = de("restaurar", h) as Extract<Op, { tipo: "restaurar" }>[];
      if (!rs.length) continue;
      const [v] = await leerRangos([`'${h}'!A1:Z1`]);
      const cab = (v[0] || []).map((c) => String(c).trim());
      await anadirFilas(h, rs.map((o) => Object.fromEntries(Object.entries(o.valores).filter(([k]) => cab.includes(k)))), cab);
    }
  });
  // Marca la acción original como deshecha.
  const g = (await leerGrupos()).find((x) => x.grupo === p.grupo);
  if (g) {
    const marca = `sí · ${madrid(new Date().toISOString())} · ${desde}`;
    await n8n({ op: "sheets", method: "POST", path: "/values:batchUpdate", body: { valueInputOption: "RAW", data: g.filas.map((f) => ({ range: `'${HOJA}'!K${f}`, values: [[marca]] })) } });
  }
  return p;
}

/** Texto para Telegram (HTML). */
export function textoPlan(p: PlanDeshacer, hecho = false): string {
  const cab = hecho ? "↩️ <b>Deshecho</b>" : "↩️ <b>¿Deshago esto?</b>";
  const L = [cab, `${p.fecha} · ${esc(p.origen)}`, ...p.lineas.map((l) => "• " + esc(l))];
  if (!hecho && p.conflictos.length) L.push("", "⛔ <b>No se puede deshacer</b> sin pisar cambios posteriores:", ...p.conflictos.map((c) => "• " + esc(c)));
  else if (!hecho) L.push("", `Para confirmarlo escribe: <code>/deshacer si ${p.grupo}</code>`);
  return L.join("\n");
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
