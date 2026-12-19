import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import {
  MAX_GAME_SAVE_BYTES,
  MAX_SLOTS_PER_GAME,
  SAVE_KEY_PREFIX,
  SaveStore,
  decodeSaveCode,
  encodeSaveCode,
  parseAndValidateImport,
} from "../assets/js/save-store.js";
import {
  assembleGameOfflinePackage,
  buildStandalonePlayHtml,
  encodeUtf8,
} from "../assets/js/packager-core.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SDK_CODE = fs.readFileSync(path.join(ROOT, "assets/js/edg-sdk.js"), "utf8");

function createMemoryStorage({ throwOnSet = null } = {}) {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(i) {
      return [...map.keys()][i] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (throwOnSet) throw throwOnSet();
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    _map: map,
  };
}

function bootSdkInVm({ storage, slug = "001-skull-dice", offline = false, seedSave = null } = {}) {
  const listeners = new Map();
  const win = {
    location: {
      search: "",
      pathname: `/games/${slug}/index.html`,
      reload() {},
    },
    localStorage: storage,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    CompressionStream,
    DecompressionStream,
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
    __EDG_GAME_SLUG__: slug,
    __EDG_OFFLINE_BUILD__: offline,
    __EDG_SEED_SAVE__: seedSave,
  };
  win.parent = win;
  win.window = win;

  const ctx = vm.createContext({
    window: win,
    self: win,
    document: { body: null, addEventListener() {} },
    console,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    CompressionStream,
    DecompressionStream,
    btoa: win.btoa,
    atob: win.atob,
  });

  vm.runInContext(SDK_CODE, ctx, { filename: "edg-sdk.js" });
  return { EDG: win.EDG, win };
}

test("SaveStore 槽位读写、patch、删除与跨游戏隔离", () => {
  const storage = createMemoryStorage();
  const store = new SaveStore({ storage, windowRef: null });
  assert.equal(store.isPersistent(), true);

  const r1 = store.setSlot("001-skull-dice", "pools", { ids: ["a", "b"], custom: [] }, {
    schemaVersion: 1,
    label: "塔罗牌池",
    summary: "默认牌池",
  });
  assert.equal(r1.ok, true);
  assert.ok(storage.getItem(`${SAVE_KEY_PREFIX}001-skull-dice`));

  const r2 = store.patchSlot("001-skull-dice", "pools", { custom: [{ name: "我的", ids: ["a", "b"] }] });
  assert.equal(r2.ok, true);
  assert.equal(store.getRecord("001-skull-dice").slots.pools.data.custom.length, 1);
  assert.deepEqual(store.getRecord("001-skull-dice").slots.pools.data.ids, ["a", "b"]);

  store.setSlot("002-other-game", "default", { score: 99 }, { label: "主存档" });
  assert.equal(store.listGames().length, 2);
  assert.equal(store.getStats().totalSlots, 2);

  store.removeSlot("001-skull-dice", "pools");
  assert.equal(store.getRecord("001-skull-dice"), null);
  assert.equal(storage.getItem(`${SAVE_KEY_PREFIX}001-skull-dice`), null);
  assert.equal(store.listGames().length, 1);
});

test("SaveStore 容量拦截、非法槽位与受限存储内存降级", () => {
  const storage = createMemoryStorage();
  const store = new SaveStore({ storage, windowRef: null });

  assert.equal(store.setSlot("001-skull-dice", "bad slot!", { a: 1 }).code, "INVALID_SLOT");
  assert.equal(store.setSlot("001-skull-dice", "default", undefined).code, "INVALID_DATA");

  const circular = {};
  circular.self = circular;
  assert.equal(store.setSlot("001-skull-dice", "default", circular).code, "INVALID_DATA");

  // 16-slot limit
  for (let i = 0; i < MAX_SLOTS_PER_GAME; i += 1) {
    assert.equal(store.setSlot("001-skull-dice", `slot_${i}`, { i }).ok, true);
  }
  assert.equal(store.setSlot("001-skull-dice", "slot_extra", { i: 99 }).code, "INVALID_SLOT");

  // 512 KB quota limit
  const huge = "x".repeat(MAX_GAME_SAVE_BYTES + 1024);
  const quotaRes = store.setSlot("002-big", "default", { blob: huge });
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.code, "QUOTA_EXCEEDED");

  // SecurityError degrades cleanly to memory storage
  const restricted = createMemoryStorage({
    throwOnSet: () => Object.assign(new Error("blocked"), { name: "SecurityError" }),
  });
  const memStore = new SaveStore({ storage: restricted, windowRef: null });
  assert.equal(memStore.isPersistent(), false);
  const memRes = memStore.setSlot("001-skull-dice", "default", { score: 42 });
  assert.equal(memRes.ok, true);
  assert.equal(memRes.persistent, false);
  assert.equal(memStore.getRecord("001-skull-dice").slots.default.data.score, 42);
});

