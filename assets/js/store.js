/**
 * Anonymous client-side preferences & play history (localStorage only).
 */

const KEYS = {
  THEME: "edg_theme",
  MUTED: "edg_muted",
  HISTORY: "edg_history",
};

function safeGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore quota / privacy mode errors
  }
}

export function getTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  if (current === "dark" || current === "light") return current;
  const saved = safeGet(KEYS.THEME);
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function setTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  safeSet(KEYS.THEME, next);
  return next;
}

export function getMuted() {
  return safeGet(KEYS.MUTED) === "1";
}

export function setMuted(muted) {
  safeSet(KEYS.MUTED, muted ? "1" : "0");
}

export function getPlayHistory() {
  const raw = safeGet(KEYS.HISTORY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function recordPlay(slug) {
  if (!slug) return;
  const history = getPlayHistory();
  const prev = history[slug] || { count: 0, lastPlayedAt: 0 };
  history[slug] = {
    count: (Number(prev.count) || 0) + 1,
    lastPlayedAt: Date.now(),
  };
  safeSet(KEYS.HISTORY, JSON.stringify(history));
}

export function clearPlayHistory() {
  safeSet(KEYS.HISTORY, "{}");
}

export function getRecentSlugs(limit = 5) {
  const history = getPlayHistory();
  return Object.entries(history)
    .sort((a, b) => (b[1]?.lastPlayedAt || 0) - (a[1]?.lastPlayedAt || 0))
    .slice(0, limit)
    .map(([slug, info]) => ({ slug, ...info }));
}
