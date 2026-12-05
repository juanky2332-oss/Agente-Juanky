"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useApi, Tarjeta, Boton, Cargando, FalloCarga, Titulo, Vacio, Modal, llamar, avisar, inputCls } from "@/components/ui";
import Dictado, { type Foto } from "@/components/repos/Dictado";
import { usePermiso } from "@/components/repos/Permiso";
import { ESTADOS, esImagen, haceCuanto, nombreAdjunto, type Estado, type Mensaje, type Nivel } from "@/lib/agente";

interface Ficha {
  voz: boolean;
  repo: { nombre: string; full: string; nivel: Nivel; nota: string; privado: boolean; archivado: boolean; descripcion: string; url: string; web: string; rama: string; actualizado: string | null; lenguaje: string };
  despliegue: { entorno: string; fecha: string; estado: string; url: string | null } | null;
  tareas: { numero: number; titulo: string; abierta: boolean; actualizada: string; estado: Estado; pr: number | null }[];
  actividad: { sha: string; url: string; mensaje: string; autor: string; fecha: string | null }[];
  prsAbiertos: { numero: number; titulo: string; url: string; autor: string; fecha: string; delAgente: boolean }[];
}

const TONO: Record<string, string> = { bien: "text-bien-txt border-bien/40", alerta: "text-alerta-txt border-alerta/40", aviso: "text-aviso-txt border-aviso/50", info: "text-txt-2 border-borde" };
function Pastilla({ estado }: { estado: Estado }) {
  const e = ESTADOS[estado];
  return <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${TONO[e.tono]} ${estado === "trabajando" || estado === "en-cola" ? "animate-pulse" : ""}`}>{e.txt}</span>;
}

const DESPLIEGUE: Record<string, string> = { success: "✅ Publicado", failure: "⛔ Falló", error: "⛔ Falló", pending: "⏳ Publicando", in_progress: "⏳ Publicando", queued: "⏳ En cola", inactive: "Sustituido" };

export default function RepoDetalle() {
  const { repo: crudo } = useParams<{ repo: string }>();
  const nombre = decodeURIComponent(crudo);
  const router = useRouter();
  const { datos, error, cargando, recargar } = useApi<Ficha>(`/api/repos/${encodeURIComponent(nombre)}`);
  const [abierta, setAbierta] = useState<number | null>(null);
  const [pedir, setPedir] = useState(false);
  const prod = datos?.repo.nivel === "produccion";
  const { pedirPermiso, modalPermiso } = usePermiso(datos?.repo.nombre || nombre, !!prod);

  // Mientras alguna tarea esté en marcha, se refresca sola.
  const enMarcha = datos?.tareas.some((t) => t.estado === "trabajando" || t.estado === "en-cola");
  useEffect(() => {
    if (!enMarcha || abierta) return;
    const t = setInterval(recargar, 10000);
    return () => clearInterval(t);
  }, [enMarcha, abierta, recargar]);

  if (cargando && !datos) return <Cargando texto="Leyendo el repositorio…" />;
  if (error && !datos) return <FalloCarga error={error} reintentar={recargar} />;
  if (!datos) return null;
  const r = datos.repo;

  const enviar = async (texto: string, directo: boolean, fotos: Foto[]) => {
    const confirmar = await pedirPermiso("enviar una petición al agente");
    if (confirmar === null) return false;
    try {
      const x = await llamar<{ numero: number }>(`/api/repos/${encodeURIComponent(r.nombre)}/tareas`, "POST", { texto, directo, confirmar, fotos });
      avisar("Enviado. El agente se pone a trabajar (tarda unos minutos).");
      setPedir(false);
      recargar();
      setAbierta(x.numero);
      return true;
    } catch (e) {
      avisar((e as Error).message, "error");
      return false;
    }
  };

  return (
    <div>
      <Link href="/repos" className="mb-2 inline-block text-xs text-txt-3 hover:text-txt">← Repositorios</Link>
      <Titulo
        titulo={(prod ? "🔒 " : "") + r.nombre}
        sub={r.nota || r.descripcion || undefined}
        extra={
          <>
            {r.web && <a href={r.web} target="_blank" rel="noopener noreferrer"><Boton>Abrir app ↗</Boton></a>}
            <a href={r.url} target="_blank" rel="noopener noreferrer"><Boton tipo="fantasma">GitHub ↗</Boton></a>
          </>
        }
      />

      {prod && (
        <div className="mb-4 rounded-2xl border border-aviso/50 bg-aviso/10 p-3 text-sm text-aviso-txt">
          🔒 Cliente en producción: aquí solo se consulta. Pedirle algo al agente, aceptar o descartar cambios te pedirá permiso cada vez, y nunca se aplica nada solo.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="grid gap-4 content-start">
          <Tarjeta titulo="Pedir un cambio" sub={prod ? "Cambios mínimos, tests obligatorios y siempre con tu OK" : "Escribe, dicta o adjunta fotos y archivos (📎). El agente prepara los cambios y te los enseña antes de aplicarlos."}>
            {prod && !pedir ? (
              <Boton onClick={() => setPedir(true)} disabled={r.archivado}>✋ Quiero pedirle algo</Boton>
            ) : (
              <Dictado
                voz={datos.voz}
                permitirDirecto={!prod}
                onEnviar={enviar}
                desactivado={r.archivado ? "Repositorio archivado: desarchívalo abajo para pedirle cambios." : undefined}
              />
            )}
          </Tarjeta>

          <Tarjeta titulo="Tareas del agente" extra={<Boton pequeno tipo="fantasma" onClick={recargar}>↻</Boton>}>
            {datos.tareas.length ? (
              <ul className="grid gap-1.5">
                {datos.tareas.map((t) => (
                  <li key={t.numero}>
                    <button onClick={() => setAbierta(t.numero)} className={`pulsable flex w-full items-center gap-3 rounded-xl border border-borde p-3 text-left hover:bg-card-2 ${t.abierta ? "" : "opacity-70"}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{t.titulo}</span>
                        <span className="block text-[11px] text-txt-3">#{t.numero} · {haceCuanto(t.actualizada)}</span>
                      </span>
                      <Pastilla estado={t.estado} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <Vacio>Aún no le has pedido nada en este repositorio.</Vacio>
            )}
          </Tarjeta>
        </div>

        <div className="grid gap-4 content-start">
          <Tarjeta titulo="Cómo va">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-txt-3">Publicación</dt>
              <dd>{datos.despliegue ? <>{DESPLIEGUE[datos.despliegue.estado] || datos.despliegue.estado} <span className="text-txt-3">· {haceCuanto(datos.despliegue.fecha)}</span></> : <span className="text-txt-3">Sin despliegues conocidos</span>}</dd>
              <dt className="text-txt-3">Último cambio</dt>
              <dd>{haceCuanto(r.actualizado) || "—"}</dd>
              <dt className="text-txt-3">Rama</dt>
              <dd className="font-mono text-xs">{r.rama}</dd>
              <dt className="text-txt-3">Tipo</dt>
              <dd>{r.privado ? "Privado" : "Público"}{r.lenguaje ? ` · ${r.lenguaje}` : ""}{r.archivado ? " · archivado" : ""}</dd>
            </dl>
          </Tarjeta>

          <Tarjeta titulo="Actividad reciente">
            {datos.actividad.length ? (
              <ul className="grid gap-2">
                {datos.actividad.map((c) => (
                  <li key={c.sha} className="text-sm">
                    <a href={c.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 hover:text-acento">{c.mensaje}</a>
                    <span className="text-[11px] text-txt-3">{c.autor} · {haceCuanto(c.fecha)} · <span className="font-mono">{c.sha}</span></span>
                  </li>
                ))}
              </ul>
            ) : <Vacio>Sin commits.</Vacio>}
          </Tarjeta>

          {datos.prsAbiertos.some((p) => !p.delAgente) && (
            <Tarjeta titulo="Otros cambios pendientes (PR)" sub="Abiertos fuera del agente: se revisan en GitHub">
              <ul className="grid gap-1.5 text-sm">
                {datos.prsAbiertos.filter((p) => !p.delAgente).map((p) => (
                  <li key={p.numero}><a href={p.url} target="_blank" rel="noopener noreferrer" className="hover:text-acento">#{p.numero} {p.titulo}</a> <span className="text-[11px] text-txt-3">· {p.autor} · {haceCuanto(p.fecha)}</span></li>
                ))}
              </ul>
            </Tarjeta>
          )}

          {!prod && <ZonaPeligrosa nombre={r.nombre} archivado={r.archivado} hecho={recargar} borrado={() => router.push("/repos")} />}
        </div>
      </div>

      {abierta !== null && (
        <Tarea repo={r.nombre} numero={abierta} voz={datos.voz} prod={!!prod} pedirPermiso={pedirPermiso} cerrar={() => { setAbierta(null); recargar(); }} />
      )}
      {modalPermiso}
    </div>
  );
}

