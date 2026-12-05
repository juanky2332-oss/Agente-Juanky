import "server-only";
// Operaciones de escritura de ingresos y cobros. Las usan la app (/api/ingresos) y el bot de
// Telegram (/api/bot/ingresos): una sola lógica, así los dos lados no pueden desincronizarse.
import { leerTabla, leerRangos, aTabla, aObjeto, anadirFila, anadirFilas, modificarPorId, modificarVariosPorId, borrarPorIds, siguienteId, filaPorId } from "./sheets";
import { ErrorN8n, avisarTelegram, escHtml } from "./n8n";
import { origenActual } from "./historialRegistro";

/** Desde dónde se ha hecho (para los avisos y la columna ORIGEN): el ERP entra por /api/erp. */
const esErp = () => origenActual() === "ERP";
const desde = () => (esErp() ? "el ERP" : "la app");
const origenApp = () => (esErp() ? "ERP" : "app");
import {
  aCobro, aDestino, montarIngresos, NEGOCIOS, normId, nombreIngreso, conceptoConPorcentaje, escalarPagosCliente,
  type Ingreso, type Destino,
} from "./ingresos";
import { num, importe as leerImporte, tieneNumero, fechaISO, isoAEs, hoyISO, eur } from "./parse";
import { sincronizarTaller } from "./tallerSync";

export interface EntradaIngreso {
  negocio?: string;
  cliente?: string;
  concepto?: string;
  referencia?: string;
  fecha?: string;
  importe?: number | string | null;
  totalTrabajo?: number | string | null;
  porcentaje?: number | string | null;
  unidades?: string | number;
  precioUnit?: number | string | null;
  tipo?: string;
  estado?: string;
  vencimiento?: string;
  notas?: string;
}

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const dec = (n: number) => String(r2(n));
export const fechaHoja = (v: string | undefined) => {
  if (!v) return "";
  const f = fechaISO(v);
  if (!f) throw new ErrorN8n("Fecha no válida: " + v, 400);
  return isoAEs(f);
};

/** Pasa la entrada a columnas. Si hay unidades × precio o total × %, el importe sale solo. */
function aColumnas(e: EntradaIngreso, parcial = false): Record<string, string> {
  const o: Record<string, string> = {};
  const vacio = (v: unknown) => v === undefined;
  if (!vacio(e.negocio)) {
    const n = NEGOCIOS.find((x) => x.toLowerCase() === String(e.negocio).toLowerCase());
    if (!n) throw new ErrorN8n("Negocio no válido (Taller, Flownexion u Otro)", 400);
    o.NEGOCIO = n;
  } else if (!parcial) throw new ErrorN8n("Falta el negocio (Taller o Flownexion)", 400);
  for (const [k, c] of [["cliente", "CLIENTE"], ["concepto", "CONCEPTO"], ["referencia", "REFERENCIA"], ["tipo", "TIPO"], ["estado", "ESTADO"], ["notas", "NOTAS"]] as const)
    if (!vacio(e[k])) o[c] = String(e[k] ?? "").trim();
  if (!vacio(e.unidades)) o.UNIDADES = String(e.unidades ?? "").trim();
  if (!vacio(e.fecha)) o.FECHA = fechaHoja(e.fecha);
  if (!vacio(e.vencimiento)) o.VENCIMIENTO = fechaHoja(e.vencimiento);
  const n = (v: unknown) => (tieneNumero(v) ? num(v) : null);
  // Lo que son euros (escritos por ti o por el bot) se leen con «1.500» = mil quinientos.
  const eu = (v: unknown) => (tieneNumero(v) ? leerImporte(v) : null);
  const uds = n(e.unidades), pu = eu(e.precioUnit);
  let total = eu(e.totalTrabajo);
  const pct = n(e.porcentaje);
  let imp = eu(e.importe);
  if (total === null && uds !== null && pu !== null) total = uds * pu;
  if (imp === null && total !== null) imp = pct !== null ? (total * pct) / 100 : total;
  if (!vacio(e.precioUnit)) o.PRECIO_UNIT = pu === null ? "" : dec(pu);
  if (!vacio(e.porcentaje)) o.PORCENTAJE = pct === null ? "" : dec(pct);
  if (!vacio(e.totalTrabajo) || total !== null) o.TOTAL_TRABAJO = total === null ? "" : dec(total);
  if (!vacio(e.importe) || imp !== null) {
    if (imp !== null && imp < 0) throw new ErrorN8n("El importe no puede ser negativo", 400);
    o.IMPORTE = imp === null ? "" : dec(imp);
  }
  if (!parcial && !o.CONCEPTO) throw new ErrorN8n("Falta el concepto", 400);
  return o;
}

