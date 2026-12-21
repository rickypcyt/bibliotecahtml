"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Clock, Folder, FolderFill, Moon, Pencil, Plus, Sun, TrashBin } from "@gravity-ui/icons";
import {
  AlertDialog,
  Button,
  Input,
  Modal,
  toast,
} from "@heroui/react";
import {
  abrirRuta,
  borrar,
  crearCarpeta,
  docxAHtml,
  elegirCarpeta,
  firma,
  guardarRaiz,
  importar,
  importarFile,
  leerRaiz,
  listar,
  mover,
  olvidarRaiz,
  permiso,
  renombrar,
  soportado,
  type Archivo,
  type Carpeta,
  type Tipo,
} from "./fs";
import { guardarMiniatura, leerMiniatura } from "./cache";
import { Visor } from "./Visor";
import { Sidebar, type Dialogo } from "./Sidebar";
import { LayoutSideContentLeft } from "@gravity-ui/icons";

type Modo = "cargando" | "sin-soporte" | "elegir" | "reconectar" | "ok";

const card = "isolate overflow-hidden rounded-2xl border border-border bg-surface";

const ANCHO = 1280;
const ALTO = 800;

// El estado de la vista vive en la URL: #/carpeta/sub?f=archivo.md&v=live
// s = segundo panel: null = sin dividir, "" = eligiendo archivo, otro = archivo abierto
type Loc = { ruta: string; f: string | null; v: string | null; s?: string | null };

const parseHash = (): Loc => {
  const h = window.location.hash.replace(/^#\/?/, "");
  const [r, q = ""] = h.split("?");
  const p = new URLSearchParams(q);
  let ruta = "";
  try {
    ruta = decodeURIComponent(r);
  } catch {}
  return { ruta, f: p.get("f"), v: p.get("v"), s: p.get("s") };
};

const buildHash = (l: Partial<Loc>) => {
  const q = new URLSearchParams();
  if (l.f) q.set("f", l.f);
  if (l.v) q.set("v", l.v);
  if (l.s != null) q.set("s", l.s);
  const qs = q.toString();
  const ruta = (l.ruta ?? "")
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return "#/" + ruta + (qs ? "?" + qs : "");
};

type Reciente = {
  path: string; // ruta completa dentro de la carpeta raíz
  titulo: string;
  tipo: Tipo;
  ext: string;
  ts: number;
  raiz: string;
};

const MAX_RECIENTES = 20;
const MOSTRAR_RECIENTES = 8;

function leerRecientes(): Reciente[] {
  try {
    return JSON.parse(localStorage.getItem("recientes") ?? "[]");
  } catch {
    return [];
  }
}

function hace(ts: number) {
  const seg = Math.round((ts - Date.now()) / 1000);
  const f = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
  const tramos: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [3600, "minute"],
    [86400, "hour"],
    [2592000, "day"],
  ];
  let div = 1;
  for (const [lim, unidad] of tramos) {
    if (Math.abs(seg) < lim) return f.format(Math.round(seg / div), unidad);
    div = lim;
  }
  return f.format(Math.round(seg / 2592000), "month");
}

type ItemFS = DataTransferItem & {
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
};

const msg = (e: unknown) =>
  e instanceof Error ? e.message : "Ocurrió un error";

function MenuAcciones({
  nombre,
  onRenombrar,
  onBorrar,
  className = "",
}: {
  nombre: string;
  onRenombrar: () => void;
  onBorrar: () => void;
  className?: string;
}) {
  return (
    <div className={`flex gap-1 ${className}`}>
      <Button
        isIconOnly
        size="sm"
        variant="ghost"
        aria-label={`Renombrar ${nombre}`}
        onPress={onRenombrar}
      >
        <Pencil />
      </Button>
      <Button
        isIconOnly
        size="sm"
        variant="ghost"
        aria-label={`Borrar ${nombre}`}
        onPress={onBorrar}
      >
        <TrashBin />
      </Button>
    </div>
  );
}

function HtmlPreview({
  a,
  html = a.htmlVista ?? a.html,
  sandbox = "allow-scripts",
}: {
  a: Archivo;
  html?: string;
  sandbox?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [escala, setEscala] = useState(0.25);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setEscala(el.clientWidth / ANCHO));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className="relative aspect-[16/10] w-full overflow-hidden border-b border-border bg-white"
    >
      <iframe
        title={`Vista previa de ${a.titulo}`}
        srcDoc={html}
        sandbox={sandbox}
        loading="lazy"
        tabIndex={-1}
        style={{
          width: ANCHO,
          height: ALTO,
          transform: `scale(${escala})`,
          transformOrigin: "top left",
        }}
        className="pointer-events-none absolute left-0 top-0 border-0"
      />
    </div>
  );
}

const ANCHO_MINI = 640;

