/**
 * EveryDayGame — Happy Beans (欢乐豆) Local Virtual Currency & IAP Wallet
 * Pure client-side storage (localStorage), zero real payments, instant free claims,
 * cross-tab sync, and unified per-game entitlement tracking.
 */

export const WALLET_STORAGE_KEY = "edg_beans_wallet_v1";
export const CURRENCY_NAME = "欢乐豆";
export const CURRENCY_UNIT = "豆";
export const INITIAL_BALANCE = 1000;
export const MAX_BALANCE = 999_999_999;
const MAX_LEDGER_ENTRIES = 60;
const MAX_ONCE_IDS = 300;

export const FREE_BEAN_PACKS = [
  {
    id: "pack_handful",
    title: "随手抓一把",
    badge: "日常补给",
    amount: 500,
    priceLabel: "¥0",
    tagline: "小试牛刀，随点随到",
  },
  {
    id: "pack_box",
    title: "来一箱豆子",
    badge: "畅玩推荐",
    amount: 2000,
    priceLabel: "¥0",
    tagline: "局内道具与续命无压力",
  },
  {
    id: "pack_648",
    title: "公益 648 典藏箱",
    badge: "零元首充感",
    amount: 6480,
    priceLabel: "¥0",
    tagline: "无限次免单，体验 648 快乐",
  },
  {
    id: "pack_whale",
    title: "零氪满仓大礼包",
    badge: "爽玩专用",
    amount: 64800,
    priceLabel: "¥0",
    tagline: "直接拉满，抽卡解锁不手软",
  },
];

