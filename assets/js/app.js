/**
 * EveryDayGame — Main SPA Controller
 * Handles gallery rendering, filtering, search popover, detail stage, inspiration lightbox,
 * theme switching, anonymous local history, and keyboard shortcuts.
 */

import {
  buildGameUrl,
  copyText,
  escapeHtml,
  formatDateMonth,
  formatIssue,
  formatRelativeTime,
  getFocusSectionFromLocation,
  getGameSlugFromLocation,
  isEditableElement,
  isMacPlatform,
  resolveGameAsset,
} from "./utils.js";
import {
  clearPlayHistory,
  getMuted,
  getPlayHistory,
  getRecentSlugs,
  getTheme,
  recordPlay,
  setMuted,
  setTheme,
} from "./store.js";
import { GameStage } from "./stage.js";

const REGISTRY_URL = "./games/registry.json";

const state = {
  games: [],
  activePlatform: "ALL",
  sortBy: "newest",
  query: "",
  currentSlug: null,
  theme: getTheme(),
  muted: getMuted(),
  lightbox: {
    open: false,
    items: [],
    index: 0,
  },
  toastTimer: null,
};

const dom = {
  viewHome: document.getElementById("view-home"),
  viewDetail: document.getElementById("view-detail"),
  brandHomeLink: document.getElementById("brand-home-link"),
  searchWrap: document.getElementById("search-wrap"),
  searchInput: document.getElementById("search-input"),
  searchClear: document.getElementById("search-clear"),
  searchKbd: document.getElementById("search-kbd"),
  searchPopover: document.getElementById("search-popover"),
  btnRandomHome: document.getElementById("btn-random-home"),
  homeStatText: document.getElementById("home-stat-text"),
  filterPills: document.getElementById("filter-pills"),
  sortSelect: document.getElementById("sort-select"),
  gamesGrid: document.getElementById("games-grid"),
  emptyState: document.getElementById("empty-state"),
  emptyStateTitle: document.getElementById("empty-state-title"),
  emptyStateDesc: document.getElementById("empty-state-desc"),
  btnResetFilters: document.getElementById("btn-reset-filters"),
  footerThemeLabel: document.getElementById("footer-theme-label"),

  // Detail controls
  btnBackHome: document.getElementById("btn-back-home"),
  btnPrevGame: document.getElementById("btn-prev-game"),
  btnNextGame: document.getElementById("btn-next-game"),
  btnRandomDetail: document.getElementById("btn-random-detail"),
  detailInfo: document.getElementById("detail-info"),

  // Stage controls
  stageShell: document.getElementById("stage-shell"),
  stageViewport: document.getElementById("stage-viewport"),
  stageIframe: document.getElementById("stage-iframe"),
  stageLoading: document.getElementById("stage-loading"),
  btnStageRestart: document.getElementById("btn-stage-restart"),
  btnStageMute: document.getElementById("btn-stage-mute"),
  iconVolOn: document.getElementById("icon-vol-on"),
  iconVolOff: document.getElementById("icon-vol-off"),
  labelStageMute: document.getElementById("label-stage-mute"),
  btnStageNewtab: document.getElementById("btn-stage-newtab"),
  btnStageShare: document.getElementById("btn-stage-share"),
  btnStageFullscreen: document.getElementById("btn-stage-fullscreen"),
  iconFsEnter: document.getElementById("icon-fs-enter"),
  iconFsExit: document.getElementById("icon-fs-exit"),
  labelStageFullscreen: document.getElementById("label-stage-fullscreen"),

  // Lightbox
  lightbox: document.getElementById("lightbox"),
  lightboxCounter: document.getElementById("lightbox-counter"),
  lightboxImg: document.getElementById("lightbox-img"),
  lightboxCaption: document.getElementById("lightbox-caption"),
  lightboxClose: document.getElementById("lightbox-close"),
  lightboxPrev: document.getElementById("lightbox-prev"),
  lightboxNext: document.getElementById("lightbox-next"),

  // Toast
  toast: document.getElementById("toast"),
};

const stage = new GameStage({
  shellEl: dom.stageShell,
  viewportEl: dom.stageViewport,
  iframeEl: dom.stageIframe,
  loadingEl: dom.stageLoading,
  onFullscreenChange: updateFullscreenButton,
});

/* ==========================================================================
   Toast & Theme
   ========================================================================== */

function showToast(message) {
  dom.toast.textContent = message;
  dom.toast.classList.add("is-visible");
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => {
    dom.toast.classList.remove("is-visible");
  }, 2200);
}

