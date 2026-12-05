import "server-only";
import { gh, login, repoAgente, leerConfiguracion, asegurarConfiguracion, ErrorGitHub, type IssueGh, type RepoGh } from "./github";
import { ETIQUETA, EXTENSIONES, MAX_FOTOS, RAMA_FOTOS, WORKFLOW, cuerpoConFotos, nombreSeguro, enConfig, estadoDe, estadoLista, mensajesDe, nombreValido, permisoOk, tituloDe, ultimoPr, ultimoRun, type ConfigRepo, type PrGh, type RunGh } from "./agente";

// Lo que hacen las rutas /api/repos/* contra GitHub. Toda la seguridad por nivel se decide AQUÍ
// (en el servidor), no en la pantalla: la pantalla solo la refleja.

export interface Elegido {
  repo: RepoGh;
  cfg: ConfigRepo & { nombre: string };
  full: string;
}

/** El repositorio solo existe para la app si está en tu lista. */
export async function elegido(nombre: string): Promise<Elegido> {
  if (!nombreValido(nombre)) throw new ErrorGitHub("Nombre de repositorio no válido", 400);
  const cfg = enConfig(await leerConfiguracion(), nombre);
  if (!cfg) throw new ErrorGitHub(`«${nombre}» no está en tu lista de repositorios. Añádelo desde Repositorios.`, 404);
  const full = `${await login()}/${cfg.nombre}`;
  const repo = await gh<RepoGh>(`/repos/${full}`);
  return { repo, cfg, full };
}

export const esProduccion = (e: Elegido) => e.cfg.nivel === "produccion";

/** Producción: cualquier acción exige permiso explícito en ESA petición (escribir el nombre). */
export function exigirPermiso(e: Elegido, confirmar: unknown) {
  if (esProduccion(e) && !permisoOk(e.cfg.nombre, confirmar))
    throw new ErrorGitHub(`«${e.cfg.nombre}» es de un cliente en producción: escribe su nombre para dar permiso.`, 403);
}

async function runsDelAgente(): Promise<RunGh[]> {
  const r = await gh<{ workflow_runs: RunGh[] }>(`/repos/${repoAgente()}/actions/workflows/${WORKFLOW}/runs?per_page=60`).catch((e) => {
    // Si el workflow aún no está en la rama principal, GitHub da 404: la app sigue funcionando sin estados de ejecución.
    if (e instanceof ErrorGitHub && /\(404\)/.test(e.message)) return { workflow_runs: [] };
    throw e;
  });
  return r.workflow_runs;
}

async function prsDelAgente(full: string): Promise<PrGh[]> {
  const prs = await gh<PrGh[]>(`/repos/${full}/pulls?state=all&per_page=60&sort=created&direction=desc`);
  return prs.filter((p) => p.head.ref.startsWith("agente/tarea-"));
}

/** Lista de tareas de un repositorio (sin leer conversaciones). */
export async function tareasDe(e: Elegido) {
  const [issues, prs, runs] = await Promise.all([
    gh<IssueGh[]>(`/repos/${e.full}/issues?labels=${ETIQUETA}&state=all&per_page=40&sort=updated`).catch(() => [] as IssueGh[]),
    prsDelAgente(e.full),
    runsDelAgente(),
  ]);
  return issues
    .filter((i) => !i.pull_request)
    .map((i) => {
      const pr = ultimoPr(prs, i.number), run = ultimoRun(runs, e.full, i.number);
      return { numero: i.number, titulo: i.title, abierta: i.state === "open", actualizada: i.updated_at, estado: estadoLista({ pr, run, abierta: i.state === "open" }), pr: pr?.number ?? null };
    });
}

