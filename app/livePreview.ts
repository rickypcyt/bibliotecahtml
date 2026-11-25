import { syntaxTree } from "@codemirror/language";
import { StateField, type EditorState, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

/* Live preview estilo Obsidian: la sintaxis Markdown se oculta salvo donde está el cursor. */

class HrWidget extends WidgetType {
  toDOM() {
    const e = document.createElement("span");
    e.className = "cm-md-hr";
    return e;
  }
}

class TextoWidget extends WidgetType {
  constructor(
    readonly texto: string,
    readonly clase: string,
  ) {
    super();
  }
  eq(o: TextoWidget) {
    return o.texto === this.texto && o.clase === this.clase;
  }
  toDOM() {
    const e = document.createElement("span");
    e.className = this.clase;
    e.textContent = this.texto;
    return e;
  }
}

class ImagenWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }
  eq(o: ImagenWidget) {
    return o.src === this.src && o.alt === this.alt;
  }
  toDOM() {
    const img = document.createElement("img");
    img.src = this.src;
    img.alt = this.alt;
    img.className = "cm-md-img";
    return img;
  }
}

const ocultar = Decoration.replace({});

function construir(view: EditorView): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const out: Range<Decoration>[] = [];

  const toca = (from: number, to: number) =>
    state.selection.ranges.some((r) => r.to >= from && r.from <= to);
  const tocaLinea = (from: number, to: number) =>
    toca(doc.lineAt(from).from, doc.lineAt(to).to);

  const lineas = (from: number, to: number, clase: string) => {
    for (let l = doc.lineAt(from).number; l <= doc.lineAt(to).number; l++)
      out.push(Decoration.line({ class: clase }).range(doc.line(l).from));
  };
  const marcar = (from: number, to: number, clase: string) => {
    if (from < to) out.push(Decoration.mark({ class: clase }).range(from, to));
  };
  const esconder = (from: number, to: number) => {
    if (from < to) out.push(ocultar.range(from, to));
  };

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (n) => {
        const name = n.name;
        if (name === "Table") {
          lineas(n.from, n.to, "cm-md-tablaraw");
          return false;
        }
        const heading = name.match(/^ATXHeading([1-6])$/);
        if (heading) {
          lineas(n.from, n.from, `cm-md-h${heading[1]}`);
        } else if (name === "SetextHeading1" || name === "SetextHeading2") {
          lineas(n.from, n.to, name === "SetextHeading1" ? "cm-md-h1" : "cm-md-h2");
        } else if (name === "HeaderMark") {
          if (n.node.parent?.name.startsWith("ATXHeading") && !tocaLinea(n.from, n.to)) {
            const finLinea = doc.lineAt(n.to).to;
            esconder(n.from, Math.min(n.to + 1, finLinea));
          }
        } else if (name === "StrongEmphasis") marcar(n.from, n.to, "cm-md-bold");
        else if (name === "Emphasis") marcar(n.from, n.to, "cm-md-italic");
        else if (name === "Strikethrough") marcar(n.from, n.to, "cm-md-strike");
        else if (name === "InlineCode") marcar(n.from, n.to, "cm-md-code");
        else if (
          name === "EmphasisMark" ||
          name === "StrikethroughMark" ||
          (name === "CodeMark" && n.node.parent?.name === "InlineCode")
        ) {
          const p = n.node.parent;
          if (p && !toca(p.from, p.to)) esconder(n.from, n.to);
        } else if (name === "Link") {
          marcar(n.from, n.to, "cm-md-link");
        } else if (name === "LinkMark" || name === "URL" || name === "LinkTitle") {
          const p = n.node.parent;
          if (p?.name === "Link" && !toca(p.from, p.to)) esconder(n.from, n.to);
        } else if (name === "Image") {
          if (!toca(n.from, n.to)) {
            const urlNode = n.node.getChild("URL");
            const url = urlNode ? doc.sliceString(urlNode.from, urlNode.to) : "";
            if (/^(https?:|data:image\/)/i.test(url)) {
              const alt = doc.sliceString(n.from, n.to).match(/^!\[([^\]]*)\]/)?.[1] ?? "";
              out.push(
                Decoration.replace({ widget: new ImagenWidget(url, alt) }).range(
                  n.from,
                  n.to,
                ),
              );
            }
          }
        } else if (name === "Blockquote") {
          lineas(n.from, n.to, "cm-md-quote");
        } else if (name === "QuoteMark") {
          if (!tocaLinea(n.from, n.to))
            esconder(n.from, Math.min(n.to + 1, doc.lineAt(n.to).to));
        } else if (name === "ListMark") {
          const lista = n.node.parent?.parent?.name;
          const marca = doc.sliceString(n.from, n.to);
          if (lista === "BulletList" && /^[-*+]$/.test(marca) && !tocaLinea(n.from, n.to))
            out.push(
              Decoration.replace({ widget: new TextoWidget("•", "cm-md-bullet") }).range(
                n.from,
                n.to,
              ),
            );
        } else if (name === "TaskMarker") {
          if (!tocaLinea(n.from, n.to)) {
            const hecho = /x/i.test(doc.sliceString(n.from, n.to));
            out.push(
              Decoration.replace({
                widget: new TextoWidget(hecho ? "☑" : "☐", "cm-md-task"),
              }).range(n.from, n.to),
            );
          }
        } else if (name === "HorizontalRule") {
          if (!tocaLinea(n.from, n.to))
            out.push(Decoration.replace({ widget: new HrWidget() }).range(n.from, n.to));
        } else if (name === "FencedCode" || name === "CodeBlock") {
          lineas(n.from, n.to, "cm-md-codeblock");
        }
      },
    });
  }
  return Decoration.set(out, true);
}

