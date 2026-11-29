"use client";
// Historial de cambios de tus ingresos (qué, cuándo y desde dónde) y «deshacer lo último».
import { useEffect, useRef, useState } from "react";
import { useApi, Tarjeta, Boton, Modal, Vacio, llamar, avisar } from "../ui";

interface Accion { grupo: string; fecha: string; origen: string; lineas: string[]; deshecho: string; deshacible: boolean }
interface Plan { grupo: string; fecha: string; origen: string; lineas: string[]; conflictos: string[] }

const ICONO: [RegExp, string][] = [[/^telegram/i, "💬"], [/^app/i, "🖥️"], [/^hoja/i, "📄"], [/^autom/i, "⚙️"], [/^deshacer/i, "↩️"]];
const icono = (o: string) => ICONO.find(([r]) => r.test(o))?.[1] || "•";

export default function Historial({ marca, alDeshacer }: { marca: unknown; alDeshacer: () => void }) {
  const { datos, error, cargando, recargar } = useApi<{ acciones: Accion[] }>("/api/ingresos/historial");
  const [verTodo, setVerTodo] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  // Cuando cambian los ingresos (has guardado algo), el historial se pone al día.
  const primera = useRef(true);
  useEffect(() => {
    if (primera.current) return void (primera.current = false);
    recargar();
  }, [marca, recargar]);

  const preparar = async (grupo: string) => {
    setTrabajando(true);
    try {
      setPlan(await llamar<Plan>(`/api/ingresos/historial?ver=${encodeURIComponent(grupo)}`, "GET"));
    } catch (e) {
      avisar((e as Error).message, "error");
    } finally {
      setTrabajando(false);
    }
  };
  const confirmar = async () => {
    if (!plan) return;
    setTrabajando(true);
    try {
      await llamar("/api/ingresos/historial", "POST", { grupo: plan.grupo });
      avisar("Deshecho. Queda apuntado en el historial.");
      setPlan(null);
      alDeshacer();
      recargar();
    } catch (e) {
      avisar((e as Error).message, "error");
    } finally {
      setTrabajando(false);
    }
  };

  const acciones = datos?.acciones || [];
  const visibles = verTodo ? acciones : acciones.slice(0, 6);
  return (
    <Tarjeta
      className="mb-4"
      titulo="🕘 Historial de cambios"
      sub="Cada cambio en tus ingresos: cuándo, desde dónde (app, Telegram, tus hojas o automático) y qué cambió. Lo último se puede deshacer."
      extra={<Boton pequeno tipo="fantasma" onClick={recargar} disabled={cargando}>↻</Boton>}
    >
      {error && !datos ? (
        <p className="text-sm text-alerta-txt">No he podido leer el historial: {error}</p>
      ) : !acciones.length ? (
        <Vacio>{cargando ? "Leyendo el historial…" : "Aún no hay cambios apuntados. A partir de ahora, cada cambio queda aquí."}</Vacio>
      ) : (
        <ol className="grid gap-2">
          {visibles.map((a) => (
            <li key={a.grupo} className={`aparecer rounded-xl border p-3 ${a.deshacible ? "border-acento/40 bg-acento-suave/40" : "border-borde bg-card-2"} ${a.deshecho ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-txt-3">
                  <span className="font-mono">{a.fecha}</span> · <span aria-hidden>{icono(a.origen)}</span> {a.origen}
                  {a.deshecho && <span className="ml-2 rounded bg-card px-1.5 py-0.5 text-[10px] uppercase tracking-wide">deshecho</span>}
                </div>
                {a.deshacible && (
                  <Boton pequeno onClick={() => preparar(a.grupo)} disabled={trabajando} title="Deja tus ingresos como estaban antes de este cambio">↩︎ Deshacer</Boton>
                )}
              </div>
              <ul className="mt-1.5 grid gap-0.5 text-sm">
                {a.lineas.slice(0, 5).map((l, i) => <li key={i} className="break-words">{l}</li>)}
                {a.lineas.length > 5 && <li className="text-xs text-txt-3">…y {a.lineas.length - 5} cambios más</li>}
              </ul>
            </li>
          ))}
        </ol>
      )}
      {acciones.length > 6 && (
        <div className="mt-2"><Boton pequeno tipo="fantasma" onClick={() => setVerTodo(!verTodo)}>{verTodo ? "Ver menos" : `Ver los ${acciones.length}`}</Boton></div>
      )}

      <Modal abierto={!!plan} cerrar={() => setPlan(null)} titulo="↩︎ ¿Deshago este cambio?" ancho="max-w-xl">
        {plan && (
          <div className="grid gap-3">
            <p className="text-xs text-txt-3">{plan.fecha} · {icono(plan.origen)} {plan.origen}</p>
            <ul className="grid gap-1 rounded-xl border border-borde bg-card-2 p-3 text-sm">{plan.lineas.map((l, i) => <li key={i}>{l}</li>)}</ul>
            {plan.conflictos.length ? (
              <div className="rounded-xl border border-alerta/40 p-3 text-sm">
                <p className="font-semibold text-alerta-txt">No se puede deshacer sin pisar cambios posteriores:</p>
                <ul className="mt-1 grid gap-0.5">{plan.conflictos.map((c, i) => <li key={i}>• {c}</li>)}</ul>
                <p className="mt-2 text-xs text-txt-3">No he tocado nada. Si quieres, deshaz primero los cambios más recientes.</p>
              </div>
            ) : (
              <p className="text-sm text-txt-2">Tus ingresos volverán a estar exactamente como antes de este cambio (y tus hojas también). El «deshacer» queda apuntado en el historial.</p>
            )}
            <div className="flex justify-end gap-2">
              <Boton tipo="fantasma" onClick={() => setPlan(null)}>Cancelar</Boton>
              {!plan.conflictos.length && <Boton tipo="primario" onClick={confirmar} disabled={trabajando}>{trabajando ? "Deshaciendo…" : "Sí, deshacer"}</Boton>}
            </div>
          </div>
        )}
      </Modal>
    </Tarjeta>
  );
}
