// Filas del archivo «Panel de ingresos» (pestañas Datos y Cobros), sacadas de los MISMOS
// ingresos que enseña la app (montarIngresos). El panel no calcula nada por su cuenta: suma
// estas columnas, así que no puede descuadrar con la app.
import type { Ingreso } from "./ingresos";
import { pedidoDe } from "./ingresos";

/** El archivo «Panel de ingresos · Juanky» en su Drive (n8n solo deja escribir en este, con doc: "panel"). */
export const PANEL_URL = "https://docs.google.com/spreadsheets/d/1EX9DK8_HSlkNFPbM5e3NdNYSzduP4RZF-F0qgz9SHdc/edit";

export const CAB_DATOS = [
  "ID", "Pagador", "Proyecto / origen", "Concepto", "Tipo", "Fecha", "Mes", "Año",
  "Te corresponde", "Cobrado", "Te deben ya", "Lo tiene Flownexion", "Falta que pague el cliente",
  "Pendiente total", "Estado", "Vencido", "Vence",
] as const;
export const CAB_COBROS = ["Fecha", "Mes", "Año", "Pagador", "Proyecto / origen", "Concepto", "Importe", "Llegó a", "ID ingreso"] as const;

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const r2 = (n: number) => Math.round(n * 100) / 100;

/** "2026-10-01" → nº de serie de fecha de Sheets (días desde 30/12/1899). */
export function serie(isoFecha: string | null): number | "" {
  const m = isoFecha?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000);
}

/** Los 12 últimos meses hasta el de `hoy`: [["2025-12","dic 25"], …, ["2026-11","nov 26"]]. */
export function ultimosMeses(hoy: string, n = 12): [string, string][] {
  const [y, m] = hoy.split("-").map(Number);
  const out: [string, string][] = [];
  for (let k = n - 1; k >= 0; k--) {
    const d = new Date(Date.UTC(y, m - 1 - k, 1));
    const yy = d.getUTCFullYear(), mm = d.getUTCMonth();
    out.push([`${yy}-${String(mm + 1).padStart(2, "0")}`, `${MESES[mm]} ${String(yy).slice(2)}`]);
  }
  return out;
}

const concepto = (i: Ingreso) => {
  const p = i.negocio === "Taller" ? pedidoDe(i.referencia).pedido : "";
  return (p ? `Pedido ${p} · ` : "") + i.concepto;
};

export interface FilasPanel {
  datos: (string | number)[][];
  cobros: (string | number)[][];
  meses: [string, string][];
  anios: string[];
  mesActual: string;
}

export function filasPanel(ings: Ingreso[], hoy: string): FilasPanel {
  const vivos = ings.filter((i) => i.estado !== "anulado");
  const datos = vivos
    .slice()
    .sort((a, b) => (a.fecha || "9999").localeCompare(b.fecha || "9999") || a.id.localeCompare(b.id))
    .map((i) => {
      const importe = i.importe ?? 0;
      return [
        i.id, i.negocio, i.fuente, concepto(i), i.tipo || "", serie(i.fecha),
        i.fecha ? i.fecha.slice(0, 7) : "sin fecha", i.fecha ? i.fecha.slice(0, 4) : "sin fecha",
        r2(importe), r2(i.cobrado), r2(i.pendiente - i.esperaCliente), r2(i.debeFlownexion), r2(i.esperaCliente),
        r2(i.pendiente), i.estado, i.vencido ? "Sí" : "No", serie(i.vencimiento),
      ];
    });
  const cobros: (string | number)[][] = [];
  for (const i of vivos)
    for (const c of i.cobros)
      cobros.push([
        serie(c.fecha), c.fecha ? c.fecha.slice(0, 7) : "sin fecha", c.fecha ? c.fecha.slice(0, 4) : "sin fecha",
        i.negocio, i.fuente, concepto(i), r2(c.importe), c.destino === "yo" ? "Tú" : "Flownexion", i.id,
      ]);
  cobros.sort((a, b) => (Number(b[0]) || 0) - (Number(a[0]) || 0));
  const anios = [...new Set([...datos.map((d) => String(d[7])), ...cobros.map((c) => String(c[2]))])]
    .filter((a) => /^\d{4}$/.test(a))
    .sort()
    .reverse();
  return { datos, cobros, meses: ultimosMeses(hoy), anios, mesActual: hoy.slice(0, 7) };
}

/** Huella de lo que se escribe: si no cambia, no se toca el archivo. */
export function huellaPanel(f: FilasPanel): string {
  const s = JSON.stringify(f);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + "-" + s.length.toString(36);
}
