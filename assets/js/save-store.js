/**
 * EveryDayGame — Unified Local Save Store (EDG SDK v3)
 *
 * Pure client-side storage (`localStorage` per-game key `edg_save_v1:<slug>`)
 * with memory fallback, per-game quota guard, slot versioning, single-game and
 * full-archive JSON export/import, and portable compressed Save Codes.
 *
 * Zero backend, zero cloud upload, isomorphic-friendly for Node.js tests.
 */

export const SAVE_KEY_PREFIX = "edg_save_v1:";
export const SAVE_FORMAT = "edg-game-save";
export const SAVE_FORMAT_VERSION = 1;
export const EXPORT_APP_NAME = "EveryDayGame";
export const EXPORT_FORMAT_VERSION = 1;
export const MAX_GAME_SAVE_BYTES = 512 * 1024; // 512 KB UTF-8 per game
export const MAX_SLOTS_PER_GAME = 16;
export const MAX_SAVE_CODE_RAW_BYTES = 32 * 1024; // 32 KB soft recommendation for copyable code
export const MAX_DECODE_BYTES = 1024 * 1024; // 1 MB hard guard against malformed compressed codes

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const SLOT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
const SAVE_CODE_Z_PREFIX = "EDGZ1:";
const SAVE_CODE_S_PREFIX = "EDGS1:";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8");

export function sanitizeSlug(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  return SLUG_RE.test(s) ? s : "";
}

export function normalizeSlotName(raw) {
  if (raw === undefined || raw === null || raw === "") return "default";
  const s = String(raw).trim().toLowerCase();
  return SLOT_RE.test(s) ? s : "";
}

export function sanitizeText(raw, fallback = "", maxLen = 64) {
  const s = String(raw ?? "").trim();
  return s ? s.slice(0, maxLen) : fallback;
}

export function byteLengthUtf8(str) {
  return textEncoder.encode(String(str ?? "")).byteLength;
}

export function formatSaveBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function serializeJsonSafe(value) {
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
      message: err?.message || "存档数据包含循环引用或不可序列化字段",
    };
  }
}

