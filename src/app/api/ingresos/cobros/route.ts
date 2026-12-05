import { manejar } from "@/lib/ruta";
import { sincronizarTaller } from "@/lib/tallerSync";
import { registrarCobro, cobrarPedido, modificarCobro, borrarCobro } from "@/lib/ingresosSrv";
import { ErrorN8n } from "@/lib/n8n";

export const dynamic = "force-dynamic";

export const POST = manejar(async (req: Request) => {
  const b = (await req.json()) as { ingreso: string; ingresos?: string[]; importe?: number | string; fecha?: string; metodo?: string; notas?: string; destino?: string };
  // Pedido entero: un cobro por posición, por lo que le quede a cada una.
  if (Array.isArray(b.ingresos)) {
    const r = { ok: true, ...(await cobrarPedido({ ingresos: b.ingresos, fecha: b.fecha, metodo: b.metodo, notas: b.notas })) };
    await sincronizarTaller();
    return r;
  }
  if (!b.ingreso) throw new ErrorN8n("Falta el ingreso", 400);
  const r = { ok: true, ...(await registrarCobro(b)) };
  await sincronizarTaller(); // y a la hoja «Trabajos taller»
  return r;
});

export const PATCH = manejar(async (req: Request) => {
  const b = (await req.json()) as { id: string; importe?: number | string; fecha?: string; metodo?: string; notas?: string; destino?: string };
  if (!b.id) throw new ErrorN8n("Falta el ID del cobro", 400);
  const { id, ...resto } = b;
  const r = { ok: true, ...(await modificarCobro(id, resto)) };
  await sincronizarTaller(); // y a la hoja «Trabajos taller»
  return r;
});

export const DELETE = manejar(async (req: Request) => {
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!id) throw new ErrorN8n("Falta el ID del cobro", 400);
  const r = { ok: true, ...(await borrarCobro(id)) };
  await sincronizarTaller(); // y a la hoja «Trabajos taller»
  return r;
});
