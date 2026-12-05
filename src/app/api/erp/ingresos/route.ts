// ERP Juanky usa el MISMO manejador que la app (un solo motor). Lo que entra por aquí queda
// con origen «ERP» en el historial y en los avisos (ver lib/ruta.ts y lib/acceso.ts).
export { GET, POST, PATCH, DELETE } from "../../ingresos/route";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
