/**
 * EveryDayGame — Isomorphic Offline Game Packager & Zero-Dependency ZIP Core
 *
 * Runs identically in modern Browsers (client-side on-the-fly packaging) and
 * Node.js >= 18 (local CLI `npm run pack` & dependency scanner in `npm run sync`).
 *
 * Key capabilities:
 *  1. Static HTML / CSS / ES-Module dependency graph scanner (zero regex fragility on JS strings/comments).
 *  2. Self-contained single-file playable HTML builder (`点我直接玩.html`) using static
 *     `<script type="importmap">` + `data:text/javascript;base64,...` so ES-Module games
 *     open directly via `file://` double-click without browser CORS errors.
 *  3. Self-contained readable `source/` directory builder (bundles shared repo dependencies
 *     into `source/_shared/...` with automatically rewritten relative paths).
 *  4. Beginner-friendly `使用说明.html`, `使用说明.txt`, and `LICENSE.txt` generator.
 *  5. Standards-compliant PKZIP writer (CRC-32, UTF-8 bit 11 `0x0800` for zero mojibake
 *     on Windows/macOS, optional DEFLATE via CompressionStream / zlib with STORE fallback).
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8");

export const REPO_URL = "https://github.com/space-spacee-clamation/EveryDayGame";

export const MIT_LICENSE_TEXT = `MIT License

Copyright (c) 2026 空格空格感叹号 (EveryDayGame)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

const MIME_MAP = {
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".txt": "text/plain",
  ".md": "text/markdown",
};

const INCOMPRESSIBLE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".avif",
  ".mp3",
  ".ogg",
  ".m4a",
  ".mp4",
  ".webm",
  ".woff",
  ".woff2",
  ".zip",
  ".gz",
]);

/* ============================================================================
 * 1. Path, Encoding, and Formatting Helpers
 * ============================================================================ */

export function encodeUtf8(str) {
  return textEncoder.encode(String(str ?? ""));
}

export function decodeUtf8(bytes) {
  if (typeof bytes === "string") return bytes;
  return textDecoder.decode(bytes);
}

export function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
    return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString("base64");
  }
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < arr.length; i += chunkSize) {
    const slice = arr.subarray(i, Math.min(i + chunkSize, arr.length));
    let bin = "";
    for (let j = 0; j < slice.length; j += 1) {
      bin += String.fromCharCode(slice[j]);
    }
    parts.push(bin);
  }
  return btoa(parts.join(""));
}

export function getExtension(filePath) {
  const clean = String(filePath || "").split(/[?#]/)[0];
  const idx = clean.lastIndexOf(".");
  if (idx === -1) return "";
  const slashIdx = clean.lastIndexOf("/");
  if (idx < slashIdx) return "";
  return clean.slice(idx).toLowerCase();
}

export function getMimeType(filePath) {
  return MIME_MAP[getExtension(filePath)] || "application/octet-stream";
}

export function toDataUri(bytes, filePath, mimeOverride) {
  const mime = mimeOverride || getMimeType(filePath);
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export function normalizePosixPath(inputPath) {
  const raw = String(inputPath || "").replace(/\\/g, "/");
  const segments = raw.split("/");
  const out = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0 || out[out.length - 1] === "..") {
        out.push("..");
      } else {
        out.pop();
      }
    } else {
      out.push(seg);
    }
  }
  return out.join("/");
}

export function dirnamePosix(filePath) {
  const clean = normalizePosixPath(filePath);
  const idx = clean.lastIndexOf("/");
  return idx === -1 ? "" : clean.slice(0, idx);
}

export function isExternalOrSpecialUrl(spec) {
  const s = String(spec || "").trim();
  if (!s) return true;
  if (s.startsWith("#")) return true;
  if (/^(https?:|data:|blob:|mailto:|tel:|javascript:|about:|file:)/i.test(s)) return true;
  if (s.startsWith("//")) return true;
  return false;
}

/**
 * Resolves a local relative URL/specifier from a repo-root-relative file path.
 * Returns null for external URLs, bare package specifiers (in JS), or paths escaping repo root.
 */
