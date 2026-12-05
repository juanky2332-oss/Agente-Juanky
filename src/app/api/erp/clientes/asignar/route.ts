import { manejar } from "@/lib/ruta";
import { leerTabla, aObjeto, modificarVariosPorId, modificarPorId } from "@/lib/sheets";
import { ErrorN8n } from "@/lib/n8n";

export const dynamic = "force-dynamic";

/**
 * Pone el mismo cliente a varios ingresos de una vez (queda en el Historial con origen «ERP»).
 * Opcional: `programado` = ID de Programados cuyo «Cliente: …» de las NOTAS se cambia, para que los
 * apuntes automáticos de los meses siguientes salgan ya con ese cliente.
 */
export const POST = manejar(async (req: Request) => {
  const b = (await req.json()) as { ids: string[]; cliente: string; programado?: string };
  const cliente = String(b.cliente || "").trim();
  const ids = [...new Set((b.ids || []).map((x) => String(x).trim()).filter(Boolean))];
  if (!cliente) throw new ErrorN8n("Falta el cliente", 400);
  if (!ids.length || ids.length > 500) throw new ErrorN8n("Indica entre 1 y 500 ingresos", 400);
  const t = await leerTabla("Ingresos");
  const existentes = new Set(t.filas.map((f) => (aObjeto(t, f.celdas).ID || "").trim()));
  const faltan = ids.filter((id) => !existentes.has(id));
  if (faltan.length) throw new ErrorN8n(`No existen: ${faltan.join(", ")}`, 404);
  const r = await modificarVariosPorId("Ingresos", new Map(ids.map((id) => [id, { CLIENTE: cliente }])), t);
  let programado = false;
  if (b.programado) {
    const tp = await leerTabla("Programados");
    const f = tp.filas.map((x) => aObjeto(tp, x.celdas)).find((o) => (o.ID || "").trim() === b.programado);
    if (!f) throw new ErrorN8n(`No existe el programado ${b.programado}`, 404);
    const notas = /Cliente:\s*[^.]+/i.test(f.NOTAS || "") ? f.NOTAS.replace(/Cliente:\s*[^.]+/i, `Cliente: ${cliente}`) : [`Cliente: ${cliente}.`, f.NOTAS || ""].filter(Boolean).join(" ");
    await modificarPorId("Programados", b.programado, { NOTAS: notas });
    programado = true;
  }
  return { ok: true, cambiados: r.filas, programado };
});