test("单游戏导出导入、压缩存档码往返校验与全站备份合并/覆盖", async () => {
  const storageA = createMemoryStorage();
  const storeA = new SaveStore({ storage: storageA, windowRef: null });
  storeA.setSlot("001-skull-dice", "pools", { ids: ["blood_eye", "first_light"], custom: [] }, {
    label: "塔罗牌池",
    summary: "自定义",
  });
  storeA.setSlot("002-woodfish", "default", { merit: 108 }, { label: "功德" });

  // Single-game Save Code round-trip (with whitespace inserted)
  const gameExport = storeA.buildGameExport("001-skull-dice", {
    title: "怒下头骨",
    entitlements: { gold_dice: { itemId: "gold_dice", itemName: "鎏金骨骰", count: 1, permanent: true, purchasedAt: 1000 } },
  });
  const encoded = await encodeSaveCode(gameExport);
  assert.equal(encoded.ok, true);
  assert.ok(encoded.code.startsWith("EDGZ1:") || encoded.code.startsWith("EDGS1:"));

  const noisyCode = `${encoded.code.slice(0, 12)}\n  ${encoded.code.slice(12)}  `;
  const decoded = await decodeSaveCode(noisyCode);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.data.slug, "001-skull-dice");

  const parsedSingle = await parseAndValidateImport(noisyCode);
  assert.equal(parsedSingle.ok, true);
  assert.equal(parsedSingle.kind, "game-save");

  // Import into storeB with slug mismatch check
  const storageB = createMemoryStorage();
  const storeB = new SaveStore({ storage: storageB, windowRef: null });
  assert.equal(
    storeB.importGameSave(parsedSingle.payload, { expectedSlug: "002-woodfish" }).code,
    "SLUG_MISMATCH"
  );

  let mergedEnts = null;
  const imported = storeB.importGameSave(parsedSingle.payload, {
    expectedSlug: "001-skull-dice",
    onMergeEntitlements: (slug, ents) => {
      mergedEnts = { slug, ents };
    },
  });
  assert.equal(imported.ok, true);
  assert.deepEqual(storeB.getRecord("001-skull-dice").slots.pools.data.ids, ["blood_eye", "first_light"]);
  assert.equal(mergedEnts.ents.gold_dice.permanent, true);

  // Malformed code rejected cleanly
  assert.equal((await parseAndValidateImport("EDGZ1:!!!invalid!!!")).code, "INVALID_FORMAT");

  // Full archive backup export & replace/merge
  const archive = storeA.buildFullArchiveExport({
    walletSnapshot: { balance: 8888 },
    preferences: { theme: "light", muted: true },
  });
  const parsedArchive = await parseAndValidateImport(JSON.stringify(archive));
  assert.equal(parsedArchive.ok, true);
  assert.equal(parsedArchive.kind, "full-archive");
  assert.equal(parsedArchive.preview.gameCount, 2);

  let importedWallet = null;
  let importedPrefs = null;
  const archRes = storeB.importFullArchive(parsedArchive.payload, {
    mode: "replace",
    onImportWallet: (w) => { importedWallet = w; },
    onImportPreferences: (p) => { importedPrefs = p; },
  });
  assert.equal(archRes.ok, true);
  assert.equal(storeB.listGames().length, 2);
  assert.equal(importedWallet.balance, 8888);
  assert.equal(importedPrefs.theme, "light");
});