export function resolveRepoRelativePath(fromRepoPath, rawSpecifier, { requireDotPrefix = false } = {}) {
  const trimmed = String(rawSpecifier || "").trim();
  if (isExternalOrSpecialUrl(trimmed)) return null;
  if (requireDotPrefix && !trimmed.startsWith("./") && !trimmed.startsWith("../") && !trimmed.startsWith("/")) {
    return null;
  }

  const clean = trimmed.split(/[?#]/)[0];
  if (!clean) return null;

  let resolved;
  if (clean.startsWith("/")) {
    resolved = normalizePosixPath(clean.slice(1));
  } else {
    const baseDir = dirnamePosix(fromRepoPath);
    resolved = normalizePosixPath(baseDir ? `${baseDir}/${clean}` : clean);
  }

  if (!resolved || resolved === ".." || resolved.startsWith("../")) {
    return null;
  }
  return resolved;
}

export function computeRelativePosixPath(fromFilePath, toFilePath) {
  const fromDir = dirnamePosix(fromFilePath);
  const fromParts = fromDir ? fromDir.split("/") : [];
  const toParts = normalizePosixPath(toFilePath).split("/");

  let common = 0;
  while (common < fromParts.length && common < toParts.length && fromParts[common] === toParts[common]) {
    common += 1;
  }

  const ups = fromParts.length - common;
  const rest = toParts.slice(common);
  if (ups === 0) {
    return `./${rest.join("/")}`;
  }
  return `${"../".repeat(ups)}${rest.join("/")}`;
}

export function sanitizeFileName(name, fallback = "game") {
  const cleaned = String(name || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/\.+$/g, "")
    .trim();
  return cleaned || fallback;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatIssueNumber(issue) {
  const n = Number(issue);
  if (!Number.isFinite(n) || n <= 0) return "000";
  return String(Math.floor(n)).padStart(3, "0");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeInlineScript(code) {
  return String(code ?? "").replace(/<\/(script)/gi, "<\\/$1");
}

function escapeInlineStyle(css) {
  return String(css ?? "").replace(/<\/(style)/gi, "<\\/$1");
}

/* ============================================================================
 * 2. JavaScript ES-Module Lexer & Specifier Rewriter
 * ============================================================================ */

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "in",
  "of",
  "typeof",
  "void",
  "delete",
  "await",
  "yield",
  "new",
  "else",
  "do",
  "instanceof",
]);

function isIdentStart(ch) {
  const c = ch.charCodeAt(0);
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    c === 95 ||
    c === 36 ||
    c >= 128
  );
}

function isIdentPart(ch) {
  const c = ch.charCodeAt(0);
  return isIdentStart(ch) || (c >= 48 && c <= 57);
}

function decodeJsStringLiteral(rawToken) {
  const quote = rawToken[0];
  const body = rawToken.slice(1, -1);
  let out = "";
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === "\\" && i + 1 < body.length) {
      const next = body[i + 1];
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else if (next === "\\" || next === quote) out += next;
      else out += next;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Lightweight JS tokenizer that accurately skips comments, strings, template literals
 * (including nested `${}` expressions), and regex literals so `import`/`export`
 * specifier scanning never touches strings or comments.
 */
function tokenizeJsForModules(code) {
  const tokens = [];
  const len = code.length;
  let i = 0;
  let prevSig = null; // last non-whitespace/comment token
  const templateBraceStack = [];

  function canStartRegex(prev) {
    if (!prev) return true;
    if (prev.type === "ident") {
      return REGEX_PRECEDING_KEYWORDS.has(prev.value);
    }
    if (prev.type === "punct") {
      const v = prev.value;
      if (v === ")" || v === "]" || v === "++" || v === "--") return false;
      return true;
    }
    if (prev.type === "number" || prev.type === "string" || prev.type === "template") {
      return false;
    }
    return true;
  }

  function pushTok(tok) {
    tokens.push(tok);
    prevSig = tok;
  }

  while (i < len) {
    const ch = code[i];

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "\v") {
      i += 1;
      continue;
    }

    // Line comment
    if (ch === "/" && code[i + 1] === "/") {
      i += 2;
      while (i < len && code[i] !== "\n") i += 1;
      continue;
    }

    // Block comment
    if (ch === "/" && code[i + 1] === "*") {
      i += 2;
      while (i < len && !(code[i] === "*" && code[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }

    // String literal
    if (ch === "'" || ch === '"') {
      const start = i;
      const quote = ch;
      i += 1;
      while (i < len) {
        if (code[i] === "\\") {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i += 1;
          break;
        }
        if (code[i] === "\n") break;
        i += 1;
      }
      const raw = code.slice(start, i);
      pushTok({
        type: "string",
        raw,
        value: decodeJsStringLiteral(raw),
        start,
        end: i,
      });
      continue;
    }

    // Template literal start
    if (ch === "`") {
      const start = i;
      i += 1;
      while (i < len) {
        if (code[i] === "\\") {
          i += 2;
          continue;
        }
        if (code[i] === "`") {
          i += 1;
          pushTok({ type: "template", value: "`", start, end: i });
          break;
        }
        if (code[i] === "$" && code[i + 1] === "{") {
          i += 2;
          templateBraceStack.push(0);
          pushTok({ type: "punct", value: "${", start: i - 2, end: i });
          break;
        }
        i += 1;
      }
      continue;
    }

    // Handle closing brace of template `${ ... }` expression
    if (ch === "}" && templateBraceStack.length > 0) {
      const depth = templateBraceStack[templateBraceStack.length - 1];
      if (depth === 0) {
        templateBraceStack.pop();
        const start = i;
        i += 1;
        while (i < len) {
          if (code[i] === "\\") {
            i += 2;
            continue;
          }
          if (code[i] === "`") {
            i += 1;
            pushTok({ type: "template", value: "`", start, end: i });
            break;
          }
          if (code[i] === "$" && code[i + 1] === "{") {
            i += 2;
            templateBraceStack.push(0);
            pushTok({ type: "punct", value: "${", start: i - 2, end: i });
            break;
          }
          i += 1;
        }
        continue;
      }
      templateBraceStack[templateBraceStack.length - 1] = depth - 1;
      pushTok({ type: "punct", value: "}", start: i, end: i + 1 });
      i += 1;
      continue;
    }

    if (ch === "{" && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1] += 1;
      pushTok({ type: "punct", value: "{", start: i, end: i + 1 });
      i += 1;
      continue;
    }

    // Regex literal vs division
    if (ch === "/" && canStartRegex(prevSig)) {
      const start = i;
      i += 1;
      let inClass = false;
      while (i < len) {
        const c = code[i];
        if (c === "\\") {
          i += 2;
          continue;
        }
        if (c === "[") {
          inClass = true;
        } else if (c === "]") {
          inClass = false;
        } else if (c === "/" && !inClass) {
          i += 1;
          while (i < len && isIdentPart(code[i])) i += 1;
          break;
        } else if (c === "\n") {
          break;
        }
        i += 1;
      }
      pushTok({ type: "regex", value: code.slice(start, i), start, end: i });
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isIdentPart(code[i])) i += 1;
      pushTok({ type: "ident", value: code.slice(start, i), start, end: i });
      continue;
    }

    // Number literal
    if (ch >= "0" && ch <= "9") {
      const start = i;
      i += 1;
      while (i < len && /[0-9a-zA-Z_.]/.test(code[i])) i += 1;
      pushTok({ type: "number", value: code.slice(start, i), start, end: i });
      continue;
    }

    // Multi-char punctuators relevant for regex heuristic
    const two = code.slice(i, i + 2);
    if (two === "++" || two === "--" || two === "=>") {
      pushTok({ type: "punct", value: two, start: i, end: i + 2 });
      i += 2;
      continue;
    }

    pushTok({ type: "punct", value: ch, start: i, end: i + 1 });
    i += 1;
  }

  return tokens;
}

/**
 * Finds all static & static-string dynamic ES module specifiers in JS source code.
 * Returns array of `{ specifier, start, end }`.
 */
export function scanJsModuleSpecifiers(code) {
  const tokens = tokenizeJsForModules(code);
  const matches = [];
  const n = tokens.length;

  for (let i = 0; i < n; i += 1) {
    const tok = tokens[i];
    if (tok.type !== "ident") continue;

    // Ignore property accesses like `obj.import` or `obj.export`
    const prev = i > 0 ? tokens[i - 1] : null;
    if (prev && prev.type === "punct" && prev.value === ".") continue;

    if (tok.value === "import") {
      const next = tokens[i + 1];
      if (!next) continue;

      // import.meta -> skip
      if (next.type === "punct" && next.value === ".") continue;

      // import("specifier")
      if (next.type === "punct" && next.value === "(") {
        const arg = tokens[i + 2];
        const close = tokens[i + 3];
        if (
          arg &&
          arg.type === "string" &&
          close &&
          close.type === "punct" &&
          (close.value === ")" || close.value === ",")
        ) {
          matches.push({ specifier: arg.value, start: arg.start, end: arg.end });
        }
        continue;
      }

      // import "side-effect.js"
      if (next.type === "string") {
        matches.push({ specifier: next.value, start: next.start, end: next.end });
        continue;
      }

      // import ... from "specifier"
      let j = i + 1;
      let braceDepth = 0;
      while (j < n) {
        const t = tokens[j];
        if (t.type === "punct" && t.value === "{") braceDepth += 1;
        else if (t.type === "punct" && t.value === "}") braceDepth = Math.max(0, braceDepth - 1);
        else if (t.type === "punct" && t.value === ";" && braceDepth === 0) break;
        else if (braceDepth === 0 && t.type === "ident" && t.value === "from") {
          const specTok = tokens[j + 1];
          if (specTok && specTok.type === "string") {
            matches.push({ specifier: specTok.value, start: specTok.start, end: specTok.end });
          }
          break;
        }
        j += 1;
      }
      continue;
    }

    if (tok.value === "export") {
      const next = tokens[i + 1];
      if (!next) continue;
      // Only `export * ... from "..."` or `export { ... } from "..."`
      const isStar = next.type === "punct" && next.value === "*";
      const isBrace = next.type === "punct" && next.value === "{";
      if (!isStar && !isBrace) continue;

      let j = i + 1;
      let braceDepth = 0;
      while (j < n) {
        const t = tokens[j];
        if (t.type === "punct" && t.value === "{") braceDepth += 1;
        else if (t.type === "punct" && t.value === "}") braceDepth = Math.max(0, braceDepth - 1);
        else if (t.type === "punct" && t.value === ";" && braceDepth === 0) break;
        else if (braceDepth === 0 && t.type === "ident" && t.value === "from") {
          const specTok = tokens[j + 1];
          if (specTok && specTok.type === "string") {
            matches.push({ specifier: specTok.value, start: specTok.start, end: specTok.end });
          }
          break;
        }
        j += 1;
      }
    }
  }

  return matches;
}

export function rewriteJsModuleSpecifiers(code, replacer) {
  const matches = scanJsModuleSpecifiers(code);
  if (matches.length === 0) return code;

  let out = "";
  let cursor = 0;
  for (const m of matches) {
    const nextSpec = replacer(m.specifier);
    if (typeof nextSpec === "string" && nextSpec !== m.specifier) {
      out += code.slice(cursor, m.start);
      out += JSON.stringify(nextSpec);
      cursor = m.end;
    }
  }
  out += code.slice(cursor);
  return out;
}

/* ============================================================================
 * 3. HTML & CSS Dependency Scanning & Rewriting
 * ============================================================================ */

function parseHtmlAttributes(attrText) {
  const attrs = new Map();
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrText)) !== null) {
    const name = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs.set(name, val);
  }
  return attrs;
}

