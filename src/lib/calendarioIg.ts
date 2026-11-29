import "server-only";

// Calendario de Instagram y web (29-11-2026): lo sirve el panel SEO (experto-en-seo, /api/ig/calendario) desde su base de datos
// (plan diario, cola de reels e historias y las tareas de Juanky). Aquí solo se pide y se marca; la app no guarda nada.
const BASE = (process.env.SEO_PANEL_URL || "https://experto-en-seo.vercel.app").replace(/\/$/, "");
const KEY = process.env.SEO_CAL_KEY || "";

async function pedir(ruta: string, init?: RequestInit) {
  if (!KEY) throw new Error("Falta SEO_CAL_KEY en las variables de la app: el calendario no puede leer el panel SEO.");
  let r: Response;
  try {
    r = await fetch(BASE + ruta, { ...init, cache: "no-store", headers: { "x-cal-key": KEY, "content-type": "application/json" }, signal: AbortSignal.timeout(25000) });
  } catch (e) {
    throw new Error((e as Error).name === "TimeoutError" ? "El panel SEO tarda demasiado en responder. Prueba otra vez con «Actualizar»." : "No hay conexión con el panel SEO.");
  }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(j?.error ? `Panel SEO: ${j.error}` : `El panel SEO respondió ${r.status}`);
  return j;
}

export const leerCalendario = (desde: string, hasta: string) => pedir(`/api/ig/calendario?desde=${desde}&hasta=${hasta}`);
export const marcarTarea = (b: { id: string; hecho: boolean; area?: string; titulo?: string; desde?: string }) => pedir("/api/ig/calendario", { method: "POST", body: JSON.stringify(b) });

// Plan de mejora y números de cada semana (29-11-2026): /api/ig/mejora del panel SEO, misma clave.
export const leerMejora = () => pedir("/api/ig/mejora");
export const marcarPasoMejora = (b: { id: string; paso: number; hecho: boolean; desde?: string }) => pedir("/api/ig/mejora", { method: "POST", body: JSON.stringify(b) });