function applyThemeUI(theme) {
  state.theme = setTheme(theme);
  const isDark = state.theme === "dark";

  document.querySelectorAll(".js-theme-toggle").forEach((btn) => {
    const sun = btn.querySelector(".icon-sun");
    const moon = btn.querySelector(".icon-moon");
    if (sun) sun.hidden = !isDark;
    if (moon) moon.hidden = isDark;
    btn.title = isDark ? "切换到明亮配色（暖白策展）" : "切换到夜间配色（暗室暖炭）";
    btn.setAttribute("aria-label", btn.title);
  });

  if (dom.footerThemeLabel) {
    dom.footerThemeLabel.textContent = isDark
      ? "当前配色：暗室暖炭（夜间）"
      : "当前配色：暖白策展（明亮）";
  }

  stage.setTheme(state.theme);
}

function updateMuteUI() {
  const muted = state.muted;
  dom.btnStageMute.setAttribute("aria-pressed", String(muted));
  dom.btnStageMute.classList.toggle("stage-btn-active", muted);
  dom.iconVolOn.hidden = muted;
  dom.iconVolOff.hidden = !muted;
  dom.labelStageMute.textContent = muted ? "已静音" : "声音";
}

function updateFullscreenButton(isFs) {
  dom.iconFsEnter.hidden = isFs;
  dom.iconFsExit.hidden = !isFs;
  dom.labelStageFullscreen.textContent = isFs ? "退出全屏" : "全屏";
}

/* ==========================================================================
   Data Loading & Filtering
   ========================================================================== */