export function scanCssLocalReferences(cssText, fromRepoPath) {
  const refs = new Set();
  const importRe = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^)\s;]+))\s*\)?[^;]*;/gi;
  let m;
  while ((m = importRe.exec(cssText)) !== null) {
    const raw = (m[1] || m[2] || m[3] || "").trim();
    const resolved = resolveRepoRelativePath(fromRepoPath, raw);
    if (resolved) refs.add(resolved);
  }

  const urlRe = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)/gi;
  while ((m = urlRe.exec(cssText)) !== null) {
    const raw = (m[1] || m[2] || m[3] || "").trim();
    const resolved = resolveRepoRelativePath(fromRepoPath, raw);
    if (resolved) refs.add(resolved);
  }

  return [...refs];
}

export function rewriteCssLocalReferences(cssText, fromRepoPath, replacer) {
  let result = cssText.replace(
    /(@import\s+(?:url\(\s*)?)(?:"([^"]+)"|'([^']+)'|([^)\s;]+))(\s*\)?[^;]*;)/gi,
    (full, prefix, d1, d2, d3, suffix) => {
      const raw = (d1 || d2 || d3 || "").trim();
      const resolved = resolveRepoRelativePath(fromRepoPath, raw);
      if (!resolved) return full;
      const next = replacer(resolved, raw, "import");
      if (next == null) return full;
      return `${prefix}"${next}"${suffix}`;
    }
  );

  result = result.replace(
    /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)/gi,
    (full, d1, d2, d3) => {
      const raw = (d1 || d2 || d3 || "").trim();
      const resolved = resolveRepoRelativePath(fromRepoPath, raw);
      if (!resolved) return full;
      const next = replacer(resolved, raw, "url");
      if (next == null) return full;
      return `url("${next}")`;
    }
  );

  return result;
}

/**
 * Scans an HTML document for local script, stylesheet, icon, media, and inline module/style references.
 */
export function scanHtmlLocalReferences(htmlText, fromRepoPath) {
  const refs = new Set();

  // <script ...>...</script>
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRe.exec(htmlText)) !== null) {
    const attrs = parseHtmlAttributes(m[1]);
    const src = attrs.get("src");
    const type = (attrs.get("type") || "").trim().toLowerCase();
    if (src) {
      const resolved = resolveRepoRelativePath(fromRepoPath, src);
      if (resolved) refs.add(resolved);
    } else if (type === "module" && m[2]) {
      for (const hit of scanJsModuleSpecifiers(m[2])) {
        const resolved = resolveRepoRelativePath(fromRepoPath, hit.specifier, { requireDotPrefix: true });
        if (resolved) refs.add(resolved);
      }
    }
  }

  // <link ...>
  const linkRe = /<link\b([^>]*)>/gi;
  while ((m = linkRe.exec(htmlText)) !== null) {
    const attrs = parseHtmlAttributes(m[1]);
    const href = attrs.get("href");
    if (href) {
      const resolved = resolveRepoRelativePath(fromRepoPath, href);
      if (resolved) refs.add(resolved);
    }
  }

  // <style>...</style>
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  while ((m = styleRe.exec(htmlText)) !== null) {
    for (const ref of scanCssLocalReferences(m[1], fromRepoPath)) {
      refs.add(ref);
    }
  }

  // <img / audio / video / source src="...">
  const mediaRe = /<(?:img|audio|video|source)\b([^>]*)>/gi;
  while ((m = mediaRe.exec(htmlText)) !== null) {
    const attrs = parseHtmlAttributes(m[1]);
    const src = attrs.get("src");
    if (src) {
      const resolved = resolveRepoRelativePath(fromRepoPath, src);
      if (resolved) refs.add(resolved);
    }
  }

  return [...refs];
}

/**
 * Recursively discovers all repo-root files outside `games/<slug>/` that are referenced
 * by any HTML, CSS, or JS file inside `games/<slug>/`.
 * Accepts `readText(repoPath) => string | null`.
 */
export function discoverSharedDependencies(slug, gameFileRepoPaths, readText) {
  const gamePrefix = `games/${slug}/`;
  const visited = new Set();
  const shared = new Set();
  const queue = [...gameFileRepoPaths];

  while (queue.length > 0) {
    const current = normalizePosixPath(queue.shift());
    if (!current || visited.has(current)) continue;
    visited.add(current);

    const ext = getExtension(current);
    if (ext !== ".html" && ext !== ".htm" && ext !== ".css" && ext !== ".js" && ext !== ".mjs") {
      continue;
    }

    const content = readText(current);
    if (typeof content !== "string") continue;

    let refs = [];
    if (ext === ".html" || ext === ".htm") {
      refs = scanHtmlLocalReferences(content, current);
    } else if (ext === ".css") {
      refs = scanCssLocalReferences(content, current);
    } else {
      refs = scanJsModuleSpecifiers(content)
        .map((hit) => resolveRepoRelativePath(current, hit.specifier, { requireDotPrefix: true }))
        .filter(Boolean);
    }

    for (const ref of refs) {
      if (!ref.startsWith(gamePrefix)) {
        shared.add(ref);
      }
      if (!visited.has(ref)) {
        queue.push(ref);
      }
    }
  }

  return [...shared].sort();
}

/* ============================================================================
 * 4. Single-File Offline Playable HTML Builder (`点我直接玩.html`)
 * ============================================================================ */

