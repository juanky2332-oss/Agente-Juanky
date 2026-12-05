import { manejar } from "@/lib/ruta";
import { gh, githubListo, guardarConfiguracion, leerConfiguracion, login, todosLosRepos, ErrorGitHub } from "@/lib/github";
import { ETIQUETA, dormido, enConfig, nombreValido, type Nivel } from "@/lib/agente";

export const maxDuration = 30;

// GET  /api/repos            → tus repositorios elegidos (+ tareas abiertas de cada uno)
// GET  /api/repos?todos=1    → además, todos los de GitHub para el selector «Añadir»
// PUT  /api/repos            → añadir/quitar un repositorio de la lista o cambiar su nivel
export const GET = manejar(async (req: Request) => {
  const voz = !!process.env.OPENAI_API_KEY;
  if (!githubListo()) return { listo: false, voz, elegidos: [], todos: [] };
  const todosPedidos = new URL(req.url).searchParams.get("todos") === "1";
  const [cfg, repos, dueno] = await Promise.all([leerConfiguracion(), todosLosRepos(), login()]);
  const abiertas = await gh<{ items: { repository_url: string }[] }>(
    `/search/issues?q=${encodeURIComponent(`label:${ETIQUETA} user:${dueno} is:issue is:open`)}&per_page=100`,
  ).catch(() => ({ items: [] }));
  const cuenta = new Map<string, number>();
  for (const i of abiertas.items) {
    const n = i.repository_url.split("/").pop()!.toLowerCase();
    cuenta.set(n, (cuenta.get(n) || 0) + 1);
  }
  const elegidos = Object.entries(cfg.repos).map(([nombre, c]) => {
    const r = repos.find((x) => x.name.toLowerCase() === nombre.toLowerCase());
    return {
      nombre: r?.name || nombre,
      nivel: c.nivel,
      nota: c.nota || "",
      existe: !!r,
      privado: r?.private ?? false,
      archivado: r?.archived ?? false,
      descripcion: r?.description || "",
      web: r?.homepage || "",
      actualizado: r?.pushed_at || null,
      lenguaje: r?.language || "",
      tareasAbiertas: cuenta.get(nombre.toLowerCase()) || 0,
    };
  });
  const todos = todosPedidos
    ? repos.map((r) => ({ nombre: r.name, privado: r.private, archivado: r.archived, descripcion: r.description || "", actualizado: r.pushed_at, dormido: dormido(r.pushed_at), elegido: !!enConfig(cfg, r.name) }))
    : [];
  return { listo: true, voz, dueno, elegidos, todos };
});

export const PUT = manejar(async (req: Request) => {
  const b = (await req.json()) as { repo?: string; nivel?: Nivel; nota?: string; quitar?: boolean; confirmar?: string };
  if (!nombreValido(b.repo)) throw new ErrorGitHub("Falta el repositorio", 400);
  const cfg = await leerConfiguracion();
  const actual = enConfig(cfg, b.repo);
  // Bajar la guardia de un repositorio de producción exige escribir su nombre.
  if (actual?.nivel === "produccion" && (b.quitar || b.nivel === "normal") && (b.confirmar || "").trim().toLowerCase() !== actual.nombre.toLowerCase())
    throw new ErrorGitHub(`«${actual.nombre}» es de producción: escribe su nombre para confirmar.`, 400);
  if (b.quitar) {
    if (actual) delete cfg.repos[actual.nombre];
  } else {
    const nombre = actual?.nombre || b.repo;
    if (!actual) {
      // Solo se pueden añadir repositorios tuyos que existan.
      const existe = (await todosLosRepos()).find((r) => r.name.toLowerCase() === b.repo!.toLowerCase());
      if (!existe) throw new ErrorGitHub(`No encuentro «${b.repo}» entre tus repositorios`, 404);
    }
    cfg.repos[nombre] = {
      nivel: b.nivel === "produccion" ? "produccion" : b.nivel === "normal" ? "normal" : actual?.nivel || "normal",
      ...((b.nota ?? actual?.nota)?.trim() ? { nota: (b.nota ?? actual?.nota)!.trim().slice(0, 200) } : {}),
    };
  }
  await guardarConfiguracion(cfg);
  return { ok: true };
});