export async function leerIngresos(): Promise<Ingreso[]> {
  await sincronizarTaller(); // lo que hayas tocado a mano en «Trabajos taller» entra antes de contestar
  const [iv, cv] = await leerRangos(["'Ingresos'!A1:Z3000", "'Cobros'!A1:Z5000"]);
  const ti = aTabla("Ingresos", iv), tc = aTabla("Cobros", cv);
  const cobros = tc.filas.map((f) => aCobro(f.fila, aObjeto(tc, f.celdas))).filter((c) => c.id);
  return montarIngresos(ti.filas.map((f) => ({ fila: f.fila, o: aObjeto(ti, f.celdas) })), cobros, hoyISO());
}

// En el taller, por el nº de pedido (así sabe exactamente cuál es).
const linea = (i: Pick<Ingreso, "id" | "negocio" | "cliente" | "concepto" | "referencia">) =>
  i.negocio === "Taller" && i.referencia ? `🔧 ${nombreIngreso(i)}` : `<code>#${i.id}</code> ${escHtml(i.negocio)} · ${escHtml(i.cliente ? i.cliente + " · " : "")}${escHtml(i.concepto)}`;

export async function crearIngreso(e: EntradaIngreso & { cobroInicial?: number | string; fechaCobro?: string; destinoCobro?: string }, avisar = true) {
  const t = await leerTabla("Ingresos");
  const id = siguienteId(t, "I");
  if (/^taller$/i.test(e.negocio || "") && /trabajo/i.test(e.tipo || "trabajo") && e.porcentaje === undefined && e.importe === undefined) e = { ...e, tipo: e.tipo || "trabajo", porcentaje: 10 };
  const cols = aColumnas(e);
  if (!cols.FECHA) cols.FECHA = isoAEs(hoyISO());
  await anadirFila("Ingresos", { ...cols, ID: id, ORIGEN: avisar ? origenApp() : "telegram" }, t.cabecera);
  let cobro: string | null = null;
  if (tieneNumero(e.cobroInicial) && leerImporte(e.cobroInicial) > 0) cobro = (await registrarCobro({ ingreso: id, importe: e.cobroInicial!, fecha: e.fechaCobro, destino: e.destinoCobro }, false)).id;
  if (avisar)
    await avisarTelegram(`💰 <b>Nuevo ingreso desde ${desde()}</b>\n${linea({ id, negocio: cols.NEGOCIO as Ingreso["negocio"], cliente: cols.CLIENTE || "", concepto: cols.CONCEPTO, referencia: cols.REFERENCIA || "" })}\nImporte: <b>${cols.IMPORTE ? eur(num(cols.IMPORTE)) : "sin precio"}</b>${cobro ? `\nYa cobrado: ${eur(leerImporte(e.cobroInicial))}` : ""}`);
  return { id, cobro };
}

export interface PosicionEntrada { concepto?: string; unidades?: string | number; precioUnit?: number | string | null }

/**
 * Un pedido con varias posiciones (02-12-2026). Cada posición es un ingreso propio con el MISMO
 * nº de pedido/OCC (o la misma referencia): así la hoja «Trabajos taller», el bot (que ya entiende
 * «un pedido con varias líneas») y los cobros siguen funcionando igual, y cada línea queda con sus
 * unidades × precio exactos. Se escribe todo de una sola vez (todas las líneas o ninguna).
 */
