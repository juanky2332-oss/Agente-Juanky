import { manejar } from "@/lib/ruta";
import { ghArchivo, ErrorGitHub } from "@/lib/github";
import { elegido } from "@/lib/agenteSrv";
import { RAMA_FOTOS, rutaFotoValida } from "@/lib/agente";

// GET ?ruta=fotos/xxx.jpg → la foto adjunta (vale para repositorios privados: la pide el servidor con el token).
export const GET = manejar(async (req: Request, ctx: { params: Promise<{ repo: string }> }) => {
  const ruta = new URL(req.url).searchParams.get("ruta");
  if (!rutaFotoValida(ruta)) throw new ErrorGitHub("Foto no válida", 400);
  const e = await elegido((await ctx.params).repo);
  const r = await ghArchivo(`/repos/${e.full}/contents/${ruta}?ref=${RAMA_FOTOS}`);
  const tipo = ruta.endsWith(".png") ? "image/png" : ruta.endsWith(".webp") ? "image/webp" : "image/jpeg";
  // Cada foto tiene nombre único y no cambia nunca: se puede guardar en el móvil.
  return new Response(r.body, { headers: { "content-type": tipo, "cache-control": "private, max-age=604800, immutable" } });
});
