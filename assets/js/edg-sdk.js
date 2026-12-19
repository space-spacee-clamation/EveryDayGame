/**
 * EveryDayGame Drop-in Game SDK (v3) — Theme, Mute, Happy Beans (欢乐豆) IAP,
 * and Unified Local Save API (`window.EDG.save`).
 *
 * Usage inside games/<slug>/index.html:
 *   <script src="../../assets/js/edg-sdk.js"></script>
 *
 * Works seamlessly BOTH inside the EveryDayGame host stage (iframe postMessage)
 * AND when opened directly in a standalone tab or double-clicked offline HTML
 * (same-origin localStorage + memory fallback, built-in frosted checkout &
 * save manager dialogs, portable .edg-save.json / Save Code import & export).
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

  const SAVE_KEY_PREFIX = "edg_save_v1:";
  const SAVE_FORMAT = "edg-game-save";
  const SAVE_FORMAT_VERSION = 1;
  const EXPORT_APP_NAME = "EveryDayGame";
  const EXPORT_FORMAT_VERSION = 1;
  const MAX_GAME_SAVE_BYTES = 512 * 1024;
  const MAX_SLOTS_PER_GAME = 16;
  const MAX_SAVE_CODE_RAW_BYTES = 32 * 1024;
  const MAX_DECODE_BYTES = 1024 * 1024;
  const SLOT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
  const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
  const SAVE_CODE_Z_PREFIX = "EDGZ1:";
  const SAVE_CODE_S_PREFIX = "EDGS1:";

  const textEncoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  const textDecoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;

  const params = new URLSearchParams(global.location.search);
  const inHost = (function () {
    try {
      return global.parent && global.parent !== global;
    } catch {
      return true;
    }
  })();

  const isOfflineBuild = Boolean(global.__EDG_OFFLINE_BUILD__);

  function inferSlugFromPath() {
    if (typeof global.__EDG_GAME_SLUG__ === "string" && global.__EDG_GAME_SLUG__.trim()) {
      return global.__EDG_GAME_SLUG__.trim().toLowerCase();
    }
    const fromParam = params.get("slug");
    if (fromParam) return fromParam.trim().toLowerCase();
    const match = global.location.pathname.match(/\/games\/([^/]+)\//i);
    return match ? decodeURIComponent(match[1]).toLowerCase() : "standalone-game";
  }

  function sanitizeSlug(val) {
    const s = String(val == null ? "" : val).trim().toLowerCase();
    return SLUG_RE.test(s) ? s : "";
  }

  function normalizeSlotName(val) {
    if (val === undefined || val === null || val === "") return "default";
    const s = String(val).trim().toLowerCase();
    return SLOT_RE.test(s) ? s : "";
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

  function formatBytes(bytes) {
    const n = Math.max(0, Number(bytes) || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function byteLengthUtf8(str) {
    const s = String(str == null ? "" : str);
    if (textEncoder) return textEncoder.encode(s).byteLength;
    return unescape(encodeURIComponent(s)).length;
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatTimeShort(ts) {
    if (!ts) return "未知时间";
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return "未知时间";
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    if (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    ) {
      return `今天 ${hh}:${mm}`;
    }
    return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${hh}:${mm}`;
  }

  function serializeJsonSafe(value) {
    if (value === undefined) {
      return { ok: false, code: "INVALID_DATA", message: "存档数据不能为 undefined" };
    }
    try {
      const json = JSON.stringify(value);
      if (typeof json !== "string") {
        return { ok: false, code: "INVALID_DATA", message: "存档数据无法序列化为 JSON" };
      }
      return { ok: true, json, value: JSON.parse(json) };
    } catch (err) {
      return {
        ok: false,
        code: "INVALID_DATA",
        message: (err && err.message) || "存档数据包含循环引用或不可序列化字段",
      };
    }
  }

  function probeLocalStorage() {
    try {
      if (!global.localStorage) return false;
      const k = "__edg_storage_probe__";
      global.localStorage.setItem(k, "1");
      global.localStorage.removeItem(k);
      return true;
    } catch {
      return false;
    }
  }

  function isQuotaError(err) {
    if (!err) return false;
    return (
      err.name === "QuotaExceededError" ||
      err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      err.code === 22 ||
      err.code === 1014
    );
  }

  /* ------------------------------------------------------------------------
   * Save Code Base64URL + Compression Helpers (EDGZ1: / EDGS1:)
   * ------------------------------------------------------------------------ */
  function bytesToBase64Url(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const chunkSize = 0x8000;
    const parts = [];
    for (let i = 0; i < arr.length; i += chunkSize) {
      const slice = arr.subarray(i, Math.min(i + chunkSize, arr.length));
      let bin = "";
      for (let j = 0; j < slice.length; j += 1) {
        bin += String.fromCharCode(slice[j]);
      }
      parts.push(bin);
    }
    return btoa(parts.join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function base64UrlToBytes(str) {
    const clean = String(str || "").replace(/\s+/g, "");
    if (!/^[A-Za-z0-9\-_]+$/.test(clean)) {
      throw new Error("存档码包含非法字符");
    }
    const padded = clean.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (clean.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  async function deflateRawBytes(bytes) {
    if (typeof CompressionStream === "undefined") return null;
    try {
      const cs = new CompressionStream("deflate-raw");
      const writer = cs.writable.getWriter();
      const writePromise = writer.write(bytes).then(() => writer.close());
      const reader = cs.readable.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.byteLength;
      }
      await writePromise;
      const out = new Uint8Array(total);
      let offset = 0;
      for (let i = 0; i < chunks.length; i += 1) {
        out.set(chunks[i], offset);
        offset += chunks[i].byteLength;
      }
      return out;
    } catch {
      return null;
    }
  }

  async function inflateRawBytes(bytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("当前浏览器不支持解压存档码，请改用 .edg-save.json 文件导入");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    const writePromise = writer.write(bytes).then(() => writer.close());
    const reader = ds.readable.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_DECODE_BYTES) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          throw new Error("存档码体积超出安全上限");
        }
        chunks.push(value);
      }
      await writePromise;
    } catch (err) {
      writePromise.catch(() => {});
      throw err;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i += 1) {
      out.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return out;
  }

  async function encodeSaveCode(exportObj) {
    const serialized = serializeJsonSafe(exportObj);
    if (!serialized.ok) return serialized;
    const rawBytes = textEncoder
      ? textEncoder.encode(serialized.json)
      : new Uint8Array(
          unescape(encodeURIComponent(serialized.json))
            .split("")
            .map((c) => c.charCodeAt(0))
        );
    if (rawBytes.byteLength > MAX_GAME_SAVE_BYTES) {
      return {
        ok: false,
        code: "QUOTA_EXCEEDED",
        message: "存档体积超出单游戏上限",
        bytes: rawBytes.byteLength,
        limitBytes: MAX_GAME_SAVE_BYTES,
      };
    }
    const compressed = await deflateRawBytes(rawBytes);
    const useCompressed = Boolean(compressed && compressed.byteLength < rawBytes.byteLength);
    const code = `${useCompressed ? SAVE_CODE_Z_PREFIX : SAVE_CODE_S_PREFIX}${bytesToBase64Url(
      useCompressed ? compressed : rawBytes
    )}`;
    return {
      ok: true,
      code,
      compressed: useCompressed,
      rawBytes: rawBytes.byteLength,
      codeLength: code.length,
      overSoftLimit: rawBytes.byteLength > MAX_SAVE_CODE_RAW_BYTES,
    };
  }

  async function decodeSaveCode(rawInput) {
    const compact = String(rawInput == null ? "" : rawInput).replace(/\s+/g, "");
    let isCompressed = false;
    let body = "";
    if (compact.startsWith(SAVE_CODE_Z_PREFIX)) {
      isCompressed = true;
      body = compact.slice(SAVE_CODE_Z_PREFIX.length);
    } else if (compact.startsWith(SAVE_CODE_S_PREFIX)) {
      isCompressed = false;
      body = compact.slice(SAVE_CODE_S_PREFIX.length);
    } else {
      return { ok: false, code: "INVALID_FORMAT", message: "未识别的存档码格式" };
    }
    try {
      const encoded = base64UrlToBytes(body);
      const raw = isCompressed ? await inflateRawBytes(encoded) : encoded;
      const jsonText = textDecoder
        ? textDecoder.decode(raw)
        : decodeURIComponent(escape(String.fromCharCode.apply(null, Array.from(raw))));
      return { ok: true, data: JSON.parse(jsonText) };
    } catch (err) {
      return {
        ok: false,
        code: "INVALID_FORMAT",
        message: (err && err.message) || "存档码解析失败，请确认已完整复制",
      };
    }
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

  function mergeLocalEntitlements(slug, rawEntitlements) {
    if (!slug || !rawEntitlements || typeof rawEntitlements !== "object") return false;
    const w = readLocalWallet();
    if (!w.entitlements[slug]) w.entitlements[slug] = {};
    let changed = false;
    Object.keys(rawEntitlements).forEach((itemId) => {
      const cleanId = sanitizeText(itemId, "", 64);
      const entry = rawEntitlements[itemId];
      if (!cleanId || !entry || typeof entry !== "object") return;
      const prev = w.entitlements[slug][cleanId];
      const nextCount = Math.max(prev ? prev.count || 0 : 0, clampInt(entry.count, 1, 999_999));
      const nextPerm = Boolean(prev && prev.permanent) || Boolean(entry.permanent);
      const nextName = sanitizeText(entry.itemName, (prev && prev.itemName) || cleanId, 64);
      const nextAt = Math.max(Number(prev && prev.purchasedAt) || 0, Number(entry.purchasedAt) || Date.now());
      if (
        !prev ||
        prev.count !== nextCount ||
        Boolean(prev.permanent) !== nextPerm ||
        prev.itemName !== nextName
      ) {
        w.entitlements[slug][cleanId] = {
          itemId: cleanId,
          itemName: nextName,
          count: nextCount,
          permanent: nextPerm,
          purchasedAt: nextAt,
        };
        changed = true;
      }
    });
    if (changed) {
      writeLocalWallet(w);
    }
    return changed;
  }

  function pushLocalLedger(wallet, entry) {
    wallet.ledger.unshift(Object.assign({ id: createId("tx"), ts: Date.now() }, entry));
    if (wallet.ledger.length > MAX_LEDGER) {
      wallet.ledger.length = MAX_LEDGER;
    }
  }

  /* ------------------------------------------------------------------------
   * Save Record Normalization & Local Persistence
   * ------------------------------------------------------------------------ */
  function createEmptySaveRecord(slug, appliedSeedId) {
    return {
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      slug: sanitizeSlug(slug) || "standalone-game",
      updatedAt: 0,
      appliedSeedId: sanitizeText(appliedSeedId, "", 64),
      slots: {},
    };
  }

  function normalizeSlotEntry(raw, fallbackLabel) {
    if (!raw || typeof raw !== "object") return null;
    const ser = serializeJsonSafe(raw.data);
    if (!ser.ok) return null;
    const ver = Math.floor(Number(raw.schemaVersion));
    const ts = Number(raw.updatedAt);
    return {
      schemaVersion: Number.isFinite(ver) && ver >= 1 ? ver : 1,
      label: sanitizeText(raw.label, fallbackLabel, 24),
      summary: sanitizeText(raw.summary, "", 80),
      updatedAt: Number.isFinite(ts) && ts > 0 ? Math.floor(ts) : Date.now(),
      data: ser.value,
    };
  }

  function normalizeSaveRecord(slug, raw) {
    const cleanSlug = sanitizeSlug(slug) || "standalone-game";
    const base = createEmptySaveRecord(cleanSlug, "");
    if (!raw || typeof raw !== "object") return base;
    const rawSlots = raw.slots && typeof raw.slots === "object" ? raw.slots : {};
    const slots = {};
    let maxUpdated = Number(raw.updatedAt) > 0 ? Math.floor(Number(raw.updatedAt)) : 0;
    let count = 0;

    Object.keys(rawSlots).forEach((key) => {
      if (count >= MAX_SLOTS_PER_GAME) return;
      const cleanSlot = normalizeSlotName(key);
      if (!cleanSlot) return;
      const entry = normalizeSlotEntry(rawSlots[key], cleanSlot === "default" ? "主存档" : cleanSlot);
      if (!entry) return;
      slots[cleanSlot] = entry;
      if (entry.updatedAt > maxUpdated) maxUpdated = entry.updatedAt;
      count += 1;
    });

    return {
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      slug: cleanSlug,
      updatedAt: count > 0 ? maxUpdated || Date.now() : 0,
      appliedSeedId: sanitizeText(raw.appliedSeedId, "", 64),
      slots,
    };
  }

  function getSaveStorageKey(slug) {
    return `${SAVE_KEY_PREFIX}${slug}`;
  }

  function cloneRecord(record) {
    return JSON.parse(JSON.stringify(record));
  }

  function listSlotMetas(record) {
    if (!record || !record.slots) return [];
    return Object.keys(record.slots)
      .map((slot) => {
        const entry = record.slots[slot];
        return {
          slot,
          schemaVersion: entry.schemaVersion || 1,
          label: entry.label || (slot === "default" ? "主存档" : slot),
          summary: entry.summary || "",
          updatedAt: entry.updatedAt || 0,
          bytes: byteLengthUtf8(JSON.stringify(entry)),
        };
      })
      .sort((a, b) => b.updatedAt - a.updatedAt || a.slot.localeCompare(b.slot));
  }

  /* ------------------------------------------------------------------------
   * Runtime State, Seed Bootstrap & Event Listeners
   * ------------------------------------------------------------------------ */
  const initialSlug = inferSlugFromPath();
  const seedSave =
    !inHost &&
    global.__EDG_SEED_SAVE__ &&
    typeof global.__EDG_SEED_SAVE__ === "object"
      ? global.__EDG_SEED_SAVE__
      : null;

  if (!inHost && seedSave && seedSave.entitlements) {
    mergeLocalEntitlements(initialSlug, seedSave.entitlements);
  }
  if (
    !inHost &&
    global.__EDG_SEED_ENTITLEMENTS__ &&
    typeof global.__EDG_SEED_ENTITLEMENTS__ === "object"
  ) {
    mergeLocalEntitlements(initialSlug, global.__EDG_SEED_ENTITLEMENTS__);
  }

  const initialLocal = readLocalWallet();
  const state = {
    slug: initialSlug,
    theme: params.get("theme") === "light" ? "light" : "dark",
    muted: params.get("muted") === "1",
    balance: initialLocal.balance,
    entitlements: Object.assign({}, initialLocal.entitlements[initialSlug] || {}),
    hostReady: false,
  };

  const saveState = {
    persistent: probeLocalStorage(),
    limitBytes: MAX_GAME_SAVE_BYTES,
    record: createEmptySaveRecord(initialSlug, ""),
    usedByGame: false,
    floatingButton: true,
    floatingDismissed: false,
    floatingEl: null,
  };

  function readLocalSaveRecord(slug) {
    const key = getSaveStorageKey(slug);
    try {
      const raw = global.localStorage.getItem(key);
      if (!raw) return null;
      return normalizeSaveRecord(slug, JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function writeLocalSaveRecord(record) {
    const slotCount = Object.keys(record.slots || {}).length;
    const key = getSaveStorageKey(record.slug);
    const keepTombstone = Boolean(slotCount === 0 && seedSave && record.appliedSeedId);

    if (slotCount === 0 && !keepTombstone) {
      saveState.record = createEmptySaveRecord(record.slug, record.appliedSeedId);
      try {
        global.localStorage.removeItem(key);
      } catch {
        // ignore
      }
      return {
        ok: true,
        bytes: 0,
        updatedAt: 0,
        persistent: saveState.persistent,
        record: cloneRecord(saveState.record),
      };
    }

    const json = JSON.stringify(record);
    const bytes = byteLengthUtf8(json);
    if (bytes > saveState.limitBytes) {
      return {
        ok: false,
        code: "QUOTA_EXCEEDED",
        message: `单游戏存档超出 ${formatBytes(saveState.limitBytes)} 上限`,
        bytes,
        limitBytes: saveState.limitBytes,
      };
    }

    try {
      global.localStorage.setItem(key, json);
      saveState.persistent = true;
    } catch (err) {
      if (isQuotaError(err)) {
        return {
          ok: false,
          code: "QUOTA_EXCEEDED",
          message: "浏览器本地存储空间不足，请导出并清理旧存档",
          bytes,
          limitBytes: saveState.limitBytes,
        };
      }
      saveState.persistent = false;
    }

    saveState.record = JSON.parse(json);
    return {
      ok: true,
      bytes: slotCount === 0 ? 0 : bytes,
      updatedAt: saveState.record.updatedAt,
      persistent: saveState.persistent,
      record: cloneRecord(saveState.record),
    };
  }

  // Hydrate initial save record synchronously (pre-warm for immediate EDG.save.get)
  (function initSaveRecord() {
    const existing = readLocalSaveRecord(state.slug);
    if (existing) {
      saveState.record = existing;
      return;
    }
    if (
      seedSave &&
      seedSave.slots &&
      typeof seedSave.slots === "object" &&
      Object.keys(seedSave.slots).length > 0
    ) {
      const seeded = normalizeSaveRecord(state.slug, {
        slots: seedSave.slots,
        appliedSeedId: seedSave.seedId || "seed",
        updatedAt: Date.now(),
      });
      writeLocalSaveRecord(seeded);
    }
  })();

  const listeners = {
    theme: new Set(),
    mute: new Set(),
    beans: new Set(),
    save: new Set(),
  };

  const readyWaiters = [];
  function resolveReadyWaiters() {
    if (readyWaiters.length === 0) return;
    const snap = buildSaveSnapshot();
    while (readyWaiters.length > 0) {
      const fn = readyWaiters.shift();
      try {
        fn(snap);
      } catch {
        // ignore
      }
    }
  }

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

  function buildSaveSnapshot() {
    return {
      slug: state.slug,
      persistent: saveState.persistent,
      slots: listSlotMetas(saveState.record),
      record: cloneRecord(saveState.record),
    };
  }

  function emitBeansChange(delta, reason) {
    notify(listeners.beans, {
      balance: state.balance,
      delta: delta || 0,
      reason: reason || "",
      entitlements: Object.assign({}, state.entitlements),
    });
  }

  function emitSaveChange(reason, slot) {
    notify(listeners.save, {
      reason: reason || "update",
      slot: slot || "",
      slots: listSlotMetas(saveState.record),
      record: cloneRecord(saveState.record),
    });
  }

  function syncFromLocalStorage(reason) {
    const prev = state.balance;
    const w = readLocalWallet();
    state.balance = w.balance;
    state.entitlements = Object.assign({}, w.entitlements[state.slug] || {});
    emitBeansChange(state.balance - prev, reason || "同步欢乐豆");
  }

  function syncSaveFromLocalStorage(reason) {
    const existing = readLocalSaveRecord(state.slug);
    saveState.record = existing || createEmptySaveRecord(state.slug, "");
    emitSaveChange(reason || "sync", "");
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
        syncFloatingButtonTheme();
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
      if (msg.save && typeof msg.save === "object") {
        if (typeof msg.save.persistent === "boolean") {
          saveState.persistent = msg.save.persistent;
        }
        if (typeof msg.save.limitBytes === "number" && msg.save.limitBytes > 0) {
          saveState.limitBytes = msg.save.limitBytes;
        }
        if (msg.save.record && typeof msg.save.record === "object") {
          saveState.record = normalizeSaveRecord(state.slug, msg.save.record);
        }
        emitSaveChange("init", "");
      }
      resolveReadyWaiters();
      return;
    }

    if (msg.type === "EDG_THEME") {
      const next = msg.theme === "light" ? "light" : "dark";
      if (next !== state.theme) {
        state.theme = next;
        notify(listeners.theme, state.theme);
        syncFloatingButtonTheme();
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

    if (msg.type === "EDG_SAVE_UPDATE") {
      if (typeof msg.persistent === "boolean") {
        saveState.persistent = msg.persistent;
      }
      if (msg.record && typeof msg.record === "object") {
        saveState.record = normalizeSaveRecord(state.slug, msg.record);
      }
      emitSaveChange(msg.reason || "sync", msg.slot || "");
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
      return;
    }

    if (msg.type === "EDG_SAVE_RESULT" && msg.requestId) {
      const pending = pendingRequests.get(msg.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        pendingRequests.delete(msg.requestId);
        if (typeof msg.persistent === "boolean") {
          saveState.persistent = msg.persistent;
        }
        if (msg.ok && msg.record && typeof msg.record === "object") {
          saveState.record = normalizeSaveRecord(state.slug, msg.record);
        }
        pending.resolve(msg);
      }
    }
  });

  global.addEventListener("storage", (event) => {
    if (event.key === WALLET_KEY) {
      syncFromLocalStorage("跨标签页同步");
    } else if (event.key === getSaveStorageKey(state.slug)) {
      syncSaveFromLocalStorage("sync");
    }
  });

  /* ------------------------------------------------------------------------
   * Standalone Lightweight Modal Fallback (when opened without host)
   * ------------------------------------------------------------------------ */
  function createStandaloneModal({ title, eyebrow, bodyHtml, actions, maxWidth }) {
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
        `width:min(${maxWidth || 400}px,100%);max-height:88vh;overflow-y:auto;border-radius:20px;padding:22px 24px;box-sizing:border-box;`,
        dark
          ? "background:rgba(24,21,18,0.94);color:#f1ece4;border:1px solid rgba(241,236,228,0.16);box-shadow:0 24px 64px rgba(0,0,0,0.55);"
          : "background:rgba(250,247,242,0.96);color:#1a1816;border:1px solid rgba(32,28,24,0.14);box-shadow:0 24px 60px rgba(42,34,26,0.16);",
      ].join("");

      const subColor = dark ? "#a69d92" : "#5b534b";
      const accent = dark ? "#b8a38d" : "#7a6a5b";

      card.innerHTML = `
        <div style="font-family:ui-monospace,monospace;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:${accent};margin-bottom:6px;">${escapeHtml(eyebrow)}</div>
        <div style="font-size:18px;font-weight:600;margin-bottom:12px;">${escapeHtml(title)}</div>
        <div data-edg-body style="font-size:13.5px;line-height:1.65;color:${subColor};margin-bottom:18px;">${bodyHtml}</div>
        <div data-edg-actions style="display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;"></div>
      `;

      const actionWrap = card.querySelector("[data-edg-actions]");

      function finish(val) {
        global.removeEventListener("keydown", onKey, true);
        overlay.remove();
        resolve(val);
      }

      function onKey(e) {
        if (e.key === "Escape") {
          e.stopPropagation();
          finish(null);
        }
      }

      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) finish(null);
      });
      // Prevent game keyboard handlers from intercepting modal typing/shortcuts
      card.addEventListener("keydown", (e) => e.stopPropagation());
      global.addEventListener("keydown", onKey, true);

      (actions || []).forEach((act) => {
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
   * Offline Build Subtle Floating Save Trigger (Only when EDG.save is used)
   * ------------------------------------------------------------------------ */
  function syncFloatingButtonTheme() {
    const el = saveState.floatingEl;
    if (!el) return;
    const dark = state.theme !== "light";
    el.style.background = dark ? "rgba(24,21,18,0.72)" : "rgba(250,247,242,0.82)";
    el.style.color = dark ? "#f1ece4" : "#1a1816";
    el.style.borderColor = dark ? "rgba(241,236,228,0.18)" : "rgba(32,28,24,0.16)";
  }

  function ensureOfflineFloatingButton() {
    if (inHost || !isOfflineBuild) return;
    if (!saveState.floatingButton || saveState.floatingDismissed || saveState.floatingEl) return;
    const mount = () => {
      if (saveState.floatingEl || !saveState.floatingButton || saveState.floatingDismissed) return;
      if (!document.body) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-label", "打开离线存档管理 (Alt+Shift+S)");
      btn.title = "离线存档管理 (Alt+Shift+S · 右键隐藏)";
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>' +
        '<polyline points="17 21 17 13 7 13 7 21"></polyline>' +
        '<polyline points="7 3 7 8 15 8"></polyline>' +
        "</svg>";
      btn.style.cssText = [
        "position:fixed;right:14px;bottom:14px;z-index:2147483000;width:36px;height:36px;",
        "display:inline-flex;align-items:center;justify-content:center;border-radius:999px;",
        "border:1px solid rgba(241,236,228,0.18);cursor:pointer;opacity:0.42;",
        "backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);",
        "box-shadow:0 6px 20px rgba(0,0,0,0.28);transition:opacity 180ms ease,transform 180ms ease;",
      ].join("");
      btn.addEventListener("mouseenter", () => {
        btn.style.opacity = "1";
        btn.style.transform = "translateY(-1px)";
      });
      btn.addEventListener("mouseleave", () => {
        btn.style.opacity = "0.42";
        btn.style.transform = "translateY(0)";
      });
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        save.openManager();
      });
      btn.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        saveState.floatingDismissed = true;
        btn.remove();
        saveState.floatingEl = null;
      });
      saveState.floatingEl = btn;
      syncFloatingButtonTheme();
      document.body.appendChild(btn);
    };

    if (document.body) {
      mount();
    } else {
      global.addEventListener("DOMContentLoaded", mount, { once: true });
    }
  }

  // Standalone / Offline keyboard shortcut: Alt + Shift + S opens Save Manager
  if (!inHost) {
    global.addEventListener("keydown", (e) => {
      if (e.altKey && e.shiftKey && (e.code === "KeyS" || String(e.key).toLowerCase() === "s")) {
        e.preventDefault();
        save.openManager();
      }
    });
  }

  function triggerDownloadFile(text, fileName) {
    const blob = new Blob([text], { type: "application/json;charset=utf-8" });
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
    }, 3000);
  }

  /* ------------------------------------------------------------------------
   * Local Fallback Operations (Standalone Mode — Happy Beans Wallet)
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
   * Public Unified Local Save API (window.EDG.save)
   * ------------------------------------------------------------------------ */
  function resolveFallback(fallback) {
    if (typeof fallback === "function") {
      try {
        return fallback();
      } catch {
        return null;
      }
    }
    return fallback !== undefined ? fallback : null;
  }

  function currentRecordBytes() {
    if (Object.keys(saveState.record.slots || {}).length === 0) return 0;
    return byteLengthUtf8(JSON.stringify(saveState.record));
  }

  function openStandaloneSaveManager() {
    const dark = state.theme !== "light";
    const subColor = dark ? "#a69d92" : "#5b534b";
    const borderCol = dark ? "rgba(241,236,228,0.14)" : "rgba(32,28,24,0.14)";
    const chipBg = dark ? "rgba(241,236,228,0.06)" : "rgba(32,28,24,0.05)";
    const accent = dark ? "#b8a38d" : "#7a6a5b";

    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.style.cssText = [
        "position:fixed;inset:0;z-index:2147483642;display:flex;align-items:center;justify-content:center;padding:18px;",
        dark ? "background:rgba(12,11,10,0.74);" : "background:rgba(226,220,211,0.74);",
        "backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);",
        'font-family:"Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif;',
      ].join("");

      const card = document.createElement("div");
      card.style.cssText = [
        "width:min(520px,100%);max-height:88vh;overflow-y:auto;border-radius:20px;padding:22px 24px;box-sizing:border-box;",
        dark
          ? "background:rgba(24,21,18,0.95);color:#f1ece4;border:1px solid rgba(241,236,228,0.16);box-shadow:0 24px 64px rgba(0,0,0,0.58);"
          : "background:rgba(250,247,242,0.97);color:#1a1816;border:1px solid rgba(32,28,24,0.14);box-shadow:0 24px 60px rgba(42,34,26,0.18);",
      ].join("");

      const btnBase = [
        "height:34px;padding:0 13px;border-radius:999px;font-size:12.5px;font-weight:500;cursor:pointer;",
        `border:1px solid ${borderCol};background:${chipBg};color:inherit;`,
      ].join("");
      const btnPrimary = [
        "height:34px;padding:0 14px;border-radius:999px;font-size:12.5px;font-weight:600;cursor:pointer;border:1px solid transparent;",
        dark ? "background:#eee7dd;color:#141210;" : "background:#1e1b18;color:#f5f0e8;",
      ].join("");

      let clearArmed = false;
      let statusMessage = "";

      function close(res) {
        global.removeEventListener("keydown", onKey, true);
        overlay.remove();
        resolve(res || { ok: true });
      }

      function onKey(e) {
        if (e.key === "Escape") {
          e.stopPropagation();
          close({ ok: true });
        }
      }

      card.addEventListener("keydown", (e) => e.stopPropagation());
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) close({ ok: true });
      });
      global.addEventListener("keydown", onKey, true);

      function render() {
        const metas = listSlotMetas(saveState.record);
        const bytes = currentRecordBytes();
        const statusInfo = save.getStatus();
        const persistNote = statusInfo.persistent
          ? `自动保存在当前浏览器本地 · 已用 ${formatBytes(bytes)} / ${formatBytes(statusInfo.limitBytes)}`
          : "当前浏览器环境无法自动写入本地存储，离开前请务必点击下方导出文件或复制存档码。";

        const slotsHtml = metas.length
          ? metas
              .map(
                (m) => `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:${chipBg};border:1px solid ${borderCol};">
                <div style="min-width:0;">
                  <div style="font-size:13px;font-weight:600;">${escapeHtml(m.label)} <span style="font-family:ui-monospace,monospace;font-size:11px;font-weight:400;color:${accent};">(${escapeHtml(m.slot)})</span></div>
                  <div style="font-size:11.5px;color:${subColor};margin-top:2px;">${escapeHtml(m.summary || "已保存数据")} · ${escapeHtml(formatTimeShort(m.updatedAt))} · ${escapeHtml(formatBytes(m.bytes))}</div>
                </div>
                <button type="button" data-del-slot="${escapeHtml(m.slot)}" style="height:28px;padding:0 10px;border-radius:999px;font-size:11.5px;cursor:pointer;border:1px solid ${borderCol};background:transparent;color:${subColor};flex-shrink:0;">删除</button>
              </div>`
              )
              .join("")
          : `<div style="padding:16px;text-align:center;font-size:12.5px;color:${subColor};border:1px dashed ${borderCol};border-radius:12px;">暂无本地存档记录</div>`;

        card.innerHTML = `
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding-bottom:12px;border-bottom:1px solid ${borderCol};">
            <div>
              <div style="font-family:ui-monospace,monospace;font-size:10.5px;letter-spacing:0.12em;text-transform:uppercase;color:${accent};margin-bottom:4px;">LOCAL SAVE · 纯本地存档管理</div>
              <div style="font-size:18px;font-weight:600;">存档管理 · ${escapeHtml(state.slug)}</div>
            </div>
            <button type="button" data-act="close" aria-label="关闭" style="width:32px;height:32px;border-radius:999px;border:1px solid ${borderCol};background:${chipBg};color:inherit;cursor:pointer;font-size:15px;">✕</button>
          </div>

          <div style="margin-top:12px;padding:9px 12px;border-radius:10px;font-size:12px;line-height:1.5;background:${
            statusInfo.persistent ? chipBg : "rgba(184,132,74,0.16)"
          };border:1px solid ${statusInfo.persistent ? borderCol : "rgba(184,132,74,0.45)"};color:${
          statusInfo.persistent ? subColor : "inherit"
        };">
            ${escapeHtml(persistNote)}
          </div>

          ${
            statusMessage
              ? `<div data-status-msg style="margin-top:10px;padding:8px 12px;border-radius:10px;font-size:12px;background:rgba(184,163,141,0.16);border:1px solid rgba(184,163,141,0.4);">${escapeHtml(
                  statusMessage
                )}</div>`
              : ""
          }

          <div style="margin-top:14px;display:flex;flex-direction:column;gap:8px;">
            ${slotsHtml}
          </div>

          <div style="margin-top:14px;display:flex;flex-wrap:wrap;gap:8px;">
            <button type="button" data-act="export-file" style="${btnPrimary}">导出存档文件</button>
            <button type="button" data-act="copy-code" style="${btnBase}">复制存档码</button>
            <button type="button" data-act="import-file" style="${btnBase}">导入文件</button>
            ${
              seedSave
                ? `<button type="button" data-act="restore-seed" style="${btnBase}">恢复初始打包档</button>`
                : ""
            }
            <button type="button" data-act="clear-all" style="${btnBase};margin-left:auto;">${
          clearArmed ? "再次点击确认清空" : "清空存档"
        }</button>
          </div>

          <div style="margin-top:14px;padding-top:12px;border-top:1px solid ${borderCol};">
            <div style="font-size:12px;color:${subColor};margin-bottom:6px;">粘贴存档码或 JSON 导入：</div>
            <textarea data-code-input rows="2" placeholder="粘贴 EDGZ1:... / EDGS1:... 存档码或 .edg-save.json 内容" style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:10px;border:1px solid ${borderCol};background:${chipBg};color:inherit;font-family:ui-monospace,monospace;font-size:11.5px;resize:vertical;"></textarea>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;flex-wrap:wrap;">
              <span style="font-size:11px;color:${subColor};">快捷键：Alt + Shift + S · 全程离线不上传</span>
              <div style="display:flex;gap:8px;">
                ${
                  statusInfo.persistent
                    ? `<button type="button" data-act="reload-page" style="${btnBase}">重载页面生效</button>`
                    : ""
                }
                <button type="button" data-act="import-code" style="${btnPrimary}">导入文本</button>
              </div>
            </div>
          </div>
          <input type="file" data-file-input accept=".json,.edg-save.json,application/json" style="display:none;" />
        `;

        card.querySelector('[data-act="close"]').onclick = () => close({ ok: true });

        card.querySelectorAll("[data-del-slot]").forEach((btn) => {
          btn.onclick = async () => {
            const slotName = btn.getAttribute("data-del-slot");
            await save.remove(slotName);
            statusMessage = `已删除槽位「${slotName}」`;
            clearArmed = false;
            render();
          };
        });

        card.querySelector('[data-act="export-file"]').onclick = () => {
          const data = save.exportData();
          const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
          triggerDownloadFile(JSON.stringify(data, null, 2), `${state.slug}-save-${stamp}.edg-save.json`);
          statusMessage = "已开始下载单游戏存档文件（.edg-save.json）";
          render();
        };

        card.querySelector('[data-act="copy-code"]').onclick = async () => {
          const encoded = await save.encodeCode();
          if (!encoded.ok) {
            statusMessage = encoded.message || "生成存档码失败";
            render();
            return;
          }
          const textarea = card.querySelector("[data-code-input]");
          if (textarea) textarea.value = encoded.code;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(encoded.code);
              statusMessage = `已复制存档码（${encoded.codeLength} 字符）${
                encoded.overSoftLimit ? "；体积较大，更推荐导出文件" : ""
              }`;
            } else {
              statusMessage = "已生成存档码至下方输入框，请手动全选复制";
            }
          } catch {
            statusMessage = "已生成存档码至下方输入框，请手动全选复制";
          }
          render();
          const nextTa = card.querySelector("[data-code-input]");
          if (nextTa) nextTa.value = encoded.code;
        };

        const fileInput = card.querySelector("[data-file-input]");
        card.querySelector('[data-act="import-file"]').onclick = () => {
          fileInput.value = "";
          fileInput.click();
        };
        fileInput.onchange = async () => {
          const file = fileInput.files && fileInput.files[0];
          if (!file) return;
          try {
            const text = await file.text();
            const res = await save.importData(text);
            statusMessage = res.ok
              ? `导入成功（${res.slotCount} 个槽位）${
                  statusInfo.persistent && listeners.save.size === 0
                    ? "，请点「重载页面生效」"
                    : ""
                }`
              : res.message || `导入失败（${res.code}）`;
          } catch {
            statusMessage = "读取文件失败";
          }
          render();
        };

        card.querySelector('[data-act="import-code"]').onclick = async () => {
          const val = (card.querySelector("[data-code-input]")?.value || "").trim();
          if (!val) {
            statusMessage = "请先粘贴存档码或 JSON 内容";
            render();
            return;
          }
          const res = await save.importData(val);
          statusMessage = res.ok
            ? `导入成功（${res.slotCount} 个槽位）${
                statusInfo.persistent && listeners.save.size === 0 ? "，请点「重载页面生效」" : ""
              }`
            : res.message || `导入失败（${res.code}）`;
          render();
        };

        const restoreBtn = card.querySelector('[data-act="restore-seed"]');
        if (restoreBtn) {
          restoreBtn.onclick = () => {
            if (!seedSave || !seedSave.slots) return;
            const seeded = normalizeSaveRecord(state.slug, {
              slots: seedSave.slots,
              appliedSeedId: seedSave.seedId || "seed",
              updatedAt: Date.now(),
            });
            writeLocalSaveRecord(seeded);
            emitSaveChange("seed_reset", "");
            statusMessage = "已恢复打包时的初始存档快照";
            render();
          };
        }

        const reloadBtn = card.querySelector('[data-act="reload-page"]');
        if (reloadBtn) {
          reloadBtn.onclick = () => {
            global.location.reload();
          };
        }

        card.querySelector('[data-act="clear-all"]').onclick = async () => {
          if (!clearArmed) {
            clearArmed = true;
            render();
            return;
          }
          clearArmed = false;
          await save.clear();
          statusMessage = "已清空本游戏本地存档";
          render();
        };
      }

      render();
      overlay.appendChild(card);
      document.body.appendChild(overlay);
    });
  }

  const save = {
    configure(options) {
      if (options && typeof options === "object") {
        if (typeof options.floatingButton === "boolean") {
          saveState.floatingButton = options.floatingButton;
          if (!options.floatingButton && saveState.floatingEl) {
            saveState.floatingEl.remove();
            saveState.floatingEl = null;
          }
        }
      }
    },

    ready() {
      if (!inHost || state.hostReady) {
        return Promise.resolve(buildSaveSnapshot());
      }
      return new Promise((resolve) => {
        let settled = false;
        const done = (snap) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(snap);
        };
        const timer = setTimeout(() => done(buildSaveSnapshot()), 300);
        readyWaiters.push(done);
      });
    },

    getStatus() {
      return {
        mode: inHost ? "host" : saveState.persistent ? "local" : "memory",
        persistent: saveState.persistent,
        isOfflineBuild,
        hasSeed: Boolean(seedSave && seedSave.slots && Object.keys(seedSave.slots).length > 0),
        bytes: currentRecordBytes(),
        limitBytes: saveState.limitBytes,
      };
    },

    has(slot) {
      const cleanSlot = normalizeSlotName(slot);
      if (!cleanSlot) return false;
      return Object.prototype.hasOwnProperty.call(saveState.record.slots, cleanSlot);
    },

    get(slot, options) {
      saveState.usedByGame = true;
      ensureOfflineFloatingButton();

      let slotArg = slot;
      let opts = options;
      if (slot && typeof slot === "object") {
        slotArg = "default";
        opts = slot;
      }
      const cfg = opts && typeof opts === "object" ? opts : {};
      const cleanSlot = normalizeSlotName(slotArg);
      if (!cleanSlot) return resolveFallback(cfg.fallback);

      const entry = saveState.record.slots[cleanSlot];
      if (!entry) return resolveFallback(cfg.fallback);

      let data;
      try {
        data = JSON.parse(JSON.stringify(entry.data));
      } catch {
        return resolveFallback(cfg.fallback);
      }

      const storedVersion = entry.schemaVersion || 1;
      const targetVersion = Math.floor(Number(cfg.schemaVersion));
      if (
        typeof cfg.migrate === "function" &&
        Number.isFinite(targetVersion) &&
        targetVersion > storedVersion
      ) {
        try {
          data = cfg.migrate(data, storedVersion);
        } catch {
          return resolveFallback(cfg.fallback);
        }
      }

      if (typeof cfg.validate === "function") {
        try {
          if (!cfg.validate(data)) return resolveFallback(cfg.fallback);
        } catch {
          return resolveFallback(cfg.fallback);
        }
      }

      return data;
    },

    getMeta(slot) {
      const cleanSlot = normalizeSlotName(slot);
      if (!cleanSlot) return null;
      const entry = saveState.record.slots[cleanSlot];
      if (!entry) return null;
      return {
        slot: cleanSlot,
        schemaVersion: entry.schemaVersion || 1,
        label: entry.label || (cleanSlot === "default" ? "主存档" : cleanSlot),
        summary: entry.summary || "",
        updatedAt: entry.updatedAt || 0,
        bytes: byteLengthUtf8(JSON.stringify(entry)),
      };
    },

    list() {
      return listSlotMetas(saveState.record);
    },

    async set(slotOrData, dataOrOpts, maybeOpts) {
      saveState.usedByGame = true;
      ensureOfflineFloatingButton();

      let slot = "default";
      let data = slotOrData;
      let opts = dataOrOpts;
      if (typeof slotOrData === "string") {
        slot = slotOrData;
        data = dataOrOpts;
        opts = maybeOpts;
      }
      const cfg = opts && typeof opts === "object" ? opts : {};
      const cleanSlot = normalizeSlotName(slot);
      if (!cleanSlot) {
        return { ok: false, code: "INVALID_SLOT", message: "槽位名不合法" };
      }
      const serialized = serializeJsonSafe(data);
      if (!serialized.ok) return serialized;

      const exists = Object.prototype.hasOwnProperty.call(saveState.record.slots, cleanSlot);
      if (!exists && Object.keys(saveState.record.slots).length >= MAX_SLOTS_PER_GAME) {
        return {
          ok: false,
          code: "INVALID_SLOT",
          message: `单游戏最多支持 ${MAX_SLOTS_PER_GAME} 个槽位`,
        };
      }

      const prevRecord = cloneRecord(saveState.record);
      const now = Date.now();
      const prevSlot = saveState.record.slots[cleanSlot];
      const nextEntry = {
        schemaVersion: clampInt(cfg.schemaVersion || 1, 1, 9999),
        label: sanitizeText(cfg.label, (prevSlot && prevSlot.label) || (cleanSlot === "default" ? "主存档" : cleanSlot), 24),
        summary: cfg.summary !== undefined ? sanitizeText(cfg.summary, "", 80) : (prevSlot && prevSlot.summary) || "",
        updatedAt: now,
        data: serialized.value,
      };

      const candidate = cloneRecord(saveState.record);
      candidate.slug = state.slug;
      candidate.slots[cleanSlot] = nextEntry;
      candidate.updatedAt = now;

      const bytes = byteLengthUtf8(JSON.stringify(candidate));
      if (bytes > saveState.limitBytes) {
        return {
          ok: false,
          code: "QUOTA_EXCEEDED",
          message: `单游戏存档超出 ${formatBytes(saveState.limitBytes)} 上限`,
          bytes,
          limitBytes: saveState.limitBytes,
        };
      }

      // Optimistic in-memory update so immediate synchronous get() reflects new data
      saveState.record = candidate;

      if (inHost) {
        const res = await requestHost("EDG_SAVE_SET", {
          slot: cleanSlot,
          data: serialized.value,
          schemaVersion: nextEntry.schemaVersion,
          label: nextEntry.label,
          summary: nextEntry.summary,
        });
        if (!res || !res.ok) {
          saveState.record = prevRecord;
          return res || { ok: false, code: "HOST_ERROR" };
        }
        emitSaveChange("set", cleanSlot);
        return {
          ok: true,
          slot: cleanSlot,
          updatedAt: res.updatedAt || now,
          bytes: typeof res.bytes === "number" ? res.bytes : bytes,
          persistent: saveState.persistent,
        };
      }

      const writeRes = writeLocalSaveRecord(candidate);
      if (!writeRes.ok) {
        saveState.record = prevRecord;
        return writeRes;
      }
      emitSaveChange("set", cleanSlot);
      return {
        ok: true,
        slot: cleanSlot,
        updatedAt: writeRes.updatedAt,
        bytes: writeRes.bytes,
        persistent: writeRes.persistent,
      };
    },

    async patch(slotOrPartial, partialOrOpts, maybeOpts) {
      let slot = "default";
      let partial = slotOrPartial;
      let opts = partialOrOpts;
      if (typeof slotOrPartial === "string") {
        slot = slotOrPartial;
        partial = partialOrOpts;
        opts = maybeOpts;
      }
      if (!partial || typeof partial !== "object" || Array.isArray(partial)) {
        return { ok: false, code: "INVALID_DATA", message: "patch 仅支持对象字段合并" };
      }
      const cleanSlot = normalizeSlotName(slot);
      if (!cleanSlot) return { ok: false, code: "INVALID_SLOT", message: "槽位名不合法" };
      const current = saveState.record.slots[cleanSlot]?.data;
      const base = current && typeof current === "object" && !Array.isArray(current) ? Object.assign({}, current) : {};
      return this.set(cleanSlot, Object.assign(base, partial), opts);
    },

    async remove(slot) {
      const cleanSlot = normalizeSlotName(slot);
      if (!cleanSlot) return { ok: false, code: "INVALID_SLOT", message: "槽位名不合法" };

      const prevRecord = cloneRecord(saveState.record);
      const candidate = cloneRecord(saveState.record);
      delete candidate.slots[cleanSlot];
      const remaining = Object.values(candidate.slots);
      candidate.updatedAt = remaining.reduce((m, s) => Math.max(m, s.updatedAt || 0), 0);
      saveState.record = candidate;

      if (inHost) {
        const res = await requestHost("EDG_SAVE_REMOVE", { slot: cleanSlot });
        if (!res || !res.ok) {
          saveState.record = prevRecord;
          return res || { ok: false, code: "HOST_ERROR" };
        }
        emitSaveChange("remove", cleanSlot);
        return {
          ok: true,
          slot: cleanSlot,
          updatedAt: res.updatedAt || candidate.updatedAt,
          bytes: typeof res.bytes === "number" ? res.bytes : currentRecordBytes(),
          persistent: saveState.persistent,
        };
      }

      const writeRes = writeLocalSaveRecord(candidate);
      if (!writeRes.ok) {
        saveState.record = prevRecord;
        return writeRes;
      }
      emitSaveChange("remove", cleanSlot);
      return {
        ok: true,
        slot: cleanSlot,
        updatedAt: writeRes.updatedAt,
        bytes: writeRes.bytes,
        persistent: writeRes.persistent,
      };
    },

    async clear() {
      const prevRecord = cloneRecord(saveState.record);
      const empty = createEmptySaveRecord(
        state.slug,
        seedSave ? seedSave.seedId || saveState.record.appliedSeedId || "seed" : ""
      );
      saveState.record = empty;

      if (inHost) {
        const res = await requestHost("EDG_SAVE_CLEAR", {});
        if (!res || !res.ok) {
          saveState.record = prevRecord;
          return res || { ok: false, code: "HOST_ERROR" };
        }
        emitSaveChange("clear", "");
        return {
          ok: true,
          updatedAt: 0,
          bytes: 0,
          persistent: saveState.persistent,
        };
      }

      const writeRes = writeLocalSaveRecord(empty);
      emitSaveChange("clear", "");
      return {
        ok: true,
        updatedAt: 0,
        bytes: 0,
        persistent: writeRes.persistent,
      };
    },

    onChange(fn) {
      if (typeof fn !== "function") return () => {};
      listeners.save.add(fn);
      return () => listeners.save.delete(fn);
    },

    async migrateLegacyKey(legacyKey, slot, options) {
      saveState.usedByGame = true;
      ensureOfflineFloatingButton();

      const cleanSlot = normalizeSlotName(slot);
      if (!cleanSlot) return { ok: false, code: "INVALID_SLOT", message: "槽位名不合法" };
      if (this.has(cleanSlot)) {
        return {
          ok: true,
          migrated: false,
          slot: cleanSlot,
          bytes: currentRecordBytes(),
          persistent: saveState.persistent,
        };
      }
      const cfg = options && typeof options === "object" ? options : {};
      let rawText = null;
      try {
        rawText = global.localStorage.getItem(String(legacyKey || ""));
      } catch {
        rawText = null;
      }
      if (!rawText) {
        return {
          ok: true,
          migrated: false,
          slot: cleanSlot,
          bytes: currentRecordBytes(),
          persistent: saveState.persistent,
        };
      }

      let parsed = rawText;
      if (!cfg.rawString) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          return { ok: false, code: "INVALID_DATA", migrated: false, message: "旧版存档 JSON 损坏" };
        }
      }

      let data = parsed;
      if (typeof cfg.transform === "function") {
        try {
          data = cfg.transform(parsed);
        } catch (err) {
          return { ok: false, code: "INVALID_DATA", migrated: false, message: err?.message || "旧档转换失败" };
        }
      }
      if (data === undefined || data === null) {
        return { ok: true, migrated: false, slot: cleanSlot, bytes: currentRecordBytes(), persistent: saveState.persistent };
      }

      const res = await this.set(cleanSlot, data, {
        schemaVersion: cfg.schemaVersion || 1,
        label: cfg.label,
        summary: cfg.summary,
      });
      if (res.ok && cfg.removeLegacy) {
        try {
          global.localStorage.removeItem(String(legacyKey || ""));
        } catch {
          // ignore
        }
      }
      return Object.assign({}, res, { migrated: Boolean(res.ok) });
    },

    exportData() {
      const ents = beans.getEntitlements();
      const out = {
        app: EXPORT_APP_NAME,
        kind: "game-save",
        formatVersion: EXPORT_FORMAT_VERSION,
        exportedAt: new Date().toISOString(),
        slug: state.slug,
        slots: cloneRecord(saveState.record).slots,
      };
      if (ents && Object.keys(ents).length > 0) {
        out.entitlements = ents;
      }
      return out;
    },

    async encodeCode() {
      return encodeSaveCode(this.exportData());
    },

    async importData(rawInput, options) {
      const cfg = options && typeof options === "object" ? options : {};
      let obj = rawInput;
      if (typeof rawInput === "string") {
        const trimmed = rawInput.trim();
        if (!trimmed) return { ok: false, code: "INVALID_FORMAT", message: "导入内容为空" };
        if (trimmed.startsWith(SAVE_CODE_Z_PREFIX) || trimmed.startsWith(SAVE_CODE_S_PREFIX)) {
          const decoded = await decodeSaveCode(trimmed);
          if (!decoded.ok) return decoded;
          obj = decoded.data;
        } else {
          try {
            obj = JSON.parse(trimmed);
          } catch {
            return { ok: false, code: "INVALID_FORMAT", message: "无效的 JSON 或存档码" };
          }
        }
      }

      if (!obj || typeof obj !== "object" || obj.app !== EXPORT_APP_NAME) {
        return { ok: false, code: "INVALID_FORMAT", message: "不是 EveryDayGame 标准存档" };
      }
      if (obj.kind !== "game-save") {
        return { ok: false, code: "INVALID_FORMAT", message: "此处仅支持导入单游戏存档（.edg-save.json / 存档码）" };
      }
      if (!Number.isInteger(obj.formatVersion) || obj.formatVersion < 1 || obj.formatVersion > EXPORT_FORMAT_VERSION) {
        return { ok: false, code: "INVALID_FORMAT", message: `不支持的存档格式版本 v${obj.formatVersion}` };
      }

      const incomingSlug = sanitizeSlug(obj.slug);
      if (!incomingSlug) {
        return { ok: false, code: "INVALID_FORMAT", message: "存档缺少有效的游戏标识 slug" };
      }
      if (!cfg.ignoreSlugMismatch && incomingSlug !== state.slug) {
        return {
          ok: false,
          code: "SLUG_MISMATCH",
          message: `该存档属于「${obj.title || incomingSlug}」，与当前游戏不匹配`,
        };
      }

      const incoming = normalizeSaveRecord(state.slug, {
        slots: obj.slots,
        appliedSeedId: saveState.record.appliedSeedId,
        updatedAt: Date.now(),
      });

      const mode = cfg.mode === "merge" ? "merge" : "replace";
      const next = createEmptySaveRecord(state.slug, saveState.record.appliedSeedId);
      if (mode === "merge") {
        next.slots = cloneRecord(saveState.record).slots;
        Object.keys(incoming.slots).forEach((slotName) => {
          const inc = incoming.slots[slotName];
          const cur = next.slots[slotName];
          if (!cur || (inc.updatedAt || 0) >= (cur.updatedAt || 0)) {
            if (!cur && Object.keys(next.slots).length >= MAX_SLOTS_PER_GAME) return;
            next.slots[slotName] = inc;
          }
        });
      } else {
        next.slots = incoming.slots;
      }
      next.updatedAt = Object.values(next.slots).reduce((m, s) => Math.max(m, s.updatedAt || 0), Date.now());

      if (inHost) {
        // Persist each slot through host bridge cleanly
        if (mode === "replace") {
          const clr = await requestHost("EDG_SAVE_CLEAR", {});
          if (!clr || !clr.ok) return clr || { ok: false, code: "HOST_ERROR" };
        }
        const keys = Object.keys(next.slots);
        for (let i = 0; i < keys.length; i += 1) {
          const k = keys[i];
          const entry = next.slots[k];
          const setRes = await requestHost("EDG_SAVE_SET", {
            slot: k,
            data: entry.data,
            schemaVersion: entry.schemaVersion,
            label: entry.label,
            summary: entry.summary,
          });
          if (!setRes || !setRes.ok) return setRes || { ok: false, code: "HOST_ERROR" };
        }
        emitSaveChange("import", "");
        return {
          ok: true,
          slotCount: keys.length,
          bytes: currentRecordBytes(),
          persistent: saveState.persistent,
        };
      }

      const writeRes = writeLocalSaveRecord(next);
      if (!writeRes.ok) return writeRes;

      if (obj.entitlements && typeof obj.entitlements === "object") {
        if (mergeLocalEntitlements(state.slug, obj.entitlements)) {
          syncFromLocalStorage("导入存档解锁项");
        }
      }
      emitSaveChange("import", "");
      return {
        ok: true,
        slotCount: Object.keys(writeRes.record.slots).length,
        updatedAt: writeRes.updatedAt,
        bytes: writeRes.bytes,
        persistent: writeRes.persistent,
      };
    },

    async openManager(options) {
      const opts = options && typeof options === "object" ? options : {};
      if (inHost) {
        return requestHost("EDG_SAVE_OPEN_MANAGER", {
          tab: opts.tab === "all" ? "all" : "game",
        });
      }
      return openStandaloneSaveManager();
    },
  };

  /* ------------------------------------------------------------------------
   * Expose window.EDG (v3)
   * ------------------------------------------------------------------------ */
  const EDG = {
    __initialized: true,
    version: 3,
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
    save,
  };

  global.EDG = EDG;
})(window);
