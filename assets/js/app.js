/**
 * EveryDayGame — Main Application Orchestrator
 * Coordinates the 3D spatial archive, floating frosted-glass HUD, bottom scrubber,
 * playable frosted-glass stage overlay, inspiration lightbox, and deep-link routing.
 */

import { ArchiveScene } from "./archive-scene.js";
import { GameStage } from "./stage.js";
import { getMuted, getTheme, setMuted, setTheme } from "./store.js";
import {
  CURRENCY_NAME,
  CURRENCY_UNIT,
  FREE_BEAN_PACKS,
  formatBeans,
  playBeanSound,
  wallet,
} from "./wallet.js";
import {
  MAX_GAME_SAVE_BYTES,
  encodeSaveCode,
  extractSlotMetaList,
  formatSaveBytes,
  parseAndValidateImport,
  saveStore,
} from "./save-store.js";
import {
  downloadGameStandaloneHtml,
  downloadGameZip,
  getGamePackageSummary,
} from "./exporter.js";
import {
  buildGameUrl,
  escapeHtml,
  formatDateMonth,
  formatIssue,
  formatSlotCode,
  getFocusSectionFromLocation,
  getGameSlugFromLocation,
  isEditableElement,
  resolveGameAsset,
} from "./utils.js";

const MIN_ARCHIVE_SLOTS = 12;
const MIN_TRAILING_OPEN_SLOTS = 3;

const state = {
  games: [],
  items: [],
  activeIndex: 0,
  viewMode: "3d", // "3d" | "grid"
  theme: getTheme(),
  muted: getMuted(),
  currentGame: null,
  inspectorOpen: window.innerWidth >= 1024,
  lightbox: {
    open: false,
    items: [],
    index: 0,
  },
  walletModalOpen: false,
  walletResetArmed: false,
  pendingIap: null,
  downloadModal: {
    open: false,
    game: null,
    busy: false,
  },
  saveModal: {
    open: false,
    tab: "all", // "game" | "all"
    clearArmed: false,
    deleteArmedSlug: "",
    pendingImport: null, // { parsed, sourceTab }
    fileTargetTab: "all",
  },
};

const els = {
  canvas: document.getElementById("archive-canvas"),
  webglFallback: document.getElementById("webgl-fallback"),
  brandHomeLink: document.getElementById("brand-home-link"),
  btnMode3d: document.getElementById("btn-mode-3d"),
  btnModeGrid: document.getElementById("btn-mode-grid"),
  themeToggles: document.querySelectorAll(".js-theme-toggle"),
  walletTriggers: document.querySelectorAll(".js-wallet-trigger"),
  walletBalances: document.querySelectorAll(".js-wallet-balance"),
  saveTriggers: document.querySelectorAll(".js-save-trigger"),

  archiveHud: document.getElementById("archive-hud"),
  hudContent: document.getElementById("hud-content"),

  viewGrid: document.getElementById("view-grid"),
  gridSubtitle: document.getElementById("grid-subtitle"),
  gridCards: document.getElementById("grid-cards"),

  btnScrubberPrev: document.getElementById("btn-scrubber-prev"),
  btnScrubberNext: document.getElementById("btn-scrubber-next"),
  scrubberTicks: document.getElementById("scrubber-ticks"),
  scrubberCounter: document.getElementById("scrubber-counter"),

  viewStage: document.getElementById("view-stage"),
  btnStageBack: document.getElementById("btn-stage-back"),
  stageIssue: document.getElementById("stage-issue"),
  stageTitle: document.getElementById("stage-title"),
  btnStageRestart: document.getElementById("btn-stage-restart"),
  btnStageMute: document.getElementById("btn-stage-mute"),
  iconVolOn: document.getElementById("icon-vol-on"),
  iconVolOff: document.getElementById("icon-vol-off"),
  labelStageMute: document.getElementById("label-stage-mute"),
  btnStageNewtab: document.getElementById("btn-stage-newtab"),
  btnStageDownload: document.getElementById("btn-stage-download"),
  btnStageFullscreen: document.getElementById("btn-stage-fullscreen"),
  iconFsEnter: document.getElementById("icon-fs-enter"),
  iconFsExit: document.getElementById("icon-fs-exit"),
  labelStageFullscreen: document.getElementById("label-stage-fullscreen"),
  btnStageInspector: document.getElementById("btn-stage-inspector"),
  stageBody: document.getElementById("stage-body"),
  stageShell: document.getElementById("stage-shell"),
  stageViewport: document.getElementById("stage-viewport"),
  stageIframe: document.getElementById("stage-iframe"),
  stageLoading: document.getElementById("stage-loading"),
  stageInspector: document.getElementById("stage-inspector"),

  lightbox: document.getElementById("lightbox"),
  lightboxCounter: document.getElementById("lightbox-counter"),
  lightboxClose: document.getElementById("lightbox-close"),
  lightboxPrev: document.getElementById("lightbox-prev"),
  lightboxNext: document.getElementById("lightbox-next"),
  lightboxImg: document.getElementById("lightbox-img"),
  lightboxCaption: document.getElementById("lightbox-caption"),

  walletModal: document.getElementById("wallet-modal"),
  btnWalletClose: document.getElementById("btn-wallet-close"),
  walletShortageBanner: document.getElementById("wallet-shortage-banner"),
  walletModalBalance: document.getElementById("wallet-modal-balance"),
  walletStatEarned: document.getElementById("wallet-stat-earned"),
  walletStatSpent: document.getElementById("wallet-stat-spent"),
  walletStatClaims: document.getElementById("wallet-stat-claims"),
  btnWalletQuickClaim: document.getElementById("btn-wallet-quick-claim"),
  walletPacksGrid: document.getElementById("wallet-packs-grid"),
  walletLedgerList: document.getElementById("wallet-ledger-list"),
  btnWalletReset: document.getElementById("btn-wallet-reset"),

  iapModal: document.getElementById("iap-modal"),
  btnIapClose: document.getElementById("btn-iap-close"),
  iapEyebrow: document.getElementById("iap-eyebrow"),
  iapItemName: document.getElementById("iap-item-name"),
  iapGameBadge: document.getElementById("iap-game-badge"),
  iapKindBadge: document.getElementById("iap-kind-badge"),
  iapItemDesc: document.getElementById("iap-item-desc"),
  iapPrice: document.getElementById("iap-price"),
  iapBalance: document.getElementById("iap-balance"),
  iapAfterLabel: document.getElementById("iap-after-label"),
  iapAfterValue: document.getElementById("iap-after-value"),
  iapShortageNote: document.getElementById("iap-shortage-note"),
  btnIapCancel: document.getElementById("btn-iap-cancel"),
  btnIapOpenShop: document.getElementById("btn-iap-open-shop"),
  btnIapConfirm: document.getElementById("btn-iap-confirm"),

  downloadModal: document.getElementById("download-modal"),
  btnDownloadClose: document.getElementById("btn-download-close"),
  downloadModalTitle: document.getElementById("download-modal-title"),
  downloadMetaFiles: document.getElementById("download-meta-files"),
  downloadMetaSize: document.getElementById("download-meta-size"),
  downloadProgress: document.getElementById("download-progress"),
  downloadProgressText: document.getElementById("download-progress-text"),
  downloadSeedWrap: document.getElementById("download-seed-wrap"),
  chkDownloadIncludeSave: document.getElementById("chk-download-include-save"),
  downloadSeedSummary: document.getElementById("download-seed-summary"),
  downloadZipSize: document.getElementById("download-zip-size"),
  downloadHtmlSize: document.getElementById("download-html-size"),
  downloadFolderName: document.getElementById("download-folder-name"),
  btnDownloadZip: document.getElementById("btn-download-zip"),
  btnDownloadHtml: document.getElementById("btn-download-html"),

  saveModal: document.getElementById("save-modal"),
  btnSaveClose: document.getElementById("btn-save-close"),
  saveTabs: document.getElementById("save-tabs"),
  btnSaveTabGame: document.getElementById("btn-save-tab-game"),
  btnSaveTabAll: document.getElementById("btn-save-tab-all"),
  saveWarningBanner: document.getElementById("save-warning-banner"),
  saveImportPreview: document.getElementById("save-import-preview"),
  saveImportTitle: document.getElementById("save-import-title"),
  saveImportDesc: document.getElementById("save-import-desc"),
  saveImportModeMerge: document.getElementById("save-import-mode-merge"),
  saveImportModeReplace: document.getElementById("save-import-mode-replace"),
  saveImportReloadWrap: document.getElementById("save-import-reload-wrap"),
  chkSaveImportReload: document.getElementById("chk-save-import-reload"),
  btnSaveImportCancel: document.getElementById("btn-save-import-cancel"),
  btnSaveImportConfirm: document.getElementById("btn-save-import-confirm"),
  savePanelGame: document.getElementById("save-panel-game"),
  saveGameName: document.getElementById("save-game-name"),
  saveGameMeta: document.getElementById("save-game-meta"),
  saveGameSlotsList: document.getElementById("save-game-slots-list"),
  btnSaveGameExport: document.getElementById("btn-save-game-export"),
  btnSaveGameCopyCode: document.getElementById("btn-save-game-copy-code"),
  btnSaveGameImportFile: document.getElementById("btn-save-game-import-file"),
  btnSaveGameClear: document.getElementById("btn-save-game-clear"),
  saveCodeTextarea: document.getElementById("save-code-textarea"),
  btnSaveCodeImport: document.getElementById("btn-save-code-import"),
  savePanelAll: document.getElementById("save-panel-all"),
  saveStatGames: document.getElementById("save-stat-games"),
  saveStatSlots: document.getElementById("save-stat-slots"),
  saveStatBytes: document.getElementById("save-stat-bytes"),
  saveStatBeans: document.getElementById("save-stat-beans"),
  btnSaveAllExport: document.getElementById("btn-save-all-export"),
  btnSaveAllImportFile: document.getElementById("btn-save-all-import-file"),
  saveAllGamesList: document.getElementById("save-all-games-list"),
  saveFileInput: document.getElementById("save-file-input"),

  toast: document.getElementById("toast"),
};

let archiveScene = null;
let stage = null;
let toastTimer = null;
let hudPulseTimer = null;
let stageHideTimer = null;
let gridHideTimer = null;
let walletHideTimer = null;
let walletBumpTimer = null;
let walletResetTimer = null;
let iapHideTimer = null;
let downloadHideTimer = null;
let saveHideTimer = null;
let saveClearTimer = null;
let saveDeleteTimer = null;

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove("is-visible");
  }, 2400);
}