test("EDG SDK v3 版本迁移、旧键平滑迁移与离线种子防覆盖机制", async () => {
  const storage = createMemoryStorage();
  storage.setItem("skull-dice.pools.v1", JSON.stringify({ ids: ["a", "b"], custom: [{ name: "老预设", ids: ["a", "b"] }] }));

  const { EDG } = bootSdkInVm({ storage, slug: "001-skull-dice" });
  assert.equal(EDG.version, 3);

  // Legacy migration
  const mig = await EDG.save.migrateLegacyKey("skull-dice.pools.v1", "pools", {
    schemaVersion: 1,
    label: "塔罗牌池",
  });
  assert.equal(mig.ok, true);
  assert.equal(mig.migrated, true);

  // Second migration call is a no-op since slot already exists
  const migAgain = await EDG.save.migrateLegacyKey("skull-dice.pools.v1", "pools");
  assert.equal(migAgain.migrated, false);

  // Schema version migration hook on read
  const upgraded = EDG.save.get("pools", {
    schemaVersion: 2,
    migrate: (old, oldVer) => ({ ...old, upgradedFrom: oldVer }),
    fallback: () => ({ ids: [], custom: [] }),
  });
  assert.equal(upgraded.upgradedFrom, 1);
  assert.equal(upgraded.custom[0].name, "老预设");

  // Save code export + import in SDK
  const codeRes = await EDG.save.encodeCode();
  assert.equal(codeRes.ok, true);
  let lastReason = "";
  EDG.save.onChange(({ reason }) => { lastReason = reason; });
  await EDG.save.clear();
  assert.equal(EDG.save.has("pools"), false);
  const imp = await EDG.save.importData(codeRes.code);
  assert.equal(imp.ok, true);
  assert.equal(lastReason, "import");
  assert.equal(EDG.save.get("pools").custom[0].name, "老预设");

  // Offline seed injection: applies once, never overwrites newer progress, respects explicit clear
  const offlineStorage = createMemoryStorage();
  const seed = {
    seedId: "seed_test_1",
    slug: "001-skull-dice",
    slots: {
      pools: { schemaVersion: 1, label: "塔罗牌池", summary: "种子", updatedAt: 1000, data: { v: "from-seed" } },
    },
  };

  const boot1 = bootSdkInVm({ storage: offlineStorage, slug: "001-skull-dice", offline: true, seedSave: seed });
  assert.equal(boot1.EDG.save.get("pools").v, "from-seed");
  await boot1.EDG.save.set("pools", { v: "newer-offline-progress" });

  // Reopen offline HTML: must keep newer progress, NOT reset back to seed
  const boot2 = bootSdkInVm({ storage: offlineStorage, slug: "001-skull-dice", offline: true, seedSave: seed });
  assert.equal(boot2.EDG.save.get("pools").v, "newer-offline-progress");

  // Explicitly clear save -> reopen must stay cleared instead of resurrecting seed
  await boot2.EDG.save.clear();
  const boot3 = bootSdkInVm({ storage: offlineStorage, slug: "001-skull-dice", offline: true, seedSave: seed });
  assert.equal(boot3.EDG.save.has("pools"), false);
});

test("离线打包器可选注入初始存档种子与 ZIP 备份文件，且默认不注入", async () => {
  const game = {
    slug: "099-demo",
    issue: 99,
    title: "测试作品",
    summary: "测试",
    entry: "index.html",
  };
  const fileMap = new Map([
    [
      "games/099-demo/index.html",
      encodeUtf8("<!DOCTYPE html><html><head><title>Demo</title></head><body><h1>Hi</h1></body></html>"),
    ],
  ]);

  const cleanHtml = buildStandalonePlayHtml(game, fileMap);
  assert.equal(cleanHtml.includes("__EDG_SEED_SAVE__"), false);

  const seedSave = {
    seedId: "seed_099",
    slug: "099-demo",
    slots: { default: { schemaVersion: 1, label: "主档", summary: "</script>safe", updatedAt: 1, data: { x: 1 } } },
  };
  const seededHtml = buildStandalonePlayHtml(game, fileMap, { seedSave });
  assert.ok(seededHtml.includes("__EDG_SEED_SAVE__"));
  assert.equal(seededHtml.includes("</script>safe"), false, "应转义 </script> 防止闭合脚本标签");

  const pkgClean = await assembleGameOfflinePackage(game, fileMap);
  const pkgSeeded = await assembleGameOfflinePackage(game, fileMap, {
    seedSave,
    saveBackupJson: JSON.stringify({ app: "EveryDayGame", kind: "game-save", formatVersion: 1, slug: "099-demo", slots: {} }),
  });
  assert.equal(pkgSeeded.fileCount, pkgClean.fileCount + 1);
  assert.ok(pkgSeeded.standaloneHtml.includes("__EDG_SEED_SAVE__"));
});

