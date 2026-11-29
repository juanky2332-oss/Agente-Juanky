import { manejar } from "@/lib/ruta";
import { leerCalendario, marcarTarea } from "@/lib/calendarioIg";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export const GET = manejar(async (req: Request) => {
  const q = new URL(req.url).searchParams;
  const desde = q.get("desde") ?? "", hasta = q.get("hasta") ?? "";
  if (!FECHA.test(desde) || !FECHA.test(hasta)) throw new Error("Fechas no válidas");
  return leerCalendario(desde, hasta);
});

export const PATCH = manejar(async (req: Request) => {
  const b = (await req.json().catch(() => ({}))) as { id?: string; hecho?: boolean; area?: string; titulo?: string };
  if (!b.id || typeof b.hecho !== "boolean") throw new Error("Falta la tarea");
  // para el historial: desde dónde se marcó
  const movil = /Mobi|Android|iPhone/i.test(req.headers.get("user-agent") ?? "");
  return marcarTarea({ id: b.id, hecho: b.hecho, area: b.area, titulo: b.titulo, desde: `panel de Juanky (${movil ? "móvil" : "ordenador"})` });
});
