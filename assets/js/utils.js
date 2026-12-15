/**
 * Shared formatting, URL, DOM safety, and asset resolution utilities.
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

export function formatDateMonth(dateStr) {
  if (!dateStr) return "";
  const match = String(dateStr).match(/^(\d{4})[-/.](\d{1,2})/);
  if (!match) return String(dateStr);
  return `${match[1]}.${match[2].padStart(2, "0")}`;
}

export function formatRelativeTime(timestamp) {
  if (!timestamp) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return "刚刚玩过";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return `${Math.floor(diffDay / 30)} 个月前`;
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

export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  return ok;
}

export function isMacPlatform() {
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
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
