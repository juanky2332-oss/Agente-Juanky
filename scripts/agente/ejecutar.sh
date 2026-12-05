#!/usr/bin/env bash
# Hace UNA tarea del agente (lo llama .github/workflows/agente.yml).
# Entrada (entorno): GH_TOKEN, CLAUDE_CODE_OAUTH_TOKEN o ANTHROPIC_API_KEY, AGENTE_REPOS, REPO (usuario/repo), ISSUE, DIRECTO.
# Ojo: si este repositorio es público, los registros de Actions también lo son. Por eso aquí no se
# imprime nada del código ni de la conversación: solo pasos y números.
set -euo pipefail

AQUI="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
MARCA='<!-- agente-juanky -->'

[[ "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "Repositorio no válido"; exit 2; }
[[ "$ISSUE" =~ ^[0-9]+$ ]] || { echo "Tarea no válida"; exit 2; }
NOMBRE="${REPO#*/}"

# Clave de Claude: vale la de la suscripción (CLAUDE_CODE_OAUTH_TOKEN) o una de API (ANTHROPIC_API_KEY).
# Se limpian espacios y saltos de línea, que se cuelan al copiar y pegar desde el móvil.
CLAUDE_CODE_OAUTH_TOKEN="$(printf '%s' "${CLAUDE_CODE_OAUTH_TOKEN:-}" | tr -d '[:space:]')"
ANTHROPIC_API_KEY="$(printf '%s' "${ANTHROPIC_API_KEY:-}" | tr -d '[:space:]')"
# Una clave de API pegada en el secreto de la suscripción también se acepta.
if [[ "$CLAUDE_CODE_OAUTH_TOKEN" == sk-ant-api* && -z "$ANTHROPIC_API_KEY" ]]; then
  ANTHROPIC_API_KEY="$CLAUDE_CODE_OAUTH_TOKEN"; CLAUDE_CODE_OAUTH_TOKEN=""
fi
if [[ -n "$ANTHROPIC_API_KEY" ]]; then unset CLAUDE_CODE_OAUTH_TOKEN; export ANTHROPIC_API_KEY; else unset ANTHROPIC_API_KEY; export CLAUDE_CODE_OAUTH_TOKEN; fi
if [[ -z "${ANTHROPIC_API_KEY:-}${CLAUDE_CODE_OAUTH_TOKEN:-}" ]]; then
  echo "Falta la clave de Claude"
  printf '%s' "Falta la clave de Claude. Crea en GitHub el secreto CLAUDE_CODE_OAUTH_TOKEN (o ANTHROPIC_API_KEY): mira el README, apartado Repositorios." > "${RUNNER_TEMP:-/tmp}/agente-motivo.txt"
  exit 1
fi
# Para diagnosticar sin enseñar la clave: solo el tipo y la longitud.
CLAVE="${ANTHROPIC_API_KEY:-${CLAUDE_CODE_OAUTH_TOKEN:-}}"
case "$CLAVE" in sk-ant-oat*) TIPO="suscripción (sk-ant-oat…)";; sk-ant-api*) TIPO="API (sk-ant-api…)";; *) TIPO="formato desconocido: no empieza por sk-ant-";; esac
echo "Clave de Claude: $TIPO, ${#CLAVE} caracteres"
if [[ "$CLAVE" == github_pat_* || "$CLAVE" == ghp_* || "$CLAVE" == gho_* ]]; then
  echo "En el secreto de Claude hay un token de GitHub"
  printf '%s' "En el secreto CLAUDE_CODE_OAUTH_TOKEN has pegado un token de GitHub (empieza por github_pat_), no el de Claude.
Cómo arreglarlo: en un ordenador con Claude Code ejecuta «claude setup-token», copia el token que sale (empieza por sk-ant-oat) y pégalo en GitHub → Agente-Juanky → Settings → Secrets and variables → Actions → CLAUDE_CODE_OAUTH_TOKEN → Update. Después dime «inténtalo otra vez»." > "${RUNNER_TEMP:-/tmp}/agente-motivo.txt"
  exit 1
fi
unset CLAVE

# ── 1. ¿Está en tu lista y con qué nivel? (la lista la guarda la app en la variable AGENTE_REPOS) ──
NIVEL="$(NOMBRE="$NOMBRE" node -e '
  let c = {}; try { c = JSON.parse(process.env.AGENTE_REPOS || "{}"); } catch {}
  const r = Object.entries(c.repos || {}).find(([k]) => k.toLowerCase() === process.env.NOMBRE.toLowerCase());
  process.stdout.write(r ? (r[1].nivel === "produccion" ? "produccion" : "normal") + "\t" + (r[1].nota || "") : "");
