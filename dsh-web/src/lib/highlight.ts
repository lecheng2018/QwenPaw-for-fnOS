import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import graphql from "highlight.js/lib/languages/graphql";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import less from "highlight.js/lib/languages/less";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import nginx from "highlight.js/lib/languages/nginx";
import perl from "highlight.js/lib/languages/perl";
import php from "highlight.js/lib/languages/php";
import plaintext from "highlight.js/lib/languages/plaintext";
import python from "highlight.js/lib/languages/python";
import r from "highlight.js/lib/languages/r";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

// Register the languages that show up in everyday answers. Everything else
// falls back to plain escaped text so unknown names never break rendering.
const LANGUAGES: Array<[string, any]> = [
  ["bash", bash],
  ["c", c],
  ["cpp", cpp],
  ["csharp", csharp],
  ["css", css],
  ["diff", diff],
  ["dockerfile", dockerfile],
  ["go", go],
  ["graphql", graphql],
  ["ini", ini],
  ["java", java],
  ["javascript", javascript],
  ["json", json],
  ["kotlin", kotlin],
  ["less", less],
  ["lua", lua],
  ["makefile", makefile],
  ["markdown", markdown],
  ["nginx", nginx],
  ["perl", perl],
  ["php", php],
  ["plaintext", plaintext],
  ["python", python],
  ["r", r],
  ["ruby", ruby],
  ["rust", rust],
  ["scss", scss],
  ["sql", sql],
  ["swift", swift],
  ["typescript", typescript],
  ["xml", xml],
  ["yaml", yaml],
];
for (const [name, def] of LANGUAGES) hljs.registerLanguage(name, def);

const ALIASES: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  node: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  python3: "python",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  env: "bash",
  html: "xml",
  htm: "xml",
  svg: "xml",
  vue: "xml",
  xhtml: "xml",
  yml: "yaml",
  md: "markdown",
  rs: "rust",
  rb: "ruby",
  kt: "kotlin",
  kts: "kotlin",
  golang: "go",
  cs: "csharp",
  "c#": "csharp",
  "c++": "cpp",
  h: "c",
  hpp: "cpp",
  cc: "cpp",
  jsonc: "json",
  json5: "json",
  toml: "ini",
  conf: "ini",
  properties: "ini",
  scss: "scss",
  sass: "scss",
  mysql: "sql",
  postgres: "sql",
  postgresql: "sql",
  sqlite: "sql",
  docker: "dockerfile",
  text: "plaintext",
  txt: "plaintext",
  plaintext: "plaintext",
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface LanguageInfo {
  /** Registered highlight.js language id, or null when unknown. */
  id: string | null;
  /** Label shown in the code-block header (the fence language or "text"). */
  label: string;
}

export function languageInfo(raw?: string | null): LanguageInfo {
  const token = String(raw || "").trim().split(/\s+/)[0] || "";
  const lower = token.toLowerCase();
  if (!lower) return { id: null, label: "文本" };
  const candidate = ALIASES[lower] || lower;
  if (hljs.getLanguage(candidate)) return { id: candidate, label: token };
  return { id: null, label: token };
}

export function highlightCode(
  code: string,
  lang?: string | null,
): { html: string; label: string; highlighted: boolean } {
  const info = languageInfo(lang);
  if (!info.id) return { html: escapeHtml(code), label: info.label, highlighted: false };
  try {
    const html = hljs.highlight(code, { language: info.id, ignoreIllegals: true }).value;
    return { html, label: info.label, highlighted: true };
  } catch {
    return { html: escapeHtml(code), label: info.label, highlighted: false };
  }
}

export { escapeHtml };
