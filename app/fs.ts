import { marked } from "marked";

export type Tipo = "html" | "pdf" | "md" | "docx" | "img" | "texto" | "otro";

export type Archivo = {
  nombre: string; // sin extensión
  archivo: string; // nombre real con extensión
  ext: string; // ".html", ".json"… (puede estar vacía)
  path: string; // ruta relativa dentro de la carpeta raíz
  titulo: string;
  tipo: Tipo;
  fecha: number;
  size: number;
  handle: FileSystemFileHandle;
  html?: string; // contenido original (html) o renderizado (md)
  htmlVista?: string; // html con css, imágenes y scripts locales incrustados (solo para mostrar)
  raiz?: FileSystemDirectoryHandle;
  extracto?: string; // primeras líneas (solo texto)
};

export type Carpeta = {
  nombre: string;
  path: string;
  items: number;
  handle: FileSystemDirectoryHandle;
};

const IMG = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg"]);
const TEXTO = new Set([
  "txt", "json", "jsonc", "css", "scss", "sass", "less", "js", "jsx", "mjs", "cjs",
  "ts", "tsx", "py", "rb", "go", "rs", "java", "kt", "swift", "c", "h", "cpp", "hpp",
  "cs", "php", "sh", "bash", "zsh", "bat", "cmd", "ps1", "yml", "yaml", "toml", "ini",
  "cfg", "conf", "env", "xml", "csv", "tsv", "log", "sql", "vue", "svelte", "astro",
  "tex", "r", "lua", "dart", "gradle", "properties", "gitignore", "editorconfig",
  "mdx", "rst", "diff", "patch",
]);
const NOMBRES_TEXTO = new Set([
  "dockerfile", "makefile", "license", "readme", "changelog", "procfile", "gemfile",
]);

export function extDe(nombre: string): string {
  const i = nombre.lastIndexOf(".");
  return i > 0 ? nombre.slice(i) : "";
}

export function tipoDe(nombre: string): Tipo {
  const e = extDe(nombre).slice(1).toLowerCase();
  if (e === "html" || e === "htm") return "html";
  if (e === "pdf") return "pdf";
  if (e === "docx") return "docx";
  if (e === "md" || e === "markdown") return "md";
  if (IMG.has(e)) return "img";
  if (TEXTO.has(e)) return "texto";
  if (!e && (nombre.startsWith(".") || NOMBRES_TEXTO.has(nombre.toLowerCase())))
    return "texto";
  return "otro";
}

export function limpiar(s: string): string {
  return s
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120);
}

export function tituloDe(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const t = m?.[1]
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return t || null;
}

// quita el bloque YAML (---) del inicio, típico de Obsidian
const sinFrontmatter = (md: string) =>
  md.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, "");