')"
[[ -n "$NIVEL" ]] || { echo "Ese repositorio no está en la lista de la app: no hago nada."; exit 2; }
NOTA="${NIVEL#*$'\t'}"; NIVEL="${NIVEL%%$'\t'*}"
[[ "$NIVEL" == "produccion" ]] && DIRECTO=false
echo "Nivel: $NIVEL · directo: $DIRECTO"

# ── 2. Identidad: los commits salen a tu nombre (Vercel los despliega sin pegas) ──
DUENO="$(gh api user -q .login)"
ID="$(gh api user -q .id)"
git config --global user.name "$DUENO"
git config --global user.email "${ID}+${DUENO}@users.noreply.github.com"
gh auth setup-git

# ── 3. Clonar y situarse en la rama de la tarea ──
BASE="$(gh api "repos/$REPO" -q .default_branch)"
RAMA="agente/tarea-$ISSUE"
git clone --quiet "https://github.com/$REPO.git" "$TMP/repo"
cd "$TMP/repo"
PREVIAS=""
if git ls-remote --exit-code --heads origin "$RAMA" >/dev/null 2>&1; then
  git fetch --quiet origin "$RAMA"
  git checkout --quiet -B "$RAMA" FETCH_HEAD
  # Si la rama principal avanzó, se trae para no trabajar sobre algo viejo.
  git merge --quiet --no-edit "origin/$BASE" >/dev/null 2>&1 || git merge --abort 2>/dev/null || true
  PREVIAS="$(git log --oneline "origin/$BASE..HEAD" | head -20)"
else
  git checkout --quiet -b "$RAMA"
fi
ANTES="$(git rev-parse HEAD)"

# ── 4. Conversación → instrucciones → Claude Code ──
gh api "repos/$REPO/issues/$ISSUE" > "$TMP/issue.json"
gh api "repos/$REPO/issues/$ISSUE/comments?per_page=100" > "$TMP/coms.json"
FOTOS_DIR="$TMP/fotos" DUENO="$DUENO" REPO="$REPO" RAMA="$RAMA" BASE="$BASE" NIVEL="$NIVEL" NOTA="$NOTA" ACCIONES_PREVIAS="$PREVIAS" \
  node "$AQUI/prompt.mjs" "$TMP/issue.json" "$TMP/coms.json" > "$TMP/prompt.md"

