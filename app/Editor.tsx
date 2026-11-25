"use client";

import CodeMirror from "@uiw/react-codemirror";
import { EditorView } from "@codemirror/view";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { css } from "@codemirror/lang-css";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import type { Extension } from "@codemirror/state";
import { GFM } from "@lezer/markdown";
import { livePreview } from "./livePreview";

function lenguaje(ext: string): Extension[] {
  switch (ext.toLowerCase()) {
    case ".html":
    case ".htm":
    case ".svg":
    case ".xml":
    case ".vue":
    case ".svelte":
      return [html()];
    case ".md":
    case ".markdown":
    case ".mdx":
      return [markdown()];
    case ".css":
    case ".scss":
    case ".less":
      return [css()];
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return [javascript({ jsx: true })];
    case ".ts":
    case ".tsx":
      return [javascript({ jsx: true, typescript: true })];
    case ".json":
    case ".jsonc":
      return [json()];
    case ".py":
      return [python()];
    default:
      return [];
  }
}

export default function Editor({
  value,
  onChange,
  ext,
  oscuro,
  live = false,
}: {
  value: string;
  onChange: (v: string) => void;
  ext: string;
  oscuro: boolean;
  live?: boolean; // Markdown con live preview al estilo Obsidian
}) {
  const extensions = live
    ? [EditorView.lineWrapping, markdown({ extensions: GFM }), ...livePreview]
    : [EditorView.lineWrapping, ...lenguaje(ext)];
  return (
    <CodeMirror
      key={live ? "live" : "fuente"}
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme={oscuro ? "dark" : "light"}
      height="100%"
      style={{ height: "100%", fontSize: live ? 16 : 14 }}
      basicSetup={
        live
          ? {
              lineNumbers: false,
              foldGutter: false,
              highlightActiveLine: false,
              highlightActiveLineGutter: false,
            }
          : undefined
      }
    />
  );
}
