"use client";
import { useMemo, useState } from "react";
import { useApi, Tarjeta, Boton, Cargando, FalloCarga, Titulo, llamar, avisar, Chip } from "@/components/ui";
import { ComoVamos, PlanMejora, useMejora } from "./Mejora";

// Instagram y web (29-11-2026): el calendario de captación. Lo que sale solo (reels, historias, el agente) y lo que le toca
// a Juanky cada día, leído del panel SEO. Abrirlo no gasta nada: solo lee la base de datos.

type Pub = { id: string; tipo: string; hora: string; titulo: string; texto: string; video: string | null; portada: string | null; imagenes: string[]; estado: string; enlace: string | null; publicadoAt: string | null; origen: string };
type Tarea = { id: string; area: string; titulo: string; detalle: string | null; enlace: string | null; minutos: number | null; hora: string | null; hecho: boolean; rutina: boolean; hechoAt: string | null; origen: string };
type Dia = { fecha: string; festivo: string | null; publicaciones: Pub[]; historias: Pub[]; agente: string[]; tareas: Tarea[]; avisos: string[] };
type Hist = { at: string; accion: string; resumen: string; tarea: string | null };
type Cal = { generado: string; hoy: string; dias: Dia[]; avisos: string[]; historial: Hist[]; resumen: { hastaHoy: number; hechasHastaHoy: number; pendientesAtrasadas: { fecha: string; id: string; titulo: string }[] }; hasta_historias: string | null; hasta_seguir: string | null; hasta_reels: string | null };

const AREA: Record<string, { txt: string; color: string }> = {
  instagram: { txt: "Instagram", color: "var(--violeta)" },
  web: { txt: "Web", color: "var(--acento)" },
  google: { txt: "Google", color: "var(--s3)" },
  clientes: { txt: "Clientes", color: "var(--s2)" },
};
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const hoyMadrid = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const fechaLarga = (f: string) => { const d = new Date(f + "T12:00:00Z"); return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`; };
const mayus = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const corta = (f: string | null) => (f ? `${Number(f.slice(8))}-${Number(f.slice(5, 7))}` : "—");
const ultimoDia = (a: number, m: number) => new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
const iso = (a: number, m: number, d: number) => `${a}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const cuando = (iso: string) => new Date(iso.replace(" ", "T")).toLocaleString("es-ES", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });
const ICO: Record<string, string> = { reel: "🎬", carrusel: "🖼", historia: "📲", noticia: "📰" };

function Casilla({ t, cambiar }: { t: Tarea; cambiar: (t: Tarea) => void }) {
  const a = AREA[t.area] ?? AREA.instagram;
  return (
    <li className={`rounded-xl border border-borde p-3 transition-opacity ${t.hecho ? "opacity-60" : ""}`}>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={t.hecho} onChange={() => cambiar(t)} className="mt-1 h-5 w-5 shrink-0 accent-[var(--acento)]" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={`font-medium text-txt ${t.hecho ? "line-through" : ""}`}>{t.titulo}</span>
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-txt-3">
            <span className="rounded-full px-2 py-0.5 font-semibold text-white" style={{ background: a.color }}>{a.txt}</span>
            {t.hora && <span className="font-mono">🕑 {t.hora}</span>}
            {t.minutos && <span>≈ {t.minutos} min</span>}
            {t.rutina && <span>cada día</span>}
            {t.hecho && t.hechoAt && <span className="font-semibold text-bien-txt">✓ hecha el {cuando(t.hechoAt)}</span>}
          </span>
          {t.detalle && <span className="mt-1.5 block text-sm leading-relaxed text-txt-2">{t.detalle}</span>}
          <span className="mt-1 block font-mono text-[10px] text-txt-3" title="De dónde sale esta tarea">↳ {t.origen}</span>
        </span>
      </label>
      {t.enlace && (
        <a href={t.enlace} target="_blank" rel="noreferrer" className="ml-8 mt-2 inline-block text-sm font-medium text-acento hover:underline">Abrir ↗</a>
      )}
    </li>
  );
}

