// Historial de cambios de los ingresos y «deshacer»: la parte que no habla con Google
// (se prueba con tests sin tocar datos reales).
import { num, tieneNumero, eur as fmtEur } from "./parse";

export const HOJAS_CON_HISTORIAL = ["Ingresos", "Cobros", "Programados"] as const;
export type HojaHistorial = (typeof HOJAS_CON_HISTORIAL)[number];
export type Fila = Record<string, string>;

export interface Entrada {
  fecha: string; // ISO
  grupo: string; // todo lo que hizo UNA acción (p. ej. «pagar 3 meses») va en el mismo grupo
  origen: string; // app · Telegram · hoja «Trabajos taller» · automático · deshacer
  hoja: HojaHistorial;
  id: string;
  accion: "crear" | "modificar" | "borrar";
  antes: Fila | null;
  despues: Fila | null;
}

/** Columnas técnicas que no son un cambio tuyo (la foto de la sincronización con tu hoja). */
export const IGNORAR = new Set(["SYNC_HOJA"]);

export function igual(a: Fila | null, b: Fila | null): boolean {
  if (!a || !b) return !a && !b;
  const ks = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of ks) if (!IGNORAR.has(k) && (a[k] ?? "").trim() !== (b[k] ?? "").trim()) return false;
  return true;
}

const NOMBRES: Record<string, string> = {
  IMPORTE: "importe", TOTAL_TRABAJO: "total", PORCENTAJE: "%", UNIDADES: "unidades", PRECIO_UNIT: "precio",
  CONCEPTO: "concepto", FECHA: "fecha", ESTADO: "estado", REFERENCIA: "referencia", CLIENTE: "cliente",
  NEGOCIO: "pagador", TIPO: "tipo", VENCIMIENTO: "vence", NOTAS: "notas", DESTINO: "a quién", METODO: "método",
  INGRESO: "ingreso", ACTIVO: "activo", DESDE: "desde", NOMBRE: "nombre",
};
const EUROS = new Set(["IMPORTE", "TOTAL_TRABAJO", "PRECIO_UNIT"]);
const corto = (s: string, n = 40) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const eur = (v: string) => (tieneNumero(v) ? fmtEur(num(v)) : v || "—");
const valor = (k: string, v: string) => (EUROS.has(k) ? eur(v) : corto(v || "—", 30));

/** Lo que cambió, en palabras: «importe 1.500 € → 1.480 €». */
export function cambios(antes: Fila | null, despues: Fila | null): string[] {
  if (!antes || !despues) return [];
  const ks = [...new Set([...Object.keys(antes), ...Object.keys(despues)])];
  return ks
    .filter((k) => !IGNORAR.has(k) && k !== "ORIGEN" && (antes[k] ?? "").trim() !== (despues[k] ?? "").trim())
    .map((k) => `${NOMBRES[k] || k.toLowerCase()} ${valor(k, antes[k] ?? "")} → ${valor(k, despues[k] ?? "")}`);
}

function nombre(h: HojaHistorial, f: Fila, id: string): string {
  if (h === "Ingresos") {
    const p = (f.REFERENCIA || "").match(/\bpedido\s+(\S+)/i)?.[1];
    return p ? `pedido ${p} · ${corto(f.CONCEPTO || "")}` : `«${corto(f.CONCEPTO || id)}»`;
  }
  if (h === "Programados") return `plantilla «${corto(f.NOMBRE || id)}»`;
  return `pago ${id} de ${eur(f.IMPORTE || "")} (${/flow|cliente/i.test(f.DESTINO || "") ? "cliente → Flownexion" : "a ti"}) en #${f.INGRESO || "?"}`;
}

/** Una línea legible de cada cambio. */
export function describir(e: Pick<Entrada, "hoja" | "id" | "accion" | "antes" | "despues">): string {
  const f = (e.despues || e.antes || {}) as Fila;
  const n = nombre(e.hoja, f, e.id);
  if (e.accion === "crear") return `➕ ${e.hoja === "Cobros" ? "Nuevo " : "Nuevo: "}${n}${e.hoja === "Ingresos" && f.IMPORTE ? ` (${eur(f.IMPORTE)})` : ""}`;
  if (e.accion === "borrar") return `🗑 Borrado: ${n}`;
  const c = cambios(e.antes, e.despues);
  return `✏️ ${n}: ${c.join(" · ") || "sin cambios visibles"}`;
}

