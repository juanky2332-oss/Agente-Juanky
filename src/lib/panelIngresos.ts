import "server-only";
// Archivo «Panel de ingresos · Juanky» (Google Sheets, en su Drive). Se rellena solo:
//   - Pestañas «Datos» y «Cobros»: la app escribe las filas (lib/panelDatos.ts) cuando algo cambia.
//   - Pestaña «Panel»: fórmulas, filtros y gráficas que SUMAN esas filas. No escribe nada nuevo.
// El archivo es aparte de la hoja del bot: aquí no se toca ni Ingresos ni Cobros.
import { after } from "next/server";
import { n8n, ErrorN8n } from "./n8n";
import { leerRangos, aTabla, aObjeto } from "./sheets";
import { aCobro, montarIngresos } from "./ingresos";
import { hoyISO } from "./parse";
import { filasPanel, huellaPanel, CAB_DATOS, CAB_COBROS, PANEL_URL } from "./panelDatos";

export { PANEL_URL } from "./panelDatos";

const q = (rango: string) => encodeURIComponent(rango);
const panel = <T = Record<string, unknown>>(method: "GET" | "POST" | "PUT", path: string, body?: unknown) =>
  n8n<T>({ op: "sheets", doc: "panel", method, path, ...(body ? { body } : {}) });

// ─── Datos: lo que la app escribe ─────────────────────────────────────────────────────

let ultimaHuella = "";
let enMarcha: Promise<boolean> | null = null;

/** Vuelca los ingresos al archivo. Si nada ha cambiado desde la última vez, no escribe. */
export async function actualizarPanel(forzar = false): Promise<boolean> {
  if (enMarcha) return enMarcha;
  enMarcha = (async () => {
    const [iv, cv] = await leerRangos(["'Ingresos'!A1:Z3000", "'Cobros'!A1:Z5000"]);
    const ti = aTabla("Ingresos", iv), tc = aTabla("Cobros", cv);
    if (!ti.filas.length) throw new ErrorN8n("La pestaña Ingresos ha llegado vacía: no toco el panel.", 502);
    const cobros = tc.filas.map((f) => aCobro(f.fila, aObjeto(tc, f.celdas))).filter((c) => c.id);
    const hoy = hoyISO();
    const ings = montarIngresos(ti.filas.map((f) => ({ fila: f.fila, o: aObjeto(ti, f.celdas) })), cobros, hoy);
    const f = filasPanel(ings, hoy);
    const huella = huellaPanel(f);
    if (!forzar && huella === ultimaHuella) return false;
    if (!forzar) {
      const g = await panel<{ values?: string[][] }>("GET", `/values/${q("Datos!T2")}`);
      if (g.values?.[0]?.[0] === huella) return (ultimaHuella = huella), false;
    }
    const ahora = new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    await panel("POST", "/values:batchClear", { ranges: ["Datos!A1:Q1000", "Cobros!A1:I2000", "Datos!S1:T60"] });
    await panel("POST", "/values:batchUpdate", {
      valueInputOption: "RAW",
      data: [
        { range: "Datos!A1", values: [[...CAB_DATOS], ...f.datos] },
        { range: "Cobros!A1", values: [[...CAB_COBROS], ...f.cobros] },
        {
          range: "Datos!S1",
          values: [
            ["Actualizado", ahora], ["Huella", huella], ["Mes actual", f.mesActual], ["Meses (gráfica)", ""],
            ...f.meses.map(([k, l]) => [k, l]),
            ["Años (filtro)", ""], ["Todos", ""], ...f.anios.map((a) => [a, ""]),
          ],
        },
      ],
    });
    ultimaHuella = huella;
    return true;
  })();
  try {
    return await enMarcha;
  } finally {
    enMarcha = null;
  }
}

/** Después de contestar (no retrasa la app ni el bot). Un fallo del panel nunca rompe nada. */
export function programarPanel() {
  const tarea = () => actualizarPanel().catch((e) => console.error("[panel]", e instanceof Error ? e.message : e));
  try {
    after(tarea);
  } catch {
    void tarea(); // fuera de una petición (scripts)
  }
}

// ─── Montaje: formato, filtros y gráficas (una vez, o para rehacerlo) ─────────────────────