function buildArchiveItems(games) {
  const items = [];

  games.forEach((game, idx) => {
    const issueNum = Number(game.issue) || idx + 1;
    items.push({
      kind: "game",
      slotIndex: idx,
      displayCode: formatIssue(issueNum),
      tabCode: String(issueNum).padStart(3, "0"),
      game,
    });
  });

  const openCount =
    games.length === 0
      ? MIN_ARCHIVE_SLOTS
      : Math.max(MIN_TRAILING_OPEN_SLOTS, MIN_ARCHIVE_SLOTS - games.length);

  const maxIssue = games.reduce((max, g) => Math.max(max, Number(g.issue) || 0), 0);
  const startOpenNumber = games.length === 0 ? 1 : maxIssue + 1;

  for (let i = 0; i < openCount; i += 1) {
    const slotNumber = startOpenNumber + i;
    items.push({
      kind: "open",
      slotIndex: items.length,
      slotNumber,
      displayCode: formatSlotCode(slotNumber),
      tabCode: String(slotNumber).padStart(3, "0"),
      isFirstOpen: slotNumber === 1,
    });
  }

  return items;
}

/* ==========================================================================
   Theme & Audio UI Sync
   ========================================================================== */
function applyTheme(nextTheme) {
  state.theme = setTheme(nextTheme);
  archiveScene?.setTheme(state.theme);
  stage?.setTheme(state.theme);
}

function syncMuteUI() {
  els.btnStageMute.setAttribute("aria-pressed", String(state.muted));
  els.iconVolOn.hidden = state.muted;
  els.iconVolOff.hidden = !state.muted;
  els.labelStageMute.textContent = state.muted ? "已静音" : "静音";
}

function syncFullscreenUI(isFs) {
  els.iconFsEnter.hidden = isFs;
  els.iconFsExit.hidden = !isFs;
  els.labelStageFullscreen.textContent = isFs ? "退出全屏" : "全屏";
}

function syncInspectorUI() {
  els.stageBody.classList.toggle("is-inspector-hidden", !state.inspectorOpen);
  els.btnStageInspector.setAttribute("aria-pressed", String(state.inspectorOpen));
}

/* ==========================================================================
   Happy Beans (欢乐豆) Local Wallet, Free Supply Modal & Game IAP Checkout
   ========================================================================== */
