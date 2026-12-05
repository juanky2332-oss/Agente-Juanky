// Lógica pura del «agente de repositorios» (sin red): la usan las rutas /api/repos/*,
// las pantallas /repos y los tests. Las tareas viven en GitHub, no en una base de datos:
//   - cada tarea es un issue del repositorio con la etiqueta ETIQUETA;
//   - lo que le pides son el cuerpo del issue y tus comentarios;
//   - lo que contesta el agente son comentarios que empiezan por MARCA;
//   - sus cambios van en la rama ramaDe(n) y en un PR que cierra el issue al aceptarlo.
// El workflow .github/workflows/agente.yml (scripts/agente/*) usa las mismas convenciones.

export const ETIQUETA = "agente-juanky";
export const MARCA = "<!-- agente-juanky -->";
export const WORKFLOW = "agente.yml";

export const ramaDe = (n: number) => `agente/tarea-${n}`;
/** Nombre que lleva cada ejecución del workflow (run-name): así se sabe de qué tarea es. */
export const tituloRun = (repo: string, n: number) => `Agente · ${repo}#${n}`;

/** Nombre de repositorio de GitHub válido (sin dueño). Evita rutas raras en la API. */
export function nombreValido(s: unknown): s is string {
  return typeof s === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(s) && s !== "." && s !== "..";
}

/** Título del issue: la primera línea de lo que pides, recortada. */
export function tituloDe(texto: string) {
  const l = texto.trim().split("\n")[0].trim().replace(/\s+/g, " ");
  return l.length > 70 ? l.slice(0, 67).trimEnd() + "…" : l || "Petición desde la app";
}

export interface Mensaje {
  de: "yo" | "agente";
  texto: string;
  fecha: string; // ISO
  fotos: string[]; // rutas en la rama RAMA_FOTOS del repositorio
}

// ───────────── fotos adjuntas ─────────────
// Las fotos se guardan en el MISMO repositorio (así un repo privado las mantiene privadas), en una
// rama aparte sin código (RAMA_FOTOS), y el mensaje lleva una marca con sus rutas. El workflow las
// descarga para que Claude Code las vea; la app las enseña a través de /api/repos/[repo]/foto.
export const RAMA_FOTOS = "agente-fotos";
export const MAX_FOTOS = 4;
const MARCA_FOTOS = /<!-- agente-fotos: (\[[^\]]*\]) -->/;
// Adjuntos admitidos (fotos y archivos). Nada ejecutable ni HTML.
export const EXTENSIONES = ["png", "jpg", "jpeg", "webp", "gif", "svg", "ico", "pdf", "txt", "md", "csv", "json"] as const;
const RUTA_FOTO = new RegExp(`^fotos/[A-Za-z0-9._-]{1,120}\\.(${EXTENSIONES.join("|")})$`);
export const rutaFotoValida = (r: unknown): r is string => typeof r === "string" && RUTA_FOTO.test(r);
export const esImagen = (ruta: string) => /\.(png|jpe?g|webp|gif|svg|ico)$/i.test(ruta);
/** Nombre legible del adjunto: «fotos/mxa1-k3j-logo.png» → «logo.png». */
export const nombreAdjunto = (ruta: string) => ruta.replace(/^fotos\//, "").replace(/^[a-z0-9]+-[a-z0-9]+-/, "");
/** Nombre de archivo seguro (sin rutas ni caracteres raros), conservando la extensión. */
export function nombreSeguro(nombre: string) {
  const limpio = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[\\/]/).pop()!.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "");
  return limpio.slice(-80) || "archivo";
}

/** Separa del cuerpo de un mensaje las fotos adjuntas (marca + enlaces para verlas en GitHub). */
export function separarFotos(cuerpo: string): { texto: string; fotos: string[] } {
  const m = cuerpo.match(MARCA_FOTOS);
  if (!m) return { texto: cuerpo.trim(), fotos: [] };
  let fotos: string[] = [];
  try {
    fotos = (JSON.parse(m[1]) as unknown[]).filter(rutaFotoValida).slice(0, MAX_FOTOS);
  } catch {}
  const texto = cuerpo.slice(0, m.index).replace(/\n*((!?\[[^\]]*\]\([^)]*\)|📎)\s*)+$/, "").trim();
  return { texto, fotos };
}

/** Cuerpo de un mensaje con fotos: texto, miniaturas visibles en GitHub y la marca para la app y el agente. */
export function cuerpoConFotos(texto: string, fotos: string[], repoCompleto: string): string {
  if (!fotos.length) return texto;
  const enlaces = fotos
    .map((f, i) => (esImagen(f) ? `![foto ${i + 1}](https://github.com/${repoCompleto}/blob/${RAMA_FOTOS}/${f}?raw=true)` : `📎 [${nombreAdjunto(f)}](https://github.com/${repoCompleto}/blob/${RAMA_FOTOS}/${f})`))
    .join("\n");
  return `${texto}\n\n${enlaces}\n\n<!-- agente-fotos: ${JSON.stringify(fotos)} -->`;
}

