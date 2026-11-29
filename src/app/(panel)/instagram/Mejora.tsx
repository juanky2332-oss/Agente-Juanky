"use client";
import { useApi, Tarjeta, Cargando, FalloCarga, llamar, avisar } from "@/components/ui";

// «Cómo vamos» (números de cada semana con su objetivo) y «Plan de mejora» (qué mejorar, por qué y los pasos) — 29-11-2026.
// Todo sale del panel SEO; marcar un paso queda en el historial.

type Semana = {
  semana: string; enCurso: boolean; reels: number; vistas: number; retencion: number | null; guardados: number; comentarios: number;
  seguidores: number | null; seguidoresNuevos: number | null; visitasWeb: number; visitasIg: number; diagnostico: number; conversaciones: number; citas: number;
};
type Paso = { texto: string; quien: "tu" | "claude" | "auto"; fecha?: string; hecho: boolean; hecho_at?: string | null };
type Mejora = { id: string; area: string; titulo: string; por_que: string; medida: string | null; revisar: string | null; estado: string; resultado: string | null; pasos: Paso[] };
type Datos = { generado: string; semanas: Semana[]; objetivos: Record<string, { min: number; txt: string }>; mejoras: Mejora[]; historial: { at: string; resumen: string }[] };

const corta = (f: string) => `${Number(f.slice(8, 10))}-${Number(f.slice(5, 7))}`;
const cuando = (iso: string) => new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });

const FILAS: { k: keyof Semana; txt: string; suf?: string; grupo: string; sinRojo?: boolean }[] = [
  { k: "reels", txt: "Reels y carruseles", grupo: "Instagram" },
  { k: "vistas", txt: "Visualizaciones", grupo: "Instagram" },
  { k: "retencion", txt: "Segundos vistos (media)", suf: " s", grupo: "Instagram" },
  { k: "guardados", txt: "Guardados + compartidos", grupo: "Instagram" },
  { k: "seguidores", txt: "Seguidores (total)", grupo: "Instagram", sinRojo: true },
  { k: "seguidoresNuevos", txt: "Seguidores nuevos", grupo: "Instagram" },
  { k: "visitasWeb", txt: "Visitas a la web", grupo: "Web", sinRojo: true },
  { k: "visitasIg", txt: "… desde Instagram", grupo: "Web" },
  { k: "diagnostico", txt: "Visitas a /diagnostico/", grupo: "Web" },
  { k: "conversaciones", txt: "Conversaciones con empresas", grupo: "Clientes" },
  { k: "citas", txt: "Citas de diagnóstico", grupo: "Clientes", sinRojo: true },
];

function tono(v: number | null, min: number | undefined, sinRojo?: boolean) {
  if (v == null || min == null) return "text-txt-2";
  if (v >= min) return "bg-bien/15 text-bien-txt font-semibold";
  if (sinRojo) return "text-txt-2";
  return v >= min / 2 ? "bg-aviso/15 text-aviso-txt" : "bg-alerta/10 text-alerta-txt";
}

export function useMejora() {
  return useApi<Datos>("/api/instagram/mejora");
}

