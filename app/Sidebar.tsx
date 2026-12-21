"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronsCollapseVertical,
  File,
  FileCode,
  FileLetterP,
  FileLetterW,
  FileText,
  FolderArrowRight,
  FolderPlus,
  LayoutSideContentLeft,
  Magnifier,
  Picture,
  Xmark,
} from "@gravity-ui/icons";
import {
  abrirRuta,
  buscarNombres,
  listarNombres,
  type Nodo,
  type Tipo,
} from "./fs";

export type Dialogo =
  | { k: "carpeta"; padre: FileSystemDirectoryHandle }
  | {
      k: "renombrar";
      padre: FileSystemDirectoryHandle;
      h: FileSystemHandle;
      actual: string;
    }
  | {
      k: "borrar";
      padre: FileSystemDirectoryHandle;
      nombre: string;
      texto: string;
    };

type Drop = {
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
};
type Drag = {
  draggable: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
};

type Menu = {
  x: number;
  y: number;
  nodo: Nodo | null; // null = raíz
  padre: FileSystemDirectoryHandle;
};

const MIN = 180;
const MAX = 520;

function IconoArchivo({ tipo }: { tipo?: Tipo }) {
  const c = "size-3.5 shrink-0 text-muted";
  switch (tipo) {
    case "html":
      return <FileCode className={c} />;
    case "md":
    case "texto":
      return <FileText className={c} />;
    case "pdf":
      return <FileLetterP className={c} />;
    case "docx":
      return <FileLetterW className={c} />;
    case "img":
      return <Picture className={c} />;
    default:
      return <File className={c} />;
  }
}

function partirNombre(n: Nodo) {
  if (n.dir) return { base: n.nombre, ext: "" };
  const i = n.nombre.lastIndexOf(".");
  if (i <= 0) return { base: n.nombre, ext: "" };
  const ext = n.nombre.slice(i + 1);
  // como en Obsidian: los .md se muestran sin extensión
  return { base: n.nombre.slice(0, i), ext: n.tipo === "md" ? "" : ext };
}

const leerAbiertas = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem("arbolAbiertas") ?? "[]"));
  } catch {
    return new Set();
  }
};