function formatLedgerTime(ts) {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (sameDay) return `今天 ${hh}:${mm}`;
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${mo}-${dd} ${hh}:${mm}`;
}

function getGameTitleBySlug(slug) {
  if (!slug) return "";
  const found = state.games.find((g) => g.slug === slug);
  return found ? `${formatIssue(found.issue)} ${found.title}` : slug;
}

function spawnBeanFloat(text, anchorEl, clientX, clientY) {
  const tag = document.createElement("span");
  tag.className = "bean-float-tag";
  tag.textContent = text;

  let x = clientX;
  let y = clientY;
  if ((!x && !y) && anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    x = rect.left + rect.width / 2;
    y = rect.top + 8;
  }
  tag.style.left = `${x || window.innerWidth / 2}px`;
  tag.style.top = `${y || window.innerHeight / 2}px`;
  document.body.appendChild(tag);
  setTimeout(() => tag.remove(), 820);
}

function renderWalletPacks() {
  els.walletPacksGrid.innerHTML = FREE_BEAN_PACKS.map(
    (pack) => `
      <button
        class="wallet-pack-card"
        type="button"
        data-wallet-pack="${escapeHtml(pack.id)}"
        aria-label="免费领取 ${escapeHtml(pack.title)}，获得 ${formatBeans(pack.amount)} 欢乐豆"
      >
        <div class="wallet-pack-top">
          <span class="wallet-pack-badge">${escapeHtml(pack.badge)}</span>
          <span class="wallet-pack-price">${escapeHtml(pack.priceLabel)} 免费领</span>
        </div>
        <div class="wallet-pack-amount">+${formatBeans(pack.amount)}<small>${CURRENCY_UNIT}</small></div>
        <div class="wallet-pack-meta">
          <span class="wallet-pack-title">${escapeHtml(pack.title)}</span>
          <span class="wallet-pack-tagline">${escapeHtml(pack.tagline)}</span>
        </div>
      </button>
    `
  ).join("");
}

function renderWalletLedger(ledger) {
  if (!Array.isArray(ledger) || ledger.length === 0) {
    els.walletLedgerList.innerHTML = `<div class="wallet-ledger-empty">暂无欢乐豆收支记录</div>`;
    return;
  }

  els.walletLedgerList.innerHTML = ledger
    .slice(0, 20)
    .map((entry) => {
      const isSpend = entry.type === "spend";
      const sign = isSpend ? "-" : "+";
      const gameLabel = entry.gameSlug ? getGameTitleBySlug(entry.gameSlug) : "主站补给";
      const sub = `${gameLabel} · ${formatLedgerTime(entry.ts)} · 余额 ${formatBeans(
        entry.balanceAfter
      )}`;
      return `
        <div class="wallet-ledger-item">
          <div class="wallet-ledger-left">
            <span class="wallet-ledger-reason">${escapeHtml(entry.reason)}</span>
            <span class="wallet-ledger-sub">${escapeHtml(sub)}</span>
          </div>
          <span class="wallet-ledger-delta ${isSpend ? "is-minus" : "is-plus"}">
            ${sign}${formatBeans(entry.amount)}
          </span>
        </div>
      `;
    })
    .join("");
}

function syncWalletUI({ animate = false } = {}) {
  const snap = wallet.getSnapshot();
  const formatted = formatBeans(snap.balance);

  els.walletBalances.forEach((el) => {
    el.textContent = formatted;
  });

  if (els.walletModalBalance) {
    els.walletModalBalance.textContent = formatted;
    els.walletStatEarned.textContent = formatBeans(snap.totalEarned);
    els.walletStatSpent.textContent = formatBeans(snap.totalSpent);
    els.walletStatClaims.textContent = formatBeans(snap.freeClaimCount);
    renderWalletLedger(snap.ledger);
  }

  if (animate) {
    clearTimeout(walletBumpTimer);
    els.walletTriggers.forEach((btn) => btn.classList.add("is-bumped"));
    els.walletModalBalance?.classList.add("is-popping");
    walletBumpTimer = setTimeout(() => {
      els.walletTriggers.forEach((btn) => btn.classList.remove("is-bumped"));
      els.walletModalBalance?.classList.remove("is-popping");
    }, 320);
  }

  if (state.pendingIap) {
    renderIapCheckoutContent();
  }
}

function resetWalletResetGuard() {
  state.walletResetArmed = false;
  clearTimeout(walletResetTimer);
  els.btnWalletReset.textContent = "重置为初始 1,000 豆";
  els.btnWalletReset.classList.remove("is-confirming");
}

function openWalletModal({ shortage = 0, reason = "" } = {}) {
  clearTimeout(walletHideTimer);
  resetWalletResetGuard();
  syncWalletUI({ animate: false });

  if (shortage > 0) {
    const label = reason ? `「${reason}」还差` : "本次内购还差";
    els.walletShortageBanner.textContent = `${label} ${formatBeans(
      shortage
    )} 欢乐豆 — 点击下方任意档位即可 ¥0 免费补齐！`;
    els.walletShortageBanner.hidden = false;
  } else {
    els.walletShortageBanner.hidden = true;
  }

  state.walletModalOpen = true;
  els.walletModal.hidden = false;
  requestAnimationFrame(() => {
    els.walletModal.classList.add("is-visible");
  });
}

function closeWalletModal() {
  if (!state.walletModalOpen && els.walletModal.hidden) return;
  state.walletModalOpen = false;
  resetWalletResetGuard();
  els.walletModal.classList.remove("is-visible");

  clearTimeout(walletHideTimer);
  walletHideTimer = setTimeout(() => {
    if (!state.walletModalOpen) {
      els.walletModal.hidden = true;
    }
  }, 260);
}

function handleFreeClaim(amount, reason, packId, anchorEl, event) {
  const res = wallet.claimFree(amount, { reason, packId });
  if (!res.ok) {
    playBeanSound("deny", state.muted);
    if (res.code === "BALANCE_CAP_REACHED") {
      showToast("欢乐豆已达本地上限（999,999,999），先花一点吧！");
    }
    return;
  }
  playBeanSound("gain", state.muted);
  spawnBeanFloat(
    `+${formatBeans(res.amount)} 豆`,
    anchorEl,
    event?.clientX || 0,
    event?.clientY || 0
  );
  if (els.walletShortageBanner && !els.walletShortageBanner.hidden) {
    els.walletShortageBanner.hidden = true;
  }
  showToast(`公益免单 ¥0.00 · 到账 +${formatBeans(res.amount)} 欢乐豆`);
}

function renderIapCheckoutContent() {
  const pending = state.pendingIap;
  if (!pending) return;

  const { item, game } = pending;
  const price = Math.max(0, Math.floor(Number(item.price) || 0));
  const balance = wallet.getBalance();
  const shortage = Math.max(0, price - balance);
  const consumable = item.consumable !== false;

  els.iapEyebrow.textContent = "IN-GAME PURCHASE · 游戏内购";
  els.iapItemName.textContent = item.itemName || item.itemId || "游戏内购商品";
  els.iapGameBadge.textContent = game
    ? `${formatIssue(game.issue)} ${game.title}`
    : "当前作品";
  els.iapKindBadge.textContent = consumable ? "消耗道具" : "永久解锁";

  if (item.description) {
    els.iapItemDesc.textContent = item.description;
    els.iapItemDesc.hidden = false;
  } else {
    els.iapItemDesc.hidden = true;
  }

  els.iapPrice.textContent = `${formatBeans(price)} 欢乐豆`;
  els.iapBalance.textContent = `${formatBeans(balance)} 欢乐豆`;

  if (shortage > 0) {
    const autoClaim = Math.max(1000, Math.ceil(shortage / 500) * 500);
    els.iapAfterLabel.textContent = "当前差额";
    els.iapAfterValue.textContent = `还差 ${formatBeans(shortage)} 欢乐豆`;
    els.iapAfterValue.classList.add("is-accent");
    els.iapShortageNote.hidden = false;
    els.btnIapOpenShop.hidden = false;
    els.btnIapConfirm.textContent = `免费领 +${formatBeans(autoClaim)} 豆并购买`;
  } else {
    els.iapAfterLabel.textContent = "支付后剩余";
    els.iapAfterValue.textContent = `${formatBeans(balance - price)} 欢乐豆`;
    els.iapAfterValue.classList.remove("is-accent");
    els.iapShortageNote.hidden = true;
    els.btnIapOpenShop.hidden = true;
    els.btnIapConfirm.textContent = `确认支付 ${formatBeans(price)} 豆`;
  }
}

function closeIapModal(resultPayload) {
  const pending = state.pendingIap;
  if (!pending) return;
  state.pendingIap = null;

  els.iapModal.classList.remove("is-visible");
  clearTimeout(iapHideTimer);
  iapHideTimer = setTimeout(() => {
    if (!state.pendingIap) {
      els.iapModal.hidden = true;
    }
  }, 240);

  pending.resolve(resultPayload);
}

function openIapCheckout(item, game) {
  if (state.pendingIap) {
    closeIapModal({
      ok: false,
      code: "SUPERSEDED",
      balance: wallet.getBalance(),
      itemId: state.pendingIap.item.itemId || "",
      entitlements: wallet.getGameEntitlements(state.pendingIap.game?.slug || ""),
    });
  }

  clearTimeout(iapHideTimer);
  return new Promise((resolve) => {
    state.pendingIap = { item, game, resolve };
    renderIapCheckoutContent();
    els.iapModal.hidden = false;
    requestAnimationFrame(() => {
      els.iapModal.classList.add("is-visible");
    });
  });
}

function confirmPendingIap(event) {
  const pending = state.pendingIap;
  if (!pending) return;

  const { item, game } = pending;
  const price = Math.max(0, Math.floor(Number(item.price) || 0));
  const itemName = item.itemName || item.itemId || "游戏内购商品";
  const consumable = item.consumable !== false;
  const shortage = Math.max(0, price - wallet.getBalance());

  let autoClaimed = 0;
  if (shortage > 0) {
    autoClaimed = Math.max(1000, Math.ceil(shortage / 500) * 500);
    const claimRes = wallet.claimFree(autoClaimed, {
      reason: "内购一键补豆（¥0）",
      packId: "iap_auto_topup",
    });
    if (!claimRes.ok) {
      playBeanSound("deny", state.muted);
      showToast("欢乐豆补领失败，请前往补给中心查看");
      return;
    }
  }

  const spendRes = wallet.spend(price, {
    reason: `购买「${itemName}」`,
    gameSlug: game?.slug || "",
    itemId: item.itemId || "",
    itemName,
    consumable,
  });

  if (!spendRes.ok) {
    playBeanSound("deny", state.muted);
    renderIapCheckoutContent();
    return;
  }

  playBeanSound(autoClaimed > 0 ? "gain" : "spend", state.muted);
  if (autoClaimed > 0) {
    spawnBeanFloat(
      `+${formatBeans(autoClaimed)} 豆`,
      els.btnIapConfirm,
      event?.clientX || 0,
      event?.clientY || 0
    );
    showToast(`免费补豆 +${formatBeans(autoClaimed)}，已购买「${itemName}」`);
  } else {
    showToast(`已购买「${itemName}」（-${formatBeans(price)} 欢乐豆）`);
  }

  closeIapModal(spendRes);
}

async function handleStageWalletRequest(type, msg, game) {
  const slug = game?.slug || "";

  if (type === "EDG_WALLET_QUERY") {
    return {
      ok: true,
      balance: wallet.getBalance(),
      entitlements: wallet.getGameEntitlements(slug),
    };
  }

  if (type === "EDG_WALLET_OPEN_SHOP") {
    openWalletModal({
      shortage: Number(msg.shortage) || 0,
      reason: msg.reason || "",
    });
    return { ok: true, balance: wallet.getBalance() };
  }

  if (type === "EDG_WALLET_CLAIM_FREE") {
    const res = wallet.claimFree(msg.amount || 1000, {
      reason: msg.reason || "游戏内免费领豆",
    });
    if (res.ok) {
      playBeanSound("gain", state.muted);
      showToast(`免费到账 +${formatBeans(res.amount)} 欢乐豆`);
    }
    return { ...res, entitlements: wallet.getGameEntitlements(slug) };
  }

  if (type === "EDG_WALLET_EARN") {
    const res = wallet.earn(msg.amount, {
      reason: msg.reason || "游戏奖励",
      gameSlug: slug,
      onceId: msg.onceId || "",
    });
    if (res.ok) {
      playBeanSound("gain", state.muted);
      if (!msg.silent) {
        showToast(`+${formatBeans(res.amount)} 欢乐豆 · ${msg.reason || "游戏奖励"}`);
      }
    }
    return { ...res, entitlements: wallet.getGameEntitlements(slug) };
  }

  if (type === "EDG_WALLET_SPEND") {
    const res = wallet.spend(msg.amount, {
      reason: msg.reason || "游戏消费",
      gameSlug: slug,
      itemId: msg.itemId || "",
      itemName: msg.itemName || msg.reason || "游戏消费",
      consumable: msg.consumable !== false,
    });
    if (res.ok) {
      if (!res.alreadyOwned && !msg.silent) {
        playBeanSound("spend", state.muted);
      }
    } else if (res.code === "INSUFFICIENT_BALANCE") {
      playBeanSound("deny", state.muted);
      if (msg.openTopupOnShortage) {
        openWalletModal({
          shortage: res.shortage,
          reason: msg.reason || "",
        });
      }
    }
    return res;
  }

  if (type === "EDG_IAP_PURCHASE") {
    const consumable = msg.consumable !== false;
    const itemId = msg.itemId || "";
    if (!consumable && itemId && wallet.hasItem(slug, itemId)) {
      return {
        ok: true,
        alreadyOwned: true,
        charged: 0,
        balance: wallet.getBalance(),
        itemId,
        entitlements: wallet.getGameEntitlements(slug),
      };
    }

    if (msg.confirm === false) {
      const res = wallet.spend(msg.price, {
        reason: `购买「${msg.itemName || itemId || "内购道具"}」`,
        gameSlug: slug,
        itemId,
        itemName: msg.itemName || itemId || "内购道具",
        consumable,
      });
      playBeanSound(res.ok ? "spend" : "deny", state.muted);
      return res;
    }

    return openIapCheckout(msg, game);
  }

  return { ok: false, code: "UNKNOWN_REQUEST", balance: wallet.getBalance() };
}

/* ==========================================================================
   Unified Local Save Manager & Stage Save Bridge (EDG SDK v3)
   ========================================================================== */
function triggerJsonDownload(obj, fileName) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], {
    type: "application/json;charset=utf-8",
  });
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
  }, 3500);
}

function getDateStamp() {
  return new Date().toISOString().slice(0, 10).replace(/-/g, "");
}

function resolveSlotDisplayLabel(game, slotMeta) {
  const metaDeclared = game?.save?.slots?.[slotMeta.slot];
  if (slotMeta.label && slotMeta.label !== slotMeta.slot) return slotMeta.label;
  if (metaDeclared) return metaDeclared;
  return slotMeta.label || (slotMeta.slot === "default" ? "主存档" : slotMeta.slot);
}

function resetSaveClearGuard() {
  state.saveModal.clearArmed = false;
  clearTimeout(saveClearTimer);
  if (els.btnSaveGameClear) {
    els.btnSaveGameClear.textContent = "清空本游戏存档";
    els.btnSaveGameClear.classList.remove("is-confirming");
  }
}

function clearPendingImport() {
  state.saveModal.pendingImport = null;
  if (els.saveImportPreview) {
    els.saveImportPreview.hidden = true;
  }
}

function renderSaveModal() {
  const hasActiveGame = Boolean(state.currentGame);
  if (!hasActiveGame && state.saveModal.tab === "game") {
    state.saveModal.tab = "all";
  }

  els.btnSaveTabGame.hidden = !hasActiveGame;
  els.saveTabs.hidden = !hasActiveGame;

  const isGameTab = state.saveModal.tab === "game" && hasActiveGame;
  els.btnSaveTabGame.classList.toggle("is-active", isGameTab);
  els.btnSaveTabGame.setAttribute("aria-selected", String(isGameTab));
  els.btnSaveTabAll.classList.toggle("is-active", !isGameTab);
  els.btnSaveTabAll.setAttribute("aria-selected", String(!isGameTab));

  els.savePanelGame.hidden = !isGameTab;
  els.savePanelAll.hidden = isGameTab;
  els.saveWarningBanner.hidden = saveStore.isPersistent();

  // Render Current Game panel
  if (hasActiveGame) {
    const game = state.currentGame;
    const record = saveStore.getRecordEnvelope(game.slug);
    const slots = extractSlotMetaList(record);
    const bytes = saveStore.getRecordBytes(game.slug);
    const entCount = Object.keys(wallet.getGameEntitlements(game.slug)).length;

    els.saveGameName.textContent = `${formatIssue(game.issue)} ${game.title}`;
    els.saveGameMeta.textContent = `${slots.length} 个槽位 · ${formatSaveBytes(bytes)} / ${formatSaveBytes(
      MAX_GAME_SAVE_BYTES
    )}${entCount > 0 ? ` · ${entCount} 项已购解锁` : ""}`;

    els.btnSaveGameClear.disabled = slots.length === 0;

    if (slots.length === 0) {
      els.saveGameSlotsList.innerHTML = `<div class="wallet-ledger-empty">当前作品暂无本地存档记录（游玩或保存预设后会自动显示）</div>`;
    } else {
      els.saveGameSlotsList.innerHTML = slots
        .map((m) => {
          const title = resolveSlotDisplayLabel(game, m);
          const sub = `${m.summary || "已保存数据"} · ${formatLedgerTime(m.updatedAt)} · ${formatSaveBytes(
            m.bytes
          )}`;
          return `
            <div class="save-item">
              <div class="save-item-main">
                <span class="save-item-title">
                  <span>${escapeHtml(title)}</span>
                  <span class="save-item-key">${escapeHtml(m.slot)}</span>
                </span>
                <span class="save-item-sub">${escapeHtml(sub)}</span>
              </div>
              <div class="save-item-actions">
                <button class="save-mini-btn" type="button" data-save-del-slot="${escapeHtml(m.slot)}">删除</button>
              </div>
            </div>
          `;
        })
        .join("");
    }
  }

  // Render Full-Site Archive panel
  const stats = saveStore.getStats();
  const savedGames = saveStore.listGames();
  els.saveStatGames.textContent = String(stats.gameCount);
  els.saveStatSlots.textContent = String(stats.totalSlots);
  els.saveStatBytes.textContent = formatSaveBytes(stats.totalBytes);
  els.saveStatBeans.textContent = formatBeans(wallet.getBalance());

  if (savedGames.length === 0) {
    els.saveAllGamesList.innerHTML = `<div class="wallet-ledger-empty">暂无作品存档记录；导出全站备份仍会保存你的欢乐豆与主题偏好</div>`;
  } else {
    els.saveAllGamesList.innerHTML = savedGames
      .map((entry) => {
        const game = state.games.find((g) => g.slug === entry.slug);
        const heading = game ? `${formatIssue(game.issue)} ${game.title}` : entry.slug;
        const slotNames = entry.slots
          .slice(0, 3)
          .map((s) => resolveSlotDisplayLabel(game, s))
          .join("、");
        const armed = state.saveModal.deleteArmedSlug === entry.slug;
        const sub = `${entry.slotCount} 个槽位（${slotNames}${
          entry.slotCount > 3 ? " 等" : ""
        }） · ${formatLedgerTime(entry.updatedAt)} · ${formatSaveBytes(entry.bytes)}`;
        return `
          <div class="save-item">
            <div class="save-item-main">
              <span class="save-item-title">${escapeHtml(heading)}</span>
              <span class="save-item-sub">${escapeHtml(sub)}</span>
            </div>
            <div class="save-item-actions">
              <button class="save-mini-btn" type="button" data-save-export-slug="${escapeHtml(
                entry.slug
              )}">导出</button>
              <button class="save-mini-btn ${armed ? "is-confirming" : ""}" type="button" data-save-del-slug="${escapeHtml(
                entry.slug
              )}">${armed ? "确认删除" : "删除"}</button>
            </div>
          </div>
        `;
      })
      .join("");
  }
}

function openSaveModal({ tab = "all" } = {}) {
  clearTimeout(saveHideTimer);
  resetSaveClearGuard();
  clearPendingImport();
  state.saveModal.deleteArmedSlug = "";
  state.saveModal.tab = tab === "game" && state.currentGame ? "game" : "all";
  state.saveModal.open = true;
  renderSaveModal();

  els.saveModal.hidden = false;
  requestAnimationFrame(() => {
    els.saveModal.classList.add("is-visible");
  });
}

function closeSaveModal() {
  if (!state.saveModal.open && els.saveModal.hidden) return;
  state.saveModal.open = false;
  resetSaveClearGuard();
  clearPendingImport();
  state.saveModal.deleteArmedSlug = "";
  els.saveModal.classList.remove("is-visible");
  clearTimeout(saveHideTimer);
  saveHideTimer = setTimeout(() => {
    if (!state.saveModal.open) {
      els.saveModal.hidden = true;
    }
  }, 240);
}

async function prepareSaveImport(rawText, sourceTab) {
  const parsed = await parseAndValidateImport(rawText);
  if (!parsed.ok) {
    showToast(parsed.message || "无法解析存档内容");
    return;
  }

  if (sourceTab === "game" && state.currentGame) {
    if (parsed.kind !== "game-save") {
      showToast("此处为单游戏导入，全站备份请切到「全站总档案」导入");
      return;
    }
    if (parsed.payload.slug !== state.currentGame.slug) {
      showToast(
        `存档属于「${parsed.preview.title || parsed.payload.slug}」，与当前游戏不匹配`
      );
      return;
    }
  }

  state.saveModal.pendingImport = { parsed, sourceTab };

  const affectsActive = Boolean(
    state.currentGame &&
      ((parsed.kind === "game-save" && parsed.payload.slug === state.currentGame.slug) ||
        parsed.kind === "full-archive")
  );

  if (parsed.kind === "game-save") {
    const p = parsed.preview;
    const gameLabel = getGameTitleBySlug(p.slug) || p.title || p.slug;
    els.saveImportTitle.textContent = `单游戏存档 · ${gameLabel}`;
    els.saveImportDesc.textContent = `包含 ${p.slotCount} 个存档槽位${
      p.entitlementCount > 0 ? `、${p.entitlementCount} 项已购解锁` : ""
    }${p.exportedAt ? ` · 导出于 ${p.exportedAt.slice(0, 16).replace("T", " ")}` : ""}`;
    els.saveImportModeReplace.checked = true;
  } else {
    const p = parsed.preview;
    els.saveImportTitle.textContent = "全站总档案备份";
    els.saveImportDesc.textContent = `包含 ${p.gameCount} 款作品存档${
      p.hasWallet ? `、欢乐豆 ${formatBeans(p.walletBalance)}` : ""
    }${p.exportedAt ? ` · 导出于 ${p.exportedAt.slice(0, 16).replace("T", " ")}` : ""}`;
    els.saveImportModeMerge.checked = true;
  }

  els.saveImportReloadWrap.hidden = !(affectsActive && saveStore.isPersistent());
  els.chkSaveImportReload.checked = true;
  els.saveImportPreview.hidden = false;
}

function executePendingImport() {
  const pending = state.saveModal.pendingImport;
  if (!pending) return;

  const mode = els.saveImportModeReplace.checked ? "replace" : "merge";
  const shouldReload =
    !els.saveImportReloadWrap.hidden && els.chkSaveImportReload.checked && Boolean(state.currentGame);
  const { parsed } = pending;

  if (parsed.kind === "game-save") {
    const res = saveStore.importGameSave(parsed.payload, {
      expectedSlug: pending.sourceTab === "game" ? state.currentGame?.slug || "" : "",
      mode,
      onMergeEntitlements: (slug, ents) => wallet.mergeGameEntitlements(slug, ents),
    });
    if (!res.ok) {
      showToast(res.message || "导入失败");
      return;
    }
    clearPendingImport();
    renderSaveModal();
    showToast(`已导入 ${getGameTitleBySlug(res.slug) || res.slug} 存档（${res.slotCount} 个槽位）`);
  } else {
    const res = saveStore.importFullArchive(parsed.payload, {
      mode,
      onImportWallet: (snap, opts) => wallet.importSnapshot(snap, opts),
      onImportPreferences: (prefs) => {
        if (prefs.theme === "dark" || prefs.theme === "light") {
          applyTheme(prefs.theme);
        }
        if (typeof prefs.muted === "boolean") {
          state.muted = prefs.muted;
          setMuted(state.muted);
          syncMuteUI();
          stage?.setMuted(state.muted);
        }
      },
    });
    clearPendingImport();
    renderSaveModal();
    showToast(
      `已${mode === "replace" ? "覆盖恢复" : "合并导入"}全站档案（${res.importedSlugs.length} 款作品）`
    );
  }

  if (shouldReload && state.currentGame) {
    stage?.restart();
  }
}

async function handleStageSaveRequest(type, msg, game) {
  const slug = game?.slug || "";
  if (!slug) {
    return { ok: false, code: "INVALID_DATA", message: "未识别当前游戏" };
  }

  if (type === "EDG_SAVE_QUERY") {
    const record = saveStore.getRecordEnvelope(slug);
    return {
      ok: true,
      persistent: saveStore.isPersistent(),
      bytes: saveStore.getRecordBytes(slug),
      updatedAt: record.updatedAt,
      record,
    };
  }

  if (type === "EDG_SAVE_SET") {
    return saveStore.setSlot(slug, msg.slot, msg.data, {
      schemaVersion: msg.schemaVersion,
      label: msg.label,
      summary: msg.summary,
      source: "game",
    });
  }

  if (type === "EDG_SAVE_REMOVE") {
    return saveStore.removeSlot(slug, msg.slot, { source: "game" });
  }

  if (type === "EDG_SAVE_CLEAR") {
    return saveStore.clearGame(slug, { source: "game" });
  }

  if (type === "EDG_SAVE_OPEN_MANAGER") {
    openSaveModal({ tab: msg.tab === "all" ? "all" : "game" });
    return { ok: true };
  }

  return { ok: false, code: "UNKNOWN_REQUEST" };
}

/* ==========================================================================
   Floating Info HUD (Original Idea + Screenshots + Intro) & Index Scrubber
   ========================================================================== */
function normalizeScreenshots(game) {
  const raw = Array.isArray(game?.inspiration?.screenshots)
    ? game.inspiration.screenshots
    : [];
  return raw
    .map((shot) => {
      if (typeof shot === "string") {
        return { src: resolveGameAsset(game.slug, shot), caption: "" };
      }
      if (shot && shot.src) {
        return {
          src: resolveGameAsset(game.slug, shot.src),
          caption: shot.caption || "",
        };
      }
      return null;
    })
    .filter(Boolean);
}

function renderHud(item, { animate = true } = {}) {
  if (!item) return;

  let html = "";

  if (item.kind === "game") {
    const game = item.game;
    const insp = game.inspiration || {};
    const shots = normalizeScreenshots(game);

    const metaParts = [
      formatDateMonth(game.createdAt),
      game.duration || "",
    ].filter(Boolean);

    const sourceIdentity = [insp.platform || "原创", insp.author]
      .filter(Boolean)
      .join(" · ");
    const sourceDateHtml = insp.date
      ? `<span class="hud-source-date">${escapeHtml(insp.date)}</span>`
      : "";
    const sourceLinkHtml = insp.sourceUrl
      ? `<a class="hud-source-link" href="${escapeHtml(
          insp.sourceUrl
        )}" target="_blank" rel="noopener noreferrer">原帖 ↗</a>`
      : "";

    const shotsHtml = shots.length
      ? `
        <div class="hud-shots-stage">
          <button
            class="hud-shot-hero"
            type="button"
            data-hud-shot-index="0"
            aria-label="放大查看原始点子截图 1"
          >
            <img
              class="hud-shot-hero-img"
              src="${escapeHtml(shots[0].src)}"
              alt="${escapeHtml(shots[0].caption || `${game.title} 原始灵感截图 1`)}"
              loading="lazy"
            />
            <span class="hud-shot-badge">${
              shots.length > 1 ? `共 ${shots.length} 张 · 点击放大` : "点击放大原图"
            }</span>
          </button>
          ${
            shots.length > 1
              ? `
            <div class="hud-shots-strip">
              ${shots
                .slice(0, 4)
                .map((shot, idx) => {
                  const extraCount = idx === 3 && shots.length > 4 ? shots.length - 4 : 0;
                  return `
                    <button
                      class="hud-shot-thumb-btn ${idx === 0 ? "is-first" : ""}"
                      type="button"
                      data-hud-shot-index="${idx}"
                      aria-label="查看灵感截图 ${idx + 1}"
                    >
                      <img
                        class="hud-shot-thumb-img"
                        src="${escapeHtml(shot.src)}"
                        alt="${escapeHtml(shot.caption || `灵感截图 ${idx + 1}`)}"
                        loading="lazy"
                      />
                      ${extraCount > 0 ? `<span class="hud-shot-more">+${extraCount}</span>` : ""}
                    </button>
                  `;
                })
                .join("")}
            </div>
          `
              : ""
          }
        </div>
      `
      : "";

    const quoteHtml = insp.quote
      ? `<blockquote class="hud-quote">“${escapeHtml(insp.quote)}”</blockquote>`
      : "";

    const noteHtml = insp.note
      ? `<p class="hud-note">${escapeHtml(insp.note)}</p>`
      : "";

    const tags = Array.isArray(game.tags) ? game.tags.slice(0, 3) : [];
    const tagsHtml = tags.length
      ? `<div class="hud-tags">${tags
          .map((t) => `<span class="hud-tag">${escapeHtml(t)}</span>`)
          .join("")}</div>`
      : "";

    html = `
      <div class="hud-eyebrow">
        <span>FILE // ${escapeHtml(item.displayCode)}</span>
        <span class="hud-eyebrow-meta">${escapeHtml(metaParts.join(" · "))}</span>
      </div>

      <div class="hud-scroll">
        <h2 class="hud-title">${escapeHtml(game.title)}</h2>
        <p class="hud-summary">${escapeHtml(game.summary)}</p>

        <div class="hud-archive-block">
          <div class="hud-archive-head">
            <span class="hud-archive-label">原始点子 · 灵感来源</span>
            ${sourceLinkHtml}
          </div>
          <div class="hud-source-row">
            <span class="hud-source-author">${escapeHtml(sourceIdentity)}</span>
            ${sourceDateHtml}
          </div>
          ${shotsHtml}
          ${quoteHtml}
          ${noteHtml}
        </div>

        ${tagsHtml}
      </div>

      <div class="hud-actions">
        <button class="btn-primary" type="button" data-hud-action="play">
          <span>启动游玩</span>
          <span aria-hidden="true">→</span>
        </button>
        <button class="btn-secondary" type="button" data-hud-action="inspiration">
          <span>玩法与档案</span>
        </button>
        <button class="btn-secondary" type="button" data-hud-action="download" title="下载到本地离线游玩（含源码与说明）">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12"></path>
            <path d="m7 10 5 5 5-5"></path>
            <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"></path>
          </svg>
          <span>本地下载</span>
        </button>
      </div>
    `;
  } else {
    const title = item.isFirstOpen
      ? "一号展位 · 虚位以待"
      : `待录入档案 · ${item.displayCode}`;

    const slotNote = item.isFirstOpen
      ? "第 001 号开馆档案位正等待第一个网友脑洞落地。后续收录的每一款作品，都会在这里完整陈列原帖截图与主点子。"
      : `第 ${item.tabCode} 号档案位尚未归档。每一份入选的网友点子都会以 MIT 协议开源制作，并保留完整灵感溯源。`;

    html = `
      <div class="hud-eyebrow">
        <span>ARCHIVE // ${escapeHtml(item.displayCode)}</span>
        <span class="hud-eyebrow-meta">OPEN SLOT</span>
      </div>

      <div class="hud-scroll">
        <h2 class="hud-title">${escapeHtml(title)}</h2>
        <p class="hud-summary">EveryDayGame 是一个遵循 MIT 协议的公益开源小站，收集网友的奇思妙想，打磨成打开即玩的纯静态小游戏。</p>

        <div class="hud-archive-block">
          <div class="hud-archive-head">
            <span class="hud-archive-label">原始点子 · 截图档案预览</span>
            <span class="hud-archive-tag">待收录</span>
          </div>

          <div class="hud-shot-placeholder" aria-hidden="true">
            <span class="hud-shot-crosshair"></span>
            <span class="hud-shot-corners"></span>
            <span class="hud-shot-placeholder-eyebrow">INSPIRATION PREVIEW · 16:9</span>
            <span class="hud-shot-placeholder-title">原帖截图 / 脑洞草图预览画框</span>
            <span class="hud-shot-placeholder-sub">收录后直接在此大图预览 · 点击呼出灯箱看原图</span>
          </div>

          <blockquote class="hud-quote is-placeholder">“${escapeHtml(slotNote)}”</blockquote>
        </div>
      </div>

      <div class="hud-actions hud-actions-quiet">
        <span class="hud-status-note">MIT OPEN SOURCE · 脑洞征集中</span>
        <button class="btn-link-quiet" type="button" data-hud-action="open-grid">
          <span>平铺总览</span>
          <span aria-hidden="true">⊞</span>
        </button>
      </div>
    `;
  }

  els.hudContent.innerHTML = html;

  if (animate) {
    els.hudContent.classList.remove("is-animating");
    // Trigger clean CSS keyframe restart without delaying DOM visibility
    void els.hudContent.offsetWidth;
    els.hudContent.classList.add("is-animating");
  }
}