async function miniaturaPdf(a: Archivo): Promise<Blob | null> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  const data = new Uint8Array(await (await a.handle.getFile()).arrayBuffer());
  const tarea = pdfjs.getDocument({ data });
  try {
    const pdf = await tarea.promise;
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: ANCHO_MINI / base.width });
    const c = document.createElement("canvas");
    c.width = vp.width;
    c.height = vp.height;
    await page.render({ canvas: c, viewport: vp }).promise;
    return await new Promise((r) => c.toBlob(r, "image/webp", 0.85));
  } finally {
    tarea.destroy();
  }
}

async function miniaturaImg(a: Archivo): Promise<Blob | null> {
  const f = await a.handle.getFile();
  // SVG y imágenes pequeñas se usan tal cual
  if (a.ext.toLowerCase() === ".svg" || f.size < 120 * 1024) return f;
  const bmp = await createImageBitmap(f);
  const esc = Math.min(1, ANCHO_MINI / bmp.width);
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * esc);
  c.height = Math.round(bmp.height * esc);
  c.getContext("2d")?.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return await new Promise((r) => c.toBlob(r, "image/webp", 0.85));
}

// Carga la miniatura desde la caché; si no existe o el archivo cambió, la genera y la guarda.
// Caché en memoria: al volver a una vista las miniaturas aparecen al instante
const urlsMini = new Map<string, string>();
const claveMini = (a: Archivo) => `${a.path}|${a.fecha}|${a.size}`;

function useMiniatura(a: Archivo, generar: (a: Archivo) => Promise<Blob | null>) {
  const wrap = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(
    () => urlsMini.get(claveMini(a)) ?? null,
  );
  const [estado, setEstado] = useState<"cargando" | "ok" | "error">(() =>
    urlsMini.has(claveMini(a)) ? "ok" : "cargando",
  );

  useEffect(() => {
    const el = wrap.current;
    const clave = claveMini(a);
    const enMemoria = urlsMini.get(clave);
    if (enMemoria) {
      setUrl(enMemoria);
      setEstado("ok");
      return;
    }
    if (!el) return;
    let cancelado = false;

    async function cargarMini() {
      try {
        let blob = await leerMiniatura(a.path, a.fecha, a.size);
        if (!blob) {
          blob = await generar(a);
          if (blob) await guardarMiniatura(a.path, a.fecha, a.size, blob);
        }
        if (cancelado) return;
        if (!blob) return setEstado("error");
        const objUrl = URL.createObjectURL(blob);
        urlsMini.set(clave, objUrl);
        setUrl(objUrl);
        setEstado("ok");
      } catch {
        if (!cancelado) setEstado("error");
      }
    }

    // solo se genera cuando la card se acerca a la pantalla
    const io = new IntersectionObserver(
      (e) => {
        if (e[0].isIntersecting) {
          io.disconnect();
          cargarMini();
        }
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => {
      cancelado = true;
      io.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.path, a.fecha, a.size]);

  return { wrap, url, estado };
}

function PdfPreview({ a }: { a: Archivo }) {
  const { wrap, url, estado } = useMiniatura(a, miniaturaPdf);
  return (
    <div
      ref={wrap}
      className="relative aspect-[16/10] w-full overflow-hidden border-b border-border bg-default"
    >
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={`Vista previa de ${a.titulo}`}
          className="absolute left-0 top-0 w-full bg-white"
        />
      )}
      {estado !== "ok" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-muted">
          <span className="text-2xl font-bold tracking-widest">PDF</span>
          <span className="text-xs">
            {estado === "cargando" ? "Cargando…" : "Sin vista previa"}
          </span>
        </div>
      )}
    </div>
  );
}

function ImgPreview({ a }: { a: Archivo }) {
  const { wrap, url } = useMiniatura(a, miniaturaImg);
  return (
    <div
      ref={wrap}
      className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden border-b border-border bg-default"
    >
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={a.titulo}
          className="max-h-full max-w-full object-contain"
        />
      )}
    </div>
  );
}

const htmlDocx = new Map<string, string>();

