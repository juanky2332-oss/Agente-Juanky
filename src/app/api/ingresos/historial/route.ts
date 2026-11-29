import { manejar } from "@/lib/ruta";
import { historial, verDeshacer, deshacer } from "@/lib/historial";
import { sincronizarTaller } from "@/lib/tallerSync";
import { ErrorN8n } from "@/lib/n8n";

// Historial de cambios de los ingresos y «deshacer».
//   GET                → las últimas acciones
//   GET ?ver=GRUPO     → qué se desharía (sin tocar nada); ?ver=ultimo para la última
//   POST { grupo }     → deshacerla (comprueba antes que nada haya cambiado después)
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = manejar(async (req: Request) => {
  const ver = new URL(req.url).searchParams.get("ver");
  if (ver) return verDeshacer(ver === "ultimo" ? undefined : ver);
  return { acciones: await historial(40) };
});

export const POST = manejar(async (req: Request) => {
  const { grupo } = (await req.json().catch(() => ({}))) as { grupo?: string };
  if (!grupo) throw new ErrorN8n("Falta qué acción deshacer.", 400);
  const p = await deshacer(grupo, "app");
  await sincronizarTaller(); // y a tus hojas «Trabajos taller» / «Trabajos flownexion»
  return { ok: true, ...p };
});
