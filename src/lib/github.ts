import "server-only";
import { ErrorN8n } from "./n8n";
import { CONFIG_INICIAL, VARIABLE, leerConfig, type Config } from "./agente";

// Cliente mínimo de la API REST de GitHub con el token del dueño (GITHUB_TOKEN en Vercel).
// Lo que el token no permita, GitHub lo rechaza: aquí solo se traduce el error a algo legible.

const API = process.env.GITHUB_API_URL || "https://api.github.com"; // otra URL solo para GitHub Enterprise o pruebas

export const githubListo = () => !!process.env.GITHUB_TOKEN;

export class ErrorGitHub extends ErrorN8n {}

function explicar(status: number, msg: string, ruta: string) {
  if (status === 401) return "GitHub no acepta el token (GITHUB_TOKEN): ha caducado o está mal copiado.";
  if (status === 403 && /rate limit/i.test(msg)) return "GitHub dice que hemos hecho demasiadas consultas. Espera un minuto.";
  if (status === 403 || status === 404) return `GitHub no deja hacer eso (${status}): ${msg}. Revisa que el token tenga ese permiso. [${ruta.split("?")[0]}]`;
  return `GitHub respondió ${status}: ${msg}`;
}

export async function gh<T = unknown>(ruta: string, op: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new ErrorGitHub("Falta GITHUB_TOKEN en Vercel (mira Repositorios → Cómo configurarlo).", 503);
  let r: Response;
  try {
    r = await fetch(API + ruta, {
      method: op.method || "GET",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(op.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: op.body !== undefined ? JSON.stringify(op.body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ErrorGitHub("No hay conexión con GitHub ahora mismo.", 502);
  }
  if (r.status === 204) return null as T;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (j as { message?: string }).message || r.statusText;
    throw new ErrorGitHub(explicar(r.status, msg, ruta), r.status === 401 || r.status === 403 || r.status === 404 ? 502 : r.status >= 500 ? 502 : r.status);
  }
  return j as T;
}

/** Contenido crudo de un archivo (p. ej. una foto adjunta), sin pasar por JSON. */
export async function ghArchivo(ruta: string): Promise<Response> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new ErrorGitHub("Falta GITHUB_TOKEN en Vercel.", 503);
  const r = await fetch(API + ruta, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github.raw+json", "x-github-api-version": "2022-11-28" }, cache: "no-store" });
  if (!r.ok) throw new ErrorGitHub(`GitHub no devuelve el archivo (${r.status})`, r.status === 404 ? 404 : 502);
  return r;
}

/** Igual que gh() pero devuelve null si GitHub dice 404 (p. ej. variable aún no creada). */
export async function ghSiExiste<T>(ruta: string): Promise<T | null> {
  try {
    return await gh<T>(ruta);
  } catch (e) {
    if (e instanceof ErrorGitHub && /\(404\)/.test(e.message)) return null;
    throw e;
  }
}

let dueno: string | null = null;
/** Usuario dueño del token (el que hace los cambios). */
export async function login(): Promise<string> {
  if (!dueno) dueno = (await gh<{ login: string }>("/user")).login;
  return dueno;
}

/** Repositorio de ESTA app, donde viven el workflow del agente y la configuración. */
export function repoAgente(): string {
  const env = process.env.AGENTE_REPO?.trim();
  if (env) return env;
  const o = process.env.VERCEL_GIT_REPO_OWNER, s = process.env.VERCEL_GIT_REPO_SLUG;
  if (o && s) return `${o}/${s}`;
  throw new ErrorGitHub("No sé cuál es el repositorio de esta app: añade AGENTE_REPO (p. ej. usuario/Agente-Juanky) en Vercel.", 503);
}

export const completo = async (nombre: string) => `${await login()}/${nombre}`;

// ───────────── configuración (variable AGENTE_REPOS) ─────────────
export async function leerConfiguracion(): Promise<Config> {
  const v = await ghSiExiste<{ value: string }>(`/repos/${repoAgente()}/actions/variables/${VARIABLE}`);
  // Sin variable todavía: la lista inicial. Una vez guardada, manda lo guardado (aunque esté vacía).
  return v ? leerConfig(v.value) : structuredClone(CONFIG_INICIAL);
}

/** El workflow lee la variable: si aún no existe, se guarda la lista inicial antes de lanzarlo. */
export async function asegurarConfiguracion() {
  const v = await ghSiExiste(`/repos/${repoAgente()}/actions/variables/${VARIABLE}`);
  if (!v) await guardarConfiguracion(await leerConfiguracion());
}

export async function guardarConfiguracion(c: Config) {
  const base = `/repos/${repoAgente()}/actions/variables`;
  const value = JSON.stringify(c);
  const existe = await ghSiExiste(`${base}/${VARIABLE}`);
  if (existe) await gh(`${base}/${VARIABLE}`, { method: "PATCH", body: { name: VARIABLE, value } });
  else await gh(base, { method: "POST", body: { name: VARIABLE, value } });
}

// ───────────── tipos de lo que devuelve GitHub (solo lo que usamos) ─────────────
export interface RepoGh {
  name: string;
  full_name: string;
  private: boolean;
  archived: boolean;
  description: string | null;
  homepage: string | null;
  html_url: string;
  default_branch: string;
  pushed_at: string | null;
  language: string | null;
  has_issues: boolean;
  owner: { login: string };
}

export interface IssueGh {
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  created_at: string;
  updated_at: string;
  html_url: string;
  user: { login: string } | null;
  pull_request?: unknown;
}

/** Todos los repositorios del dueño (para el selector «Añadir repositorio»). */
export async function todosLosRepos(): Promise<RepoGh[]> {
  const out: RepoGh[] = [];
  for (let page = 1; page <= 5; page++) {
    const lote = await gh<RepoGh[]>(`/user/repos?affiliation=owner&sort=pushed&per_page=100&page=${page}`);
    out.push(...lote);
    if (lote.length < 100) break;
  }
  return out;
}
