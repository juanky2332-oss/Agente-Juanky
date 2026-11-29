import { describe, it, expect } from "vitest";
import { aCobro, montarIngresos, resumir } from "./ingresos";
import { filasPanel, serie, ultimosMeses, huellaPanel, CAB_DATOS, CAB_COBROS } from "./panelDatos";

const HOY = "2026-11-29";
const fila = (n: number, o: Record<string, string>) => ({ fila: n, o });
const cobro = (n: number, ingreso: string, importe: number, destino = "yo", fecha = "05/11/2026") =>
  aCobro(n, { ID: "C" + n, INGRESO: ingreso, FECHA: fecha, IMPORTE: String(importe), DESTINO: destino });

// Datos inventados: un trabajo del taller a medio pagar, un mantenimiento sin cobrar,
// un proyecto de Flownexion que el cliente pagó en parte, uno anulado y uno sin fecha.
const ings = montarIngresos(
  [
    fila(2, { ID: "I001", NEGOCIO: "Taller", CONCEPTO: "Eje demo", REFERENCIA: "OCC 1 · pedido 4500000001", FECHA: "10/09/2026", IMPORTE: "150", TOTAL_TRABAJO: "1500", PORCENTAJE: "10", TIPO: "trabajo" }),
    fila(3, { ID: "P-P09-2026-10", NEGOCIO: "Taller", CONCEPTO: "Mantenimiento de la app", FECHA: "01/10/2026", IMPORTE: "75", TIPO: "mantenimiento" }),
    fila(4, { ID: "I010", NEGOCIO: "Flownexion", CLIENTE: "Proyecto 9 · Demo", CONCEPTO: "App", FECHA: "01/08/2026", IMPORTE: "600", TIPO: "proyecto" }),
    fila(5, { ID: "I011", NEGOCIO: "Taller", CONCEPTO: "Anulado", FECHA: "01/08/2026", IMPORTE: "999", ESTADO: "anulado" }),
    fila(6, { ID: "I012", NEGOCIO: "Otro", CONCEPTO: "Sin fecha", IMPORTE: "40" }),
  ],
  [cobro(2, "I001", 50), cobro(3, "I010", 400, "flownexion", "20/08/2026"), cobro(4, "I010", 100, "yo", "02/09/2026")],
  HOY,
);
const f = filasPanel(ings, HOY);
const col = (nombre: (typeof CAB_DATOS)[number]) => CAB_DATOS.indexOf(nombre);
const suma = (c: number) => Math.round(f.datos.reduce((s, x) => s + (Number(x[c]) || 0), 0) * 100) / 100;

describe("panel de ingresos: cuadra con la app", () => {
  it("los totales de las columnas son los mismos que los de la app", () => {
    const r = resumir(ings);
    expect(suma(col("Te corresponde"))).toBe(r.facturado);
    expect(suma(col("Cobrado"))).toBe(r.cobrado);
    expect(suma(col("Pendiente total"))).toBe(r.pendiente);
    expect(suma(col("Lo tiene Flownexion"))).toBe(r.debeFlownexion);
    expect(suma(col("Falta que pague el cliente"))).toBe(r.esperaCliente);
    // «Te deben ya» = lo pendiente menos lo que aún no ha pagado el cliente (lo que la app llama «te deben ya»).
    expect(suma(col("Te deben ya"))).toBe(Math.round((r.pendiente - r.esperaCliente) * 100) / 100);
  });

  it("los anulados no salen y lo que no tiene fecha se marca como «sin fecha» (para que los filtros lo cuenten)", () => {
    expect(f.datos.map((d) => d[0])).not.toContain("I011");
    const sinFecha = f.datos.find((d) => d[0] === "I012")!;
    expect([sinFecha[col("Mes")], sinFecha[col("Año")], sinFecha[col("Fecha")]]).toEqual(["sin fecha", "sin fecha", ""]);
  });

  it("en el taller el concepto lleva el nº de pedido", () => {
    expect(f.datos.find((d) => d[0] === "I001")![col("Concepto")]).toBe("Pedido 4500000001 · Eje demo");
  });

  it("los cobros dicen a quién llegaron y van del más reciente al más antiguo", () => {
    expect(f.cobros.map((c) => [c[CAB_COBROS.indexOf("ID ingreso")], c[CAB_COBROS.indexOf("Llegó a")], c[CAB_COBROS.indexOf("Importe")]])).toEqual([
      ["I001", "Tú", 50],
      ["I010", "Tú", 100],
      ["I010", "Flownexion", 400],
    ]);
  });

  it("fechas como nº de serie de Sheets, 12 meses y años para el filtro", () => {
    expect(serie("2026-10-01")).toBe(46296);
    expect(serie(null)).toBe("");
    expect(ultimosMeses(HOY)[0]).toEqual(["2025-12", "dic 25"]);
    expect(ultimosMeses(HOY)[11]).toEqual(["2026-11", "nov 26"]);
    expect(f.anios).toEqual(["2026"]);
    expect(f.mesActual).toBe("2026-11");
  });

  it("la huella cambia solo si cambian los datos", () => {
    expect(huellaPanel(filasPanel(ings, HOY))).toBe(huellaPanel(f));
    expect(huellaPanel(filasPanel(ings.slice(1), HOY))).not.toBe(huellaPanel(f));
  });
});
