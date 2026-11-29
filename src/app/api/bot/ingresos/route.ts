import { manejar } from "@/lib/ruta";
import { leerIngresos, crearIngreso, modificarIngreso, previsualizarModificacion, claveBorrado, borrarIngreso, registrarCobro, modificarCobro, borrarCobro, type EntradaIngreso } from "@/lib/ingresosSrv";
import { pagarVarios, cambiarReparto, leerProyectos, planMantenimiento } from "@/lib/ingresosBloque";
import { textoProyectos } from "@/lib/ingresos";
import { textoCobros, resumir, porFuente, normId, nombreIngreso, buscarPorRef, type Ingreso } from "@/lib/ingresos";
import { escHtml, ErrorN8n } from "@/lib/n8n";
import { eur, isoAEs, normaliza, leerDatos } from "@/lib/parse";
import { sincronizarTaller } from "@/lib/tallerSync";
import { historial, verDeshacer, deshacer, textoPlan } from "@/lib/historial";
import { historialTaller } from "@/lib/borradores";
import { seguimientoPedido, type Historial } from "@/lib/facturaTaller";

// Entrada del bot de Telegram (comandos /cobros /cobrado y tool "Ingresos" del agente).
// Devuelve SIEMPRE el texto ya montado: el modelo no calcula ni suma nada (regla de la casa).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function ficha(i: Ingreso, h?: Historial) {
  const L = [
    i.negocio === "Taller" && i.referencia ? nombreIngreso(i) : `<code>#${i.id}</code> <b>${escHtml(i.concepto)}</b>`,
    `Te paga: <b>${i.negocio === "Flownexion" ? "💻 Flownexion" : i.negocio === "Taller" ? "🔧 el taller, directo" : "otros"}</b>${i.negocio === "Flownexion" && i.cliente ? " · " + escHtml(i.cliente) : ""}${i.referencia && i.negocio !== "Taller" ? " · " + escHtml(i.referencia) : ""}`,
    `Fecha del trabajo: ${i.fecha ? isoAEs(i.fecha) : "⚠️ sin fecha"}`,
    i.importe === null ? "Importe: sin precio todavía" : `Importe: <b>${eur(i.importe)}</b>${i.totalTrabajo && i.porcentaje ? ` (${i.porcentaje} % de ${eur(i.totalTrabajo)})` : ""}`,
    `Te han pagado a ti: ${eur(i.cobrado)} · Te deben: <b>${eur(i.pendiente)}</b> · ${i.estado === "retenido" ? "lo tiene Flownexion" : i.estado}${i.vencido ? " 🔴 vencido" : ""}`,
  ];
  if (i.negocio === "Flownexion" && i.importe !== null)
    L.push(`🏦 El cliente ya pagó a Flownexion tu parte de ${eur(i.clientePago)} → Flownexion te debe <b>${eur(i.debeFlownexion)}</b>${i.esperaCliente > 0.005 ? ` · ⏳ el cliente aún no ha pagado ${eur(i.esperaCliente)}` : ""}`);
  if (i.cobros.length) {
    L.push("Pagos:");
    for (const c of i.cobros)
      L.push(`  • ${c.fecha ? isoAEs(c.fecha) : "sin fecha"} · ${eur(c.importe)} · ${c.destino === "flownexion" ? "cliente → Flownexion" : "a ti"}${c.metodo ? " · " + escHtml(c.metodo) : ""} <code>${c.id}</code>`);
  }
  if (i.notas) L.push("📝 " + escHtml(i.notas));
  // Trabajos del taller: seguimiento del pedido (facturas, lo cobrado y si falta algo).
  if (h && i.negocio === "Taller" && /trabajo/i.test(i.tipo) && i.importe !== null) L.push("", ...seguimientoPedido(i, h.get(i.id) || []).lineas.map(escHtml));
  return L.join("\n");
}

