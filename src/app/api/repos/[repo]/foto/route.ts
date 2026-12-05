import { manejar } from "@/lib/ruta";
import { ghArchivo, ErrorGitHub } from "@/lib/github";
import { elegido } from "@/lib/agenteSrv";
import { RAMA_FOTOS, esImagen, nombreAdjunto, rutaFotoValida } from "@/lib/agente";

const TIPOS: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", ico: "image/x-icon",
  pdf: "application/pdf", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/plain; charset=utf-8", json: "text/plain; charset=utf-8",
};

// GET ?ruta=fotos/xxx.png → el adjunto (foto o archivo) (vale para repositorios privados: la pide el servidor con el token).
export const GET = manejar(async (req: Request, ctx: { params: Promise<{ repo: string }> }) => {
  const ruta = new URL(req.url).searchParams.get("ruta");
  if (!rutaFotoValida(ruta)) throw new ErrorGitHub("Foto no válida", 400);
  const e = await elegido((await ctx.params).repo);
  const r = await ghArchivo(`/repos/${e.full}/contents/${ruta}?ref=${RAMA_FOTOS}`);
  const ext = (ruta.split(".").pop() || "").toLowerCase();
  const tipo = TIPOS[ext] || "application/octet-stream";
  // Cada adjunto tiene nombre único y no cambia nunca: se puede guardar en el móvil.
  // Sandbox: aunque sea un SVG o un PDF con trucos, no puede ejecutar nada en la app.
  return new Response(r.body, {
    headers: {
      "content-type": tipo,
      "cache-control": "private, max-age=604800, immutable",
      "content-security-policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      "x-content-type-options": "nosniff",
      ...(esImagen(ruta) || ext === "pdf" ? {} : { "content-disposition": `attachment; filename="${nombreAdjunto(ruta)}"` }),
    },
  });
});
