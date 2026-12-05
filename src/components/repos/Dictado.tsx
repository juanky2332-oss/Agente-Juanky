"use client";
import { useEffect, useRef, useState } from "react";
import { Boton, avisar, inputCls } from "@/components/ui";

// Cuadro para pedirle cosas al agente: escribir o hablar.
//   - Con OPENAI_API_KEY en el servidor (voz=true): graba una nota de voz y la pasa a texto.
//   - Sin ella: usa el dictado del navegador si existe (Chrome Android, Safari).
//   - Y siempre queda el micrófono del teclado del móvil.
// El texto dictado se puede corregir antes de enviar.

type Reconocedor = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start: () => void; stop: () => void;
};
const reconocedor = (): (new () => Reconocedor) | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Reconocedor; webkitSpeechRecognition?: new () => Reconocedor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
};

export default function Dictado({
  voz, onEnviar, permitirDirecto, placeholder = "¿Qué quieres que haga? Escríbelo o pulsa 🎙 y habla…", textoBoton = "Enviar al agente", desactivado,
}: {
  voz: boolean; onEnviar: (texto: string, directo: boolean) => Promise<boolean>; permitirDirecto: boolean; placeholder?: string; textoBoton?: string; desactivado?: string;
}) {
  const [texto, setTexto] = useState("");
  const [directo, setDirecto] = useState(false);
  const [estado, setEstado] = useState<"" | "grabando" | "dictando" | "transcribiendo" | "enviando">("");
  const [segundos, setSegundos] = useState(0);
  const grabador = useRef<MediaRecorder | null>(null);
  const dictado = useRef<Reconocedor | null>(null);
  const base = useRef("");

  useEffect(() => {
    if (estado !== "grabando") return;
    const t = setInterval(() => setSegundos((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [estado]);
  // Máximo 3 minutos por nota.
  useEffect(() => {
    if (estado === "grabando" && segundos >= 180) grabador.current?.stop();
  }, [estado, segundos]);

  const anadir = (t: string) => setTexto((x) => (x.trim() ? x.trimEnd() + " " : "") + t.trim());

  const grabarNota = async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return avisar("No tengo permiso para el micrófono. Actívalo en los ajustes del navegador.", "error");
    }
    const tipo = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
    const rec = new MediaRecorder(stream, tipo ? { mimeType: tipo } : undefined);
    const trozos: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && trozos.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      setEstado("transcribiendo");
      try {
        const fd = new FormData();
        fd.append("audio", new Blob(trozos, { type: rec.mimeType || "audio/webm" }));
        const r = await fetch("/api/repos/voz", { method: "POST", body: fd });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || "Error " + r.status);
        if (j.texto) anadir(j.texto);
        else avisar("No he entendido nada en el audio", "error");
      } catch (e) {
        avisar((e as Error).message, "error");
      } finally {
        setEstado("");
      }
    };
    grabador.current = rec;
    setSegundos(0);
    rec.start();
    setEstado("grabando");
  };

  const dictar = (SR: new () => Reconocedor) => {
    const r = new SR();
    r.lang = "es-ES";
    r.continuous = true;
    r.interimResults = true;
    base.current = texto.trim() ? texto.trimEnd() + " " : "";
    r.onresult = (e) => {
      let fin = "", provisional = "";
      for (let i = 0; i < e.results.length; i++) {
        if (e.results[i].isFinal) fin += e.results[i][0].transcript;
        else provisional += e.results[i][0].transcript;
      }
      setTexto(base.current + fin + provisional);
    };
    r.onerror = (e) => e.error !== "no-speech" && e.error !== "aborted" && avisar("El dictado ha fallado: " + e.error, "error");
    r.onend = () => setEstado("");
    dictado.current = r;
    r.start();
    setEstado("dictando");
  };

  const microfono = () => {
    if (estado === "grabando") return grabador.current?.stop();
    if (estado === "dictando") return dictado.current?.stop();
    if (voz && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices) return void grabarNota();
    const SR = reconocedor();
    if (SR) return dictar(SR);
    avisar("Este navegador no deja dictar aquí: usa el micrófono del teclado del móvil.", "error");
  };

  const enviar = async () => {
    const t = texto.trim();
    if (!t || estado) return;
    setEstado("enviando");
    try {
      if (await onEnviar(t, permitirDirecto && directo)) {
        setTexto("");
        setDirecto(false);
      }
    } finally {
      setEstado("");
    }
  };

  if (desactivado) return <p className="rounded-xl border border-dashed border-borde p-4 text-sm text-txt-3">{desactivado}</p>;

  const ocupadoMic = estado === "transcribiendo" || estado === "enviando";
  return (
    <div className="grid gap-2">
      <textarea
        rows={4}
        className={inputCls + " resize-y min-h-[96px]"}
        placeholder={placeholder}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        disabled={estado === "enviando"}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={microfono}
          disabled={ocupadoMic}
          aria-label={estado === "grabando" || estado === "dictando" ? "Parar" : "Hablar"}
          className={`pulsable grid h-11 w-11 place-items-center rounded-full border text-lg ${estado === "grabando" || estado === "dictando" ? "border-alerta bg-alerta/15 animate-pulse" : "border-borde bg-card-2"} disabled:opacity-50`}
        >
          {estado === "grabando" || estado === "dictando" ? "■" : "🎙"}
        </button>
        <span className="text-xs text-txt-3 min-w-0">
          {estado === "grabando" ? `Grabando ${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, "0")} · pulsa ■ para terminar`
            : estado === "dictando" ? "Te escucho… pulsa ■ al acabar"
            : estado === "transcribiendo" ? "Pasando el audio a texto…"
            : "Puedes corregir el texto antes de enviarlo"}
        </span>
        <div className="ml-auto flex items-center gap-3">
          {permitirDirecto && (
            <label className="flex items-center gap-1.5 text-xs text-txt-2" title="Si lo marcas, cuando termine fusiona los cambios sin esperar a tu OK">
              <input type="checkbox" checked={directo} onChange={(e) => setDirecto(e.target.checked)} className="accent-[var(--acento)]" />
              Aplicar sin preguntarme
            </label>
          )}
          <Boton tipo="primario" onClick={enviar} disabled={!texto.trim() || !!estado}>
            {estado === "enviando" ? "Enviando…" : textoBoton}
          </Boton>
        </div>
      </div>
    </div>
  );
}