function clampSchemaVersion(val) {
  const n = Math.floor(Number(val));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function clampTimestamp(val, fallback = Date.now()) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function createEmptyRecord(slug) {
  return {
    format: SAVE_FORMAT,
    formatVersion: SAVE_FORMAT_VERSION,
    slug: sanitizeSlug(slug),
    updatedAt: 0,
    appliedSeedId: "",
    slots: {},
  };
}

export function normalizeSlotEntry(raw, fallbackLabel = "") {
  if (!raw || typeof raw !== "object") return null;
  const serialized = serializeJsonSafe(raw.data);
  if (!serialized.ok) return null;
  return {
    schemaVersion: clampSchemaVersion(raw.schemaVersion),
    label: sanitizeText(raw.label, fallbackLabel, 24),
    summary: sanitizeText(raw.summary, "", 80),
    updatedAt: clampTimestamp(raw.updatedAt, Date.now()),
    data: serialized.value,
  };
}

export function normalizeGameRecord(slug, raw) {
  const cleanSlug = sanitizeSlug(slug);
  const base = createEmptyRecord(cleanSlug);
  if (!raw || typeof raw !== "object") return base;

  const rawSlots = raw.slots && typeof raw.slots === "object" ? raw.slots : {};
  const slots = {};
  let maxUpdated = clampTimestamp(raw.updatedAt, 0);
  let count = 0;

  for (const [slotKey, entry] of Object.entries(rawSlots)) {
    if (count >= MAX_SLOTS_PER_GAME) break;
    const cleanSlot = normalizeSlotName(slotKey);
    if (!cleanSlot) continue;
    const norm = normalizeSlotEntry(entry, cleanSlot === "default" ? "主存档" : cleanSlot);
    if (!norm) continue;
    slots[cleanSlot] = norm;
    if (norm.updatedAt > maxUpdated) maxUpdated = norm.updatedAt;
    count += 1;
  }

  return {
    format: SAVE_FORMAT,
    formatVersion: SAVE_FORMAT_VERSION,
    slug: cleanSlug,
    updatedAt: count > 0 ? maxUpdated || Date.now() : 0,
    appliedSeedId: sanitizeText(raw.appliedSeedId, "", 64),
    slots,
  };
}

export function extractSlotMetaList(record) {
  if (!record || !record.slots || typeof record.slots !== "object") return [];
  return Object.entries(record.slots)
    .map(([slot, entry]) => ({
      slot,
      schemaVersion: entry.schemaVersion || 1,
      label: entry.label || (slot === "default" ? "主存档" : slot),
      summary: entry.summary || "",
      updatedAt: entry.updatedAt || 0,
      bytes: byteLengthUtf8(JSON.stringify(entry)),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt || a.slot.localeCompare(b.slot));
}

/* ==========================================================================
 * Base64URL & Compression Helpers for Portable Save Codes
 * ========================================================================== */

function bytesToBase64Url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let b64;
  if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
    b64 = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString("base64");
  } else {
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
    b64 = btoa(parts.join(""));
  }
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(str) {
  const clean = String(str || "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9\-_]+$/.test(clean)) {
    throw new Error("存档码包含非法字符");
  }
  const padded = clean.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (clean.length % 4)) % 4);
  if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
    const buf = Buffer.from(padded, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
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
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

async function inflateRawBytes(bytes, maxBytes = MAX_DECODE_BYTES) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前浏览器不支持解压压缩型存档码，请改用 .edg-save.json 文件导入");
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
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        throw new Error("存档码解压后体积超出安全上限");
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
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function encodeSaveCode(exportObj) {
  const serialized = serializeJsonSafe(exportObj);
  if (!serialized.ok) return serialized;
  const rawBytes = textEncoder.encode(serialized.json);
  if (rawBytes.byteLength > MAX_GAME_SAVE_BYTES) {
    return {
      ok: false,
      code: "QUOTA_EXCEEDED",
      message: "存档体积超出单游戏上限，无法生成存档码",
      bytes: rawBytes.byteLength,
      limitBytes: MAX_GAME_SAVE_BYTES,
    };
  }

  const compressed = await deflateRawBytes(rawBytes);
  const useCompressed = Boolean(compressed && compressed.byteLength < rawBytes.byteLength);
  const payload = useCompressed ? compressed : rawBytes;
  const prefix = useCompressed ? SAVE_CODE_Z_PREFIX : SAVE_CODE_S_PREFIX;
  const code = `${prefix}${bytesToBase64Url(payload)}`;

  return {
    ok: true,
    code,
    compressed: useCompressed,
    rawBytes: rawBytes.byteLength,
    codeLength: code.length,
    overSoftLimit: rawBytes.byteLength > MAX_SAVE_CODE_RAW_BYTES,
  };
}

export async function decodeSaveCode(rawInput) {
  const text = String(rawInput ?? "").trim();
  if (!text) {
    return { ok: false, code: "INVALID_FORMAT", message: "存档内容为空" };
  }

  const compact = text.replace(/\s+/g, "");
  let isCompressed = false;
  let b64Body = "";

  if (compact.startsWith(SAVE_CODE_Z_PREFIX)) {
    isCompressed = true;
    b64Body = compact.slice(SAVE_CODE_Z_PREFIX.length);
  } else if (compact.startsWith(SAVE_CODE_S_PREFIX)) {
    isCompressed = false;
    b64Body = compact.slice(SAVE_CODE_S_PREFIX.length);
  } else {
    return { ok: false, code: "INVALID_FORMAT", message: "未识别的存档码前缀（应为 EDGZ1: 或 EDGS1:）" };
  }

  try {
    const encodedBytes = base64UrlToBytes(b64Body);
    const jsonBytes = isCompressed ? await inflateRawBytes(encodedBytes) : encodedBytes;
    if (jsonBytes.byteLength > MAX_DECODE_BYTES) {
      return { ok: false, code: "QUOTA_EXCEEDED", message: "存档内容超出允许体积上限" };
    }
    const parsed = JSON.parse(textDecoder.decode(jsonBytes));
    return { ok: true, data: parsed };
  } catch (err) {
    return {
      ok: false,
      code: "INVALID_FORMAT",
      message: err?.message || "存档码解析失败，请检查是否完整复制",
    };
  }
}

export function isSaveCodeString(raw) {
  const s = String(raw ?? "").trim();
  return s.startsWith(SAVE_CODE_Z_PREFIX) || s.startsWith(SAVE_CODE_S_PREFIX);
}

/* ==========================================================================
 * Import Parsing & Validation
 * ========================================================================== */

export async function parseAndValidateImport(rawInput) {
  let obj = rawInput;
  if (typeof rawInput === "string") {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, code: "INVALID_FORMAT", message: "导入内容为空" };
    }
    if (isSaveCodeString(trimmed)) {
      const decoded = await decodeSaveCode(trimmed);
      if (!decoded.ok) return decoded;
      obj = decoded.data;
    } else {
      try {
        obj = JSON.parse(trimmed);
      } catch {
        return { ok: false, code: "INVALID_FORMAT", message: "无法解析 JSON 文件或存档码，请确认格式正确" };
      }
    }
  }

  if (!obj || typeof obj !== "object") {
    return { ok: false, code: "INVALID_FORMAT", message: "存档格式无效" };
  }
  if (obj.app !== EXPORT_APP_NAME) {
    return { ok: false, code: "INVALID_FORMAT", message: "不是 EveryDayGame 标准存档文件" };
  }
  const ver = Number(obj.formatVersion);
  if (!Number.isInteger(ver) || ver < 1 || ver > EXPORT_FORMAT_VERSION) {
    return {
      ok: false,
      code: "INVALID_FORMAT",
      message: `不支持的存档格式版本（v${obj.formatVersion ?? "?"}）`,
    };
  }

  if (obj.kind === "game-save") {
    const slug = sanitizeSlug(obj.slug);
    if (!slug) {
      return { ok: false, code: "INVALID_FORMAT", message: "单游戏存档缺少有效的游戏标识 slug" };
    }
    const record = normalizeGameRecord(slug, { slots: obj.slots, updatedAt: Date.now() });
    const slotList = extractSlotMetaList(record);
    const entitlements =
      obj.entitlements && typeof obj.entitlements === "object" && !Array.isArray(obj.entitlements)
        ? obj.entitlements
        : null;
    const entitlementCount = entitlements ? Object.keys(entitlements).length : 0;

    return {
      ok: true,
      kind: "game-save",
      payload: {
        app: EXPORT_APP_NAME,
        kind: "game-save",
        formatVersion: ver,
        exportedAt: sanitizeText(obj.exportedAt, "", 40),
        slug,
        title: sanitizeText(obj.title, "", 64),
        slots: record.slots,
        ...(entitlements ? { entitlements } : {}),
      },
      preview: {
        kind: "game-save",
        slug,
        title: sanitizeText(obj.title, slug, 64),
        slotCount: slotList.length,
        slots: slotList,
        entitlementCount,
        exportedAt: sanitizeText(obj.exportedAt, "", 40),
      },
    };
  }

  if (obj.kind === "full-archive") {
    const rawGames = obj.games && typeof obj.games === "object" ? obj.games : {};
    const games = {};
    const gameSummaries = [];
    for (const [slugKey, rawGame] of Object.entries(rawGames)) {
      const cleanSlug = sanitizeSlug(slugKey);
      if (!cleanSlug) continue;
      const norm = normalizeGameRecord(cleanSlug, rawGame);
      const slotCount = Object.keys(norm.slots).length;
      if (slotCount === 0) continue;
      games[cleanSlug] = { slots: norm.slots, updatedAt: norm.updatedAt };
      gameSummaries.push({ slug: cleanSlug, slotCount, updatedAt: norm.updatedAt });
    }

    const walletSnap = obj.wallet && typeof obj.wallet === "object" ? obj.wallet : null;
    const preferences =
      obj.preferences && typeof obj.preferences === "object" ? obj.preferences : null;

    return {
      ok: true,
      kind: "full-archive",
      payload: {
        app: EXPORT_APP_NAME,
        kind: "full-archive",
        formatVersion: ver,
        exportedAt: sanitizeText(obj.exportedAt, "", 40),
        ...(preferences ? { preferences } : {}),
        ...(walletSnap ? { wallet: walletSnap } : {}),
        games,
      },
      preview: {
        kind: "full-archive",
        gameCount: gameSummaries.length,
        games: gameSummaries,
        hasWallet: Boolean(walletSnap),
        walletBalance: walletSnap ? Math.max(0, Math.floor(Number(walletSnap.balance) || 0)) : null,
        exportedAt: sanitizeText(obj.exportedAt, "", 40),
      },
    };
  }

  return { ok: false, code: "INVALID_FORMAT", message: `未知的存档类型（${obj.kind ?? "none"}）` };
}