/** Una tarea con su conversación, su PR (archivos tocados) y su estado. */
export async function tareaCompleta(e: Elegido, n: number) {
  const dueno = await login();
  const [issue, comentarios, prs, runs] = await Promise.all([
    gh<IssueGh>(`/repos/${e.full}/issues/${n}`),
    gh<{ body: string; created_at: string; user: { login: string } }[]>(`/repos/${e.full}/issues/${n}/comments?per_page=100`),
    prsDelAgente(e.full),
    runsDelAgente(),
  ]);
  if (issue.pull_request) throw new ErrorGitHub("Eso es un PR, no una tarea", 400);
  const mensajes = mensajesDe(issue, comentarios, dueno);
  const pr = ultimoPr(prs, n), run = ultimoRun(runs, e.full, n);
  let cambios: { archivo: string; estado: string; mas: number; menos: number }[] = [];
  let comprobaciones: Awaited<ReturnType<typeof comprobacionesDe>> | null = null;
  if (pr) {
    const [files, det] = await Promise.all([
      gh<{ filename: string; status: string; additions: number; deletions: number }[]>(`/repos/${e.full}/pulls/${pr.number}/files?per_page=100`),
      gh<{ head: { sha: string } }>(`/repos/${e.full}/pulls/${pr.number}`),
    ]);
    cambios = files.map((f) => ({ archivo: f.filename, estado: f.status, mas: f.additions, menos: f.deletions }));
    if (pr.state === "open") comprobaciones = await comprobacionesDe(e.full, det.head.sha);
  }
  return {
    numero: n,
    titulo: issue.title,
    url: issue.html_url,
    abierta: issue.state === "open",
    estado: estadoDe({ mensajes, run, pr, abierta: issue.state === "open" }),
    mensajes,
    run: run ? { estado: run.status, resultado: run.conclusion, url: run.html_url } : null,
    pr: pr ? { numero: pr.number, url: pr.html_url, abierto: pr.state === "open", fusionado: !!pr.merged_at, cambios, comprobaciones } : null,
  };
}

/** Estado de los tests/despliegues de previsualización de un commit (checks + statuses). */
export async function comprobacionesDe(full: string, sha: string) {
  const [checks, estados] = await Promise.all([
    gh<{ check_runs: { name: string; status: string; conclusion: string | null }[] }>(`/repos/${full}/commits/${sha}/check-runs?per_page=100`).catch(() => ({ check_runs: [] })),
    gh<{ statuses: { context: string; state: string }[] }>(`/repos/${full}/commits/${sha}/status`).catch(() => ({ statuses: [] })),
  ]);
  const lista = [
    ...checks.check_runs.map((c) => ({ nombre: c.name, estado: c.status !== "completed" ? "pendiente" : ["success", "neutral", "skipped"].includes(c.conclusion || "") ? "ok" : "fallo" })),
    ...estados.statuses.map((s) => ({ nombre: s.context, estado: s.state === "success" ? "ok" : s.state === "pending" ? "pendiente" : "fallo" })),
  ];
  return { lista, fallan: lista.filter((c) => c.estado === "fallo").length, pendientes: lista.filter((c) => c.estado === "pendiente").length };
}

