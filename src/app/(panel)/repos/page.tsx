"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useApi, Tarjeta, Boton, Cargando, FalloCarga, Titulo, Vacio, Modal, Chip, llamar, avisar, inputCls } from "@/components/ui";
import { NIVELES, haceCuanto, type Nivel } from "@/lib/agente";
import { normaliza } from "@/lib/parse";

interface Elegido {
  nombre: string; nivel: Nivel; nota: string; existe: boolean; privado: boolean; archivado: boolean;
  descripcion: string; web: string; actualizado: string | null; lenguaje: string; tareasAbiertas: number;
}
interface DeGitHub { nombre: string; privado: boolean; archivado: boolean; descripcion: string; actualizado: string | null; dormido: boolean; elegido: boolean }
interface Datos { listo: boolean; voz: boolean; dueno?: string; elegidos: Elegido[]; todos: DeGitHub[] }

export default function Repos() {
  const { datos, error, cargando, recargar } = useApi<Datos>("/api/repos");
  const [anadir, setAnadir] = useState(false);
  const [editar, setEditar] = useState<Elegido | null>(null);

  if (cargando && !datos) return <Cargando texto="Leyendo tus repositorios de GitHub…" />;
  if (error && !datos) return <FalloCarga error={error} reintentar={recargar} />;
  if (!datos) return null;
  if (!datos.listo) return <ComoConfigurar />;

  const propios = datos.elegidos.filter((r) => r.nivel === "normal");
  const clientes = datos.elegidos.filter((r) => r.nivel === "produccion");

  return (
    <div>
      <Titulo
        titulo="Repositorios"
        sub="Tus proyectos de GitHub. Entra en uno y pídele cambios al agente, escribiendo o por voz."
        extra={<Boton tipo="primario" onClick={() => setAnadir(true)}>＋ Añadir</Boton>}
      />

      <h2 className="mb-2 font-mono text-[11px] uppercase tracking-[0.12em] text-txt-3">Mis proyectos · {propios.length}</h2>
      {propios.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{propios.map((r) => <FichaRepo key={r.nombre} r={r} editar={() => setEditar(r)} />)}</div>
      ) : (
        <Vacio>No tienes proyectos en la lista. Pulsa «＋ Añadir».</Vacio>
      )}

      <div className="mt-8 mb-2 flex items-baseline gap-2">
        <h2 className="font-mono text-[11px] uppercase tracking-[0.12em] text-aviso-txt">🔒 Clientes en producción · {clientes.length}</h2>
        <span className="text-[11px] text-txt-3">solo consulta · cualquier acción pide permiso</span>
      </div>
      {clientes.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{clientes.map((r) => <FichaRepo key={r.nombre} r={r} editar={() => setEditar(r)} />)}</div>
      ) : (
        <Vacio>Ningún repositorio marcado como producción.</Vacio>
      )}

      {anadir && <Anadir cerrar={() => setAnadir(false)} hecho={recargar} />}
      {editar && <Editar r={editar} cerrar={() => setEditar(null)} hecho={recargar} />}
    </div>
  );
}