// Tema claro y de mucho contraste: Google Sheets no deja cambiar por API el color del texto de
// leyendas y etiquetas de las gráficas (sale gris oscuro), así que el fondo tiene que ser claro.
const C = {
  fondo: "#eef2f7", tarjeta: "#ffffff", borde: "#e2e8f0", cabecera: "#0f172a", banda: "#f6f8fb",
  noche: "#0b1020", blanco: "#ffffff",
  txt: "#0f172a", txt2: "#334155", txt3: "#64748b",
  cian: "#0891b2", violeta: "#7c3aed", verde: "#059669", ambar: "#d97706", rojo: "#dc2626", azul: "#2563eb", gris: "#94a3b8",
  filtro: "#fde68a",
};
const rgb = (hex: string) => ({ red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 });
const EUR = { type: "NUMBER", pattern: '#,##0.00" €"' };
const FECHA = { type: "DATE", pattern: "dd/mm/yyyy" };

type Hoja = { sheetId: number; title: string };
const rango = (sheetId: number, r0: number, r1: number, c0: number, c1: number) => ({ sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
const celdas = (r: ReturnType<typeof rango>, formato: Record<string, unknown>, campos: string) => ({ repeatCell: { range: r, cell: { userEnteredFormat: formato }, fields: campos } });
const texto = (color: string, tam = 10, negrita = false, fuente = "Roboto") => ({ foregroundColor: rgb(color), fontSize: tam, bold: negrita, fontFamily: fuente });

// Celdas del panel (columna B = 1, …). Filtros: año en D5 y pagador en F5.
const FIL_ANIO = "$D$5", FIL_PAG = "$F$5";
const CRIT_ANIO = "$K$1", CRIT_PAG = "$K$2"; // "*" cuando es «Todos» (ocultas)
const T = (n: number) => `Datos!$T$${n}`;

const TARJETAS: { titulo: string; formula: string; nota: string; color: string }[] = [
  { titulo: "TE DEBEN YA", formula: `=SUMIFS(Datos!$K:$K;Datos!$H:$H;${CRIT_ANIO};Datos!$B:$B;${CRIT_PAG})`, nota: "Taller + lo que ya tiene Flownexion", color: C.cian },
  { titulo: "TALLER", formula: `=SUMIFS(Datos!$K:$K;Datos!$B:$B;"Taller";Datos!$B:$B;${CRIT_PAG};Datos!$H:$H;${CRIT_ANIO})`, nota: "te paga directo", color: C.azul },
  { titulo: "FLOWNEXION YA LO TIENE", formula: `=SUMIFS(Datos!$L:$L;Datos!$H:$H;${CRIT_ANIO};Datos!$B:$B;${CRIT_PAG})`, nota: "el cliente pagó, falta que te lo dé", color: C.violeta },
  { titulo: "CUANDO PAGUEN LOS CLIENTES", formula: `=SUMIFS(Datos!$M:$M;Datos!$H:$H;${CRIT_ANIO};Datos!$B:$B;${CRIT_PAG})`, nota: "aún no han pagado a Flownexion", color: C.ambar },
  { titulo: "COBRADO", formula: `=SUMIFS(Cobros!$G:$G;Cobros!$C:$C;${CRIT_ANIO};Cobros!$D:$D;${CRIT_PAG};Cobros!$H:$H;"Tú")`, nota: `=IF(${FIL_ANIO}="Todos";"desde el principio";"en "&${FIL_ANIO})`, color: C.verde },
  { titulo: "COBRADO ESTE MES", formula: `=SUMIFS(Cobros!$G:$G;Cobros!$B:$B;${T(3)};Cobros!$D:$D;${CRIT_PAG};Cobros!$H:$H;"Tú")`, nota: "lo que te ha llegado a ti", color: C.verde },
];

const filtroQ = (anio: string, pag: string) =>
  `&IF(${FIL_ANIO}="Todos";"";" and ${anio} = '"&${FIL_ANIO}&"'")&IF(${FIL_PAG}="Todos";"";" and ${pag} = '"&${FIL_PAG}&"'")`;

/** Fórmulas y textos del panel (fila, columna, valor). */
function contenido(): { a1: string; v: string }[] {
  const x: { a1: string; v: string }[] = [
    { a1: "B2", v: "PANEL DE INGRESOS" },
    { a1: "B3", v: `="Actualizado "&Datos!$T$1&"  ·  Se rellena solo desde la app. Solo se tocan los filtros amarillos."` },
    { a1: "B5", v: "FILTROS" }, { a1: "C5", v: "Año" }, { a1: "D5", v: "Todos" }, { a1: "E5", v: "Pagador" }, { a1: "F5", v: "Todos" },
    { a1: "G5", v: `=HYPERLINK("https://agente-juanky.vercel.app/ingresos";"Abrir la app ↗")` },
    { a1: "K1", v: `=IF(${FIL_ANIO}="Todos";"*";${FIL_ANIO})` }, { a1: "K2", v: `=IF(${FIL_PAG}="Todos";"*";${FIL_PAG})` },
    { a1: "B11", v: "Cobrado por mes · lo que te ha llegado a ti" }, { a1: "E11", v: "¿Quién te debe ahora?" },
    { a1: "B29", v: "Por proyecto u origen" },
    { a1: "B44", v: "Últimos cobros" },
    { a1: "B59", v: "Lo que te deben, uno a uno  (en rojo: vencido)" },
  ];
  "BCDEFG".split("").forEach((col, i) => {
    const t = TARJETAS[i];
    x.push({ a1: `${col}7`, v: t.titulo }, { a1: `${col}8`, v: t.formula }, { a1: `${col}9`, v: t.nota });
  });
  // Ayudas de las gráficas (columnas ocultas K..N).
  x.push({ a1: "K12", v: "Mes" }, { a1: "L12", v: "Taller" }, { a1: "M12", v: "Flownexion" }, { a1: "N12", v: "Otros" });
  for (let k = 0; k < 12; k++) {
    const fila = 13 + k, dato = 5 + k; // Datos!S5:T16 = meses
    x.push({ a1: `K${fila}`, v: `=Datos!$T$${dato}` });
    ["Taller", "Flownexion", "Otro"].forEach((neg, j) =>
      x.push({ a1: `${"LMN"[j]}${fila}`, v: `=SUMIFS(Cobros!$G:$G;Cobros!$B:$B;Datos!$S$${dato};Cobros!$D:$D;"${neg}";Cobros!$D:$D;${CRIT_PAG};Cobros!$H:$H;"Tú")` }),
    );
  }
  x.push(
    { a1: "K27", v: "Quién" }, { a1: "L27", v: "Importe" },
    { a1: "K28", v: "Taller" }, { a1: "L28", v: `=SUMIFS(Datos!$K:$K;Datos!$B:$B;"Taller";Datos!$B:$B;${CRIT_PAG};Datos!$H:$H;${CRIT_ANIO})` },
    { a1: "K29", v: "Flownexion (ya lo tiene)" }, { a1: "L29", v: `=SUMIFS(Datos!$L:$L;Datos!$H:$H;${CRIT_ANIO};Datos!$B:$B;${CRIT_PAG})` },
    { a1: "K30", v: "Clientes (aún no han pagado)" }, { a1: "L30", v: `=SUMIFS(Datos!$M:$M;Datos!$H:$H;${CRIT_ANIO};Datos!$B:$B;${CRIT_PAG})` },
    { a1: "K31", v: "Otros" }, { a1: "L31", v: `=SUMIFS(Datos!$K:$K;Datos!$B:$B;"Otro";Datos!$B:$B;${CRIT_PAG};Datos!$H:$H;${CRIT_ANIO})` },
  );
  // Tablas (QUERY sobre Datos / Cobros, con los filtros).
  x.push({
    a1: "B30",
    v: `=IFERROR(QUERY(Datos!$A$1:$Q;"select C, sum(I), sum(J), sum(K), sum(M) where B <> ''"${filtroQ("H", "B")}&" group by C order by sum(K) desc label C 'Proyecto / origen', sum(I) 'Te corresponde', sum(J) 'Cobrado', sum(K) 'Te deben ya', sum(M) 'Falta cliente'";1);"Sin datos con estos filtros")`,
  });
  x.push({
    a1: "B45",
    v: `=IFERROR(QUERY(Cobros!$A$1:$I;"select F, A, G, H, E where A is not null"${filtroQ("C", "D")}&" order by A desc limit 12 label F 'Concepto', A 'Fecha', G 'Importe', H 'Llegó a', E 'Proyecto / origen'";1);"Sin cobros con estos filtros")`,
  });
  x.push({
    a1: "B60",
    v: `=IFERROR(QUERY(Datos!$A$1:$Q;"select D, C, F, K, M, P where N > 0"${filtroQ("H", "B")}&" order by F label D 'Concepto', C 'Proyecto / origen', F 'Fecha', K 'Te deben ya', M 'Falta cliente', P 'Vencido'";1);"No te deben nada con estos filtros 👌")`,
  });
  return x;
}

function grafica(sheetId: number, fila: number, col: number, ancho: number, alto: number, spec: Record<string, unknown>) {
  return {
    addChart: {
      chart: {
        spec: {
          backgroundColorStyle: { rgbColor: rgb(C.tarjeta) },
          fontName: "Roboto",
          hiddenDimensionStrategy: "SHOW_ALL",
          titleTextFormat: { foregroundColorStyle: { rgbColor: rgb(C.txt) }, fontSize: 12, bold: true },
          ...spec,
        },
        position: { overlayPosition: { anchorCell: { sheetId, rowIndex: fila, columnIndex: col }, widthPixels: ancho, heightPixels: alto } },
      },
    },
  };
}
const ejeTxt = { foregroundColorStyle: { rgbColor: rgb(C.txt2) }, fontSize: 9 };
const fuenteRango = (sheetId: number, r0: number, r1: number, c: number) => ({ sourceRange: { sources: [rango(sheetId, r0, r1, c, c + 1)] } });

/** (Re)monta la pestaña «Panel» entera y vuelca los datos. No toca nada fuera de este archivo. */
export async function montarPanel(): Promise<{ url: string }> {
  const meta = await panel<{ sheets: { properties: Hoja; protectedRanges?: unknown[] }[] }>("GET", "?fields=sheets(properties(sheetId,title),protectedRanges.protectedRangeId)");
  const hojas = meta.sheets.map((s) => s.properties);
  const id = (t: string) => hojas.find((h) => h.title === t)?.sheetId;
  const pasos: Record<string, unknown>[] = [];
  for (const t of ["Datos", "Cobros"]) if (id(t) === undefined) pasos.push({ addSheet: { properties: { title: t } } });
  // El panel se rehace de cero (así nunca quedan gráficas o formatos viejos).
  const temporal = id("Panel") !== undefined && hojas.length === 1 ? [{ addSheet: { properties: { title: "_tmp" } } }] : [];
  pasos.push(...temporal);
  if (id("Panel") !== undefined) pasos.push({ deleteSheet: { sheetId: id("Panel") } });
  pasos.push({ addSheet: { properties: { title: "Panel", index: 0, gridProperties: { rowCount: 160, columnCount: 16, hideGridlines: true, frozenRowCount: 0 }, tabColorStyle: { rgbColor: rgb(C.cian) } } } });
  const r = await panel<{ replies: { addSheet?: { properties: Hoja } }[] }>("POST", ":batchUpdate", { requests: pasos });
  const P = r.replies.map((x) => x.addSheet?.properties).find((p) => p?.title === "Panel")!.sheetId;

  // 1) Textos y fórmulas.
  await panel("POST", "/values:batchUpdate", { valueInputOption: "USER_ENTERED", data: contenido().map((c) => ({ range: `Panel!${c.a1}`, values: [[c.v]] })) });

  // 2) Formato, filtros y gráficas.
  const D = id("Datos") ?? r.replies.map((x) => x.addSheet?.properties).find((p) => p?.title === "Datos")!.sheetId;
  const CO = id("Cobros") ?? r.replies.map((x) => x.addSheet?.properties).find((p) => p?.title === "Cobros")!.sheetId;
  const req: Record<string, unknown>[] = [];
  const ancho = (c0: number, c1: number, px: number) => req.push({ updateDimensionProperties: { range: { sheetId: P, dimension: "COLUMNS", startIndex: c0, endIndex: c1 }, properties: { pixelSize: px }, fields: "pixelSize" } });
  const alto = (r0: number, r1: number, px: number) => req.push({ updateDimensionProperties: { range: { sheetId: P, dimension: "ROWS", startIndex: r0, endIndex: r1 }, properties: { pixelSize: px }, fields: "pixelSize" } });
  ancho(0, 1, 18); ancho(1, 2, 250); ancho(2, 7, 118); ancho(7, 9, 18);
  req.push({ updateDimensionProperties: { range: { sheetId: P, dimension: "COLUMNS", startIndex: 9, endIndex: 16 }, properties: { hiddenByUser: true }, fields: "hiddenByUser" } });
  alto(0, 1, 10); alto(1, 2, 46); alto(3, 4, 10); alto(4, 5, 30); alto(5, 6, 12); alto(6, 7, 26); alto(7, 8, 44); alto(8, 9, 24); alto(9, 10, 18);
  // Fondo oscuro en todo.
  req.push(celdas(rango(P, 0, 160, 0, 9), { backgroundColor: rgb(C.fondo), textFormat: texto(C.txt), verticalAlignment: "MIDDLE", wrapStrategy: "CLIP" }, "userEnteredFormat(backgroundColor,textFormat,verticalAlignment,wrapStrategy)"));
  // Cabecera.
  req.push({ mergeCells: { range: rango(P, 1, 2, 1, 7), mergeType: "MERGE_ALL" } }, { mergeCells: { range: rango(P, 2, 3, 1, 7), mergeType: "MERGE_ALL" } });
  req.push(celdas(rango(P, 1, 3, 1, 7), { backgroundColor: rgb(C.noche), padding: { left: 14 } }, "userEnteredFormat(backgroundColor,padding)"));
  req.push(celdas(rango(P, 1, 2, 1, 7), { textFormat: texto(C.blanco, 20, true, "Montserrat") }, "userEnteredFormat.textFormat"));
  req.push(celdas(rango(P, 2, 3, 1, 7), { textFormat: texto("#cbd5e1", 9) }, "userEnteredFormat.textFormat"));
  req.push({ updateBorders: { range: rango(P, 2, 3, 1, 7), bottom: { style: "SOLID_THICK", colorStyle: { rgbColor: rgb(C.cian) } } } });
  // Filtros.
  req.push(celdas(rango(P, 4, 5, 1, 2), { textFormat: texto(C.txt3, 9, true) }, "userEnteredFormat.textFormat"));
  for (const c of [2, 4]) req.push(celdas(rango(P, 4, 5, c, c + 1), { textFormat: texto(C.txt2, 10), horizontalAlignment: "RIGHT" }, "userEnteredFormat(textFormat,horizontalAlignment)"));
  for (const c of [3, 5])
    req.push(
      celdas(rango(P, 4, 5, c, c + 1), { backgroundColor: rgb(C.filtro), textFormat: texto("#1f2937", 11, true), horizontalAlignment: "CENTER" }, "userEnteredFormat(backgroundColor,textFormat,horizontalAlignment)"),
    );
  req.push({ setDataValidation: { range: rango(P, 4, 5, 3, 4), rule: { condition: { type: "ONE_OF_RANGE", values: [{ userEnteredValue: "=Datos!$S$18:$S$40" }] }, strict: true, showCustomUi: true } } });
  req.push({ setDataValidation: { range: rango(P, 4, 5, 5, 6), rule: { condition: { type: "ONE_OF_LIST", values: ["Todos", "Taller", "Flownexion", "Otro"].map((v) => ({ userEnteredValue: v })) }, strict: true, showCustomUi: true } } });
  req.push(celdas(rango(P, 4, 5, 6, 7), { textFormat: { ...texto(C.cian, 10, true), underline: true }, horizontalAlignment: "CENTER" }, "userEnteredFormat(textFormat,horizontalAlignment)"));
  // Tarjetas (B..G, filas 7-9).
  TARJETAS.forEach((t, i) => {
    const c = 1 + i;
    req.push(celdas(rango(P, 6, 9, c, c + 1), { backgroundColor: rgb(C.tarjeta), horizontalAlignment: "LEFT", padding: { left: 10, right: 6 } }, "userEnteredFormat(backgroundColor,horizontalAlignment,padding)"));
    req.push(celdas(rango(P, 6, 7, c, c + 1), { textFormat: texto(C.txt3, 8, true) }, "userEnteredFormat.textFormat"));
    req.push(celdas(rango(P, 7, 8, c, c + 1), { textFormat: texto(t.color, i === 0 ? 20 : 16, true, "Montserrat"), numberFormat: EUR }, "userEnteredFormat(textFormat,numberFormat)"));
    req.push(celdas(rango(P, 8, 9, c, c + 1), { textFormat: texto(C.txt3, 8), wrapStrategy: "CLIP" }, "userEnteredFormat(textFormat,wrapStrategy)"));
    req.push({ updateBorders: { range: rango(P, 6, 9, c, c + 1), top: { style: "SOLID_THICK", colorStyle: { rgbColor: rgb(t.color) } }, left: { style: "SOLID", colorStyle: { rgbColor: rgb(C.fondo) } }, right: { style: "SOLID", colorStyle: { rgbColor: rgb(C.fondo) } } } });
  });
  // Títulos de sección.
  for (const fila of [10, 28, 43, 58]) req.push(celdas(rango(P, fila, fila + 1, 1, 7), { textFormat: texto(C.txt, 12, true, "Montserrat") }, "userEnteredFormat.textFormat"));
  // Tablas: cabecera, bandas y formatos de número.
  const tabla = (fila0: number, filas: number, cols: number) => {
    req.push(celdas(rango(P, fila0, fila0 + 1, 1, 1 + cols), { backgroundColor: rgb(C.cabecera), textFormat: texto(C.blanco, 9, true) }, "userEnteredFormat(backgroundColor,textFormat)"));
    req.push({
      addBanding: {
        bandedRange: { range: rango(P, fila0 + 1, fila0 + 1 + filas, 1, 1 + cols), rowProperties: { firstBandColorStyle: { rgbColor: rgb(C.tarjeta) }, secondBandColorStyle: { rgbColor: rgb(C.banda) } } },
      },
    });
  };
  tabla(29, 12, 5); tabla(44, 12, 5); tabla(59, 90, 6);
  req.push(celdas(rango(P, 30, 42, 2, 6), { numberFormat: EUR }, "userEnteredFormat.numberFormat"));
  req.push(celdas(rango(P, 12, 24, 11, 14), { numberFormat: { type: "NUMBER", pattern: '#,##0" €"' } }, "userEnteredFormat.numberFormat"));
  req.push(celdas(rango(P, 27, 31, 11, 12), { numberFormat: { type: "NUMBER", pattern: '#,##0" €"' } }, "userEnteredFormat.numberFormat"));
  req.push(celdas(rango(P, 45, 57, 2, 3), { numberFormat: FECHA }, "userEnteredFormat.numberFormat"));
  req.push(celdas(rango(P, 45, 57, 3, 4), { numberFormat: EUR }, "userEnteredFormat.numberFormat"));
  req.push(celdas(rango(P, 60, 150, 3, 4), { numberFormat: FECHA }, "userEnteredFormat.numberFormat"));
  req.push(celdas(rango(P, 60, 150, 4, 6), { numberFormat: EUR }, "userEnteredFormat.numberFormat"));
  req.push({
    addConditionalFormatRule: {
      index: 0,
      rule: { ranges: [rango(P, 60, 150, 1, 7)], booleanRule: { condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: '=$G61="Sí"' }] }, format: { textFormat: { foregroundColorStyle: { rgbColor: rgb(C.rojo) }, bold: true } } } },
    },
  });
  // Gráficas.
  req.push(
    grafica(P, 11, 1, 484, 330, {
      basicChart: {
        chartType: "COLUMN", stackedType: "STACKED", legendPosition: "BOTTOM_LEGEND", headerCount: 1,
        axis: [{ position: "BOTTOM_AXIS", format: ejeTxt }, { position: "LEFT_AXIS", format: ejeTxt }],
        domains: [{ domain: fuenteRango(P, 11, 24, 10) }],
        series: [
          { series: fuenteRango(P, 11, 24, 11), targetAxis: "LEFT_AXIS", colorStyle: { rgbColor: rgb(C.azul) } },
          { series: fuenteRango(P, 11, 24, 12), targetAxis: "LEFT_AXIS", colorStyle: { rgbColor: rgb(C.violeta) } },
          { series: fuenteRango(P, 11, 24, 13), targetAxis: "LEFT_AXIS", colorStyle: { rgbColor: rgb(C.gris) } },
        ],
        // El total de cada mes, escrito encima de la barra.
        totalDataLabel: { type: "DATA", textFormat: { foregroundColorStyle: { rgbColor: rgb(C.txt) }, bold: true, fontSize: 9 } },
      },
    }),
    // «¿Quién te debe?»: barras (cada una de su color y con el importe), mucho más legible que un donut.
    grafica(P, 11, 4, 352, 330, {
      basicChart: {
        chartType: "BAR", legendPosition: "NO_LEGEND",
        axis: [{ position: "BOTTOM_AXIS", format: ejeTxt }, { position: "LEFT_AXIS", format: { ...ejeTxt, fontSize: 10, bold: true } }],
        domains: [{ domain: fuenteRango(P, 27, 31, 10) }],
        series: [
          {
            series: fuenteRango(P, 27, 31, 11), targetAxis: "BOTTOM_AXIS", colorStyle: { rgbColor: rgb(C.azul) },
            styleOverrides: [C.azul, C.violeta, C.ambar, C.gris].map((c, index) => ({ index, colorStyle: { rgbColor: rgb(c) } })),
            dataLabel: { type: "DATA", placement: "OUTSIDE_END", textFormat: { foregroundColorStyle: { rgbColor: rgb(C.txt) }, bold: true, fontSize: 10 } },
          },
        ],
      },
    }),
  );
  // Pestañas de datos: cabecera fija, filtro, formatos y aviso si se intenta editar.
  for (const [S, cols, fechas, euros] of [[D, 17, [5, 16], [8, 13]], [CO, 9, [0, 0], [6, 6]]] as const) {
    req.push({ updateSheetProperties: { properties: { sheetId: S, gridProperties: { frozenRowCount: 1 }, tabColorStyle: { rgbColor: rgb(C.gris) } }, fields: "gridProperties.frozenRowCount,tabColorStyle" } });
    req.push(celdas(rango(S, 0, 1, 0, cols), { backgroundColor: rgb(C.cabecera), textFormat: texto(C.blanco, 10, true) }, "userEnteredFormat(backgroundColor,textFormat)"));
    for (const c of new Set(fechas)) req.push(celdas(rango(S, 1, 2000, c, c + 1), { numberFormat: FECHA }, "userEnteredFormat.numberFormat"));
    req.push(celdas(rango(S, 1, 2000, euros[0], euros[1] + 1), { numberFormat: EUR }, "userEnteredFormat.numberFormat"));
  }
  req.push(celdas(rango(CO, 1, 2000, 0, 1), { numberFormat: FECHA }, "userEnteredFormat.numberFormat"));
  await panel("POST", ":batchUpdate", { requests: req });
  // Avisos de «no editar» y filtros en Datos/Cobros (si ya estaban, se ignora el fallo).
  for (const S of [D, CO]) {
    if (!meta.sheets.find((s) => s.properties.sheetId === S)?.protectedRanges?.length)
      await panel("POST", ":batchUpdate", { requests: [{ addProtectedRange: { protectedRange: { range: { sheetId: S }, description: "La rellena la app: los cambios aquí se pierden", warningOnly: true } } }] }).catch(() => {});
    await panel("POST", ":batchUpdate", { requests: [{ setBasicFilter: { filter: { range: { sheetId: S } } } }] }).catch(() => {});
  }
  if (temporal.length) {
    const m2 = await panel<{ sheets: { properties: Hoja }[] }>("GET", "?fields=sheets.properties(sheetId,title)");
    const tmp = m2.sheets.find((s) => s.properties.title === "_tmp");
    if (tmp) await panel("POST", ":batchUpdate", { requests: [{ deleteSheet: { sheetId: tmp.properties.sheetId } }] });
  }
  await actualizarPanel(true);
  return { url: PANEL_URL };
}