function inlineCssRecursive(cssText, fromRepoPath, fileMap, seen = new Set()) {
  if (seen.has(fromRepoPath)) return "";
  seen.add(fromRepoPath);

  // Inline @import statements first
  let out = cssText.replace(
    /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^)\s;]+))\s*\)?[^;]*;/gi,
    (full, d1, d2, d3) => {
      const raw = (d1 || d2 || d3 || "").trim();
      const resolved = resolveRepoRelativePath(fromRepoPath, raw);
      if (!resolved || !fileMap.has(resolved)) return full;
      const importedText = decodeUtf8(fileMap.get(resolved));
      return inlineCssRecursive(importedText, resolved, fileMap, seen);
    }
  );

  // Inline url(...) local assets as base64 Data URIs
  out = out.replace(
    /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)/gi,
    (full, d1, d2, d3) => {
      const raw = (d1 || d2 || d3 || "").trim();
      const resolved = resolveRepoRelativePath(fromRepoPath, raw);
      if (!resolved || !fileMap.has(resolved)) return full;
      return `url("${toDataUri(fileMap.get(resolved), resolved)}")`;
    }
  );

  return out;
}

/**
 * Builds a single self-contained HTML file that runs cleanly via `file://` double-click.
 * Solves `file://` ES-Module CORS errors by statically bundling all reachable JS modules
 * into `<script type="importmap">` with `data:text/javascript;base64,...` URLs.
 */
export function buildStandalonePlayHtml(game, fileMap, { seedSave = null } = {}) {
  const slug = game.slug;
  const entryRel = normalizePosixPath(game.entry || "index.html");
  const entryRepoPath = `games/${slug}/${entryRel}`;
  const rawHtmlBytes = fileMap.get(entryRepoPath);
  if (!rawHtmlBytes) {
    throw new Error(`Missing game entry file: ${entryRepoPath}`);
  }

  let html = decodeUtf8(rawHtmlBytes);
  const gamePrefix = `games/${slug}/`;

  // Helper: map repoPath -> bare importmap specifier
  function toModuleSpecifier(repoPath) {
    if (repoPath.startsWith(gamePrefix)) {
      return `edg-mod:${repoPath.slice(gamePrefix.length)}`;
    }
    return `edg-mod:_shared/${repoPath}`;
  }

  // Collect all reachable ES modules into `moduleGraph` (repoPath -> rewritten source text)
  const moduleGraph = new Map();
  function collectModule(repoPath) {
    const norm = normalizePosixPath(repoPath);
    if (moduleGraph.has(norm) || !fileMap.has(norm)) return;
    // Reserve slot before recursion to avoid infinite loops on circular imports
    moduleGraph.set(norm, "");
    const rawCode = decodeUtf8(fileMap.get(norm));
    const rewritten = rewriteJsModuleSpecifiers(rawCode, (rawSpec) => {
      const resolved = resolveRepoRelativePath(norm, rawSpec, { requireDotPrefix: true });
      if (!resolved || !fileMap.has(resolved)) return rawSpec;
      collectModule(resolved);
      return toModuleSpecifier(resolved);
    });
    moduleGraph.set(norm, rewritten);
  }

  let hasModuleScripts = false;
  let hasFavicon = false;

  // 1. Replace <link ...> tags (stylesheets & icons)
  html = html.replace(/<link\b([^>]*)>/gi, (full, attrText) => {
    const attrs = parseHtmlAttributes(attrText);
    const rel = (attrs.get("rel") || "").toLowerCase();
    const href = attrs.get("href");
    if (!href) return full;

    const resolved = resolveRepoRelativePath(entryRepoPath, href);
    if (!resolved || !fileMap.has(resolved)) return full;

    if (rel.split(/\s+/).includes("stylesheet")) {
      const css = inlineCssRecursive(decodeUtf8(fileMap.get(resolved)), resolved, fileMap);
      return `<style data-edg-source="${escapeHtml(resolved)}">\n${escapeInlineStyle(css)}\n</style>`;
    }

    if (rel.includes("icon")) {
      hasFavicon = true;
      const dataUri = toDataUri(fileMap.get(resolved), resolved);
      return `<link rel="icon" type="${escapeHtml(getMimeType(resolved))}" href="${dataUri}" />`;
    }

    return full;
  });

  // 2. Inline local url() inside existing <style> tags
  html = html.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (full, attrText, cssBody) => {
    const inlined = inlineCssRecursive(cssBody, entryRepoPath, fileMap);
    return `<style${attrText}>${escapeInlineStyle(inlined)}</style>`;
  });

  // 3. Inline local media tags (<img/audio/video/source src="...">)
  html = html.replace(/<(img|audio|video|source)\b([^>]*)>/gi, (full, tag, attrText) => {
    const attrs = parseHtmlAttributes(attrText);
    const src = attrs.get("src");
    if (!src) return full;
    const resolved = resolveRepoRelativePath(entryRepoPath, src);
    if (!resolved || !fileMap.has(resolved)) return full;
    const dataUri = toDataUri(fileMap.get(resolved), resolved);
    return full.replace(/(\bsrc\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/i, `$1"${dataUri}"`);
  });

  // 4. Process <script> tags (classic inline/external & ES-Module inline/external)
  let moduleEntryCount = 0;
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrText, body) => {
    const attrs = parseHtmlAttributes(attrText);
    const type = (attrs.get("type") || "").trim().toLowerCase();
    const src = attrs.get("src");

    if (type === "module") {
      hasModuleScripts = true;
      if (src) {
        const resolved = resolveRepoRelativePath(entryRepoPath, src);
        if (!resolved || !fileMap.has(resolved)) return full;
        collectModule(resolved);
        moduleEntryCount += 1;
        const spec = toModuleSpecifier(resolved);
        return `<script type="module">\nwindow.__EDG_MODULE_BOOTED__ = true;\nimport ${JSON.stringify(spec)};\n</script>`;
      }
      const rewrittenInline = rewriteJsModuleSpecifiers(body, (rawSpec) => {
        const resolved = resolveRepoRelativePath(entryRepoPath, rawSpec, { requireDotPrefix: true });
        if (!resolved || !fileMap.has(resolved)) return rawSpec;
        collectModule(resolved);
        return toModuleSpecifier(resolved);
      });
      moduleEntryCount += 1;
      return `<script type="module">\nwindow.__EDG_MODULE_BOOTED__ = true;\n${escapeInlineScript(rewrittenInline)}\n</script>`;
    }

    if (src) {
      const resolved = resolveRepoRelativePath(entryRepoPath, src);
      if (!resolved || !fileMap.has(resolved)) return full;
      const jsText = decodeUtf8(fileMap.get(resolved));
      return `<script data-edg-source="${escapeHtml(resolved)}">\n${escapeInlineScript(jsText)}\n</script>`;
    }

    return full;
  });

  // 5. Build head injection block (favicon + importmap + offline bootstrap/compatibility helper)
  const headParts = [
    `<!-- EveryDayGame 离线单文件直玩版 · ${escapeHtml(game.title)} (${escapeHtml(slug)}) · MIT License -->`,
  ];

  if (!hasFavicon && game.cover) {
    const coverRepoPath = normalizePosixPath(`${gamePrefix}${game.cover}`);
    if (fileMap.has(coverRepoPath)) {
      headParts.push(
        `<link rel="icon" type="${escapeHtml(getMimeType(coverRepoPath))}" href="${toDataUri(
          fileMap.get(coverRepoPath),
          coverRepoPath
        )}" />`
      );
    }
  }

  // Static importmap MUST appear before any <script type="module">
  if (moduleGraph.size > 0) {
    const imports = {};
    for (const [repoPath, rewrittenCode] of moduleGraph.entries()) {
      const spec = toModuleSpecifier(repoPath);
      const b64 = bytesToBase64(encodeUtf8(rewrittenCode));
      imports[spec] = `data:text/javascript;base64,${b64}`;
    }
    const importMapJson = JSON.stringify({ imports }, null, 2).replace(/<\//g, "<\\/");
    headParts.push(`<script type="importmap">\n${importMapJson}\n</script>`);
  }

  // Offline metadata & friendly browser fallback notice (zero false positives: only triggers if module never boots)
  const seedSaveSnippet =
    seedSave && typeof seedSave === "object"
      ? `  window.__EDG_SEED_SAVE__ = ${JSON.stringify(seedSave).replace(/<\//g, "<\\/")};`
      : "";
  const offlineBootstrap = `
(function () {
  window.__EDG_GAME_SLUG__ = ${JSON.stringify(slug)};
  window.__EDG_OFFLINE_BUILD__ = true;
${seedSaveSnippet}
  ${
    hasModuleScripts && moduleEntryCount > 0
      ? `
  window.addEventListener("DOMContentLoaded", function () {
    setTimeout(function () {
      if (window.__EDG_MODULE_BOOTED__) return;
      var box = document.createElement("div");
      box.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(15,14,13,0.92);color:#F1ECE4;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;";
      box.innerHTML = '<div style="max-width:460px;padding:24px 26px;border-radius:16px;background:#1c1a18;border:1px solid rgba(184,163,141,0.35);line-height:1.7;box-shadow:0 20px 50px rgba(0,0,0,0.5);">'
        + '<h2 style="margin:0 0 10px;font-size:18px;color:#E5D5C3;">请使用现代浏览器打开本游戏</h2>'
        + '<p style="margin:0 0 12px;font-size:14px;color:#CFC7BC;">检测到当前预览环境（例如微信/QQ 内置文件预览、或较旧浏览器）限制了离线脚本运行。</p>'
        + '<p style="margin:0;font-size:13.5px;color:#B8A38D;">建议操作：右键此 HTML 文件，选择 <strong>Chrome / Microsoft Edge / Safari / Firefox</strong> 打开即可流畅离线游玩。</p>'
        + '</div>';
      document.body.appendChild(box);
    }, 1800);
  });`
      : ""
  }
})();`.trim();

  headParts.push(`<script>\n${escapeInlineScript(offlineBootstrap)}\n</script>`);

  const injection = `\n  ${headParts.join("\n  ")}\n`;
  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, (match) => `${match}${injection}`);
  } else {
    html = `${injection}${html}`;
  }

  return html;
}

