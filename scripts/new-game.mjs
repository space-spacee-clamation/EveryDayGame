#!/usr/bin/env node
/**
 * Scaffolds a new game folder under games/<slug>/ from games/_template/.
 *
 * Usage:
 *   npm run new-game -- 003-my-idea
 *   npm run new-game -- 003-my-idea --title "我的脑洞游戏" --platform "贴吧"
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const GAMES_DIR = path.join(ROOT, "games");
const TEMPLATE_DIR = path.join(GAMES_DIR, "_template");

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

function parseArgs(argv) {
  const args = { slug: "", title: "", platform: "贴吧" };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--title" && argv[i + 1]) {
      args.title = argv[++i];
    } else if (token === "--platform" && argv[i + 1]) {
      args.platform = argv[++i];
    } else if (!token.startsWith("--") && !args.slug) {
      args.slug = token.trim().toLowerCase();
    }
  }
  return args;
}

function getNextIssueNumber() {
  let maxIssue = 0;
  if (!fs.existsSync(GAMES_DIR)) return 1;
  for (const entry of fs.readdirSync(GAMES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith("_") || entry.name.startsWith(".")) {
      continue;
    }
    const metaPath = path.join(GAMES_DIR, entry.name, "meta.json");
    if (!fs.existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      const n = Number(meta.issue);
      if (Number.isInteger(n) && n > maxIssue) maxIssue = n;
    } catch {
      // Ignore malformed meta when computing next issue
    }
  }
  return maxIssue + 1;
}

function getTodayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function copyRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function main() {
  const { slug, title, platform } = parseArgs(process.argv.slice(2));
  if (!slug) {
    console.log('Usage: npm run new-game -- <slug> [--title "游戏标题"] [--platform "贴吧"]');
    console.log('Example: npm run new-game -- 003-cyber-woodfish --title "赛博敲木鱼" --platform "小红书"');
    process.exit(1);
  }

  if (!SLUG_RE.test(slug)) {
    console.error(`Error: invalid slug "${slug}". Use lowercase letters, digits, and hyphens (e.g. 003-cyber-woodfish).`);
    process.exit(1);
  }

  if (!fs.existsSync(TEMPLATE_DIR)) {
    console.error("Error: games/_template/ not found.");
    process.exit(1);
  }

  const targetDir = path.join(GAMES_DIR, slug);
  if (fs.existsSync(targetDir)) {
    console.error(`Error: directory already exists -> games/${slug}`);
    process.exit(1);
  }

  const nextIssue = getNextIssueNumber();
  const today = getTodayIso();

  copyRecursive(TEMPLATE_DIR, targetDir);
  fs.mkdirSync(path.join(targetDir, "inspiration"), { recursive: true });

  const metaPath = path.join(targetDir, "meta.json");
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  meta.slug = slug;
  meta.issue = nextIssue;
  meta.title = title || `新脑洞作品 #${String(nextIssue).padStart(2, "0")}`;
  meta.createdAt = today;
  meta.draft = false;
  if (meta.inspiration) {
    meta.inspiration.platform = platform;
    meta.inspiration.screenshots = [];
  }
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");

  console.log(`\nCreated new game scaffold -> games/${slug}/`);
  console.log(`  Issue    : #${String(nextIssue).padStart(2, "0")}`);
  console.log(`  Date     : ${today}`);
  console.log("\nNext steps:");
  console.log(`  1. Put your game code into games/${slug}/index.html`);
  console.log(`  2. Replace games/${slug}/cover.svg (or add cover.png / cover.webp)`);
  console.log(`  3. Drop inspiration screenshot(s) directly into games/${slug}/inspiration/`);
  console.log(`  4. Edit games/${slug}/meta.json`);
  console.log("  5. Run `npm run sync` to update games/registry.json");
  console.log("  6. Run `npm run dev` to preview locally\n");
}

main();
