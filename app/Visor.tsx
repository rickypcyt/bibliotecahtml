"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertDialog, Button, toast } from "@heroui/react";
import {
  docxAHtml,
  guardarTexto,
  depsCambiaron,
  mdAHtml,
  resolverRecursos,
  type Archivo,
} from "./fs";

const Editor = dynamic(() => import("./Editor"), {
  ssr: false,
  loading: () => <div className="p-4 text-muted">Cargando editor…</div>,
});

type Vista = "live" | "vista" | "codigo" | "dividido";

const card = "rounded-2xl border border-border bg-surface";
const MAX_TEXTO = 5 * 1024 * 1024;

export function Visor({
  a,
  oscuro,
  botonTema,
  vistaInicial,
  onVista,
  onCerrar,
  onDividir,
  etiquetaCerrar = "← Volver",
  hermanos,
  onAbrir,
  salirRef,
}: {
  salirRef?: React.RefObject<((fn: () => void) => void) | null>;
  hermanos?: Archivo[];
  onAbrir?: (archivo: string) => void;
  onDividir?: () => void;
  etiquetaCerrar?: string;
  a: Archivo;
  oscuro: boolean;
  botonTema: React.ReactNode;
  vistaInicial?: string | null;
  onVista?: (v: string) => void;
  onCerrar: () => void;
}) {
  const esSvg = a.ext.toLowerCase() === ".svg";
  const editable =
    a.tipo === "html" ||
    a.tipo === "md" ||
    a.tipo === "texto" ||
    esSvg ||
    a.tipo === "otro";
  const conVista =
    a.tipo === "html" || a.tipo === "md" || esSvg;
  const soloVista =
    a.tipo === "pdf" || a.tipo === "docx" || (a.tipo === "img" && !esSvg);

  const [vista, setVista] = useState<Vista>(() => {
    const validas: Vista[] =
      a.tipo === "md"
        ? ["live", "codigo", "dividido", "vista"]
        : conVista
          ? ["vista", "codigo", "dividido"]
          : ["codigo"];
    return validas.includes(vistaInicial as Vista)
      ? (vistaInicial as Vista)
      : validas[0];
  });
  const [texto, setTexto] = useState<string | null>(
    a.tipo === "html" ? (a.html ?? null) : null,
  );
  const [guardado, setGuardado] = useState(
    a.tipo === "html" ? (a.html ?? "") : "",
  );
  const [url, setUrl] = useState<string | null>(null);
  const [docx, setDocx] = useState<string | null>(null);
  const [externo, setExterno] = useState(false);
  const [salida, setSalida] = useState<(() => void) | null>(null);
  const tabActiva = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    tabActiva.current?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [a.path]);
  const tabs = [...(hermanos ?? [])].sort((x, y) =>
    x.archivo.localeCompare(y.archivo, "es", { sensitivity: "base", numeric: true }),
  );
  const [binario, setBinario] = useState(a.tipo === "otro"); // "otro" pide confirmación

  const handleRef = useRef(a.handle);
  handleRef.current = a.handle;
  const mtime = useRef(a.fecha);
  const sucio = texto !== null && texto !== guardado;
  const sucioRef = useRef(false);
  sucioRef.current = sucio;
  const textoRef = useRef<string | null>(null);
  textoRef.current = texto;

  const cargar = useCallback(async () => {
    const f = await handleRef.current.getFile();
    mtime.current = f.lastModified;
    setExterno(false);
    if (a.tipo === "docx") {
      setDocx(await docxAHtml(f));
    } else if (soloVista) {
      setUrl((viejo) => {
        if (viejo) URL.revokeObjectURL(viejo);
        return URL.createObjectURL(f);
      });
    }
    if (editable && !binario) {
      if (f.size > MAX_TEXTO) {
        setTexto("");
        setGuardado("");
        toast.danger("El archivo es demasiado grande para editarlo (máx. 5 MB)");
        return;
      }
      const t = await f.text();
      setTexto(t);
      setGuardado(t);
    }
  }, [a.tipo, editable, esSvg, soloVista, binario]);

  useEffect(() => {
    cargar().catch(() => toast.danger("No se pudo leer el archivo"));
  }, [cargar]);

  useEffect(
    () => () => {
      setUrl((u) => {
        if (u) URL.revokeObjectURL(u);
        return null;
      });
    },
    [],
  );

  // Tiempo real: si el archivo cambia en el disco, se recarga (o se avisa si hay cambios sin guardar)
  useEffect(() => {
    const id = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const f = await handleRef.current.getFile();
        if (f.lastModified === mtime.current) return;
        if (sucioRef.current) setExterno(true);
        else await cargar();
      } catch {}
    }, 1500);
    return () => clearInterval(id);
  }, [cargar]);

  const guardar = useCallback(async () => {
    const t = textoRef.current;
    if (t === null || t === undefined) return;
    try {
      await guardarTexto(handleRef.current, t);
      mtime.current = (await handleRef.current.getFile()).lastModified;
      setGuardado(t);
      setExterno(false);
      toast.success("Guardado");
    } catch (e) {
      toast.danger(e instanceof Error ? e.message : "No se pudo guardar");
    }
  }, []);

  const salirA = (fn: () => void) => (sucio ? setSalida(() => fn) : fn());
  const cerrar = () => salirA(onCerrar);
  // el panel lateral navega a través de esto para no perder cambios
  useEffect(() => {
    if (!salirRef) return;
    salirRef.current = salirA;
  });
  useEffect(
    () => () => {
      if (salirRef) salirRef.current = null;
    },
    [salirRef],
  );

  const crudo =
    texto === null
      ? (a.htmlVista ?? a.html ?? "") // mientras se lee el archivo, se usa lo que ya teníamos
      : a.tipo === "md"
        ? mdAHtml(texto)
        : texto;
  // css, imágenes y scripts locales se incrustan para que el html se vea completo
  const [resuelto, setResuelto] = useState<{ de: string; html: string } | null>(
    null,
  );
  const depsRef = useRef<Map<string, number>>(new Map());
  const [recarga, setRecarga] = useState(0);
  useEffect(() => {
    const raiz = a.raiz;
    if (!raiz || (a.tipo !== "html" && a.tipo !== "md")) return;
    let cancelado = false;
    const id = setTimeout(() => {
      const deps = new Map<string, number>();
      resolverRecursos(crudo, raiz, a.path, deps)
        .then((html) => {
          if (cancelado) return;
          depsRef.current = deps;
          setResuelto({ de: crudo, html });
        })
        .catch(() => {});
    }, 300);
    return () => {
      cancelado = true;
      clearTimeout(id);
    };
  }, [crudo, a.raiz, a.path, a.tipo, recarga]);
  // Tiempo real: si cambia un css, imagen o script del html, se vuelve a incrustar
  useEffect(() => {
    const raiz = a.raiz;
    if (!raiz) return;
    const id = setInterval(async () => {
      if (document.visibilityState !== "visible" || !depsRef.current.size) return;
      if (await depsCambiaron(raiz, depsRef.current)) setRecarga((n) => n + 1);
    }, 1500);
    return () => clearInterval(id);
  }, [a.raiz]);
  const srcDocVista = resuelto?.de === crudo ? resuelto.html : crudo;
  const cargando =
    (a.tipo === "docx"
      ? docx === null
      : a.tipo === "pdf" || (a.tipo === "img" && !esSvg)
        ? !url
        : texto === null) && !srcDocVista;

  const preview = (
    <div className={`${card} relative h-full min-h-0 overflow-hidden bg-white`}>
      {cargando && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface text-muted">
          Cargando vista…
        </div>
      )}
      {a.tipo === "docx" ? (
        docx !== null && (
          <iframe
            title={a.titulo}
            srcDoc={docx}
            sandbox=""
            className="h-full w-full"
          />
        )
      ) : a.tipo === "pdf" ? (
        url && <iframe title={a.titulo} src={url} className="h-full w-full" />
      ) : a.tipo === "img" && !esSvg ? (
        url && (
          <div className="flex h-full w-full items-center justify-center overflow-auto bg-default p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={a.titulo} className="max-h-full max-w-full object-contain" />
          </div>
        )
      ) : esSvg ? (
        <div className="flex h-full w-full items-center justify-center overflow-auto bg-default p-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(texto ?? "")}`}
            alt={a.titulo}
            className="max-h-full max-w-full object-contain"
          />
        </div>
      ) : (
        <iframe
          title={a.titulo}
          srcDoc={srcDocVista}
          sandbox="allow-scripts allow-forms allow-modals allow-popups"
          className="h-full w-full"
        />
      )}
    </div>
  );

  const editor = (
    <div className={`${card} h-full min-h-0 overflow-hidden`}>
      {texto !== null && (
        <Editor
          value={texto}
          onChange={setTexto}
          ext={a.ext}
          oscuro={oscuro}
          live={a.tipo === "md" && vista === "live"}
        />
      )}
    </div>
  );

  let cuerpo: React.ReactNode;
  if (soloVista) cuerpo = preview;
  else if (binario)
    cuerpo = (
      <div className={`${card} flex h-full flex-col items-center justify-center gap-3 p-8 text-center`}>
        <span className="text-4xl font-bold tracking-widest text-muted">
          {a.ext.toUpperCase() || "ARCHIVO"}
        </span>
        <p className="text-muted">
          No hay vista previa para este tipo de archivo ({(a.size / 1024).toFixed(1)} KB).
        </p>
        <Button variant="secondary" onPress={() => setBinario(false)}>
          Abrir como texto
        </Button>
      </div>
    );
  else if (vista === "vista" && conVista) cuerpo = preview;
  else if (vista === "dividido" && conVista)
    cuerpo = (
      <div className="grid h-full min-h-0 grid-cols-1 gap-3 lg:grid-cols-2">
        {editor}
        {preview}
      </div>
    );
  else cuerpo = editor;

  return (
    <div
      className="flex h-screen flex-col gap-3 p-3"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          if (sucio) guardar();
        }
      }}
    >
      <div className={`${card} flex flex-wrap items-center gap-3 px-4 py-2`}>
        <Button variant="secondary" onPress={cerrar}>
          {etiquetaCerrar}
        </Button>
        <span className="min-w-0 flex-1 break-words font-semibold">
          {a.titulo}
          {sucio && (
            <span className="ml-2 text-warning" title="Cambios sin guardar">
              ●
            </span>
          )}
        </span>
        {conVista && !binario && (
          <div className="flex gap-1" role="group" aria-label="Modo de vista">
            {(a.tipo === "md"
              ? ([
                  ["live", "Live"],
                  ["codigo", "Fuente"],
                  ["dividido", "Dividido"],
                  ["vista", "Vista"],
                ] as const)
              : ([
                  ["vista", "Vista"],
                  ["codigo", "Código"],
                  ["dividido", "Dividido"],
                ] as const)
            ).map(([k, nombre]) => (
              <Button
                key={k}
                size="sm"
                variant={vista === k ? "primary" : "secondary"}
                onPress={() => {
                  setVista(k);
                  onVista?.(k);
                }}
              >
                {nombre}
              </Button>
            ))}
          </div>
        )}
        {editable && !binario && (
          <Button isDisabled={!sucio} onPress={guardar}>
            Guardar
          </Button>
        )}
        {onDividir && (
          <Button variant="secondary" onPress={onDividir}>
            Dividir
          </Button>
        )}
        {botonTema}
      </div>

      {onAbrir && tabs.length > 1 && (
        <div
          role="tablist"
          aria-label="Archivos de la carpeta"
          className={`${card} flex shrink-0 gap-1 overflow-x-auto p-1`}
        >
          {tabs.map((t) => {
            const activa = t.path === a.path;
            return (
              <button
                key={t.path}
                ref={activa ? tabActiva : undefined}
                role="tab"
                aria-selected={activa}
                title={t.archivo}
                onClick={() => !activa && salirA(() => onAbrir(t.archivo))}
                className={`max-w-[14rem] shrink-0 truncate rounded-xl px-3 py-1.5 text-sm ${
                  activa
                    ? "bg-foreground font-semibold text-background"
                    : "text-muted hover:bg-default hover:text-foreground"
                }`}
              >
                {t.archivo}
              </button>
            );
          })}
        </div>
      )}

      {externo && (
        <div className={`${card} flex items-center gap-3 px-4 py-2 text-sm`}>
          <span className="flex-1">
            El archivo cambió en el disco mientras lo editabas.
          </span>
          <Button size="sm" variant="secondary" onPress={() => cargar()}>
            Recargar (descarta tus cambios)
          </Button>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0">{cuerpo}</div>
      </div>

      <AlertDialog.Backdrop
        isOpen={salida !== null}
        onOpenChange={(o) => !o && setSalida(null)}
      >
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-[420px]">
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning" />
              <AlertDialog.Heading>Cambios sin guardar</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>Si sales ahora perderás los cambios de «{a.titulo}».</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                Seguir editando
              </Button>
              <Button
                variant="secondary"
                onPress={async () => {
                  const fn = salida;
                  await guardar();
                  setSalida(null);
                  fn?.();
                }}
              >
                Guardar y salir
              </Button>
              <Button
                variant="danger"
                onPress={() => {
                  const fn = salida;
                  setSalida(null);
                  fn?.();
                }}
              >
                Descartar
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}
