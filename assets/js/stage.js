/**
 * Game stage controller: iframe lifecycle, EDG host bridge, restart, and fullscreen.
 */

import { resolveGameAsset } from "./utils.js";

export class GameStage {
  constructor({ shellEl, viewportEl, iframeEl, loadingEl, onFullscreenChange }) {
    this.shellEl = shellEl;
    this.viewportEl = viewportEl;
    this.iframeEl = iframeEl;
    this.loadingEl = loadingEl;
    this.onFullscreenChange = onFullscreenChange;

    this.currentGame = null;
    this.theme = "dark";
    this.muted = false;

    this.iframeEl.addEventListener("load", () => {
      if (!this.currentGame) return;
      this.loadingEl.classList.add("is-hidden");
      this.syncBridgeState();
      this.applyDirectMediaMute();
    });

    const handleFs = () => {
      if (this.onFullscreenChange) {
        this.onFullscreenChange(this.isFullscreen());
      }
    };
    document.addEventListener("fullscreenchange", handleFs);
    document.addEventListener("webkitfullscreenchange", handleFs);
  }

  load(game, { theme, muted }) {
    this.currentGame = game;
    this.theme = theme === "light" ? "light" : "dark";
    this.muted = Boolean(muted);

    const aspect = game.aspectRatio || "16 / 9";
    this.viewportEl.style.setProperty("--stage-aspect", aspect);

    const entryUrl = this.buildEntryUrl(game);
    this.loadingEl.classList.remove("is-hidden");
    this.iframeEl.title = `${game.title} — 游戏舞台`;
    this.iframeEl.src = entryUrl;
  }

  unload() {
    this.currentGame = null;
    if (this.isFullscreen()) {
      this.exitFullscreen();
    }
    this.iframeEl.src = "about:blank";
  }

  buildEntryUrl(game, bustCache = false) {
    const base = resolveGameAsset(game.slug, game.entry || "index.html");
    const url = new URL(base, window.location.href);
    url.searchParams.set("theme", this.theme);
    url.searchParams.set("muted", this.muted ? "1" : "0");
    if (bustCache) {
      url.searchParams.set("_r", String(Date.now()));
    }
    return url.toString();
  }

  restart() {
    if (!this.currentGame) return;
    this.loadingEl.classList.remove("is-hidden");
    this.iframeEl.src = this.buildEntryUrl(this.currentGame, true);
  }

  setTheme(theme) {
    this.theme = theme === "light" ? "light" : "dark";
    this.post({ type: "EDG_THEME", theme: this.theme });
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.post({ type: "EDG_MUTE", muted: this.muted });
    this.applyDirectMediaMute();
  }

  syncBridgeState() {
    this.post({
      type: "EDG_INIT",
      theme: this.theme,
      muted: this.muted,
      slug: this.currentGame?.slug || "",
    });
    this.post({ type: "EDG_THEME", theme: this.theme });
    this.post({ type: "EDG_MUTE", muted: this.muted });
  }

  post(payload) {
    try {
      this.iframeEl.contentWindow?.postMessage(payload, "*");
    } catch {
      // Ignore cross-origin / unloaded iframe errors
    }
  }

  applyDirectMediaMute() {
    try {
      const doc = this.iframeEl.contentDocument;
      if (!doc) return;
      doc.querySelectorAll("audio, video").forEach((el) => {
        el.muted = this.muted;
      });
    } catch {
      // Ignore if cross-origin
    }
  }

  isFullscreen() {
    return Boolean(
      document.fullscreenElement || document.webkitFullscreenElement
    );
  }

  async toggleFullscreen() {
    if (this.isFullscreen()) {
      await this.exitFullscreen();
      return false;
    }
    const target = this.shellEl;
    if (target.requestFullscreen) {
      await target.requestFullscreen();
      return true;
    }
    if (target.webkitRequestFullscreen) {
      target.webkitRequestFullscreen();
      return true;
    }
    return false;
  }

  async exitFullscreen() {
    if (document.exitFullscreen) {
      await document.exitFullscreen();
    } else if (document.webkitExitFullscreen) {
      document.webkitExitFullscreen();
    }
  }
}