/* ==========================================================================
   Flat Overview Grid Mode -> Select & Extract in 3D
   ========================================================================== */
function buildReticleSvg(slotNumber) {
  const variant = slotNumber % 4;
  let inner = "";
  if (variant === 1) {
    inner = `<rect x="34" y="34" width="32" height="32" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.55" />`;
  } else if (variant === 2) {
    inner = `<polygon points="50,30 70,50 50,70 30,50" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.55" />`;
  } else if (variant === 3) {
    inner = `<rect x="28" y="40" width="44" height="20" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.55" />`;
  } else {
    inner = `
      <circle cx="42" cy="50" r="15" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.55" />
      <circle cx="58" cy="50" r="15" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.55" />
    `;
  }
  return `
    <svg class="grid-reticle" viewBox="0 0 100 100" aria-hidden="true">
      <line x1="8" y1="50" x2="92" y2="50" stroke="currentColor" stroke-width="0.7" opacity="0.22" />
      <line x1="50" y1="8" x2="50" y2="92" stroke="currentColor" stroke-width="0.7" opacity="0.22" />
      <circle cx="50" cy="50" r="34" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.45" />
      <circle cx="50" cy="50" r="23" fill="none" stroke="currentColor" stroke-width="0.9" stroke-dasharray="2.5 4" opacity="0.7" />
      ${inner}
      <circle cx="50" cy="50" r="2" fill="currentColor" />
    </svg>
  `;
}

