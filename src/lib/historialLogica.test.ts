import { describe, it, expect } from "vitest";
import { planDeshacer, neto, describir, igual, agrupar, ultimaDeshacible, type Entrada, type Fila, type HojaHistorial } from "./historialLogica";

// Datos inventados.
const ing = (o: Partial<Fila> = {}): Fila => ({ ID: "I001", NEGOCIO: "Taller", CONCEPTO: "Eje demo", REFERENCIA: "OCC 1 · pedido 4500000001", IMPORTE: "150", SYNC_HOJA: "foto1", ...o });
const cob = (o: Partial<Fila> = {}): Fila => ({ ID: "C010", INGRESO: "I001", IMPORTE: "50", DESTINO: "yo", ...o });
const e = (hoja: HojaHistorial, id: string, accion: Entrada["accion"], antes: Fila | null, despues: Fila | null): Entrada => ({ fecha: "2026-11-28T20:04:00Z", grupo: "G1", origen: "Telegram", hoja, id, accion, antes, despues });
const mundo = (filas: Record<string, Fila | null>) => (h: HojaHistorial, id: string) => filas[h + "|" + id] ?? null;

describe("describir: lo que se lee en el historial", () => {
  it("un cambio de importe en un trabajo del taller", () => {
    expect(describir(e("Ingresos", "I001", "modificar", ing({ IMPORTE: "1500" }), ing({ IMPORTE: "1480" })))).toBe("✏️ pedido 4500000001 · Eje demo: importe 1500,00 € → 1480,00 €");
  });
  it("un pago nuevo", () => {
    expect(describir(e("Cobros", "C010", "crear", null, cob()))).toBe("➕ Nuevo pago C010 de 50,00 € (a ti) en #I001");
  });
  it("la foto de la sincronización no cuenta como cambio", () => {
    expect(igual(ing({ SYNC_HOJA: "a" }), ing({ SYNC_HOJA: "b" }))).toBe(true);
  });
});

describe("planDeshacer", () => {
  it("un cambio de importe vuelve a como estaba (y deja la foto de tu hoja como está)", () => {
    const es = [e("Ingresos", "I001", "modificar", ing({ IMPORTE: "1500", SYNC_HOJA: "vieja" }), ing({ IMPORTE: "1480", SYNC_HOJA: "nueva" }))];
    const p = planDeshacer(es, mundo({ "Ingresos|I001": ing({ IMPORTE: "1480", SYNC_HOJA: "nueva" }) }), () => []);
    expect(p.conflictos).toEqual([]);
    expect(p.ops).toHaveLength(1);
    expect(p.ops[0].tipo).toBe("volver");
    expect(p.ops[0].tipo === "volver" && p.ops[0].valores.IMPORTE).toBe("1500");
    expect(p.ops[0].tipo === "volver" && "SYNC_HOJA" in p.ops[0].valores).toBe(false);
  });

  it("NO deshace si la fila ha cambiado después (no pisa nada más nuevo)", () => {
    const es = [e("Ingresos", "I001", "modificar", ing({ IMPORTE: "1500" }), ing({ IMPORTE: "1480" }))];
    const p = planDeshacer(es, mundo({ "Ingresos|I001": ing({ IMPORTE: "1490" }) }), () => []);
    expect(p.ops).toEqual([]);
    expect(p.conflictos[0]).toContain("ha cambiado después");
    expect(p.conflictos[0]).toContain("1490,00 €");
  });

  it("un pago apuntado se quita", () => {
    const p = planDeshacer([e("Cobros", "C010", "crear", null, cob())], mundo({ "Cobros|C010": cob() }), () => []);
    expect(p).toEqual({ ops: [{ tipo: "borrar", hoja: "Cobros", id: "C010" }], conflictos: [] });
  });

  it("un borrado se restaura, sin la foto vieja (para que tu hoja no lo dé por anulado)", () => {
    const p = planDeshacer([e("Ingresos", "I001", "borrar", ing(), null)], mundo({}), () => []);
    expect(p.ops).toEqual([{ tipo: "restaurar", hoja: "Ingresos", id: "I001", valores: { ...ing(), SYNC_HOJA: "" } }]);
  });

  it("no borra un ingreso creado si después le apuntaron pagos", () => {
    const p = planDeshacer([e("Ingresos", "I001", "crear", null, ing())], mundo({ "Ingresos|I001": ing() }), () => ["C099"]);
    expect(p.ops).toEqual([]);
    expect(p.conflictos[0]).toContain("C099");
  });

  it("sí lo borra si esos pagos se crearon en la misma acción (se deshace todo junto)", () => {
    const es = [e("Ingresos", "I001", "crear", null, ing()), e("Cobros", "C010", "crear", null, cob())];
    const p = planDeshacer(es, mundo({ "Ingresos|I001": ing(), "Cobros|C010": cob() }), () => ["C010"]);
    expect(p.conflictos).toEqual([]);
    expect(p.ops.map((o) => o.tipo + " " + o.id).sort()).toEqual(["borrar C010", "borrar I001"]);
  });

  it("varias escrituras sobre la misma fila cuentan como una (de la primera a la última)", () => {
    const es = [
      e("Ingresos", "I001", "modificar", ing({ IMPORTE: "100" }), ing({ IMPORTE: "120" })),
      e("Ingresos", "I001", "modificar", ing({ IMPORTE: "120" }), ing({ IMPORTE: "130" })),
    ];
    expect(neto(es)).toEqual([{ hoja: "Ingresos", id: "I001", antes: ing({ IMPORTE: "100" }), despues: ing({ IMPORTE: "130" }) }]);
  });
});

describe("agrupar y elegir lo último", () => {
  const fila = (n: number, o: Record<string, string>) => ({ fila: n, o: { FECHA_ISO: "2026-11-28T10:00:00Z", ORIGEN: "app", HOJA: "Cobros", ID: "C1", ACCION: "crear", RESUMEN: "x", ANTES: "", DESPUES: "{}", DESHECHO: "", ...o } });
  it("lo último que no esté deshecho ni sea un deshacer", () => {
    const gs = agrupar([
      fila(2, { GRUPO: "A", FECHA_ISO: "2026-11-28T10:00:00Z" }),
      fila(3, { GRUPO: "B", FECHA_ISO: "2026-11-28T11:00:00Z", DESHECHO: "sí" }),
      fila(4, { GRUPO: "C", FECHA_ISO: "2026-11-28T12:00:00Z", ORIGEN: "deshacer · B" }),
    ]);
    expect(gs.map((g) => g.grupo)).toEqual(["C", "B", "A"]);
    expect(ultimaDeshacible(gs)?.grupo).toBe("A");
  });
});
