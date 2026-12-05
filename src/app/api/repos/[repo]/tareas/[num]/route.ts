import { manejar } from "@/lib/ruta";
import { gh, ErrorGitHub } from "@/lib/github";
import { elegido, exigirPermiso, seguirTarea, tareaCompleta, validarFotos } from "@/lib/agenteSrv";

export const maxDuration = 30;
type Ctx = { params: Promise<{ repo: string; num: string }> };

async function abrir(ctx: Ctx) {
  const { repo, num } = await ctx.params;
  const n = Number(num);
  if (!Number.isInteger(n) || n < 1) throw new ErrorGitHub("Tarea no válida", 400);
  return { e: await elegido(repo), n };
}

// GET   → conversación, estado y PR de la tarea
// POST  { texto, directo?, confirmar?, fotos? } → nueva instrucción en la misma tarea (el agente sigue sobre su rama)
// PATCH { cerrar: true }    → cerrar la tarea sin más
export const GET = manejar(async (_req: Request, ctx: Ctx) => {
  const { e, n } = await abrir(ctx);
  return { produccion: e.cfg.nivel === "produccion", nombre: e.repo.name, ...(await tareaCompleta(e, n)) };
});

export const POST = manejar(async (req: Request, ctx: Ctx) => {
  const { e, n } = await abrir(ctx);
  const { texto, directo, confirmar, fotos } = (await req.json()) as { texto?: string; directo?: boolean; confirmar?: string; fotos?: unknown };
  if (!texto?.trim()) throw new ErrorGitHub("Escribe o dicta qué quieres que haga", 400);
  await seguirTarea(e, n, texto.trim().slice(0, 20000), !!directo, confirmar, validarFotos(fotos));
  return { ok: true };
});

export const PATCH = manejar(async (req: Request, ctx: Ctx) => {
  const { e, n } = await abrir(ctx);
  const { cerrar, confirmar } = (await req.json()) as { cerrar?: boolean; confirmar?: string };
  exigirPermiso(e, confirmar);
  await gh(`/repos/${e.full}/issues/${n}`, { method: "PATCH", body: { state: cerrar === false ? "open" : "closed" } });
  return { ok: true };
});
