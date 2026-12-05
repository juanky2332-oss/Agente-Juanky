# Panel de Juanky

App web (Next.js 16) que acompaña al asistente de Telegram **MULTIAGENTE JUANKY** (n8n).
Lee y escribe **las mismas hojas de Google** que el bot, así que todo está sincronizado:
lo que apuntas en Telegram sale aquí y al revés.

## Módulos
- **Gastos** (el foco): gráficas por mes y categoría, pagos fijos detectados, factura a factura,
  análisis automático (importes que no cuadran, duplicados, subidas, comparación con precios de
  mercado de la pestaña *Referencias precios*) y análisis a fondo con IA. Subida de facturas
  (foto/PDF) con lectura automática de kWh, potencia, tarifa y cargos extra.
- **Ingresos**: taller y Flownexion (con «marcar cobrado» que respeta las fórmulas de la hoja).
- **Tareas**, **Agenda** (Google Calendar), **Asistente** (el mismo agente y la misma memoria),
  **Contactos/proveedores**, **Gastro**, **Bebé**, **Correo** y **Sistema**.

## Arquitectura
`App (Vercel)` → webhook `app-juanky-api` del workflow n8n **API APP JUANKY (dashboard)**
(`Pw3b7KyPHAW0gk52`) → Google Sheets / Calendar / Drive / OpenAI / Telegram con las credenciales
que ya tiene n8n. La app nunca ve esas credenciales. El chat usa la entrada `app-juanky-chat`
del propio multiagente.

Regla de la casa: **las cifras las calcula el código** (`src/lib/finanzas.ts`,
`src/lib/trabajos.ts`); la IA solo redacta sobre ellas.

## Variables de entorno
| Variable | Qué es |
|---|---|
| `N8N_BASE_URL` | `https://paneln8n.transformaconia.com` |
| `N8N_APP_KEY` | clave compartida con el nodo *Validar* del workflow de la API |
| `APP_PASSWORD` | contraseña de entrada al panel |
| `AUTH_SECRET` | secreto para firmar la cookie de sesión (32+ caracteres) |

## Repositorios (agente de GitHub con Claude Code)
Pantalla **Repositorios**: solo salen los repositorios que elijas (los demás, en «＋ Añadir»), en dos grupos:
- **Mis proyectos** (normal): le pides cambios escribiendo o por voz; el agente abre un PR y tú dices «Acepto».
  Con «Aplicar sin preguntarme» lo fusiona solo.
- **Clientes en producción**: solo consulta. Cualquier acción (pedir, aceptar, descartar, cerrar) pide permiso
  escribiendo el nombre del repositorio, también en el servidor. El agente hace cambios mínimos con tests
  obligatorios, nunca fusiona solo y no se puede aceptar si fallan las comprobaciones. No se archivan ni borran desde aquí.

Cómo funciona: cada petición es un *issue* con la etiqueta `agente-juanky` en ese repositorio. La app lanza el
workflow `.github/workflows/agente.yml` (aquí, en Agente-Juanky), que clona el repo, ejecuta Claude Code
(`scripts/agente/`), sube los cambios a `agente/tarea-N`, abre el PR y contesta en el issue. Al aceptar, la app
fusiona el PR y Vercel publica. Solo cuentan los comentarios del dueño: lo que escriban otros en un repo público
no le llega al agente. La lista de repos y su nivel se guardan en la variable de Actions `AGENTE_REPOS`.
Adjuntos: con 📎 se añaden hasta 4 fotos o archivos por mensaje (imágenes, SVG/ICO, PDF, texto, CSV, JSON; ~3 MB
en total). Van tal cual (un logo PNG conserva la transparencia); solo las fotos enormes se reducen. Se guardan en el
propio repositorio, en la rama `agente-fotos` (sin código y con Vercel desactivado). El agente los descarga y decide:
si son para usarlos (p. ej. «pon este logo como icono de la app») los coloca en el proyecto y genera los tamaños;
si son una captura de referencia, solo los mira.

| Dónde | Qué |
|---|---|
| Vercel `GITHUB_TOKEN` | token *fine-grained* con todos tus repos: Contents, Pull requests, Issues, Actions, Variables (lectura y escritura) y Administration (solo para archivar/borrar) |
| Vercel `OPENAI_API_KEY` (opcional) | pasar notas de voz a texto; sin ella se usa el dictado del navegador |
| Vercel `AGENTE_REPO` (opcional) | `usuario/Agente-Juanky` si Vercel no expone `VERCEL_GIT_REPO_*` |
| GitHub secreto `AGENTE_GH_TOKEN` | el mismo token de GitHub |
| GitHub secreto `CLAUDE_CODE_OAUTH_TOKEN` | sale de `claude setup-token` (usa tu suscripción de Claude; empieza por `sk-ant-oat`). En su lugar vale `ANTHROPIC_API_KEY` (clave de console.anthropic.com, `sk-ant-api…`, se paga por uso). Si falla, la tarea dice «La clave de Claude no es válida» |

## Desarrollo
```bash
npm install
npm run dev
```