/* ==========================================================================
 * SaveStore Class
 * ========================================================================== */

function getDefaultStorage() {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Restricted context
  }
  return null;
}

function getDefaultWindow() {
  return typeof window !== "undefined" ? window : null;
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

export class SaveStore {
  constructor({ storage = getDefaultStorage(), windowRef = getDefaultWindow() } = {}) {
    this.storage = storage;
    this.windowRef = windowRef;
    this.memoryRecords = new Map();
    this.listeners = new Set();
    this._persistent = this._probeStorage();

    if (this.windowRef && typeof this.windowRef.addEventListener === "function") {
      this._onStorageEvent = (event) => {
        const key = event?.key;
        if (!key || !key.startsWith(SAVE_KEY_PREFIX)) return;
        const slug = sanitizeSlug(key.slice(SAVE_KEY_PREFIX.length));
        if (!slug) return;
        const record = this.getRecordEnvelope(slug);
        this.emit({ slug, reason: "sync", slot: "", record });
      };
      this.windowRef.addEventListener("storage", this._onStorageEvent);
    }
  }

  _probeStorage() {
    if (!this.storage) return false;
    const probeKey = "__edg_save_probe__";
    try {
      this.storage.setItem(probeKey, "1");
      this.storage.removeItem(probeKey);
      return true;
    } catch {
      return false;
    }
  }

  isPersistent() {
    return this._persistent;
  }

  storageKey(slug) {
    return `${SAVE_KEY_PREFIX}${slug}`;
  }

  subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(payload) {
    this.listeners.forEach((fn) => {
      try {
        fn(payload);
      } catch (err) {
        console.warn("[EveryDayGame SaveStore] subscriber error:", err);
      }
    });
  }

  _readRaw(slug) {
    const cleanSlug = sanitizeSlug(slug);
    if (!cleanSlug) return null;
    if (this.storage) {
      try {
        const raw = this.storage.getItem(this.storageKey(cleanSlug));
        if (raw) {
          const parsed = JSON.parse(raw);
          const norm = normalizeGameRecord(cleanSlug, parsed);
          this.memoryRecords.set(cleanSlug, norm);
          return norm;
        }
      } catch {
        // Fallback to memory if storage blocked or corrupted
      }
    }
    const mem = this.memoryRecords.get(cleanSlug);
    return mem ? normalizeGameRecord(cleanSlug, mem) : null;
  }

  _writeRecord(slug, record) {
    const cleanSlug = sanitizeSlug(slug);
    if (!cleanSlug) {
      return { ok: false, code: "INVALID_DATA", message: "无效的游戏标识" };
    }
    const slotKeys = Object.keys(record.slots || {});
    if (slotKeys.length === 0) {
      this._deleteRaw(cleanSlug);
      return {
        ok: true,
        bytes: 0,
        updatedAt: 0,
        persistent: this._persistent,
        record: createEmptyRecord(cleanSlug),
      };
    }

    const json = JSON.stringify(record);
    const bytes = byteLengthUtf8(json);
    if (bytes > MAX_GAME_SAVE_BYTES) {
      return {
        ok: false,
        code: "QUOTA_EXCEEDED",
        message: `单游戏存档超出 ${formatSaveBytes(MAX_GAME_SAVE_BYTES)} 上限（当前 ${formatSaveBytes(bytes)}）`,
        bytes,
        limitBytes: MAX_GAME_SAVE_BYTES,
      };
    }

    if (this.storage) {
      try {
        this.storage.setItem(this.storageKey(cleanSlug), json);
        this._persistent = true;
      } catch (err) {
        if (isQuotaError(err)) {
          return {
            ok: false,
            code: "QUOTA_EXCEEDED",
            message: "浏览器本地存储空间不足，请先导出并清理部分旧存档",
            bytes,
            limitBytes: MAX_GAME_SAVE_BYTES,
          };
        }
        // SecurityError / private mode -> degrade cleanly to memory
        this._persistent = false;
      }
    } else {
      this._persistent = false;
    }

    const cloned = JSON.parse(json);
    this.memoryRecords.set(cleanSlug, cloned);
    return {
      ok: true,
      bytes,
      updatedAt: cloned.updatedAt,
      persistent: this._persistent,
      record: cloned,
    };
  }

  _deleteRaw(slug) {
    const cleanSlug = sanitizeSlug(slug);
    if (!cleanSlug) return;
    this.memoryRecords.delete(cleanSlug);
    if (this.storage) {
      try {
        this.storage.removeItem(this.storageKey(cleanSlug));
      } catch {
        // Ignore restricted storage
      }
    }
  }

  getRecord(slug) {
    const rec = this._readRaw(slug);
    if (!rec || Object.keys(rec.slots).length === 0) return null;
    return rec;
  }

  getRecordEnvelope(slug) {
    const cleanSlug = sanitizeSlug(slug);
    return this._readRaw(cleanSlug) || createEmptyRecord(cleanSlug);
  }

  getRecordBytes(slug) {
    const rec = this.getRecord(slug);
    return rec ? byteLengthUtf8(JSON.stringify(rec)) : 0;
  }

  hasGameSave(slug) {
    return Boolean(this.getRecord(slug));
  }

  listGames() {
    const slugs = new Set(this.memoryRecords.keys());
    if (this.storage) {
      try {
        for (let i = 0; i < this.storage.length; i += 1) {
          const key = this.storage.key(i);
          if (key && key.startsWith(SAVE_KEY_PREFIX)) {
            const slug = sanitizeSlug(key.slice(SAVE_KEY_PREFIX.length));
            if (slug) slugs.add(slug);
          }
        }
      } catch {
        // Ignore restricted storage iteration
      }
    }

    const list = [];
    for (const slug of slugs) {
      const rec = this.getRecord(slug);
      if (!rec) continue;
      const slots = extractSlotMetaList(rec);
      if (slots.length === 0) continue;
      list.push({
        slug,
        slotCount: slots.length,
        slots,
        updatedAt: rec.updatedAt || slots[0].updatedAt || 0,
        bytes: byteLengthUtf8(JSON.stringify(rec)),
      });
    }

    return list.sort((a, b) => b.updatedAt - a.updatedAt || a.slug.localeCompare(b.slug));
  }

  getStats() {
    const games = this.listGames();
    let totalSlots = 0;
    let totalBytes = 0;
    for (const g of games) {
      totalSlots += g.slotCount;
      totalBytes += g.bytes;
    }
    return {
      gameCount: games.length,
      totalSlots,
      totalBytes,
      persistent: this._persistent,
      limitPerGameBytes: MAX_GAME_SAVE_BYTES,
    };
  }

  setSlot(slug, slot, data, { schemaVersion = 1, label, summary, source = "game" } = {}) {
    const cleanSlug = sanitizeSlug(slug);
    if (!cleanSlug) {
      return { ok: false, code: "INVALID_DATA", message: "无效的游戏标识" };
    }
    const cleanSlot = normalizeSlotName(slot);
    if (!cleanSlot) {
      return { ok: false, code: "INVALID_SLOT", message: "槽位名仅支持字母、数字、短横线或下划线（最长 32 位）" };
    }
    const serialized = serializeJsonSafe(data);
    if (!serialized.ok) return serialized;

    const record = this.getRecordEnvelope(cleanSlug);
    const exists = Object.prototype.hasOwnProperty.call(record.slots, cleanSlot);
    if (!exists && Object.keys(record.slots).length >= MAX_SLOTS_PER_GAME) {
      return {
        ok: false,
        code: "INVALID_SLOT",
        message: `单游戏最多支持 ${MAX_SLOTS_PER_GAME} 个存档槽位`,
      };
    }

    const now = Date.now();
    const prev = record.slots[cleanSlot];
    record.slots[cleanSlot] = {
      schemaVersion: clampSchemaVersion(schemaVersion),
      label: sanitizeText(label, prev?.label || (cleanSlot === "default" ? "主存档" : cleanSlot), 24),
      summary: summary !== undefined ? sanitizeText(summary, "", 80) : prev?.summary || "",
      updatedAt: now,
      data: serialized.value,
    };
    record.updatedAt = now;

    const writeRes = this._writeRecord(cleanSlug, record);
    if (!writeRes.ok) return writeRes;

    this.emit({ slug: cleanSlug, reason: source, slot: cleanSlot, record: writeRes.record });
    return {
      ok: true,
      slug: cleanSlug,
      slot: cleanSlot,
      updatedAt: writeRes.updatedAt,
      bytes: writeRes.bytes,
      persistent: writeRes.persistent,
      record: writeRes.record,
    };
  }

  patchSlot(slug, slot, partial, opts = {}) {
    if (!partial || typeof partial !== "object" || Array.isArray(partial)) {
      return { ok: false, code: "INVALID_DATA", message: "patch 仅支持纯对象字段合并" };
    }
    const cleanSlug = sanitizeSlug(slug);
    const cleanSlot = normalizeSlotName(slot);
    if (!cleanSlug || !cleanSlot) {
      return { ok: false, code: "INVALID_SLOT", message: "无效的槽位名" };
    }
    const record = this.getRecordEnvelope(cleanSlug);
    const current = record.slots[cleanSlot]?.data;
    const base =
      current && typeof current === "object" && !Array.isArray(current) ? { ...current } : {};
    return this.setSlot(cleanSlug, cleanSlot, { ...base, ...partial }, opts);
  }

  removeSlot(slug, slot, { source = "game" } = {}) {
    const cleanSlug = sanitizeSlug(slug);
    const cleanSlot = normalizeSlotName(slot);
    if (!cleanSlug || !cleanSlot) {
      return { ok: false, code: "INVALID_SLOT", message: "无效的槽位名" };
    }
    const record = this.getRecordEnvelope(cleanSlug);
    if (!Object.prototype.hasOwnProperty.call(record.slots, cleanSlot)) {
      return {
        ok: true,
        slug: cleanSlug,
        slot: cleanSlot,
        updatedAt: record.updatedAt,
        bytes: this.getRecordBytes(cleanSlug),
        persistent: this._persistent,
        record,
      };
    }
    delete record.slots[cleanSlot];
    const remaining = Object.values(record.slots);
    record.updatedAt = remaining.reduce((max, s) => Math.max(max, s.updatedAt || 0), 0);

    const writeRes = this._writeRecord(cleanSlug, record);
    if (!writeRes.ok) return writeRes;

    this.emit({ slug: cleanSlug, reason: source, slot: cleanSlot, record: writeRes.record });
    return {
      ok: true,
      slug: cleanSlug,
      slot: cleanSlot,
      updatedAt: writeRes.updatedAt,
      bytes: writeRes.bytes,
      persistent: writeRes.persistent,
      record: writeRes.record,
    };
  }

  clearGame(slug, { source = "clear" } = {}) {
    const cleanSlug = sanitizeSlug(slug);
    if (!cleanSlug) {
      return { ok: false, code: "INVALID_DATA", message: "无效的游戏标识" };
    }
    this._deleteRaw(cleanSlug);
    const empty = createEmptyRecord(cleanSlug);
    this.emit({ slug: cleanSlug, reason: source, slot: "", record: empty });
    return {
      ok: true,
      slug: cleanSlug,
      updatedAt: 0,
      bytes: 0,
      persistent: this._persistent,
      record: empty,
    };
  }

  buildGameExport(slug, { title = "", entitlements = null } = {}) {
    const cleanSlug = sanitizeSlug(slug);
    const record = this.getRecordEnvelope(cleanSlug);
    const out = {
      app: EXPORT_APP_NAME,
      kind: "game-save",
      formatVersion: EXPORT_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      slug: cleanSlug,
      ...(title ? { title: sanitizeText(title, "", 64) } : {}),
      slots: record.slots,
    };
    if (entitlements && typeof entitlements === "object" && Object.keys(entitlements).length > 0) {
      out.entitlements = JSON.parse(JSON.stringify(entitlements));
    }
    return out;
  }

  buildFullArchiveExport({ walletSnapshot = null, preferences = null } = {}) {
    const games = {};
    for (const item of this.listGames()) {
      const rec = this.getRecord(item.slug);
      if (rec && Object.keys(rec.slots).length > 0) {
        games[item.slug] = {
          updatedAt: rec.updatedAt,
          slots: rec.slots,
        };
      }
    }
    return {
      app: EXPORT_APP_NAME,
      kind: "full-archive",
      formatVersion: EXPORT_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      ...(preferences ? { preferences } : {}),
      ...(walletSnapshot ? { wallet: JSON.parse(JSON.stringify(walletSnapshot)) } : {}),
      games,
    };
  }

  buildSeedPayload(slug, { entitlements = null } = {}) {
    const cleanSlug = sanitizeSlug(slug);
    const record = this.getRecord(cleanSlug);
    const hasEnt = Boolean(entitlements && Object.keys(entitlements).length > 0);
    if (!record && !hasEnt) return null;

    const now = Date.now();
    const slots = record ? record.slots : {};
    const seedId = `seed_${cleanSlug}_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    return {
      seedId,
      slug: cleanSlug,
      exportedAt: new Date(now).toISOString(),
      slots: JSON.parse(JSON.stringify(slots)),
      ...(hasEnt ? { entitlements: JSON.parse(JSON.stringify(entitlements)) } : {}),
    };
  }

  importGameSave(
    validatedPayload,
    { expectedSlug = "", mode = "replace", onMergeEntitlements } = {}
  ) {
    if (!validatedPayload || validatedPayload.kind !== "game-save") {
      return { ok: false, code: "INVALID_FORMAT", message: "请提供有效的单游戏存档数据" };
    }
    const targetSlug = sanitizeSlug(validatedPayload.slug);
    if (!targetSlug) {
      return { ok: false, code: "INVALID_FORMAT", message: "存档缺少有效的游戏标识" };
    }
    const cleanExpected = expectedSlug ? sanitizeSlug(expectedSlug) : "";
    if (cleanExpected && targetSlug !== cleanExpected) {
      return {
        ok: false,
        code: "SLUG_MISMATCH",
        message: `该存档属于「${validatedPayload.title || targetSlug}」，不能导入到当前游戏`,
      };
    }

    const incoming = normalizeGameRecord(targetSlug, { slots: validatedPayload.slots });
    const current = this.getRecordEnvelope(targetSlug);
    const next = createEmptyRecord(targetSlug);
    next.appliedSeedId = current.appliedSeedId || "";

    if (mode === "merge") {
      next.slots = { ...current.slots };
      for (const [slotName, entry] of Object.entries(incoming.slots)) {
        const existing = next.slots[slotName];
        if (!existing || (entry.updatedAt || 0) >= (existing.updatedAt || 0)) {
          if (
            !existing &&
            Object.keys(next.slots).length >= MAX_SLOTS_PER_GAME
          ) {
            continue;
          }
          next.slots[slotName] = entry;
        }
      }
    } else {
      next.slots = { ...incoming.slots };
    }

    next.updatedAt = Object.values(next.slots).reduce(
      (max, s) => Math.max(max, s.updatedAt || 0),
      Date.now()
    );

    const writeRes = this._writeRecord(targetSlug, next);
    if (!writeRes.ok) return writeRes;

    if (validatedPayload.entitlements && typeof onMergeEntitlements === "function") {
      onMergeEntitlements(targetSlug, validatedPayload.entitlements);
    }

    this.emit({ slug: targetSlug, reason: "import", slot: "", record: writeRes.record });
    return {
      ok: true,
      slug: targetSlug,
      slotCount: Object.keys(writeRes.record.slots).length,
      updatedAt: writeRes.updatedAt,
      bytes: writeRes.bytes,
      persistent: writeRes.persistent,
      record: writeRes.record,
    };
  }

  importFullArchive(
    validatedPayload,
    { mode = "merge", onImportWallet, onImportPreferences } = {}
  ) {
    if (!validatedPayload || validatedPayload.kind !== "full-archive") {
      return { ok: false, code: "INVALID_FORMAT", message: "请提供有效的全站备份文件" };
    }

    const incomingGames = validatedPayload.games && typeof validatedPayload.games === "object"
      ? validatedPayload.games
      : {};

    if (mode === "replace") {
      // Clear games not present in backup
      const incomingSlugs = new Set(Object.keys(incomingGames).map(sanitizeSlug).filter(Boolean));
      for (const existing of this.listGames()) {
        if (!incomingSlugs.has(existing.slug)) {
          this.clearGame(existing.slug, { source: "import" });
        }
      }
    }

    const importedSlugs = [];
    const failedSlugs = [];

    for (const [slugKey, rawGame] of Object.entries(incomingGames)) {
      const cleanSlug = sanitizeSlug(slugKey);
      if (!cleanSlug) continue;
      const res = this.importGameSave(
        {
          kind: "game-save",
          slug: cleanSlug,
          slots: rawGame?.slots || {},
        },
        { mode }
      );
      if (res.ok) {
        importedSlugs.push(cleanSlug);
      } else {
        failedSlugs.push({ slug: cleanSlug, code: res.code, message: res.message });
      }
    }

    if (validatedPayload.wallet && typeof onImportWallet === "function") {
      onImportWallet(validatedPayload.wallet, { mode });
    }
    if (validatedPayload.preferences && typeof onImportPreferences === "function") {
      onImportPreferences(validatedPayload.preferences, { mode });
    }

    return {
      ok: failedSlugs.length === 0,
      code: failedSlugs.length > 0 ? "PARTIAL_IMPORT" : undefined,
      importedSlugs,
      failedSlugs,
      persistent: this._persistent,
    };
  }
}

export const saveStore = new SaveStore();
