import { manejar } from "@/lib/ruta";
import { ErrorGitHub } from "@/lib/github";

export const maxDuration = 60;

// POST (multipart, campo «audio») → { texto }. Pasa la nota de voz a texto con OpenAI si hay
// OPENAI_API_KEY. Sin clave, la pantalla usa el dictado del propio móvil y no llama aquí.
export const POST = manejar(async (req: Request) => {
  const clave = process.env.OPENAI_API_KEY;
  if (!clave) throw new ErrorGitHub("La transcripción de audio no está configurada (falta OPENAI_API_KEY).", 501);
  const form = await req.formData();
  const audio = form.get("audio");
  if (!(audio instanceof Blob) || !audio.size) throw new ErrorGitHub("No ha llegado el audio", 400);
  if (audio.size > 20 * 1024 * 1024) throw new ErrorGitHub("Audio demasiado largo (máx. ~20 MB)", 413);
  const tipo = audio.type || "audio/webm";
  const ext = tipo.includes("mp4") || tipo.includes("m4a") ? "m4a" : tipo.includes("ogg") ? "ogg" : tipo.includes("wav") ? "wav" : "webm";
  const fd = new FormData();
  fd.append("file", audio, `nota.${ext}`);
  fd.append("model", process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe");
  fd.append("language", "es");
  const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { authorization: `Bearer ${clave}` }, body: fd });
  const j = (await r.json().catch(() => ({}))) as { text?: string; error?: { message?: string } };
  if (!r.ok) throw new ErrorGitHub("No he podido transcribir el audio: " + (j.error?.message || r.status), 502);
  return { texto: (j.text || "").trim() };
});