export async function crearPedido(
  comun: EntradaIngreso & { cobroInicial?: number | string; fechaCobro?: string },
  posiciones: PosicionEntrada[],
) {
  const pos = posiciones.filter((p) => String(p.concepto ?? "").trim() || tieneNumero(p.unidades) || tieneNumero(p.precioUnit));
  if (pos.length < 2) throw new ErrorN8n("Un pedido con posiciones necesita al menos 2 líneas", 400);
  if (pos.length > 40) throw new ErrorN8n("Como mucho 40 posiciones por pedido", 400);
  if (!String(comun.referencia ?? "").trim())
    throw new ErrorN8n("Pon el nº de pedido (o la OCC / referencia): es lo que une las posiciones entre sí", 400);
  pos.forEach((p, k) => {
    if (!String(p.concepto ?? "").trim()) throw new ErrorN8n(`La posición ${k + 1} no tiene descripción`, 400);
  });
  const t = await leerTabla("Ingresos");
  const base = +siguienteId(t, "I").slice(1);
  const filas: Record<string, string>[] = pos.map((p, k) => {
    const cols = aColumnas({ ...comun, concepto: String(p.concepto).trim(), unidades: p.unidades ?? "", precioUnit: p.precioUnit ?? null, importe: undefined, totalTrabajo: undefined });
    if (!cols.FECHA) cols.FECHA = isoAEs(hoyISO());
    return { ...cols, ID: "I" + String(base + k).padStart(3, "0"), ORIGEN: origenApp() };
  });
  // El cobro inicial se reparte por orden entre las posiciones, sin pasarse de lo de cada una.
  let resto = tieneNumero(comun.cobroInicial) ? leerImporte(comun.cobroInicial) : 0;
  const totalTuyo = r2(filas.reduce((s, f) => s + (f.IMPORTE ? num(f.IMPORTE) : 0), 0));
  if (resto > totalTuyo + 0.005) throw new ErrorN8n(`Has puesto ${eur(resto)} ya cobrados y lo tuyo del pedido es ${eur(totalTuyo)}`, 400);
  await anadirFilas("Ingresos", filas, t.cabecera);
  const cobros: Record<string, unknown>[] = [];
  if (resto > 0.005) {
    const tc = await leerTabla("Cobros");
    let c = +siguienteId(tc, "C").slice(1);
    const fecha = comun.fechaCobro ? fechaHoja(comun.fechaCobro) : isoAEs(hoyISO());
    for (const f of filas) {
      const parte = r2(Math.min(resto, f.IMPORTE ? num(f.IMPORTE) : 0));
      if (parte <= 0.005) continue;
      cobros.push({ ID: "C" + String(c++).padStart(3, "0"), INGRESO: f.ID, FECHA: fecha, IMPORTE: dec(parte), METODO: "", NOTAS: `cobro inicial del pedido ${comun.referencia}`, DESTINO: "yo" });
      resto = r2(resto - parte);
    }
    await anadirFilas("Cobros", cobros, tc.cabecera);
  }
  const lineas = filas.map((f) => `• <code>#${f.ID}</code> ${escHtml(f.CONCEPTO)}${f.UNIDADES ? ` · ${escHtml(f.UNIDADES)} × ${f.PRECIO_UNIT ? eur(num(f.PRECIO_UNIT)) : "?"}` : ""} → <b>${f.IMPORTE ? eur(num(f.IMPORTE)) : "sin precio"}</b>`);
  await avisarTelegram(`💰 <b>Nuevo pedido desde ${desde()}</b> (${filas.length} posiciones)\n${escHtml(filas[0].NEGOCIO)} · ${escHtml(comun.cliente || "")} · ${escHtml(String(comun.referencia))}\n${lineas.join("\n")}\nLo tuyo del pedido: <b>${eur(totalTuyo)}</b>${cobros.length ? `\nYa cobrado: ${eur(leerImporte(comun.cobroInicial))}` : ""}`);
  return { ids: filas.map((f) => f.ID), id: filas[0].ID, cobros: cobros.length };
}