function renderFlatGrid() {
  const gameCount = state.games.length;
  const totalCount = state.items.length;
  els.gridSubtitle.textContent =
    gameCount > 0
      ? `已收录 ${gameCount} 款作品 · 共 ${totalCount} 份档案位 — 点击任意卡片，切回 3D 档案廊并将其单独拎出`
      : `共 ${totalCount} 份开放档案位 — 点击任意卡片，切回 3D 档案廊并将其单独拎出`;

  els.gridCards.innerHTML = state.items
    .map((item, idx) => {
      const isCurrent = idx === state.activeIndex;
      if (item.kind === "game") {
        const game = item.game;
        const insp = game.inspiration || {};
        const coverSrc = resolveGameAsset(game.slug, game.cover || "cover.svg");
        const shotsCount = Array.isArray(insp.screenshots) ? insp.screenshots.length : 0;
        const source = [insp.platform || "原创", insp.author].filter(Boolean).join(" · ");

        return `
          <button
            type="button"
            class="grid-card is-game ${isCurrent ? "is-current" : ""}"
            data-grid-index="${idx}"
            role="listitem"
            aria-label="在 3D 档案中抽出 ${escapeHtml(item.displayCode)} ${escapeHtml(game.title)}"
          >
            <div class="grid-card-visual">
              <img class="grid-card-cover" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(game.title)} 封面" loading="lazy" />
              <span class="grid-card-code">${escapeHtml(item.displayCode)}</span>
              ${shotsCount > 0 ? `<span class="grid-card-shot-pill">附图 ×${shotsCount}</span>` : ""}
            </div>
            <div class="grid-card-body">
              <div class="grid-card-meta">
                <span>${escapeHtml(source)}</span>
                <span>${escapeHtml(formatDateMonth(game.createdAt))}</span>
              </div>
              <h3 class="grid-card-title">${escapeHtml(game.title)}</h3>
              <p class="grid-card-desc">${escapeHtml(game.summary)}</p>
            </div>
          </button>
        `;
      }

      const title = item.isFirstOpen ? "一号展位 · 虚位以待" : `待录入档案 · ${item.displayCode}`;
      const desc = item.isFirstOpen
        ? "等待第一个网友脑洞落地 · 附原帖截图与开源实现"
        : `编号 ${item.displayCode} 开放档案位 · MIT 公益征集中`;

      return `
        <button
          type="button"
          class="grid-card is-open ${isCurrent ? "is-current" : ""}"
          data-grid-index="${idx}"
          role="listitem"
          aria-label="在 3D 档案中抽出 ${escapeHtml(item.displayCode)} 虚位以待"
        >
          <div class="grid-card-visual is-open-visual">
            ${buildReticleSvg(item.slotNumber)}
            <span class="grid-card-ghost">${escapeHtml(item.tabCode)}</span>
            <span class="grid-card-code">${escapeHtml(item.displayCode)}</span>
            <span class="grid-card-shot-pill">OPEN SLOT</span>
          </div>
          <div class="grid-card-body">
            <div class="grid-card-meta">
              <span>ARCHIVE // ${escapeHtml(item.displayCode)}</span>
              <span>待收录</span>
            </div>
            <h3 class="grid-card-title">${escapeHtml(title)}</h3>
            <p class="grid-card-desc">${escapeHtml(desc)}</p>
          </div>
        </button>
      `;
    })
    .join("");
}

function syncViewModeButtons() {
  const isGrid = state.viewMode === "grid";
  els.btnMode3d.classList.toggle("is-active", !isGrid);
  els.btnMode3d.setAttribute("aria-pressed", String(!isGrid));
  els.btnModeGrid.classList.toggle("is-active", isGrid);
  els.btnModeGrid.setAttribute("aria-pressed", String(isGrid));
}

function setViewMode(mode, { extractIndex } = {}) {
  const next = mode === "grid" ? "grid" : "3d";
  if (next === state.viewMode && typeof extractIndex !== "number") return;

  clearTimeout(gridHideTimer);
  state.viewMode = next;
  syncViewModeButtons();

  if (next === "grid") {
    renderFlatGrid();
    archiveScene?.pause();
    els.viewGrid.hidden = false;
    document.body.classList.add("is-grid-open");
    requestAnimationFrame(() => {
      els.viewGrid.classList.add("is-visible");
      const currentCard = els.gridCards.querySelector(".grid-card.is-current");
      currentCard?.scrollIntoView({ behavior: "instant", block: "center" });
    });
  } else {
    els.viewGrid.classList.remove("is-visible");
    document.body.classList.remove("is-grid-open");
    gridHideTimer = setTimeout(() => {
      if (state.viewMode === "3d") {
        els.viewGrid.hidden = true;
      }
    }, 280);

    if (!state.currentGame) {
      archiveScene?.resume();
    }

    if (typeof extractIndex === "number") {
      const clamped = Math.max(0, Math.min(state.items.length - 1, extractIndex));
      if (archiveScene?.supported) {
        archiveScene.extractTo(clamped);
      }
      handleActiveChange(clamped, state.items[clamped], { animate: true });
      pulseHud();
    }
  }
}

function buildScrubberTicks() {
  els.scrubberTicks.innerHTML = "";
  const frag = document.createDocumentFragment();

  state.items.forEach((item, index) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `scrubber-tick${item.kind === "game" ? " is-game" : ""}`;
    btn.dataset.index = String(index);
    btn.setAttribute("role", "tab");
    const label =
      item.kind === "game"
        ? `${item.displayCode} ${item.game.title}`
        : `${item.displayCode} 虚位以待`;
    btn.setAttribute("aria-label", label);
    btn.title = label;
    btn.addEventListener("click", () => {
      goToArchiveIndex(index);
    });
    frag.appendChild(btn);
  });

  els.scrubberTicks.appendChild(frag);
}