async function loadRegistry() {
  try {
    const res = await fetch(REGISTRY_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const list = Array.isArray(data?.games) ? data.games : [];
    state.games = list.filter((g) => g && g.slug && g.title);
    renderHomeStats();
    renderFilterPills();
    syncRouteFromLocation({ replace: true });
  } catch (err) {
    console.error("Failed to load games/registry.json:", err);
    dom.homeStatText.textContent = "清单读取失败";
    dom.gamesGrid.innerHTML = "";
    dom.emptyState.hidden = false;
    dom.emptyStateTitle.textContent = "无法读取游戏清单 (games/registry.json)";
    dom.emptyStateDesc.textContent =
      window.location.protocol === "file:"
        ? "浏览器出于安全策略禁止直接以 file:// 方式读取 JSON。请在仓库目录运行 npm run dev 后打开本地预览地址。"
        : "请检查 games/registry.json 是否存在且格式有效（可运行 npm run sync 重新生成）。";
    dom.btnResetFilters.hidden = true;
  }
}

function getGamePlatform(game) {
  return (game.inspiration?.platform || "原创").trim();
}

function getSearchMatchMeta(game, rawQuery) {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { matched: true, hitType: null, snippet: "" };

  const title = (game.title || "").toLowerCase();
  const summary = (game.summary || "").toLowerCase();
  const tags = (game.tags || []).join(" ").toLowerCase();
  const platform = getGamePlatform(game).toLowerCase();
  const author = (game.inspiration?.author || "").toLowerCase();
  const quote = (game.inspiration?.quote || "").toLowerCase();
  const note = (game.inspiration?.note || "").toLowerCase();

  if (title.includes(q)) return { matched: true, hitType: "标题命中", snippet: game.summary || "" };
  if (quote.includes(q)) return { matched: true, hitType: "灵感原句", snippet: game.inspiration.quote };
  if (author.includes(q) || platform.includes(q)) {
    return {
      matched: true,
      hitType: "来源命中",
      snippet: [game.inspiration?.platform, game.inspiration?.author].filter(Boolean).join(" · "),
    };
  }
  if (tags.includes(q)) {
    return { matched: true, hitType: "标签命中", snippet: (game.tags || []).join(" / ") };
  }
  if (summary.includes(q) || note.includes(q)) {
    return { matched: true, hitType: "简介命中", snippet: game.summary || game.inspiration?.note || "" };
  }
  return { matched: false, hitType: null, snippet: "" };
}

function getFilteredGames() {
  const history = getPlayHistory();
  const filtered = state.games.filter((game) => {
    if (
      state.activePlatform !== "ALL" &&
      getGamePlatform(game) !== state.activePlatform
    ) {
      return false;
    }
    return getSearchMatchMeta(game, state.query).matched;
  });

  const sorted = [...filtered];
  if (state.sortBy === "oldest") {
    sorted.sort(
      (a, b) =>
        (a.issue || 0) - (b.issue || 0) ||
        String(a.createdAt || "").localeCompare(String(b.createdAt || ""))
    );
  } else if (state.sortBy === "unplayed") {
    sorted.sort((a, b) => {
      const aPlayed = Boolean(history[a.slug]);
      const bPlayed = Boolean(history[b.slug]);
      if (aPlayed !== bPlayed) return aPlayed ? 1 : -1;
      return (b.issue || 0) - (a.issue || 0);
    });
  } else {
    sorted.sort(
      (a, b) =>
        (b.issue || 0) - (a.issue || 0) ||
        String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
    );
  }
  return sorted;
}

/* ==========================================================================
   Home View Rendering
   ========================================================================== */

function renderHomeStats() {
  const count = state.games.length;
  dom.homeStatText.textContent = `独立更新 · ${count} 个作品`;
}

function renderFilterPills() {
  const counts = new Map();
  for (const g of state.games) {
    const p = getGamePlatform(g);
    counts.set(p, (counts.get(p) || 0) + 1);
  }
  const platforms = [...counts.entries()].sort((a, b) => b[1] - a[1]);

  const buttons = [
    { key: "ALL", label: "全部作品", count: state.games.length },
    ...platforms.map(([name, count]) => ({ key: name, label: name, count })),
  ];

  dom.filterPills.innerHTML = buttons
    .map(
      (item) => `
      <button
        type="button"
        class="pill ${state.activePlatform === item.key ? "is-active" : ""}"
        data-platform="${escapeHtml(item.key)}"
        role="tab"
        aria-selected="${state.activePlatform === item.key}"
      >
        <span>${escapeHtml(item.label)}</span>
        <span class="pill-count">${item.count}</span>
      </button>
    `
    )
    .join("");
}

function renderGallery() {
  const list = getFilteredGames();
  const history = getPlayHistory();

  if (list.length === 0) {
    dom.gamesGrid.innerHTML = "";
    dom.emptyState.hidden = false;
    dom.btnResetFilters.hidden = false;
    if (state.games.length === 0) {
      dom.emptyStateTitle.textContent = "作品库暂时还是空的";
      dom.emptyStateDesc.textContent =
        "运行 npm run new-game <slug> 创建你的第一款 HTML 小游戏，然后运行 npm run sync 即可自动展示。";
      dom.btnResetFilters.hidden = true;
    } else {
      dom.emptyStateTitle.textContent = "没有找到匹配的小游戏";
      dom.emptyStateDesc.textContent = "试试调整关键词或切换灵感来源筛选。";
    }
    return;
  }

  dom.emptyState.hidden = true;

  dom.gamesGrid.innerHTML = list
    .map((game) => {
      const coverSrc = resolveGameAsset(game.slug, game.cover || "cover.svg");
      const previewSrc = game.preview
        ? resolveGameAsset(game.slug, game.preview)
        : "";
      const played = history[game.slug];
      const platform = getGamePlatform(game);
      const author = game.inspiration?.author || "";
      const shotCount = Array.isArray(game.inspiration?.screenshots)
        ? game.inspiration.screenshots.length
        : 0;
      const quoteText =
        game.inspiration?.quote ||
        (shotCount > 0 ? `附 ${shotCount} 张灵感来源截图` : "点击查看玩法与灵感记录");

      return `
        <article class="game-card" data-slug="${escapeHtml(game.slug)}">
          <div class="card-cover-wrap js-open-game" data-slug="${escapeHtml(game.slug)}" role="button" tabindex="0" aria-label="试玩 ${escapeHtml(game.title)}">
            <img
              class="card-cover"
              src="${escapeHtml(coverSrc)}"
              data-cover="${escapeHtml(coverSrc)}"
              ${previewSrc ? `data-preview="${escapeHtml(previewSrc)}"` : ""}
              alt="${escapeHtml(game.title)} 封面"
              loading="lazy"
            />
            <div class="card-cover-badges">
              <span class="card-issue-pill">${escapeHtml(formatIssue(game.issue))}${
                game.createdAt ? ` · ${escapeHtml(formatDateMonth(game.createdAt))}` : ""
              }</span>
              ${
                played
                  ? `<span class="card-played-pill" title="${escapeHtml(
                      formatRelativeTime(played.lastPlayedAt)
                    )}">✓ 已玩过</span>`
                  : ""
              }
            </div>
            <div class="card-hover-cta" aria-hidden="true">
              <span class="card-hover-pill">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
                  <path d="M8 5.5v13l10-6.5-10-6.5Z"></path>
                </svg>
                立即试玩
              </span>
            </div>
          </div>

          <div class="card-body">
            <div class="card-meta-row">
              <span class="card-source">
                <span class="source-tag">${escapeHtml(platform)}</span>
                ${author ? `<span>${escapeHtml(author)}</span>` : ""}
              </span>
              ${
                game.duration
                  ? `<span class="card-duration">${escapeHtml(game.duration)}</span>`
                  : ""
              }
            </div>

            <h2 class="card-title js-open-game" data-slug="${escapeHtml(game.slug)}">
              ${escapeHtml(game.title)}
            </h2>

            <p class="card-summary">${escapeHtml(game.summary || "")}</p>

            <div class="card-inspiration-teaser">
              <div class="teaser-label">
                <span>灵感溯源</span>
                ${shotCount > 0 ? `<span class="mono">附图 ×${shotCount}</span>` : ""}
              </div>
              <p class="teaser-quote">${escapeHtml(quoteText)}</p>
            </div>

            <div class="card-actions">
              <button
                type="button"
                class="btn btn-primary btn-sm js-open-game"
                data-slug="${escapeHtml(game.slug)}"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 5.5v13l10-6.5-10-6.5Z"></path>
                </svg>
                <span>立即试玩</span>
              </button>
              <button
                type="button"
                class="btn btn-sm js-open-inspiration"
                data-slug="${escapeHtml(game.slug)}"
                title="查看灵感截图与出处"
              >
                灵感出处
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");

  bindCardHoverPreviews();
}

