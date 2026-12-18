/**
 * Shared formatting, URL routing, DOM safety, and relative asset utilities.
 */

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatIssue(issue) {
  const n = Number(issue);
  if (!Number.isFinite(n) || n <= 0) return "#00";
  return `#${String(Math.floor(n)).padStart(2, "0")}`;
}

export function formatSlotCode(num) {
  const n = Number(num);
  if (!Number.isFinite(n) || n <= 0) return "#000";
  return `#${String(Math.floor(n)).padStart(3, "0")}`;
}

export function formatDateMonth(dateStr) {
  if (!dateStr) return "";
  const match = String(dateStr).match(/^(\d{4})[-/.](\d{1,2})/);
  if (!match) return String(dateStr);
  return `${match[1]}.${match[2].padStart(2, "0")}`;
}

export function resolveGameAsset(slug, relativePath) {
  if (!relativePath) return "";
  if (/^(https?:)?\/\//i.test(relativePath) || relativePath.startsWith("data:")) {
    return relativePath;
  }
  const cleanPath = String(relativePath).replace(/^\.\//, "").replace(/^\/+/, "");
  return `./games/${encodeURIComponent(slug)}/${cleanPath}`;
}

export function getGameSlugFromLocation() {
  const params = new URLSearchParams(window.location.search);
  const querySlug = params.get("game");
  if (querySlug) return querySlug.trim();

  const hashMatch = window.location.hash.match(/^#\/game\/([^/?#]+)/);
  if (hashMatch) return decodeURIComponent(hashMatch[1]).trim();

  return null;
}

export function getFocusSectionFromLocation() {
  const params = new URLSearchParams(window.location.search);
  return params.get("focus") || null;
}

export function buildGameUrl(slug, options = {}) {
  const url = new URL(window.location.href);
  url.hash = "";
  if (slug) {
    url.searchParams.set("game", slug);
  } else {
    url.searchParams.delete("game");
  }
  if (options.focus) {
    url.searchParams.set("focus", options.focus);
  } else {
    url.searchParams.delete("focus");
  }
  return url.toString();
}

export function isEditableElement(el) {
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    el.isContentEditable
  );
}