export function tituloMd(md: string): string | null {
  const m = sinFrontmatter(md).match(/^#{1,6}\s+(.+?)\s*#*\s*$/m);
  return m?.[1].replace(/[*_`]/g, "").trim() || null;
}

export function mdAHtml(md: string): string {
  const cuerpo = marked.parse(sinFrontmatter(md), { async: false });
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${(tituloMd(md) ?? "").replace(/</g, "&lt;")}</title><style>
:root{color-scheme:light dark}
body{font:16px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif;max-width:48rem;margin:0 auto;padding:2rem 1.25rem;background:#fff;color:#111}
@media(prefers-color-scheme:dark){body{background:#000;color:#eee}pre,code{background:#1a1a1a!important}th,td,blockquote,hr,pre{border-color:#333!important}a{color:#9cf}}
h1,h2,h3{line-height:1.25}img{max-width:100%}a{color:#06c}
pre{background:#f4f4f4;padding:1rem;border-radius:.75rem;overflow:auto;border:1px solid #ddd}
code{background:#f4f4f4;padding:.15em .35em;border-radius:.4em;font-size:.9em}pre code{padding:0;background:none}
blockquote{margin:1rem 0;padding:.25rem 1rem;border-left:4px solid #ccc;color:#666}
table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:.4rem .7rem}hr{border:0;border-top:1px solid #ccc}
</style></head><body>${cuerpo}</body></html>`;
}

// Convierte un .docx a una página HTML (se muestra en un iframe sin scripts)
export async function docxAHtml(file: Blob): Promise<string> {
  const mod = await import("mammoth/mammoth.browser.min.js");
  const mammoth = mod.default ?? mod;
  const r = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
body{font:16px/1.6 Georgia,"Times New Roman",serif;max-width:48rem;margin:0 auto;padding:2.5rem 1.5rem;background:#fff;color:#111}
img{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:.35rem .6rem;vertical-align:top}
h1,h2,h3,h4{line-height:1.25}a{color:#06c}blockquote{margin:1rem 0;padding-left:1rem;border-left:4px solid #ccc;color:#555}
</style></head><body>${r.value}</body></html>`;
}

/* ---------- Acceso a la carpeta del usuario ---------- */

type DirConPermisos = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
};

export const soportado = () =>
  typeof window !== "undefined" && "showDirectoryPicker" in window;

export function elegirCarpeta(): Promise<FileSystemDirectoryHandle> {
  return (
    window as unknown as {
      showDirectoryPicker(o: {
        mode: "readwrite";
      }): Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker({ mode: "readwrite" });
}

export async function permiso(
  h: FileSystemDirectoryHandle,
  pedir: boolean,
): Promise<boolean> {
  const p = h as DirConPermisos;
  const o = { mode: "readwrite" as const };
  if ((await p.queryPermission(o)) === "granted") return true;
  return pedir ? (await p.requestPermission(o)) === "granted" : false;
}

// Guardamos el handle de la carpeta en IndexedDB para recordarla entre visitas
const DB = "biblioteca-html-carpeta";
const STORE = "handles";

function abrirDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function guardarRaiz(h: FileSystemDirectoryHandle) {
  const db = await abrirDb();
  await new Promise<void>((res, rej) => {
    const t = db.transaction(STORE, "readwrite");
    t.objectStore(STORE).put(h, "raiz");
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}

export async function leerRaiz(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await abrirDb();
    return await new Promise((res, rej) => {
      const r = db.transaction(STORE).objectStore(STORE).get("raiz");
      r.onsuccess = () => res((r.result as FileSystemDirectoryHandle) ?? null);
      r.onerror = () => rej(r.error);
    });
  } catch {
    return null;
  }
}

export async function olvidarRaiz() {
  try {
    const db = await abrirDb();
    db.transaction(STORE, "readwrite").objectStore(STORE).delete("raiz");
  } catch {}
}

async function* hijos(dir: FileSystemDirectoryHandle) {
  const it = (
    dir as unknown as { values(): AsyncIterable<FileSystemHandle> }
  ).values();
  for await (const h of it) yield h;
}

// carpetas que nunca se muestran (enormes o internas)
const IGNORADAS = new Set([".git", "node_modules", ".next"]);
const visible = (h: FileSystemHandle) =>
  !(h.kind === "directory" && IGNORADAS.has(h.name));

async function contar(dir: FileSystemDirectoryHandle) {
  let n = 0;
  for await (const x of hijos(dir)) if (visible(x)) n++;
  return n;
}

export async function abrirRuta(
  raiz: FileSystemDirectoryHandle,
  ruta: string,
): Promise<FileSystemDirectoryHandle> {
  let d = raiz;
  for (const s of ruta.split("/").filter(Boolean))
    d = await d.getDirectoryHandle(s);
  return d;
}

/** Firma barata del contenido de una carpeta: sirve para detectar cambios en el disco. */
export async function firma(dir: FileSystemDirectoryHandle): Promise<string> {
  const partes: string[] = [];
  for await (const h of hijos(dir)) {
    if (!visible(h)) continue;
    if (h.kind === "directory") {
      partes.push(`${h.name}/${await contar(h as FileSystemDirectoryHandle)}`);
    } else {
      const f = await (h as FileSystemFileHandle).getFile();
      partes.push(`${h.name}:${f.lastModified}:${f.size}`);
    }
  }
  return partes.sort().join("|");
}

/* ---------- Recursos locales (css, imágenes, scripts) ---------- */

const MIME: Record<string, string> = {
  css: "text/css", js: "text/javascript", mjs: "text/javascript",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon",
  svg: "image/svg+xml", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf",
  otf: "font/otf",
};
const MAX_RECURSO = 5 * 1024 * 1024;

const esLocal = (u: string) =>
  !!u && !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u.trim());

// Resuelve una ruta relativa al archivo `desde` (ruta dentro de la raíz) y devuelve su File
async function leerRelativo(
  raiz: FileSystemDirectoryHandle,
  desde: string,
  rel: string,
  deps?: Map<string, number>,
): Promise<{ file: File; path: string } | null> {
  try {
    let limpio = rel.trim().split(/[?#]/)[0];
    try {
      limpio = decodeURI(limpio);
    } catch {}
    const partes = limpio.startsWith("/") ? [] : desde.split("/").slice(0, -1);
    for (const s of limpio.split("/")) {
      if (!s || s === ".") continue;
      if (s === "..") partes.pop();
      else partes.push(s);
    }
    const nombre = partes.pop();
    if (!nombre) return null;
    let d = raiz;
    for (const s of partes) d = await d.getDirectoryHandle(s);
    const file = await (await d.getFileHandle(nombre)).getFile();
    if (file.size > MAX_RECURSO) return null;
    const ruta = [...partes, nombre].join("/");
    deps?.set(ruta, file.lastModified);
    return { file, path: ruta };
  } catch {
    return null;
  }
}

function aDataUri(file: File): Promise<string> {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const tipo = file.type || MIME[ext] || "application/octet-stream";
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res((r.result as string).replace(/^data:[^;,]*/, `data:${tipo}`));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

async function reemplazar(
  texto: string,
  re: RegExp,
  fn: (m: RegExpExecArray) => Promise<string>,
): Promise<string> {
  const ms = Array.from(texto.matchAll(re)) as RegExpExecArray[];
  const out = await Promise.all(ms.map(fn));
  let i = 0;
  return texto.replace(re, () => out[i++]);
}

const atributo = (tag: string, nombre: string) => {
  const m = tag.match(
    new RegExp(`\b${nombre}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, "i"),
  );
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
};

async function incrustarCss(
  css: string,
  raiz: FileSystemDirectoryHandle,
  path: string,
  deps?: Map<string, number>,
): Promise<string> {
  return reemplazar(
    css,
    /url\(\s*(['"]?)([^)'"]+)\1\s*\)/g,
    async (m) => {
      if (!esLocal(m[2])) return m[0];
      const r = await leerRelativo(raiz, path, m[2], deps);
      return r ? `url("${await aDataUri(r.file)}")` : m[0];
    },
  );
}

/** Incrusta en el html los css, imágenes y scripts locales para que se vea igual que en el navegador. */
export async function resolverRecursos(
  html: string,
  raiz: FileSystemDirectoryHandle,
  path: string,
  deps?: Map<string, number>,
): Promise<string> {
  if (!/<(link|img|script)\b|url\(/i.test(html)) return html;
  let out = await reemplazar(html, /<link\b[^>]*>/gi, async (m) => {
    const tag = m[0];
    const href = atributo(tag, "href");
    if (!/stylesheet/i.test(atributo(tag, "rel") ?? "") || !href || !esLocal(href))
      return tag;
    const r = await leerRelativo(raiz, path, href, deps);
    if (!r) return tag;
    const css = await incrustarCss(await r.file.text(), raiz, r.path, deps);
    return `<style data-href="${href}">${css.replace(/<\/style/gi, "<\/style")}</style>`;
  });
  out = await reemplazar(out, /<style\b[^>]*>[\s\S]*?<\/style>/gi, (m) =>
    incrustarCss(m[0], raiz, path, deps),
  );
  out = await reemplazar(
    out,
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
    async (m) => {
      if (!esLocal(m[3])) return m[0];
      const r = await leerRelativo(raiz, path, m[3], deps);
      return r ? `${m[1]}${m[2]}${await aDataUri(r.file)}${m[2]}` : m[0];
    },
  );
  out = await reemplazar(
    out,
    /<script\b([^>]*)>\s*<\/script>/gi,
    async (m) => {
      const src = atributo(m[0], "src");
      if (!src || !esLocal(src)) return m[0];
      const r = await leerRelativo(raiz, path, src, deps);
      if (!r) return m[0];
      const attrs = m[1].replace(/\s*\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, "");
      const code = (await r.file.text()).replace(/<\/script/gi, "<\/script");
      return `<script${attrs}>${code}</script>`;
    },
  );
  return out;
}

/** true si algún recurso leído antes cambió en disco o desapareció. */
export async function depsCambiaron(
  raiz: FileSystemDirectoryHandle,
  deps: Map<string, number>,
): Promise<boolean> {
  for (const [ruta, mtime] of deps) {
    try {
      const partes = ruta.split("/");
      const nombre = partes.pop() as string;
      let d = raiz;
      for (const s of partes) d = await d.getDirectoryHandle(s);
      const f = await (await d.getFileHandle(nombre)).getFile();
      if (f.lastModified !== mtime) return true;
    } catch {
      return true;
    }
  }
  return false;
}

export async function listar(
  dir: FileSystemDirectoryHandle,
  base: string,
  raiz?: FileSystemDirectoryHandle,
) {
  const carpetas: Carpeta[] = [];
  const archivos: Archivo[] = [];
  for await (const h of hijos(dir)) {
    if (!visible(h)) continue;
    const path = base ? `${base}/${h.name}` : h.name;
    if (h.kind === "directory") {
      carpetas.push({
        nombre: h.name,
        path,
        items: await contar(h as FileSystemDirectoryHandle),
        handle: h as FileSystemDirectoryHandle,
      });
    } else {
      const handle = h as FileSystemFileHandle;
      const file = await handle.getFile();
      const tipo = tipoDe(h.name);
      const ext = extDe(h.name);
      const nombre = ext ? h.name.slice(0, -ext.length) : h.name;
      let titulo = h.name;
      let html: string | undefined;
      let htmlVista: string | undefined;
      let extracto: string | undefined;
      if (tipo === "md") {
        const t = await file.text();
        titulo = tituloMd(t) ?? nombre;
        html = mdAHtml(t);
      } else if (tipo === "html") {
        const t = await file.text();
        titulo = tituloDe(t) ?? nombre;
        html = t;
        if (raiz) htmlVista = await resolverRecursos(t, raiz, path).catch(() => t);
      } else if (tipo === "pdf" || tipo === "docx") {
        titulo = nombre;
      } else if (tipo === "texto") {
        extracto = await file.slice(0, 700).text();
      }
      archivos.push({
        nombre,
        archivo: h.name,
        ext,
        path,
        titulo,
        tipo,
        fecha: file.lastModified,
        size: file.size,
        handle,
        html,
        htmlVista,
        raiz,
        extracto,
      });
    }
  }
  carpetas.sort((a, b) =>
    a.nombre.localeCompare(b.nombre, "es", {
      sensitivity: "base",
      numeric: true,
    }),
  );
  archivos.sort((a, b) =>
    a.archivo.localeCompare(b.archivo, "es", {
      sensitivity: "base",
      numeric: true,
    }),
  );
  return { carpetas, archivos };
}

export type Nodo = {
  nombre: string; // nombre real (con extensión)
  path: string;
  dir: boolean;
  tipo?: Tipo;
  handle: FileSystemHandle;
};

const comparar = (a: string, b: string) =>
  a.localeCompare(b, "es", { sensitivity: "base", numeric: true });

/** Listado ligero (solo nombres, sin leer archivos) para el árbol lateral. */
export async function listarNombres(
  dir: FileSystemDirectoryHandle,
  base: string,
): Promise<Nodo[]> {
  const out: Nodo[] = [];
  for await (const h of hijos(dir)) {
    if (!visible(h)) continue;
    out.push({
      nombre: h.name,
      path: base ? `${base}/${h.name}` : h.name,
      dir: h.kind === "directory",
      tipo: h.kind === "file" ? tipoDe(h.name) : undefined,
      handle: h,
    });
  }
  return out.sort((a, b) =>
    a.dir !== b.dir ? (a.dir ? -1 : 1) : comparar(a.nombre, b.nombre),
  );
}

/** Busca por nombre en toda la carpeta (recursivo, con límite de resultados). */
export async function buscarNombres(
  raiz: FileSystemDirectoryHandle,
  texto: string,
  max = 200,
  cancelado: () => boolean = () => false,
): Promise<(Nodo & { padre: FileSystemDirectoryHandle })[]> {
  const q = texto.toLowerCase();
  const out: (Nodo & { padre: FileSystemDirectoryHandle })[] = [];
  const pila: [FileSystemDirectoryHandle, string][] = [[raiz, ""]];
  while (pila.length && out.length < max && !cancelado()) {
    const [d, base] = pila.shift()!;
    for (const n of await listarNombres(d, base)) {
      if (n.nombre.toLowerCase().includes(q)) out.push({ ...n, padre: d });
      if (n.dir) pila.push([n.handle as FileSystemDirectoryHandle, n.path]);
      if (out.length >= max) break;
    }
  }
  return out;
}

export async function leerTexto(h: FileSystemFileHandle): Promise<string> {
  return (await h.getFile()).text();
}

export async function guardarTexto(h: FileSystemFileHandle, texto: string) {
  const w = await h.createWritable();
  await w.write(texto);
  await w.close();
}

async function existe(dir: FileSystemDirectoryHandle, nombre: string) {
  for (const f of [
    () => dir.getFileHandle(nombre),
    () => dir.getDirectoryHandle(nombre),
  ]) {
    try {
      await f();
      return true;
    } catch {}
  }
  return false;
}

export async function crearCarpeta(
  padre: FileSystemDirectoryHandle,
  nombre: string,
) {
  const n = limpiar(nombre);
  if (!n) throw new Error("Nombre inválido");
  if (await existe(padre, n)) throw new Error("Ya existe uno con ese nombre");
  await padre.getDirectoryHandle(n, { create: true });
}

async function copiarArchivo(
  f: FileSystemFileHandle,
  destino: FileSystemDirectoryHandle,
  nombre: string,
) {
  const w = await (
    await destino.getFileHandle(nombre, { create: true })
  ).createWritable();
  await w.write(await f.getFile());
  await w.close();
}

async function copiarDir(
  origen: FileSystemDirectoryHandle,
  destinoPadre: FileSystemDirectoryHandle,
  nombre: string,
) {
  const d = await destinoPadre.getDirectoryHandle(nombre, { create: true });
  for await (const h of hijos(origen)) {
    if (h.kind === "directory")
      await copiarDir(h as FileSystemDirectoryHandle, d, h.name);
    else await copiarArchivo(h as FileSystemFileHandle, d, h.name);
  }
}

export async function renombrar(
  padre: FileSystemDirectoryHandle,
  h: FileSystemHandle,
  nuevoNombre: string,
) {
  const ext = h.kind === "file" ? extDe(h.name) : "";
  let escrito = nuevoNombre.trim();
  if (ext && escrito.toLowerCase().endsWith(ext.toLowerCase()))
    escrito = escrito.slice(0, -ext.length);
  const base = limpiar(escrito);
  if (!base) throw new Error("Nombre inválido");
  const nuevo = base + ext;
  if (nuevo === h.name) return;
  if (await existe(padre, nuevo))
    throw new Error("Ya existe uno con ese nombre");
  const mover = (
    h as unknown as { move?: (n: string) => Promise<void> }
  ).move;
  if (mover) {
    try {
      await mover.call(h, nuevo);
      return;
    } catch {}
  }
  // Alternativa si el navegador no soporta mover: copiar y borrar el original
  if (h.kind === "file")
    await copiarArchivo(h as FileSystemFileHandle, padre, nuevo);
  else await copiarDir(h as FileSystemDirectoryHandle, padre, nuevo);
  await padre.removeEntry(h.name, { recursive: true });
}

export async function borrar(padre: FileSystemDirectoryHandle, nombre: string) {
  await padre.removeEntry(nombre, { recursive: true });
}

/* ---------- Arrastrar y soltar ---------- */

async function nombreLibre(dir: FileSystemDirectoryHandle, nombre: string) {
  if (!(await existe(dir, nombre))) return nombre;
  const ext = extDe(nombre);
  const base = ext ? nombre.slice(0, -ext.length) : nombre;
  for (let i = 2; ; i++) {
    const n = `${base} (${i})${ext}`;
    if (!(await existe(dir, n))) return n;
  }
}

/** Copia un archivo o carpeta externo dentro de `dest` (si el nombre existe, añade " (2)"). */
export async function importar(
  dest: FileSystemDirectoryHandle,
  h: FileSystemHandle,
) {
  const n = await nombreLibre(dest, h.name);
  if (h.kind === "file") await copiarArchivo(h as FileSystemFileHandle, dest, n);
  else await copiarDir(h as FileSystemDirectoryHandle, dest, n);
}

/** Importa un File suelto (alternativa cuando el navegador no da el handle). */
export async function importarFile(dest: FileSystemDirectoryHandle, f: File) {
  const n = await nombreLibre(dest, f.name);
  const w = await (await dest.getFileHandle(n, { create: true })).createWritable();
  await w.write(f);
  await w.close();
}

/** Mueve un archivo o carpeta de la carpeta `padre` a `dest`. */
export async function mover(
  padre: FileSystemDirectoryHandle,
  h: FileSystemHandle,
  dest: FileSystemDirectoryHandle,
) {
  if (await padre.isSameEntry(dest)) return;
  if (h.kind === "directory") {
    const ruta = await (h as FileSystemDirectoryHandle).resolve(dest);
    if (ruta) throw new Error("No puedes mover una carpeta dentro de sí misma");
  }
  if (await existe(dest, h.name))
    throw new Error(`Ya existe "${h.name}" en la carpeta de destino`);
  const mv = (
    h as unknown as { move?: (d: FileSystemDirectoryHandle) => Promise<void> }
  ).move;
  if (mv) {
    try {
      await mv.call(h, dest);
      return;
    } catch {}
  }
  // Alternativa si el navegador no soporta mover: copiar y borrar el original
  if (h.kind === "file")
    await copiarArchivo(h as FileSystemFileHandle, dest, h.name);
  else await copiarDir(h as FileSystemDirectoryHandle, dest, h.name);
  await padre.removeEntry(h.name, { recursive: true });
}
