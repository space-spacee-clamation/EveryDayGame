#!/usr/bin/env node
/**
 * Optional Zero-Dependency Local Offline Packager CLI for EveryDayGame.
 *
 * Uses the exact same isomorphic core (`assets/js/packager-core.js`) as the
 * website's client-side downloader, letting maintainers export local `.zip`
 * bundles and standalone `.html` files into `dist-packages/` (gitignored)
 * whenever they want to share a game directly in chat groups or forums.
 *
 * Usage:
 *   npm run pack                       # pack all published games in registry.json
 *   npm run pack -- 001-skull-dice     # pack a specific game by slug
 *   npm run pack -- --out ./my-export  # custom output directory
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import {
  assembleGameOfflinePackage,
  formatBytes,
  normalizePosixPath,
} from "../assets/js/packager-core.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REGISTRY_PATH = path.join(ROOT, "games", "registry.json");

function parseArgs(argv) {
  const slugs = [];
  let outDir = path.join(ROOT, "dist-packages");

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out" && argv[i + 1]) {
      outDir = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        [
          "Usage: npm run pack [-- <slug>...] [-- --out <dir>]",
          "",
          "Exports offline playable .zip bundles and single-file .html builds",
          "into dist-packages/ (ignored by git).",
        ].join("\n")
      );
      process.exit(0);
    } else if (!arg.startsWith("-")) {
      slugs.push(arg);
    }
  }
  return { slugs, outDir };
}

function loadFileMapFromDisk(game) {
  const pkg = game.package;
  if (!pkg || !Array.isArray(pkg.files) || pkg.files.length === 0) {
    throw new Error(
      `Game "${game.slug}" is missing package manifest in games/registry.json. Run \`npm run sync\` first.`
    );
  }

  const fileMap = new Map();
  for (const f of pkg.files) {
    const rel = typeof f === "string" ? f : f.path;
    const repoPath = normalizePosixPath(`games/${game.slug}/${rel}`);
    fileMap.set(repoPath, new Uint8Array(fs.readFileSync(path.join(ROOT, repoPath))));
  }
  for (const d of pkg.sharedDeps || []) {
    const repoPath = normalizePosixPath(typeof d === "string" ? d : d.path);
    fileMap.set(repoPath, new Uint8Array(fs.readFileSync(path.join(ROOT, repoPath))));
  }
  return fileMap;
}

async function main() {
  if (!fs.existsSync(REGISTRY_PATH)) {
    console.error("Error: games/registry.json not found. Run `npm run sync` first.");
    process.exit(1);
  }

  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, "utf8"));
  const allGames = Array.isArray(registry?.games) ? registry.games : [];
  const { slugs, outDir } = parseArgs(process.argv.slice(2));

  const targets =
    slugs.length > 0
      ? allGames.filter((g) => slugs.includes(g.slug))
      : allGames;

  if (targets.length === 0) {
    console.error(
      slugs.length > 0
        ? `Error: no published game matched slug(s): ${slugs.join(", ")}`
        : "No published games found in games/registry.json."
    );
    process.exit(1);
  }

  fs.mkdirSync(outDir, { recursive: true });

  const deflateRawNode = async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes, { level: 9 }));

  for (const game of targets) {
    const fileMap = loadFileMapFromDisk(game);
    const result = await assembleGameOfflinePackage(game, fileMap, {
      deflateRaw: deflateRawNode,
    });

    const zipOut = path.join(outDir, result.names.zipFileName);
    const htmlOut = path.join(outDir, result.names.standaloneFileName);

    fs.writeFileSync(zipOut, result.zipBytes);
    fs.writeFileSync(htmlOut, result.standaloneHtml, "utf8");

    console.log(
      `OK [${game.slug}] ->\n` +
        `   ZIP  : ${path.relative(ROOT, zipOut)} (${formatBytes(result.zipBytes.byteLength)}, ${result.fileCount} files)\n` +
        `   HTML : ${path.relative(ROOT, htmlOut)} (${formatBytes(Buffer.byteLength(result.standaloneHtml, "utf8"))})`
    );
  }
}

main().catch((err) => {
  console.error("Pack failed:", err);
  process.exit(1);
});
