import type { MetadataRoute } from "next";

// Lo que usa el móvil al «Añadir a pantalla de inicio»: nombre, colores y el icono (su foto).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Juanky · Centro de mando",
    short_name: "Juanky",
    description: "Panel personal: gastos, ingresos del taller y Flownexion, tareas, agenda y el asistente.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#060911",
    theme_color: "#060911",
    lang: "es",
    icons: [
      { src: "/iconos/juanky-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/iconos/juanky-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/iconos/juanky-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