echo "Claude Code trabajando…"
set +e
claude -p --dangerously-skip-permissions --output-format json < "$TMP/prompt.md" > "$TMP/salida.json" 2> "$TMP/claude.err"
CODIGO=$?
set -e
RESPUESTA="$(node -e '
  const fs = require("fs"); let j = {};
  try { j = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch {}
  process.stdout.write(String(j.result || "").trim());
' "$TMP/salida.json")"
ES_ERROR="$(node -e '
  const fs = require("fs"); let j = {};
  try { j = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch {}
  process.stdout.write(j.is_error ? String(j.subtype || "error") : "");
' "$TMP/salida.json")"
echo "Claude terminó (código $CODIGO${ES_ERROR:+, $ES_ERROR})."
if [[ $CODIGO -ne 0 || -n "$ES_ERROR" ]]; then
  # Claude Code no ha podido trabajar (clave caducada, sin saldo…): se cuenta el motivo en la tarea.
  # El motivo es un mensaje de error de Claude Code, no código ni conversación; se tapan cadenas largas por si acaso.
  MOTIVO="$( { [[ -n "$RESPUESTA" ]] && printf '%s' "$RESPUESTA" || tail -c 600 "$TMP/claude.err"; } | head -c 600 | sed 's/[A-Za-z0-9_-]\{30,\}/***/g')"
  echo "Motivo: $MOTIVO"
  if grep -qiE '401|authenticat|invalid (bearer|api key|x-api-key)|oauth token' <<<"$MOTIVO"; then
    MOTIVO="La clave de Claude no es válida o ha caducado ($MOTIVO).
Cómo arreglarlo: en un ordenador con Claude Code ejecuta «claude setup-token», copia el token que sale (empieza por sk-ant-oat) y pégalo en GitHub → Agente-Juanky → Settings → Secrets and variables → Actions → CLAUDE_CODE_OAUTH_TOKEN → Update. Después dime «inténtalo otra vez»."
  fi
  printf '%s' "$MOTIVO" > "${RUNNER_TEMP:-/tmp}/agente-motivo.txt"
  exit 1
fi
[[ -n "$RESPUESTA" ]] || RESPUESTA="He terminado, pero no he dejado mensaje."

# ── 5. Lo que nunca se sube (secretos y workflows) ──
git reset --quiet -- . 2>/dev/null || true
git checkout --quiet -- .github/workflows 2>/dev/null || true
# (grep sin coincidencias devuelve 1: con pipefail tumbaría el script, de ahí el «|| true»)
git ls-files --others --exclude-standard | { grep -E '(^|/)\.env' || true; } | xargs -r rm -f
git ls-files -m | { grep -E '(^|/)\.env' || true; } | xargs -r git checkout --quiet --
git add -A
git reset --quiet -- '.github/workflows' 2>/dev/null || true

# Archivos delicados: se avisa en el PR (en producción, bien visible).
DELICADOS="$(git diff --cached --name-only | grep -Ei '(^|/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|vercel\.json|next\.config\.[a-z]+|middleware\.[a-z]+|proxy\.[a-z]+|.*migrations?/.*|.*\.sql|prisma/schema\.prisma|supabase/.*)$' || true)"

PR_URL=""; PR_NUM=""
if ! git diff --cached --quiet; then
  TITULO="$(node -e 'const j=require(process.argv[1]); process.stdout.write(j.title)' "$TMP/issue.json")"
  git commit --quiet -m "Agente: $TITULO" -m "Tarea #$ISSUE pedida desde la app Juanky."
  git push --quiet origin "$RAMA"
  echo "Cambios subidos a la rama."
  PR_NUM="$(gh api "repos/$REPO/pulls?head=$DUENO:$RAMA&state=open" -q '.[0].number // empty')"
  {
    printf '%s\n\n' "$RESPUESTA"
    if [[ -n "$DELICADOS" ]]; then
      printf '### ⚠️ Toca archivos delicados\n'; printf -- '- `%s`\n' $DELICADOS; printf '\n'
    fi
    [[ "$NIVEL" == "produccion" ]] && printf '> 🔒 Repositorio de **producción (cliente)**: revisar con calma antes de aceptar.\n\n'
    printf 'Closes #%s\n\n_Hecho por el agente de la app Juanky (Claude Code)._\n' "$ISSUE"
  } > "$TMP/pr.md"
  if [[ -z "$PR_NUM" ]]; then
    PR_NUM="$(gh api "repos/$REPO/pulls" -f title="$TITULO" -f head="$RAMA" -f base="$BASE" -F body=@"$TMP/pr.md" -q .number)"
  else
    gh api -X PATCH "repos/$REPO/pulls/$PR_NUM" -F body=@"$TMP/pr.md" >/dev/null
  fi
  PR_URL="https://github.com/$REPO/pull/$PR_NUM"
  echo "PR #$PR_NUM listo."
elif [[ "$(git rev-parse HEAD)" != "$ANTES" ]]; then
  git push --quiet origin "$RAMA" || true
fi

# ── 6. ¿Aplicar directamente? (solo nivel normal y si lo pediste) ──
APLICADO=""
if [[ -n "$PR_NUM" && "$DIRECTO" == "true" ]]; then
  if gh api -X PUT "repos/$REPO/pulls/$PR_NUM/merge" -f merge_method=squash >/dev/null 2>&1; then
    gh api -X DELETE "repos/$REPO/git/refs/heads/$RAMA" >/dev/null 2>&1 || true
    APLICADO="✅ Aplicado directamente en \`$BASE\`, como pediste."
  else
    APLICADO="⚠️ Pediste aplicarlo directamente, pero GitHub no me ha dejado fusionarlo. Revísalo y acéptalo desde la app."
  fi
fi

# ── 7. Contestar en la tarea ──
{
  printf '%s\n\n%s\n' "$MARCA" "$RESPUESTA"
  if [[ -n "$PR_URL" ]]; then
    printf '\n---\n📦 Cambios: %s\n' "$PR_URL"
    [[ -n "$DELICADOS" ]] && printf '⚠️ Toca archivos delicados: %s\n' "$(echo $DELICADOS | tr ' ' ',')"
    [[ -n "$APLICADO" ]] && printf '%s\n' "$APLICADO"
  fi
} > "$TMP/respuesta.md"
gh api "repos/$REPO/issues/$ISSUE/comments" -F body=@"$TMP/respuesta.md" >/dev/null
echo "Respuesta publicada en la tarea."