test("EDG SDK v3 宿主 iframe postMessage 双向通信与失败回滚", async () => {
  const hostStorage = createMemoryStorage();
  const hostStore = new SaveStore({ storage: hostStorage, windowRef: null });
  hostStore.setSlot("001-skull-dice", "pools", { ids: ["init_a"], custom: [] }, { label: "塔罗牌池" });

  let rejectNextSet = false;
  const messageListeners = [];

  const iframeWin = {
    location: { search: "?slug=001-skull-dice", pathname: "/games/001-skull-dice/index.html" },
    localStorage: createMemoryStorage(),
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    CompressionStream,
    DecompressionStream,
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    addEventListener(type, fn) {
      if (type === "message") messageListeners.push(fn);
    },
    removeEventListener() {},
    parent: {
      postMessage(msg) {
        if (msg.type === "EDG_SAVE_SET") {
          const res = rejectNextSet
            ? { ok: false, code: "QUOTA_EXCEEDED" }
            : hostStore.setSlot("001-skull-dice", msg.slot, msg.data, {
                schemaVersion: msg.schemaVersion,
                label: msg.label,
                summary: msg.summary,
              });
          dispatchToIframe({ type: "EDG_SAVE_RESULT", requestId: msg.requestId, ...res });
        } else if (msg.type === "EDG_SAVE_REMOVE") {
          const res = hostStore.removeSlot("001-skull-dice", msg.slot);
          dispatchToIframe({ type: "EDG_SAVE_RESULT", requestId: msg.requestId, ...res });
        } else if (msg.type === "EDG_SAVE_CLEAR") {
          const res = hostStore.clearGame("001-skull-dice");
          dispatchToIframe({ type: "EDG_SAVE_RESULT", requestId: msg.requestId, ...res });
        }
      },
    },
  };
  iframeWin.window = iframeWin;

  function dispatchToIframe(data) {
    queueMicrotask(() => {
      for (const fn of messageListeners) fn({ data });
    });
  }

  const ctx = vm.createContext({
    window: iframeWin,
    self: iframeWin,
    document: { body: null, addEventListener() {} },
    console,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    CompressionStream,
    DecompressionStream,
    btoa: iframeWin.btoa,
    atob: iframeWin.atob,
  });
  vm.runInContext(SDK_CODE, ctx, { filename: "edg-sdk.js" });

  const { EDG } = iframeWin;
  assert.equal(EDG.inHost, true);

  const readyPromise = EDG.save.ready();
  dispatchToIframe({
    type: "EDG_INIT",
    slug: "001-skull-dice",
    theme: "dark",
    muted: false,
    save: {
      persistent: true,
      limitBytes: MAX_GAME_SAVE_BYTES,
      record: hostStore.getRecordEnvelope("001-skull-dice"),
    },
  });
  const snap = await readyPromise;
  assert.equal(snap.slots.length, 1);
  assert.deepEqual([...EDG.save.get("pools").ids], ["init_a"]);

  const setOk = await EDG.save.set("pools", { ids: ["next_b"], custom: [] }, { label: "塔罗牌池" });
  assert.equal(setOk.ok, true);
  assert.deepEqual(hostStore.getRecord("001-skull-dice").slots.pools.data.ids, ["next_b"]);

  // Simulate host rejection -> optimistic cache must roll back
  rejectNextSet = true;
  const setFail = await EDG.save.set("pools", { ids: ["should_rollback"], custom: [] });
  assert.equal(setFail.ok, false);
  assert.equal(setFail.code, "QUOTA_EXCEEDED");
  assert.deepEqual([...EDG.save.get("pools").ids], ["next_b"]);
  rejectNextSet = false;

  // Host external import update pushes EDG_SAVE_UPDATE -> fires onChange inside iframe
  const events = [];
  EDG.save.onChange((e) => events.push(e.reason));
  hostStore.setSlot("001-skull-dice", "pools", { ids: ["from_import"], custom: [] });
  dispatchToIframe({
    type: "EDG_SAVE_UPDATE",
    reason: "import",
    record: hostStore.getRecordEnvelope("001-skull-dice"),
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(events.includes("import"));
  assert.deepEqual([...EDG.save.get("pools").ids], ["from_import"]);
});