/* ---------- Tablas ---------- */

function celdas(linea: string): string[] {
  let t = linea.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "\\" && t[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (c === "|") {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

// Mini render de Markdown en línea, construido con nodos DOM (sin innerHTML: es seguro)
function enLinea(texto: string, padre: Node) {
  const re =
    /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*]+\*|_[^_]+_)|(~~[^~]+~~)|(\[[^\]]+\]\([^)\s]+\))/g;
  let ult = 0;
  for (const m of texto.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > ult) padre.appendChild(document.createTextNode(texto.slice(ult, i)));
    const t = m[0];
    if (m[1]) {
      const e = document.createElement("code");
      e.textContent = t.slice(1, -1);
      padre.appendChild(e);
    } else if (m[2]) {
      const e = document.createElement("strong");
      enLinea(t.slice(2, -2), e);
      padre.appendChild(e);
    } else if (m[3]) {
      const e = document.createElement("em");
      enLinea(t.slice(1, -1), e);
      padre.appendChild(e);
    } else if (m[4]) {
      const e = document.createElement("del");
      enLinea(t.slice(2, -2), e);
      padre.appendChild(e);
    } else if (m[5]) {
      const mm = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      const e = document.createElement("a");
      if (mm) {
        enLinea(mm[1], e);
        if (/^https?:/i.test(mm[2])) {
          e.href = mm[2];
          e.target = "_blank";
          e.rel = "noopener noreferrer";
        }
      }
      padre.appendChild(e);
    }
    ult = i + t.length;
  }
  if (ult < texto.length) padre.appendChild(document.createTextNode(texto.slice(ult)));
}

function celda(texto: string, el: HTMLElement) {
  texto.split(/<br\s*\/?>/i).forEach((parte, i) => {
    if (i > 0) el.appendChild(document.createElement("br"));
    enLinea(parte, el);
  });
}

class TablaWidget extends WidgetType {
  constructor(readonly texto: string) {
    super();
  }
  eq(o: TablaWidget) {
    return o.texto === this.texto;
  }
  toDOM(view: EditorView) {
    const lineas = this.texto.split("\n");
    const cab = celdas(lineas[0] ?? "");
    const alin = celdas(lineas[1] ?? "").map((c) =>
      /^:-+:$/.test(c) ? "center" : /^-+:$/.test(c) ? "right" : /^:-+$/.test(c) ? "left" : "",
    );
    const wrap = document.createElement("div");
    wrap.className = "cm-md-tabla";
    const tabla = document.createElement("table");
    const thead = tabla.createTHead().insertRow();
    cab.forEach((c, i) => {
      const th = document.createElement("th");
      if (alin[i]) th.style.textAlign = alin[i];
      celda(c, th);
      thead.appendChild(th);
    });
    const tbody = tabla.createTBody();
    for (const l of lineas.slice(2)) {
      const fila = tbody.insertRow();
      const cs = celdas(l);
      for (let i = 0; i < cab.length; i++) {
        const td = fila.insertCell();
        if (alin[i]) td.style.textAlign = alin[i];
        celda(cs[i] ?? "", td);
      }
    }
    wrap.appendChild(tabla);
    // al hacer clic se entra al texto de la tabla para editarla
    wrap.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("a")) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(wrap) } });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