export function ComoVamos({ api }: { api: ReturnType<typeof useMejora> }) {
  const { datos, error, recargar } = api;
  if (error) return <FalloCarga error={error} reintentar={recargar} />;
  if (!datos) return <Cargando texto="Calculando los números de cada semana…" />;
  const sem = datos.semanas;
  const cerrada = [...sem].reverse().find((s) => !s.enCurso) ?? sem[sem.length - 1];
  const rojos = FILAS.filter((f) => !f.sinRojo && datos.objetivos[f.k] && (cerrada[f.k] as number | null) != null && (cerrada[f.k] as number) < datos.objetivos[f.k].min / 2);
  const verdes = FILAS.filter((f) => datos.objetivos[f.k] && (cerrada[f.k] as number | null) != null && (cerrada[f.k] as number) >= datos.objetivos[f.k].min);
  return (
    <div className="grid gap-4">
      <Tarjeta titulo={`Lo que dicen los números (semana del ${corta(cerrada.semana)})`} sub="Lo que cuenta de verdad son las conversaciones y las citas; lo demás solo vale si acerca a eso.">
        <ul className="grid gap-1.5 text-sm text-txt-2">
          {verdes.length > 0 && <li>✅ En objetivo: {verdes.map((f) => f.txt.toLowerCase()).join(", ")}.</li>}
          {rojos.length > 0 && <li>🔴 Lejos del objetivo: {rojos.map((f) => f.txt.toLowerCase()).join(", ")}. Mira su mejora en «Plan de mejora».</li>}
          {!rojos.length && !verdes.length && <li>Todavía no hay datos suficientes de esta semana.</li>}
          <li>📌 Si algo sigue en rojo dos semanas seguidas, díselo a Claude: se cambia el plan, no se insiste en lo mismo.</li>
        </ul>
      </Tarjeta>
      <Tarjeta titulo="Semana a semana" sub={`Lunes a domingo. Datos de Instagram, de la web y de las citas, sin tocar nada a mano. Leído a las ${cuando(datos.generado).split(", ")[1]}.`}>
        <div className="overflow-x-auto scroll-fino">
          <table className="w-full min-w-[640px] border-separate border-spacing-y-1 text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-txt-3">
                <th className="pr-3 font-semibold">Número</th>
                {sem.map((s) => <th key={s.semana} className="whitespace-nowrap px-2 text-center font-semibold">{corta(s.semana)}{s.enCurso ? " · en curso" : ""}</th>)}
                <th className="pl-3 font-semibold">Objetivo</th>
              </tr>
            </thead>
            <tbody>
              {FILAS.map((f, i) => (
                <tr key={f.k}>
                  <td className="pr-3 text-txt-2">{(i === 0 || FILAS[i - 1].grupo !== f.grupo) && <span className="block text-[10px] font-semibold uppercase tracking-wider text-txt-3">{f.grupo}</span>}{f.txt}</td>
                  {sem.map((s) => {
                    const v = s[f.k] as number | null;
                    return <td key={s.semana} className={`whitespace-nowrap rounded-md px-2 py-1 text-center tabular ${s.enCurso ? "opacity-70" : ""} ${tono(v, datos.objetivos[f.k]?.min, f.sinRojo)}`}>{v == null ? "—" : `${v}${f.suf ?? ""}`}</td>;
                  })}
                  <td className="pl-3 text-xs text-txt-3">{datos.objetivos[f.k]?.txt ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-txt-3">Verde: en objetivo · ámbar: a mitad · rojo: lejos. Los seguidores salen del resumen de cada domingo; la semana en curso aún no está completa.</p>
      </Tarjeta>
    </div>
  );
}

const QUIEN = { tu: { txt: "Tú", c: "var(--s2)" }, claude: { txt: "Claude", c: "var(--violeta)" }, auto: { txt: "Automático", c: "var(--s3)" } };
const ESTADO: Record<string, string> = { en_marcha: "En marcha", hecha: "Hecha", funciona: "Funciona ✓", no_funciona: "No funcionó", aparcada: "Aparcada" };

export function PlanMejora({ api }: { api: ReturnType<typeof useMejora> }) {
  const { datos, error, recargar, setDatos } = api;
  if (error) return <FalloCarga error={error} reintentar={recargar} />;
  if (!datos) return <Cargando texto="Leyendo el plan de mejora…" />;
  const marcar = async (m: Mejora, i: number) => {
    const hecho = !m.pasos[i].hecho;
    setDatos((d) => d && { ...d, mejoras: d.mejoras.map((x) => (x.id === m.id ? { ...x, pasos: x.pasos.map((p, k) => (k === i ? { ...p, hecho, hecho_at: hecho ? new Date().toISOString() : null } : p)) } : x)) });
    try { await llamar("/api/instagram/mejora", "PATCH", { id: m.id, paso: i, hecho }); } catch (e) { avisar((e as Error).message, "error"); recargar(); }
  };
  const tuyos = datos.mejoras.flatMap((m) => m.pasos.filter((p) => p.quien === "tu" && !p.hecho)).length;
  return (
    <div className="grid gap-4">
      <Tarjeta titulo="Plan de mejora" sub={`${datos.mejoras.length} mejoras ordenadas por lo que más acerca a un cliente. Te quedan ${tuyos} pasos tuyos; los de Claude se hacen cuando abres Claude Code, y los automáticos van solos.`}>
        <p className="text-sm text-txt-2">Los reels no son el problema de cantidad: 4 por semana está bien. Lo que falla es que no se ven enteros y que casi no hablamos con empresas. Por eso arriba del todo va hablar con empresas, y después que los reels retengan.</p>
      </Tarjeta>
      {datos.mejoras.map((m) => {
        const hechos = m.pasos.filter((p) => p.hecho).length;
        return (
          <Tarjeta key={m.id} titulo={m.titulo}
            sub={<span className="flex flex-wrap gap-x-3 gap-y-1"><span>{m.area}</span><span className="font-semibold">{ESTADO[m.estado] ?? m.estado}</span>{m.pasos.length > 0 && <span>{hechos}/{m.pasos.length} pasos</span>}{m.revisar && <span>se revisa el {corta(m.revisar)}</span>}</span>}>
            <div className="grid gap-3">
              <p className="text-sm leading-relaxed text-txt-2"><span className="font-semibold text-txt">Por qué: </span>{m.por_que}</p>
              {m.medida && <p className="text-sm text-txt-2"><span className="font-semibold text-txt">Cómo sabremos que funciona: </span>{m.medida}</p>}
              {m.resultado && <p className="rounded-lg bg-card-2 p-2 text-sm text-txt-2"><span className="font-semibold text-txt">Resultado: </span>{m.resultado}</p>}
              {m.pasos.length > 0 && (
                <ul className="grid gap-1.5">
                  {m.pasos.map((p, i) => (
                    <li key={i}>
                      <label className={`flex cursor-pointer items-start gap-3 rounded-lg border border-borde p-2.5 ${p.hecho ? "opacity-60" : ""}`}>
                        <input type="checkbox" checked={p.hecho} onChange={() => marcar(m, i)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--acento)]" />
                        <span className="min-w-0 flex-1 text-sm">
                          <span className={p.hecho ? "line-through" : ""}>{p.texto}</span>
                          <span className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-txt-3">
                            <span className="rounded-full px-2 py-0.5 font-semibold text-white" style={{ background: QUIEN[p.quien].c }}>{QUIEN[p.quien].txt}</span>
                            {p.fecha && <span className="font-mono">📅 {corta(p.fecha)}</span>}
                            {p.hecho && p.hecho_at && <span className="font-semibold text-bien-txt">✓ {cuando(p.hecho_at)}</span>}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Tarjeta>
        );
      })}
      <Tarjeta titulo="Historial del plan" sub="Cada paso marcado y cada vez que se carga o cambia el plan.">
        {datos.historial.length ? (
          <ul className="grid gap-1.5 text-sm">{datos.historial.map((h, i) => <li key={i} className="flex gap-3"><span className="w-24 shrink-0 font-mono text-xs text-txt-3">{cuando(h.at)}</span><span className="min-w-0 text-txt-2">{h.resumen}</span></li>)}</ul>
        ) : <p className="text-sm text-txt-3">Todavía no hay nada.</p>}
      </Tarjeta>
    </div>
  );
}