function bindCardHoverPreviews() {
  dom.gamesGrid.querySelectorAll(".card-cover[data-preview]").forEach((img) => {
    const card = img.closest(".game-card");
    if (!card) return;
    const cover = img.dataset.cover;
    const preview = img.dataset.preview;
    card.addEventListener("mouseenter", () => {
      if (preview && img.src !== preview) img.src = preview;
    });
    card.addEventListener("mouseleave", () => {
      if (cover && img.src !== cover) img.src = cover;
    });
  });
}

/* ==========================================================================
   Search Popover (Recent Played + Tags + Live Inspiration Penetration)
   ========================================================================== */

function renderSearchPopover() {
  const q = state.query.trim();
  const sections = [];

  if (q) {
    const hits = state.games
      .map((game) => ({ game, meta: getSearchMatchMeta(game, q) }))
      .filter((x) => x.meta.matched)
      .slice(0, 6);

    if (hits.length > 0) {
      sections.push(`
        <div class="popover-section">
          <div class="popover-heading">
            <span>匹配作品 (${hits.length})</span>
          </div>
          <div class="popover-list">
            ${hits
              .map(
                ({ game, meta }) => `
              <button type="button" class="popover-item js-popover-open" data-slug="${escapeHtml(game.slug)}">
                <span class="popover-item-main">
                  <span class="popover-item-title">${escapeHtml(formatIssue(game.issue))} ${escapeHtml(game.title)}</span>
                  <span class="popover-item-sub">${escapeHtml(meta.snippet)}</span>
                </span>
                ${meta.hitType ? `<span class="popover-badge">${escapeHtml(meta.hitType)}</span>` : ""}
              </button>
            `
              )
              .join("")}
          </div>
        </div>
      `);
    } else {
      sections.push(`
        <div class="popover-section">
          <div class="popover-heading"><span>无直接命中</span></div>
          <p style="font-size:12.5px;color:var(--text-muted);padding:4px;">试试搜索平台名（如贴吧、原创）或玩法关键词。</p>
        </div>
      `);
    }
  } else {
    const recent = getRecentSlugs(4)
      .map((entry) => ({
        entry,
        game: state.games.find((g) => g.slug === entry.slug),
      }))
      .filter((x) => Boolean(x.game));

    if (recent.length > 0) {
      sections.push(`
        <div class="popover-section">
          <div class="popover-heading">
            <span>最近游玩（仅本机记录）</span>
            <button type="button" class="popover-action js-clear-history">清空</button>
          </div>
          <div class="popover-list">
            ${recent
              .map(
                ({ entry, game }) => `
              <button type="button" class="popover-item js-popover-open" data-slug="${escapeHtml(game.slug)}">
                <span class="popover-item-main">
                  <span class="popover-item-title">${escapeHtml(formatIssue(game.issue))} ${escapeHtml(game.title)}</span>
                  <span class="popover-item-sub">${escapeHtml(formatRelativeTime(entry.lastPlayedAt))} · 已玩 ${entry.count} 次</span>
                </span>
                <span class="popover-badge">继续</span>
              </button>
            `
              )
              .join("")}
          </div>
        </div>
      `);
    }

    const tagSet = new Set();
    state.games.forEach((g) => {
      if (g.inspiration?.platform) tagSet.add(g.inspiration.platform);
      (g.tags || []).forEach((t) => tagSet.add(t));
    });
    const chips = [...tagSet].slice(0, 10);

    if (chips.length > 0) {
      sections.push(`
        <div class="popover-section">
          <div class="popover-heading"><span>快捷检索</span></div>
          <div class="popover-chips">
            ${chips
              .map(
                (chip) =>
                  `<button type="button" class="popover-chip js-popover-chip" data-term="${escapeHtml(chip)}">${escapeHtml(chip)}</button>`
              )
              .join("")}
          </div>
        </div>
      `);
    }
  }

  dom.searchPopover.innerHTML = sections.join("");
  dom.searchPopover.hidden = sections.length === 0;
}