function FichaRepo({ r, editar }: { r: Elegido; editar: () => void }) {
  const prod = r.nivel === "produccion";
  return (
    <div className={`panel aparecer relative rounded-2xl border p-4 ${prod ? "border-aviso/50" : "border-borde"} ${r.archivado ? "opacity-60" : ""}`}>
      <Link href={`/repos/${encodeURIComponent(r.nombre)}`} className="block pr-8">
        <div className="flex items-center gap-2 min-w-0">
          {prod && <span aria-hidden>🔒</span>}
          <span className="truncate font-display font-semibold text-txt">{r.nombre}</span>
        </div>
        <p className="mt-1 line-clamp-2 min-h-[2.5em] text-xs text-txt-3">{r.nota || r.descripcion || (r.existe ? "Sin descripción" : "⚠️ Ya no existe en GitHub")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-txt-3">
          <span>{r.privado ? "Privado" : "Público"}</span>
          {r.lenguaje && <span>{r.lenguaje}</span>}
          {r.actualizado && <span>{haceCuanto(r.actualizado)}</span>}
          {r.archivado && <span className="text-aviso-txt">Archivado</span>}
          {r.tareasAbiertas > 0 && <span className="rounded-full bg-acento-suave px-2 py-0.5 font-semibold text-acento">{r.tareasAbiertas} tarea{r.tareasAbiertas > 1 ? "s" : ""}</span>}
        </div>
      </Link>
      <button onClick={editar} className="absolute right-2 top-2 rounded-lg px-2 py-1 text-txt-3 hover:bg-card-2" aria-label={`Ajustes de ${r.nombre}`}>⋯</button>
    </div>
  );
}

function Anadir({ cerrar, hecho }: { cerrar: () => void; hecho: () => void }) {
  const { datos, error, cargando, recargar } = useApi<Datos>("/api/repos?todos=1");
  const [q, setQ] = useState("");
  const [nivel, setNivel] = useState<Nivel>("normal");
  const [ocupado, setOcupado] = useState("");
  const lista = useMemo(() => {
    const n = normaliza(q);
    return (datos?.todos || []).filter((r) => !r.elegido && (!n || normaliza(r.nombre + " " + r.descripcion).includes(n)));
  }, [datos, q]);

  const elegir = async (nombre: string) => {
    setOcupado(nombre);
    try {
      await llamar("/api/repos", "PUT", { repo: nombre, nivel });
      avisar(`${nombre} añadido${nivel === "produccion" ? " como producción" : ""}`);
      hecho();
      recargar();
    } catch (e) {
      avisar((e as Error).message, "error");
    } finally {
      setOcupado("");
    }
  };

  return (
    <Modal abierto cerrar={cerrar} titulo="Añadir repositorio a la app">
      <div className="grid gap-3">
        <input className={inputCls} placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div className="flex flex-wrap items-center gap-2 text-xs text-txt-3">
          Añadir como:
          {(Object.keys(NIVELES) as Nivel[]).map((n) => <Chip key={n} activo={nivel === n} onClick={() => setNivel(n)}>{NIVELES[n].txt}</Chip>)}
        </div>
        <p className="text-[11px] text-txt-3">{NIVELES[nivel].ayuda}</p>
        {cargando && !datos ? <p className="text-sm text-txt-3">Cargando…</p> : error ? <p className="text-sm text-alerta-txt">{error}</p> : (
          <ul className="grid gap-1.5 max-h-[50vh] overflow-y-auto scroll-fino">
            {lista.map((r) => (
              <li key={r.nombre} className="flex items-center gap-3 rounded-xl border border-borde p-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{r.nombre}</div>
                  <div className="truncate text-[11px] text-txt-3">
                    {r.privado ? "Privado" : "Público"} · {haceCuanto(r.actualizado)}{r.archivado ? " · archivado" : ""}{r.dormido ? " · 💤 más de 6 meses sin tocar" : ""}
                  </div>
                </div>
                <Boton pequeno onClick={() => elegir(r.nombre)} disabled={!!ocupado}>{ocupado === r.nombre ? "…" : "Añadir"}</Boton>
              </li>
            ))}
            {!lista.length && <Vacio>No hay más repositorios.</Vacio>}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function Editar({ r, cerrar, hecho }: { r: Elegido; cerrar: () => void; hecho: () => void }) {
  const [nivel, setNivel] = useState<Nivel>(r.nivel);
  const [nota, setNota] = useState(r.nota);
  const [confirmar, setConfirmar] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const bajaGuardia = r.nivel === "produccion";
  const confirmado = !bajaGuardia || confirmar.trim().toLowerCase() === r.nombre.toLowerCase();

  const guardar = async (quitar = false) => {
    setOcupado(true);
    try {
      await llamar("/api/repos", "PUT", { repo: r.nombre, nivel, nota, quitar, confirmar });
      avisar(quitar ? `${r.nombre} quitado de la app (sigue en GitHub)` : "Guardado");
      hecho();
      cerrar();
    } catch (e) {
      avisar((e as Error).message, "error");
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Modal abierto cerrar={cerrar} titulo={r.nombre} ancho="max-w-md">
      <div className="grid gap-3">
        <div className="flex flex-wrap gap-2">
          {(Object.keys(NIVELES) as Nivel[]).map((n) => <Chip key={n} activo={nivel === n} onClick={() => setNivel(n)}>{NIVELES[n].txt}</Chip>)}
        </div>
        <p className="text-[11px] text-txt-3">{NIVELES[nivel].ayuda}</p>
        <label className="grid gap-1 text-xs text-txt-2">Nota (p. ej. de qué cliente es)
          <input className={inputCls} value={nota} onChange={(e) => setNota(e.target.value)} maxLength={200} />
        </label>
        {bajaGuardia && (
          <label className="grid gap-1 text-xs text-aviso-txt">🔒 Es de producción: para pasarlo a «Normal» o quitarlo, escribe «{r.nombre}»
            <input className={inputCls} value={confirmar} onChange={(e) => setConfirmar(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          </label>
        )}
        <div className="flex flex-wrap justify-between gap-2 pt-1">
          <Boton tipo="fantasma" onClick={() => guardar(true)} disabled={ocupado || !confirmado}>Quitar de la app</Boton>
          <Boton tipo="primario" onClick={() => guardar(false)} disabled={ocupado || (nivel === "normal" && !confirmado)}>Guardar</Boton>
        </div>
      </div>
    </Modal>
  );
}

function ComoConfigurar() {
  return (
    <div>
      <Titulo titulo="Repositorios" sub="Falta conectar la app con GitHub." />
      <Tarjeta titulo="Cómo configurarlo (una sola vez)">
        <ol className="grid list-decimal gap-2 pl-5 text-sm text-txt-2">
          <li>En GitHub → Settings → Developer settings → <b>Fine-grained tokens</b>, crea un token con acceso a <b>todos tus repositorios</b> y estos permisos: Contents, Pull requests, Issues, Actions, Variables y Administration (todos en lectura y escritura; Administration solo hace falta para archivar o borrar).</li>
          <li>En Vercel → este proyecto → Settings → Environment Variables, añade <code>GITHUB_TOKEN</code> con ese token. Opcional: <code>OPENAI_API_KEY</code> para pasar notas de voz a texto.</li>
          <li>En GitHub → Agente-Juanky → Settings → Secrets and variables → Actions, crea los secretos <code>AGENTE_GH_TOKEN</code> (el mismo token) y <code>CLAUDE_CODE_OAUTH_TOKEN</code> (en tu ordenador: <code>claude setup-token</code>).</li>
          <li>Vuelve a desplegar y recarga esta pantalla.</li>
        </ol>
      </Tarjeta>
    </div>
  );
}