interface ComentarioGh {
  body?: string | null;
  created_at: string;
  user?: { login?: string } | null;
}

/**
 * Conversación de una tarea. Solo cuenta lo que escribe el dueño (con su token escribe también el
 * agente): en repositorios públicos cualquiera puede comentar y eso NO debe llegar al agente.
 */
export function mensajesDe(issue: ComentarioGh, comentarios: ComentarioGh[], dueno: string): Mensaje[] {
  const out: Mensaje[] = [];
  const propio = (c: ComentarioGh) => (c.user?.login || "").toLowerCase() === dueno.toLowerCase();
  if (propio(issue) && issue.body?.trim()) out.push({ de: "yo", ...separarFotos(issue.body), fecha: issue.created_at });
  for (const c of comentarios) {
    if (!propio(c) || !c.body?.trim()) continue;
    const b = c.body.trim();
    if (b.startsWith(MARCA)) out.push({ de: "agente", texto: b.slice(MARCA.length).trim(), fecha: c.created_at, fotos: [] });
    else out.push({ de: "yo", ...separarFotos(b), fecha: c.created_at });
  }
  return out.sort((a, b) => a.fecha.localeCompare(b.fecha));
}

export interface RunGh {
  status: string; // queued | in_progress | completed | waiting…
  conclusion: string | null; // success | failure | cancelled…
  created_at: string;
  html_url?: string;
  display_title?: string;
}

export interface PrGh {
  number: number;
  state: "open" | "closed";
  merged_at: string | null;
  html_url: string;
  created_at: string;
  head: { ref: string };
}

export type Estado = "en-cola" | "trabajando" | "revisar" | "aplicado" | "descartado" | "respondido" | "error" | "cerrada";

export const ESTADOS: Record<Estado, { txt: string; tono: "bien" | "alerta" | "aviso" | "info" }> = {
  "en-cola": { txt: "En cola", tono: "info" },
  trabajando: { txt: "Trabajando…", tono: "info" },
  revisar: { txt: "Para revisar", tono: "aviso" },
  aplicado: { txt: "Aplicado", tono: "bien" },
  descartado: { txt: "Descartado", tono: "info" },
  respondido: { txt: "Respondido", tono: "info" },
  error: { txt: "Ha fallado", tono: "alerta" },
  cerrada: { txt: "Cerrada", tono: "info" },
};