function syncScrubber(index) {
  const total = state.items.length;
  const paddedCur = String(index + 1).padStart(3, "0");
  const paddedTotal = String(total).padStart(3, "0");
  els.scrubberCounter.textContent = `${paddedCur} / ${paddedTotal}`;

  els.btnScrubberPrev.disabled = index <= 0;
  els.btnScrubberNext.disabled = index >= total - 1;

  const ticks = els.scrubberTicks.querySelectorAll(".scrubber-tick");
  ticks.forEach((tick, i) => {
    const active = i === index;
    tick.classList.toggle("is-active", active);
    tick.setAttribute("aria-selected", String(active));
    if (active) {
      tick.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  });
}

function handleActiveChange(index, item, { animate = true } = {}) {
  state.activeIndex = index;
  renderHud(item, { animate });
  syncScrubber(index);
}

function goToArchiveIndex(index, options) {
  const clamped = Math.max(0, Math.min(state.items.length - 1, index));
  if (archiveScene?.supported) {
    archiveScene.goTo(clamped, options);
  } else {
    handleActiveChange(clamped, state.items[clamped]);
  }
}

function pulseHud() {
  els.archiveHud.classList.add("is-pulsing");
  clearTimeout(hudPulseTimer);
  hudPulseTimer = setTimeout(() => {
    els.archiveHud.classList.remove("is-pulsing");
  }, 500);
}

function activateArchiveItem(item) {
  if (!item) return;
  if (item.kind === "game") {
    openGameStage(item.game, { focusInspiration: false, updateHistory: "push" });
  } else {
    // No external redirect — give crisp in-place tactile feedback only
    archiveScene?.nudgeActive();
    pulseHud();
  }
}

/* ==========================================================================
   Playable Frosted-Glass Stage & Inspiration Inspector
   ========================================================================== */
function renderStageInspector(game) {
  const insp = game.inspiration || {};
  const controls = Array.isArray(game.controls) ? game.controls : [];
  const screenshots = Array.isArray(insp.screenshots) ? insp.screenshots : [];

  const metaBits = [
    game.duration || "",
    game.tech || "",
    formatDateMonth(game.createdAt),
  ].filter(Boolean);

  const controlsHtml = controls.length
    ? `
      <div class="controls-list">
        ${controls
          .map(
            (c) => `
            <div class="control-row">
              <span class="control-keys">${escapeHtml(c.keys)}</span>
              <span class="control-action">${escapeHtml(c.action)}</span>
            </div>
          `
          )
          .join("")}
      </div>
    `
    : "";

  const howToPlayHtml =
    game.howToPlay || controls.length
      ? `
        <section class="inspector-section" data-section="howto">
          <h2 class="inspector-label">玩法说明</h2>
          ${
            game.howToPlay
              ? `<p class="inspector-text">${escapeHtml(game.howToPlay)}</p>`
              : ""
          }
          ${controlsHtml}
        </section>
      `
      : "";

  const sourceIdentity = [insp.platform || "原创", insp.author]
    .filter(Boolean)
    .join(" · ");
  const sourceDate = insp.date ? `<span class="insp-source-date">${escapeHtml(insp.date)}</span>` : "";
  const sourceLink = insp.sourceUrl
    ? `<a class="insp-source-link" href="${escapeHtml(
        insp.sourceUrl
      )}" target="_blank" rel="noopener noreferrer">查看原帖 ↗</a>`
    : "";

  const shotsHtml = screenshots.length
    ? `
      <div class="insp-shots-grid">
        ${screenshots
          .map((shot, idx) => {
            const src = resolveGameAsset(game.slug, shot.src);
            const cap = shot.caption || "";
            return `
              <button
                class="insp-shot-card"
                type="button"
                data-shot-index="${idx}"
                aria-label="放大查看灵感截图 ${idx + 1}"
              >
                <img class="insp-shot-thumb" src="${escapeHtml(src)}" alt="${escapeHtml(
                  cap || `${game.title} 灵感截图 ${idx + 1}`
                )}" loading="lazy" />
                ${cap ? `<span class="insp-shot-caption">${escapeHtml(cap)}</span>` : ""}
              </button>
            `;
          })
          .join("")}
      </div>
    `
    : "";

  els.stageInspector.innerHTML = `
    <section class="inspector-section">
      <h2 class="inspector-label">作品档案 · ${escapeHtml(formatIssue(game.issue))}</h2>
      <p class="inspector-summary">${escapeHtml(game.summary)}</p>
      ${
        metaBits.length
          ? `<div class="inspector-meta-row">${metaBits
              .map((m) => `<span>${escapeHtml(m)}</span>`)
              .join("")}</div>`
          : ""
      }
    </section>

    ${howToPlayHtml}

    <section class="inspector-section" data-section="inspiration">
      <h2 class="inspector-label">灵感档案</h2>
      <div class="insp-source-bar">
        <div class="insp-source-meta">
          <span>${escapeHtml(sourceIdentity)}</span>
          ${sourceDate}
        </div>
        ${sourceLink}
      </div>
      ${
        insp.quote
          ? `<blockquote class="insp-quote">“${escapeHtml(insp.quote)}”</blockquote>`
          : ""
      }
      ${
        insp.note
          ? `<p class="insp-note">${escapeHtml(insp.note)}</p>`
          : !insp.quote && !screenshots.length
          ? `<p class="insp-note">该作品收录自网友脑洞与开源实验，遵循 MIT 协议。</p>`
          : ""
      }
      ${shotsHtml}
    </section>

    <section class="inspector-section" data-section="download">
      <h2 class="inspector-label">本地离线收藏</h2>
      <div class="inspector-download-card">
        <p class="inspector-download-desc">
          想保存在电脑或手机里断网玩？一键打包带走「双击直玩单文件」+ 全部源码、素材与小白使用说明。
        </p>
        <button class="btn-secondary inspector-download-btn" type="button" data-inspector-download="true">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12"></path>
            <path d="m7 10 5 5 5-5"></path>
            <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"></path>
          </svg>
          <span>下载本地离线包</span>
        </button>
      </div>
    </section>
  `;

  // Bind screenshot lightbox triggers
  const resolvedShots = screenshots.map((shot) => ({
    src: resolveGameAsset(game.slug, shot.src),
    caption: shot.caption || "",
  }));

  els.stageInspector.querySelectorAll("[data-shot-index]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.shotIndex) || 0;
      openLightbox(resolvedShots, idx);
    });
  });

  const inspectorDownloadBtn = els.stageInspector.querySelector("[data-inspector-download]");
  if (inspectorDownloadBtn) {
    inspectorDownloadBtn.addEventListener("click", () => {
      openDownloadModal(game);
    });
  }
}