/* ============================================================================
 * 5. Self-Contained `source/` Folder Builder (Rewrites Shared Dep Paths)
 * ============================================================================ */

function rewriteSourceFileForPackage(repoPath, contentText, slug, sharedDepsSet) {
  const gamePrefix = `games/${slug}/`;
  const sourceRelPath = repoPath.startsWith(gamePrefix)
    ? repoPath.slice(gamePrefix.length)
    : `_shared/${repoPath}`;

  function remapRepoTarget(targetRepoPath) {
    if (!targetRepoPath) return null;
    if (targetRepoPath.startsWith(gamePrefix)) {
      const targetInSource = targetRepoPath.slice(gamePrefix.length);
      return computeRelativePosixPath(sourceRelPath, targetInSource);
    }
    if (sharedDepsSet.has(targetRepoPath)) {
      const targetInSource = `_shared/${targetRepoPath}`;
      return computeRelativePosixPath(sourceRelPath, targetInSource);
    }
    return null;
  }

  const ext = getExtension(repoPath);

  if (ext === ".js" || ext === ".mjs") {
    return rewriteJsModuleSpecifiers(contentText, (rawSpec) => {
      const resolved = resolveRepoRelativePath(repoPath, rawSpec, { requireDotPrefix: true });
      if (!resolved) return rawSpec;
      // Only rewrite when crossing into shared deps (keep intra-game relative paths tidy as written)
      if (!resolved.startsWith(gamePrefix) && sharedDepsSet.has(resolved)) {
        return remapRepoTarget(resolved) || rawSpec;
      }
      return rawSpec;
    });
  }

  if (ext === ".css") {
    return rewriteCssLocalReferences(contentText, repoPath, (resolved, raw) => {
      if (!resolved.startsWith(gamePrefix) && sharedDepsSet.has(resolved)) {
        return remapRepoTarget(resolved) || raw;
      }
      return null;
    });
  }

  if (ext === ".html" || ext === ".htm") {
    let out = contentText;

    // Rewrite src / href attributes that point to shared repo dependencies
    out = out.replace(
      /(<(?:script|link|img|audio|video|source)\b[^>]*?\b(?:src|href)\s*=\s*)(["'])([^"']+)\2/gi,
      (full, prefix, quote, rawVal) => {
        const resolved = resolveRepoRelativePath(repoPath, rawVal);
        if (!resolved || resolved.startsWith(gamePrefix) || !sharedDepsSet.has(resolved)) {
          return full;
        }
        const mapped = remapRepoTarget(resolved);
        return mapped ? `${prefix}${quote}${mapped}${quote}` : full;
      }
    );

    // Rewrite inline <script type="module"> imports pointing to shared deps
    out = out.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrText, body) => {
      const attrs = parseHtmlAttributes(attrText);
      const type = (attrs.get("type") || "").trim().toLowerCase();
      if (type !== "module" || attrs.has("src") || !body) return full;
      const rewritten = rewriteJsModuleSpecifiers(body, (rawSpec) => {
        const resolved = resolveRepoRelativePath(repoPath, rawSpec, { requireDotPrefix: true });
        if (resolved && !resolved.startsWith(gamePrefix) && sharedDepsSet.has(resolved)) {
          return remapRepoTarget(resolved) || rawSpec;
        }
        return rawSpec;
      });
      return `<script${attrText}>${rewritten}</script>`;
    });

    return out;
  }

  return contentText;
}

/* ============================================================================
 * 6. Beginner-Friendly Guide Generators (`使用说明.html` & `使用说明.txt`)
 * ============================================================================ */

