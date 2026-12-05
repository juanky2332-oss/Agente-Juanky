import { manejar } from "@/lib/ruta";
import { ErrorGitHub } from "@/lib/github";
import { decidirPr, elegido } from "@/lib/agenteSrv";

export const maxDuration = 30;

// POST { accion: "aceptar" | "descartar", confirmar? } → fusiona o cierra el PR del agente.
// En repositorios de producción, aceptar exige confirmar con el nombre y que pasen las comprobaciones.
export const POST = manejar(async (req: Request, ctx: { params: Promise<{ repo: string; num: string }> }) => {
  const { repo, num } = await ctx.params;
  const n = Number(num);
  if (!Number.isInteger(n) || n < 1) throw new ErrorGitHub("PR no válido", 400);
  const { accion, confirmar } = (await req.json()) as { accion?: string; confirmar?: string };
  if (accion !== "aceptar" && accion !== "descartar") throw new ErrorGitHub("accion debe ser aceptar o descartar", 400);
  return decidirPr(await elegido(repo), n, accion, confirmar);
});
