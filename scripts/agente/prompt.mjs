// Monta las instrucciones para Claude Code a partir de la tarea (issue) y su conversación.
// Uso: node prompt.mjs <issue.json> <comentarios.json>  (resto por variables de entorno)
// Mismas reglas que src/lib/agente.ts → mensajesDe(): solo cuenta lo que escribe el dueño, y lo que
// empieza por MARCA es una respuesta anterior del agente.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MARCA = "<!-- agente-juanky -->";
// Fotos adjuntas: misma marca y rutas que src/lib/agente.ts (separarFotos / RAMA_FOTOS).
const MARCA_FOTOS = /<!-- agente-fotos: (\[[^\]]*\]) -->/;
const RUTA_FOTO = /^fotos\/[A-Za-z0-9._-]{1,120}\.(png|jpg|jpeg|webp|gif|svg|ico|pdf|txt|md|csv|json)$/;
const RAMA_FOTOS = "agente-fotos";
const FOTOS_DIR = process.env.FOTOS_DIR || "/tmp/agente-fotos";
const [, , fIssue, fComs] = process.argv;
/** Quita del texto la marca y las miniaturas, y descarga las fotos para que Claude las vea. */
function conFotos(cuerpo) {
  const m = cuerpo.match(MARCA_FOTOS);
  if (!m) return { texto: cuerpo.trim(), fotos: [] };
  let rutas = [];
  try { rutas = JSON.parse(m[1]).filter((r) => typeof r === "string" && RUTA_FOTO.test(r)).slice(0, 4); } catch {}
  const texto = cuerpo.slice(0, m.index).replace(/\n*((!?\[[^\]]*\]\([^)]*\)|📎)\s*)+$/, "").trim();
  mkdirSync(FOTOS_DIR, { recursive: true });
  const fotos = [];
  for (const r of rutas) {
    // Se guarda con su nombre original (logo.png…), sin el prefijo único.
    const destino = join(FOTOS_DIR, `${fotos.length + 1}-${r.replace(/^fotos\//, "").replace(/^[a-z0-9]+-[a-z0-9]+-/, "")}`);
    try {
      // Ojo: `gh api` con la cabecera «raw» rompe los binarios («transform: short source buffer»).
      // Se pide el blob en JSON (base64), que vale para archivos de hasta 100 MB.
      const gh = (ruta) => JSON.parse(execFileSync("gh", ["api", ruta], { maxBuffer: 200 * 1024 * 1024 }).toString());
      const { sha } = gh(`repos/${process.env.REPO}/contents/${r}?ref=${RAMA_FOTOS}`);
      const blob = gh(`repos/${process.env.REPO}/git/blobs/${sha}`);
      writeFileSync(destino, Buffer.from(blob.content, blob.encoding === "base64" ? "base64" : "utf8"));
      fotos.push(destino);
    } catch {
      console.error("No he podido descargar una foto adjunta");
    }
  }
  return { texto, fotos };
}

const { DUENO = "", REPO = "", RAMA = "", BASE = "", NIVEL = "normal", NOTA = "", ACCIONES_PREVIAS = "" } = process.env;

const issue = JSON.parse(readFileSync(fIssue, "utf8"));
const coms = JSON.parse(readFileSync(fComs, "utf8"));
const propio = (c) => (c.user?.login || "").toLowerCase() === DUENO.toLowerCase();

const mensajes = [];
if (propio(issue) && issue.body?.trim()) mensajes.push({ de: "Juanky", ...conFotos(issue.body), fecha: issue.created_at });
for (const c of coms) {
  if (!propio(c) || !c.body?.trim()) continue;
  const b = c.body.trim();
  mensajes.push(b.startsWith(MARCA) ? { de: "Tú (agente)", texto: b.slice(MARCA.length).trim(), fecha: c.created_at, fotos: [] } : { de: "Juanky", ...conFotos(b), fecha: c.created_at });
}
mensajes.sort((a, b) => a.fecha.localeCompare(b.fecha));
const ultimo = [...mensajes].reverse().find((m) => m.de === "Juanky");
if (!ultimo) {
  console.error("La tarea no tiene ninguna petición del dueño del repositorio.");
  process.exit(3);
}
const anteriores = mensajes.slice(0, mensajes.lastIndexOf(ultimo));
const verFotos = (m) => (m.fotos?.length ? `\n\n[Adjunta ${m.fotos.length} archivo(s). Ábrelos con la herramienta Read y míralos con atención antes de cambiar nada: ${m.fotos.join(", ")}]` : "");