export function buildGuideHtml(game, { playFileName = "点我直接玩.html", sourceEntry = "source/index.html", exportedAt } = {}) {
  const issueCode = `#${formatIssueNumber(game.issue)}`;
  const insp = game.inspiration || {};
  const controls = Array.isArray(game.controls) ? game.controls : [];
  const screenshots = Array.isArray(insp.screenshots) ? insp.screenshots : [];
  const dateLabel = exportedAt || new Date().toISOString().slice(0, 10);
  const coverHref = game.cover ? `./source/${normalizePosixPath(game.cover)}` : "";
  const sourceIdentity = [insp.platform || "原创", insp.author].filter(Boolean).join(" · ");

  const controlsHtml = controls.length
    ? `<div class="controls-grid">${controls
        .map(
          (c) =>
            `<div class="control-item"><kbd>${escapeHtml(c.keys)}</kbd><span>${escapeHtml(c.action)}</span></div>`
        )
        .join("")}</div>`
    : "";

  const shotsHtml = screenshots.length
    ? `<div class="shots-grid">${screenshots
        .map((s, idx) => {
          const src = `./source/${normalizePosixPath(s.src)}`;
          const cap = s.caption || `原始灵感截图 ${idx + 1}`;
          return `<figure class="shot-card"><img src="${escapeHtml(src)}" alt="${escapeHtml(
            cap
          )}" /><figcaption>${escapeHtml(cap)}</figcaption></figure>`;
        })
        .join("")}</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>使用说明 · ${escapeHtml(game.title)} — EveryDayGame 离线版</title>
  <style>
    :root {
      --bg: #11100f;
      --surface: #1b1917;
      --surface-soft: #24211e;
      --border: rgba(241, 236, 228, 0.12);
      --accent: #c4ae96;
      --accent-soft: rgba(196, 174, 150, 0.12);
      --text: #f1ece4;
      --muted: #b3aba0;
      --btn-bg: #f1ece4;
      --btn-text: #141210;
    }
    @media (prefers-color-scheme: light) {
      :root {
        --bg: #ece7df;
        --surface: #f7f4ef;
        --surface-soft: #efeae2;
        --border: rgba(26, 24, 22, 0.12);
        --accent: #7a644e;
        --accent-soft: rgba(122, 100, 78, 0.1);
        --text: #1a1816;
        --muted: #5c544b;
        --btn-bg: #1a1816;
        --btn-text: #f5f1ea;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 18px 64px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      line-height: 1.72;
    }
    .wrap {
      max-width: 820px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 24px 26px;
    }
    .hero {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 230px;
      gap: 22px;
      align-items: center;
    }
    @media (max-width: 680px) {
      .hero { grid-template-columns: 1fr; }
    }
    .eyebrow {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      letter-spacing: 0.12em;
      color: var(--accent);
      text-transform: uppercase;
    }
    h1 {
      margin: 6px 0 10px;
      font-size: 28px;
      line-height: 1.25;
      font-weight: 600;
    }
    h2 {
      margin: 0 0 14px;
      font-size: 16px;
      letter-spacing: 0.04em;
      color: var(--accent);
    }
    .summary {
      margin: 0 0 18px;
      color: var(--muted);
      font-size: 14.5px;
    }
    .cta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
    }
    .btn-play {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 11px 20px;
      border-radius: 999px;
      background: var(--btn-bg);
      color: var(--btn-text);
      text-decoration: none;
      font-weight: 600;
      font-size: 14.5px;
    }
    .btn-play:hover { opacity: 0.9; }
    .pill {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--accent-soft);
      border: 1px solid var(--border);
      font-size: 12px;
      color: var(--accent);
    }
    .cover {
      width: 100%;
      aspect-ratio: 16 / 9;
      object-fit: cover;
      border-radius: 12px;
      border: 1px solid var(--border);
      background: var(--surface-soft);
    }
    .steps {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 12px;
    }
    .steps li {
      display: grid;
      grid-template-columns: 32px minmax(0, 1fr);
      gap: 12px;
      padding: 13px 15px;
      border-radius: 12px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      font-size: 14px;
    }
    .step-num {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: var(--accent-soft);
      color: var(--accent);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 13px;
    }
    .step-title {
      display: block;
      font-weight: 600;
      margin-bottom: 2px;
    }
    .howto-text {
      margin: 0 0 14px;
      white-space: pre-line;
      font-size: 14px;
    }
    .controls-grid {
      display: grid;
      gap: 8px;
    }
    .control-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 9px 13px;
      border-radius: 10px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      font-size: 13.5px;
    }
    kbd {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12.5px;
      padding: 2px 8px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
    }
    .file-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13.5px;
    }
    .file-table td {
      padding: 9px 10px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    .file-table tr:last-child td { border-bottom: 0; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12.5px;
      padding: 2px 6px;
      border-radius: 5px;
      background: var(--surface-soft);
      color: var(--accent);
    }
    blockquote {
      margin: 10px 0 12px;
      padding: 4px 0 4px 14px;
      border-left: 3px solid var(--accent);
      color: var(--text);
    }
    .shots-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 12px;
      margin-top: 14px;
    }
    .shot-card {
      margin: 0;
      padding: 8px;
      border-radius: 12px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
    }
    .shot-card img {
      display: block;
      width: 100%;
      border-radius: 8px;
    }
    .shot-card figcaption {
      margin-top: 6px;
      font-size: 12px;
      color: var(--muted);
    }
    .faq dt {
      font-weight: 600;
      margin-top: 12px;
      font-size: 14px;
    }
    .faq dt:first-child { margin-top: 0; }
    .faq dd {
      margin: 4px 0 0;
      font-size: 13.5px;
      color: var(--muted);
    }
    .footer {
      text-align: center;
      font-size: 12.5px;
      color: var(--muted);
    }
    .footer a { color: var(--accent); }
  </style>