function createTxId() {
  return `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clampInt(value, min = 0, max = MAX_BALANCE) {
  const num = Math.floor(Number(value));
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

function sanitizeText(value, fallback = "", maxLen = 64) {
  const str = String(value ?? "").trim();
  if (!str) return fallback;
  return str.slice(0, maxLen);
}

function sanitizeSlug(slug) {
  return sanitizeText(slug, "", 64).toLowerCase();
}

function createInitialState() {
  const now = Date.now();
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
        id: createTxId(),
        type: "claim",
        amount: INITIAL_BALANCE,
        balanceAfter: INITIAL_BALANCE,
        reason: "开馆见面礼",
        gameSlug: "",
        itemId: "",
        ts: now,
      },
    ],
  };
}

function normalizeState(raw) {
  if (!raw || typeof raw !== "object") {
    return createInitialState();
  }

  const balance = clampInt(raw.balance, 0, MAX_BALANCE);
  const totalEarned = clampInt(raw.totalEarned, balance, Number.MAX_SAFE_INTEGER);
  const totalSpent = clampInt(raw.totalSpent, 0, Number.MAX_SAFE_INTEGER);
  const freeClaimCount = clampInt(raw.freeClaimCount, 0, Number.MAX_SAFE_INTEGER);

  const claimedOnceIds = Array.isArray(raw.claimedOnceIds)
    ? raw.claimedOnceIds
        .map((id) => sanitizeText(id, "", 128))
        .filter(Boolean)
        .slice(-MAX_ONCE_IDS)
    : [];

  const entitlements = {};
  if (raw.entitlements && typeof raw.entitlements === "object") {
    for (const [slug, items] of Object.entries(raw.entitlements)) {
      const cleanSlug = sanitizeSlug(slug);
      if (!cleanSlug || !items || typeof items !== "object") continue;
      const cleanItems = {};
      for (const [itemId, entry] of Object.entries(items)) {
        const cleanItemId = sanitizeText(itemId, "", 64);
        if (!cleanItemId || !entry || typeof entry !== "object") continue;
        cleanItems[cleanItemId] = {
          itemId: cleanItemId,
          itemName: sanitizeText(entry.itemName, cleanItemId, 64),
          count: clampInt(entry.count, 1, 999_999),
          permanent: Boolean(entry.permanent),
          purchasedAt: Number(entry.purchasedAt) || Date.now(),
        };
      }
      if (Object.keys(cleanItems).length > 0) {
        entitlements[cleanSlug] = cleanItems;
      }
    }
  }

  const ledger = Array.isArray(raw.ledger)
    ? raw.ledger
        .filter((item) => item && typeof item === "object")
        .slice(0, MAX_LEDGER_ENTRIES)
        .map((item) => ({
          id: sanitizeText(item.id, createTxId(), 40),
          type: item.type === "spend" || item.type === "earn" ? item.type : "claim",
          amount: clampInt(item.amount, 0, MAX_BALANCE),
          balanceAfter: clampInt(item.balanceAfter, 0, MAX_BALANCE),
          reason: sanitizeText(item.reason, "欢乐豆变动", 64),
          gameSlug: sanitizeSlug(item.gameSlug),
          itemId: sanitizeText(item.itemId, "", 64),
          ts: Number(item.ts) || Date.now(),
        }))
    : [];

  return {
    version: 1,
    balance,
    totalEarned,
    totalSpent,
    freeClaimCount,
    claimedOnceIds,
    entitlements,
    ledger,
  };
}

function readStorage() {
  try {
    const raw = window.localStorage.getItem(WALLET_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeStorage(state) {
  try {
    window.localStorage.setItem(WALLET_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

export function formatBeans(amount) {
  const safe = clampInt(amount, 0, Number.MAX_SAFE_INTEGER);
  return safe.toLocaleString("zh-CN");
}

/* ==========================================================================
   Lightweight WebAudio Chime Feedback (Zero External Assets)
   ========================================================================== */
let audioCtx = null;

function getAudioContext() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playBeanSound(kind = "gain", muted = false) {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes =
    kind === "spend"
      ? [
          { freq: 523.25, start: 0, dur: 0.08, gain: 0.045 },
          { freq: 659.25, start: 0.055, dur: 0.11, gain: 0.04 },
        ]
      : kind === "deny"
      ? [
          { freq: 240, start: 0, dur: 0.09, gain: 0.04 },
          { freq: 196, start: 0.08, dur: 0.12, gain: 0.035 },
        ]
      : [
          { freq: 659.25, start: 0, dur: 0.075, gain: 0.045 },
          { freq: 880, start: 0.055, dur: 0.09, gain: 0.045 },
          { freq: 1174.66, start: 0.11, dur: 0.14, gain: 0.04 },
        ];

  notes.forEach(({ freq, start, dur, gain }) => {
    try {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = kind === "deny" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now + start);
      env.gain.setValueAtTime(0.0001, now + start);
      env.gain.exponentialRampToValueAtTime(gain, now + start + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
      osc.connect(env);
      env.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    } catch {
      // Ignore audio scheduling errors
    }
  });
}

/* ==========================================================================
   Wallet Store Instance
   ========================================================================== */
class BeansWallet {
  constructor() {
    const stored = readStorage();
    this.state = stored ? normalizeState(stored) : createInitialState();
    if (!stored) {
      writeStorage(this.state);
    }
    this.listeners = new Set();

    if (typeof window !== "undefined") {
      window.addEventListener("storage", (event) => {
        if (event.key !== WALLET_STORAGE_KEY) return;
        const prevBalance = this.state.balance;
        this.state = normalizeState(readStorage());
        const delta = this.state.balance - prevBalance;
        this.emit({
          type: "sync",
          delta,
          reason: "跨标签页同步",
          gameSlug: "",
        });
      });
    }
  }

  getSnapshot() {
    return cloneJson(this.state);
  }

  getBalance() {
    return this.state.balance;
  }

  getGameEntitlements(gameSlug) {
    const slug = sanitizeSlug(gameSlug);
    if (!slug || !this.state.entitlements[slug]) return {};
    return cloneJson(this.state.entitlements[slug]);
  }

  hasItem(gameSlug, itemId) {
    const slug = sanitizeSlug(gameSlug);
    const id = sanitizeText(itemId, "", 64);
    if (!slug || !id) return false;
    return Boolean(this.state.entitlements[slug]?.[id]);
  }

  getItemCount(gameSlug, itemId) {
    const slug = sanitizeSlug(gameSlug);
    const id = sanitizeText(itemId, "", 64);
    if (!slug || !id) return 0;
    return this.state.entitlements[slug]?.[id]?.count || 0;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(meta) {
    const payload = {
      ...meta,
      balance: this.state.balance,
      snapshot: this.getSnapshot(),
    };
    this.listeners.forEach((fn) => {
      try {
        fn(payload);
      } catch (err) {
        console.warn("[EveryDayGame Wallet] subscriber error:", err);
      }
    });
  }

  saveAndNotify(meta) {
    writeStorage(this.state);
    this.emit(meta);
  }

  pushLedger(entry) {
    this.state.ledger.unshift({
      id: createTxId(),
      ts: Date.now(),
      ...entry,
    });
    if (this.state.ledger.length > MAX_LEDGER_ENTRIES) {
      this.state.ledger.length = MAX_LEDGER_ENTRIES;
    }
  }

  /**
   * Free click-to-claim beans (unlimited, ¥0).
   */
  claimFree(amount, { reason = "免费领取欢乐豆", packId = "" } = {}) {
    const cleanAmount = clampInt(amount, 0, MAX_BALANCE);
    if (cleanAmount <= 0) {
      return {
        ok: false,
        code: "INVALID_AMOUNT",
        balance: this.state.balance,
      };
    }

    const nextBalance = Math.min(MAX_BALANCE, this.state.balance + cleanAmount);
    const actualDelta = nextBalance - this.state.balance;
    if (actualDelta <= 0) {
      return {
        ok: false,
        code: "BALANCE_CAP_REACHED",
        balance: this.state.balance,
      };
    }

    this.state.balance = nextBalance;
    this.state.totalEarned += actualDelta;
    this.state.freeClaimCount += 1;

    const cleanReason = sanitizeText(reason, "免费领取欢乐豆", 64);
    this.pushLedger({
      type: "claim",
      amount: actualDelta,
      balanceAfter: this.state.balance,
      reason: cleanReason,
      gameSlug: "",
      itemId: sanitizeText(packId, "", 64),
    });

    this.saveAndNotify({
      type: "claim",
      delta: actualDelta,
      reason: cleanReason,
      gameSlug: "",
      packId,
    });

    return {
      ok: true,
      amount: actualDelta,
      balance: this.state.balance,
      capped: actualDelta < cleanAmount,
    };
  }

  /**
   * Award beans from a mini-game (with optional onceId anti-duplicate guard).
   */
  earn(amount, { reason = "游戏奖励", gameSlug = "", onceId = "" } = {}) {
    const cleanAmount = clampInt(amount, 0, MAX_BALANCE);
    const cleanSlug = sanitizeSlug(gameSlug);
    const cleanReason = sanitizeText(reason, "游戏奖励", 64);

    if (cleanAmount <= 0) {
      return {
        ok: false,
        code: "INVALID_AMOUNT",
        balance: this.state.balance,
      };
    }

    const cleanOnce = sanitizeText(onceId, "", 96);
    const scopedOnceId = cleanOnce
      ? cleanSlug
        ? `${cleanSlug}:${cleanOnce}`
        : cleanOnce
      : "";

    if (scopedOnceId && this.state.claimedOnceIds.includes(scopedOnceId)) {
      return {
        ok: false,
        code: "ALREADY_CLAIMED",
        balance: this.state.balance,
      };
    }

    const nextBalance = Math.min(MAX_BALANCE, this.state.balance + cleanAmount);
    const actualDelta = nextBalance - this.state.balance;

    if (scopedOnceId) {
      this.state.claimedOnceIds.push(scopedOnceId);
      if (this.state.claimedOnceIds.length > MAX_ONCE_IDS) {
        this.state.claimedOnceIds = this.state.claimedOnceIds.slice(-MAX_ONCE_IDS);
      }
    }

    this.state.balance = nextBalance;
    this.state.totalEarned += actualDelta;

    this.pushLedger({
      type: "earn",
      amount: actualDelta,
      balanceAfter: this.state.balance,
      reason: cleanReason,
      gameSlug: cleanSlug,
      itemId: cleanOnce,
    });

    this.saveAndNotify({
      type: "earn",
      delta: actualDelta,
      reason: cleanReason,
      gameSlug: cleanSlug,
    });

    return {
      ok: true,
      amount: actualDelta,
      balance: this.state.balance,
    };
  }

  /**
   * Spend beans directly or complete an in-game purchase (consumable or permanent).
   */
  spend(
    amount,
    {
      reason = "游戏内购",
      gameSlug = "",
      itemId = "",
      itemName = "",
      consumable = true,
    } = {}
  ) {
    const cleanAmount = clampInt(amount, 0, MAX_BALANCE);
    const cleanSlug = sanitizeSlug(gameSlug);
    const cleanItemId = sanitizeText(itemId, "", 64);
    const cleanItemName = sanitizeText(itemName || reason, "游戏内购", 64);
    const cleanReason = sanitizeText(reason || itemName, "游戏内购", 64);

    // Permanent item idempotency check
    if (!consumable && cleanSlug && cleanItemId && this.hasItem(cleanSlug, cleanItemId)) {
      return {
        ok: true,
        alreadyOwned: true,
        charged: 0,
        balance: this.state.balance,
        itemId: cleanItemId,
        entitlements: this.getGameEntitlements(cleanSlug),
      };
    }

    if (cleanAmount > this.state.balance) {
      return {
        ok: false,
        code: "INSUFFICIENT_BALANCE",
        balance: this.state.balance,
        shortage: cleanAmount - this.state.balance,
        itemId: cleanItemId,
        entitlements: this.getGameEntitlements(cleanSlug),
      };
    }

    this.state.balance -= cleanAmount;
    this.state.totalSpent += cleanAmount;

    if (cleanSlug && cleanItemId) {
      if (!this.state.entitlements[cleanSlug]) {
        this.state.entitlements[cleanSlug] = {};
      }
      const prev = this.state.entitlements[cleanSlug][cleanItemId];
      this.state.entitlements[cleanSlug][cleanItemId] = {
        itemId: cleanItemId,
        itemName: cleanItemName,
        count: (prev?.count || 0) + 1,
        permanent: !consumable || Boolean(prev?.permanent),
        purchasedAt: Date.now(),
      };
    }

    this.pushLedger({
      type: "spend",
      amount: cleanAmount,
      balanceAfter: this.state.balance,
      reason: cleanReason,
      gameSlug: cleanSlug,
      itemId: cleanItemId,
    });

    this.saveAndNotify({
      type: "spend",
      delta: -cleanAmount,
      reason: cleanReason,
      gameSlug: cleanSlug,
      itemId: cleanItemId,
    });

    return {
      ok: true,
      alreadyOwned: false,
      charged: cleanAmount,
      balance: this.state.balance,
      itemId: cleanItemId,
      entitlements: this.getGameEntitlements(cleanSlug),
    };
  }

  /**
   * Merge per-game entitlements from an imported game save without overwriting other games.
   */
  mergeGameEntitlements(gameSlug, rawEntitlements) {
    const slug = sanitizeSlug(gameSlug);
    if (!slug || !rawEntitlements || typeof rawEntitlements !== "object") return false;

    const current = this.state.entitlements[slug] ? { ...this.state.entitlements[slug] } : {};
    let changed = false;

    for (const [itemId, entry] of Object.entries(rawEntitlements)) {
      const cleanId = sanitizeText(itemId, "", 64);
      if (!cleanId || !entry || typeof entry !== "object") continue;
      const prev = current[cleanId];
      const nextCount = Math.max(prev?.count || 0, clampInt(entry.count, 1, 999_999));
      const nextPerm = Boolean(prev?.permanent) || Boolean(entry.permanent);
      const nextName = sanitizeText(entry.itemName, prev?.itemName || cleanId, 64);
      const nextAt = Math.max(Number(prev?.purchasedAt) || 0, Number(entry.purchasedAt) || Date.now());
      current[cleanId] = {
        itemId: cleanId,
        itemName: nextName,
        count: nextCount,
        permanent: nextPerm,
        purchasedAt: nextAt,
      };
      changed = true;
    }

    if (!changed) return false;
    this.state.entitlements[slug] = current;
    this.saveAndNotify({
      type: "import",
      delta: 0,
      reason: "导入存档解锁项",
      gameSlug: slug,
    });
    return true;
  }

  /**
   * Import a full wallet snapshot from a full-archive backup ("merge" or "replace").
   */
  importSnapshot(rawSnapshot, { mode = "merge" } = {}) {
    if (!rawSnapshot || typeof rawSnapshot !== "object") return this.getSnapshot();
    const incoming = normalizeState(rawSnapshot);
    const prevBalance = this.state.balance;

    if (mode === "replace") {
      this.state = incoming;
    } else {
      const mergedEntitlements = cloneJson(this.state.entitlements);
      for (const [slug, items] of Object.entries(incoming.entitlements)) {
        if (!mergedEntitlements[slug]) mergedEntitlements[slug] = {};
        for (const [itemId, entry] of Object.entries(items)) {
          const prev = mergedEntitlements[slug][itemId];
          mergedEntitlements[slug][itemId] = {
            itemId,
            itemName: prev?.itemName || entry.itemName,
            count: Math.max(prev?.count || 0, entry.count || 1),
            permanent: Boolean(prev?.permanent) || Boolean(entry.permanent),
            purchasedAt: Math.max(prev?.purchasedAt || 0, entry.purchasedAt || 0),
          };
        }
      }

      const onceSet = new Set([...this.state.claimedOnceIds, ...incoming.claimedOnceIds]);
      const seenLedger = new Set();
      const mergedLedger = [...this.state.ledger, ...incoming.ledger]
        .filter((item) => {
          if (!item?.id || seenLedger.has(item.id)) return false;
          seenLedger.add(item.id);
          return true;
        })
        .sort((a, b) => (b.ts || 0) - (a.ts || 0))
        .slice(0, MAX_LEDGER_ENTRIES);

      const nextBalance = Math.max(this.state.balance, incoming.balance);
      this.state = {
        version: 1,
        balance: nextBalance,
        totalEarned: Math.max(this.state.totalEarned, incoming.totalEarned, nextBalance),
        totalSpent: Math.max(this.state.totalSpent, incoming.totalSpent),
        freeClaimCount: Math.max(this.state.freeClaimCount, incoming.freeClaimCount),
        claimedOnceIds: [...onceSet].slice(-MAX_ONCE_IDS),
        entitlements: mergedEntitlements,
        ledger: mergedLedger,
      };
    }

    this.saveAndNotify({
      type: "import",
      delta: this.state.balance - prevBalance,
      reason: mode === "replace" ? "覆盖恢复欢乐豆档案" : "合并导入欢乐豆档案",
      gameSlug: "",
    });
    return this.getSnapshot();
  }

  /**
   * Reset local wallet back to starter balance (optional user action).
   */
  reset() {
    const prevBalance = this.state.balance;
    this.state = createInitialState();
    this.saveAndNotify({
      type: "reset",
      delta: this.state.balance - prevBalance,
      reason: "重置本地欢乐豆档案",
      gameSlug: "",
    });
    return this.getSnapshot();
  }
}

export const wallet = new BeansWallet();