function Publicacion({ p }: { p: Pub }) {
  const [verTexto, setVerTexto] = useState(false);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(p.texto); avisar("Texto copiado"); } catch { avisar("No se pudo copiar", "error"); }
  };
  const media = p.video
    ? <video controls playsInline preload="none" poster={p.portada ?? undefined} className="w-full rounded-xl bg-black"><source src={p.video} type="video/mp4" /></video>
    : p.imagenes.length
      ? <div className="flex gap-2 overflow-x-auto scroll-fino">{p.imagenes.map((u) => <img key={u} src={u} alt="" loading="lazy" className="w-40 shrink-0 rounded-lg" />)}</div>
      : p.portada ? <img src={p.portada} alt="" loading="lazy" className="w-full rounded-xl" /> : null;
  return (
    <article className="grid gap-3 rounded-xl border border-borde p-3 sm:grid-cols-[180px_1fr]">
      <div className="max-w-[220px]">{media}</div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-xs text-txt-3">
          <span className="font-mono">🕑 {p.hora}</span>
          <span>{ICO[p.tipo] ?? "•"} {p.tipo}</span>
          <span className={`rounded-full px-2 py-0.5 font-semibold ${p.estado === "publicado" ? "bg-bien/15 text-bien-txt" : p.estado === "falta" ? "bg-alerta/15 text-alerta-txt" : "bg-card-2 text-txt-2"}`}>
            {p.estado === "pendiente" ? "sale solo" : p.estado}
          </span>
        </div>
        <h4 className="mt-1 font-display text-[15px] font-semibold text-txt">{p.titulo}</h4>
        {p.publicadoAt && <div className="text-xs font-semibold text-bien-txt">✓ publicado el {cuando(p.publicadoAt)}</div>}
        <div className="mt-0.5 font-mono text-[10px] text-txt-3" title="De dónde sale esta publicación">↳ {p.origen}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {p.enlace && <a href={p.enlace} target="_blank" rel="noreferrer" className="rounded-lg border border-borde px-2.5 py-1 text-xs font-medium hover:bg-card-2">Ver en Instagram ↗</a>}
          {p.video && <a href={p.video} target="_blank" rel="noreferrer" className="rounded-lg border border-borde px-2.5 py-1 text-xs font-medium hover:bg-card-2">Abrir vídeo ↗</a>}
          {p.texto && <button onClick={() => setVerTexto((v) => !v)} className="rounded-lg border border-borde px-2.5 py-1 text-xs font-medium hover:bg-card-2">{verTexto ? "Ocultar texto" : "Ver texto"}</button>}
          {p.texto && <button onClick={copiar} className="rounded-lg border border-borde px-2.5 py-1 text-xs font-medium hover:bg-card-2">Copiar texto</button>}
        </div>
        {verTexto && <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-borde bg-card-2 p-3 font-sans text-sm text-txt-2">{p.texto}</pre>}
      </div>
    </article>
  );
}