</head>
<body>
  <div class="wrap">
    <section class="card hero">
      <div>
        <div class="eyebrow">EveryDayGame 离线单品收藏包 · ${escapeHtml(issueCode)}</div>
        <h1>${escapeHtml(game.title)}</h1>
        <p class="summary">${escapeHtml(game.summary)}</p>
        <div class="cta-row">
          <a class="btn-play" href="./${escapeHtml(playFileName)}">立即开始游玩 →</a>
          <span class="pill">免安装 · 断网可玩 · MIT 开源</span>
        </div>
      </div>
      ${coverHref ? `<img class="cover" src="${escapeHtml(coverHref)}" alt="${escapeHtml(game.title)} 封面" />` : ""}
    </section>

    <section class="card">
      <h2>3 步开始游玩（零基础指南）</h2>
      <ol class="steps">
        <li>
          <span class="step-num">1</span>
          <div>
            <span class="step-title">先完整解压缩</span>
            右键点击下载好的 <code>.zip</code> 压缩包，选择「全部解压缩」或「解压到当前文件夹」。<br />
            <strong>注意：</strong>请不要直接在压缩软件的预览窗口里双击打开，先解压出来最稳妥。
          </div>
        </li>
        <li>
          <span class="step-num">2</span>
          <div>
            <span class="step-title">双击打开 <code>${escapeHtml(playFileName)}</code></span>
            电脑会自动用默认浏览器打开游戏画面（推荐 <strong>Chrome / Microsoft Edge / Safari / Firefox</strong>），无需联网、无需安装任何运行库，打开即玩。
          </div>
        </li>
        <li>
          <span class="step-num">3</span>
          <div>
            <span class="step-title">手机用户小提示</span>
            若通过微信 / QQ 发送到手机，请不要使用微信/QQ 内置预览，点击右上角选择「用其他应用打开 → 系统浏览器」即可正常游玩。
          </div>
        </li>
      </ol>
    </section>

    <section class="card">
      <h2>玩法说明与操作方式</h2>
      ${game.howToPlay ? `<p class="howto-text">${escapeHtml(game.howToPlay)}</p>` : "<p class=\"howto-text\">进入游戏后根据界面提示即可上手体验。</p>"}
      ${controlsHtml}
    </section>

    <section class="card">
      <h2>文件夹里都有什么？</h2>
      <table class="file-table">
        <tr>
          <td><code>${escapeHtml(playFileName)}</code></td>
          <td><strong>小白推荐直接双击！</strong>已将所有脚本、样式和引擎合并为单个离线网页，彻底避免浏览器本地跨域拦截，断网也能直接玩。</td>
        </tr>
        <tr>
          <td><code>使用说明.html / .txt</code></td>
          <td>你正在看的离线图文说明与纯文本版说明。</td>
        </tr>
        <tr>
          <td><code>source/</code></td>
          <td><strong>完整可读源码与全部原始素材</strong>（入口 <code>${escapeHtml(sourceEntry)}</code>），共享依赖也已自动打包到 <code>source/_shared/</code>。想学习代码、修改数值或二次创作，直接改这里即可。</td>
        </tr>
        <tr>
          <td><code>LICENSE.txt</code></td>
          <td>MIT 开源协议文本，可自由学习、分享与二次开发（保留署名与协议声明即可）。</td>
        </tr>
      </table>
    </section>

    <section class="card">
      <h2>常见问题（FAQ）</h2>
      <dl class="faq">
        <dt>Q1：打开后没有声音怎么办？</dt>
        <dd>现代浏览器默认要求用户先与页面交互才会解锁音频。在游戏画面任意位置点一下鼠标或触摸屏幕，音效就会正常播放。</dd>
        <dt>Q2：为什么双击 <code>source/index.html</code> 可能会黑屏？</dt>
        <dd>因为浏览器出于本地安全策略（CORS），不允许直接用 <code>file://</code> 双击加载拆分的 ES Module 源码文件。<strong>只想玩请直接双击根目录的 <code>${escapeHtml(playFileName)}</code></strong>；如果你要修改 <code>source/</code> 源码并实时预览，用 VS Code 的 <code>Live Server</code> 插件，或在 <code>source/</code> 目录运行 <code>npx serve</code> / <code>python -m http.server</code> 启动本地预览即可。</dd>
        <dt>Q3：游戏记录 / 欢乐豆存在哪里？怎么迁移存档？</dt>
        <dd>默认保存在当前浏览器的本地存储（localStorage）中，完全离线不上传服务器。在游戏内按 <code>Alt + Shift + S</code>（或点击右下角极简存档图标）可随时打开离线存档管理，导出/导入 <code>.edg-save.json</code> 文件或复制存档码，与在线版无缝互通。</dd>
      </dl>
    </section>

    <section class="card">
      <h2>灵感来源与开源档案</h2>
      <p style="margin:0 0 8px;font-size:14px;">来源：<strong>${escapeHtml(sourceIdentity)}</strong>${insp.date ? ` · ${escapeHtml(insp.date)}` : ""}</p>
      ${insp.quote ? `<blockquote>“${escapeHtml(insp.quote)}”</blockquote>` : ""}
      ${insp.note ? `<p style="margin:0;font-size:13.5px;color:var(--muted);">${escapeHtml(insp.note)}</p>` : ""}
      ${shotsHtml}
    </section>

    <footer class="footer">
      EveryDayGame · 公益脑洞档案库（MIT License）· 打包日期 ${escapeHtml(dateLabel)} ·
      <a href="${REPO_URL}" target="_blank" rel="noopener noreferrer">GitHub 开源仓库</a>
    </footer>
  </div>
</body>
</html>
`;
}

export function buildGuideTxt(game, { playFileName = "点我直接玩.html", exportedAt } = {}) {
  const issueCode = `#${formatIssueNumber(game.issue)}`;
  const insp = game.inspiration || {};
  const controls = Array.isArray(game.controls) ? game.controls : [];
  const dateLabel = exportedAt || new Date().toISOString().slice(0, 10);
  const sourceIdentity = [insp.platform || "原创", insp.author].filter(Boolean).join(" · ");

  const lines = [
    "================================================================",
    `  EveryDayGame 离线单品收藏包 · ${issueCode} ${game.title}`,
    "================================================================",
    "",
    `简介：${game.summary || ""}`,
    `技术：${game.tech || "HTML5"}   预计体验：${game.duration || "2-3分钟"}   打包日期：${dateLabel}`,
    "",
    "【一、零基础 3 步开始游玩（最重要！）】",
    "  1. 先完整解压缩：右键压缩包 -> 选择「全部解压缩」或「解压到当前文件夹」。",
    "     （请不要直接在压缩软件的预览窗口里双击运行）",
    `  2. 双击打开根目录的「${playFileName}」，用 Chrome / Edge / Safari / Firefox 打开即可畅玩。`,
    "     无需联网、无需安装软件、打开即玩！",
    "  3. 手机用户注意：请不要用微信/QQ 内置文件预览打开，请选择「用其他应用打开 -> 系统浏览器」。",
    "",
    "【二、玩法说明】",
    ...(game.howToPlay
      ? String(game.howToPlay)
          .split(/\r?\n/)
          .map((line) => `  ${line}`)
      : ["  打开游戏后根据画面提示操作即可。"]),
    "",
  ];

  if (controls.length > 0) {
    lines.push("【三、操作按键】");
    for (const c of controls) {
      lines.push(`  - ${c.keys}：${c.action}`);
    }
    lines.push("");
  }

  lines.push(
    "【四、目录文件说明】",
    `  - ${playFileName} ：离线单文件直玩版（推荐直接双击，已解决浏览器本地跨域限制）`,
    "  - 使用说明.html   ：图文版小白说明（推荐双击查看，含原帖灵感截图预览）",
    "  - 使用说明.txt    ：当前纯文本说明",
    "  - source/         ：完整可读源码、全部素材与共享依赖库（供学习或二次创作）",
    "  - LICENSE.txt     ：MIT 开源协议",
    "",
    "【五、想修改源码或二次开发？（进阶）】",
    "  直接打开 source/ 文件夹即可查看和修改全部原始 HTML / CSS / JS 代码。",
    "  由于浏览器限制直接双击 file:// 加载多文件 ES Module，本地调试 source/index.html 时",
    "  请使用 VS Code 的 Live Server 插件，或在 source/ 目录运行：",
    "    npx serve",
    "  或：",
    "    python -m http.server",
    "",
    "【六、常见问题】",
    "  1. 没有声音：在游戏画面任意位置点击一下鼠标/屏幕，即可激活浏览器音频。",
    "  2. 画面打不开或卡顿：请使用最新版 Chrome / Microsoft Edge / Safari / Firefox 打开。",
    "  3. 存档位置与迁移：默认保存在当前浏览器的本地存储中，完全离线不联网。按 Alt+Shift+S（或点右下角存档图标）可导出/导入 .edg-save.json 存档文件或存档码，与网页版互通。",
    "",
    "【七、灵感来源与开源协议】",
    `  灵感出处：${sourceIdentity}${insp.date ? ` (${insp.date})` : ""}`,
    ...(insp.quote ? [`  原始点子：“${insp.quote}”`] : []),
    ...(insp.note ? [`  创作手记：${insp.note}`] : []),
    ...(insp.sourceUrl ? [`  原帖链接：${insp.sourceUrl}`] : []),
    `  开源仓库：${REPO_URL}`,
    "  开源协议：MIT License（欢迎学习、分享与二创）",
    ""
  );

  // Prefix UTF-8 BOM + CRLF so even legacy Windows Notepad renders Chinese cleanly
  return `\uFEFF${lines.join("\r\n")}`;
}

/* ============================================================================
 * 7. Standards-Compliant Zero-Dependency PKZIP Writer (UTF-8 Safe)
 * ============================================================================ */

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date = new Date()) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Default browser deflate-raw compressor using native Web CompressionStream (gracefully returns null if unsupported).
 */