function buscar(ings: Ingreso[], q: string) {
  const exacto = buscarPorRef(ings, q);
  if (exacto.length) return exacto;
  const ps = normaliza(q).split(" ").filter(Boolean);
  return ings.filter((x) => {
    const t = " " + normaliza(`${x.negocio} ${x.cliente} ${x.concepto} ${x.referencia} ${x.notas}`) + " ";
    return ps.every((p) => (/^\d+$/.test(p) ? t.includes(" " + p + " ") : t.includes(p)));
  });
}

// Después de cada acción, lo que se haya cambiado por Telegram baja también a «Trabajos taller».
export const POST = manejar(async (req: Request) => {
  const r = await accion(req);
  await sincronizarTaller();
  return r;
});

/** Él puede decir el nº de pedido en vez del #ID: se traduce aquí (si el pedido tiene varias líneas, pregunta). */
async function resolverId(x: string | undefined, prefijo = "I") {
  if (!x || prefijo !== "I") return x;
  const t = x.trim().replace(/^#/, "");
  if (/^[a-z]?\s*0*\d{1,3}$/i.test(t)) return x; // #I012, 12: es un ID
  const xs = buscarPorRef(await leerIngresos(), t);
  if (xs.length === 1) return xs[0].id;
  if (xs.length > 1) throw new ErrorN8n("Ese pedido tiene varias líneas, dime cuál:\n" + xs.map((i) => "• " + nombreIngreso(i) + (i.pendiente > 0.005 ? ` — te deben ${eur(i.pendiente)}` : "")).join("\n"), 400);
  return x;
}

const si = (v: unknown) => v === true || /^(s[ií]|true|1|ok|vale)$/i.test(String(v ?? "").trim());

// Nombres de campo que el bot puede escribir de varias formas → los de la app.
const CAMPOS: Record<string, keyof EntradaIngreso | "cobroInicial"> = {
  negocio: "negocio", cliente: "cliente", concepto: "concepto", referencia: "referencia", ref: "referencia", pedido: "referencia", fecha: "fecha",
  importe: "importe", lotuyo: "importe", totaltrabajo: "totalTrabajo", total: "totalTrabajo", porcentaje: "porcentaje", pct: "porcentaje",
  unidades: "unidades", uds: "unidades", cantidad: "unidades", preciounit: "precioUnit", precio: "precioUnit", preciounidad: "precioUnit",
  tipo: "tipo", estado: "estado", vencimiento: "vencimiento", notas: "notas", cobroinicial: "cobroInicial",
};
function datosIngreso(v: unknown): EntradaIngreso & { cobroInicial?: string } {
  let crudo: Record<string, string>;
  try {
    crudo = leerDatos(v);
  } catch (e) {
    throw new ErrorN8n((e as Error).message, 400);
  }
  const o: Record<string, string> = {};
  for (const [k, x] of Object.entries(crudo)) {
    const c = CAMPOS[normaliza(k).replace(/[^a-z]/g, "")];
    if (!c) throw new ErrorN8n(`No conozco el campo «${k}». Valen: negocio, cliente, concepto, referencia, fecha, unidades, precioUnit, totalTrabajo, porcentaje, importe, vencimiento, notas`, 400);
    o[c] = x;
  }
  return o;
}

async function accion(req: Request) {
  const b = (await req.json()) as { accion: string; id?: string; busqueda?: string; filtro?: string; importe?: string | number; fecha?: string; metodo?: string; notas?: string; destino?: string; desde?: string; hasta?: string; tipo?: string; negocio?: string; cliente?: string; porcentaje?: string | number; simular?: string | boolean; datos?: unknown; confirmar?: string | boolean; clave?: string };
  const acc = normaliza(b.accion);
  if (b.id && !/cobro/.test(acc) && !/varios|reparto|porcentaje/.test(acc)) b.id = await resolverId(b.id);
  if (acc === "cobros" || acc === "pendientes") return { resultado: textoCobros(await leerIngresos(), b.filtro || b.busqueda || "") };
  // Para el parte de las 8:00: solo el número de líneas por cobrar (sin cifras, lo pidió así).
  if (acc === "contar") return { resultado: String(resumir(await leerIngresos()).nPendientes) };
  if (acc === "resumen") {
    const ings = await leerIngresos();
    const f = resumir(ings, "Flownexion"), t = resumir(ings, "Taller");
    return {
      resultado: [
        `<b>🔧 Taller (te paga directo)</b>: tuyo ${eur(t.facturado)} · cobrado ${eur(t.cobrado)} · te debe <b>${eur(t.pendiente)}</b> (${t.nPendientes} por cobrar, ${t.nSinPrecio} sin precio)`,
        `<b>💻 Flownexion</b>: tuyo ${eur(f.facturado)} · te ha pagado ${eur(f.cobrado)} · te debe YA <b>${eur(f.debeFlownexion)}</b>`,
        `  ⏳ y cuando paguen los clientes, ${eur(f.esperaCliente)} más (aún no te lo debe)`,
        "",
        "<b>Por fuente</b>",
        ...porFuente(ings).map((x) => `• ${escHtml(x.fuente)}: tuyo ${eur(x.facturado)} · cobrado ${eur(x.cobrado)} · pendiente ${eur(x.pendiente)}`),
      ].join("\n"),
    };
  }
  if (acc === "ver" || acc === "buscar") {
    const xs = buscar(await leerIngresos(), b.id || b.busqueda || "");
    if (!xs.length) return { resultado: "No encuentro ningún ingreso con eso." };
    if (xs.length > 6) return { resultado: `Hay ${xs.length}. Los primeros:\n` + xs.slice(0, 12).map((i) => `• ${nombreIngreso(i)} — pendiente ${eur(i.pendiente)}`).join("\n") };
    const h = await historialTaller();
    return { resultado: xs.map((i) => ficha(i, h)).join("\n\n") };
  }
  // cobrar = el dinero te ha llegado a TI. cliente_pago = el cliente ha pagado a Flownexion (a ti aún no).
  if (acc === "cobrar" || acc === "cobrado" || acc === "cliente_pago" || acc === "pago_cliente") {
    if (!b.id) throw new ErrorN8n("Dime qué ingreso (p.ej. #I012)", 400);
    const destino = acc.includes("cliente") || /flow|cliente/i.test(b.destino || "") ? "flownexion" : "yo";
    const r = await registrarCobro({ ingreso: b.id, importe: b.importe === "" ? undefined : b.importe, fecha: b.fecha || undefined, metodo: b.metodo, notas: b.notas, destino }, false);
    const i = (await leerIngresos()).find((x) => x.id === r.ingreso)!;
    return { resultado: `${destino === "yo" ? `✅ Cobro apuntado: te han pagado ${eur(r.importe)}` : `🏦 Apuntado: el cliente ha pagado a Flownexion (tu parte ${eur(r.importe)}). Flownexion te lo debe`} <code>${r.id}</code>\n\n${ficha(i, await historialTaller())}` };
  }
  // Varios de golpe: "el mantenimiento de agosto a septiembre", "#I032 #I033"...
  // pagar_varios = te ha llegado a TI · cliente_pago_varios = el cliente pagó a Flownexion.
  const ids = (b.id || "").split(/[\s,;]+|\by\b/i).map((x) => x.trim()).filter((x) => /\d/.test(x));
  const simular = b.simular === true || /^(s[ií]|true|1)$/i.test(String(b.simular || ""));
  if (acc === "pagar_varios" || acc === "cobrar_varios" || acc === "cliente_pago_varios") {
    const destino = acc.startsWith("cliente") || /flow|cliente/i.test(b.destino || "") ? "flownexion" : "yo";
    // En Flownexion hay dos pagos distintos (cliente → Flownexion y Flownexion → él). Si no se
    // ha dicho cuál, NO se apunta nada: el bot tiene que preguntárselo (pasó en una prueba).
    if (acc !== "cliente_pago_varios" && !/^(yo|a mi|mi|flow|cliente)/.test(normaliza(b.destino)) && !simular) {
      const pre = await pagarVarios({ ids, busqueda: b.busqueda, tipo: b.tipo, negocio: b.negocio, cliente: b.cliente, desde: b.desde, hasta: b.hasta, destino: "yo", simular: true }, false);
      if (pre.apuntados.some((a) => a.negocio === "Flownexion"))
        return { resultado: pre.texto + "\n\n❓ <b>Esto es de Flownexion.</b> ¿El dinero te ha llegado <b>a ti</b> (Flownexion te ha pagado) o solo ha pagado <b>el cliente a Flownexion</b>? No he apuntado nada todavía." };
    }
    const r = await pagarVarios({ ids, busqueda: b.busqueda, tipo: b.tipo, negocio: b.negocio, cliente: b.cliente, desde: b.desde, hasta: b.hasta, destino, fecha: b.fecha || undefined, metodo: b.metodo, notas: b.notas, simular }, false);
    return { resultado: r.texto };
  }
  // Cambiar tu % (reparto) en varios ingresos y la plantilla de los meses que vienen.
  if (acc === "reparto" || acc === "porcentaje" || acc === "cambiar_porcentaje") {
    const r = await cambiarReparto({ ids, busqueda: b.busqueda, tipo: b.tipo, negocio: b.negocio, cliente: b.cliente, desde: b.desde, hasta: b.hasta, porcentaje: b.porcentaje ?? "", simular }, false);
    return { resultado: r.texto + (simular && (r.cambios.length || r.programados.length) ? "\n\n¿Lo aplico?" : "") };
  }
  // Estado de cada proyecto de Flownexion por separado (app + mantenimiento + a quién le llegó).
  if (acc === "proyectos" || acc === "proyecto") return { resultado: textoProyectos(await leerProyectos(), b.busqueda || b.id || "") };
  // Encender/apagar el mantenimiento programado de un proyecto: busqueda + desde (mes) o activo=no.
  if (acc === "empezar_mantenimiento" || acc === "parar_mantenimiento") {
    const r = await planMantenimiento({ busqueda: b.busqueda || "", desde: b.desde, activo: acc === "empezar_mantenimiento" }, false);
    return { resultado: r.texto };
  }
  if (acc === "crear" || acc === "alta") {
    const r = await crearIngreso(datosIngreso(b.datos), false);
    const i = (await leerIngresos()).find((x) => x.id === r.id)!;
    return { resultado: `💰 Ingreso creado\n\n${ficha(i)}` };
  }
  // Modificar y borrar por Telegram van en DOS pasos (lo pidió él, 03-11-2026): primero el
  // resumen de lo que se va a hacer y una clave; solo con confirmar=si y esa clave se escribe.
  if (acc === "modificar") {
    if (!b.id) throw new ErrorN8n("Falta el ID", 400);
    const id = normId(b.id), datos = datosIngreso(b.datos);
    if (!Object.keys(datos).length) throw new ErrorN8n("Dime qué cambio (datos=campo=valor)", 400);
    const i0 = (await leerIngresos()).find((x) => x.id === id);
    if (!i0) throw new ErrorN8n(`No encuentro #${id}`, 404);
    if (!si(b.confirmar)) {
      const p = await previsualizarModificacion(id, datos);
      if (!p.cambios.length) return { resultado: `${nombreIngreso(i0)}\n\nYa está así: no hay nada que cambiar.` };
      return {
        resultado: [
          `✏️ <b>¿Hago este cambio?</b>`,
          i0.negocio === "Taller" && i0.referencia ? nombreIngreso(i0) : `<code>#${i0.id}</code> ${escHtml(i0.concepto)}`,
          "",
          ...p.cambios,
          ...(p.ajustaCliente ? ["• y se ajustan en proporción los pagos del cliente a Flownexion"] : []),
          ...(i0.negocio === "Taller" ? ["• y se actualiza también en «Trabajos taller»"] : []),
          "",
          `Dime «sí» y lo guardo. <i>(clave ${p.clave})</i>`,
        ].join("\n"),
      };
    }
    if (!b.clave?.trim()) throw new ErrorN8n("Falta la clave del primer paso: vuelve a pedírmelo y te enseño el cambio.", 400);
    await modificarIngreso(id, datos, false, b.clave);
    const i = (await leerIngresos()).find((x) => x.id === id)!;
    return { resultado: `✅ Guardado\n\n${ficha(i, await historialTaller())}` };
  }
  if (acc === "borrar") {
    if (!b.id) throw new ErrorN8n("Falta el ID", 400);
    const id = normId(b.id);
    if (!si(b.confirmar)) {
      const i0 = (await leerIngresos()).find((x) => x.id === id);
      if (!i0) throw new ErrorN8n(`No encuentro #${id}`, 404);
      return { resultado: `🗑 <b>¿Borro este ingreso?</b>\n\n${ficha(i0)}${i0.cobros.length ? `\n\n⚠️ Se borran también sus ${i0.cobros.length} pagos.` : ""}\n\nDime «sí, bórralo». <i>(clave ${await claveBorrado(id)})</i>` };
    }
    if (!b.clave?.trim()) throw new ErrorN8n("Falta la clave del primer paso: vuelve a pedírmelo.", 400);
    const r = await borrarIngreso(id, false, b.clave);
    return { resultado: `🗑 Borrado #${r.id}${r.cobrosBorrados ? ` y sus ${r.cobrosBorrados} pagos` : ""}` };
  }
  if (acc === "modificar_cobro") {
    if (!b.id) throw new ErrorN8n("Falta el ID del cobro", 400);
    await modificarCobro(normId(b.id, "C"), { importe: b.importe || undefined, fecha: b.fecha || undefined, metodo: b.metodo || undefined, notas: b.notas || undefined, destino: b.destino || undefined }, false);
    return { resultado: `✏️ Cobro ${normId(b.id, "C")} modificado` };
  }
  if (acc === "borrar_cobro") {
    if (!b.id) throw new ErrorN8n("Falta el ID del cobro", 400);
    await borrarCobro(normId(b.id, "C"), false);
    return { resultado: `↩️ Cobro ${normId(b.id, "C")} borrado` };
  }
  // Historial y «deshacer lo último» (/historial, /deshacer, /deshacer si GRUPO).
  if (acc === "historial") {
    const xs = await historial(8);
    if (!xs.length) return { resultado: "🕘 Aún no hay cambios en el historial." };
    const bloque = (x: (typeof xs)[number]) =>
      [
        `<b>${x.fecha}</b> · ${escHtml(x.origen)}${x.deshecho ? " · <i>deshecho</i>" : ""}`,
        ...x.lineas.slice(0, 4).map((l) => "• " + escHtml(l)),
        ...(x.lineas.length > 4 ? [`• …y ${x.lineas.length - 4} más`] : []),
      ].join("\n");
    return { resultado: ["🕘 <b>Últimos cambios en tus ingresos</b>", ...xs.map(bloque), "Para deshacer lo último: <code>/deshacer</code>"].join("\n\n") };
  }
  if (acc === "deshacer") {
    const grupo = String(b.clave || "").trim();
    if (!si(b.confirmar) || !grupo) return { resultado: textoPlan(await verDeshacer(grupo || undefined)) };
    const p = await deshacer(grupo, "Telegram");
    return { resultado: textoPlan(p, true) };
  }
  throw new ErrorN8n("Acción no válida: historial, deshacer, cobros, resumen, ver, cobrar, cliente_pago, pagar_varios, cliente_pago_varios, reparto, proyectos, empezar_mantenimiento, parar_mantenimiento, crear, modificar, borrar, modificar_cobro, borrar_cobro", 400);
}
