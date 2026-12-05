import "server-only";
// Fichas de cliente del ERP (01-12-2026): pestaña «Clientes ERP» de la hoja del Agente Juanky.
// Los ingresos siguen guardando el NOMBRE del cliente (columna CLIENTE), como siempre: la ficha añade los datos
// (NIF, teléfono, correo, dirección, días de pago…). Al renombrar un cliente se cambia también en sus ingresos.
import { leerTabla, aObjeto, anadirFila, modificarPorId, modificarVariosPorId, borrarPorIds, siguienteId } from "./sheets";
import { ErrorN8n } from "./n8n";
import { isoAEs, hoyISO, normaliza } from "./parse";

const HOJA = "Clientes ERP";
export const CAMPOS_CLIENTE = ["NOMBRE", "NIF", "TELEFONO", "EMAIL", "DIRECCION", "NEGOCIO", "DIAS_PAGO", "CONTACTO", "NOTAS"] as const;

export interface FichaCliente {
  id: string; nombre: string; nif: string; telefono: string; email: string; direccion: string
  negocio: string; diasPago: string; contacto: string; notas: string; alta: string; activo: boolean
}
export type EntradaCliente = Partial<Record<"nombre" | "nif" | "telefono" | "email" | "direccion" | "negocio" | "diasPago" | "contacto" | "notas", string>>

const aFicha = (o: Record<string, string>): FichaCliente => ({
  id: (o.ID || "").trim(), nombre: (o.NOMBRE || "").trim(), nif: o.NIF || "", telefono: o.TELEFONO || "", email: o.EMAIL || "",
  direccion: o.DIRECCION || "", negocio: o.NEGOCIO || "", diasPago: o.DIAS_PAGO || "", contacto: o.CONTACTO || "", notas: o.NOTAS || "",
  alta: o.ALTA || "", activo: !/^(no|0|false)$/i.test((o.ACTIVO || "").trim()),
});

const columnas = (e: EntradaCliente) => {
  const c: Record<string, string> = {};
  const m: [keyof EntradaCliente, string][] = [["nombre", "NOMBRE"], ["nif", "NIF"], ["telefono", "TELEFONO"], ["email", "EMAIL"], ["direccion", "DIRECCION"], ["negocio", "NEGOCIO"], ["diasPago", "DIAS_PAGO"], ["contacto", "CONTACTO"], ["notas", "NOTAS"]];
  for (const [k, col] of m) if (e[k] !== undefined) c[col] = String(e[k] ?? "").trim().slice(0, 500);
  if (c.NIF) c.NIF = c.NIF.toUpperCase().replace(/\s+/g, "");
  if (c.EMAIL && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.EMAIL)) throw new ErrorN8n("El correo no parece válido", 400);
  if (c.DIAS_PAGO && !/^\d{1,3}$/.test(c.DIAS_PAGO)) throw new ErrorN8n("Los días de pago tienen que ser un número (0, 30, 60…)", 400);
  return c;
};

export async function leerClientes(): Promise<FichaCliente[]> {
  const t = await leerTabla(HOJA);
  return t.filas.map((f) => aFicha(aObjeto(t, f.celdas))).filter((c) => c.id && c.nombre);
}

export async function crearCliente(e: EntradaCliente) {
  const cols = columnas(e);
  if (!cols.NOMBRE) throw new ErrorN8n("Pon el nombre del cliente", 400);
  const t = await leerTabla(HOJA);
  const repetido = t.filas.map((f) => aObjeto(t, f.celdas)).find((o) => normaliza(o.NOMBRE) === normaliza(cols.NOMBRE));
  if (repetido) throw new ErrorN8n(`Ya tienes un cliente llamado «${repetido.NOMBRE}»`, 409);
  const id = siguienteId(t, "CL");
  await anadirFila(HOJA, { ...cols, ID: id, ALTA: isoAEs(hoyISO()), ACTIVO: "sí" }, t.cabecera);
  return { id };
}

/** Cambia la ficha. Si cambia el nombre y `renombrarIngresos`, también la columna CLIENTE de sus ingresos. */
export async function modificarCliente(id: string, e: EntradaCliente, renombrarIngresos = true) {
  const cols = columnas(e);
  if (cols.NOMBRE === "") throw new ErrorN8n("El nombre no puede quedar vacío", 400);
  const t = await leerTabla(HOJA);
  const fila = t.filas.find((f) => (aObjeto(t, f.celdas).ID || "").trim() === id);
  if (!fila) throw new ErrorN8n(`El cliente ${id} ya no existe. Recarga.`, 404);
  const antes = aFicha(aObjeto(t, fila.celdas));
  if (cols.NOMBRE && normaliza(cols.NOMBRE) !== normaliza(antes.nombre)) {
    const otro = t.filas.map((f) => aObjeto(t, f.celdas)).find((o) => o.ID !== id && normaliza(o.NOMBRE) === normaliza(cols.NOMBRE));
    if (otro) throw new ErrorN8n(`Ya tienes otro cliente llamado «${otro.NOMBRE}»`, 409);
  }
  await modificarPorId(HOJA, id, cols);
  let ingresosRenombrados = 0;
  if (renombrarIngresos && cols.NOMBRE && cols.NOMBRE !== antes.nombre) ingresosRenombrados = await renombrarEnIngresos(antes.nombre, cols.NOMBRE);
  return { id, ingresosRenombrados };
}

/** Cambia el nombre del cliente en todos sus ingresos (columna CLIENTE), de una sola escritura. */
export async function renombrarEnIngresos(de: string, a: string) {
  if (!de.trim() || normaliza(de) === normaliza(a) && de === a) return 0;
  const t = await leerTabla("Ingresos");
  const cambios = new Map<string, Record<string, unknown>>();
  for (const f of t.filas) {
    const o = aObjeto(t, f.celdas);
    if ((o.ID || "").trim() && normaliza(o.CLIENTE) === normaliza(de)) cambios.set(o.ID.trim(), { CLIENTE: a });
  }
  if (cambios.size) await modificarVariosPorId("Ingresos", cambios, t);
  return cambios.size;
}

/** Borra la ficha. Los ingresos NO se tocan (siguen con su nombre de cliente). */
export async function borrarCliente(id: string) {
  const n = await borrarPorIds(HOJA, [id]);
  if (!n) throw new ErrorN8n(`El cliente ${id} ya no existe. Recarga.`, 404);
  return { ok: true };
}
