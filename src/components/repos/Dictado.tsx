"use client";
import { useEffect, useRef, useState } from "react";
import { Boton, avisar, inputCls } from "@/components/ui";
import { EXTENSIONES, MAX_FOTOS } from "@/lib/agente";

export interface Foto {
  datos: string; // data URL (si es imagen, también sirve de miniatura)
  tipo: string;
  nombre: string;
}

const MAX_SIN_TOCAR = 2.5 * 1024 * 1024;
const leer = (f: Blob) =>
  new Promise<string>((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => mal(new Error("No puedo leer ese archivo"));
    r.readAsDataURL(f);
  });

/**
 * Prepara un adjunto. Si cabe, va TAL CUAL (un logo PNG conserva su transparencia y su calidad).
 * Solo las fotos muy grandes se reducen (máx. 1600 px) para que suban con datos móviles.
 */
async function prepararAdjunto(archivo: File): Promise<Foto> {
  const ext = (archivo.name.split(".").pop() || "").toLowerCase();
  const nombre = archivo.name || "archivo";
  if (!(EXTENSIONES as readonly string[]).includes(ext) && !archivo.type.startsWith("image/")) throw new Error(`No admito «${nombre}». Vale: fotos, PDF, texto, CSV o JSON.`);
  if (archivo.size <= MAX_SIN_TOCAR) return { datos: await leer(archivo), tipo: archivo.type, nombre };
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(archivo.type)) throw new Error(`«${nombre}» pesa demasiado (máx. 2,5 MB)`);
  const url = URL.createObjectURL(archivo);
  try {
    const img = await new Promise<HTMLImageElement>((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => mal(new Error("No puedo abrir esa imagen"));
      i.src = url;
    });
    const escala = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * escala);
    c.height = Math.round(img.naturalHeight * escala);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    // PNG sigue siendo PNG (transparencia); el resto, JPEG.
    const png = archivo.type === "image/png";
    const base = nombre.replace(/\.[^.]*$/, "");
    return png
      ? { datos: c.toDataURL("image/png"), tipo: "image/png", nombre: base + ".png" }
      : { datos: c.toDataURL("image/jpeg", 0.85), tipo: "image/jpeg", nombre: base + ".jpg" };
  } finally {
    URL.revokeObjectURL(url);
  }
}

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
  voz, onEnviar, permitirDirecto, placeholder = "¿Qué quieres que haga? Escríbelo, pulsa 🎙 y habla, o adjunta con 📎 una foto o archivo (p. ej. «pon este logo como icono de la app»)…", textoBoton = "Enviar al agente", desactivado,
}: {
  voz: boolean; onEnviar: (texto: string, directo: boolean, fotos: Foto[]) => Promise<boolean>; permitirDirecto: boolean; placeholder?: string; textoBoton?: string; desactivado?: string;
}) {
  const [texto, setTexto] = useState("");
  const [fotos, setFotos] = useState<Foto[]>([]);
  const elegirFotos = useRef<HTMLInputElement>(null);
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

  const anadirFotos = async (lista: FileList | null) => {
    const archivos = Array.from(lista || []);
    if (!archivos.length) return;
    const caben = MAX_FOTOS - fotos.length;
    if (archivos.length > caben) avisar(`Como mucho ${MAX_FOTOS} adjuntos por mensaje`, "error");
    try {
      const nuevas = await Promise.all(archivos.slice(0, Math.max(0, caben)).map(prepararAdjunto));
      setFotos((f) => [...f, ...nuevas].slice(0, MAX_FOTOS));
    } catch (e) {
      avisar((e as Error).message, "error");
    }
  };

  const enviar = async () => {
    const t = texto.trim();
    if (!t || estado) return;
    setEstado("enviando");
    try {
      if (await onEnviar(t, permitirDirecto && directo, fotos)) {
        setTexto("");
        setFotos([]);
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
      {fotos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {fotos.map((f, i) => (
            <div key={i} className="relative">
              {f.datos.startsWith("data:image/") ? (
                // eslint-disable-next-line @next/next/no-img-element -- miniatura local (data URL)
                <img src={f.datos} alt={f.nombre} title={f.nombre} className="h-20 w-20 rounded-lg border border-borde object-cover" />
              ) : (
                <div className="grid h-20 w-28 place-items-center rounded-lg border border-borde bg-card-2 p-1.5 text-center text-[11px] text-txt-2 break-all" title={f.nombre}>📄 {f.nombre}</div>
              )}
              <button type="button" onClick={() => setFotos((x) => x.filter((_, j) => j !== i))} aria-label={`Quitar ${f.nombre}`} className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-black/75 text-xs text-white">✕</button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input ref={elegirFotos} type="file" accept={"image/*," + EXTENSIONES.map((e) => "." + e).join(",")} multiple hidden onChange={(e) => (anadirFotos(e.target.files), (e.target.value = ""))} />
        <button
          type="button"
          onClick={() => elegirFotos.current?.click()}
          disabled={estado === "enviando" || fotos.length >= MAX_FOTOS}
          aria-label="Adjuntar foto o archivo"
          title="Adjuntar foto o archivo (logo, captura, PDF…)"
          className="pulsable grid h-11 w-11 place-items-center rounded-full border border-borde bg-card-2 text-lg disabled:opacity-50"
        >
          📎
        </button>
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