/** Te han pagado un pedido entero: un cobro por posición, por lo que le quede a cada una (una sola escritura). */
export async function cobrarPedido(b: { ingresos: string[]; fecha?: string; metodo?: string; notas?: string }) {
  const ids = [...new Set((b.ingresos || []).map((x) => normId(x)))];
  if (!ids.length) throw new ErrorN8n("No hay posiciones que cobrar", 400);
  const ings = await leerIngresos();
  const sel = ids.map((id) => {
    const i = ings.find((x) => x.id === id);
    if (!i) throw new ErrorN8n(`#${id} ya no existe. Recarga.`, 404);
    return i;
  }).filter((i) => i.estado !== "anulado" && i.importe !== null && i.pendiente > 0.005);
  if (!sel.length) throw new ErrorN8n("Ese pedido no tiene nada pendiente de cobro", 400);
  const tc = await leerTabla("Cobros");
  let c = +siguienteId(tc, "C").slice(1);
  const fecha = b.fecha ? fechaHoja(b.fecha) : isoAEs(hoyISO());
  const filas = sel.map((i) => ({ ID: "C" + String(c++).padStart(3, "0"), INGRESO: i.id, FECHA: fecha, IMPORTE: dec(i.pendiente), METODO: b.metodo || "", NOTAS: [b.notas, "pago del pedido entero"].filter(Boolean).join(" · "), DESTINO: "yo" }));
  await anadirFilas("Cobros", filas, tc.cabecera);
  const total = r2(sel.reduce((s, i) => s + i.pendiente, 0));
  const despues = await leerIngresos();
  const falla = sel.filter((i) => (despues.find((x) => x.id === i.id)?.cobrado ?? 0) <= i.cobrado);
  if (falla.length) throw new ErrorN8n(`He escrito los cobros pero al releer no aparecen en ${falla.map((i) => "#" + i.id).join(", ")}. Revisa la hoja Cobros.`, 502);
  await avisarTelegram(`✅ <b>Pedido cobrado entero desde ${desde()}</b>\n${sel.map((i) => `• ${linea(i)}: ${eur(i.pendiente)}`).join("\n")}\nTotal: <b>${eur(total)}</b>${b.metodo ? " (" + escHtml(b.metodo) + ")" : ""}`);
  return { cobros: filas.length, total };
}

/** Lo que escribiría modificarIngreso (sin escribir nada). */
async function planModificar(id: string, e: EntradaIngreso) {
  // Si cambia el % o el total y no se ha tocado a mano lo tuyo, se recalcula (y el "NN %" del
  // concepto). Los pagos del cliente a Flownexion están en TU parte: se escalan con ella.
  let actual: Ingreso | undefined;
  // Lo mismo si cambian unidades o precio: sin esto, el importe salía como el 100 % del trabajo.
  const tocaPrecio = e.unidades !== undefined || e.precioUnit !== undefined;
  if ((e.porcentaje !== undefined || e.totalTrabajo !== undefined || tocaPrecio) && e.importe === undefined) {
    actual = (await leerIngresos()).find((x) => x.id === id);
    if (!actual) throw new ErrorN8n(`#${id} ya no existe`, 404);
    const n = (v: unknown) => (tieneNumero(v) ? num(v) : null);
    const eu = (v: unknown) => (tieneNumero(v) ? leerImporte(v) : null);
    const uds = e.unidades !== undefined ? n(e.unidades) : n(actual.unidades);
    const pu = e.precioUnit !== undefined ? eu(e.precioUnit) : actual.precioUnit;
    const total = e.totalTrabajo !== undefined ? eu(e.totalTrabajo) : tocaPrecio && uds !== null && pu !== null ? uds * pu : actual.totalTrabajo;
    const pct = e.porcentaje !== undefined ? n(e.porcentaje) : actual.porcentaje;
    if (total !== null && pct !== null) {
      e = { ...e, totalTrabajo: r2(total), importe: r2((total * pct) / 100) };
      if (e.concepto === undefined && e.porcentaje !== undefined) e.concepto = conceptoConPorcentaje(actual.concepto, pct);
    }
  }
  const cols = aColumnas(e, true);
  if (actual && cols.IMPORTE && num(cols.IMPORTE) < actual.cobrado - 0.005)
    throw new ErrorN8n(`#${id}: ya te han pagado ${eur(actual.cobrado)} y lo tuyo quedaría en ${eur(num(cols.IMPORTE))}. Revisa los pagos antes.`, 400);
  return { cols, actual };
}