function construirTablas(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    enter: (n) => {
      if (n.name !== "Table") return;
      if (n.node.parent?.name !== "Document") return false;
      const from = state.doc.lineAt(n.from).from;
      const to = state.doc.lineAt(n.to).to;
      // si el cursor está dentro, se muestra el texto crudo para poder editarla
      if (state.selection.ranges.some((r) => r.to >= from && r.from <= to)) return false;
      out.push(
        Decoration.replace({
          widget: new TablaWidget(state.doc.sliceString(from, to)),
          block: true,
        }).range(from, to),
      );
      return false;
    },
  });
  return Decoration.set(out, true);
}

const campoTablas = StateField.define<DecorationSet>({
  create: construirTablas,
  update(v, tr) {
    return tr.docChanged ||
      tr.selection ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState)
      ? construirTablas(tr.state)
      : v;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = construir(view);
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        syntaxTree(u.state) !== syntaxTree(u.startState)
      )
        this.decorations = construir(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

const tema = EditorView.baseTheme({
  "&": { height: "100%" },
  ".cm-scroller": { fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif" },
  ".cm-content": { maxWidth: "52rem", margin: "0 auto", padding: "2rem 1.5rem", lineHeight: "1.75" },
  ".cm-md-h1": { fontSize: "2em", fontWeight: "700", lineHeight: "1.3" },
  ".cm-md-h2": { fontSize: "1.6em", fontWeight: "700", lineHeight: "1.3" },
  ".cm-md-h3": { fontSize: "1.3em", fontWeight: "700" },
  ".cm-md-h4": { fontSize: "1.15em", fontWeight: "700" },
  ".cm-md-h5, .cm-md-h6": { fontWeight: "700" },
  ".cm-md-bold": { fontWeight: "700" },
  ".cm-md-italic": { fontStyle: "italic" },
  ".cm-md-strike": { textDecoration: "line-through", opacity: "0.7" },
  ".cm-md-code": {
    fontFamily: "ui-monospace, Menlo, Consolas, monospace",
    background: "rgba(128,128,128,0.2)",
    borderRadius: "4px",
    padding: "0 0.25em",
    fontSize: "0.9em",
  },
  ".cm-md-codeblock": {
    fontFamily: "ui-monospace, Menlo, Consolas, monospace",
    background: "rgba(128,128,128,0.14)",
    fontSize: "0.9em",
    lineHeight: "1.5",
  },
  ".cm-md-quote": {
    borderLeft: "3px solid rgba(128,128,128,0.6)",
    paddingLeft: "1em",
    opacity: "0.85",
  },
  ".cm-md-link": { color: "#3b82f6", textDecoration: "underline" },
  ".cm-md-hr": {
    display: "inline-block",
    width: "100%",
    borderTop: "1px solid rgba(128,128,128,0.6)",
    verticalAlign: "middle",
  },
  ".cm-md-bullet": { display: "inline-block", width: "1em", textAlign: "center" },
  ".cm-md-task": { display: "inline-block", marginRight: "0.15em" },
  ".cm-md-img": { maxWidth: "100%", display: "block", borderRadius: "8px" },
  ".cm-md-tablaraw": {
    fontFamily: "ui-monospace, Menlo, Consolas, monospace",
    fontSize: "0.9em",
    background: "rgba(128,128,128,0.1)",
  },
  ".cm-md-tabla": { overflowX: "auto", margin: "0.5rem 0", cursor: "text" },
  ".cm-md-tabla table": { borderCollapse: "collapse", width: "auto", minWidth: "50%" },
  ".cm-md-tabla th, .cm-md-tabla td": {
    border: "1px solid rgba(128,128,128,0.5)",
    padding: "0.4rem 0.75rem",
    textAlign: "left",
    verticalAlign: "top",
  },
  ".cm-md-tabla th": { background: "rgba(128,128,128,0.18)", fontWeight: "700" },
  ".cm-md-tabla code": {
    fontFamily: "ui-monospace, Menlo, Consolas, monospace",
    background: "rgba(128,128,128,0.2)",
    borderRadius: "4px",
    padding: "0 0.25em",
    fontSize: "0.9em",
  },
  ".cm-md-tabla a": { color: "#3b82f6", textDecoration: "underline" },
});

export const livePreview = [
  plugin,
  campoTablas,
  EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none),
  tema,
];
