// Monta las instrucciones para Claude Code a partir de la tarea (issue) y su conversación.
// Uso: node prompt.mjs <issue.json> <comentarios.json>  (resto por variables de entorno)
// Mismas reglas que src/lib/agente.ts → mensajesDe(): solo cuenta lo que escribe el dueño, y lo que
// empieza por MARCA es una respuesta anterior del agente.
import { readFileSync } from "node:fs";

const MARCA = "<!-- agente-juanky -->";
const [, , fIssue, fComs] = process.argv;
const { DUENO = "", REPO = "", RAMA = "", BASE = "", NIVEL = "normal", NOTA = "", ACCIONES_PREVIAS = "" } = process.env;

const issue = JSON.parse(readFileSync(fIssue, "utf8"));
const coms = JSON.parse(readFileSync(fComs, "utf8"));
const propio = (c) => (c.user?.login || "").toLowerCase() === DUENO.toLowerCase();

const mensajes = [];
if (propio(issue) && issue.body?.trim()) mensajes.push({ de: "Juanky", texto: issue.body.trim(), fecha: issue.created_at });
for (const c of coms) {
  if (!propio(c) || !c.body?.trim()) continue;
  const b = c.body.trim();
  mensajes.push(b.startsWith(MARCA) ? { de: "Tú (agente)", texto: b.slice(MARCA.length).trim(), fecha: c.created_at } : { de: "Juanky", texto: b, fecha: c.created_at });
}
mensajes.sort((a, b) => a.fecha.localeCompare(b.fecha));
const ultimo = [...mensajes].reverse().find((m) => m.de === "Juanky");
if (!ultimo) {
  console.error("La tarea no tiene ninguna petición del dueño del repositorio.");
  process.exit(3);
}
const anteriores = mensajes.slice(0, mensajes.lastIndexOf(ultimo));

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
- No toques archivos .env ni secretos, ni .github/workflows. No escribas claves en el código.
- Si te pide algo que no se puede hacer en el código (crear una clave, cambiar algo en Vercel, etc.), explícale paso a paso qué tiene que hacer él.
- Si solo es una pregunta, contéstala sin cambiar archivos.
${ACCIONES_PREVIAS ? `\n## Lo que ya hay en esta rama\n${ACCIONES_PREVIAS}\n` : ""}
${anteriores.length ? `## Conversación hasta ahora\n${anteriores.map((m) => `### ${m.de}\n${m.texto}`).join("\n\n")}\n` : ""}
## Lo que te pide ahora
${ultimo.texto}

## Tu respuesta final
Termina con un mensaje corto en español, para leer en el móvil y sin jerga técnica: qué has hecho, cómo comprobarlo y si necesitas algo de él. Si no has cambiado nada, di por qué.`;

process.stdout.write(texto);