function DetalleDia({ d, cambiar, esHoy }: { d: Dia; cambiar: (t: Tarea) => void; esHoy: boolean }) {
  const pendientes = d.tareas.filter((t) => !t.hecho).length;
  return (
    <Tarjeta
      titulo={esHoy ? `Hoy · ${fechaLarga(d.fecha)}${d.festivo ? ` · ${d.festivo}` : ""}` : `${mayus(fechaLarga(d.fecha))}${d.festivo ? ` · ${d.festivo}` : ""}`}
      sub={d.tareas.length ? `${pendientes ? `Te quedan ${pendientes} de ${d.tareas.length} tareas` : "Todo hecho ✓"}` : "Hoy no tienes nada que hacer tú"}
    >
      <div className="grid gap-5">
        {d.avisos.length > 0 && (
          <div className="rounded-xl border border-aviso/50 bg-aviso/10 px-3 py-2 text-sm text-aviso-txt">⚠️ {d.avisos.join(" · ")}</div>
        )}
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.06em] text-txt-3">Lo que te toca a ti</h3>
          {d.tareas.length ? <ul className="grid gap-2">{d.tareas.map((t) => <Casilla key={t.id} t={t} cambiar={cambiar} />)}</ul>
            : <p className="text-sm text-txt-3">Nada. {d.festivo ? "Es festivo." : "Descansa o adelanta lo de otro día."}</p>}
        </section>
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.06em] text-txt-3">Lo que sale solo en Instagram</h3>
          {d.publicaciones.length || d.historias.length ? (
            <div className="grid gap-3">
              {d.publicaciones.map((p) => <Publicacion key={p.id} p={p} />)}
              {d.historias.length > 0 && (
                <div>
                  <div className="mb-2 text-sm text-txt-2">📲 Historias a las 20:30{d.publicaciones[0] ? ` · preparan ${d.publicaciones[0].tipo === "carrusel" ? "el carrusel" : "el reel"} de las ${d.publicaciones[0].hora} (mismo tema)` : ""}</div>
                  <div className="flex gap-3 overflow-x-auto scroll-fino pb-1">
                    {d.historias.map((h) => (
                      <a key={h.id} href={h.video ?? h.portada ?? "#"} target="_blank" rel="noreferrer" className="w-32 shrink-0" title="Abrir la historia">
                        {h.video
                          ? <video muted playsInline preload="metadata" className="aspect-[9/16] w-full rounded-lg bg-black object-cover"><source src={h.video} type="video/mp4" /></video>
                          : h.portada ? <img src={h.portada} alt="" loading="lazy" className="aspect-[9/16] w-full rounded-lg object-cover" /> : <div className="aspect-[9/16] rounded-lg bg-card-2" />}
                        <span className="mt-1 block text-xs leading-snug text-txt-2">{h.titulo}</span>
                        <span className="text-[11px] text-txt-3">{h.estado === "pendiente" ? "sale sola" : h.estado}{h.publicadoAt ? ` · ${cuando(h.publicadoAt)}` : ""}</span>
                        <span className="block font-mono text-[9px] text-txt-3">{h.id}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : <p className="text-sm text-txt-3">Hoy no sale nada.</p>}
        </section>
        {d.agente.length > 0 && (
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.06em] text-txt-3">Lo que hace el agente solo</h3>
            <ul className="grid gap-1 text-sm text-txt-2">{d.agente.map((a, i) => <li key={i}>🤖 {a}</li>)}</ul>
          </section>
        )}
      </div>
    </Tarjeta>
  );
}

export default function InstagramPage() {
  const hoy = hoyMadrid();
  const [mes, setMes] = useState({ a: Number(hoy.slice(0, 4)), m: Number(hoy.slice(5, 7)) - 1 });
  const [sel, setSel] = useState(hoy);
  const desde = iso(mes.a, mes.m, 1), hasta = iso(mes.a, mes.m, ultimoDia(mes.a, mes.m));
  const { datos, error, cargando, recargar, setDatos } = useApi<Cal>(`/api/instagram?desde=${desde}&hasta=${hasta}`);
  // «Hoy» aparte, por si estás mirando otro mes
  const hoyApi = useApi<Cal>(desde <= hoy && hoy <= hasta ? null : `/api/instagram?desde=${hoy}&hasta=${hoy}`);

  const porFecha = useMemo(() => new Map((datos?.dias ?? []).map((d) => [d.fecha, d])), [datos]);
  const diaHoy = porFecha.get(hoy) ?? hoyApi.datos?.dias[0];
  const diaSel = sel === hoy ? undefined : porFecha.get(sel);

  const cambiar = async (t: Tarea) => {
    const poner = (c: Cal | null) => c && { ...c, dias: c.dias.map((d) => ({ ...d, tareas: d.tareas.map((x) => (x.id === t.id ? { ...x, hecho: !t.hecho } : x)) })) };
    setDatos(poner);
    hoyApi.setDatos(poner);
    try {
      await llamar("/api/instagram", "PATCH", { id: t.id, hecho: !t.hecho, area: t.area, titulo: t.titulo });
    } catch (e) {
      avisar((e as Error).message, "error");
      recargar();
    }
  };
  const mover = (n: number) => setMes(({ a, m }) => { const x = new Date(Date.UTC(a, m + n, 1)); return { a: x.getUTCFullYear(), m: x.getUTCMonth() }; });
  // 29-11-2026: pestañas: el calendario, los números de cada semana y el plan de mejora
  const [pestana, setPestana] = useState<"calendario" | "numeros" | "mejora">("calendario");
  const mejora = useMejora();
  const actualizar = () => { recargar(); hoyApi.recargar(); mejora.recargar(); };

  const huecos = (new Date(Date.UTC(mes.a, mes.m, 1)).getUTCDay() + 6) % 7; // lunes primero
  const celdas = [...Array(huecos).fill(null), ...Array.from({ length: ultimoDia(mes.a, mes.m) }, (_, i) => iso(mes.a, mes.m, i + 1))];

  return (
    <div className="grid gap-4">
      <Titulo
        titulo="Instagram y web"
        sub={datos ? `Lo que sale solo y lo que te toca a ti, día a día. Leído a las ${new Date(datos.generado).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" })}.` : "Lo que sale solo y lo que te toca a ti, día a día."}
        extra={<Boton tipo="primario" onClick={actualizar} disabled={cargando || mejora.cargando}>{cargando || mejora.cargando ? "Actualizando…" : "↻ Actualizar"}</Boton>}
      />
      <div className="flex flex-wrap gap-2" role="tablist">
        <Chip activo={pestana === "calendario"} onClick={() => setPestana("calendario")}>📅 Calendario</Chip>
        <Chip activo={pestana === "numeros"} onClick={() => setPestana("numeros")}>📊 Cómo vamos</Chip>
        <Chip activo={pestana === "mejora"} onClick={() => setPestana("mejora")}>🧭 Plan de mejora</Chip>
      </div>
      {pestana === "numeros" && <ComoVamos api={mejora} />}
      {pestana === "mejora" && <PlanMejora api={mejora} />}

      {pestana !== "calendario" ? null : error ? <FalloCarga error={error} reintentar={actualizar} /> : !datos ? <Cargando texto="Leyendo el plan de Instagram y web…" /> : (
        <>
          {datos.avisos.length > 0 && (
            <Tarjeta titulo="⚠️ Para pedirle a Claude con tiempo" className="border-aviso/50">
              <ul className="grid gap-1 text-sm text-txt-2">{datos.avisos.map((a) => <li key={a}>• {a}</li>)}</ul>
            </Tarjeta>
          )}

          {diaHoy && <DetalleDia d={diaHoy} cambiar={cambiar} esHoy />}

          <Tarjeta
            titulo={<span className="capitalize">{MESES[mes.m]} {mes.a}</span>}
            sub={`Programado: reels hasta el ${corta(datos.hasta_reels)} · historias hasta el ${corta(datos.hasta_historias)} · agente hasta el ${corta(datos.hasta_seguir)}`}
            extra={<>
              <Boton pequeno tipo="fantasma" onClick={() => mover(-1)} title="Mes anterior">‹</Boton>
              <Boton pequeno tipo="fantasma" onClick={() => { setMes({ a: Number(hoy.slice(0, 4)), m: Number(hoy.slice(5, 7)) - 1 }); setSel(hoy); }}>Hoy</Boton>
              <Boton pequeno tipo="fantasma" onClick={() => mover(1)} title="Mes siguiente">›</Boton>
            </>}
          >
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase tracking-wider text-txt-3">
              {["L", "M", "X", "J", "V", "S", "D"].map((x) => <div key={x} className="py-1">{x}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {celdas.map((f, i) => {
                if (!f) return <div key={`h${i}`} />;
                const d = porFecha.get(f);
                const pend = d?.tareas.filter((t) => !t.hecho) ?? [];
                const total = d?.tareas.length ?? 0;
                const areas = [...new Set((d?.tareas ?? []).filter((t) => !t.rutina).map((t) => t.area))];
                const pasado = f < hoy;
                return (
                  <button
                    key={f}
                    onClick={() => { setSel(f); if (f !== hoy) setTimeout(() => document.getElementById("dia-elegido")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }}
                    className={`pulsable relative flex min-h-[64px] flex-col items-start gap-0.5 rounded-lg border p-1.5 text-left sm:min-h-[84px] ${f === sel ? "border-acento bg-acento-suave" : "border-borde hover:bg-card-2"} ${pasado ? "opacity-55" : ""}`}
                    aria-label={fechaLarga(f)}
                  >
                    <span className={`font-mono text-xs ${f === hoy ? "rounded bg-acento px-1 font-bold text-white" : "text-txt-2"}`}>{Number(f.slice(8))}</span>
                    <span className="text-sm leading-none">
                      {d?.publicaciones.map((p) => <span key={p.id} title={p.titulo}>{ICO[p.tipo] ?? "•"}</span>)}
                      {d?.historias.length ? <span title={`${d.historias.length} historias`}>📲</span> : null}
                    </span>
                    {total > 0 && (
                      <span className="mt-auto flex items-center gap-1">
                        {areas.map((a) => <span key={a} className="h-2 w-2 rounded-full" style={{ background: AREA[a]?.color }} />)}
                        <span className={`text-[10px] tabular ${pend.length ? "text-txt-3" : "text-bien-txt"}`}>{pend.length ? `${total - pend.length}/${total}` : "✓"}</span>
                      </span>
                    )}
                    {d?.avisos.length ? <span className="absolute right-1 top-1 text-[10px]" title={d.avisos.join(" · ")}>⚠️</span> : null}
                    {d?.festivo && <span className="text-[9px] text-txt-3">{d.festivo}</span>}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-txt-3">
              <span>🎬 reel</span><span>🖼 carrusel</span><span>📲 historias</span>
              {Object.entries(AREA).map(([k, a]) => <span key={k} className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: a.color }} />{a.txt}</span>)}
              <span>2/3 = tareas hechas</span><span>⚠️ falta preparar algo</span>
            </div>
          </Tarjeta>

          {diaSel && <div id="dia-elegido" className="scroll-mt-4"><DetalleDia d={diaSel} cambiar={cambiar} esHoy={false} /></div>}

          {datos.resumen.pendientesAtrasadas.length > 0 && (
            <Tarjeta titulo="Se quedaron sin hacer" sub="De días pasados de este mes. Puedes marcarlas igual en su día del calendario.">
              <ul className="grid gap-1 text-sm">
                {datos.resumen.pendientesAtrasadas.map((t) => (
                  <li key={t.id}><button onClick={() => setSel(t.fecha)} className="text-left hover:underline"><span className="font-mono text-xs text-txt-3">{corta(t.fecha)}</span> · {t.titulo}</button></li>
                ))}
              </ul>
            </Tarjeta>
          )}

          <Tarjeta titulo="Historial" sub={`Cada vez que se marca o se carga el plan queda aquí (y en el Historial del panel SEO). Este mes, hasta hoy: ${datos.resumen.hechasHastaHoy} de ${datos.resumen.hastaHoy} tareas hechas.`}>
            {datos.historial.length ? (
              <ul className="grid gap-1.5 text-sm">
                {datos.historial.map((h, i) => (
                  <li key={i} className="flex gap-3"><span className="w-24 shrink-0 font-mono text-xs text-txt-3">{cuando(h.at)}</span><span className="min-w-0 text-txt-2">{h.resumen}</span></li>
                ))}
              </ul>
            ) : <p className="text-sm text-txt-3">Todavía no hay nada.</p>}
          </Tarjeta>
        </>
      )}
    </div>
  );
}
