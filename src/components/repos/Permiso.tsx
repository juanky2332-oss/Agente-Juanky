"use client";
import { useCallback, useRef, useState } from "react";
import { Boton, Modal, inputCls } from "@/components/ui";

// Permiso para tocar un repositorio de producción (cliente): CADA acción lo pide de nuevo.
// Devuelve lo que has escrito (el servidor vuelve a comprobarlo) o null si cancelas.
// En repositorios normales no pregunta nada.
export function usePermiso(nombre: string, produccion: boolean) {
  const [accion, setAccion] = useState<string | null>(null);
  const [escrito, setEscrito] = useState("");
  const resolver = useRef<((v: string | null) => void) | null>(null);

  const pedirPermiso = useCallback(
    (que: string): Promise<string | null> => {
      if (!produccion) return Promise.resolve("");
      setEscrito("");
      setAccion(que);
      return new Promise((ok) => (resolver.current = ok));
    },
    [produccion],
  );

  const terminar = (v: string | null) => {
    resolver.current?.(v);
    resolver.current = null;
    setAccion(null);
  };
  const vale = escrito.trim().toLowerCase() === nombre.toLowerCase();

  const modalPermiso = (
    <Modal abierto={accion !== null} cerrar={() => terminar(null)} titulo="🔒 Permiso necesario" ancho="max-w-md">
      <p className="text-sm text-txt-2">
        <b className="text-txt">{nombre}</b> es de un cliente y está en producción. Vas a: <b className="text-txt">{accion}</b>.
      </p>
      <p className="mt-2 text-sm text-txt-2">Para dar permiso, escribe el nombre del repositorio:</p>
      <form onSubmit={(e) => (e.preventDefault(), vale && terminar(escrito.trim()))} className="mt-3 grid gap-3">
        <input autoFocus className={inputCls} value={escrito} onChange={(e) => setEscrito(e.target.value)} placeholder={nombre} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <div className="flex justify-end gap-2">
          <Boton tipo="fantasma" onClick={() => terminar(null)}>Cancelar</Boton>
          <Boton tipo="peligro" type="submit" disabled={!vale}>Doy permiso</Boton>
        </div>
      </form>
    </Modal>
  );
  return { pedirPermiso, modalPermiso };
}
