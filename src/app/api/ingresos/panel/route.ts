import { manejar } from "@/lib/ruta";
import { montarPanel, actualizarPanel, PANEL_URL } from "@/lib/panelIngresos";

// Archivo «Panel de ingresos» en Google Sheets. GET: su enlace. POST: rehacerlo (formato y gráficas) y volcar datos.
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const GET = manejar(async () => ({ url: PANEL_URL }));

export const POST = manejar(async (req: Request) => {
  const { solo } = (await req.json().catch(() => ({}))) as { solo?: "datos" };
  if (solo === "datos") return { ok: true, url: PANEL_URL, cambiado: await actualizarPanel(true) };
  return { ok: true, ...(await montarPanel()) };
});