const produccion = NIVEL === "produccion";
const reglasProduccion = `
## ⚠️ REPOSITORIO DE PRODUCCIÓN${NOTA ? ` (${NOTA})` : ""}
Esta aplicación la usan clientes reales ahora mismo. Extrema el cuidado:
- Cambios mínimos y localizados: solo lo que se pide. Nada de refactorizar, renombrar o «aprovechar para mejorar».
- No actualices ni añadas dependencias, no cambies configuración de despliegue, variables de entorno, autenticación, pagos ni el esquema de la base de datos (migraciones) salvo que se pida de forma explícita. Si la petición lo exige, NO lo hagas todavía: explica el riesgo y pide confirmación.
- Si la petición es ambigua o puede romper algo que usan los clientes, no toques nada: pregunta primero.
- Es OBLIGATORIO ejecutar los tests, el linter y el build que tenga el proyecto (mira package.json, Makefile, CI…) y que pasen. Si no puedes ejecutarlos, dilo claramente.
- En tu respuesta final incluye además: «Riesgos» (qué podría salir mal), «Cómo probarlo» (pasos concretos en la app) y «Cómo deshacerlo».
`;

const texto = `Eres el agente de programación de Juanky. Trabajas en el repositorio ${REPO}, ya clonado en el directorio actual, en la rama ${RAMA} (sale de ${BASE}).
Juanky te escribe desde el móvil, a veces dictando por voz: interpreta con sentido común las palabras mal transcritas.
${produccion ? reglasProduccion : ""}
## Cómo trabajar
- Haz los cambios directamente en los archivos. NO hagas commit, push ni PR: eso lo hace el sistema al terminar con lo que dejes en el directorio.
- Si el proyecto tiene CLAUDE.md, AGENTS.md o README con normas, síguelas.
- Comprueba tu trabajo: ejecuta los tests, el linter o el build que tenga el proyecto (instala dependencias si hace falta) y arregla lo que rompas.
- OBLIGATORIO si hay package.json con script «build»: antes de terminar instala dependencias (npm ci, pnpm i… según el lockfile) y ejecuta el build. Si falla, arréglalo; nunca des por terminado un cambio que no compila (Vercel lo rechazaría). Si no puedes ejecutarlo, dilo claramente en tu respuesta.
- No toques archivos .env ni secretos, ni .github/workflows. No escribas claves en el código.
- Si te pide algo que no se puede hacer en el código (crear una clave, cambiar algo en Vercel, etc.), explícale paso a paso qué tiene que hacer él.
- Si solo es una pregunta, contéstala sin cambiar archivos.
- Si te adjunta fotos o archivos, lee bien qué quiere hacer con ellos:
  · Si son para USARLOS en la app (un logo, el icono al instalarla en el móvil, una imagen de portada, un PDF descargable…), cópialos al sitio que corresponda del proyecto y conéctalos donde haga falta. Para iconos de una app web: genera los tamaños que pida el framework (p. ej. en Next.js app/icon.png 512×512, app/apple-icon.png 180×180, favicon y los iconos del manifest) y actualiza el manifest si lo hay. Tienes ImageMagick (\`convert\`) para recortar, redimensionar y convertir. Guarda los PNG siempre con canal alfa (prefijo \`PNG32:\` en la salida) y crea el favicon.ico a partir de PNG32 (p. ej. 16, 32 y 48 px): Next.js no compila si el .ico lleva imágenes sin canal alfa.
  · Si son una captura, un diseño o un boceto de REFERENCIA, úsalos para entender lo que quiere ver, sin copiarlos al proyecto.
  · Si no está claro, elige lo más lógico y dilo en tu respuesta.
  Los adjuntos están fuera del repositorio (en una carpeta temporal): no dejes rutas a esa carpeta en el código.
${ACCIONES_PREVIAS ? `\n## Lo que ya hay en esta rama\n${ACCIONES_PREVIAS}\n` : ""}
${anteriores.length ? `## Conversación hasta ahora\n${anteriores.map((m) => `### ${m.de}\n${m.texto}${verFotos(m)}`).join("\n\n")}\n` : ""}
## Lo que te pide ahora
${ultimo.texto}${verFotos(ultimo)}

## Tu respuesta final
Termina con un mensaje corto en español, para leer en el móvil y sin jerga técnica: qué has hecho, cómo comprobarlo y si necesitas algo de él. Si no has cambiado nada, di por qué.`;

process.stdout.write(texto);
