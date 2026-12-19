/**
 * EveryDayGame Drop-in Game SDK (v2) — Theme, Mute, & Happy Beans (欢乐豆) IAP API
 *
 * Usage inside games/<slug>/index.html:
 *   <script src="../../assets/js/edg-sdk.js"></script>
 *
 * Works seamlessly BOTH inside the EveryDayGame host stage (iframe postMessage)
 * AND when opened directly in a standalone tab (same-origin localStorage fallback
 * with built-in lightweight checkout / free-claim dialog).
 */
(function (global) {
  "use strict";

  if (global.EDG && global.EDG.__initialized) return;

  const WALLET_KEY = "edg_beans_wallet_v1";
  const INITIAL_BALANCE = 1000;
  const MAX_BALANCE = 999_999_999;
  const MAX_LEDGER = 60;
  const MAX_ONCE_IDS = 300;
  const REQUEST_TIMEOUT_MS = 120_000;

  const params = new URLSearchParams(global.location.search);
  const inHost = (function () {
    try {
      return global.parent && global.parent !== global;
    } catch {
      return true;
    }
  })();

  function inferSlugFromPath() {
    if (typeof global.__EDG_GAME_SLUG__ === "string" && global.__EDG_GAME_SLUG__.trim()) {
      return global.__EDG_GAME_SLUG__.trim().toLowerCase();
    }
    const fromParam = params.get("slug");
    if (fromParam) return fromParam.trim().toLowerCase();
    const match = global.location.pathname.match(/\/games\/([^/]+)\//i);
    return match ? decodeURIComponent(match[1]).toLowerCase() : "standalone-game";
  }

  function clampInt(val, min, max) {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return min;
    return Math.max(min, Math.min(max, n));
  }

  function sanitizeText(val, fallback, maxLen) {
    const s = String(val == null ? "" : val).trim();
    return s ? s.slice(0, maxLen || 64) : fallback;
  }

  function createId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function formatBeans(n) {
    return clampInt(n, 0, Number.MAX_SAFE_INTEGER).toLocaleString("zh-CN");
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* ------------------------------------------------------------------------
   * LocalStorage Wallet Fallback (used when played standalone or before EDG_INIT)
   * ------------------------------------------------------------------------ */
  function createFreshWallet() {
    return {
      version: 1,
      balance: INITIAL_BALANCE,
      totalEarned: INITIAL_BALANCE,
      totalSpent: 0,
      freeClaimCount: 0,
      claimedOnceIds: [],
      entitlements: {},
      ledger: [
        {
          id: createId("tx"),
          type: "claim",
          amount: INITIAL_BALANCE,
          balanceAfter: INITIAL_BALANCE,
          reason: "开馆见面礼",
          gameSlug: "",
          itemId: "",
          ts: Date.now(),
        },
      ],
    };
  }

  let memoryWallet = null;

  function readLocalWallet() {
    try {
      const raw = global.localStorage.getItem(WALLET_KEY);
      if (!raw) {
        const fresh = memoryWallet || createFreshWallet();
        memoryWallet = fresh;
        global.localStorage.setItem(WALLET_KEY, JSON.stringify(fresh));
        return fresh;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return createFreshWallet();
      parsed.balance = clampInt(parsed.balance, 0, MAX_BALANCE);
      parsed.totalEarned = clampInt(parsed.totalEarned, parsed.balance, Number.MAX_SAFE_INTEGER);
      parsed.totalSpent = clampInt(parsed.totalSpent, 0, Number.MAX_SAFE_INTEGER);
      parsed.freeClaimCount = clampInt(parsed.freeClaimCount, 0, Number.MAX_SAFE_INTEGER);
      if (!Array.isArray(parsed.claimedOnceIds)) parsed.claimedOnceIds = [];
      if (!parsed.entitlements || typeof parsed.entitlements !== "object") {
        parsed.entitlements = {};
      }
      if (!Array.isArray(parsed.ledger)) parsed.ledger = [];
      memoryWallet = parsed;
      return parsed;
    } catch {
      if (!memoryWallet) memoryWallet = createFreshWallet();
      return memoryWallet;
    }
  }

  function writeLocalWallet(wallet) {
    memoryWallet = wallet;
    try {
      global.localStorage.setItem(WALLET_KEY, JSON.stringify(wallet));
    } catch {
      // Ignore storage quota or restricted context
    }
  }

  function pushLocalLedger(wallet, entry) {
    wallet.ledger.unshift(Object.assign({ id: createId("tx"), ts: Date.now() }, entry));
    if (wallet.ledger.length > MAX_LEDGER) {
      wallet.ledger.length = MAX_LEDGER;
    }
  }

  /* ------------------------------------------------------------------------
   * Runtime State & Event Listeners
   * ------------------------------------------------------------------------ */
  const initialLocal = readLocalWallet();
  const state = {
    slug: inferSlugFromPath(),
    theme: params.get("theme") === "light" ? "light" : "dark",
    muted: params.get("muted") === "1",
    balance: initialLocal.balance,
    entitlements: Object.assign({}, initialLocal.entitlements[inferSlugFromPath()] || {}),
    hostReady: false,
  };

  const listeners = {
    theme: new Set(),
    mute: new Set(),
    beans: new Set(),
  };

  const pendingRequests = new Map();

  function notify(set, payload) {
    set.forEach((fn) => {
      try {
        fn(payload);
      } catch (err) {
        console.warn("[EDG SDK] listener error:", err);
      }
    });
  }

  function emitBeansChange(delta, reason) {
    notify(listeners.beans, {
      balance: state.balance,
      delta: delta || 0,
      reason: reason || "",
      entitlements: Object.assign({}, state.entitlements),
    });
  }

  function syncFromLocalStorage(reason) {
    const prev = state.balance;
    const w = readLocalWallet();
    state.balance = w.balance;
    state.entitlements = Object.assign({}, w.entitlements[state.slug] || {});
    emitBeansChange(state.balance - prev, reason || "同步欢乐豆");
  }

  function sendToHost(payload) {
    if (!inHost) return false;
    try {
      global.parent.postMessage(payload, "*");
      return true;
    } catch {
      return false;
    }
  }

  function requestHost(type, payload) {
    return new Promise((resolve) => {
      const requestId = createId("req");
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        resolve({
          ok: false,
          code: "HOST_TIMEOUT",
          balance: state.balance,
          entitlements: Object.assign({}, state.entitlements),
        });
      }, REQUEST_TIMEOUT_MS);

      pendingRequests.set(requestId, { resolve, timer });
      const sent = sendToHost(Object.assign({ type, requestId }, payload));
      if (!sent) {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        resolve({
          ok: false,
          code: "HOST_UNAVAILABLE",
          balance: state.balance,
          entitlements: Object.assign({}, state.entitlements),
        });
      }
    });
  }

  /* ------------------------------------------------------------------------
   * Host Message Listener & Cross-Tab Storage Sync
   * ------------------------------------------------------------------------ */
  global.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;

    if (msg.type === "EDG_INIT") {
      state.hostReady = true;
      if (msg.slug) state.slug = String(msg.slug).toLowerCase();
      if (msg.theme === "dark" || msg.theme === "light") {
        state.theme = msg.theme;
        notify(listeners.theme, state.theme);
      }
      if (typeof msg.muted === "boolean") {
        state.muted = msg.muted;
        notify(listeners.mute, state.muted);
      }
      if (msg.currency && typeof msg.currency === "object") {
        const prev = state.balance;
        if (typeof msg.currency.balance === "number") {
          state.balance = clampInt(msg.currency.balance, 0, MAX_BALANCE);
        }
        if (msg.currency.entitlements && typeof msg.currency.entitlements === "object") {
          state.entitlements = Object.assign({}, msg.currency.entitlements);
        }
        emitBeansChange(state.balance - prev, "初始化同步");
      }
      return;
    }

    if (msg.type === "EDG_THEME") {
      const next = msg.theme === "light" ? "light" : "dark";
      if (next !== state.theme) {
        state.theme = next;
        notify(listeners.theme, state.theme);
      }
      return;
    }

    if (msg.type === "EDG_MUTE") {
      const next = Boolean(msg.muted);
      if (next !== state.muted) {
        state.muted = next;
        notify(listeners.mute, state.muted);
      }
      return;
    }

    if (msg.type === "EDG_WALLET_UPDATE") {
      const prev = state.balance;
      if (typeof msg.balance === "number") {
        state.balance = clampInt(msg.balance, 0, MAX_BALANCE);
      }
      if (msg.entitlements && typeof msg.entitlements === "object") {
        state.entitlements = Object.assign({}, msg.entitlements);
      }
      const delta = typeof msg.delta === "number" ? msg.delta : state.balance - prev;
      emitBeansChange(delta, msg.reason || "");
      return;
    }

    if (msg.type === "EDG_IAP_RESULT" && msg.requestId) {
      const pending = pendingRequests.get(msg.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        pendingRequests.delete(msg.requestId);
        if (typeof msg.balance === "number") {
          state.balance = clampInt(msg.balance, 0, MAX_BALANCE);
        }
        if (msg.entitlements && typeof msg.entitlements === "object") {
          state.entitlements = Object.assign({}, msg.entitlements);
        }
        pending.resolve(msg);
      }
    }
  });

  global.addEventListener("storage", (event) => {
    if (event.key === WALLET_KEY) {
      syncFromLocalStorage("跨标签页同步");
    }
  });

  /* ------------------------------------------------------------------------
   * Standalone Lightweight Modal Fallback (when opened in "独立窗口" without host)
   * ------------------------------------------------------------------------ */
  function createStandaloneModal({ title, eyebrow, bodyHtml, actions }) {
    return new Promise((resolve) => {
      const dark = state.theme !== "light";
      const overlay = document.createElement("div");
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.style.cssText = [
        "position:fixed;inset:0;z-index:2147483640;display:flex;align-items:center;justify-content:center;padding:20px;",
        dark ? "background:rgba(12,11,10,0.72);" : "background:rgba(226,220,211,0.72);",
        "backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);",
        'font-family:"Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif;',
      ].join("");

      const card = document.createElement("div");
      card.style.cssText = [
        "width:min(400px,100%);border-radius:20px;padding:22px 24px;",
        dark
          ? "background:rgba(24,21,18,0.92);color:#f1ece4;border:1px solid rgba(241,236,228,0.16);box-shadow:0 24px 64px rgba(0,0,0,0.55);"
          : "background:rgba(250,247,242,0.95);color:#1a1816;border:1px solid rgba(32,28,24,0.14);box-shadow:0 24px 60px rgba(42,34,26,0.16);",
      ].join("");

      const subColor = dark ? "#a69d92" : "#5b534b";
      const accent = dark ? "#b8a38d" : "#7a6a5b";

      card.innerHTML = `
        <div style="font-family:ui-monospace,monospace;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:${accent};margin-bottom:6px;">${escapeHtml(eyebrow)}</div>
        <div style="font-size:18px;font-weight:600;margin-bottom:12px;">${escapeHtml(title)}</div>
        <div style="font-size:13.5px;line-height:1.65;color:${subColor};margin-bottom:18px;">${bodyHtml}</div>
        <div data-edg-actions style="display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;"></div>
      `;

      const actionWrap = card.querySelector("[data-edg-actions]");

      function finish(val) {
        global.removeEventListener("keydown", onKey);
        overlay.remove();
        resolve(val);
      }

      function onKey(e) {
        if (e.key === "Escape") finish(null);
      }

      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) finish(null);
      });
      global.addEventListener("keydown", onKey);

      actions.forEach((act) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = act.label;
        const primary = act.primary;
        btn.style.cssText = [
          "height:38px;padding:0 16px;border-radius:999px;font-size:13px;font-weight:500;cursor:pointer;border:1px solid transparent;",
          primary
            ? dark
              ? "background:#eee7dd;color:#141210;"
              : "background:#1e1b18;color:#f5f0e8;"
            : dark
            ? "background:rgba(241,236,228,0.06);color:#f1ece4;border-color:rgba(241,236,228,0.16);"
            : "background:rgba(32,28,24,0.05);color:#1a1816;border-color:rgba(32,28,24,0.14);",
        ].join("");
        btn.addEventListener("click", () => {
          if (typeof act.onClick === "function") {
            const stayOpen = act.onClick({ finish, overlay, card });
            if (stayOpen === true) return;
          }
          finish(act.value);
        });
        actionWrap.appendChild(btn);
      });

      overlay.appendChild(card);
      document.body.appendChild(overlay);
    });
  }

  /* ------------------------------------------------------------------------
   * Local Fallback Operations (Standalone Mode)
   * ------------------------------------------------------------------------ */
  function localClaimFree(amount, reason) {
    const w = readLocalWallet();
    const clean = clampInt(amount, 0, MAX_BALANCE);
    if (clean <= 0) return { ok: false, code: "INVALID_AMOUNT", balance: w.balance };
    const next = Math.min(MAX_BALANCE, w.balance + clean);
    const actual = next - w.balance;
    w.balance = next;
    w.totalEarned += actual;
    w.freeClaimCount += 1;
    const text = sanitizeText(reason, "免费领取欢乐豆", 64);
    pushLocalLedger(w, {
      type: "claim",
      amount: actual,
      balanceAfter: w.balance,
      reason: text,
      gameSlug: state.slug,
      itemId: "",
    });
    writeLocalWallet(w);
    state.balance = w.balance;
    emitBeansChange(actual, text);
    return { ok: true, amount: actual, balance: w.balance };
  }

  function localEarn(amount, reason, onceId) {
    const w = readLocalWallet();
    const clean = clampInt(amount, 0, MAX_BALANCE);
    if (clean <= 0) return { ok: false, code: "INVALID_AMOUNT", balance: w.balance };
    const cleanOnce = sanitizeText(onceId, "", 96);
    const scopedOnce = cleanOnce ? `${state.slug}:${cleanOnce}` : "";
    if (scopedOnce && w.claimedOnceIds.includes(scopedOnce)) {
      return { ok: false, code: "ALREADY_CLAIMED", balance: w.balance };
    }
    const next = Math.min(MAX_BALANCE, w.balance + clean);
    const actual = next - w.balance;
    if (scopedOnce) {
      w.claimedOnceIds.push(scopedOnce);
      if (w.claimedOnceIds.length > MAX_ONCE_IDS) {
        w.claimedOnceIds = w.claimedOnceIds.slice(-MAX_ONCE_IDS);
      }
    }
    w.balance = next;
    w.totalEarned += actual;
    const text = sanitizeText(reason, "游戏奖励", 64);
    pushLocalLedger(w, {
      type: "earn",
      amount: actual,
      balanceAfter: w.balance,
      reason: text,
      gameSlug: state.slug,
      itemId: cleanOnce,
    });
    writeLocalWallet(w);
    state.balance = w.balance;
    emitBeansChange(actual, text);
    return { ok: true, amount: actual, balance: w.balance };
  }

  function localSpend(amount, { reason, itemId, itemName, consumable = true } = {}) {
    const w = readLocalWallet();
    const clean = clampInt(amount, 0, MAX_BALANCE);
    const cleanItemId = sanitizeText(itemId, "", 64);
    const cleanItemName = sanitizeText(itemName || reason, "游戏内购", 64);
    const cleanReason = sanitizeText(reason || itemName, "游戏内购", 64);
    const owned = w.entitlements[state.slug] || {};

    if (!consumable && cleanItemId && owned[cleanItemId]) {
      state.balance = w.balance;
      state.entitlements = Object.assign({}, owned);
      return {
        ok: true,
        alreadyOwned: true,
        charged: 0,
        balance: w.balance,
        itemId: cleanItemId,
        entitlements: Object.assign({}, owned),
      };
    }

    if (clean > w.balance) {
      state.balance = w.balance;
      return {
        ok: false,
        code: "INSUFFICIENT_BALANCE",
        balance: w.balance,
        shortage: clean - w.balance,
        itemId: cleanItemId,
        entitlements: Object.assign({}, owned),
      };
    }

    w.balance -= clean;
    w.totalSpent += clean;
    if (cleanItemId) {
      if (!w.entitlements[state.slug]) w.entitlements[state.slug] = {};
      const prev = w.entitlements[state.slug][cleanItemId];
      w.entitlements[state.slug][cleanItemId] = {
        itemId: cleanItemId,
        itemName: cleanItemName,
        count: (prev ? prev.count : 0) + 1,
        permanent: !consumable || Boolean(prev && prev.permanent),
        purchasedAt: Date.now(),
      };
    }
    pushLocalLedger(w, {
      type: "spend",
      amount: clean,
      balanceAfter: w.balance,
      reason: cleanReason,
      gameSlug: state.slug,
      itemId: cleanItemId,
    });
    writeLocalWallet(w);
    state.balance = w.balance;
    state.entitlements = Object.assign({}, w.entitlements[state.slug] || {});
    emitBeansChange(-clean, cleanReason);

    return {
      ok: true,
      alreadyOwned: false,
      charged: clean,
      balance: w.balance,
      itemId: cleanItemId,
      entitlements: Object.assign({}, state.entitlements),
    };
  }

  /* ------------------------------------------------------------------------
   * Public Happy Beans & IAP API (window.EDG.beans)
   * ------------------------------------------------------------------------ */
  const beans = {
    name: "欢乐豆",
    unit: "豆",

    getBalance() {
      if (!inHost) {
        const w = readLocalWallet();
        state.balance = w.balance;
      }
      return state.balance;
    },

    getEntitlements() {
      if (!inHost) {
        const w = readLocalWallet();
        state.entitlements = Object.assign({}, w.entitlements[state.slug] || {});
      }
      return Object.assign({}, state.entitlements);
    },

    hasItem(itemId) {
      const id = sanitizeText(itemId, "", 64);
      if (!id) return false;
      const map = this.getEntitlements();
      return Boolean(map[id]);
    },

    getItemCount(itemId) {
      const id = sanitizeText(itemId, "", 64);
      if (!id) return 0;
      const map = this.getEntitlements();
      return map[id] ? map[id].count || 0 : 0;
    },

    onChange(fn) {
      if (typeof fn !== "function") return () => {};
      listeners.beans.add(fn);
      return () => listeners.beans.delete(fn);
    },

    async sync() {
      if (inHost) {
        const res = await requestHost("EDG_WALLET_QUERY", {});
        if (res && res.ok) return res;
      }
      syncFromLocalStorage("查询余额");
      return {
        ok: true,
        balance: state.balance,
        entitlements: this.getEntitlements(),
      };
    },

    /**
     * Award Happy Beans to the player from gameplay (wins, combos, achievements).
     */
    async earn(amount, reason, options) {
      const opts = options && typeof options === "object" ? options : {};
      const cleanAmount = clampInt(amount, 0, MAX_BALANCE);
      const cleanReason = sanitizeText(reason, "游戏奖励", 64);
      if (inHost) {
        return requestHost("EDG_WALLET_EARN", {
          amount: cleanAmount,
          reason: cleanReason,
          onceId: opts.onceId || "",
          silent: Boolean(opts.silent),
        });
      }
      return localEarn(cleanAmount, cleanReason, opts.onceId || "");
    },

    /**
     * Instant bean deduction without a checkout modal (ideal for quick upgrades,
     * gacha pulls, or silent in-game spends).
     */
    async spend(amount, reason, options) {
      const opts = options && typeof options === "object" ? options : {};
      const cleanAmount = clampInt(amount, 0, MAX_BALANCE);
      const cleanReason = sanitizeText(reason, "游戏消费", 64);
      if (inHost) {
        return requestHost("EDG_WALLET_SPEND", {
          amount: cleanAmount,
          reason: cleanReason,
          itemId: opts.itemId || "",
          itemName: opts.itemName || cleanReason,
          consumable: opts.consumable !== false,
          openTopupOnShortage: Boolean(opts.openTopupOnShortage),
          silent: Boolean(opts.silent),
        });
      }
      const res = localSpend(cleanAmount, {
        reason: cleanReason,
        itemId: opts.itemId || "",
        itemName: opts.itemName || cleanReason,
        consumable: opts.consumable !== false,
      });
      if (!res.ok && res.code === "INSUFFICIENT_BALANCE" && opts.openTopupOnShortage) {
        await this.openFreeShop({ shortage: res.shortage, reason: cleanReason });
      }
      return res;
    },

    /**
     * Unified In-App Purchase (IAP) API for mini-games.
     * Supports both consumable items and permanent unlocks, with host-rendered
     * frosted-glass checkout & one-click free-bean top-up when balance is low.
     *
     * @param {object} item
     * @param {string} item.itemId - Unique item ID within this game
     * @param {string} item.name - Display name shown in checkout & ledger
     * @param {number} item.price - Price in 欢乐豆 (>= 0)
     * @param {string} [item.description] - Short flavor/effect description
     * @param {boolean} [item.consumable=true] - Set false for permanent unlocks
     * @param {boolean} [item.confirm=true] - Show unified IAP confirmation modal
     */
    async purchase(item) {
      const cfg = item && typeof item === "object" ? item : {};
      const itemId = sanitizeText(cfg.itemId || cfg.id, "", 64);
      const itemName = sanitizeText(cfg.name || cfg.itemName, itemId || "游戏内购商品", 64);
      const description = sanitizeText(cfg.description || "", "", 120);
      const price = clampInt(cfg.price, 0, MAX_BALANCE);
      const consumable = cfg.consumable !== false;
      const confirm = cfg.confirm !== false;

      if (inHost) {
        return requestHost("EDG_IAP_PURCHASE", {
          itemId,
          itemName,
          description,
          price,
          consumable,
          confirm,
        });
      }

      // Standalone fallback flow
      if (!consumable && itemId && this.hasItem(itemId)) {
        return {
          ok: true,
          alreadyOwned: true,
          charged: 0,
          balance: this.getBalance(),
          itemId,
          entitlements: this.getEntitlements(),
        };
      }

      if (!confirm) {
        return localSpend(price, {
          reason: `购买「${itemName}」`,
          itemId,
          itemName,
          consumable,
        });
      }

      const currentBal = this.getBalance();
      const shortage = Math.max(0, price - currentBal);

      if (shortage > 0) {
        const claimAmount = Math.max(1000, Math.ceil(shortage / 500) * 500);
        const choice = await createStandaloneModal({
          eyebrow: "IN-GAME PURCHASE · 免费公益内购",
          title: itemName,
          bodyHtml: `${description ? `<div style="margin-bottom:10px;">${escapeHtml(description)}</div>` : ""}
            需要 <strong>${formatBeans(price)} 欢乐豆</strong>，当前余额 <strong>${formatBeans(currentBal)} 欢乐豆</strong>（还差 ${formatBeans(shortage)} 豆）。<br/>
            本站全免费无内购，点击即可免费补豆并立即完成购买。`,
          actions: [
            { label: "取消", value: "cancel" },
            {
              label: `免费领 +${formatBeans(claimAmount)} 豆并购买`,
              value: "claim_and_buy",
              primary: true,
            },
          ],
        });

        if (choice !== "claim_and_buy") {
          return {
            ok: false,
            code: "CANCELLED",
            balance: this.getBalance(),
            itemId,
            entitlements: this.getEntitlements(),
          };
        }
        localClaimFree(claimAmount, "内购快捷补豆（¥0）");
        return localSpend(price, {
          reason: `购买「${itemName}」`,
          itemId,
          itemName,
          consumable,
        });
      }

      const choice = await createStandaloneModal({
        eyebrow: "IN-GAME PURCHASE · 游戏内购确认",
        title: itemName,
        bodyHtml: `${description ? `<div style="margin-bottom:10px;">${escapeHtml(description)}</div>` : ""}
          将消耗 <strong>${formatBeans(price)} 欢乐豆</strong>（当前余额 ${formatBeans(currentBal)} 豆，购后剩余 ${formatBeans(currentBal - price)} 豆）。`,
        actions: [
          { label: "取消", value: "cancel" },
          {
            label: `确认支付 ${formatBeans(price)} 豆`,
            value: "confirm",
            primary: true,
          },
        ],
      });

      if (choice !== "confirm") {
        return {
          ok: false,
          code: "CANCELLED",
          balance: this.getBalance(),
          itemId,
          entitlements: this.getEntitlements(),
        };
      }

      return localSpend(price, {
        reason: `购买「${itemName}」`,
        itemId,
        itemName,
        consumable,
      });
    },

    /**
     * Free click-to-claim directly from a game UI button.
     */
    async claimFree(amount, reason) {
      const cleanAmount = clampInt(amount || 1000, 1, MAX_BALANCE);
      const cleanReason = sanitizeText(reason, "点击免费领欢乐豆", 64);
      if (inHost) {
        return requestHost("EDG_WALLET_CLAIM_FREE", {
          amount: cleanAmount,
          reason: cleanReason,
        });
      }
      return localClaimFree(cleanAmount, cleanReason);
    },

    /**
     * Open the unified Free Happy Beans Supply Modal (点击就送).
     */
    async openFreeShop(options) {
      const opts = options && typeof options === "object" ? options : {};
      if (inHost) {
        sendToHost({
          type: "EDG_WALLET_OPEN_SHOP",
          reason: sanitizeText(opts.reason || "", "", 64),
          shortage: clampInt(opts.shortage || 0, 0, MAX_BALANCE),
        });
        return { ok: true };
      }

      await createStandaloneModal({
        eyebrow: "HAPPY BEANS · 公益免费领豆",
        title: `当前余额：${formatBeans(this.getBalance())} 欢乐豆`,
        bodyHtml: "本站无任何真钱充值，所有欢乐豆点击即送，保存在当前浏览器本地。",
        actions: [
          {
            label: "免费领 +1,000 豆",
            onClick: ({ card }) => {
              const res = localClaimFree(1000, "独立窗口免费领豆");
              const titleEl = card.querySelector("div:nth-child(2)");
              if (titleEl) {
                titleEl.textContent = `当前余额：${formatBeans(res.balance)} 欢乐豆`;
              }
              return true;
            },
          },
          {
            label: "公益 648 (+6,480 豆)",
            primary: true,
            onClick: ({ card }) => {
              const res = localClaimFree(6480, "公益 648 典藏箱（¥0）");
              const titleEl = card.querySelector("div:nth-child(2)");
              if (titleEl) {
                titleEl.textContent = `当前余额：${formatBeans(res.balance)} 欢乐豆`;
              }
              return true;
            },
          },
          { label: "完成", value: "done" },
        ],
      });
      return { ok: true, balance: this.getBalance() };
    },
  };

  /* ------------------------------------------------------------------------
   * Expose window.EDG
   * ------------------------------------------------------------------------ */
  const EDG = {
    __initialized: true,
    version: 2,
    inHost,

    get slug() {
      return state.slug;
    },
    get theme() {
      return state.theme;
    },
    get muted() {
      return state.muted;
    },

    onThemeChange(fn) {
      if (typeof fn !== "function") return () => {};
      listeners.theme.add(fn);
      return () => listeners.theme.delete(fn);
    },

    onMuteChange(fn) {
      if (typeof fn !== "function") return () => {};
      listeners.mute.add(fn);
      return () => listeners.mute.delete(fn);
    },

    beans,
    wallet: beans, // Friendly alias
  };

  global.EDG = EDG;
})(window);