/** La ejecución más reciente del workflow para esa tarea. */
export function ultimoRun(runs: RunGh[], repo: string, n: number): RunGh | undefined {
  const t = tituloRun(repo, n);
  return runs.filter((r) => r.display_title === t).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

/** El PR más reciente de la rama de esa tarea. */
export function ultimoPr(prs: PrGh[], n: number): PrGh | undefined {
  const rama = ramaDe(n);
  return prs.filter((p) => p.head.ref === rama).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

const enMarcha = (r?: RunGh) => !!r && r.status !== "completed";

/** Estado de una tarea con su conversación completa (pantalla de la tarea). */
export function estadoDe(p: { mensajes: Mensaje[]; run?: RunGh; pr?: PrGh; abierta: boolean }): Estado {
  const ultimo = p.mensajes[p.mensajes.length - 1];
  if (enMarcha(p.run)) return "trabajando";
  if (ultimo?.de === "yo") {
    // Pedido sin respuesta: si ya hubo una ejecución DESPUÉS del pedido y terminó mal, falló;
    // si no la hay todavía, está en cola (GitHub tarda unos segundos en arrancarla).
    const margen = Date.parse(ultimo.fecha) - 60_000;
    if (p.run && Date.parse(p.run.created_at) >= margen && p.run.conclusion && p.run.conclusion !== "success") return "error";
    return "en-cola";
  }
  if (p.pr?.state === "open") return "revisar";
  if (p.pr?.merged_at) return "aplicado";
  if (ultimo?.texto.startsWith("⚠️")) return "error";
  if (p.pr) return "descartado";
  if (!p.abierta) return "cerrada";
  return "respondido";
}

/** Estado aproximado para la lista (sin leer los comentarios de cada tarea). */
export function estadoLista(p: { run?: RunGh; pr?: PrGh; abierta: boolean }): Estado {
  if (enMarcha(p.run)) return "trabajando";
  if (p.pr?.state === "open") return "revisar";
  if (p.run?.conclusion && p.run.conclusion !== "success" && (!p.pr || p.run.created_at > p.pr.created_at)) return "error";
  if (p.pr?.merged_at) return "aplicado";
  if (!p.abierta) return "cerrada";
  return "respondido";
}

/** «hace 3 h», «hace 2 d»… */
export function haceCuanto(iso: string | null | undefined, ahora = Date.now()) {
  if (!iso) return "";
  const s = Math.max(0, (ahora - Date.parse(iso)) / 1000);
  if (s < 60) return "ahora mismo";
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  if (s < 86400 * 45) return `hace ${Math.round(s / 86400)} d`;
  if (s < 86400 * 365) return `hace ${Math.round(s / (86400 * 30))} meses`;
  const a = Math.round(s / (86400 * 365));
  return `hace ${a} año${a > 1 ? "s" : ""}`;
}

/** Repos sin tocar en más de 6 meses: candidatos a archivar. */
export const MESES_DORMIDO = 6;
export function dormido(pushedAt: string | null | undefined, ahora = Date.now()) {
  return !!pushedAt && ahora - Date.parse(pushedAt) > MESES_DORMIDO * 30 * 86400000;
}

// ───────────── qué repositorios salen en la app y con qué cuidado ─────────────
// Se guarda en la variable de GitHub Actions AGENTE_REPOS del repositorio de esta app (no es pública,
// no redespliega nada al cambiarla y la lee también el workflow, que así aplica las mismas reglas).

export const VARIABLE = "AGENTE_REPOS";
export type Nivel = "normal" | "produccion";
export interface ConfigRepo {
  nivel: Nivel;
  nota?: string; // p. ej. «cliente X, en producción»
}
export interface Config {
  repos: Record<string, ConfigRepo>;
}

export const NIVELES: Record<Nivel, { txt: string; ayuda: string }> = {
  normal: { txt: "Normal", ayuda: "Tus proyectos: puedes dejar que aplique los cambios solo." },
  produccion: {
    txt: "Producción · cliente",
    ayuda: "Solo para consultar. Cada vez que quieras pedirle algo, aceptar o descartar, la app te pide permiso (escribir su nombre). El agente hace cambios mínimos con tests obligatorios y nunca aplica nada solo. No se puede archivar ni borrar desde la app.",
  },
};

/** Lista con la que empieza la app mientras no guardes la tuya (la eligió Juanky). */
export const CONFIG_INICIAL: Config = {
  repos: {
    "Agente-Juanky": { nivel: "normal" },
    "Experto-en-SEO": { nivel: "normal" },
    "radar-tiendas": { nivel: "normal" },
    "ERP-JUANKY": { nivel: "normal" },
    "ERP-MUESTRA": { nivel: "normal" },
    "presupuestos-ia": { nivel: "normal" },
    TransformaNOTE: { nivel: "normal" },
    "Flownexion-chatbot-ejemplo": { nivel: "produccion", nota: "Cliente en producción" },
    "METAL-MECANICA-OROZCO-": { nivel: "produccion", nota: "Cliente en producción" },
  },
};

/** ¿Lo que ha escrito para dar permiso coincide con el nombre del repositorio? */
export const permisoOk = (nombre: string, confirmar: unknown) => typeof confirmar === "string" && confirmar.trim().toLowerCase() === nombre.toLowerCase();

/** Lee la configuración guardada; si está vacía o rota, empieza sin repositorios (nunca falla). */
export function leerConfig(raw: unknown): Config {
  let j: unknown = raw;
  if (typeof raw === "string") {
    try {
      j = JSON.parse(raw);
    } catch {
      j = null;
    }
  }
  const repos: Record<string, ConfigRepo> = {};
  const fuente = (j as { repos?: unknown } | null)?.repos;
  if (fuente && typeof fuente === "object") {
    for (const [nombre, v] of Object.entries(fuente as Record<string, unknown>)) {
      if (!nombreValido(nombre)) continue;
      const o = (v || {}) as { nivel?: unknown; nota?: unknown };
      repos[nombre] = {
        nivel: o.nivel === "produccion" ? "produccion" : "normal",
        ...(typeof o.nota === "string" && o.nota.trim() ? { nota: o.nota.trim().slice(0, 200) } : {}),
      };
    }
  }
  return { repos };
}

/** Busca un repositorio en la configuración sin distinguir mayúsculas. */
export function enConfig(c: Config, nombre: string): (ConfigRepo & { nombre: string }) | undefined {
  const k = Object.keys(c.repos).find((x) => x.toLowerCase() === nombre.toLowerCase());
  return k ? { nombre: k, ...c.repos[k] } : undefined;
}