/** Huella de la fila tal como está: si cambia entre la pregunta y el «sí», no se toca nada. */
function huella(o: Record<string, string>) {
  let h = 5381;
  for (const ch of JSON.stringify(o)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

async function filaActual(id: string) {
  const t = await leerTabla("Ingresos");
  const f = filaPorId(t, id);
  if (!f) throw new ErrorN8n(`#${id} ya no existe`, 404);
  return aObjeto(t, f.celdas);
}

const NOMBRE_COL: Record<string, string> = {
  NEGOCIO: "Negocio", CLIENTE: "Cliente", CONCEPTO: "Concepto", REFERENCIA: "Referencia", TIPO: "Tipo", ESTADO: "Estado", NOTAS: "Notas",
  UNIDADES: "Unidades", FECHA: "Fecha", VENCIMIENTO: "Vencimiento", PRECIO_UNIT: "Precio por unidad", PORCENTAJE: "Tu %",
  TOTAL_TRABAJO: "Total del trabajo", IMPORTE: "Lo tuyo",
};
const EN_EUROS = new Set(["PRECIO_UNIT", "TOTAL_TRABAJO", "IMPORTE"]);

/**
 * Primer paso de un cambio por Telegram: enseña «antes → después» y una clave. No escribe nada.
 * El segundo paso es modificarIngreso(…, clave) cuando él dice que sí.
 */
export async function previsualizarModificacion(id: string, e: EntradaIngreso) {
  const antes = await filaActual(id);
  const { cols, actual } = await planModificar(id, e);
  const ver = (k: string, v: string) => (!v ? "—" : EN_EUROS.has(k) && tieneNumero(v) ? eur(num(v)) : k === "PORCENTAJE" ? `${v} %` : v);
  const cambios = Object.entries(cols)
    .filter(([k, v]) => (antes[k] || "").trim() !== v && !(EN_EUROS.has(k) && tieneNumero(antes[k]) && tieneNumero(v) && Math.abs(num(antes[k]) - num(v)) < 0.005))
    .map(([k, v]) => `• ${NOMBRE_COL[k] || k.toLowerCase()}: ${escHtml(ver(k, antes[k] || ""))} → <b>${escHtml(ver(k, v))}</b>`);
  const ajustaCliente = !!(actual && cols.IMPORTE && actual.importe && escalarPagosCliente(actual, num(cols.IMPORTE)).size);
  return { cambios, ajustaCliente, clave: huella(antes) };
}

export async function modificarIngreso(id: string, e: EntradaIngreso, avisar = true, clave?: string) {
  if (clave && huella(await filaActual(id)) !== clave.trim())
    throw new ErrorN8n("Ese ingreso ha cambiado desde que te lo enseñé (quizá desde otra pantalla): vuelve a pedírmelo y te enseño cómo queda.", 409);
  const { cols, actual } = await planModificar(id, e);
  const { antes } = await modificarPorId("Ingresos", id, cols);
  if (actual && cols.IMPORTE && actual.importe) {
    const esc = escalarPagosCliente(actual, num(cols.IMPORTE));
    if (esc.size) await modificarVariosPorId("Cobros", esc);
  }
  if (avisar) {
    const cambios = Object.entries(cols).filter(([k, v]) => (antes[k] || "") !== v).map(([k, v]) => `${k.toLowerCase()}: ${escHtml(antes[k] || "—")} → ${escHtml(v || "—")}`);
    if (cambios.length) await avisarTelegram(`✏️ <b>Ingreso modificado desde ${desde()}</b> <code>#${id}</code>\n${cambios.join("\n")}`);
  }
  return { id };
}

/** Clave para borrar en dos pasos (misma huella que al modificar). */
export async function claveBorrado(id: string) {
  return huella(await filaActual(id));
}

export async function borrarIngreso(id: string, avisar = true, clave?: string) {
  if (clave && huella(await filaActual(id)) !== clave.trim())
    throw new ErrorN8n("Ese ingreso ha cambiado desde que te lo enseñé: vuelve a pedírmelo.", 409);
  const ings = await leerIngresos();
  const i = ings.find((x) => x.id === id);
  if (!i) throw new ErrorN8n(`#${id} ya no existe`, 404);
  // Primero los cobros (si fallara a medias, quedaría un ingreso sin cobros, nunca cobros huérfanos).
  if (i.cobros.length) await borrarPorIds("Cobros", i.cobros.map((c) => c.id));
  await borrarPorIds("Ingresos", [id]);
  if (avisar) await avisarTelegram(`🗑 <b>Ingreso borrado desde ${desde()}</b>\n${linea(i)}${i.cobros.length ? ` (y sus ${i.cobros.length} cobros)` : ""}`);
  return { id, cobrosBorrados: i.cobros.length };
}

/**
 * Apunta un pago. destino "yo" (por defecto) = te ha llegado a ti. destino "flownexion" = el
 * cliente ha pagado a Flownexion (solo en ingresos de Flownexion; el importe es TU PARTE de ese
 * pago y no cuenta como cobrado: pasa a ser dinero que Flownexion te debe).
 */
export async function registrarCobro(b: { ingreso: string; importe?: number | string; fecha?: string; metodo?: string; notas?: string; destino?: string }, avisar = true) {
  const destino: Destino = aDestino(b.destino);
  const ings = await leerIngresos();
  const i = ings.find((x) => x.id === normId(b.ingreso));
  if (!i) throw new ErrorN8n(`No encuentro el ingreso #${b.ingreso}`, 404);
  if (i.estado === "anulado") throw new ErrorN8n(`#${i.id} está anulado`, 400);
  if (i.importe === null) throw new ErrorN8n(`#${i.id} no tiene precio todavía: ponle importe antes de cobrarlo`, 400);
  if (destino === "flownexion" && i.negocio !== "Flownexion") throw new ErrorN8n(`#${i.id} es de ${i.negocio}: ahí el cliente te paga directo a ti, no a Flownexion`, 400);
  // Hueco que queda: a ti, lo pendiente; del cliente a Flownexion, lo que el cliente aún no ha pagado.
  const hueco = destino === "yo" ? i.pendiente : Math.round(((i.importe || 0) - i.clientePago) * 100) / 100;
  if (hueco <= 0.005) throw new ErrorN8n(destino === "yo" ? `#${i.id} ya te lo han pagado entero` : `El cliente ya pagó a Flownexion todo #${i.id}`, 400);
  const importe = tieneNumero(b.importe) ? leerImporte(b.importe) : hueco;
  if (!(importe > 0)) throw new ErrorN8n("El importe del cobro tiene que ser mayor que 0", 400);
  if (importe > hueco + 0.005) throw new ErrorN8n(`Solo quedan ${eur(hueco)} ${destino === "yo" ? "por cobrar" : "que el cliente no haya pagado"} de #${i.id}; has puesto ${eur(importe)}`, 400);
  const t = await leerTabla("Cobros");
  const id = siguienteId(t, "C");
  const fecha = b.fecha ? fechaHoja(b.fecha) : isoAEs(hoyISO());
  await anadirFila("Cobros", { ID: id, INGRESO: i.id, FECHA: fecha, IMPORTE: dec(importe), METODO: b.metodo || "", NOTAS: b.notas || "", DESTINO: destino }, t.cabecera);
  // Se relee para confirmar de verdad (regla de la casa: nunca "guardado" a ciegas).
  const despues = (await leerIngresos()).find((x) => x.id === i.id)!;
  const subio = destino === "yo" ? despues.cobrado > i.cobrado : despues.clientePago > i.clientePago;
  if (!subio) throw new ErrorN8n("He escrito el cobro pero al releer no aparece. Revisa la hoja Cobros.", 502);
  if (avisar)
    await avisarTelegram(
      destino === "yo"
        ? `✅ <b>Cobro apuntado desde ${desde()}</b>\n${linea(i)}\nTe han pagado: <b>${eur(importe)}</b>${b.metodo ? " (" + escHtml(b.metodo) + ")" : ""}\n${despues.pendiente > 0.005 ? `Queda pendiente: <b>${eur(despues.pendiente)}</b>` : "🎉 Cobrado entero"}`
        : `🏦 <b>El cliente ha pagado a Flownexion</b>\n${linea(i)}\nTu parte de ese pago: <b>${eur(importe)}</b>\nFlownexion te debe ahora de esto: <b>${eur(despues.debeFlownexion)}</b>`,
    );
  return { id, ingreso: i.id, importe, destino, pendiente: despues.pendiente, debeFlownexion: despues.debeFlownexion, estado: despues.estado };
}

export async function modificarCobro(id: string, b: { importe?: number | string; fecha?: string; metodo?: string; notas?: string; destino?: string }, avisar = true) {
  const c: Record<string, string> = {};
  if (b.importe !== undefined) {
    if (!(leerImporte(b.importe) > 0)) throw new ErrorN8n("Importe no válido", 400);
    c.IMPORTE = dec(leerImporte(b.importe));
  }
  if (b.fecha !== undefined) c.FECHA = b.fecha ? fechaHoja(b.fecha) : "";
  if (b.metodo !== undefined) c.METODO = b.metodo;
  if (b.notas !== undefined) c.NOTAS = b.notas;
  if (b.destino !== undefined) c.DESTINO = aDestino(b.destino);
  if (c.DESTINO === "flownexion") {
    const t = await leerTabla("Cobros");
    const f = filaPorId(t, id);
    const ing = f ? (await leerIngresos()).find((x) => x.id === aObjeto(t, f.celdas).INGRESO) : null;
    if (ing && ing.negocio !== "Flownexion") throw new ErrorN8n(`Ese pago es de ${ing.negocio}: ahí te pagan directo, no a través de Flownexion`, 400);
  }
  const { antes } = await modificarPorId("Cobros", id, c);
  if (avisar) await avisarTelegram(`✏️ <b>Cobro modificado desde ${desde()}</b> <code>${id}</code> (de #${escHtml(antes.INGRESO)}): ${escHtml(antes.IMPORTE)} → ${escHtml(c.IMPORTE || antes.IMPORTE)} €${c.DESTINO && c.DESTINO !== (antes.DESTINO || "yo") ? ` · ahora: ${c.DESTINO === "flownexion" ? "cliente → Flownexion" : "a ti"}` : ""}`);
  return { id };
}

export async function borrarCobro(id: string, avisar = true) {
  const t = await leerTabla("Cobros");
  const f = filaPorId(t, id);
  if (!f) throw new ErrorN8n(`El cobro ${id} ya no existe`, 404);
  const o = aObjeto(t, f.celdas);
  await borrarPorIds("Cobros", [id]);
  if (avisar) await avisarTelegram(`↩️ <b>Cobro borrado desde ${desde()}</b>: ${escHtml(o.IMPORTE)} € de #${escHtml(o.INGRESO)}`);
  return { id };
}