function openGameStage(game, { focusInspiration = false, updateHistory = "push" } = {}) {
  if (!game) return;

  clearTimeout(stageHideTimer);
  state.currentGame = game;

  // Align background 3D archive to this game so returning feels continuous
  const gameItemIdx = state.items.findIndex(
    (item) => item.kind === "game" && item.game.slug === game.slug
  );
  if (gameItemIdx !== -1 && gameItemIdx !== state.activeIndex) {
    goToArchiveIndex(gameItemIdx, { immediate: true });
  }

  // Pause 3D WebGL loop so playable game gets full GPU/CPU headroom
  archiveScene?.pause();

  els.stageIssue.textContent = formatIssue(game.issue);
  els.stageTitle.textContent = game.title;
  els.btnStageNewtab.href = resolveGameAsset(game.slug, game.entry || "index.html");
  document.title = `${game.title} · EveryDayGame`;

  state.inspectorOpen = focusInspiration || window.innerWidth >= 1024;
  syncInspectorUI();
  renderStageInspector(game);

  stage.load(game, { theme: state.theme, muted: state.muted });

  els.viewStage.hidden = false;
  document.body.classList.add("is-stage-open");
  requestAnimationFrame(() => {
    els.viewStage.classList.add("is-visible");
  });

  if (focusInspiration) {
    requestAnimationFrame(() => {
      const target = els.stageInspector.querySelector('[data-section="inspiration"]');
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  if (updateHistory) {
    const nextUrl = buildGameUrl(game.slug, {
      focus: focusInspiration ? "inspiration" : null,
    });
    if (updateHistory === "replace") {
      window.history.replaceState({ slug: game.slug }, "", nextUrl);
    } else {
      window.history.pushState({ slug: game.slug }, "", nextUrl);
    }
  }
}

function closeGameStage({ updateHistory = "push" } = {}) {
  if (!state.currentGame && els.viewStage.hidden) return;

  if (state.pendingIap) {
    closeIapModal({
      ok: false,
      code: "STAGE_CLOSED",
      balance: wallet.getBalance(),
      itemId: state.pendingIap.item.itemId || "",
      entitlements: wallet.getGameEntitlements(state.pendingIap.game?.slug || ""),
    });
  }
  closeSaveModal();
  closeLightbox();
  stage?.unload();
  state.currentGame = null;
  document.title = "EveryDayGame · 公益脑洞档案库";

  els.viewStage.classList.remove("is-visible");
  document.body.classList.remove("is-stage-open");

  clearTimeout(stageHideTimer);
  stageHideTimer = setTimeout(() => {
    if (!state.currentGame) {
      els.viewStage.hidden = true;
    }
  }, 290);

  archiveScene?.resume();

  if (updateHistory) {
    const homeUrl = buildGameUrl(null);
    if (updateHistory === "replace") {
      window.history.replaceState({}, "", homeUrl);
    } else {
      window.history.pushState({}, "", homeUrl);
    }
  }
}

/* ==========================================================================
   Offline Local Download Modal (On-The-Fly Client-Side Packaging)
   ========================================================================== */
function setDownloadBusy(busy, message = "") {
  state.downloadModal.busy = busy;
  els.btnDownloadZip.disabled = busy;
  els.btnDownloadHtml.disabled = busy;
  if (busy && message) {
    els.downloadProgressText.textContent = message;
    els.downloadProgress.hidden = false;
  } else {
    els.downloadProgress.hidden = true;
  }
}

function openDownloadModal(game) {
  if (!game) return;
  clearTimeout(downloadHideTimer);
  state.downloadModal.open = true;
  state.downloadModal.game = game;

  const summary = getGamePackageSummary(game);
  els.downloadModalTitle.textContent = `${formatIssue(game.issue)} ${game.title} · 本地下载`;
  els.downloadMetaFiles.textContent =
    summary.totalFiles > 0
      ? `含 ${summary.gameFilesCount} 个游戏文件${
          summary.sharedCount > 0 ? ` + ${summary.sharedCount} 项共享依赖` : ""
        }`
      : "自动收集全部源码与依赖";
  els.downloadMetaSize.textContent = `源码总计 ${summary.totalSizeLabel} · MIT 开源`;
  els.downloadZipSize.textContent = summary.estZipLabel;
  els.downloadHtmlSize.textContent = "1 个 HTML 文件";
  els.downloadFolderName.textContent = `${summary.names.folderName}/`;

  // Check if current game has local save slots or unlocked entitlements to offer seed injection
  const rec = saveStore.getRecord(game.slug);
  const slotCount = rec ? Object.keys(rec.slots || {}).length : 0;
  const saveBytes = saveStore.getRecordBytes(game.slug);
  const entCount = Object.keys(wallet.getGameEntitlements(game.slug)).length;
  if (slotCount > 0 || entCount > 0) {
    const parts = [];
    if (slotCount > 0) parts.push(`${slotCount} 个存档槽位（${formatSaveBytes(saveBytes)}）`);
    if (entCount > 0) parts.push(`${entCount} 项已购解锁`);
    els.downloadSeedSummary.textContent = `已检测到 ${parts.join("与 ")}，打包进离线版后双击即可无缝续玩`;
    els.chkDownloadIncludeSave.checked = true;
    els.downloadSeedWrap.hidden = false;
  } else {
    els.chkDownloadIncludeSave.checked = false;
    els.downloadSeedWrap.hidden = true;
  }

  setDownloadBusy(false);

  els.downloadModal.hidden = false;
  requestAnimationFrame(() => {
    els.downloadModal.classList.add("is-visible");
  });
}

function closeDownloadModal() {
  if (!state.downloadModal.open) return;
  if (state.downloadModal.busy) return;
  state.downloadModal.open = false;
  els.downloadModal.classList.remove("is-visible");
  clearTimeout(downloadHideTimer);
  downloadHideTimer = setTimeout(() => {
    if (!state.downloadModal.open) {
      els.downloadModal.hidden = true;
    }
  }, 240);
}

async function handleOfflineDownload(mode) {
  const game = state.downloadModal.game;
  if (!game || state.downloadModal.busy) return;

  const includeSeed = !els.downloadSeedWrap.hidden && els.chkDownloadIncludeSave.checked;
  const entitlements = wallet.getGameEntitlements(game.slug);
  const seedSave = includeSeed ? saveStore.buildSeedPayload(game.slug, { entitlements }) : null;
  const saveBackupJson = includeSeed
    ? JSON.stringify(
        saveStore.buildGameExport(game.slug, { title: game.title, entitlements }),
        null,
        2
      )
    : null;

  setDownloadBusy(true, mode === "zip" ? "正在准备完整离线包…" : "正在生成单文件离线版…");
  try {
    if (mode === "zip") {
      const info = await downloadGameZip(game, {
        onProgress: (msg) => setDownloadBusy(true, msg),
        seedSave,
        saveBackupJson,
      });
      setDownloadBusy(false);
      showToast(
        `已开始下载 ${info.fileName}（${info.sizeLabel}${seedSave ? " · 含当前存档" : ""}）`
      );
    } else {
      const info = await downloadGameStandaloneHtml(game, {
        onProgress: (msg) => setDownloadBusy(true, msg),
        seedSave,
      });
      setDownloadBusy(false);
      showToast(
        `已开始下载 ${info.fileName}（${info.sizeLabel}${seedSave ? " · 含当前存档" : ""}）`
      );
    }
  } catch (err) {
    console.error("[EveryDayGame] Offline export failed:", err);
    setDownloadBusy(false);
    showToast(`打包失败：${err?.message || "请稍后重试"}`);
  }
}

/* ==========================================================================
   Frosted Lightbox Modal
   ========================================================================== */
function renderLightbox() {
  const { items, index } = state.lightbox;
  const current = items[index];
  if (!current) return;

  els.lightboxImg.src = current.src;
  els.lightboxImg.alt = current.caption || `灵感截图 ${index + 1}`;
  els.lightboxCounter.textContent = `${index + 1} / ${items.length}`;

  if (current.caption) {
    els.lightboxCaption.textContent = current.caption;
    els.lightboxCaption.hidden = false;
  } else {
    els.lightboxCaption.hidden = true;
  }

  const single = items.length <= 1;
  els.lightboxPrev.hidden = single;
  els.lightboxNext.hidden = single;
}

function openLightbox(items, startIndex = 0) {
  if (!Array.isArray(items) || items.length === 0) return;
  state.lightbox.open = true;
  state.lightbox.items = items;
  state.lightbox.index = Math.max(0, Math.min(items.length - 1, startIndex));
  renderLightbox();
  els.lightbox.hidden = false;
}

function closeLightbox() {
  if (!state.lightbox.open) return;
  state.lightbox.open = false;
  els.lightbox.hidden = true;
  els.lightboxImg.src = "";
}

function stepLightbox(delta) {
  if (!state.lightbox.open || state.lightbox.items.length <= 1) return;
  const len = state.lightbox.items.length;
  state.lightbox.index = (state.lightbox.index + delta + len) % len;
  renderLightbox();
}

/* ==========================================================================
   Deep-Link Routing (?game=<slug> & #/game/<slug> & ?focus=inspiration)
   ========================================================================== */
function syncFromLocation({ initial = false } = {}) {
  const slug = getGameSlugFromLocation();
  const focus = getFocusSectionFromLocation();

  if (!slug) {
    if (state.currentGame) {
      closeGameStage({ updateHistory: null });
    }
    return;
  }

  const matched = state.games.find((g) => g.slug === slug);
  if (!matched) {
    if (state.currentGame) {
      closeGameStage({ updateHistory: "replace" });
    } else {
      window.history.replaceState({}, "", buildGameUrl(null));
    }
    showToast("未找到对应作品档案，已返回档案库");
    return;
  }

  openGameStage(matched, {
    focusInspiration: focus === "inspiration",
    updateHistory: initial ? "replace" : null,
  });
}

/* ==========================================================================
   Event Wiring & Bootstrap
   ========================================================================== */
function bindEvents() {
  // Brand wordmark returns smoothly to 3D archive index 0
  els.brandHomeLink.addEventListener("click", () => {
    if (state.viewMode === "grid") {
      setViewMode("3d", { extractIndex: 0 });
    } else {
      goToArchiveIndex(0);
    }
  });

  // View mode switcher (3D Archive <-> Flat Overview Grid)
  els.btnMode3d.addEventListener("click", () => {
    setViewMode("3d");
  });
  els.btnModeGrid.addEventListener("click", () => {
    setViewMode("grid");
  });

  // Flat Grid tile click -> return to 3D and extract that single dossier
  els.gridCards.addEventListener("click", (e) => {
    const card = e.target.closest("[data-grid-index]");
    if (!card) return;
    const idx = Number(card.dataset.gridIndex);
    if (Number.isInteger(idx)) {
      setViewMode("3d", { extractIndex: idx });
    }
  });

  // Theme toggles
  els.themeToggles.forEach((btn) => {
    btn.addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });
  });

  // Happy Beans wallet triggers & modal controls
  els.walletTriggers.forEach((btn) => {
    btn.addEventListener("click", () => {
      openWalletModal();
    });
  });

  els.btnWalletClose.addEventListener("click", closeWalletModal);
  els.walletModal.addEventListener("click", (e) => {
    if (e.target === els.walletModal) closeWalletModal();
  });

  els.btnWalletQuickClaim.addEventListener("click", (e) => {
    handleFreeClaim(1000, "点击就送 · 快捷补豆", "quick_1000", els.btnWalletQuickClaim, e);
  });

  els.walletPacksGrid.addEventListener("click", (e) => {
    const card = e.target.closest("[data-wallet-pack]");
    if (!card) return;
    const pack = FREE_BEAN_PACKS.find((p) => p.id === card.dataset.walletPack);
    if (!pack) return;
    handleFreeClaim(pack.amount, `${pack.title}（¥0 免费领）`, pack.id, card, e);
  });

  els.btnWalletReset.addEventListener("click", () => {
    if (!state.walletResetArmed) {
      state.walletResetArmed = true;
      els.btnWalletReset.textContent = "再次点击确认重置";
      els.btnWalletReset.classList.add("is-confirming");
      clearTimeout(walletResetTimer);
      walletResetTimer = setTimeout(resetWalletResetGuard, 3500);
      return;
    }
    wallet.reset();
    resetWalletResetGuard();
    playBeanSound("spend", state.muted);
    showToast("已重置本地欢乐豆余额为 1,000 豆");
  });

  // Unified Game IAP Checkout modal controls
  const cancelIap = () => {
    if (!state.pendingIap) return;
    closeIapModal({
      ok: false,
      code: "CANCELLED",
      balance: wallet.getBalance(),
      itemId: state.pendingIap.item.itemId || "",
      entitlements: wallet.getGameEntitlements(state.pendingIap.game?.slug || ""),
    });
  };
  els.btnIapClose.addEventListener("click", cancelIap);
  els.btnIapCancel.addEventListener("click", cancelIap);
  els.iapModal.addEventListener("click", (e) => {
    if (e.target === els.iapModal) cancelIap();
  });
  els.btnIapOpenShop.addEventListener("click", () => {
    const pending = state.pendingIap;
    if (!pending) return;
    const shortage = Math.max(
      0,
      Math.floor(Number(pending.item.price) || 0) - wallet.getBalance()
    );
    openWalletModal({
      shortage,
      reason: pending.item.itemName || pending.item.itemId || "",
    });
  });
  els.btnIapConfirm.addEventListener("click", (e) => {
    confirmPendingIap(e);
  });

  // Offline local download modal controls
  els.btnDownloadClose.addEventListener("click", closeDownloadModal);
  els.downloadModal.addEventListener("click", (e) => {
    if (e.target === els.downloadModal) closeDownloadModal();
  });
  els.btnDownloadZip.addEventListener("click", () => {
    handleOfflineDownload("zip");
  });
  els.btnDownloadHtml.addEventListener("click", () => {
    handleOfflineDownload("html");
  });

  // Unified Local Save Manager controls
  els.saveTriggers.forEach((btn) => {
    btn.addEventListener("click", () => {
      openSaveModal({ tab: btn.dataset.saveTab || "all" });
    });
  });
  els.btnSaveClose.addEventListener("click", closeSaveModal);
  els.saveModal.addEventListener("click", (e) => {
    if (e.target === els.saveModal) closeSaveModal();
  });

  els.btnSaveTabGame.addEventListener("click", () => {
    if (!state.currentGame) return;
    state.saveModal.tab = "game";
    clearPendingImport();
    renderSaveModal();
  });
  els.btnSaveTabAll.addEventListener("click", () => {
    state.saveModal.tab = "all";
    clearPendingImport();
    renderSaveModal();
  });

  els.btnSaveGameExport.addEventListener("click", () => {
    const game = state.currentGame;
    if (!game) return;
    const payload = saveStore.buildGameExport(game.slug, {
      title: game.title,
      entitlements: wallet.getGameEntitlements(game.slug),
    });
    triggerJsonDownload(payload, `${game.slug}-save-${getDateStamp()}.edg-save.json`);
    showToast(`已导出「${game.title}」存档文件`);
  });

  els.btnSaveGameCopyCode.addEventListener("click", async () => {
    const game = state.currentGame;
    if (!game) return;
    const payload = saveStore.buildGameExport(game.slug, {
      title: game.title,
      entitlements: wallet.getGameEntitlements(game.slug),
    });
    const encoded = await encodeSaveCode(payload);
    if (!encoded.ok) {
      showToast(encoded.message || "生成存档码失败");
      return;
    }
    els.saveCodeTextarea.value = encoded.code;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(encoded.code);
        showToast(
          `已复制存档码（${encoded.codeLength} 字符）${
            encoded.overSoftLimit ? " · 体积较大建议改用文件导出" : ""
          }`
        );
      } else {
        els.saveCodeTextarea.select();
        showToast("已生成存档码至输入框，请手动复制");
      }
    } catch {
      els.saveCodeTextarea.select();
      showToast("已生成存档码至输入框，请手动复制");
    }
  });

  els.btnSaveGameImportFile.addEventListener("click", () => {
    state.saveModal.fileTargetTab = "game";
    els.saveFileInput.value = "";
    els.saveFileInput.click();
  });

  els.btnSaveAllImportFile.addEventListener("click", () => {
    state.saveModal.fileTargetTab = "all";
    els.saveFileInput.value = "";
    els.saveFileInput.click();
  });

  els.saveFileInput.addEventListener("change", async () => {
    const file = els.saveFileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await prepareSaveImport(text, state.saveModal.fileTargetTab);
    } catch {
      showToast("读取存档文件失败");
    }
  });

  els.btnSaveCodeImport.addEventListener("click", async () => {
    const raw = els.saveCodeTextarea.value.trim();
    if (!raw) {
      showToast("请先粘贴存档码或 JSON 内容");
      return;
    }
    await prepareSaveImport(raw, "game");
  });

  els.btnSaveImportCancel.addEventListener("click", clearPendingImport);
  els.btnSaveImportConfirm.addEventListener("click", executePendingImport);

  els.btnSaveGameClear.addEventListener("click", () => {
    const game = state.currentGame;
    if (!game) return;
    if (!state.saveModal.clearArmed) {
      state.saveModal.clearArmed = true;
      els.btnSaveGameClear.textContent = "再次点击确认清空";
      els.btnSaveGameClear.classList.add("is-confirming");
      clearTimeout(saveClearTimer);
      saveClearTimer = setTimeout(resetSaveClearGuard, 3500);
      return;
    }
    saveStore.clearGame(game.slug, { source: "clear" });
    resetSaveClearGuard();
    renderSaveModal();
    showToast(`已清空「${game.title}」本地存档`);
  });

  els.saveGameSlotsList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-save-del-slot]");
    if (!btn || !state.currentGame) return;
    const slotName = btn.dataset.saveDelSlot;
    saveStore.removeSlot(state.currentGame.slug, slotName, { source: "clear" });
    renderSaveModal();
    showToast(`已删除存档槽位「${slotName}」`);
  });

  els.btnSaveAllExport.addEventListener("click", () => {
    const archive = saveStore.buildFullArchiveExport({
      walletSnapshot: wallet.getSnapshot(),
      preferences: { theme: state.theme, muted: state.muted },
    });
    triggerJsonDownload(archive, `everydaygame-archive-${getDateStamp()}.edg-archive.json`);
    showToast("已开始下载全站总档案备份（.edg-archive.json）");
  });

  els.saveAllGamesList.addEventListener("click", (e) => {
    const exportBtn = e.target.closest("[data-save-export-slug]");
    if (exportBtn) {
      const slug = exportBtn.dataset.saveExportSlug;
      const game = state.games.find((g) => g.slug === slug);
      const payload = saveStore.buildGameExport(slug, {
        title: game?.title || "",
        entitlements: wallet.getGameEntitlements(slug),
      });
      triggerJsonDownload(payload, `${slug}-save-${getDateStamp()}.edg-save.json`);
      showToast(`已导出 ${game ? game.title : slug} 存档文件`);
      return;
    }

    const delBtn = e.target.closest("[data-save-del-slug]");
    if (delBtn) {
      const slug = delBtn.dataset.saveDelSlug;
      if (state.saveModal.deleteArmedSlug !== slug) {
        state.saveModal.deleteArmedSlug = slug;
        clearTimeout(saveDeleteTimer);
        saveDeleteTimer = setTimeout(() => {
          state.saveModal.deleteArmedSlug = "";
          if (state.saveModal.open) renderSaveModal();
        }, 3500);
        renderSaveModal();
        return;
      }
      state.saveModal.deleteArmedSlug = "";
      clearTimeout(saveDeleteTimer);
      saveStore.clearGame(slug, { source: "clear" });
      renderSaveModal();
      showToast(`已删除 ${getGameTitleBySlug(slug) || slug} 的本地存档`);
    }
  });

  // HUD action & inspiration screenshot delegation
  els.hudContent.addEventListener("click", (e) => {
    const shotBtn = e.target.closest("[data-hud-shot-index]");
    if (shotBtn) {
      const item = state.items[state.activeIndex];
      if (item && item.kind === "game") {
        const shots = normalizeScreenshots(item.game);
        openLightbox(shots, Number(shotBtn.dataset.hudShotIndex) || 0);
      }
      return;
    }

    const actionBtn = e.target.closest("[data-hud-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.hudAction;
    if (action === "open-grid") {
      setViewMode("grid");
      return;
    }

    const item = state.items[state.activeIndex];
    if (!item || item.kind !== "game") return;
    if (action === "play") {
      openGameStage(item.game, { focusInspiration: false, updateHistory: "push" });
    } else if (action === "inspiration") {
      openGameStage(item.game, { focusInspiration: true, updateHistory: "push" });
    } else if (action === "download") {
      openDownloadModal(item.game);
    }
  });

  // Scrubber prev / next
  els.btnScrubberPrev.addEventListener("click", () => {
    goToArchiveIndex(state.activeIndex - 1);
  });
  els.btnScrubberNext.addEventListener("click", () => {
    goToArchiveIndex(state.activeIndex + 1);
  });

  // Stage controls
  els.btnStageBack.addEventListener("click", () => {
    closeGameStage({ updateHistory: "push" });
  });

  els.btnStageRestart.addEventListener("click", () => {
    stage?.restart();
  });

  els.btnStageMute.addEventListener("click", () => {
    state.muted = !state.muted;
    setMuted(state.muted);
    syncMuteUI();
    stage?.setMuted(state.muted);
  });

  els.btnStageFullscreen.addEventListener("click", () => {
    stage?.toggleFullscreen().catch(() => {
      showToast("当前浏览器暂不支持全屏切换");
    });
  });

  els.btnStageDownload.addEventListener("click", () => {
    if (state.currentGame) {
      openDownloadModal(state.currentGame);
    }
  });

  els.btnStageInspector.addEventListener("click", () => {
    state.inspectorOpen = !state.inspectorOpen;
    syncInspectorUI();
  });

  // Lightbox controls
  els.lightboxClose.addEventListener("click", closeLightbox);
  els.lightboxPrev.addEventListener("click", () => stepLightbox(-1));
  els.lightboxNext.addEventListener("click", () => stepLightbox(1));
  els.lightbox.addEventListener("click", (e) => {
    if (e.target === els.lightbox) closeLightbox();
  });

  // Keyboard navigation
  window.addEventListener("keydown", (e) => {
    if (state.lightbox.open) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeLightbox();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepLightbox(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepLightbox(1);
      }
      return;
    }

    if (state.saveModal.open) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSaveModal();
      }
      return;
    }

    if (state.downloadModal.open) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeDownloadModal();
      }
      return;
    }

    if (state.walletModalOpen) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeWalletModal();
      }
      return;
    }

    if (state.pendingIap) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeIapModal({
          ok: false,
          code: "CANCELLED",
          balance: wallet.getBalance(),
          itemId: state.pendingIap.item.itemId || "",
          entitlements: wallet.getGameEntitlements(state.pendingIap.game?.slug || ""),
        });
      }
      return;
    }

    if (state.currentGame) {
      if (e.key === "Escape" && !stage?.isFullscreen()) {
        e.preventDefault();
        closeGameStage({ updateHistory: "push" });
      }
      return;
    }

    if (isEditableElement(document.activeElement)) return;

    if (e.key === "Escape" && state.viewMode === "grid") {
      e.preventDefault();
      setViewMode("3d");
      return;
    }

    if ((e.key === "g" || e.key === "G") && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      setViewMode(state.viewMode === "grid" ? "3d" : "grid");
      return;
    }

    if (state.viewMode === "grid") return;

    if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      goToArchiveIndex(state.activeIndex - 1);
    } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      goToArchiveIndex(state.activeIndex + 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      goToArchiveIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      goToArchiveIndex(state.items.length - 1);
    } else if (e.key === "Enter") {
      const focused = document.activeElement;
      if (focused === document.body || focused === els.canvas) {
        e.preventDefault();
        activateArchiveItem(state.items[state.activeIndex]);
      }
    }
  });

  // Browser back / forward & hash deep-links
  window.addEventListener("popstate", () => syncFromLocation());
  window.addEventListener("hashchange", () => syncFromLocation());
}

