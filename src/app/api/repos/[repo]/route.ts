import { manejar } from "@/lib/ruta";
import { gh, guardarConfiguracion, leerConfiguracion, ErrorGitHub } from "@/lib/github";
import { despliegueDe, elegido, esProduccion, tareasDe } from "@/lib/agenteSrv";

export const maxDuration = 30;
type Ctx = { params: Promise<{ repo: string }> };

// GET    → ficha del repositorio: datos, último despliegue, actividad reciente y tareas del agente
// PATCH  → { archivar: boolean }
// DELETE → { confirmar: "<nombre>" } — borra el repositorio de GitHub (irreversible)
export const GET = manejar(async (_req: Request, ctx: Ctx) => {
  const e = await elegido((await ctx.params).repo);
  const [tareas, despliegue, commits, prs] = await Promise.all([
    tareasDe(e),
    despliegueDe(e.full),
    gh<{ sha: string; html_url: string; commit: { message: string; author: { name: string; date: string } | null } }[]>(`/repos/${e.full}/commits?per_page=8`).catch(() => []),
    gh<{ number: number; title: string; html_url: string; user: { login: string } | null; created_at: string; head: { ref: string } }[]>(`/repos/${e.full}/pulls?state=open&per_page=20`).catch(() => []),
  ]);
  return {
    voz: !!process.env.OPENAI_API_KEY,
    repo: {
      nombre: e.repo.name,
      full: e.full,
      nivel: e.cfg.nivel,
      nota: e.cfg.nota || "",
      privado: e.repo.private,
      archivado: e.repo.archived,
      descripcion: e.repo.description || "",
      url: e.repo.html_url,
      web: despliegue?.url || e.repo.homepage || "",
      rama: e.repo.default_branch,
      actualizado: e.repo.pushed_at,
      lenguaje: e.repo.language || "",
    },
    despliegue,
    tareas,
    // Para «ver cómo va» sin tocar nada (lo único que se ve sin permiso en producción).
    actividad: commits.map((c) => ({ sha: c.sha.slice(0, 7), url: c.html_url, mensaje: c.commit.message.split("\n")[0], autor: c.commit.author?.name || "", fecha: c.commit.author?.date || null })),
    prsAbiertos: prs.map((p) => ({ numero: p.number, titulo: p.title, url: p.html_url, autor: p.user?.login || "", fecha: p.created_at, delAgente: p.head.ref.startsWith("agente/tarea-") })),
  };
});

export const PATCH = manejar(async (req: Request, ctx: Ctx) => {
  const e = await elegido((await ctx.params).repo);
  const { archivar } = (await req.json()) as { archivar?: boolean };
  if (typeof archivar !== "boolean") throw new ErrorGitHub("Falta archivar: true/false", 400);
  if (archivar && esProduccion(e)) throw new ErrorGitHub("Es un repositorio de producción: no se archiva desde la app. Cámbialo antes a «Normal» si de verdad quieres.", 403);
  await gh(`/repos/${e.full}`, { method: "PATCH", body: { archived: archivar } });
  return { ok: true };
});

export const DELETE = manejar(async (req: Request, ctx: Ctx) => {
  const e = await elegido((await ctx.params).repo);
  const { confirmar } = (await req.json().catch(() => ({}))) as { confirmar?: string };
  if (esProduccion(e)) throw new ErrorGitHub("Es un repositorio de producción: no se borra desde la app.", 403);
  if ((confirmar || "").trim() !== e.repo.name) throw new ErrorGitHub(`Para borrar, escribe exactamente «${e.repo.name}».`, 400);
  await gh(`/repos/${e.full}`, { method: "DELETE" });
  const cfg = await leerConfiguracion();
  delete cfg.repos[e.cfg.nombre];
  await guardarConfiguracion(cfg);
  return { ok: true };
});
