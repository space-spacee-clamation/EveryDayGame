#!/usr/bin/env node
/**
 * Scans games/<slug>/meta.json, validates assets & schema, auto-discovers
 * inspiration screenshots when omitted, and generates games/registry.json.
 *
 * Usage:
 *   node scripts/build-registry.mjs          # validate & write games/registry.json
 *   node scripts/build-registry.mjs --check  # validate only (CI / pre-push check)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverSharedDependencies } from "../assets/js/packager-core.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const GAMES_DIR = path.join(ROOT, "games");
const REGISTRY_PATH = path.join(GAMES_DIR, "registry.json");

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const COVER_CANDIDATES = ["cover.webp", "cover.png", "cover.jpg", "cover.jpeg", "cover.svg"];
const PREVIEW_CANDIDATES = ["preview.webp", "preview.gif"];
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const checkOnly = process.argv.includes("--check");

function existsFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function existsDir(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function findFirstExisting(dir, candidates) {
  for (const name of candidates) {
    if (existsFile(path.join(dir, name))) return name;
  }
  return "";
}

const IGNORED_FILE_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

function collectGameFiles(gameDir, relBase = "") {
  const results = [];
  const entries = fs
    .readdirSync(gameDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (entry.name.startsWith(".") || IGNORED_FILE_NAMES.has(entry.name)) continue;
    const abs = path.join(gameDir, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectGameFiles(abs, rel));
    } else if (entry.isFile()) {
      const size = fs.statSync(abs).size;
      results.push({ path: rel, size });
    }
  }
  return results;
}

function buildPackageManifest(slug, gameDir, errors) {
  const files = collectGameFiles(gameDir);
  const gameRepoPaths = files.map((f) => `games/${slug}/${f.path}`);

  const readRepoText = (repoPath) => {
    const abs = path.join(ROOT, repoPath);
    if (!existsFile(abs)) return null;
    try {
      return fs.readFileSync(abs, "utf8");
    } catch {
      return null;
    }
  };

  const discoveredShared = discoverSharedDependencies(slug, gameRepoPaths, readRepoText);
  const sharedDeps = [];

  for (const depPath of discoveredShared) {
    const abs = path.join(ROOT, depPath);
    if (!existsFile(abs)) {
      errors.push(`[${slug}] Referenced shared asset not found: ${depPath}`);
      continue;
    }
    sharedDeps.push({ path: depPath, size: fs.statSync(abs).size });
  }

  let totalBytes = 0;
  for (const f of files) totalBytes += f.size;
  for (const d of sharedDeps) totalBytes += d.size;

  return {
    files,
    sharedDeps,
    totalBytes,
  };
}

function discoverInspirationScreenshots(gameDir) {
  const inspDir = path.join(gameDir, "inspiration");
  if (!existsDir(inspDir)) return [];
  return fs
    .readdirSync(inspDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => !name.startsWith(".") && IMAGE_EXTS.has(path.extname(name).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((name) => ({ src: `inspiration/${name}`, caption: "" }));
}

function normalizeScreenshots(rawList, gameDir, errors, slug) {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return discoverInspirationScreenshots(gameDir);
  }

  const normalized = [];
  for (const item of rawList) {
    const src = typeof item === "string" ? item : item?.src;
    const caption = typeof item === "string" ? "" : String(item?.caption || "");
    if (!src || typeof src !== "string") {
      errors.push(`[${slug}] inspiration.screenshots contains an entry without valid "src".`);
      continue;
    }
    const cleanSrc = src.replace(/^\.\//, "").replace(/\\/g, "/");
    if (!/^(https?:)?\/\//i.test(cleanSrc)) {
      const abs = path.join(gameDir, cleanSrc);
      if (!existsFile(abs)) {
        errors.push(`[${slug}] inspiration screenshot file not found: ${cleanSrc}`);
        continue;
      }
    }
    normalized.push({ src: cleanSrc, caption });
  }
  return normalized;
}

function main() {
  if (!existsDir(GAMES_DIR)) {
    console.error("Error: games/ directory not found.");
    process.exit(1);
  }

  const entries = fs
    .readdirSync(GAMES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_") && !d.name.startsWith("."))
    .sort((a, b) => a.name.localeCompare(b.name));

  const errors = [];
  const warnings = [];
  const games = [];
  const seenIssues = new Map();

  for (const dirEntry of entries) {
    const folder = dirEntry.name;
    const gameDir = path.join(GAMES_DIR, folder);
    const metaPath = path.join(gameDir, "meta.json");

    if (!existsFile(metaPath)) {
      warnings.push(`[${folder}] Skipped: missing meta.json`);
      continue;
    }

    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } catch (err) {
      errors.push(`[${folder}] Invalid JSON in meta.json: ${err.message}`);
      continue;
    }

    if (meta.draft === true) {
      console.log(`  - Skipped draft: ${folder}`);
      continue;
    }

    const slug = String(meta.slug || folder).trim();
    if (!SLUG_RE.test(slug)) {
      errors.push(`[${folder}] Invalid slug "${slug}". Use lowercase letters, digits, and hyphens.`);
    }
    if (slug !== folder) {
      errors.push(`[${folder}] meta.json slug "${slug}" must match directory name "${folder}".`);
    }

    const issue = Number(meta.issue);
    if (!Number.isInteger(issue) || issue <= 0) {
      errors.push(`[${folder}] "issue" must be a positive integer (e.g. 1, 2, 3).`);
    } else if (seenIssues.has(issue)) {
      errors.push(`[${folder}] Duplicate issue #${issue} (already used by "${seenIssues.get(issue)}").`);
    } else {
      seenIssues.set(issue, folder);
    }

    if (!meta.title || typeof meta.title !== "string") {
      errors.push(`[${folder}] Missing required string field "title".`);
    }
    if (!meta.summary || typeof meta.summary !== "string") {
      errors.push(`[${folder}] Missing required string field "summary".`);
    }
    if (!meta.createdAt || !DATE_RE.test(String(meta.createdAt))) {
      errors.push(`[${folder}] "createdAt" must follow YYYY-MM-DD (e.g. 2026-12-15).`);
    }

    const entryFile = String(meta.entry || "index.html").replace(/^\.\//, "").replace(/\\/g, "/");
    if (!existsFile(path.join(gameDir, entryFile))) {
      errors.push(`[${folder}] Entry file not found: ${entryFile}`);
    }

    const coverFile =
      (meta.cover ? String(meta.cover).replace(/^\.\//, "").replace(/\\/g, "/") : "") ||
      findFirstExisting(gameDir, COVER_CANDIDATES);
    if (!coverFile || !existsFile(path.join(gameDir, coverFile))) {
      errors.push(`[${folder}] Cover image not found (expected cover.webp/png/jpg/svg or valid "cover" path).`);
    }

    let previewFile = meta.preview
      ? String(meta.preview).replace(/^\.\//, "").replace(/\\/g, "/")
      : findFirstExisting(gameDir, PREVIEW_CANDIDATES);
    if (previewFile && !existsFile(path.join(gameDir, previewFile))) {
      errors.push(`[${folder}] Preview image not found: ${previewFile}`);
      previewFile = "";
    }

    const insp = meta.inspiration && typeof meta.inspiration === "object" ? meta.inspiration : {};
    const screenshots = normalizeScreenshots(insp.screenshots, gameDir, errors, folder);

    const controls = Array.isArray(meta.controls)
      ? meta.controls
          .filter((c) => c && c.keys && c.action)
          .map((c) => ({ keys: String(c.keys), action: String(c.action) }))
      : [];

    const tags = Array.isArray(meta.tags)
      ? meta.tags.map((t) => String(t).trim()).filter(Boolean)
      : [];

    let saveMeta = null;
    if (meta.save && typeof meta.save === "object" && !Array.isArray(meta.save)) {
      const slots = {};
      if (meta.save.slots && typeof meta.save.slots === "object" && !Array.isArray(meta.save.slots)) {
        for (const [k, v] of Object.entries(meta.save.slots)) {
          const cleanKey = String(k || "").trim().toLowerCase();
          const cleanVal = String(v || "").trim().slice(0, 24);
          if (/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleanKey) && cleanVal) {
            slots[cleanKey] = cleanVal;
          }
        }
      }
      saveMeta = {
        enabled: meta.save.enabled !== false,
        summary: String(meta.save.summary || "").trim().slice(0, 120),
        ...(Object.keys(slots).length > 0 ? { slots } : {}),
      };
    }

    const pkg = buildPackageManifest(slug, gameDir, errors);

    games.push({
      slug,
      issue,
      title: String(meta.title || "").trim(),
      summary: String(meta.summary || "").trim(),
      createdAt: String(meta.createdAt || "").trim(),
      duration: String(meta.duration || "2-3分钟").trim(),
      tech: String(meta.tech || "HTML5 Canvas").trim(),
      aspectRatio: String(meta.aspectRatio || "16 / 9").trim(),
      entry: entryFile,
      cover: coverFile,
      ...(previewFile ? { preview: previewFile } : {}),
      tags,
      ...(saveMeta ? { save: saveMeta } : {}),
      howToPlay: String(meta.howToPlay || "").trim(),
      controls,
      inspiration: {
        platform: String(insp.platform || "原创").trim(),
        author: String(insp.author || "").trim(),
        date: String(insp.date || "").trim(),
        sourceUrl: String(insp.sourceUrl || "").trim(),
        quote: String(insp.quote || "").trim(),
        note: String(insp.note || "").trim(),
        screenshots,
      },
      package: pkg,
    });
  }

  for (const w of warnings) {
    console.warn(`WARN  ${w}`);
  }

  if (errors.length > 0) {
    console.error("\nValidation failed:");
    for (const e of errors) {
      console.error(`  ERR ${e}`);
    }
    process.exit(1);
  }

  games.sort(
    (a, b) =>
      b.issue - a.issue || String(b.createdAt).localeCompare(String(a.createdAt))
  );

  const payload = {
    schemaVersion: 1,
    generatedBy: "scripts/build-registry.mjs",
    games,
  };
  const nextJson = `${JSON.stringify(payload, null, 2)}\n`;

  if (checkOnly) {
    const prevJson = existsFile(REGISTRY_PATH) ? fs.readFileSync(REGISTRY_PATH, "utf8") : "";
    if (prevJson !== nextJson) {
      console.error("ERR games/registry.json is out of date. Run `npm run sync` to regenerate it.");
      process.exit(1);
    }
    console.log(`OK Validated ${games.length} game(s); games/registry.json is up to date.`);
    return;
  }

  fs.writeFileSync(REGISTRY_PATH, nextJson, "utf8");
  console.log(`OK Synced ${games.length} game(s) -> games/registry.json`);
}

main();