function DocxPreview({ a }: { a: Archivo }) {
  const wrap = useRef<HTMLDivElement>(null);
  const clave = claveMini(a);
  const [html, setHtml] = useState<string | null>(
    () => htmlDocx.get(clave) ?? null,
  );
  const [error, setError] = useState(false);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let cancelado = false;
    const io = new IntersectionObserver(
      (e) => {
        if (!e[0].isIntersecting) return;
        io.disconnect();
        a.handle
          .getFile()
          .then(docxAHtml)
          .then((h) => {
            htmlDocx.set(clave, h);
            if (!cancelado) setHtml(h);
          })
          .catch(() => !cancelado && setError(true));
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => {
      cancelado = true;
      io.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.path, a.fecha, a.size]);

  if (html !== null) return <HtmlPreview a={a} html={html} sandbox="" />;
  return (
    <div
      ref={wrap}
      className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-1 border-b border-border bg-default text-muted"
    >
      <span className="text-2xl font-bold tracking-widest">DOCX</span>
      <span className="text-xs">{error ? "Sin vista previa" : "Cargando…"}</span>
    </div>
  );
}

function TextoPreview({ a }: { a: Archivo }) {
  return (
    <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-border bg-default">
      <pre className="p-3 font-mono text-[10px] leading-snug text-muted">
        {a.extracto || "(vacío)"}
      </pre>
    </div>
  );
}

function OtroPreview({ a }: { a: Archivo }) {
  return (
    <div className="flex aspect-[16/10] w-full items-center justify-center border-b border-border bg-default">
      <span className="text-2xl font-bold tracking-widest text-muted">
        {a.ext.slice(1).toUpperCase() || "ARCHIVO"}
      </span>
    </div>
  );
}

const archivosReciente = new Map<string, Archivo>();

// Vista previa de un reciente: se busca el archivo en su carpeta y se reutiliza Preview
function RecientePreview({
  r,
  raiz,
}: {
  r: Reciente;
  raiz: FileSystemDirectoryHandle;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [a, setA] = useState<Archivo | null>(
    () => archivosReciente.get(`${r.raiz}|${r.path}`) ?? null,
  );
  const [error, setError] = useState(false);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let cancelado = false;
    const io = new IntersectionObserver(
      (e) => {
        if (!e[0].isIntersecting) return;
        io.disconnect();
        (async () => {
          try {
            const carpeta = r.path.split("/").slice(0, -1).join("/");
            const d = await abrirRuta(raiz, carpeta);
            const res = await listar(d, carpeta, raiz);
            const f = res.archivos.find((x) => x.path === r.path);
            if (cancelado) return;
            if (f) {
              archivosReciente.set(`${r.raiz}|${r.path}`, f);
              setA(f);
            } else setError(true);
          } catch {
            if (!cancelado) setError(true);
          }
        })();
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => {
      cancelado = true;
      io.disconnect();
    };
  }, [r.path, raiz]);

  if (a) return <Preview a={a} />;
  return (
    <div
      ref={wrap}
      className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-1 border-b border-border bg-default text-muted"
    >
      <span className="text-2xl font-bold tracking-widest">
        {(r.ext.slice(1) || r.tipo).toUpperCase().slice(0, 5)}
      </span>
      <span className="text-xs">{error ? "No disponible" : "Cargando…"}</span>
    </div>
  );
}

function Preview({ a }: { a: Archivo }) {
  switch (a.tipo) {
    case "pdf":
      return <PdfPreview a={a} />;
    case "docx":
      return <DocxPreview key={`${a.path}:${a.fecha}`} a={a} />;
    case "img":
      return <ImgPreview a={a} />;
    case "texto":
      return <TextoPreview a={a} />;
    case "otro":
      return <OtroPreview a={a} />;
    default:
      return <HtmlPreview a={a} />;
  }
}

export default function Home() {
  const [modo, setModo] = useState<Modo>("cargando");
  const [raiz, setRaiz] = useState<FileSystemDirectoryHandle | null>(null);
  const [loc, setLoc] = useState<Loc>({ ruta: "", f: null, v: null });
  const ruta = loc.ruta;
  const [dir, setDir] = useState<FileSystemDirectoryHandle | null>(null);
  const [carpetas, setCarpetas] = useState<Carpeta[] | null>(null);
  const [archivos, setArchivos] = useState<Archivo[]>([]);
  const [oscuro, setOscuro] = useState(false);
  const [dlg, setDlg] = useState<Dialogo | null>(null);
  const [valor, setValor] = useState("");
  const [recientes, setRecientes] = useState<Reciente[]>([]);
  // arrastrar y soltar
  const arrastre = useRef<{
    h: FileSystemHandle;
    padre: FileSystemDirectoryHandle;
  } | null>(null);
  // panel lateral
  const [panel, setPanel] = useState(true);
  const [anchoPanel, setAnchoPanel] = useState(280);
  const [version, setVersion] = useState(0);
  // si un visor tiene cambios sin guardar, pide confirmación antes de navegar
  const salir1 = useRef<((fn: () => void) => void) | null>(null);
  const salir2 = useRef<((fn: () => void) => void) | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const [externo, setExterno] = useState(false);

  // Al iniciar: recordar la carpeta elegida anteriormente
  useEffect(() => {
    setOscuro(document.documentElement.classList.contains("dark"));
    if (!soportado()) return setModo("sin-soporte");
    (async () => {
      const h = await leerRaiz();
      if (!h) return setModo("elegir");
      setRaiz(h);
      setModo((await permiso(h, false)) ? "ok" : "reconectar");
    })();
  }, []);

  useEffect(() => {
    // Si se abre la app sin URL guardada, se vuelve a la última vista
    if (!window.location.hash) {
      try {
        const ultima = localStorage.getItem("ultimaVista");
        if (ultima) history.replaceState(null, "", ultima);
      } catch {}
    }
    const sync = () => setLoc(parseHash());
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const cargar = useCallback(async () => {
    if (!raiz || modo !== "ok") return;
    try {
      const d = await abrirRuta(raiz, ruta);
      const r = await listar(d, ruta, raiz);
      setDir(d);
      setCarpetas(r.carpetas);
      setArchivos(r.archivos);
      setVersion((v) => v + 1);
    } catch {
      history.replaceState(null, "", buildHash({})); // la carpeta ya no existe
      setLoc({ ruta: "", f: null, v: null });
    }
  }, [raiz, modo, ruta]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const abierta = useMemo(
    () => (loc.f ? (archivos.find((a) => a.archivo === loc.f) ?? null) : null),
    [archivos, loc.f],
  );

  // Panel de abiertos recientemente
  useEffect(() => setRecientes(leerRecientes()), []);
  useEffect(() => {
    if (!abierta || !raiz) return;
    const nuevo: Reciente = {
      path: abierta.path,
      titulo: abierta.titulo,
      tipo: abierta.tipo,
      ext: abierta.ext,
      ts: Date.now(),
      raiz: raiz.name,
    };
    setRecientes((prev) => {
      const lista = [
        nuevo,
        ...prev.filter((r) => !(r.path === nuevo.path && r.raiz === nuevo.raiz)),
      ].slice(0, MAX_RECIENTES);
      try {
        localStorage.setItem("recientes", JSON.stringify(lista));
      } catch {}
      return lista;
    });
  }, [abierta?.path, raiz]); // eslint-disable-line react-hooks/exhaustive-deps

  const hayArrastre = (e: React.DragEvent) =>
    arrastre.current !== null ||
    Array.from(e.dataTransfer.types).includes("Files");

  async function soltar(
    e: React.DragEvent,
    getDest: () => Promise<FileSystemDirectoryHandle>,
  ) {
    e.preventDefault();
    e.stopPropagation();
    setSobre(null);
    setExterno(false);
    const interno = arrastre.current;
    arrastre.current = null;
    // los datos del arrastre solo son válidos de forma síncrona: se piden antes de esperar nada
    const files = Array.from(e.dataTransfer.files);
    const handles = interno
      ? []
      : Array.from(e.dataTransfer.items)
          .filter((i) => i.kind === "file")
          .map(
            (i) =>
              (i as ItemFS).getAsFileSystemHandle?.() ?? Promise.resolve(null),
          );
    try {
      const destino = await getDest();
      if (interno) {
        await mover(interno.padre, interno.h, destino);
        toast.success("Movido");
      } else {
        const resueltos = await Promise.all(handles);
        let n = 0;
        if (resueltos.length && resueltos.every(Boolean)) {
          for (const h of resueltos) {
            await importar(destino, h as FileSystemHandle);
            n++;
          }
        } else {
          for (const f of files) {
            await importarFile(destino, f);
            n++;
          }
        }
        if (n) toast.success(n === 1 ? "Añadido" : `${n} elementos añadidos`);
      }
      await cargar();
    } catch (err) {
      toast.danger(msg(err));
    }
  }

  // Zona de soltado: id para resaltarla y cómo obtener la carpeta de destino
  const destinoProps = (
    id: string,
    getDest: () => Promise<FileSystemDirectoryHandle>,
  ) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!hayArrastre(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = arrastre.current ? "move" : "copy";
      setSobre(id);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node))
        setSobre((s) => (s === id ? null : s));
    },
    onDrop: (e: React.DragEvent) => soltar(e, getDest),
  });

  // Elemento que se puede arrastrar para moverlo a otra carpeta
  const origenProps = (
    h: FileSystemHandle,
    padre: FileSystemDirectoryHandle | null = dir,
  ) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation();
      if (!padre) return e.preventDefault();
      arrastre.current = { h, padre };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-biblioteca", h.name);
    },
    onDragEnd: () => {
      arrastre.current = null;
      setSobre(null);
    },
  });

  const resaltado = (id: string) =>
    sobre === id ? " ring-2 ring-foreground bg-default" : "";
  const aCarpeta = (path: string) => () =>
    raiz ? abrirRuta(raiz, path) : Promise.reject(new Error("Sin carpeta"));

  function limpiarRecientes() {
    const resto = recientes.filter((r) => r.raiz !== raiz?.name);
    setRecientes(resto);
    try {
      localStorage.setItem("recientes", JSON.stringify(resto));
    } catch {}
  }

  function abrirReciente(r: Reciente) {
    const partes = r.path.split("/");
    const archivo = partes.pop() ?? "";
    window.location.hash = buildHash({ ruta: partes.join("/"), f: archivo });
  }

  // Si el archivo de la URL ya no existe, se limpia
  useEffect(() => {
    if (loc.f && carpetas && !abierta) {
      history.replaceState(null, "", buildHash({ ruta: loc.ruta }));
      setLoc({ ruta: loc.ruta, f: null, v: null });
    }
  }, [loc.f, loc.ruta, carpetas, abierta]);

  // Recordar la última vista (para cuando se abre la app sin URL)
  useEffect(() => {
    if (modo !== "ok") return;
    try {
      localStorage.setItem("ultimaVista", buildHash(loc));
    } catch {}
  }, [modo, loc]);

  // Tiempo real: se vuelve a leer la carpeta cuando algo cambia en el disco
  const firmaRef = useRef("");
  useEffect(() => {
    if (!raiz || modo !== "ok" || !dir) return;
    let activo = true;
    const revisar = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const f = await firma(dir);
        if (!activo) return;
        if (firmaRef.current && f !== firmaRef.current) await cargar();
        firmaRef.current = f;
      } catch {}
    };
    firmaRef.current = "";
    revisar();
    const id = setInterval(revisar, 2000);
    window.addEventListener("focus", revisar);
    return () => {
      activo = false;
      clearInterval(id);
      window.removeEventListener("focus", revisar);
    };
  }, [raiz, modo, dir, cargar]);

  const ir = (r: string) => {
    window.location.hash = buildHash({ ruta: r });
  };
  const abrir = (a: Archivo) => {
    window.location.hash = buildHash({ ruta, f: a.archivo });
  };
  const cerrar = () => {
    window.location.hash = buildHash({ ruta });
  };
  const setSegundo = (s: string | null) => {
    window.location.hash = buildHash({ ...loc, s });
  };
  const abierta2 = useMemo(
    () => (loc.s ? (archivos.find((a) => a.archivo === loc.s) ?? null) : null),
    [archivos, loc.s],
  );
  const cambiarVista = (v: string) => {
    const n = { ...loc, v };
    history.replaceState(null, "", buildHash(n));
    setLoc(n);
  };

  function alternarTema() {
    const nuevo = !oscuro;
    const el = document.documentElement;
    el.classList.toggle("dark", nuevo);
    el.classList.toggle("light", !nuevo);
    el.dataset.theme = nuevo ? "dark" : "light";
    try {
      localStorage.setItem("tema", nuevo ? "dark" : "light");
    } catch {}
    setOscuro(nuevo);
  }

  async function elegir() {
    try {
      const h = await elegirCarpeta();
      await guardarRaiz(h);
      setRaiz(h);
      setCarpetas(null);
      setArchivos([]);
      history.replaceState(null, "", buildHash({}));
      setLoc({ ruta: "", f: null, v: null });
      setModo("ok");
    } catch {
      // el usuario canceló el selector
    }
  }

  async function reconectar() {
    if (raiz && (await permiso(raiz, true))) setModo("ok");
  }

  async function olvidar() {
    await olvidarRaiz();
    setRaiz(null);
    setCarpetas(null);
    setArchivos([]);
    history.replaceState(null, "", buildHash({}));
    setLoc({ ruta: "", f: null, v: null });
    setModo("elegir");
  }

  async function ejecutar(fn: () => Promise<void>, ok: string) {
    try {
      await fn();
      toast.success(ok);
      await cargar();
    } catch (e) {
      toast.danger(msg(e));
    }
  }

  // Preferencias del panel lateral
  useEffect(() => {
    try {
      const v = localStorage.getItem("panel");
      setPanel(v ? v === "1" : window.innerWidth >= 768);
      const w = Number(localStorage.getItem("anchoPanel"));
      if (w) setAnchoPanel(w);
    } catch {}
  }, []);
  const mostrarPanel = (v: boolean) => {
    setPanel(v);
    try {
      localStorage.setItem("panel", v ? "1" : "0");
    } catch {}
  };
  const cambiarAncho = (w: number) => {
    setAnchoPanel(w);
    try {
      localStorage.setItem("anchoPanel", String(w));
    } catch {}
  };
  const navegar = (fn: () => void) => {
    const s1 = salir1.current;
    const s2 = salir2.current;
    const conS2 = () => (s2 ? s2(fn) : fn());
    if (s1) s1(conS2);
    else conS2();
  };
  const abrirPath = (path: string) => {
    const partes = path.split("/");
    const f = partes.pop() ?? "";
    navegar(() => {
      window.location.hash = buildHash({ ruta: partes.join("/"), f });
    });
  };

  function abrirDialogo(d: Dialogo) {
    setValor(d.k === "renombrar" ? d.actual : "");
    setDlg(d);
  }

  function enviarFormulario(e: React.FormEvent) {
    e.preventDefault();
    const d = dlg;
    const nombre = valor.trim();
    setDlg(null);
    if (!d || !nombre) return;
    if (d.k === "carpeta")
      ejecutar(() => crearCarpeta(d.padre, nombre), "Carpeta creada");
    else if (d.k === "renombrar" && nombre !== d.actual)
      ejecutar(() => renombrar(d.padre, d.h, nombre), "Renombrado");
  }

  function confirmarBorrado() {
    const d = dlg;
    setDlg(null);
    if (d?.k === "borrar")
      ejecutar(() => borrar(d.padre, d.nombre), "Eliminado");
  }

  const botonTema = (
    <Button
      isIconOnly
      variant="secondary"
      onPress={alternarTema}
      aria-label="Cambiar tema"
    >
      {oscuro ? <Sun /> : <Moon />}
    </Button>
  );

  const dialogos = (
    <>
      <Modal.Backdrop
        isOpen={dlg?.k === "carpeta" || dlg?.k === "renombrar"}
        onOpenChange={(o) => !o && setDlg(null)}
      >
        <Modal.Container>
          <Modal.Dialog className="sm:max-w-[400px]">
            <Modal.CloseTrigger />
            <form onSubmit={enviarFormulario}>
              <Modal.Header>
                <Modal.Heading>
                  {dlg?.k === "renombrar" ? "Renombrar" : "Nueva carpeta"}
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="p-1">
                <Input
                  autoFocus
                  fullWidth
                  aria-label="Nombre"
                  placeholder="Nombre"
                  value={valor}
                  onChange={(e) => setValor(e.target.value)}
                />
              </Modal.Body>
              <Modal.Footer>
                <Button slot="close" variant="secondary">
                  Cancelar
                </Button>
                <Button type="submit" isDisabled={!valor.trim()}>
                  {dlg?.k === "renombrar" ? "Guardar" : "Crear"}
                </Button>
              </Modal.Footer>
            </form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <AlertDialog.Backdrop
        isOpen={dlg?.k === "borrar"}
        onOpenChange={(o) => !o && setDlg(null)}
      >
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-[420px]">
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>¿Borrar de tu disco?</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{dlg?.k === "borrar" ? dlg.texto : ""}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                Cancelar
              </Button>
              <Button variant="danger" onPress={confirmarBorrado}>
                Borrar
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </>
  );

  /* ---------- Pantallas previas a tener carpeta ---------- */
  if (modo !== "ok") {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 p-6">
        <div className="flex justify-end">{botonTema}</div>
        <div className={`${card} space-y-4 p-8 text-center`}>
          <h1 className="text-3xl font-bold tracking-tight">Biblioteca</h1>
          {modo === "cargando" && <p className="text-muted">Cargando…</p>}
          {modo === "sin-soporte" && (
            <p>
              Tu navegador no permite abrir carpetas del equipo. Usa Chrome,
              Edge u otro navegador basado en Chromium.
            </p>
          )}
          {modo === "elegir" && (
            <>
              <p className="text-muted">
                Elige la carpeta donde tienes tus archivos .html, .pdf y .md.
                Se leen directamente de ahí, sin copiarlos.
              </p>
              <Button onPress={elegir}>
                <Folder /> Abrir carpeta…
              </Button>
            </>
          )}
          {modo === "reconectar" && raiz && (
            <>
              <p className="text-muted">
                El navegador necesita que confirmes el acceso a la carpeta{" "}
                <strong className="text-foreground">{raiz.name}</strong>.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onPress={reconectar}>Reconectar «{raiz.name}»</Button>
                <Button variant="secondary" onPress={elegir}>
                  Elegir otra carpeta
                </Button>
              </div>
            </>
          )}
        </div>
      </main>
    );
  }

  /* ---------- Panel lateral + contenido ---------- */
  const conPanel = (contenido: React.ReactNode) => (
    <div className="flex h-screen overflow-hidden">
      {dialogos}
      {raiz && panel ? (
        <Sidebar
          raiz={raiz}
          ruta={ruta}
          activo={abierta?.path ?? null}
          version={version}
          ancho={anchoPanel}
          onAncho={cambiarAncho}
          onOcultar={() => mostrarPanel(false)}
          onIrCarpeta={(p) => navegar(() => ir(p))}
          onAbrir={abrirPath}
          onAccion={abrirDialogo}
          destinoProps={destinoProps}
          origenProps={origenProps}
          resaltado={resaltado}
        />
      ) : (
        <div className="flex shrink-0 flex-col items-center border-r border-border bg-surface px-1 py-2">
          <button
            onClick={() => mostrarPanel(true)}
            aria-label="Mostrar panel de archivos"
            title="Mostrar panel de archivos"
            className="grid size-7 place-items-center rounded-md text-muted hover:bg-default hover:text-foreground"
          >
            <LayoutSideContentLeft className="size-4" />
          </button>
        </div>
      )}
      <div className="relative min-w-0 flex-1 overflow-auto">{contenido}</div>
    </div>
  );

  /* ---------- Visor / editor ---------- */
  if (loc.f && !carpetas) {
    return conPanel(
      <main className="flex h-full items-center justify-center text-muted">
        Abriendo…
      </main>,
    );
  }
  if (abierta) {
    const panel1 = (
      <Visor
        key={abierta.path}
        a={abierta}
        oscuro={oscuro}
        botonTema={botonTema}
        vistaInicial={loc.v}
        onVista={cambiarVista}
        onCerrar={cerrar}
        hermanos={archivos}
        onAbrir={(f) => {
          window.location.hash = buildHash({ ...loc, f, v: null });
        }}
        onDividir={loc.s == null ? () => setSegundo("") : undefined}
        salirRef={salir1}
      />
    );
    if (loc.s == null) return conPanel(panel1);
    return conPanel(
      <div className="grid h-screen grid-cols-1 lg:grid-cols-2">
        <div className="min-w-0 border-r border-border">{panel1}</div>
        <div className="min-w-0">
          {abierta2 ? (
            <Visor
              key={abierta2.path}
              a={abierta2}
              oscuro={oscuro}
              botonTema={botonTema}
              onCerrar={() => setSegundo(null)}
              etiquetaCerrar="✕ Cerrar panel"
              salirRef={salir2}
            />
          ) : (
            <div className="flex h-screen flex-col gap-3 p-3">
              <div className={`${card} flex items-center gap-3 px-4 py-2`}>
                <span className="flex-1 font-semibold">
                  Elige un archivo para el segundo panel
                </span>
                <Button variant="secondary" onPress={() => setSegundo(null)}>
                  ✕ Cerrar panel
                </Button>
              </div>
              <ul className={`${card} min-h-0 flex-1 overflow-auto p-2`}>
                {archivos
                  .filter((f) => f.archivo !== abierta.archivo)
                  .map((f) => (
                    <li key={f.path}>
                      <button
                        onClick={() => setSegundo(f.archivo)}
                        className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-default"
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-[10px] font-bold text-muted">
                          {(f.ext.slice(1) || f.tipo).toUpperCase().slice(0, 4)}
                        </span>
                        <span className="min-w-0 break-words text-sm font-medium">
                          {f.titulo}
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>
      </div>,
    );
  }

  /* ---------- Explorador ---------- */
  const segmentos = ruta.split("/").filter(Boolean);
  const vacio = carpetas && carpetas.length === 0 && archivos.length === 0;

  return conPanel(
    <div
      className="min-h-full"
      onDragOver={(e) => {
        if (arrastre.current || !hayArrastre(e)) return;
        e.preventDefault();
        setExterno(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          setExterno(false);
      }}
      onDrop={(e) => dir && soltar(e, async () => dir)}
    >

      {externo && (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-3xl border-4 border-dashed border-foreground bg-background/80 text-xl font-semibold backdrop-blur-sm">
          Suelta para añadir a «{segmentos.at(-1) ?? raiz?.name ?? "la carpeta"}»
        </div>
      )}

      <header className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur">
        <div className="mx-auto flex max-w-[110rem] items-center gap-3 px-6 py-3 sm:px-10">
          <button
            className="shrink-0 text-xl font-bold tracking-tight"
            onClick={() => ir("")}
          >
            Biblioteca
          </button>
          <span className="h-5 w-px shrink-0 bg-border" aria-hidden />
          <nav
            className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto whitespace-nowrap text-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            aria-label="Ruta"
          >
            <button
              className={`rounded-lg px-1 font-semibold hover:underline${resaltado("crumb:")}`}
              onClick={() => ir("")}
              {...destinoProps("crumb:", aCarpeta(""))}
            >
              {raiz?.name ?? "Raíz"}
            </button>
            {segmentos.map((s, i) => (
              <span key={i} className="flex items-center gap-2">
                <span className="text-muted">/</span>
                <button
                  className={`rounded-lg px-1 hover:underline${resaltado("crumb:" + i)}`}
                  onClick={() => ir(segmentos.slice(0, i + 1).join("/"))}
                  {...destinoProps(
                    "crumb:" + i,
                    aCarpeta(segmentos.slice(0, i + 1).join("/")),
                  )}
                >
                  {s}
                </button>
              </span>
            ))}
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onPress={() => dir && abrirDialogo({ k: "carpeta", padre: dir })}
            >
              <Plus /> Nueva carpeta
            </Button>
            <Button size="sm" variant="secondary" onPress={elegir}>
              Cambiar carpeta
            </Button>
            <Button size="sm" variant="tertiary" onPress={olvidar}>
              Olvidar
            </Button>
            {botonTema}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[110rem] space-y-6 p-6 sm:p-10">

      {recientes.some((r) => r.raiz === raiz?.name) && (
        <section aria-label="Abiertos recientemente">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Clock className="size-5" /> Abiertos recientemente
            </h2>
            <Button size="sm" variant="tertiary" onPress={limpiarRecientes}>
              Limpiar
            </Button>
          </div>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
            {recientes
              .filter((r) => r.raiz === raiz?.name)
              .slice(0, MOSTRAR_RECIENTES)
              .map((r) => {
                const carpeta = r.path.split("/").slice(0, -1).join("/");
                return (
                  <li key={r.path}>
                    <button
                      onClick={() => abrirReciente(r)}
                      className={`${card} flex w-full flex-col overflow-hidden text-left transition hover:bg-default`}
                      title={r.path}
                    >
                      {raiz && <RecientePreview r={r} raiz={raiz} />}
                      <span className="block min-w-0 p-2.5">
                        <span className="line-clamp-1 block text-sm font-semibold">
                          {r.titulo}
                        </span>
                        <span className="line-clamp-1 block text-xs text-muted">
                          {carpeta || "Raíz"} · {hace(r.ts)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </section>
      )}

      {vacio && (
        <div className={`${card} p-8 text-center text-muted`}>
          Esta carpeta está vacía.
        </div>
      )}

      {carpetas && (carpetas.length > 0 || ruta) && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Carpetas</h2>
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {ruta && (
              <li
                className={`${card} transition hover:bg-default${resaltado("..")}`}
                {...destinoProps(
                  "..",
                  aCarpeta(segmentos.slice(0, -1).join("/")),
                )}
              >
                <button
                  onClick={() => ir(segmentos.slice(0, -1).join("/"))}
                  className="flex min-h-24 w-full items-center gap-4 p-4 text-left"
                  aria-label="Volver atrás"
                  title="Volver a la carpeta anterior"
                >
                  <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-default">
                    <ArrowLeft className="size-6 text-muted" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-muted">Volver a</span>
                    <span className="line-clamp-2 block break-words font-semibold">
                      {segmentos.slice(0, -1).at(-1) ?? raiz?.name ?? "Raíz"}
                    </span>
                  </span>
                </button>
              </li>
            )}
            {carpetas.map((c) => (
              <li
                key={c.path}
                className={`${card} group relative transition hover:bg-default${resaltado(c.path)}`}
                {...origenProps(c.handle)}
                {...destinoProps(c.path, async () => c.handle)}
              >
                <button
                  onClick={() => ir(c.path)}
                  className="flex min-h-24 w-full items-center gap-4 p-4 pr-12 text-left"
                  aria-label={`Abrir carpeta ${c.nombre}`}
                  title={c.nombre}
                >
                  <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-default">
                    <FolderFill className="size-6 text-muted" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block break-words font-semibold">
                      {c.nombre}
                    </span>
                    <span className="mt-1 block text-xs text-muted">
                      {c.items} {c.items === 1 ? "elemento" : "elementos"}
                    </span>
                  </span>
                </button>
                <MenuAcciones
                  nombre={c.nombre}
                  className="absolute right-2 top-2 opacity-0 transition focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                  onRenombrar={() =>
                    dir &&
                    abrirDialogo({
                      k: "renombrar",
                      padre: dir,
                      h: c.handle,
                      actual: c.nombre,
                    })
                  }
                  onBorrar={() =>
                    dir &&
                    abrirDialogo({
                      k: "borrar",
                      padre: dir,
                      nombre: c.nombre,
                      texto: `La carpeta "${c.nombre}" y todo su contenido se eliminarán de tu disco.`,
                    })
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {archivos.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Archivos</h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {archivos.map((a) => (
              <li
                key={a.path}
                className={`${card} flex flex-col`}
                {...origenProps(a.handle)}
              >
                <button
                  onClick={() => abrir(a)}
                  className="block text-left"
                  aria-label={`Abrir ${a.titulo}`}
                >
                  <Preview a={a} />
                </button>
                <div className="flex flex-1 items-start gap-2 p-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <button
                      onClick={() => abrir(a)}
                      className="break-words text-left font-semibold hover:underline"
                    >
                      {a.titulo}
                    </button>
                    <span className="text-xs text-muted">
                      {(a.ext.slice(1) || a.tipo).toUpperCase()} ·{" "}
                      {new Date(a.fecha).toLocaleDateString()}
                    </span>
                  </div>
                  <MenuAcciones
                    nombre={a.titulo}
                    onRenombrar={() =>
                      dir &&
                      abrirDialogo({
                        k: "renombrar",
                        padre: dir,
                        h: a.handle,
                        actual: a.nombre,
                      })
                    }
                    onBorrar={() =>
                      dir &&
                      abrirDialogo({
                        k: "borrar",
                        padre: dir,
                        nombre: a.archivo,
                        texto: `"${a.archivo}" se eliminará de tu disco.`,
                      })
                    }
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
    </div>,
  );
}