function closeSearchPopover() {
  dom.searchPopover.hidden = true;
}

/* ==========================================================================
   Detail View Rendering & Navigation
   ========================================================================== */

function getSortedGamesForNav() {
  return [...state.games].sort((a, b) => (b.issue || 0) - (a.issue || 0));
}

function openDetailView(slug, options = {}) {
  const game = state.games.find((g) => g.slug === slug);
  if (!game) {
    showToast("未找到该作品，已返回作品库");
    navigateHome({ replace: true });
    return;
  }

  state.currentSlug = game.slug;
  recordPlay(game.slug);

  if (!options.skipHistory) {
    const url = buildGameUrl(game.slug, { focus: options.focus });
    if (options.replace) {
      window.history.replaceState({ slug: game.slug }, "", url);
    } else {
      window.history.pushState({ slug: game.slug }, "", url);
    }
  }

  dom.viewHome.hidden = true;
  dom.viewDetail.hidden = false;
  closeSearchPopover();

  document.title = `${game.title} · EveryDayGame`;

  // Stage setup
  stage.load(game, { theme: state.theme, muted: state.muted });
  dom.btnStageNewtab.href = resolveGameAsset(game.slug, game.entry || "index.html");
  updateMuteUI();
  updateFullscreenButton(stage.isFullscreen());

  // Prev / Next navigation state
  const navList = getSortedGamesForNav();
  const idx = navList.findIndex((g) => g.slug === game.slug);
  const prevGame = idx > 0 ? navList[idx - 1] : null;
  const nextGame = idx >= 0 && idx < navList.length - 1 ? navList[idx + 1] : null;

  dom.btnPrevGame.disabled = !prevGame;
  dom.btnPrevGame.dataset.targetSlug = prevGame?.slug || "";
  dom.btnNextGame.disabled = !nextGame;
  dom.btnNextGame.dataset.targetSlug = nextGame?.slug || "";

  renderDetailInfo(game);
  window.scrollTo({ top: 0, behavior: "instant" });

  if (options.focus === "inspiration") {
    window.requestAnimationFrame(() => {
      const target = document.getElementById("inspiration-section");
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
}

function renderDetailInfo(game) {
  const inspiration = game.inspiration || {};
  const platform = getGamePlatform(game);
  const screenshots = Array.isArray(inspiration.screenshots)
    ? inspiration.screenshots.map((shot) =>
        typeof shot === "string"
          ? { src: resolveGameAsset(game.slug, shot), caption: "" }
          : {
              src: resolveGameAsset(game.slug, shot.src),
              caption: shot.caption || "",
            }
      )
    : [];

  const controls = Array.isArray(game.controls) ? game.controls : [];
  const badges = [
    game.tech,
    game.duration,
    ...(Array.isArray(game.tags) ? game.tags.slice(0, 3) : []),
  ].filter(Boolean);

  dom.detailInfo.innerHTML = `
    <div>
      <div class="detail-meta-top">
        <span class="detail-issue">${escapeHtml(formatIssue(game.issue))}${
          game.createdAt ? ` · ${escapeHtml(formatDateMonth(game.createdAt))}` : ""
        }</span>
        <div class="detail-badges">
          ${badges.map((b) => `<span class="meta-chip">${escapeHtml(b)}</span>`).join("")}
        </div>
      </div>
      <h1 class="detail-title">${escapeHtml(game.title)}</h1>
    </div>

    ${game.summary ? `<p class="detail-summary">${escapeHtml(game.summary)}</p>` : ""}

    <hr class="info-divider" />

    <section class="info-block" aria-label="玩法与操作">
      <div class="info-block-header">
        <h2 class="info-block-title">玩法与操作</h2>
      </div>
      <p class="gameplay-text">${escapeHtml(
        game.howToPlay || "点击左侧游戏画面即可开始试玩。"
      )}</p>
      ${
        controls.length > 0
          ? `
        <div class="controls-list">
          ${controls
            .map(
              (c) => `
            <span class="control-item">
              <span class="kbd">${escapeHtml(c.keys)}</span>
              <span>${escapeHtml(c.action)}</span>
            </span>
          `
            )
            .join("")}
        </div>
      `
          : ""
      }
    </section>

    <hr class="info-divider" />

    <section class="info-block" id="inspiration-section" aria-label="灵感来源">
      <div class="info-block-header">
        <h2 class="info-block-title">灵感来源</h2>
        ${
          inspiration.sourceUrl
            ? `
          <a
            class="source-link"
            href="${escapeHtml(inspiration.sourceUrl)}"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>查看原帖</span>
            <span aria-hidden="true">↗</span>
          </a>
        `
            : ""
        }
      </div>

      <div class="inspiration-head">
        <div class="inspiration-author-row">
          <span class="source-tag">${escapeHtml(platform)}</span>
          ${inspiration.author ? `<span>${escapeHtml(inspiration.author)}</span>` : ""}
          ${inspiration.date ? `<span class="mono" style="color:var(--text-muted);font-size:12px;">· ${escapeHtml(inspiration.date)}</span>` : ""}
        </div>
      </div>

      <div class="inspiration-frame">
        ${
          screenshots.length > 0
            ? `
          <div class="screenshots-stack">
            ${screenshots
              .map(
                (shot, i) => `
              <div>
                <button
                  type="button"
                  class="shot-card js-open-lightbox"
                  data-shot-index="${i}"
                  aria-label="点击放大查看灵感截图 ${i + 1}"
                >
                  <img
                    class="shot-img"
                    src="${escapeHtml(shot.src)}"
                    alt="${escapeHtml(shot.caption || `${game.title} 灵感来源截图 ${i + 1}`)}"
                    loading="lazy"
                  />
                  <span class="shot-zoom-badge">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7"></circle>
                      <path d="m20 20-3.5-3.5M11 8v6M8 11h6"></path>
                    </svg>
                    放大原图
                  </span>
                </button>
                ${
                  shot.caption
                    ? `<p class="shot-caption">${escapeHtml(shot.caption)}</p>`
                    : ""
                }
              </div>
            `
              )
              .join("")}
          </div>
        `
            : ""
        }

        ${
          inspiration.quote
            ? `<blockquote class="inspiration-quote-box">${escapeHtml(
                inspiration.quote
              )}</blockquote>`
            : ""
        }

        ${
          inspiration.note
            ? `<p class="inspiration-note">${escapeHtml(inspiration.note)}</p>`
            : ""
        }

        ${
          screenshots.length === 0 && !inspiration.quote && !inspiration.note
            ? `<p class="inspiration-note">这个点子直接来自日常随想，暂未附带原帖截图。</p>`
            : ""
        }
      </div>
    </section>
  `;

  // Bind screenshot lightbox triggers
  dom.detailInfo.querySelectorAll(".js-open-lightbox").forEach((btn) => {
    btn.addEventListener("click", () => {
      const index = Number(btn.dataset.shotIndex) || 0;
      openLightbox(screenshots, index);
    });
  });
}

function navigateHome(options = {}) {
  state.currentSlug = null;
  stage.unload();
  closeLightbox();

  if (!options.skipHistory) {
    const url = buildGameUrl(null);
    if (options.replace) {
      window.history.replaceState({}, "", url);
    } else {
      window.history.pushState({}, "", url);
    }
  }

  dom.viewDetail.hidden = true;
  dom.viewHome.hidden = false;
  document.title = "EveryDayGame · 脑洞小游戏收藏馆";
  renderGallery();
}

function syncRouteFromLocation(options = {}) {
  const slug = getGameSlugFromLocation();
  if (slug) {
    openDetailView(slug, {
      skipHistory: options.skipHistory,
      replace: options.replace,
      focus: getFocusSectionFromLocation(),
    });
  } else {
    navigateHome({ skipHistory: true });
  }
}

function openRandomGame() {
  if (state.games.length === 0) return;
  const pool =
    state.games.length > 1 && state.currentSlug
      ? state.games.filter((g) => g.slug !== state.currentSlug)
      : state.games;
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  if (chosen) {
    openDetailView(chosen.slug);
  }
}

/* ==========================================================================
   Lightbox Modal
   ========================================================================== */

function openLightbox(items, index = 0) {
  if (!items || items.length === 0) return;
  state.lightbox.open = true;
  state.lightbox.items = items;
  state.lightbox.index = Math.max(0, Math.min(index, items.length - 1));
  renderLightbox();
  dom.lightbox.hidden = false;
  document.body.style.overflow = "hidden";
}

function renderLightbox() {
  const { items, index } = state.lightbox;
  const current = items[index];
  if (!current) return;

  dom.lightboxImg.src = current.src;
  dom.lightboxImg.alt = current.caption || `灵感截图 ${index + 1}`;
  dom.lightboxCounter.textContent = `${index + 1} / ${items.length}`;

  if (current.caption) {
    dom.lightboxCaption.textContent = current.caption;
    dom.lightboxCaption.hidden = false;
  } else {
    dom.lightboxCaption.hidden = true;
  }

  const hasMulti = items.length > 1;
  dom.lightboxPrev.hidden = !hasMulti;
  dom.lightboxNext.hidden = !hasMulti;
}

function stepLightbox(delta) {
  if (!state.lightbox.open || state.lightbox.items.length <= 1) return;
  const len = state.lightbox.items.length;
  state.lightbox.index = (state.lightbox.index + delta + len) % len;
  renderLightbox();
}

function closeLightbox() {
  if (!state.lightbox.open) return;
  state.lightbox.open = false;
  dom.lightbox.hidden = true;
  document.body.style.overflow = "";
}

/* ==========================================================================
   Event Wiring
   ========================================================================== */

function bindEvents() {
  // Platform shortcut hint
  dom.searchKbd.textContent = isMacPlatform() ? "⌘K" : "Ctrl K";

  // Theme toggles (Home & Detail)
  document.querySelectorAll(".js-theme-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = state.theme === "dark" ? "light" : "dark";
      applyThemeUI(next);
      showToast(next === "dark" ? "已切换至夜间配色（暗室暖炭）" : "已切换至明亮配色（暖白策展）");
    });
  });

  // Brand link
  dom.brandHomeLink.addEventListener("click", (e) => {
    e.preventDefault();
    state.activePlatform = "ALL";
    state.query = "";
    dom.searchInput.value = "";
    dom.searchClear.hidden = true;
    renderFilterPills();
    navigateHome();
  });

  // Search input
  dom.searchInput.addEventListener("focus", () => {
    renderSearchPopover();
  });

  dom.searchInput.addEventListener("input", () => {
    state.query = dom.searchInput.value;
    dom.searchClear.hidden = !state.query;
    renderGallery();
    renderSearchPopover();
  });

  dom.searchClear.addEventListener("click", () => {
    state.query = "";
    dom.searchInput.value = "";
    dom.searchClear.hidden = true;
    renderGallery();
    renderSearchPopover();
    dom.searchInput.focus();
  });

  // Popover delegation
  dom.searchPopover.addEventListener("click", (e) => {
    const openBtn = e.target.closest(".js-popover-open");
    if (openBtn) {
      openDetailView(openBtn.dataset.slug);
      return;
    }
    const chipBtn = e.target.closest(".js-popover-chip");
    if (chipBtn) {
      const term = chipBtn.dataset.term || "";
      state.query = term;
      dom.searchInput.value = term;
      dom.searchClear.hidden = !term;
      renderGallery();
      renderSearchPopover();
      return;
    }
    if (e.target.closest(".js-clear-history")) {
      clearPlayHistory();
      renderGallery();
      renderSearchPopover();
      showToast("已清空本机游玩记录");
    }
  });

  // Click outside search closes popover
  document.addEventListener("click", (e) => {
    if (!dom.searchWrap.contains(e.target)) {
      closeSearchPopover();
    }
  });

  // Filter pills
  dom.filterPills.addEventListener("click", (e) => {
    const btn = e.target.closest(".pill[data-platform]");
    if (!btn) return;
    state.activePlatform = btn.dataset.platform;
    renderFilterPills();
    renderGallery();
  });

  // Sort select
  dom.sortSelect.addEventListener("change", () => {
    state.sortBy = dom.sortSelect.value;
    renderGallery();
  });

  // Reset filters
  dom.btnResetFilters.addEventListener("click", () => {
    state.activePlatform = "ALL";
    state.query = "";
    state.sortBy = "newest";
    dom.searchInput.value = "";
    dom.searchClear.hidden = true;
    dom.sortSelect.value = "newest";
    renderFilterPills();
    renderGallery();
  });

  // Random buttons
  dom.btnRandomHome.addEventListener("click", openRandomGame);
  dom.btnRandomDetail.addEventListener("click", openRandomGame);

  // Gallery card clicks
  dom.gamesGrid.addEventListener("click", (e) => {
    const inspBtn = e.target.closest(".js-open-inspiration");
    if (inspBtn) {
      openDetailView(inspBtn.dataset.slug, { focus: "inspiration" });
      return;
    }
    const openEl = e.target.closest(".js-open-game");
    if (openEl) {
      openDetailView(openEl.dataset.slug);
    }
  });

  dom.gamesGrid.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const coverEl = e.target.closest(".card-cover-wrap.js-open-game");
    if (coverEl) {
      e.preventDefault();
      openDetailView(coverEl.dataset.slug);
    }
  });

  // Detail nav buttons
  dom.btnBackHome.addEventListener("click", () => navigateHome());

  dom.btnPrevGame.addEventListener("click", () => {
    const slug = dom.btnPrevGame.dataset.targetSlug;
    if (slug) openDetailView(slug);
  });

  dom.btnNextGame.addEventListener("click", () => {
    const slug = dom.btnNextGame.dataset.targetSlug;
    if (slug) openDetailView(slug);
  });

  // Stage toolbar buttons
  dom.btnStageRestart.addEventListener("click", () => {
    stage.restart();
    showToast("已重新加载游戏");
  });

  dom.btnStageMute.addEventListener("click", () => {
    state.muted = !state.muted;
    setMuted(state.muted);
    stage.setMuted(state.muted);
    updateMuteUI();
    showToast(state.muted ? "已静音" : "已恢复声音");
  });

  dom.btnStageShare.addEventListener("click", async () => {
    if (!state.currentSlug) return;
    const shareUrl = buildGameUrl(state.currentSlug);
    try {
      await copyText(shareUrl);
      showToast("作品链接已复制，发给朋友直接开玩");
    } catch {
      showToast("复制失败，请手动复制地址栏链接");
    }
  });

  dom.btnStageFullscreen.addEventListener("click", async () => {
    try {
      await stage.toggleFullscreen();
    } catch {
      showToast("当前浏览器不支持全屏，可点击「独立窗口」游玩");
    }
  });

  // Lightbox controls
  dom.lightboxClose.addEventListener("click", closeLightbox);
  dom.lightboxPrev.addEventListener("click", () => stepLightbox(-1));
  dom.lightboxNext.addEventListener("click", () => stepLightbox(1));
  dom.lightbox.addEventListener("click", (e) => {
    if (e.target === dom.lightbox) closeLightbox();
  });

  // Browser back / forward
  window.addEventListener("popstate", () => {
    syncRouteFromLocation({ skipHistory: true });
  });

  // Global keyboard shortcuts (inactive when focused inside game iframe or input)
  document.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();

    // Lightbox keys take highest priority
    if (state.lightbox.open) {
      if (key === "escape") {
        e.preventDefault();
        closeLightbox();
      } else if (key === "arrowleft") {
        e.preventDefault();
        stepLightbox(-1);
      } else if (key === "arrowright") {
        e.preventDefault();
        stepLightbox(1);
      }
      return;
    }

    // Cmd/Ctrl + K opens search on home
    if ((e.metaKey || e.ctrlKey) && key === "k") {
      e.preventDefault();
      if (state.currentSlug) {
        navigateHome();
      }
      dom.searchInput.focus();
      dom.searchInput.select();
      renderSearchPopover();
      return;
    }

    if (isEditableElement(document.activeElement)) {
      if (key === "escape") {
        closeSearchPopover();
        dom.searchInput.blur();
      }
      return;
    }

    // Detail-view shortcuts
    if (state.currentSlug) {
      if (key === "escape" && !stage.isFullscreen()) {
        e.preventDefault();
        navigateHome();
      } else if (key === "j" && dom.btnPrevGame.dataset.targetSlug) {
        e.preventDefault();
        openDetailView(dom.btnPrevGame.dataset.targetSlug);
      } else if (key === "k" && dom.btnNextGame.dataset.targetSlug) {
        e.preventDefault();
        openDetailView(dom.btnNextGame.dataset.targetSlug);
      } else if (key === "r" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        stage.restart();
        showToast("已重新加载游戏");
      } else if (key === "m") {
        e.preventDefault();
        dom.btnStageMute.click();
      } else if (key === "f" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        dom.btnStageFullscreen.click();
      }
    }
  });
}

/* ==========================================================================
   Bootstrap
   ========================================================================== */

applyThemeUI(state.theme);
updateMuteUI();
bindEvents();
loadRegistry();
