import { StreamLanguage } from "@codemirror/language";
import type { Extension } from "@codemirror/state";

export type EditorLanguage =
  | "typescript"
  | "tsx"
  | "javascript"
  | "jsx"
  | "json"
  | "markdown"
  | "python"
  | "html"
  | "css"
  | "shell"
  | "yaml"
  | "go"
  | "rust";

const BY_EXTENSION: Record<string, EditorLanguage> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "json",
  md: "markdown",
  markdown: "markdown",
  py: "python",
  html: "html",
  htm: "html",
  css: "css",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  yaml: "yaml",
  yml: "yaml",
  go: "go",
  rs: "rust",
};

const BY_NAME: Record<string, EditorLanguage> = {
  ".bashrc": "shell",
  ".zshrc": "shell",
  ".profile": "shell",
  ".bash_profile": "shell",
};

/** The language a file is highlighted as, from its name; null shows plain text. */
export function editorLanguage(path: string): EditorLanguage | null {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  const named = BY_NAME[name];
  if (named) return named;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  return BY_EXTENSION[name.slice(dot + 1)] ?? null;
}

/** Each grammar is its own chunk, fetched only when a file of that language opens. */
export async function loadEditorLanguage(language: EditorLanguage): Promise<Extension> {
  switch (language) {
    case "typescript":
    case "tsx":
    case "javascript":
    case "jsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({
        typescript: language === "typescript" || language === "tsx",
        jsx: language === "tsx" || language === "jsx",
      });
    }
    case "json":
      return (await import("@codemirror/lang-json")).json();
    case "markdown":
      return (await import("@codemirror/lang-markdown")).markdown();
    case "python":
      return (await import("@codemirror/lang-python")).python();
    case "html":
      return (await import("@codemirror/lang-html")).html();
    case "css":
      return (await import("@codemirror/lang-css")).css();
    case "yaml":
      return (await import("@codemirror/lang-yaml")).yaml();
    case "go":
      return (await import("@codemirror/lang-go")).go();
    case "rust":
      return (await import("@codemirror/lang-rust")).rust();
    case "shell":
      return StreamLanguage.define((await import("@codemirror/legacy-modes/mode/shell")).shell);
  }
}