/** Varias escrituras sobre la misma fila en una acción → de cómo estaba al principio a cómo quedó al final. */
export function neto(es: Entrada[]): { hoja: HojaHistorial; id: string; antes: Fila | null; despues: Fila | null }[] {
  const m = new Map<string, { hoja: HojaHistorial; id: string; antes: Fila | null; despues: Fila | null }>();
  for (const e of es) {
    const k = e.hoja + "|" + e.id;
    const x = m.get(k);
    if (x) x.despues = e.despues;
    else m.set(k, { hoja: e.hoja, id: e.id, antes: e.antes, despues: e.despues });
  }
  return [...m.values()].filter((x) => !igual(x.antes, x.despues));
}

export type Op =
  | { tipo: "borrar"; hoja: HojaHistorial; id: string }
  | { tipo: "volver"; hoja: HojaHistorial; id: string; valores: Fila }
  | { tipo: "restaurar"; hoja: HojaHistorial; id: string; valores: Fila };

/**
 * Qué hay que hacer para dejarlo como estaba ANTES de esa acción. Solo si nada ha cambiado
 * después: si la fila de hoy no es la que dejó la acción, no se toca y se explica por qué.
 */
export function planDeshacer(
  es: Entrada[],
  actual: (hoja: HojaHistorial, id: string) => Fila | null,
  pagosDe: (ingreso: string) => string[],
): { ops: Op[]; conflictos: string[] } {
  const ops: Op[] = [];
  const conflictos: string[] = [];
  const netos = neto(es);
  const borrados = new Set(netos.filter((x) => !x.antes).map((x) => x.hoja + "|" + x.id));
  for (const x of netos) {
    const hoy = actual(x.hoja, x.id);
    const n = nombre(x.hoja, (x.despues || x.antes)!, x.id);
    if (!igual(hoy, x.despues)) {
      conflictos.push(!x.despues ? `${n} se ha vuelto a crear después` : !hoy ? `${n} se ha borrado después` : `${n} ha cambiado después (${cambios(x.despues, hoy).join(" · ")})`);
      continue;
    }
    if (!x.antes) {
      if (x.hoja === "Ingresos") {
        const otros = pagosDe(x.id).filter((c) => !borrados.has("Cobros|" + c));
        if (otros.length) {
          conflictos.push(`${n} tiene pagos apuntados después (${otros.join(", ")})`);
          continue;
        }
      }
      ops.push({ tipo: "borrar", hoja: x.hoja, id: x.id });
    } else if (!hoy) {
      // Vuelve sin la foto de la sincronización: así tu hoja la recibe como nueva (y no la anula).
      ops.push({ tipo: "restaurar", hoja: x.hoja, id: x.id, valores: { ...x.antes, SYNC_HOJA: "" } });
    } else {
      // La foto de la sincronización se deja como está: así el cambio también baja a tu hoja.
      const v = Object.fromEntries(Object.entries(x.antes).filter(([k]) => !IGNORAR.has(k)));
      ops.push({ tipo: "volver", hoja: x.hoja, id: x.id, valores: v });
    }
  }
  return { ops, conflictos };
}

export interface Grupo {
  grupo: string;
  fecha: string;
  origen: string;
  lineas: string[];
  deshecho: string;
  entradas: Entrada[];
  filas: number[]; // filas de la pestaña Historial
}

/** Filas de la pestaña Historial → acciones, de la más reciente a la más antigua. */
export function agrupar(filas: { fila: number; o: Record<string, string> }[]): Grupo[] {
  const m = new Map<string, Grupo>();
  for (const { fila, o } of filas) {
    if (!o.GRUPO) continue;
    let g = m.get(o.GRUPO);
    if (!g) m.set(o.GRUPO, (g = { grupo: o.GRUPO, fecha: o.FECHA_ISO || o.FECHA, origen: o.ORIGEN, lineas: [], deshecho: "", entradas: [], filas: [] }));
    const json = (s: string) => {
      try {
        return s ? (JSON.parse(s) as Fila) : null;
      } catch {
        return null;
      }
    };
    g.entradas.push({ fecha: o.FECHA_ISO, grupo: o.GRUPO, origen: o.ORIGEN, hoja: o.HOJA as HojaHistorial, id: o.ID, accion: o.ACCION as Entrada["accion"], antes: json(o.ANTES), despues: json(o.DESPUES) });
    g.lineas.push(o.RESUMEN);
    g.filas.push(fila);
    if (o.DESHECHO) g.deshecho = o.DESHECHO;
  }
  return [...m.values()].sort((a, b) => b.fecha.localeCompare(a.fecha) || Math.max(...b.filas) - Math.max(...a.filas));
}

/** La acción que deshace «deshacer lo último»: la más reciente que no esté ya deshecha ni sea un deshacer. */
export const ultimaDeshacible = (gs: Grupo[]) => gs.find((g) => !g.deshecho && !g.origen.startsWith("deshacer"));
