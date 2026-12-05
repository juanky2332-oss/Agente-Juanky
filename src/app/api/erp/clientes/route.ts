import { manejar } from "@/lib/ruta";
import { leerClientes, crearCliente, modificarCliente, borrarCliente, renombrarEnIngresos, type EntradaCliente } from "@/lib/clientesSrv";
import { ErrorN8n } from "@/lib/n8n";

export const dynamic = "force-dynamic";

export const GET = manejar(async () => ({ clientes: await leerClientes() }));

export const POST = manejar(async (req: Request) => {
  const b = (await req.json()) as EntradaCliente & { renombrarDe?: string };
  const r = await crearCliente(b);
  // Ficha nueva para un cliente que ya salía en los ingresos con otro nombre escrito: se unifica
  const renombrados = b.renombrarDe && b.nombre && b.renombrarDe !== b.nombre ? await renombrarEnIngresos(b.renombrarDe, b.nombre) : 0;
  return { ok: true, ...r, ingresosRenombrados: renombrados };
});

export const PATCH = manejar(async (req: Request) => {
  const b = (await req.json()) as { id: string; cambios: EntradaCliente; renombrarIngresos?: boolean };
  if (!b.id) throw new ErrorN8n("Falta el ID del cliente", 400);
  return { ok: true, ...(await modificarCliente(b.id, b.cambios, b.renombrarIngresos !== false)) };
});

export const DELETE = manejar(async (req: Request) => {
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!id) throw new ErrorN8n("Falta el ID del cliente", 400);
  return await borrarCliente(id);
});
