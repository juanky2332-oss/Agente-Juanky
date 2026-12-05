import { manejar } from "@/lib/ruta";
import { ErrorGitHub } from "@/lib/github";
import { elegido, nuevaTarea, validarFotos } from "@/lib/agenteSrv";

export const maxDuration = 30;

// POST { texto, directo?, confirmar?, fotos? } → crea la tarea en GitHub y pone al agente a trabajar.
export const POST = manejar(async (req: Request, ctx: { params: Promise<{ repo: string }> }) => {
  const e = await elegido((await ctx.params).repo);
  const { texto, directo, confirmar, fotos } = (await req.json()) as { texto?: string; directo?: boolean; confirmar?: string; fotos?: unknown };
  if (!texto?.trim()) throw new ErrorGitHub("Escribe o dicta qué quieres que haga", 400);
  const numero = await nuevaTarea(e, texto.trim().slice(0, 20000), !!directo, confirmar, validarFotos(fotos));
  return { ok: true, numero };
});