/** Arranca el workflow del agente para esa tarea. El nivel NO viaja aquí: el workflow lo lee de la configuración. */
export async function lanzarAgente(e: Elegido, n: number, directo: boolean) {
  const agente = repoAgente();
  await asegurarConfiguracion();
  const { default_branch } = await gh<{ default_branch: string }>(`/repos/${agente}`);
  try {
    await gh(`/repos/${agente}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      body: { ref: default_branch, inputs: { repo: e.full, issue: String(n), directo: directo && !esProduccion(e) ? "true" : "false" } },
    });
  } catch (err) {
    if (err instanceof ErrorGitHub && /\(404\)/.test(err.message))
      throw new ErrorGitHub(`He guardado tu petición en GitHub, pero el agente no está instalado: falta ${WORKFLOW} en la rama ${default_branch} de ${agente}.`, 503);
    throw err;
  }
}

/** Crea la tarea (issue) y lanza el agente. Si el repositorio tiene los issues apagados, los enciende. */
// ───────────── fotos adjuntas ─────────────
export interface FotoNueva {
  datos: string; // base64 (sin «data:…;base64,»)
  tipo: string; // tipo MIME que dice el móvil (solo orientativo)
  nombre: string; // nombre original, ya limpio, con su extensión
}
const EXT_TIPO: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg", "application/pdf": "pdf", "text/plain": "txt" };
// Vercel no acepta peticiones de más de ~4,5 MB: el total (en base64) se queda por debajo.
const MAX_TOTAL_B64 = 4_200_000;

/** Comprueba fotos y archivos ANTES de crear nada (tipo, tamaño y número). */
export function validarFotos(fotos: unknown): FotoNueva[] {
  if (fotos === undefined || fotos === null) return [];
  if (!Array.isArray(fotos)) throw new ErrorGitHub("Adjuntos mal enviados", 400);
  if (fotos.length > MAX_FOTOS) throw new ErrorGitHub(`Como mucho ${MAX_FOTOS} adjuntos por mensaje`, 400);
  const lista = fotos.map((f) => {
    const o = (f || {}) as Partial<FotoNueva>;
    if (typeof o.datos !== "string") throw new ErrorGitHub("Adjunto vacío", 400);
    const limpio = nombreSeguro(String(o.nombre || "archivo"));
    let ext = (limpio.split(".").pop() || "").toLowerCase();
    if (!(EXTENSIONES as readonly string[]).includes(ext)) ext = EXT_TIPO[o.tipo || ""] || "";
    if (!ext) throw new ErrorGitHub(`No admito ese tipo de archivo (${limpio}). Vale: ${EXTENSIONES.join(", ")}.`, 400);
    const base = limpio.replace(/\.[^.]*$/, "") || "archivo";
    return { datos: o.datos.replace(/^data:[^,]+,/, ""), tipo: o.tipo || "", nombre: `${base}.${ext}` };
  });
  if (lista.reduce((n, f) => n + f.datos.length, 0) > MAX_TOTAL_B64) throw new ErrorGitHub("Los adjuntos pesan demasiado (máx. ~3 MB en total por mensaje)", 413);
  return lista;
}

/** Rama sin código solo para fotos. Lleva un vercel.json que evita que Vercel intente publicarla. */
async function asegurarRamaFotos(full: string) {
  const existe = await gh(`/repos/${full}/git/ref/heads/${RAMA_FOTOS}`).then(() => true, () => false);
  if (existe) return;
  const tree = await gh<{ sha: string }>(`/repos/${full}/git/trees`, {
    method: "POST",
    body: {
      tree: [
        { path: "LEEME.md", mode: "100644", type: "blob", content: "Fotos que adjuntas al agente desde la app Juanky. No es código: no hace falta tocar esta rama.\n" },
        { path: "vercel.json", mode: "100644", type: "blob", content: JSON.stringify({ git: { deploymentEnabled: false } }, null, 2) + "\n" },
      ],
    },
  });
  const commit = await gh<{ sha: string }>(`/repos/${full}/git/commits`, { method: "POST", body: { message: "Rama de fotos del agente", tree: tree.sha, parents: [] } });
  await gh(`/repos/${full}/git/refs`, { method: "POST", body: { ref: `refs/heads/${RAMA_FOTOS}`, sha: commit.sha } }).catch((err) => {
    if (!(err instanceof ErrorGitHub && /already exists|422/.test(err.message))) throw err;
  });
}

/** Sube las fotos (una a una: cada una es un commit en la rama de fotos) y devuelve sus rutas. */
async function subirFotos(e: Elegido, fotos: FotoNueva[]): Promise<string[]> {
  if (!fotos.length) return [];
  await asegurarRamaFotos(e.full);
  const rutas: string[] = [];
  for (const f of fotos) {
    const ruta = `fotos/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${f.nombre}`;
    await gh(`/repos/${e.full}/contents/${ruta}`, { method: "PUT", body: { message: `Adjunto para el agente: ${f.nombre}`, content: f.datos, branch: RAMA_FOTOS } });
    rutas.push(ruta);
  }
  return rutas;
}

export async function nuevaTarea(e: Elegido, texto: string, directo: boolean, confirmar?: string, fotos: FotoNueva[] = []) {
  exigirPermiso(e, confirmar);
  if (e.repo.archived) throw new ErrorGitHub("Ese repositorio está archivado: desarchívalo para pedirle cambios.", 409);
  if (!e.repo.has_issues) await gh(`/repos/${e.full}`, { method: "PATCH", body: { has_issues: true } });
  await gh(`/repos/${e.full}/labels`, { method: "POST", body: { name: ETIQUETA, color: "7c3aed", description: "Tareas del agente de la app Juanky" } }).catch(() => null);
  const cuerpo = cuerpoConFotos(texto, await subirFotos(e, fotos), e.full);
  const issue = await gh<IssueGh>(`/repos/${e.full}/issues`, { method: "POST", body: { title: tituloDe(texto), body: cuerpo, labels: [ETIQUETA] } });
  await lanzarAgente(e, issue.number, directo);
  return issue.number;
}

export async function seguirTarea(e: Elegido, n: number, texto: string, directo: boolean, confirmar?: string, fotos: FotoNueva[] = []) {
  exigirPermiso(e, confirmar);
  if (e.repo.archived) throw new ErrorGitHub("Ese repositorio está archivado.", 409);
  const issue = await gh<IssueGh>(`/repos/${e.full}/issues/${n}`);
  if (issue.state === "closed") await gh(`/repos/${e.full}/issues/${n}`, { method: "PATCH", body: { state: "open" } });
  await gh(`/repos/${e.full}/issues/${n}/comments`, { method: "POST", body: { body: cuerpoConFotos(texto, await subirFotos(e, fotos), e.full) } });
  await lanzarAgente(e, n, directo);
}

/** Aceptar (fusionar) o descartar el PR de una tarea, con las reglas del nivel. */
export async function decidirPr(e: Elegido, numeroPr: number, accion: "aceptar" | "descartar", confirmar?: string) {
  const pr = await gh<{ number: number; state: string; merged: boolean; head: { ref: string; sha: string }; title: string }>(`/repos/${e.full}/pulls/${numeroPr}`);
  exigirPermiso(e, confirmar);
  if (!pr.head.ref.startsWith("agente/tarea-")) throw new ErrorGitHub("Ese PR no es del agente: decídelo en GitHub.", 400);
  if (pr.state !== "open") throw new ErrorGitHub(pr.merged ? "Ya estaba aceptado." : "Ese PR ya está cerrado.", 409);
  const borrarRama = () => gh(`/repos/${e.full}/git/refs/heads/${pr.head.ref}`, { method: "DELETE" }).catch(() => null);
  if (accion === "descartar") {
    await gh(`/repos/${e.full}/pulls/${numeroPr}`, { method: "PATCH", body: { state: "closed" } });
    await borrarRama();
    return { ok: true, mensaje: "Cambios descartados. La tarea sigue abierta por si quieres pedir otra cosa." };
  }
  if (esProduccion(e)) {
    const c = await comprobacionesDe(e.full, pr.head.sha);
    if (c.fallan) throw new ErrorGitHub(`No se puede aceptar: fallan ${c.fallan} comprobación(es). Pídele al agente que lo arregle.`, 409);
    if (c.pendientes) throw new ErrorGitHub(`Espera: hay ${c.pendientes} comprobación(es) en marcha (tests o vista previa).`, 409);
  }
  await gh(`/repos/${e.full}/pulls/${numeroPr}/merge`, { method: "PUT", body: { merge_method: "squash", commit_title: `${pr.title} (#${numeroPr})` } });
  await borrarRama();
  return { ok: true, mensaje: "Aceptado: los cambios están en la rama principal. Si el proyecto está en Vercel, se publica solo en 1–2 minutos." };
}

/** Último despliegue de producción (Vercel lo publica como «deployment» en GitHub). */
export async function despliegueDe(full: string) {
  const deps = await gh<{ id: number; environment: string; created_at: string }[]>(`/repos/${full}/deployments?per_page=10`).catch(() => []);
  const prod = deps.find((d) => /^production$/i.test(d.environment)) || deps[0];
  if (!prod) return null;
  const st = await gh<{ state: string; environment_url?: string; target_url?: string; created_at: string }[]>(`/repos/${full}/deployments/${prod.id}/statuses?per_page=1`).catch(() => []);
  return { entorno: prod.environment, fecha: st[0]?.created_at || prod.created_at, estado: st[0]?.state || "desconocido", url: st[0]?.environment_url || null };
}