async function loadRegistry() {
  try {
    const res = await fetch("./games/registry.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return Array.isArray(data?.games) ? data.games : [];
  } catch (err) {
    console.warn("[EveryDayGame] Failed to load games/registry.json:", err);
    return [];
  }
}

async function init() {
  stage = new GameStage({
    shellEl: els.stageShell,
    viewportEl: els.stageViewport,
    iframeEl: els.stageIframe,
    loadingEl: els.stageLoading,
    onFullscreenChange: syncFullscreenUI,
    getWalletState: (slug) => ({
      name: CURRENCY_NAME,
      unit: CURRENCY_UNIT,
      balance: wallet.getBalance(),
      entitlements: wallet.getGameEntitlements(slug),
    }),
    onWalletRequest: handleStageWalletRequest,
    getSaveState: (slug) => ({
      persistent: saveStore.isPersistent(),
      limitBytes: MAX_GAME_SAVE_BYTES,
      record: saveStore.getRecordEnvelope(slug),
    }),
    onSaveRequest: handleStageSaveRequest,
  });

  saveStore.subscribe(({ slug, reason, slot, record }) => {
    if (state.saveModal.open) {
      renderSaveModal();
    }
    if (state.currentGame?.slug === slug && reason !== "game") {
      stage?.syncSave({ record, reason, slot });
    }
  });

  renderWalletPacks();
  syncWalletUI({ animate: false });
  wallet.subscribe(({ delta, reason }) => {
    syncWalletUI({ animate: delta !== 0 });
    if (state.saveModal.open) {
      renderSaveModal();
    }
    stage?.syncWallet({
      balance: wallet.getBalance(),
      delta,
      reason,
    });
  });

  syncMuteUI();
  syncInspectorUI();
  bindEvents();

  state.games = await loadRegistry();
  state.items = buildArchiveItems(state.games);
  syncWalletUI({ animate: false });
  buildScrubberTicks();

  // Initialize 3D spatial archive engine
  archiveScene = new ArchiveScene({
    canvas: els.canvas,
    items: state.items,
    theme: state.theme,
    initialIndex: 0,
    onActiveChange: (index, item) => handleActiveChange(index, item, { animate: true }),
    onSelectActive: (item) => activateArchiveItem(item),
    onUnsupported: () => {
      els.webglFallback.hidden = false;
    },
  });

  // Render initial active dossier HUD & scrubber
  handleActiveChange(0, state.items[0], { animate: false });

  // Honor initial deep-link (?game=<slug> or #/game/<slug>)
  syncFromLocation({ initial: true });
}

init();
