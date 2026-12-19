/**
 * EveryDayGame — Browser-Side On-The-Fly Offline Game Exporter
 *
 * Fetches the already-hosted game source files and shared dependencies directly
 * from the static site, builds a double-click-playable offline HTML + readable
 * source bundle + beginner guide right in the browser, and triggers download —
 * zero backend server, zero duplicate ZIP binaries in Git.
 */

import {
  assembleGameOfflinePackage,
  buildStandalonePlayHtml,
  decodeUtf8,
  formatBytes,
  getExportNames,
  getExtension,
  normalizePosixPath,
  resolveRepoRelativePath,
  scanCssLocalReferences,
  scanHtmlLocalReferences,
  scanJsModuleSpecifiers,
} from "./packager-core.js";

const fileMapCache = new Map();

function toSiteRelativeUrl(repoPath) {
  const clean = normalizePosixPath(repoPath).replace(/^\/+/, "");
  return `./${clean.split("/").map(encodeURIComponent).join("/")}`;
}

async function fetchRepoFileBytes(repoPath) {
  const url = toSiteRelativeUrl(repoPath);
  const res = await fetch(url, { cache: "default" });
  if (!res.ok) {
    throw new Error(`无法读取文件 ${repoPath} (HTTP ${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Fallback dynamic dependency crawler when `game.package` manifest is missing.
 */
async function crawlGameFilesFallback(game, onProgress) {
  const slug = game.slug;
  const entry = normalizePosixPath(game.entry || "index.html");
  const seeds = [`games/${slug}/${entry}`, `games/${slug}/meta.json`];

  if (game.cover) seeds.push(`games/${slug}/${normalizePosixPath(game.cover)}`);
  if (game.preview) seeds.push(`games/${slug}/${normalizePosixPath(game.preview)}`);
  const shots = Array.isArray(game.inspiration?.screenshots) ? game.inspiration.screenshots : [];
  for (const s of shots) {
    const src = typeof s === "string" ? s : s?.src;
    if (src && !/^(https?:)?\/\//i.test(src)) {
      seeds.push(`games/${slug}/${normalizePosixPath(src)}`);
    }
  }

  const fileMap = new Map();
  const queue = [...new Set(seeds.map(normalizePosixPath))];
  const visited = new Set();

  while (queue.length > 0) {
    const repoPath = queue.shift();
    if (!repoPath || visited.has(repoPath)) continue;
    visited.add(repoPath);

    onProgress?.(`正在读取 ${repoPath}…`);
    let bytes;
    try {
      bytes = await fetchRepoFileBytes(repoPath);
    } catch {
      continue;
    }
    fileMap.set(repoPath, bytes);

    const ext = getExtension(repoPath);
    if (ext === ".html" || ext === ".htm") {
      for (const ref of scanHtmlLocalReferences(decodeUtf8(bytes), repoPath)) {
        if (!visited.has(ref)) queue.push(ref);
      }
    } else if (ext === ".css") {
      for (const ref of scanCssLocalReferences(decodeUtf8(bytes), repoPath)) {
        if (!visited.has(ref)) queue.push(ref);
      }
    } else if (ext === ".js" || ext === ".mjs") {
      for (const hit of scanJsModuleSpecifiers(decodeUtf8(bytes))) {
        const ref = resolveRepoRelativePath(repoPath, hit.specifier, { requireDotPrefix: true });
        if (ref && !visited.has(ref)) queue.push(ref);
      }
    }
  }

  return fileMap;
}

async function loadGameFileMap(game, { onProgress } = {}) {
  if (fileMapCache.has(game.slug)) {
    return fileMapCache.get(game.slug);
  }

  const manifest = game.package;
  const manifestGameFiles = Array.isArray(manifest?.files) ? manifest.files : [];
  const manifestSharedDeps = Array.isArray(manifest?.sharedDeps) ? manifest.sharedDeps : [];

  if (manifestGameFiles.length === 0) {
    const crawled = await crawlGameFilesFallback(game, onProgress);
    fileMapCache.set(game.slug, crawled);
    return crawled;
  }

  const repoPaths = [];
  for (const f of manifestGameFiles) {
    const p = typeof f === "string" ? f : f?.path;
    if (p) repoPaths.push(normalizePosixPath(`games/${game.slug}/${p}`));
  }
  for (const dep of manifestSharedDeps) {
    const p = typeof dep === "string" ? dep : dep?.path;
    if (p) repoPaths.push(normalizePosixPath(p));
  }

  const uniquePaths = [...new Set(repoPaths)];
  const fileMap = new Map();
  let completed = 0;

  // Fetch concurrently in small batches for fast & friendly progress feedback
  const BATCH_SIZE = 6;
  for (let i = 0; i < uniquePaths.length; i += BATCH_SIZE) {
    const batch = uniquePaths.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (repoPath) => {
        const bytes = await fetchRepoFileBytes(repoPath);
        fileMap.set(repoPath, bytes);
        completed += 1;
        onProgress?.(`正在收集源码与素材 (${completed}/${uniquePaths.length})…`);
      })
    );
  }

  fileMapCache.set(game.slug, fileMap);
  return fileMap;
}

function triggerBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 4000);
}

export function getGamePackageSummary(game) {
  const names = getExportNames(game);
  const pkg = game?.package || null;
  const gameFilesCount = Array.isArray(pkg?.files) ? pkg.files.length : 0;
  const sharedCount = Array.isArray(pkg?.sharedDeps) ? pkg.sharedDeps.length : 0;
  const totalFiles = gameFilesCount + sharedCount;
  const totalBytes = Number(pkg?.totalBytes) || 0;
  // ZIP contains both standalone playable HTML + readable source/ + guides (~65% of raw bytes)
  const estZipBytes = totalBytes > 0 ? Math.round(totalBytes * 0.65) : 0;

  return {
    names,
    gameFilesCount,
    sharedCount,
    totalFiles,
    totalBytes,
    totalSizeLabel: totalBytes > 0 ? formatBytes(totalBytes) : "动态计算",
    estZipLabel: estZipBytes > 0 ? `约 ${formatBytes(estZipBytes)}` : "按需压缩",
  };
}

export async function downloadGameZip(
  game,
  { onProgress, seedSave = null, saveBackupJson = null } = {}
) {
  const fileMap = await loadGameFileMap(game, { onProgress });
  const result = await assembleGameOfflinePackage(game, fileMap, {
    onProgress,
    seedSave,
    saveBackupJson,
  });
  const blob = new Blob([result.zipBytes], { type: "application/zip" });
  triggerBlobDownload(blob, result.names.zipFileName);
  return {
    fileName: result.names.zipFileName,
    sizeBytes: result.zipBytes.byteLength,
    sizeLabel: formatBytes(result.zipBytes.byteLength),
    fileCount: result.fileCount,
  };
}

export async function downloadGameStandaloneHtml(
  game,
  { onProgress, seedSave = null } = {}
) {
  const fileMap = await loadGameFileMap(game, { onProgress });
  onProgress?.("正在封装单文件离线网页…");
  const html = buildStandalonePlayHtml(game, fileMap, { seedSave });
  const names = getExportNames(game);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  triggerBlobDownload(blob, names.standaloneFileName);
  return {
    fileName: names.standaloneFileName,
    sizeBytes: blob.size,
    sizeLabel: formatBytes(blob.size),
  };
}
