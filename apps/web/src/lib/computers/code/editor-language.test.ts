import { expect, it } from "vitest";
import type { EditorLanguage } from "./editor-language";
import { editorLanguage, loadEditorLanguage } from "./editor-language";

it.each([
  ["src/app.ts", "typescript"],
  ["ui/App.tsx", "tsx"],
  ["a/b.mjs", "javascript"],
  ["package.json", "json"],
  ["README.MD", "markdown"],
  ["tool.py", "python"],
  ["index.html", "html"],
  ["site.css", "css"],
  ["run.sh", "shell"],
  [".bashrc", "shell"],
  ["ci.yml", "yaml"],
  ["main.go", "go"],
  ["lib.rs", "rust"],
])("detects %s as %s", (path, language) => {
  expect(editorLanguage(path)).toBe(language);
});

it("shows other files as plain text", () => {
  expect(editorLanguage("Makefile")).toBeNull();
  expect(editorLanguage("notes.txt")).toBeNull();
  expect(editorLanguage("dir.d/readme")).toBeNull();
});

it("loads a grammar for every detected language", async () => {
  const languages: EditorLanguage[] = [
    "typescript",
    "tsx",
    "javascript",
    "jsx",
    "json",
    "markdown",
    "python",
    "html",
    "css",
    "shell",
    "yaml",
    "go",
    "rust",
  ];
  for (const language of languages) expect(await loadEditorLanguage(language)).toBeTruthy();
});
