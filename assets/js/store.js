/**
 * Minimal client-side preferences (localStorage only — theme & mute).
 */

const KEYS = {
  THEME: "edg_theme",
  MUTED: "edg_muted",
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
    // Ignore storage quota or private browsing restrictions
  }
}

export function getTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  if (current === "dark" || current === "light") return current;
  const saved = safeGet(KEYS.THEME);
  return saved === "light" ? "light" : "dark";
}

export function setTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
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
