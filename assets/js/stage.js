/**
 * Game stage controller: iframe lifecycle, EDG host bridge (theme, mute,
 * Happy Beans wallet/IAP & unified local Save protocol), restart, and fullscreen.
 */

import { resolveGameAsset } from "./utils.js";

const WALLET_REQUEST_TYPES = new Set([
  "EDG_WALLET_QUERY",
  "EDG_WALLET_EARN",
  "EDG_WALLET_SPEND",
  "EDG_WALLET_CLAIM_FREE",
  "EDG_IAP_PURCHASE",
  "EDG_WALLET_OPEN_SHOP",
]);

const SAVE_REQUEST_TYPES = new Set([
  "EDG_SAVE_QUERY",
  "EDG_SAVE_SET",
  "EDG_SAVE_REMOVE",
  "EDG_SAVE_CLEAR",
  "EDG_SAVE_OPEN_MANAGER",
]);

export class GameStage {
  constructor({
    shellEl,
    viewportEl,
    iframeEl,
    loadingEl,
    onFullscreenChange,
    getWalletState,
    onWalletRequest,
    getSaveState,
    onSaveRequest,
  }) {
    this.shellEl = shellEl;
    this.viewportEl = viewportEl;
    this.iframeEl = iframeEl;
    this.loadingEl = loadingEl;
    this.onFullscreenChange = onFullscreenChange;
    this.getWalletState = getWalletState;
    this.onWalletRequest = onWalletRequest;
    this.getSaveState = getSaveState;
    this.onSaveRequest = onSaveRequest;

    this.currentGame = null;
    this.sessionToken = 0;
    this.theme = "dark";
    this.muted = false;

    this.iframeEl.addEventListener("load", () => {
      if (!this.currentGame) return;
      this.loadingEl.classList.add("is-hidden");
      this.syncBridgeState();
      this.applyDirectMediaMute();
    });

    window.addEventListener("message", (event) => {
      this.handleIframeMessage(event);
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
    this.sessionToken += 1;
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
    this.sessionToken += 1;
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
    if (game.slug) {
      url.searchParams.set("slug", game.slug);
    }
    if (bustCache) {
      url.searchParams.set("_r", String(Date.now()));
    }
    return url.toString();
  }

  restart() {
    if (!this.currentGame) return;
    this.sessionToken += 1;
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

  syncWallet({ balance, delta = 0, reason = "", entitlements } = {}) {
    if (!this.currentGame) return;
    const state = this.getWalletState ? this.getWalletState(this.currentGame.slug) : null;
    this.post({
      type: "EDG_WALLET_UPDATE",
      balance: typeof balance === "number" ? balance : state?.balance ?? 0,
      delta,
      reason,
      entitlements: entitlements || state?.entitlements || {},
    });
  }

  syncSave({ record, reason = "sync", slot = "" } = {}) {
    if (!this.currentGame) return;
    const slug = this.currentGame.slug || "";
    const saveState = this.getSaveState ? this.getSaveState(slug) : null;
    this.post({
      type: "EDG_SAVE_UPDATE",
      reason,
      slot,
      persistent: saveState?.persistent ?? true,
      limitBytes: saveState?.limitBytes,
      record: record || saveState?.record,
    });
  }

  syncBridgeState() {
    const slug = this.currentGame?.slug || "";
    const currency = this.getWalletState ? this.getWalletState(slug) : null;
    const save = this.getSaveState ? this.getSaveState(slug) : null;

    this.post({
      type: "EDG_INIT",
      theme: this.theme,
      muted: this.muted,
      slug,
      currency: currency || undefined,
      save: save || undefined,
    });
    this.post({ type: "EDG_THEME", theme: this.theme });
    this.post({ type: "EDG_MUTE", muted: this.muted });
    if (currency) {
      this.post({
        type: "EDG_WALLET_UPDATE",
        balance: currency.balance,
        delta: 0,
        reason: "初始化同步",
        entitlements: currency.entitlements || {},
      });
    }
  }

  async handleIframeMessage(event) {
    if (!this.currentGame) return;
    if (event.source !== this.iframeEl.contentWindow) return;

    const msg = event.data;
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") {
      return;
    }

    const isWallet = WALLET_REQUEST_TYPES.has(msg.type);
    const isSave = !isWallet && SAVE_REQUEST_TYPES.has(msg.type);
    if (!isWallet && !isSave) return;

    const handler = isWallet ? this.onWalletRequest : this.onSaveRequest;
    const resultType = isWallet ? "EDG_IAP_RESULT" : "EDG_SAVE_RESULT";
    if (typeof handler !== "function") return;

    const activeToken = this.sessionToken;
    const activeGame = this.currentGame;

    try {
      const result = await handler(msg.type, msg, activeGame);
      if (this.sessionToken !== activeToken || !this.currentGame) return;

      if (msg.requestId && result && typeof result === "object") {
        this.post({
          type: resultType,
          requestId: msg.requestId,
          ...result,
        });
      }
    } catch (err) {
      console.warn(`[EveryDayGame Stage] ${isWallet ? "wallet" : "save"} bridge error:`, err);
      if (this.sessionToken === activeToken && msg.requestId) {
        this.post({
          type: resultType,
          requestId: msg.requestId,
          ok: false,
          code: "HOST_ERROR",
        });
      }
    }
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
