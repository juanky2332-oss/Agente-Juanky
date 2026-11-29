import { manejar } from "@/lib/ruta";
import { leerMejora, marcarPasoMejora } from "@/lib/calendarioIg";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const GET = manejar(async () => leerMejora());

export const PATCH = manejar(async (req: Request) => {
  const b = (await req.json().catch(() => ({}))) as { id?: string; paso?: number; hecho?: boolean };
  if (!b.id || typeof b.paso !== "number" || typeof b.hecho !== "boolean") throw new Error("Falta el paso");
  const movil = /Mobi|Android|iPhone/i.test(req.headers.get("user-agent") ?? "");
  return marcarPasoMejora({ id: b.id, paso: b.paso, hecho: b.hecho, desde: `panel de Juanky (${movil ? "móvil" : "ordenador"})` });
});