/** Pinta enlaces y **negritas** del texto del agente sin meter HTML. */
function TextoAgente({ texto }: { texto: string }) {
  const trozos = texto.split(/(https?:\/\/[^\s)]+|\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
      {trozos.map((t, i): ReactNode =>
        /^https?:\/\//.test(t) ? <a key={i} href={t} target="_blank" rel="noopener noreferrer" className="text-acento underline">{t}</a>
        : /^\*\*.+\*\*$/.test(t) ? <b key={i}>{t.slice(2, -2)}</b>
        : /^`.+`$/.test(t) ? <code key={i} className="rounded bg-card px-1 text-[12px]">{t.slice(1, -1)}</code>
        : <Fragment key={i}>{t}</Fragment>,
      )}
    </p>
  );
}

interface TareaDatos {
  produccion: boolean; nombre: string; numero: number; titulo: string; url: string; abierta: boolean; estado: Estado; mensajes: Mensaje[];
  run: { estado: string; resultado: string | null; url?: string } | null;
  pr: { numero: number; url: string; abierto: boolean; fusionado: boolean; cambios: { archivo: string; estado: string; mas: number; menos: number }[]; comprobaciones: { lista: { nombre: string; estado: string }[]; fallan: number; pendientes: number } | null } | null;
}

function Tarea({ repo, numero, voz, prod, pedirPermiso, cerrar }: { repo: string; numero: number; voz: boolean; prod: boolean; pedirPermiso: (q: string) => Promise<string | null>; cerrar: () => void }) {
  const base = `/api/repos/${encodeURIComponent(repo)}/tareas/${numero}`;
  const { datos, error, recargar } = useApi<TareaDatos>(base);
  const [ocupado, setOcupado] = useState("");
  const vivo = datos && (datos.estado === "trabajando" || datos.estado === "en-cola" || (datos.pr?.comprobaciones?.pendientes ?? 0) > 0);
  useEffect(() => {
    if (!vivo) return;
    const t = setInterval(recargar, 8000);
    return () => clearInterval(t);
  }, [vivo, recargar]);

  const accion = async (que: string, permisoPara: string, fn: (confirmar: string) => Promise<{ mensaje?: string }>) => {
    const confirmar = await pedirPermiso(permisoPara);
    if (confirmar === null) return false;
    setOcupado(que);
    try {
      const r = await fn(confirmar);
      if (r.mensaje) avisar(r.mensaje);
      recargar();
      return true;
    } catch (e) {
      avisar((e as Error).message, "error");
      return false;
    } finally {
      setOcupado("");
    }
  };
  const decidir = (a: "aceptar" | "descartar") =>
    accion(a, a === "aceptar" ? "ACEPTAR y aplicar estos cambios" : "descartar estos cambios", (confirmar) =>
      llamar(`/api/repos/${encodeURIComponent(repo)}/pr/${datos!.pr!.numero}`, "POST", { accion: a, confirmar }));
  const seguir = (texto: string, directo: boolean, fotos: Foto[]) =>
    accion("seguir", "enviar otra instrucción al agente", (confirmar) => llamar(base, "POST", { texto, directo, confirmar, fotos }).then(() => ({ mensaje: "Enviado. El agente sigue con esta tarea." })));
  const cerrarTarea = () => accion("cerrar", "cerrar la tarea", (confirmar) => llamar(base, "PATCH", { cerrar: true, confirmar }).then(() => ({ mensaje: "Tarea cerrada" })));

  const pr = datos?.pr;
  return (
    <Modal abierto cerrar={cerrar} titulo={datos ? `#${numero} · ${datos.titulo}` : `Tarea #${numero}`} ancho="max-w-3xl">
      {!datos ? (error ? <p className="text-sm text-alerta-txt">{error}</p> : <p className="text-sm text-txt-3 animate-pulse">Cargando…</p>) : (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-txt-3">
            <Pastilla estado={datos.estado} />
            {datos.estado === "en-cola" && <span>GitHub está arrancando al agente…</span>}
            {datos.estado === "trabajando" && <span>Suele tardar entre 2 y 10 minutos. Puedes cerrar esto: sigue trabajando.</span>}
            {datos.run?.url && <a href={datos.run.url} target="_blank" rel="noopener noreferrer" className="underline">ver ejecución</a>}
            <a href={datos.url} target="_blank" rel="noopener noreferrer" className="ml-auto underline">en GitHub ↗</a>
          </div>

          <div className="grid gap-2.5">
            {datos.mensajes.map((m, i) => (
              <div key={i} className={`flex ${m.de === "yo" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[92%] rounded-2xl px-4 py-2.5 ${m.de === "yo" ? "bg-acento text-white rounded-br-md" : "bg-card-2 rounded-bl-md"}`}>
                  {m.de === "yo" ? <p className="whitespace-pre-wrap text-sm">{m.texto}</p> : <TextoAgente texto={m.texto} />}
                  {m.fotos.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.fotos.map((f) => {
                        const url = `/api/repos/${encodeURIComponent(repo)}/foto?ruta=${encodeURIComponent(f)}`;
                        return esImagen(f) ? (
                          <a key={f} href={url} target="_blank" rel="noopener noreferrer">
                            {/* eslint-disable-next-line @next/next/no-img-element -- la sirve nuestra API con el token (repos privados) */}
                            <img src={url} alt={nombreAdjunto(f)} loading="lazy" className="h-24 w-24 rounded-lg border border-white/30 bg-white/80 object-contain" />
                          </a>
                        ) : (
                          <a key={f} href={url} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-white/30 px-2.5 py-1.5 text-xs underline">📄 {nombreAdjunto(f)}</a>
                        );
                      })}
                    </div>
                  )}
                  <div className={`mt-1 text-right text-[10px] ${m.de === "yo" ? "text-white/70" : "text-txt-3"}`}>{haceCuanto(m.fecha)}</div>
                </div>
              </div>
            ))}
          </div>

          {pr && (
            <div className={`rounded-2xl border p-4 ${pr.abierto ? "border-acento/40" : "border-borde"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold">
                  {pr.fusionado ? "✅ Cambios aplicados" : pr.abierto ? "📦 Cambios listos para revisar" : "Cambios descartados"}
                  <span className="ml-2 text-xs font-normal text-txt-3">{pr.cambios.length} archivo{pr.cambios.length === 1 ? "" : "s"}</span>
                </div>
                <a href={pr.url + "/files"} target="_blank" rel="noopener noreferrer" className="text-xs underline text-txt-2">Ver el detalle ↗</a>
              </div>
              <ul className="mt-2 grid gap-0.5 max-h-40 overflow-y-auto scroll-fino font-mono text-[11px]">
                {pr.cambios.map((c) => (
                  <li key={c.archivo} className="flex gap-2">
                    <span className="text-bien-txt">+{c.mas}</span><span className="text-alerta-txt">−{c.menos}</span>
                    <span className="truncate text-txt-2">{c.estado === "added" ? "🆕 " : c.estado === "removed" ? "🗑 " : ""}{c.archivo}</span>
                  </li>
                ))}
              </ul>
              {pr.comprobaciones && pr.comprobaciones.lista.length > 0 && (
                <p className={`mt-2 text-xs ${pr.comprobaciones.fallan ? "text-alerta-txt" : pr.comprobaciones.pendientes ? "text-txt-3" : "text-bien-txt"}`}>
                  {pr.comprobaciones.fallan ? `⛔ Fallan ${pr.comprobaciones.fallan} comprobación(es): ${pr.comprobaciones.lista.filter((c) => c.estado === "fallo").map((c) => c.nombre).join(", ")}`
                    : pr.comprobaciones.pendientes ? `⏳ ${pr.comprobaciones.pendientes} comprobación(es) en marcha…` : `✅ Pasan todas las comprobaciones (${pr.comprobaciones.lista.length})`}
                </p>
              )}
              {pr.abierto && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Boton tipo="primario" onClick={() => decidir("aceptar")} disabled={!!ocupado || datos.estado === "trabajando"}>{ocupado === "aceptar" ? "Aplicando…" : prod ? "🔒 Acepto, aplícalo" : "✓ Acepto, aplícalo"}</Boton>
                  <Boton tipo="peligro" onClick={() => decidir("descartar")} disabled={!!ocupado}>Descartar</Boton>
                </div>
              )}
              {pr.fusionado && <p className="mt-2 text-xs text-txt-3">Si el proyecto está en Vercel, la versión nueva sale sola en 1–2 minutos: «Cómo va → Publicación».</p>}
            </div>
          )}

          <div className="border-t border-borde pt-3">
            <Dictado
              voz={voz}
              permitirDirecto={!prod}
              onEnviar={seguir}
              placeholder={pr?.abierto ? "¿Algo que corregir? Dile qué cambiar…" : "Pídele algo más en esta tarea…"}
              textoBoton="Enviar"
              desactivado={datos.estado === "trabajando" || datos.estado === "en-cola" ? "Espera a que termine para mandarle otra cosa." : undefined}
            />
            {datos.abierta && !pr?.abierto && (
              <div className="mt-2 text-right">
                <Boton pequeno tipo="fantasma" onClick={cerrarTarea} disabled={!!ocupado}>Cerrar tarea</Boton>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function ZonaPeligrosa({ nombre, archivado, hecho, borrado }: { nombre: string; archivado: boolean; hecho: () => void; borrado: () => void }) {
  const [borrar, setBorrar] = useState(false);
  const [escrito, setEscrito] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const archivar = async () => {
    setOcupado(true);
    try {
      await llamar(`/api/repos/${encodeURIComponent(nombre)}`, "PATCH", { archivar: !archivado });
      avisar(archivado ? "Desarchivado" : "Archivado: queda en solo lectura (se puede deshacer)");
      hecho();
    } catch (e) {
      avisar((e as Error).message, "error");
    } finally {
      setOcupado(false);
    }
  };
  const eliminar = async () => {
    setOcupado(true);
    try {
      await llamar(`/api/repos/${encodeURIComponent(nombre)}`, "DELETE", { confirmar: escrito.trim() });
      avisar(`${nombre} borrado de GitHub`);
      borrado();
    } catch (e) {
      avisar((e as Error).message, "error");
    } finally {
      setOcupado(false);
    }
  };
  return (
    <Tarjeta titulo="Limpieza" sub="Archivar lo oculta y lo deja en solo lectura; se puede deshacer. Borrar NO.">
      <div className="flex flex-wrap gap-2">
        <Boton onClick={archivar} disabled={ocupado}>{archivado ? "Desarchivar" : "Archivar"}</Boton>
        <Boton tipo="peligro" onClick={() => setBorrar(true)} disabled={ocupado}>Borrar…</Boton>
      </div>
      <Modal abierto={borrar} cerrar={() => setBorrar(false)} titulo="Borrar repositorio" ancho="max-w-md">
        <p className="text-sm text-txt-2">Se borra <b className="text-txt">{nombre}</b> de GitHub con todo su código e historial. <b className="text-alerta-txt">No se puede deshacer.</b> Si solo quieres quitarlo de en medio, mejor archívalo.</p>
        <input className={inputCls + " mt-3"} placeholder={`Escribe ${nombre}`} value={escrito} onChange={(e) => setEscrito(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <div className="mt-3 flex justify-end gap-2">
          <Boton tipo="fantasma" onClick={() => setBorrar(false)}>Cancelar</Boton>
          <Boton tipo="peligro" onClick={eliminar} disabled={ocupado || escrito.trim() !== nombre}>Borrar para siempre</Boton>
        </div>
      </Modal>
    </Tarjeta>
  );
}