export async function defaultDeflateRaw(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const cs = new CompressionStream("deflate-raw");
    const writer = cs.writable.getWriter();
    const writePromise = writer.write(bytes).then(() => writer.close());
    const reader = cs.readable.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    await writePromise;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Creates a standards-compliant ZIP archive byte array (`Uint8Array`).
 * entries: Array<{ name: string, data: Uint8Array | string }>
 */
export async function createZipBytes(entries, { deflateRaw = defaultDeflateRaw, date = new Date() } = {}) {
  const { dosTime, dosDate } = getDosDateTime(date);
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const entry of entries) {
    const cleanName = String(entry.name || "").replace(/\\/g, "/").replace(/^\/+/, "");
    const nameBytes = encodeUtf8(cleanName);
    const rawBytes = typeof entry.data === "string" ? encodeUtf8(entry.data) : new Uint8Array(entry.data);
    const crc = crc32(rawBytes);

    let method = 0; // STORE
    let payload = rawBytes;
    const ext = getExtension(cleanName);

    if (typeof deflateRaw === "function" && rawBytes.byteLength >= 128 && !INCOMPRESSIBLE_EXTS.has(ext)) {
      const compressed = await deflateRaw(rawBytes);
      if (compressed && compressed.byteLength < rawBytes.byteLength) {
        method = 8; // DEFLATE
        payload = compressed;
      }
    }

    // Local File Header (30 bytes + filename)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lfhView = new DataView(lfh.buffer);
    lfhView.setUint32(0, 0x04034b50, true); // signature
    lfhView.setUint16(4, 20, true); // version needed (2.0)
    lfhView.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lfhView.setUint16(8, method, true); // compression method
    lfhView.setUint16(10, dosTime, true);
    lfhView.setUint16(12, dosDate, true);
    lfhView.setUint32(14, crc, true);
    lfhView.setUint32(18, payload.byteLength, true);
    lfhView.setUint32(22, rawBytes.byteLength, true);
    lfhView.setUint16(26, nameBytes.length, true);
    lfhView.setUint16(28, 0, true); // extra length
    lfh.set(nameBytes, 30);

    localParts.push(lfh, payload);

    // Central Directory Header (46 bytes + filename)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdhView = new DataView(cdh.buffer);
    cdhView.setUint32(0, 0x02014b50, true); // signature
    cdhView.setUint16(4, 20, true); // version made by
    cdhView.setUint16(6, 20, true); // version needed
    cdhView.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cdhView.setUint16(10, method, true);
    cdhView.setUint16(12, dosTime, true);
    cdhView.setUint16(14, dosDate, true);
    cdhView.setUint32(16, crc, true);
    cdhView.setUint32(20, payload.byteLength, true);
    cdhView.setUint32(24, rawBytes.byteLength, true);
    cdhView.setUint16(28, nameBytes.length, true);
    cdhView.setUint16(30, 0, true); // extra length
    cdhView.setUint16(32, 0, true); // comment length
    cdhView.setUint16(34, 0, true); // disk number start
    cdhView.setUint16(36, 0, true); // internal attrs
    cdhView.setUint32(38, 0, true); // external attrs
    cdhView.setUint32(42, localOffset, true); // relative offset
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    localOffset += lfh.byteLength + payload.byteLength;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.byteLength;

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, localOffset, true);
  eocdView.setUint16(20, 0, true);

  const totalSize = localOffset + centralSize + eocd.byteLength;
  const archive = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of localParts) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }
  for (const part of centralParts) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }
  archive.set(eocd, cursor);
  return archive;
}

/* ============================================================================
 * 8. High-Level Offline Bundle Assembler (Shared by Browser & Local CLI)
 * ============================================================================ */

export function getExportNames(game) {
  const issueNum = formatIssueNumber(game.issue);
  const safeTitle = sanitizeFileName(game.title || game.slug, game.slug);
  const folderName = `${issueNum}-${safeTitle}-离线版`;
  return {
    folderName,
    zipFileName: `${folderName}.zip`,
    standaloneFileName: `${issueNum}-${safeTitle}-直接玩.html`,
    innerPlayFileName: "点我直接玩.html",
  };
}

/**
 * Builds both the standalone playable HTML and the full offline ZIP bundle
 * from a pre-loaded `fileMap: Map<repoPath, Uint8Array>`.
 */
export async function assembleGameOfflinePackage(
  game,
  fileMap,
  { deflateRaw = defaultDeflateRaw, onProgress, seedSave = null, saveBackupJson = null } = {}
) {
  const slug = game.slug;
  const gamePrefix = `games/${slug}/`;
  const names = getExportNames(game);
  const exportedAt = new Date().toISOString().slice(0, 10);

  onProgress?.("正在生成双击直玩离线网页…");
  const standaloneHtml = buildStandalonePlayHtml(game, fileMap, { seedSave });

  onProgress?.("正在整理源码、共享依赖与小白说明…");
  const sharedDepsSet = new Set();
  for (const repoPath of fileMap.keys()) {
    if (!repoPath.startsWith(gamePrefix)) {
      sharedDepsSet.add(repoPath);
    }
  }

  const guideHtml = buildGuideHtml(game, {
    playFileName: names.innerPlayFileName,
    sourceEntry: `source/${normalizePosixPath(game.entry || "index.html")}`,
    exportedAt,
  });
  const guideTxt = buildGuideTxt(game, {
    playFileName: names.innerPlayFileName,
    exportedAt,
  });

  const entries = [
    { name: `${names.folderName}/${names.innerPlayFileName}`, data: standaloneHtml },
    { name: `${names.folderName}/使用说明.html`, data: guideHtml },
    { name: `${names.folderName}/使用说明.txt`, data: guideTxt },
    { name: `${names.folderName}/LICENSE.txt`, data: MIT_LICENSE_TEXT },
  ];

  if (typeof saveBackupJson === "string" && saveBackupJson.trim()) {
    entries.push({
      name: `${names.folderName}/当前存档备份.edg-save.json`,
      data: saveBackupJson,
    });
  }

  // Add complete readable source files & shared dependencies
  const sortedPaths = [...fileMap.keys()].sort();
  for (const repoPath of sortedPaths) {
    const rawBytes = fileMap.get(repoPath);
    const ext = getExtension(repoPath);
    const destInSource = repoPath.startsWith(gamePrefix)
      ? repoPath.slice(gamePrefix.length)
      : `_shared/${repoPath}`;
    const entryPath = `${names.folderName}/source/${destInSource}`;

    if (ext === ".html" || ext === ".htm" || ext === ".css" || ext === ".js" || ext === ".mjs") {
      const originalText = decodeUtf8(rawBytes);
      const rewrittenText = rewriteSourceFileForPackage(repoPath, originalText, slug, sharedDepsSet);
      entries.push({ name: entryPath, data: rewrittenText });
    } else {
      entries.push({ name: entryPath, data: rawBytes });
    }
  }

  onProgress?.("正在压缩打包 ZIP 档案…");
  const zipBytes = await createZipBytes(entries, { deflateRaw });

  return {
    names,
    standaloneHtml,
    zipBytes,
    fileCount: entries.length,
  };
}