export function Sidebar({
  raiz,
  ruta,
  activo,
  version,
  ancho,
  onAncho,
  onOcultar,
  onIrCarpeta,
  onAbrir,
  onAccion,
  destinoProps,
  origenProps,
  resaltado,
}: {
  raiz: FileSystemDirectoryHandle;
  ruta: string;
  activo: string | null;
  version: number;
  ancho: number;
  onAncho: (n: number) => void;
  onOcultar: () => void;
  onIrCarpeta: (path: string) => void;
  onAbrir: (path: string) => void;
  onAccion: (d: Dialogo) => void;
  destinoProps: (
    id: string,
    getDest: () => Promise<FileSystemDirectoryHandle>,
  ) => Drop;
  origenProps: (h: FileSystemHandle, padre: FileSystemDirectoryHandle) => Drag;
  resaltado: (id: string) => string;
}) {
  const [abiertas, setAbiertas] = useState<Set<string>>(() => new Set());
  const [datos, setDatos] = useState<Map<string, Nodo[]>>(() => new Map());
  const [q, setQ] = useState("");
  const [resultados, setResultados] = useState<
    (Nodo & { padre: FileSystemDirectoryHandle })[] | null
  >(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const abiertasRef = useRef(abiertas);
  useEffect(() => {
    abiertasRef.current = abiertas;
  }, [abiertas]);
  const activoRef = useRef<HTMLButtonElement>(null);
  const buscador = useRef<HTMLInputElement>(null);

  useEffect(() => setAbiertas(leerAbiertas()), []);

  const guardarAbiertas = (s: Set<string>) => {
    abiertasRef.current = s;
    setAbiertas(s);
    try {
      localStorage.setItem("arbolAbiertas", JSON.stringify([...s]));
    } catch {}
  };

  // Lee las carpetas desplegadas y solo actualiza si algo cambió
  const refrescar = useCallback(
    async (solo?: string[]) => {
      const rutas = solo ?? ["", ...abiertasRef.current];
      const leidas = await Promise.all(
        rutas.map(async (p) => {
          try {
            const d = await abrirRuta(raiz, p);
            return [p, await listarNombres(d, p)] as const;
          } catch {
            return [p, null] as const;
          }
        }),
      );
      setDatos((prev) => {
        let cambio = false;
        const n = new Map(prev);
        for (const [p, lista] of leidas) {
          if (!lista) {
            if (n.delete(p)) cambio = true;
            continue;
          }
          const antes = prev.get(p);
          const firma = (l?: Nodo[]) => l?.map((x) => x.path).join("|");
          if (firma(antes) !== firma(lista)) {
            n.set(p, lista);
            cambio = true;
          }
        }
        return cambio ? n : prev;
      });
    },
    [raiz],
  );

  // Al cambiar de carpeta raíz se empieza de cero
  useEffect(() => {
    setDatos(new Map());
  }, [raiz]);

  // Cuando la página recarga (crear, mover, borrar…) o cambia lo desplegado
  useEffect(() => {
    refrescar();
  }, [refrescar, version, abiertas]);

  // Tiempo real: cambios hechos fuera de la app
  useEffect(() => {
    const revisar = () =>
      document.visibilityState === "visible" && refrescar();
    const id = setInterval(revisar, 3000);
    window.addEventListener("focus", revisar);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", revisar);
    };
  }, [refrescar]);

  // Se despliegan las carpetas que llevan a la carpeta / archivo actual
  useEffect(() => {
    const segs = ruta.split("/").filter(Boolean);
    if (!segs.length) return;
    const faltan = segs
      .map((_, i) => segs.slice(0, i + 1).join("/"))
      .filter((p) => !abiertasRef.current.has(p));
    if (faltan.length)
      guardarAbiertas(new Set([...abiertasRef.current, ...faltan]));
  }, [ruta]);

  useEffect(() => {
    activoRef.current?.scrollIntoView({ block: "nearest" });
  }, [activo, datos]);

  // Búsqueda por nombre en toda la carpeta
  useEffect(() => {
    const t = q.trim();
    if (!t) return setResultados(null);
    let cancelado = false;
    const id = setTimeout(() => {
      buscarNombres(raiz, t, 200, () => cancelado)
        .then((r) => !cancelado && setResultados(r))
        .catch(() => {});
    }, 200);
    return () => {
      cancelado = true;
      clearTimeout(id);
    };
  }, [q, raiz, version]);

  // Cerrar el menú contextual
  useEffect(() => {
    if (!menu) return;
    const cerrar = () => setMenu(null);
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && cerrar();
    window.addEventListener("pointerdown", cerrar);
    window.addEventListener("keydown", tecla);
    window.addEventListener("blur", cerrar);
    return () => {
      window.removeEventListener("pointerdown", cerrar);
      window.removeEventListener("keydown", tecla);
      window.removeEventListener("blur", cerrar);
    };
  }, [menu]);

  const alternar = (p: string) => {
    const s = new Set(abiertas);
    if (s.has(p)) s.delete(p);
    else s.add(p);
    guardarAbiertas(s);
  };

  const plegarTodo = () => guardarAbiertas(new Set());

  const abrirMenu = (
    e: React.MouseEvent,
    nodo: Nodo | null,
    padre: FileSystemDirectoryHandle,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      x: Math.min(e.clientX, window.innerWidth - 220),
      y: Math.min(e.clientY, window.innerHeight - 200),
      nodo,
      padre,
    });
  };

  // Redimensionar arrastrando el borde derecho
  const empezarResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = ancho;
    const mover = (ev: PointerEvent) =>
      onAncho(Math.max(MIN, Math.min(MAX, w0 + ev.clientX - x0)));
    const soltar = () => {
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
  };

  const fila =
    "group flex w-full items-center gap-1.5 rounded-md py-1 pr-1.5 text-left text-[13px] leading-tight";

  function renderNodo(n: Nodo, padre: FileSystemDirectoryHandle) {
    const { base, ext } = partirNombre(n);
    if (n.dir) {
      const abierta = abiertas.has(n.path);
      const d = n.handle as FileSystemDirectoryHandle;
      const actual = n.path === ruta;
      return (
        <li
          key={n.path}
          role="treeitem"
          aria-expanded={abierta}
          aria-selected={actual}
        >
          <div
            className={`${fila} pl-1 hover:bg-default${
              actual ? " text-foreground" : " text-foreground/85"
            }${resaltado("arbol:" + n.path)}`}
            {...origenProps(d, padre)}
            {...destinoProps("arbol:" + n.path, async () => d)}
            onContextMenu={(e) => abrirMenu(e, n, padre)}
          >
            <button
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              onClick={() => alternar(n.path)}
              onDoubleClick={() => onIrCarpeta(n.path)}
              title={n.path}
            >
              <ChevronRight
                className={`size-3.5 shrink-0 text-muted transition-transform ${
                  abierta ? "rotate-90" : ""
                }`}
              />
              <span className={`truncate${actual ? " font-semibold" : ""}`}>
                {base}
              </span>
            </button>
            <button
              className="shrink-0 rounded p-0.5 text-muted opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
              onClick={() => onIrCarpeta(n.path)}
              aria-label={`Mostrar ${n.nombre} en el explorador`}
              title="Mostrar en el explorador"
            >
              <FolderArrowRight className="size-3.5" />
            </button>
          </div>
          {abierta && (
            <ul
              role="group"
              className="ml-[11px] border-l border-border pl-1.5"
            >
              {renderRama(n.path, d)}
            </ul>
          )}
        </li>
      );
    }
    const esActivo = n.path === activo;
    return (
      <li key={n.path} role="treeitem" aria-selected={esActivo}>
        <button
          ref={esActivo ? activoRef : undefined}
          className={`${fila} pl-[22px] ${
            esActivo
              ? "bg-default font-semibold text-foreground"
              : "text-foreground/80 hover:bg-default hover:text-foreground"
          }`}
          onClick={() => onAbrir(n.path)}
          onContextMenu={(e) => abrirMenu(e, n, padre)}
          title={n.path}
          {...origenProps(n.handle, padre)}
        >
          <IconoArchivo tipo={n.tipo} />
          <span className="truncate">{base}</span>
          {ext && (
            <span className="ml-auto shrink-0 rounded bg-default px-1 text-[10px] uppercase text-muted">
              {ext}
            </span>
          )}
        </button>
      </li>
    );
  }

  function renderRama(p: string, d: FileSystemDirectoryHandle) {
    const lista = datos.get(p);
    if (!lista)
      return <li className="px-2 py-1 text-xs text-muted">Cargando…</li>;
    if (!lista.length)
      return <li className="px-2 py-1 text-xs italic text-muted">Vacía</li>;
    return lista.map((n) => renderNodo(n, d));
  }

  const nodoMenu = menu?.nodo;
  const itemMenu =
    "flex w-full items-center rounded-md px-3 py-1.5 text-left text-sm hover:bg-default";

  return (
    <aside
      className="relative flex h-full shrink-0 flex-col border-r border-border bg-surface"
      style={{ width: ancho }}
      aria-label="Archivos"
    >
      <div className="flex items-center gap-0.5 px-2 pb-1 pt-2">
        <button
          className="min-w-0 flex-1 truncate rounded-md px-1.5 py-1 text-left text-sm font-semibold hover:bg-default"
          onClick={() => onIrCarpeta("")}
          title="Ir a la raíz"
        >
          {raiz.name}
        </button>
        <BotonIcono
          etiqueta="Nueva carpeta"
          onClick={() => onAccion({ k: "carpeta", padre: raiz })}
        >
          <FolderPlus />
        </BotonIcono>
        <BotonIcono etiqueta="Plegar todo" onClick={plegarTodo}>
          <ChevronsCollapseVertical />
        </BotonIcono>
        <BotonIcono etiqueta="Ocultar panel" onClick={onOcultar}>
          <LayoutSideContentLeft />
        </BotonIcono>
      </div>

      <div className="px-2 pb-2">
        <label className="flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 focus-within:border-foreground/40">
          <Magnifier className="size-3.5 shrink-0 text-muted" />
          <input
            ref={buscador}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQ("")}
            placeholder="Buscar archivos…"
            aria-label="Buscar archivos"
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted"
          />
          {q && (
            <button
              onClick={() => {
                setQ("");
                buscador.current?.focus();
              }}
              aria-label="Limpiar búsqueda"
              className="text-muted hover:text-foreground"
            >
              <Xmark className="size-3.5" />
            </button>
          )}
        </label>
      </div>

      <div
        className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-1.5 pb-4${resaltado("arbol:")}`}
        {...destinoProps("arbol:", async () => raiz)}
        onContextMenu={(e) => abrirMenu(e, null, raiz)}
      >
        {resultados ? (
          resultados.length ? (
            <ul>
              {resultados.map((n) => {
                const carpeta = n.path.split("/").slice(0, -1).join("/");
                return (
                  <li key={n.path}>
                    <button
                      className={`${fila} pl-1.5 hover:bg-default${
                        n.path === activo ? " bg-default font-semibold" : ""
                      }`}
                      onClick={() =>
                        n.dir ? onIrCarpeta(n.path) : onAbrir(n.path)
                      }
                      onContextMenu={(e) => abrirMenu(e, n, n.padre)}
                      title={n.path}
                    >
                      {n.dir ? (
                        <FolderArrowRight className="size-3.5 shrink-0 text-muted" />
                      ) : (
                        <IconoArchivo tipo={n.tipo} />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{n.nombre}</span>
                        {carpeta && (
                          <span className="block truncate text-[11px] text-muted">
                            {carpeta}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-2 py-1 text-xs text-muted">Sin resultados</p>
          )
        ) : (
          <ul role="tree" aria-label={raiz.name}>
            {renderRama("", raiz)}
          </ul>
        )}
      </div>

      {/* borde para redimensionar */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Cambiar ancho del panel"
        onPointerDown={empezarResize}
        onDoubleClick={() => onAncho(280)}
        className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize hover:bg-foreground/10"
      />

      {menu && (
        <div
          role="menu"
          className="fixed z-50 min-w-48 rounded-xl border border-border bg-surface p-1 shadow-lg"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {(() => {
            const cerrarY = (fn: () => void) => () => {
              setMenu(null);
              fn();
            };
            if (!nodoMenu)
              return (
                <button
                  role="menuitem"
                  className={itemMenu}
                  onClick={cerrarY(() =>
                    onAccion({ k: "carpeta", padre: raiz }),
                  )}
                >
                  Nueva carpeta
                </button>
              );
            return (
              <>
                {nodoMenu.dir ? (
                  <>
                    <button
                      role="menuitem"
                      className={itemMenu}
                      onClick={cerrarY(() => onIrCarpeta(nodoMenu.path))}
                    >
                      Mostrar en el explorador
                    </button>
                    <button
                      role="menuitem"
                      className={itemMenu}
                      onClick={cerrarY(() =>
                        onAccion({
                          k: "carpeta",
                          padre: nodoMenu.handle as FileSystemDirectoryHandle,
                        }),
                      )}
                    >
                      Nueva carpeta dentro
                    </button>
                  </>
                ) : (
                  <button
                    role="menuitem"
                    className={itemMenu}
                    onClick={cerrarY(() => onAbrir(nodoMenu.path))}
                  >
                    Abrir
                  </button>
                )}
                <button
                  role="menuitem"
                  className={itemMenu}
                  onClick={cerrarY(() =>
                    onAccion({
                      k: "renombrar",
                      padre: menu.padre,
                      h: nodoMenu.handle,
                      actual: partirNombre({ ...nodoMenu, tipo: "md" }).base,
                    }),
                  )}
                >
                  Renombrar
                </button>
                <div className="my-1 h-px bg-border" />
                <button
                  role="menuitem"
                  className={`${itemMenu} text-danger`}
                  onClick={cerrarY(() =>
                    onAccion({
                      k: "borrar",
                      padre: menu.padre,
                      nombre: nodoMenu.nombre,
                      texto: nodoMenu.dir
                        ? `La carpeta "${nodoMenu.nombre}" y todo su contenido se eliminarán de tu disco.`
                        : `"${nodoMenu.nombre}" se eliminará de tu disco.`,
                    }),
                  )}
                >
                  Borrar
                </button>
              </>
            );
          })()}
        </div>
      )}
    </aside>
  );
}

function BotonIcono({
  etiqueta,
  onClick,
  children,
}: {
  etiqueta: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={etiqueta}
      title={etiqueta}
      className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-default hover:text-foreground [&>svg]:size-4"
    >
      {children}
    </button>
  );
}
