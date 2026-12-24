/**
 * 怒下头骨 (Skull Dice) — Diegetic Occult Tabletop UI Controller
 * Pure native DOM + CSS module. Zero frameworks, zero rounded plastic web buttons.
 * Non-interfering pointer-events discipline over the 3D Three.js canvas.
 */

import { getTarotCardDataURL, getItemEmblemDataURL } from './art-assets.js';
import { audio } from './audio.js';
import { formatPlayTime, formatStageLabel } from './records-store.js';

// ============================================================================
// Constants & Helpers
// ============================================================================

const ROMAN_MAP = [
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I'],
];

function toRoman(num) {
  let n = Math.max(1, Math.min(39, Math.trunc(Number(num) || 1)));
  let out = '';
  for (let i = 0; i < ROMAN_MAP.length; i++) {
    while (n >= ROMAN_MAP[i][0]) {
      out += ROMAN_MAP[i][1];
      n -= ROMAN_MAP[i][0];
    }
  }
  return out;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMult(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '1';
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r);
}

function safeTarotUrl(card, state = 'idle') {
  try {
    return getTarotCardDataURL(card, state) || '';
  } catch {
    return '';
  }
}

function safeItemUrl(item) {
  try {
    const motif = typeof item === 'string' ? item : (item?.motif || item?.icon || item?.id || 'default');
    return getItemEmblemDataURL(motif) || '';
  } catch {
    return '';
  }
}

function getCardKind(card) {
  if (!card) return 'unknown';
  const k = card.kind || card.type;
  if (k === 'buff' || k === 'debuff' || k === 'item') return k;
  if (k === 'burn' || k === 'service' || k === 'altar' || k === 'purge') return 'burn';
  if (Array.isArray(card.usablePhases)) return 'item';
  return 'buff';
}

function classifyPriceTone(text, explicitTone = null) {
  if (explicitTone) {
    const t = String(explicitTone).toLowerCase();
    if (t === 'blocked' || t === 'insufficient' || t === 'full' || t === 'error' || t === 'danger') return 'blocked';
    if (t === 'sold' || t === 'muted' || t === 'empty') return 'sold';
    if (t === 'burn' || t === 'ember' || t === 'fire') return 'burn';
    if (t === 'buy' || t === 'affordable' || t === 'gold' || t === 'ok') return 'buy';
  }
  const s = String(text || '');
  if (/已售|售罄|已焚毕|已空|已用尽/.test(s)) return 'sold';
  if (/不足|已满|槽满|无法|不可|暂无可焚/.test(s)) return 'blocked';
  if (/焚|铜炉|黑焰|祭坛/.test(s)) return 'burn';
  return 'buy';
}

function looksLikePriceLine(str) {
  if (!str) return false;
  return /✦|筹码|点击购入|筹码不足|道具槽已满|已售|售罄|投入铜炉|焚毁/.test(String(str));
}

// Pip positions on a 3x3 grid (indices 0..8) for standard dice faces 1..6
const PIP_LAYOUTS = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

// Canonical 6-dice visual examples for the Bobing + Modified pattern compendium (0 = any die)
const PATTERN_DICE_EXAMPLES = {
  chajinhua: [4, 4, 4, 4, 1, 1],
  mantanghong: [4, 4, 4, 4, 4, 4],
  biandijin: [1, 1, 1, 1, 1, 1],
  heiliubo: [6, 6, 6, 6, 6, 6],
  wuhong: [4, 4, 4, 4, 4, 0],
  wuzidengke: [5, 5, 5, 5, 5, 0],
  sihong: [4, 4, 4, 4, 0, 0],
  duitang: [1, 2, 3, 4, 5, 6],
  sanhong: [4, 4, 4, 0, 0, 0],
  sijin: [3, 3, 3, 3, 0, 0],
  erju: [4, 4, 0, 0, 0, 0],
  sanlian: [5, 5, 5, 0, 0, 0],
  yixiu: [4, 0, 0, 0, 0, 0],
  candian: [6, 5, 3, 2, 1, 0],
};

const FALLBACK_PATTERNS = [
  { id: 'chajinhua', name: '插金花', isZhuangyuan: true, baseChips: 288, requirement: '4 颗红 4 + 2 颗 1 点' },
  { id: 'mantanghong', name: '满堂红', isZhuangyuan: true, baseChips: 258, requirement: '6 颗红 4' },
  { id: 'biandijin', name: '遍地锦', isZhuangyuan: true, baseChips: 208, requirement: '6 颗 1 点' },
  { id: 'heiliubo', name: '黑六勃', isZhuangyuan: true, baseChips: 168, requirement: '6 颗相同非 4/非 1 点' },
  { id: 'wuhong', name: '五红', isZhuangyuan: true, baseChips: 128, requirement: '5 颗红 4' },
  { id: 'wuzidengke', name: '五子登科', isZhuangyuan: true, baseChips: 108, requirement: '5 颗相同非 4 点' },
  { id: 'sihong', name: '四红', isZhuangyuan: true, baseChips: 88, requirement: '4 颗红 4' },
  { id: 'duitang', name: '对堂', isZhuangyuan: false, baseChips: 68, requirement: '1~6 顺子各 1 颗' },
  { id: 'sanhong', name: '三红', isZhuangyuan: false, baseChips: 38, requirement: '3 颗红 4' },
  { id: 'sijin', name: '四进', isZhuangyuan: false, baseChips: 28, requirement: '4 颗相同非 4 点' },
  { id: 'erju', name: '二举', isZhuangyuan: false, baseChips: 18, requirement: '2 颗红 4' },
  { id: 'sanlian', name: '三连', isZhuangyuan: false, baseChips: 16, requirement: '3 颗相同非 4 点' },
  { id: 'yixiu', name: '一秀', isZhuangyuan: false, baseChips: 8, requirement: '1 颗红 4' },
  { id: 'candian', name: '残点', isZhuangyuan: false, baseChips: 0, requirement: '未成牌型按选中点数之和计分' },
];

function renderMiniDieHTML(face) {
  if (!face || face < 1 || face > 6) {
    return `<span class="mini-die mini-die--any" aria-hidden="true">·</span>`;
  }
  const activeSet = new Set(PIP_LAYOUTS[face] || []);
  const extraClass = face === 4 ? ' mini-die--four' : face === 1 ? ' mini-die--one' : '';
  let cells = '';
  for (let i = 0; i < 9; i++) {
    cells += activeSet.has(i) ? `<span class="mini-die__pip"></span>` : `<span></span>`;
  }
  return `<span class="mini-die${extraClass}" aria-hidden="true">${cells}</span>`;
}

function triggerClassRestart(el, className) {
  if (!el) return;
  el.classList.remove(className);
  // Force reflow so rapid Balatro-style ticks always restart CSS spring keyframes
  void el.offsetWidth;
  el.classList.add(className);
}

// ============================================================================
// GameUI Controller
// ============================================================================

export class GameUI {
  constructor(rootEl = null) {
    this.root = rootEl || document.getElementById('ui-root');
    if (!this.root) {
      this.root = document.createElement('div');
      this.root.id = 'ui-root';
      document.body.appendChild(this.root);
    }
    this.root.classList.add('ui-root');

    this._speedMult = 1;
    this._muted = false;
    this._cachedPatterns = null;

    this._hudPrev = { gold: null, playerScore: null, opponentScore: null };
    this._scoreState = { chips: 0, mult: 1, total: 0 };

    this._subtitleTimer = null;
    this._subtitleHoldTimer = null;
    this._subtitleResolve = null;

    this._titleKeyHandler = null;
    this._rulesEscHandler = null;
    this._burnEscHandler = null;
    this._flashTimer = null;
    this._shakeTimer = null;

    this._utilCallbacks = { onRules: null, onSpeed: null, onMute: null };
    this._popupJitterIdx = 0;

    // Shop chrome & in-place burn mode state
    this._burnCardMode = false;
    this._onCancelBurn = null;
    this._shopCancelBurn = null;
    this._shopLeaveCb = null;

    // Pinned touch tooltip state (zero impact on desktop mouse hover)
    this._tooltipPinned = false;
    this._tooltipAnchorEl = null;
    this._tooltipDismissCb = null;
    this._tooltipActionCb = null;
    this._tooltipOutsideTimer = null;
    this._tooltipOutsideHandler = null;

    this._buildBaseDOM();
    this._bindGlobalHoverAudio();
  }

  _buildBaseDOM() {
    this.root.innerHTML = '';

    // 1. Permanent CRT Film & Vignette Overlay + Screen Flash
    this.crtOverlay = document.createElement('div');
    this.crtOverlay.className = 'crt-overlay';
    this.root.appendChild(this.crtOverlay);

    this.flashEl = document.createElement('div');
    this.flashEl.className = 'screen-flash';
    this.root.appendChild(this.flashEl);

    // 2. Four-Corner Compact HUD Layer
    this.hudLayer = document.createElement('div');
    this.hudLayer.className = 'hud-layer';
    this.hudLayer.innerHTML = `
      <div class="hud-tl">
        <div class="hud-meta-row">
          <div class="brass-panel hud-round-plate">
            <div class="brass-panel__inner">
              <span class="hud-round-plate__dot">◆</span>
              <span data-hud="roundText">第 I 局 · 1/3 轮</span>
            </div>
          </div>
          <div class="brass-panel hud-gold-plate" data-hud="goldPlate">
            <div class="brass-panel__inner">
              <span>✦</span>
              <span class="mono-num" data-hud="gold">0</span>
            </div>
          </div>
        </div>

        <div class="brass-panel opp-score-plate" data-hud="oppPlate">
          <div class="brass-panel__inner">
            <span class="opp-score-label">
              <span class="opp-eyes-mark" aria-hidden="true"><i></i><i></i></span>
              <span>暗影总分</span>
            </span>
            <span class="opp-score-value mono-num" data-hud="oppScore">--</span>
          </div>
        </div>

        <div class="card-tray-wrap">
          <div class="card-tray" data-tray="opponent"></div>
        </div>
      </div>

      <div class="hud-tr">
        <button type="button" class="brass-btn brass-btn--sm util-btn" data-util="pool">牌池</button>
        <button type="button" class="brass-btn brass-btn--sm util-btn" data-util="records">战绩</button>
        <button type="button" class="brass-btn brass-btn--sm util-btn" data-util="rules">
          <span>规则图鉴</span>
          <span class="util-btn__key">[R]</span>
        </button>
        <button type="button" class="brass-btn brass-btn--sm util-btn" data-util="speed">
          <span>倍速 1×</span>
        </button>
        <button type="button" class="brass-btn brass-btn--sm util-btn" data-util="mute">
          <span>声音 开</span>
        </button>
        <details class="sound-mixer">
          <summary class="brass-btn brass-btn--sm util-btn">调音</summary>
          <div class="sound-mixer__panel">
            <label>配乐<input type="range" data-channel="music"><output></output></label>
            <label>环境<input type="range" data-channel="room"><output></output></label>
            <label>音效<input type="range" data-channel="effects"><output></output></label>
          </div>
        </details>
      </div>

      <div class="hud-bl">
        <div class="card-tray-wrap">
          <div class="card-tray-banner is-hidden" data-tray="debuffBanner">✦ 移祸江东 · 点选 1 张厄咒转赠对面</div>
          <div class="card-tray-banner card-tray-banner--burn is-hidden" data-tray="burnBanner">
            <span class="card-tray-banner__text" data-tray="burnText">🔥 焚牌祭坛 · 点选下方 1 张牌焚毁（✦ 5）</span>
            <button type="button" class="brass-btn brass-btn--sm brass-btn--crimson card-tray-banner__cancel" data-tray="burnCancel">取消</button>
          </div>
          <div class="card-tray" data-tray="player"></div>
        </div>

        <div class="brass-panel player-score-plate">
          <div class="brass-panel__inner">
            <div class="player-score-head">
              <span class="player-score-title">我方筹分</span>
              <div class="player-score-numbers">
                <span class="player-score-now mono-num" data-hud="playerScore">0</span>
                <span class="player-score-target mono-num" data-hud="targetNote"></span>
              </div>
            </div>
            <div class="score-gauge">
              <div class="score-gauge__fill" data-hud="gaugeFill"></div>
            </div>
            <div class="player-resources">
              <div class="res-slot">
                <span class="res-slot__label">余手</span>
                <span class="res-slot__val res-slot__val--hands mono-num" data-hud="handsLeft">3</span>
              </div>
              <div class="res-slot">
                <span class="res-slot__label">重掷</span>
                <span class="res-slot__val res-slot__val--rerolls mono-num" data-hud="rerollsLeft">3</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="hud-br">
        <div class="item-tray-caption">禁忌道具</div>
        <div class="item-tray" data-tray="items"></div>
      </div>
    `;
    this.root.appendChild(this.hudLayer);
    this.poolButton = this.hudLayer.querySelector('[data-util="pool"]');
    this.poolButton.addEventListener('click', () => this.onOpenPool?.());
    this.recordsButton = this.hudLayer.querySelector('[data-util="records"]');
    this.recordsButton.addEventListener('click', () => this.onOpenRecords?.());

    const mixer = this.hudLayer.querySelector('.sound-mixer');
    for (const slider of mixer.querySelectorAll('input')) {
      const key = slider.dataset.channel;
      const output = slider.nextElementSibling;
      slider.value = audio.levels[key];
      output.value = slider.value + '%';
      slider.addEventListener('input', () => {
        audio.setLevel(key, slider.valueAsNumber);
        output.value = slider.value + '%';
      });
      if (key === 'effects') slider.addEventListener('change', () => audio.playDiceLock(true));
    }
    mixer.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        mixer.open = false;
        mixer.querySelector('summary').focus();
      }
    });
    document.addEventListener('pointerdown', (e) => {
      if (mixer.open && !mixer.contains(e.target)) mixer.open = false;
    }, true);

    // Cache HUD refs
    this._hudEls = {
      roundText: this.hudLayer.querySelector('[data-hud="roundText"]'),
      goldPlate: this.hudLayer.querySelector('[data-hud="goldPlate"]'),
      gold: this.hudLayer.querySelector('[data-hud="gold"]'),
      oppPlate: this.hudLayer.querySelector('[data-hud="oppPlate"]'),
      oppScore: this.hudLayer.querySelector('[data-hud="oppScore"]'),
      playerScore: this.hudLayer.querySelector('[data-hud="playerScore"]'),
      targetNote: this.hudLayer.querySelector('[data-hud="targetNote"]'),
      gaugeFill: this.hudLayer.querySelector('[data-hud="gaugeFill"]'),
      handsLeft: this.hudLayer.querySelector('[data-hud="handsLeft"]'),
      rerollsLeft: this.hudLayer.querySelector('[data-hud="rerollsLeft"]'),
      oppTray: this.hudLayer.querySelector('[data-tray="opponent"]'),
      playerTray: this.hudLayer.querySelector('[data-tray="player"]'),
      debuffBanner: this.hudLayer.querySelector('[data-tray="debuffBanner"]'),
      burnBanner: this.hudLayer.querySelector('[data-tray="burnBanner"]'),
      burnText: this.hudLayer.querySelector('[data-tray="burnText"]'),
      burnCancel: this.hudLayer.querySelector('[data-tray="burnCancel"]'),
      itemTray: this.hudLayer.querySelector('[data-tray="items"]'),
      btnRules: this.hudLayer.querySelector('[data-util="rules"]'),
      btnSpeed: this.hudLayer.querySelector('[data-util="speed"]'),
      btnMute: this.hudLayer.querySelector('[data-util="mute"]'),
    };

    this._hudEls.burnCancel?.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.unlock();
      audio.playClick();
      this.hideCardTooltip();
      this._triggerCancelBurn();
    });

    // Default empty 3 relic slots immediately visible
    this.renderItemTray({ items: [], activePhase: null });

    // 3. Eyes Side Interactive Plaque Anchor
    this.eyesPlaqueAnchor = document.createElement('div');
    this.eyesPlaqueAnchor.className = 'eyes-plaque-anchor is-hidden';
    this.root.appendChild(this.eyesPlaqueAnchor);

    // 4. Balatro-Style Scoring Banner
    this.scoringBanner = document.createElement('div');
    this.scoringBanner.className = 'scoring-banner is-hidden';
    this.scoringBanner.innerHTML = `
      <div class="scoring-banner__header">
        <span class="scoring-banner__who is-hidden" data-sc="who">👀 暗影结算</span>
        <span class="scoring-banner__pattern" data-sc="pattern">三红</span>
      </div>
      <div class="scoring-equation">
        <div class="score-box score-box--chips" data-sc="chipsBox">
          <div class="score-box__inner">
            <span class="score-box__label">基础分</span>
            <span class="score-box__num" data-sc="chips">0</span>
          </div>
        </div>
        <span class="score-op">×</span>
        <div class="score-box score-box--mult" data-sc="multBox">
          <div class="score-box__inner">
            <span class="score-box__label">倍率</span>
            <span class="score-box__num" data-sc="mult">1</span>
          </div>
        </div>
        <span class="score-op">=</span>
        <div class="score-box score-box--total" data-sc="totalBox">
          <div class="score-box__inner">
            <span class="score-box__label">得分</span>
            <span class="score-box__num" data-sc="total">0</span>
          </div>
        </div>
      </div>
      <div class="scoring-step-caption" data-sc="caption"></div>
    `;
    this.root.appendChild(this.scoringBanner);
    this._scEls = {
      who: this.scoringBanner.querySelector('[data-sc="who"]'),
      pattern: this.scoringBanner.querySelector('[data-sc="pattern"]'),
      chipsBox: this.scoringBanner.querySelector('[data-sc="chipsBox"]'),
      chips: this.scoringBanner.querySelector('[data-sc="chips"]'),
      multBox: this.scoringBanner.querySelector('[data-sc="multBox"]'),
      mult: this.scoringBanner.querySelector('[data-sc="mult"]'),
      totalBox: this.scoringBanner.querySelector('[data-sc="totalBox"]'),
      total: this.scoringBanner.querySelector('[data-sc="total"]'),
      caption: this.scoringBanner.querySelector('[data-sc="caption"]'),
    };

    // 5. Lower-Center Dynamic Action Zone (Draft / Dice / Nudge)
    this.actionZone = document.createElement('div');
    this.actionZone.className = 'table-action-zone';
    this.root.appendChild(this.actionZone);
    this.comboReadout = document.createElement('div');
    this.comboReadout.className = 'combo-readout';
    this.comboReadout.hidden = true;
    this.root.appendChild(this.comboReadout);

    this.draftControlsEl = document.createElement('div');
    this.draftControlsEl.className = 'brass-panel action-bar-plate is-hidden';
    this.actionZone.appendChild(this.draftControlsEl);

    this.diceActionBarEl = document.createElement('div');
    this.diceActionBarEl.className = 'brass-panel action-bar-plate is-hidden';
    this.actionZone.appendChild(this.diceActionBarEl);

    this.nudgeControlsEl = document.createElement('div');
    this.nudgeControlsEl.className = 'brass-panel action-bar-plate is-hidden';
    this.actionZone.appendChild(this.nudgeControlsEl);

    // 6. Cinematic Subtitle Strip (+ Optional Eyes Plaque Cue Footer)
    this.subtitleBar = document.createElement('div');
    this.subtitleBar.className = 'subtitle-bar';
    this.subtitleBar.innerHTML = `
      <div class="subtitle-text" data-sub="text"></div>
      <div class="subtitle-cue is-hidden" data-sub="cue"></div>
    `;
    this.root.appendChild(this.subtitleBar);
    this._subtitleTextEl = this.subtitleBar.querySelector('[data-sub="text"]');
    this._subtitleCueEl = this.subtitleBar.querySelector('[data-sub="cue"]');

    // 7. Floating Score Popups Layer
    this.popupLayer = document.createElement('div');
    this.popupLayer.className = 'floating-popup-layer';
    this.root.appendChild(this.popupLayer);

    // 8. Hover & Touch-Pinned Tooltip
    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'card-tooltip';
    this.tooltipEl.innerHTML = `
      <div class="brass-panel">
        <div class="brass-panel__inner">
          <div class="tooltip-head">
            <div class="tooltip-title" data-tt="title"></div>
            <div class="tooltip-head-right">
              <div class="tooltip-badges">
                <span class="tooltip-owner is-hidden" data-tt="owner"></span>
                <span class="tooltip-tag" data-tt="tag"></span>
              </div>
              <button type="button" class="tooltip-close is-hidden" data-tt="close" aria-label="关闭说明">×</button>
            </div>
          </div>
          <div class="tooltip-divider"></div>
          <div class="tooltip-desc" data-tt="desc"></div>
          <div class="tooltip-flavor is-hidden" data-tt="flavor"></div>
          <div class="tooltip-price is-hidden" data-tt="price"></div>
          <div class="tooltip-action is-hidden" data-tt="actionWrap">
            <button type="button" class="brass-btn tooltip-action-btn" data-tt="actionBtn"></button>
          </div>
        </div>
      </div>
    `;
    this.root.appendChild(this.tooltipEl);
    this._ttEls = {
      title: this.tooltipEl.querySelector('[data-tt="title"]'),
      owner: this.tooltipEl.querySelector('[data-tt="owner"]'),
      tag: this.tooltipEl.querySelector('[data-tt="tag"]'),
      close: this.tooltipEl.querySelector('[data-tt="close"]'),
      desc: this.tooltipEl.querySelector('[data-tt="desc"]'),
      flavor: this.tooltipEl.querySelector('[data-tt="flavor"]'),
      price: this.tooltipEl.querySelector('[data-tt="price"]'),
      actionWrap: this.tooltipEl.querySelector('[data-tt="actionWrap"]'),
      actionBtn: this.tooltipEl.querySelector('[data-tt="actionBtn"]'),
    };

    this._ttEls.close?.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.unlock();
      audio.playClick();
      this._dismissPinnedTooltip();
    });

    this._ttEls.actionBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this._ttEls.actionBtn.disabled) return;
      audio.unlock();
      audio.playClick();
      const actionFn = this._tooltipActionCb;
      this.hideCardTooltip();
      if (typeof actionFn === 'function') {
        actionFn();
      }
    });

    // 9. Portrait Orientation Guard (CSS-gated to mobile portrait only; hidden on desktop)
    this.orientationGuardEl = document.createElement('div');
    this.orientationGuardEl.className = 'orientation-guard';
    this.orientationGuardEl.setAttribute('role', 'dialog');
    this.orientationGuardEl.setAttribute('aria-modal', 'false');
    this.orientationGuardEl.setAttribute('aria-label', '建议横置设备入局');
    this.orientationGuardEl.innerHTML = `
      <div class="brass-panel orientation-guard__card">
        <div class="brass-panel__inner">
          <div class="orientation-guard__eyebrow">骨 盅 诡 局 · SKULL DICE</div>
          <div class="orientation-guard__icon-wrap" aria-hidden="true">
            <svg class="orientation-guard__svg" viewBox="0 0 52 52" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M9 21 A18 18 0 0 1 28 8" stroke="#c8a76b" stroke-width="1.35" stroke-dasharray="2.5 2.5" opacity="0.82"/>
              <path d="M25.5 5.2 L29.5 8.1 L25.6 11.2" stroke="#f3c867" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter"/>
              <path d="M43 31 A18 18 0 0 1 24 44" stroke="#c8a76b" stroke-width="1.35" stroke-dasharray="2.5 2.5" opacity="0.58"/>
              <g class="orientation-guard__phone">
                <polygon points="20,13 32,13 35,16 35,36 32,39 20,39 17,36 17,16" fill="#14110e" stroke="#ecd7a8" stroke-width="1.6"/>
                <rect x="20.5" y="17" width="11" height="17" fill="#090807" stroke="#8c7248" stroke-width="1"/>
                <polygon points="26,22.5 28.8,25.5 26,28.5 23.2,25.5" fill="#f3c867" opacity="0.9"/>
                <rect x="24.5" y="35.6" width="3" height="1.4" fill="#c8a76b"/>
              </g>
            </svg>
          </div>
          <div class="orientation-guard__title">请 横 置 设 备 入 局</div>
          <div class="orientation-guard__divider"></div>
          <p class="orientation-guard__desc">横屏可完整呈现 3D 暗黑牌桌、骨骰与三层货架</p>
          <button type="button" class="brass-btn brass-btn--sm orientation-guard__dismiss" data-act="allowPortrait">
            <span>仍以竖屏继续</span>
          </button>
        </div>
      </div>
    `;
    this.orientationGuardEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    this.orientationGuardEl.querySelector('[data-act="allowPortrait"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.unlock();
      audio.playClick();
      this.root.classList.add('allow-portrait');
    });
    this.root.appendChild(this.orientationGuardEl);

    // 10. Dynamic Modal & Screen Overlays (mounted cleanly on demand)
    this.titleEl = null;
    this.rulesModalEl = null;
    this.shopEl = null;
    this.shopChromeEl = null;
    this._shopEls = null;
    this.roundBannerEl = null;
    this.gameOverEl = null;
  }

  _bindGlobalHoverAudio() {
    this.root.addEventListener(
      'pointerover',
      (e) => {
        if (e.pointerType === 'touch') return;
        const target = e.target?.closest?.('.brass-btn:not(:disabled), .eyes-plaque, .relic-slot--usable, .mini-tarot');
        if (target && !target.contains(e.relatedTarget)) {
          audio.playHover();
        }
      },
      true
    );
  }

  _syncActionBarState() {
    const anyVisible =
      !this.draftControlsEl.classList.contains('is-hidden') ||
      !this.diceActionBarEl.classList.contains('is-hidden') ||
      !this.nudgeControlsEl.classList.contains('is-hidden');
    this.root.classList.toggle('has-action-bar', anyVisible);
  }

  // ==========================================================================
  // Title Screen
  // ==========================================================================

  setPoolName(name) {
    this.poolName = name;
    this.poolButton.title = `塔罗牌池 · ${name}`;
    const label = this.titleEl?.querySelector('[data-pool-name]');
    if (label) label.textContent = name;
  }

  showTitle(onStart) {
    this.hideTitle();
    this.hudLayer.classList.add('is-dimmed');

    const el = document.createElement('div');
    el.className = 'title-overlay';
    el.innerHTML = `
      <div class="title-header">
        <div class="title-eyebrow">骨 盅 诡 局 · SKULL DICE</div>
        <h1 class="title-main">怒下头骨</h1>
        <div class="title-tagline">六 骰 博 命 · 塔 罗 换 运</div>
      </div>
      <div class="title-footer">
        <div class="title-prompt">按 任 意 键 入 局</div>
        <div class="title-actions">
          <button type="button" class="brass-btn title-pool" data-util="pool">塔罗牌池 · <span data-pool-name></span></button>
          <button type="button" class="brass-btn title-pool title-records" data-util="records">赌局战绩簿</button>
        </div>
        <div class="title-subhint">点击画面或按任意键以入席 · 按 [R] 随时查阅牌型</div>
      </div>
    `;

    const actionsEl = el.querySelector('.title-actions');
    const poolButton = el.querySelector('[data-util="pool"]');
    const recordsButton = el.querySelector('[data-util="records"]');
    poolButton.addEventListener('click', () => this.onOpenPool?.());
    recordsButton.addEventListener('click', () => this.onOpenRecords?.());
    let triggered = false;
    const enter = (evt) => {
      if (triggered) return;
      if (document.querySelector('dialog[open]') || this.rulesModalEl) return;
      if (evt?.target instanceof Node && actionsEl.contains(evt.target)) return;
      if (evt?.type === 'keydown') {
        const ignore = ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab'];
        if (ignore.includes(evt.key)) return;
      }
      triggered = true;
      audio.unlock();
      audio.playLampSwitch();
      this.hideTitle();
      if (typeof onStart === 'function') onStart();
    };

    el.addEventListener('pointerdown', enter);
    this._titleKeyHandler = enter;
    window.addEventListener('keydown', this._titleKeyHandler);

    this.titleEl = el;
    this.setPoolName(this.poolName);
    this.root.appendChild(el);
  }

  hideTitle() {
    if (this._titleKeyHandler) {
      window.removeEventListener('keydown', this._titleKeyHandler);
      this._titleKeyHandler = null;
    }
    this.hudLayer.classList.remove('is-dimmed');
    if (this.titleEl) {
      const target = this.titleEl;
      this.titleEl = null;
      target.classList.add('is-fading');
      setTimeout(() => target.remove(), 650);
    }
  }

  // ==========================================================================
  // Cinematic Subtitle Bar (Typewriter + Voice Mumble Hook)
  // ==========================================================================

  showSubtitle(text, opts = {}) {
    this._stopSubtitleTimers(true);

    const str = String(text ?? '').trim();
    if (!str) {
      this.clearSubtitle();
      return Promise.resolve();
    }

    const {
      speaker = '',
      charDelayMs,
      speedMs,
      delay,
      holdMs = 0,
      duration = 0,
      onChar = null,
      onDone = null,
      instant = false,
    } = opts || {};

    const baseDelay = Number(charDelayMs ?? speedMs ?? delay ?? 34);
    const effectiveDelay = Math.max(10, Math.round(baseDelay / Math.max(1, this._speedMult)));
    const autoHold = Number(holdMs || duration || 0);

    this.subtitleBar.classList.add('is-visible');

    const speakerHtml = speaker ? `<span class="subtitle-speaker">${escapeHtml(speaker)}</span>` : '';

    if (instant) {
      this._subtitleTextEl.innerHTML = `${speakerHtml}<span>${escapeHtml(str)}</span>`;
      if (typeof onDone === 'function') onDone();
      if (autoHold > 0) {
        this._subtitleHoldTimer = setTimeout(() => this.clearSubtitle(), autoHold);
      }
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this._subtitleResolve = resolve;
      const chars = Array.from(str);
      let idx = 0;

      const tick = () => {
        idx += 1;
        const shown = chars.slice(0, idx).join('');
        const ch = chars[idx - 1];
        const done = idx >= chars.length;

        this._subtitleTextEl.innerHTML = `${speakerHtml}<span>${escapeHtml(shown)}</span>${done ? '' : '<span class="subtitle-cursor"></span>'}`;

        if (ch && !/[\s，。、…！？：；“”‘’「」—·\-]/.test(ch)) {
          if (typeof onChar === 'function') {
            onChar(ch, idx - 1);
          }
        }

        if (done) {
          this._subtitleTimer = null;
          if (typeof onDone === 'function') onDone();
          const res = this._subtitleResolve;
          this._subtitleResolve = null;
          if (res) res();
          if (autoHold > 0) {
            this._subtitleHoldTimer = setTimeout(() => this.clearSubtitle(), autoHold);
          }
        } else {
          // Slight natural cadence pause on punctuation
          const punctPause = /[，。！？…；：]/.test(ch) ? effectiveDelay * 3.2 : effectiveDelay;
          this._subtitleTimer = setTimeout(tick, punctPause);
        }
      };

      tick();
    });
  }

  _stopSubtitleTimers(resolvePending = false) {
    if (this._subtitleTimer) {
      clearTimeout(this._subtitleTimer);
      this._subtitleTimer = null;
    }
    if (this._subtitleHoldTimer) {
      clearTimeout(this._subtitleHoldTimer);
      this._subtitleHoldTimer = null;
    }
    if (resolvePending && this._subtitleResolve) {
      const res = this._subtitleResolve;
      this._subtitleResolve = null;
      res();
    }
  }

  clearSubtitle() {
    this._stopSubtitleTimers(true);
    this.subtitleBar.classList.remove('is-visible');
    this._subtitleTextEl.innerHTML = '';
  }

  // ==========================================================================
  // Eyes Side Interactive Plaque (Near 👀 in Dark Background)
  // ==========================================================================

  _clearSubtitleCue() {
    if (this._subtitleCueEl) {
      this._subtitleCueEl.classList.add('is-hidden');
      this._subtitleCueEl.classList.remove('is-urging');
      this._subtitleCueEl.innerHTML = '';
    }
    this.subtitleBar.classList.remove('has-cue');
  }

  showEyesPlaque(label, onClick, opts = {}) {
    const { hintText = '', urging = false } = (opts && typeof opts === 'object') ? opts : {};

    this.eyesPlaqueAnchor.innerHTML = '';
    this.eyesPlaqueAnchor.classList.remove('is-hidden', 'is-urging');

    const whisker = document.createElement('span');
    whisker.className = 'eyes-plaque-whisker';
    this.eyesPlaqueAnchor.appendChild(whisker);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'eyes-plaque';
    btn.innerHTML = `
      <span class="eyes-plaque__sweep" aria-hidden="true"></span>
      <span class="eyes-plaque__arrow" aria-hidden="true">▸</span>
      <span class="eyes-plaque__label">${escapeHtml(label || '入局')}</span>
    `;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.unlock();
      audio.playClick();
      if (typeof onClick === 'function') onClick();
    });

    this.eyesPlaqueAnchor.appendChild(btn);

    const cleanHint = String(hintText ?? '').trim();
    if (cleanHint && this._subtitleCueEl) {
      this._subtitleCueEl.innerHTML = `
        <span class="subtitle-cue__orn" aria-hidden="true">▸</span>
        <span>${escapeHtml(cleanHint)}</span>
      `;
      this._subtitleCueEl.classList.remove('is-hidden', 'is-urging');
      this.subtitleBar.classList.add('has-cue');
    } else {
      this._clearSubtitleCue();
    }

    if (urging) {
      this.setEyesPlaqueUrging(true);
    }

    // Gentle right-edge safeguard on narrow mobile viewports (no-op on 1280px desktop)
    requestAnimationFrame(() => {
      if (this.eyesPlaqueAnchor.classList.contains('is-hidden')) return;
      const rect = this.eyesPlaqueAnchor.getBoundingClientRect();
      const vw = window.innerWidth;
      if (rect.width > 0 && rect.right > vw - 12) {
        const clampedLeft = Math.max(40, vw - rect.width - 12);
        this.eyesPlaqueAnchor.style.left = `${Math.round(clampedLeft)}px`;
      }
    });
  }

  setEyesPlaqueUrging(active = true) {
    const isVisible = !this.eyesPlaqueAnchor.classList.contains('is-hidden');
    const next = Boolean(active) && isVisible;
    this.eyesPlaqueAnchor.classList.toggle('is-urging', next);
    const btn = this.eyesPlaqueAnchor.querySelector('.eyes-plaque');
    if (btn) btn.classList.toggle('is-urging', next);
    if (this._subtitleCueEl) {
      this._subtitleCueEl.classList.toggle('is-urging', next);
    }
  }

  hideEyesPlaque() {
    this.eyesPlaqueAnchor.classList.add('is-hidden');
    this.eyesPlaqueAnchor.classList.remove('is-urging');
    this.eyesPlaqueAnchor.innerHTML = '';
    this._clearSubtitleCue();
  }

  // ==========================================================================
  // Card & Relic Hover / Touch-Pinned Tooltip (Safe Viewport Clamped)
  // ==========================================================================

  _unbindTooltipOutsideDismiss() {
    if (this._tooltipOutsideTimer) {
      clearTimeout(this._tooltipOutsideTimer);
      this._tooltipOutsideTimer = null;
    }
    if (this._tooltipOutsideHandler) {
      document.removeEventListener('pointerdown', this._tooltipOutsideHandler, false);
      this._tooltipOutsideHandler = null;
    }
  }

  _bindTooltipOutsideDismiss() {
    this._unbindTooltipOutsideDismiss();
    this._tooltipOutsideTimer = setTimeout(() => {
      this._tooltipOutsideTimer = null;
      if (!this._tooltipPinned) return;
      this._tooltipOutsideHandler = (e) => {
        if (!this._tooltipPinned) return;
        if (this.tooltipEl.contains(e.target)) return;
        // Let clicking the same trigger element toggle cleanly inside its own handler
        if (this._tooltipAnchorEl && this._tooltipAnchorEl.contains(e.target)) return;
        this._dismissPinnedTooltip();
      };
      document.addEventListener('pointerdown', this._tooltipOutsideHandler, false);
    }, 0);
  }

  _dismissPinnedTooltip() {
    const dismissCb = this._tooltipDismissCb;
    this.hideCardTooltip();
    if (typeof dismissCb === 'function') {
      dismissCb();
    }
  }

  isTooltipPinned() {
    return Boolean(this._tooltipPinned);
  }

  showCardTooltip(card, x = 0, y = 0, ownerLabel = '', priceLine = null, opts = {}) {
    let resolvedOwner = '';
    let resolvedPrice = priceLine;
    let resolvedOpts = (opts && typeof opts === 'object') ? opts : {};

    // Defensive fallback if caller passed opts in the 5th argument slot
    if (
      !opts &&
      priceLine &&
      typeof priceLine === 'object' &&
      ('pinned' in priceLine || 'action' in priceLine || 'onDismiss' in priceLine) &&
      !('text' in priceLine) &&
      !('label' in priceLine)
    ) {
      resolvedOpts = priceLine;
      resolvedPrice = null;
    }

    if (ownerLabel && typeof ownerLabel === 'object') {
      resolvedOwner = String(ownerLabel.ownerLabel ?? ownerLabel.owner ?? '');
      if (resolvedPrice == null) {
        resolvedPrice = ownerLabel.priceLine ?? ownerLabel.priceHint ?? null;
      }
    } else {
      resolvedOwner = String(ownerLabel ?? '');
    }

    if (resolvedPrice == null && card && !card.isBack) {
      resolvedPrice = card.priceLine ?? card.priceHint ?? null;
    }

    // If caller passes a price/purchase status string directly in ownerLabel, route it to the brass price strip
    if (resolvedPrice == null && looksLikePriceLine(resolvedOwner)) {
      resolvedPrice = resolvedOwner;
      resolvedOwner = '';
    }

    // Always clean prior pinned outside-dismiss listeners before re-rendering
    this._unbindTooltipOutsideDismiss();

    if (!card || card.isBack) {
      this._renderTooltipContent({
        title: '暗面塔罗',
        kind: 'item',
        tagText: '未知',
        ownerLabel: resolvedOwner,
        desc: '牌面已被暗影遮蔽。牢记方才洗牌前的方位，或动用「窥视之镜」刺探真身。',
        flavor: '',
        priceLine: resolvedPrice,
      });
    } else {
      const kind = getCardKind(card);
      const tagMap = {
        buff: '增益',
        debuff: '厄咒',
        item: '禁忌道具',
        burn: '祭坛服务',
        unknown: '塔罗',
      };
      this._renderTooltipContent({
        title: card.name || card.title || '无名遗物',
        kind,
        tagText: card.tagText || card.tag || tagMap[kind] || '塔罗',
        ownerLabel: resolvedOwner,
        desc: card.description || card.desc || card.shortTag || '',
        flavor: card.flavor || '',
        priceLine: resolvedPrice,
      });
    }

    const isPinned = Boolean(resolvedOpts.pinned);
    if (isPinned) {
      this._tooltipPinned = true;
      this._tooltipAnchorEl = resolvedOpts.anchorEl || null;
      this._tooltipDismissCb = typeof resolvedOpts.onDismiss === 'function' ? resolvedOpts.onDismiss : null;
      this.tooltipEl.classList.add('is-pinned');
      this._ttEls.close?.classList.remove('is-hidden');

      const action = resolvedOpts.action && typeof resolvedOpts.action === 'object' ? resolvedOpts.action : null;
      if (action && action.label && this._ttEls.actionWrap && this._ttEls.actionBtn) {
        const tone = action.tone === 'burn' ? 'burn' : action.tone === 'buy' ? 'buy' : 'primary';
        const baseBtnCls =
          tone === 'burn'
            ? 'brass-btn brass-btn--crimson tooltip-action-btn tooltip-action-btn--burn'
            : tone === 'buy'
            ? 'brass-btn tooltip-action-btn tooltip-action-btn--buy'
            : 'brass-btn brass-btn--primary tooltip-action-btn tooltip-action-btn--primary';
        this._ttEls.actionBtn.className = baseBtnCls;
        this._ttEls.actionBtn.textContent = String(action.label);
        this._ttEls.actionBtn.disabled = Boolean(action.disabled);
        this._tooltipActionCb = typeof action.onClick === 'function' ? action.onClick : null;
        this._ttEls.actionWrap.classList.remove('is-hidden');
      } else {
        this._tooltipActionCb = null;
        this._ttEls.actionWrap?.classList.add('is-hidden');
      }

      if (resolvedOpts.autoDismissOnOutside !== false) {
        this._bindTooltipOutsideDismiss();
      }
    } else {
      this._tooltipPinned = false;
      this._tooltipAnchorEl = null;
      this._tooltipDismissCb = null;
      this._tooltipActionCb = null;
      this.tooltipEl.classList.remove('is-pinned');
      this._ttEls.close?.classList.add('is-hidden');
      this._ttEls.actionWrap?.classList.add('is-hidden');
    }

    this.tooltipEl.classList.add('is-visible');
    this._positionTooltip(x, y, isPinned);
  }

  _renderTooltipContent({ title, kind, tagText, ownerLabel, desc, flavor, priceLine }) {
    this.tooltipEl.classList.remove(
      'card-tooltip--buff',
      'card-tooltip--debuff',
      'card-tooltip--item',
      'card-tooltip--burn'
    );
    const styleKind =
      kind === 'buff' ? 'buff' : kind === 'debuff' ? 'debuff' : kind === 'burn' ? 'burn' : 'item';
    this.tooltipEl.classList.add(`card-tooltip--${styleKind}`);

    this._ttEls.title.textContent = title;
    this._ttEls.tag.textContent = tagText;
    this._ttEls.tag.className = `tooltip-tag tooltip-tag--${styleKind}`;

    if (ownerLabel) {
      this._ttEls.owner.textContent = ownerLabel;
      this._ttEls.owner.classList.remove('is-hidden');
    } else {
      this._ttEls.owner.classList.add('is-hidden');
    }

    this._ttEls.desc.textContent = desc;

    if (flavor) {
      this._ttEls.flavor.textContent = flavor;
      this._ttEls.flavor.classList.remove('is-hidden');
    } else {
      this._ttEls.flavor.classList.add('is-hidden');
    }

    // Optional antique brass price & purchase-status footer bar
    let priceText = '';
    let explicitTone = null;
    if (priceLine && typeof priceLine === 'object') {
      priceText = String(priceLine.text ?? priceLine.label ?? '').trim();
      explicitTone = priceLine.tone ?? priceLine.status ?? (priceLine.blocked ? 'blocked' : null);
    } else if (priceLine !== null && priceLine !== undefined) {
      priceText = String(priceLine).trim();
    }

    if (priceText) {
      const tone = classifyPriceTone(priceText, explicitTone);
      this._ttEls.price.className = `tooltip-price tooltip-price--${tone}`;
      const splitIdx = priceText.indexOf(' · ');
      if (splitIdx > 0) {
        const leftPart = priceText.slice(0, splitIdx).trim();
        const rightPart = priceText.slice(splitIdx + 3).trim();
        this._ttEls.price.innerHTML = `
          <span class="tooltip-price__main">${escapeHtml(leftPart)}</span>
          <span class="tooltip-price__state">${escapeHtml(rightPart)}</span>
        `;
      } else {
        this._ttEls.price.innerHTML = `<span class="tooltip-price__single">${escapeHtml(priceText)}</span>`;
      }
    } else {
      this._ttEls.price.className = 'tooltip-price is-hidden';
      this._ttEls.price.innerHTML = '';
    }
  }

  _positionTooltip(rawX, rawY, isPinned = false) {
    const margin = 14;
    const offset = 18;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = this.tooltipEl.getBoundingClientRect();
    const w = rect.width || 274;
    const h = Math.min(rect.height || 140, Math.max(120, vh - margin * 2));

    const px = Number(rawX) || vw * 0.5;
    const py = Number(rawY) || vh * 0.5;

    let left;
    let top;

    if (isPinned && (vw <= 900 || vh <= 540)) {
      // Smart centered / opposite-side docking on narrow or short touch screens — never clips viewport
      if (vw < 540) {
        left = (vw - w) * 0.5;
        top = (vh - h) * 0.44;
      } else {
        const sidePad = Math.max(margin, Math.round(vw * 0.05));
        left = px < vw * 0.5 ? vw - w - sidePad : sidePad;
        top = (vh - h) * 0.48;
      }
    } else {
      left = px + offset;
      top = py - h * 0.35;

      // Flip left if overflowing right edge
      if (left + w + margin > vw) {
        left = px - w - offset;
      }
    }

    left = Math.max(margin, Math.min(vw - w - margin, left));
    top = Math.max(margin, Math.min(vh - h - margin, top));

    this.tooltipEl.style.left = `${Math.round(left)}px`;
    this.tooltipEl.style.top = `${Math.round(top)}px`;
  }

  hideCardTooltip() {
    this._unbindTooltipOutsideDismiss();
    this._tooltipPinned = false;
    this._tooltipAnchorEl = null;
    this._tooltipDismissCb = null;
    this._tooltipActionCb = null;
    this.tooltipEl.classList.remove('is-visible', 'is-pinned');
    this._ttEls.close?.classList.add('is-hidden');
    this._ttEls.actionWrap?.classList.add('is-hidden');
  }

  // ==========================================================================
  // Four-Corner HUD State Sync
  // ==========================================================================

  updateHud(state = {}) {
    if (!state || typeof state !== 'object') return;

    if (typeof state.hudVisible === 'boolean') {
      this.hudLayer.classList.toggle('is-dimmed', !state.hudVisible);
    }

    const ante = state.ante ?? 1;
    const round = state.round ?? 1;
    const roundsPerAnte = state.roundsPerAnte ?? state.maxRounds ?? 3;
    this._hudEls.roundText.textContent = `第 ${toRoman(ante)} 局 · ${round}/${roundsPerAnte} 轮`;

    const gold = Number(state.gold ?? state.chips ?? 0);
    this._hudEls.gold.textContent = String(Math.max(0, Math.trunc(gold)));
    if (this._hudPrev.gold !== null && this._hudPrev.gold !== gold) {
      triggerClassRestart(this._hudEls.goldPlate, 'is-bumping');
    }
    this._hudPrev.gold = gold;

    // Opponent score
    const rawOpp = state.opponentScore ?? state.oppScore;
    const hasOpp = rawOpp !== null && rawOpp !== undefined && Number.isFinite(Number(rawOpp));
    const oppScore = hasOpp ? Math.max(0, Math.round(Number(rawOpp))) : null;
    this._hudEls.oppScore.textContent = oppScore !== null ? String(oppScore) : '--';
    if (oppScore !== null && this._hudPrev.opponentScore !== null && this._hudPrev.opponentScore !== oppScore) {
      triggerClassRestart(this._hudEls.oppPlate, 'is-bumping');
    }
    this._hudPrev.opponentScore = oppScore;

    // Player score + progress toward opponent / target score
    const playerScore = Math.max(0, Math.round(Number(state.playerScore ?? 0)));
    this._hudEls.playerScore.textContent = String(playerScore);
    if (this._hudPrev.playerScore !== null && this._hudPrev.playerScore !== playerScore) {
      triggerClassRestart(this._hudEls.playerScore, 'is-bumping');
    }
    this._hudPrev.playerScore = playerScore;

    const target = Number(state.targetScore ?? (oppScore !== null ? oppScore : 0));
    const isLeading = target > 0 && playerScore > target;
    const pct = target > 0 ? Math.min(100, Math.round((playerScore / Math.max(1, target)) * 100)) : 0;

    this._hudEls.playerScore.classList.toggle('is-leading', isLeading);
    this._hudEls.gaugeFill.classList.toggle('is-leading', isLeading);
    this._hudEls.gaugeFill.style.width = `${pct}%`;

    if (target > 0) {
      if (playerScore > target) {
        this._hudEls.targetNote.textContent = `/ ${target} · 赏 ×${state.reward?.multiplier ?? 1}`;
      } else if (playerScore === target) {
        this._hudEls.targetNote.textContent = `平分 · 需超 ${target}`;
      } else {
        this._hudEls.targetNote.textContent = `/ 目标 ${target}`;
      }
    } else {
      this._hudEls.targetNote.textContent = `待定标`;
    }

    // Hands & Rerolls
    const handsLeft = Math.max(0, Math.trunc(Number(state.handsLeft ?? 0)));
    const rerollsLeft = Math.max(0, Math.trunc(Number(state.rerollsLeft ?? 0)));
    this._hudEls.handsLeft.textContent = String(handsLeft);
    this._hudEls.handsLeft.classList.toggle('is-empty', handsLeft <= 0);
    this._hudEls.rerollsLeft.textContent = String(rerollsLeft);
    this._hudEls.rerollsLeft.classList.toggle('is-empty', rerollsLeft <= 0);
  }

  // ==========================================================================
  // Held Miniature Tarot Trays (Player & Opponent + Pick Debuff / Burn Card Mode)
  // ==========================================================================

  _triggerCancelBurn() {
    const cb = typeof this._onCancelBurn === 'function'
      ? this._onCancelBurn
      : typeof this._shopCancelBurn === 'function'
      ? this._shopCancelBurn
      : null;
    if (cb) cb();
  }

  _syncBurnEscBinding(active) {
    if (active && !this._burnEscHandler) {
      this._burnEscHandler = (e) => {
        if (e.key !== 'Escape') return;
        // Let Rules Compendium modal consume ESC first if open
        if (this.rulesModalEl) return;
        e.preventDefault();
        audio.playClick();
        this.hideCardTooltip();
        this._triggerCancelBurn();
      };
      window.addEventListener('keydown', this._burnEscHandler);
    } else if (!active && this._burnEscHandler) {
      window.removeEventListener('keydown', this._burnEscHandler);
      this._burnEscHandler = null;
    }
  }

  renderCardTrays({
    playerCards = [],
    opponentCards = [],
    onHoverCard = null,
    onLeaveCard = null,
    pickDebuffMode = false,
    pickDebuffLabel = '厄',
    onPickDebuff = null,
    burnCardMode = false,
    burnPrice = 5,
    onBurnCard = null,
    onCancelBurn = null,
    describeCard = null,
  } = {}) {
    const isBurnMode = Boolean(burnCardMode);
    const isPickDebuff = Boolean(pickDebuffMode) && !isBurnMode;
    const safeBurnPrice = Math.max(0, Math.trunc(Number(burnPrice ?? 5)));
    const pList = Array.isArray(playerCards) ? playerCards : [];

    this._burnCardMode = isBurnMode;
    this._onCancelBurn = typeof onCancelBurn === 'function' ? onCancelBurn : null;
    this._syncBurnEscBinding(isBurnMode);

    this._hudEls.debuffBanner.classList.toggle('is-hidden', !isPickDebuff);
    if (isPickDebuff && this._hudEls.debuffBanner) {
      this._hudEls.debuffBanner.textContent =
        pickDebuffLabel === '炼'
          ? '✦ 淬厄圣火 · 点选 1 张厄咒炼为同稀有度增益'
          : '✦ 移祸江东 · 点选 1 张厄咒转赠对面';
    }
    this._hudEls.burnBanner.classList.toggle('is-hidden', !isBurnMode);
    if (isBurnMode && this._hudEls.burnText) {
      this._hudEls.burnText.textContent =
        pList.length > 0
          ? `🔥 焚牌祭坛 · 点选下方 1 张牌焚毁（✦ ${safeBurnPrice}）`
          : '🔥 焚牌祭坛 · 手中暂无可焚之牌';
    }

    this._hudEls.playerTray.classList.toggle('card-tray--burn-mode', isBurnMode);

    this._renderSingleCardTray({
      container: this._hudEls.oppTray,
      cards: opponentCards,
      ownerKey: 'opponent',
      ownerLabel: '对手',
      emptyText: '对手暂无牌',
      pickDebuffMode: false,
      pickDebuffLabel,
      burnCardMode: false,
      burnPrice: safeBurnPrice,
      onHoverCard,
      onLeaveCard,
      onPickDebuff: null,
      onBurnCard: null,
      describeCard,
    });

    this._renderSingleCardTray({
      container: this._hudEls.playerTray,
      cards: pList,
      ownerKey: 'player',
      ownerLabel: '我方',
      emptyText: '尚无持有塔罗',
      pickDebuffMode: isPickDebuff,
      pickDebuffLabel,
      burnCardMode: isBurnMode,
      burnPrice: safeBurnPrice,
      onHoverCard,
      onLeaveCard,
      onPickDebuff,
      onBurnCard,
      describeCard,
    });
  }

  _renderSingleCardTray({
    container,
    cards,
    ownerKey,
    ownerLabel,
    emptyText,
    pickDebuffMode,
    pickDebuffLabel = '厄',
    burnCardMode = false,
    burnPrice = 5,
    onHoverCard,
    onLeaveCard,
    onPickDebuff,
    onBurnCard,
    describeCard = null,
  }) {
    container.innerHTML = '';
    const list = Array.isArray(cards) ? cards : [];

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'card-tray--empty';
      empty.textContent = emptyText;
      container.appendChild(empty);
      return;
    }

    // Preserve original indices; in burnCardMode, float debuffs to the front so curses are spotted immediately
    const entries = list.map((card, origIdx) => ({ card, origIdx })).filter((item) => Boolean(item.card));
    if (burnCardMode) {
      entries.sort((a, b) => {
        const ad = getCardKind(a.card) === 'debuff' ? 0 : 1;
        const bd = getCardKind(b.card) === 'debuff' ? 0 : 1;
        return ad - bd || a.origIdx - b.origIdx;
      });
    }

    entries.forEach(({ card, origIdx }) => {
      const kind = getCardKind(card);
      const isDebuff = kind === 'debuff';

      const el = document.createElement('div');
      el.className = `mini-tarot mini-tarot--${isDebuff ? 'debuff' : 'buff'}`;
      if (burnCardMode) {
        el.classList.add('is-burnable');
        if (isDebuff) {
          el.classList.add('is-burnable-debuff');
        }
      } else if (pickDebuffMode) {
        if (isDebuff) {
          el.classList.add('is-pickable-debuff');
        } else {
          el.classList.add('is-dimmed');
        }
      }

      const url = safeTarotUrl(card, 'idle');
      const face = document.createElement('div');
      face.className = 'mini-tarot__face';

      if (url) {
        const img = document.createElement('img');
        img.className = 'mini-tarot__img';
        img.src = url;
        img.alt = card.name || '';
        img.draggable = false;
        face.appendChild(img);
      } else {
        face.innerHTML = `
          <div class="mini-tarot__fallback">
            <span class="mini-tarot__sigil">${isDebuff ? '❖' : '✦'}</span>
            <span class="mini-tarot__short">${escapeHtml((card.name || '').slice(0, 2))}</span>
          </div>
        `;
      }

      if (burnCardMode && isDebuff) {
        const mark = document.createElement('span');
        mark.className = 'mini-tarot__burn-mark';
        mark.textContent = '厄';
        mark.setAttribute('aria-hidden', 'true');
        face.appendChild(mark);
      }

      const liveNote = typeof describeCard === 'function' ? describeCard(card, ownerKey) : null;
      if (liveNote?.badge) {
        const counter = document.createElement('span');
        counter.className = `mini-tarot__counter mini-tarot__counter--${isDebuff ? 'debuff' : 'buff'}`;
        counter.textContent = liveNote.badge;
        counter.setAttribute('aria-hidden', 'true');
        face.appendChild(counter);
      }

      const tooltipCard = liveNote?.detail ? { ...card, flavor: liveNote.detail } : card;

      el.appendChild(face);

      let lastPointerType = 'mouse';
      el.addEventListener('pointerdown', (e) => {
        lastPointerType = e.pointerType || 'mouse';
      });

      const handleMove = (e) => {
        if (e.pointerType === 'touch') return;
        if (burnCardMode) {
          const badge = isDebuff ? '厄咒 · 建议焚毁' : '我方持牌';
          this.showCardTooltip(tooltipCard, e.clientX, e.clientY, badge, {
            text: `🔥 ✦ ${burnPrice} 筹码 · 点击投入铜炉焚毁`,
            tone: 'burn',
          });
        } else {
          const badge = pickDebuffMode && isDebuff
            ? (pickDebuffLabel === '炼' ? '点击淬炼为增益' : '点击移祸对面')
            : ownerLabel;
          this.showCardTooltip(tooltipCard, e.clientX, e.clientY, badge);
        }
        if (typeof onHoverCard === 'function') {
          onHoverCard(card, e, ownerKey, origIdx);
        }
      };

      el.addEventListener('pointerenter', handleMove);
      el.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        this._positionTooltip(e.clientX, e.clientY);
      });
      el.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'touch') return;
        this.hideCardTooltip();
        if (typeof onLeaveCard === 'function') {
          onLeaveCard(card, e, ownerKey, origIdx);
        }
      });

      if (burnCardMode) {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          this.hideCardTooltip();
          if (typeof onBurnCard === 'function') {
            onBurnCard(card, origIdx);
          }
        });
      } else if (pickDebuffMode && isDebuff) {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          this.hideCardTooltip();
          if (typeof onPickDebuff === 'function') {
            onPickDebuff(card, origIdx);
          }
        });
      } else {
        // Touch-only tap inspection for held miniature tarot cards (desktop mouse click unchanged)
        el.addEventListener('click', (e) => {
          const ptrType = e.pointerType || lastPointerType;
          if (ptrType !== 'touch') return;
          e.stopPropagation();
          audio.unlock();
          audio.playClick();
          if (this._tooltipPinned && this._tooltipAnchorEl === el) {
            this.hideCardTooltip();
            return;
          }
          const r = el.getBoundingClientRect();
          const cx = e.clientX || (r.left + r.width * 0.5);
          const cy = e.clientY || (r.top + r.height * 0.5);
          this.showCardTooltip(tooltipCard, cx, cy, ownerLabel, null, {
            pinned: true,
            anchorEl: el,
          });
        });
      }

      container.appendChild(el);
    });
  }

  // ==========================================================================
  // Active Relics (Forbidden Items) Tray — Max 3 Slots
  // ==========================================================================

  renderItemTray({
    items = [],
    activePhase = null,
    activeItemId = null,
    onUseItem = null,
    describeTarget = null,
    onHoverItem = null,
    onLeaveItem = null,
  } = {}) {
    const container = this._hudEls.itemTray;
    container.innerHTML = '';
    const list = Array.isArray(items) ? items : [];

    for (let i = 0; i < 3; i++) {
      const item = list[i] || null;
      const slot = document.createElement('button');
      slot.type = 'button';

      if (!item) {
        slot.className = 'relic-slot relic-slot--empty';
        slot.disabled = true;
        slot.innerHTML = `
          <div class="relic-slot__inner">
            <span class="relic-slot__rune">◇</span>
          </div>
        `;
        container.appendChild(slot);
        continue;
      }

      const phaseAllows = Array.isArray(item.usablePhases)
        ? Boolean(activePhase && item.usablePhases.includes(activePhase))
        : Boolean(activePhase);
      const usable = !item.disabled && phaseAllows;
      const isArmed =
        activeItemId !== null &&
        activeItemId !== undefined &&
        (activeItemId === item.id || activeItemId === item.instanceId || activeItemId === i);

      slot.className = 'relic-slot relic-slot--filled';
      if (isArmed) {
        slot.classList.add('relic-slot--armed');
      } else if (usable) {
        slot.classList.add('relic-slot--usable');
      } else {
        slot.classList.add('relic-slot--disabled');
      }

      const emblemUrl = safeItemUrl(item);
      slot.innerHTML = `
        <div class="relic-slot__inner">
          ${
            emblemUrl
              ? `<img class="relic-slot__img" src="${emblemUrl}" alt="${escapeHtml(item.name || '')}" draggable="false" />`
              : `<span class="relic-slot__rune">✦</span>`
          }
          <span class="relic-slot__name">${escapeHtml(item.name || '遗物')}</span>
        </div>
      `;

      const tooltipOwner = isArmed ? '已就绪 · 再次点击取消' : usable ? '点击发动' : '当前阶段不可用';
      const tooltipItem = () => {
        const hint = usable && describeTarget?.(item);
        return { ...item, kind: 'item', flavor: hint || item.flavor };
      };

      let lastPointerType = 'mouse';
      slot.addEventListener('pointerdown', (e) => {
        lastPointerType = e.pointerType || 'mouse';
      });

      slot.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'touch') return;
        this.showCardTooltip(tooltipItem(), e.clientX, e.clientY, tooltipOwner);
        if (typeof onHoverItem === 'function') onHoverItem(item, e, i);
      });
      slot.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        this._positionTooltip(e.clientX, e.clientY);
      });
      slot.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'touch') return;
        this.hideCardTooltip();
        if (typeof onLeaveItem === 'function') onLeaveItem(item, e, i);
      });

      slot.addEventListener('click', (e) => {
        e.stopPropagation();
        const ptrType = e.pointerType || lastPointerType;
        if (ptrType === 'touch') {
          audio.unlock();
          if (isArmed) {
            this.hideCardTooltip();
            if (typeof onUseItem === 'function') onUseItem(item, i);
            return;
          }
          audio.playClick();
          if (this._tooltipPinned && this._tooltipAnchorEl === slot) {
            this.hideCardTooltip();
            return;
          }
          const r = slot.getBoundingClientRect();
          const cx = e.clientX || (r.left + r.width * 0.5);
          const cy = e.clientY || (r.top + r.height * 0.5);
          this.showCardTooltip(tooltipItem(), cx, cy, tooltipOwner, null, {
            pinned: true,
            anchorEl: slot,
            action: usable
              ? {
                  label: '发动禁忌道具',
                  tone: 'primary',
                  onClick: () => {
                    if (typeof onUseItem === 'function') onUseItem(item, i);
                  },
                }
              : null,
          });
          return;
        }
        if (!usable && !isArmed) return;
        this.hideCardTooltip();
        if (typeof onUseItem === 'function') onUseItem(item, i);
      });

      container.appendChild(slot);
    }
  }

  // ==========================================================================
  // Bottom-Center Dynamic Tabletop Controls (Draft / Dice / Nudge)
  // ==========================================================================

  showDraftPickControls({ pickedCount = 0, totalCount = 1, onConfirm = null } = {}) {
    this.hideDiceActionBar();
    this.hideNudgeControls();

    const canConfirm = Number(pickedCount) >= 1;
    this.draftControlsEl.classList.remove('is-hidden');
    this.draftControlsEl.innerHTML = `
      <div class="brass-panel__inner">
        <div class="draft-bar-row">
          <div class="draft-bar-status">
            已择 <strong>${Math.max(0, Math.trunc(pickedCount))} / ${Math.max(1, Math.trunc(totalCount))}</strong> 张 · 余牌将归对面
          </div>
          <button type="button" class="brass-btn brass-btn--primary" data-act="confirmDraft" ${canConfirm ? '' : 'disabled'}>
            <span>落定收牌</span>
          </button>
        </div>
      </div>
    `;

    const btn = this.draftControlsEl.querySelector('[data-act="confirmDraft"]');
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!canConfirm) return;
        if (typeof onConfirm === 'function') onConfirm();
      });
    }

    this._syncActionBarState();
  }

  hideDraftPickControls() {
    this.draftControlsEl.classList.add('is-hidden');
    this.draftControlsEl.innerHTML = '';
    this._syncActionBarState();
  }

  // 复用实际结算事件，选骰时同步标出有效牌和触发顺序，保留逐张开奖的悬念。
  _showCombos(preview, handHint = '') {
    const steps = (preview?.steps ?? []).filter(step => step.sourceType !== 'pattern');
    const triggered = new Set(steps.map(step => step.cardIndex));
    const tray = this._hudEls.playerTray;
    for (const [i, el] of [...tray.children].entries()) {
      el.classList.toggle('is-triggered', triggered.has(i) && !this._burnCardMode);
    }
    const lines = [];
    if (steps.length) {
      const sources = new Map();
      for (const step of steps) {
        const key = step.sourceId;
        const entry = sources.get(key) || { step, copies: 0 };
        entry.copies++;
        sources.set(key, entry);
      }
      const chain = [...sources.values()].slice(0, 3).map(({ step, copies }) =>
        `<span class="${step.kind === 'debuff' ? 'curse' : 'boon'}">${escapeHtml(step.sourceName)}${copies > 1 ? ' ×' + copies : ''}</span>`
      );
      if (sources.size > 3) chain.push(`另 ${sources.size - 3} 种`);
      lines.push(`<div>${chain.join(' <i>›</i> ')}</div>`);
    }
    if (handHint) lines.push(`<small>${escapeHtml(handHint)}</small>`);
    this.comboReadout.innerHTML = lines.join('');
    this.comboReadout.hidden = !lines.length;
  }

  showDiceActionBar({
    pattern = null,
    selectedCount = 0,
    preview = null,
    handHint = '',
    doubleBuffsActive = false,
    canScore = false,
    canReroll = false,
    handsLeft = 0,
    rerollsLeft = 0,
    onScore = null,
    onReroll = null,
    onSelectAll = null,
    onClearSelect = null,
  } = {}) {
    this.hideDraftPickControls();
    this.hideNudgeControls();

    const activeHint = doubleBuffsActive
      ? (handHint ? `${handHint} · 双响神钟生效` : '双响神钟生效：本手所有增益塔罗触发 2 次')
      : handHint;
    this._showCombos(preview, activeHint);
    const diceSteps = preview?.steps?.filter(step => step.sourceType === 'die') ?? [];
    const specialHints = [];
    const chips = diceSteps.reduce((sum, step) => sum + step.chipsDelta, 0);
    const mult = diceSteps.reduce((sum, step) => sum + step.multDelta, 0);
    if (chips) specialHints.push(`特殊骰 +${chips} 分`);
    if (mult) specialHints.push(`+${formatMult(mult)} 倍率`);
    const hasValidPattern = Boolean(selectedCount > 0 && pattern && pattern.id !== 'none');
    const isZY = Boolean(hasValidPattern && pattern.isZhuangyuan);
    const chipsVal = hasValidPattern ? Number(pattern.baseChips ?? pattern.sum ?? 0) : 0;
    const overdriveBadge = doubleBuffsActive
      ? '<span class="die-bonus die-bonus--overdrive">✦ 双响生效</span>'
      : '';

    let readoutHtml = '';
    if (hasValidPattern) {
      const zyTag = isZY ? '【状元】' : '';
      readoutHtml = `
        <span class="dice-pattern-name${isZY ? ' is-zhuangyuan' : ''}">${zyTag}${escapeHtml(pattern.name)}</span>
        <span class="dice-pattern-score mono-num">· 基础 ${chipsVal} 分</span>
        ${specialHints.length ? `<span class="die-bonus">${escapeHtml(specialHints.join(' · '))}</span>` : ''}
        ${overdriveBadge}
      `;
    } else {
      const lastHint = handsLeft === 1 ? ' · 本轮最后一手' : '';
      readoutHtml = `<span class="dice-pattern-name is-hint">点选桌面骨骰锁定 / 组型${lastHint}</span>${overdriveBadge}`;
    }

    const rerollDisabled = !canReroll || Number(rerollsLeft) <= 0;
    const scoreDisabled = !canScore || Number(selectedCount) <= 0;
    const clearDisabled = Number(selectedCount) <= 0;

    this.diceActionBarEl.classList.remove('is-hidden');
    this.diceActionBarEl.innerHTML = `
      <div class="brass-panel__inner">
        <div class="dice-pattern-readout">${readoutHtml}</div>
        <div class="dice-btn-row">
          <button type="button" class="brass-btn" data-act="reroll" ${rerollDisabled ? 'disabled' : ''}>
            <span>重掷未选</span>
            <span class="btn-badge">${Math.max(0, Math.trunc(rerollsLeft))}</span>
          </button>
          <button type="button" class="brass-btn brass-btn--primary" data-act="score" ${scoreDisabled ? 'disabled' : ''}>
            <span>${handsLeft === 1 ? '最后出分' : '确认出分'}</span>
            <span class="btn-badge">${Math.max(0, Math.trunc(handsLeft))}手</span>
          </button>
          <div class="split-select-group">
            <button type="button" class="brass-btn brass-btn--sm" data-act="selectAll">全选</button>
            <button type="button" class="brass-btn brass-btn--sm" data-act="clearSelect" ${clearDisabled ? 'disabled' : ''}>清空</button>
          </div>
        </div>
      </div>
    `;

    this.diceActionBarEl.querySelector('[data-act="reroll"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!rerollDisabled && typeof onReroll === 'function') onReroll();
    });

    this.diceActionBarEl.querySelector('[data-act="score"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!scoreDisabled && typeof onScore === 'function') onScore();
    });

    this.diceActionBarEl.querySelector('[data-act="selectAll"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof onSelectAll === 'function') onSelectAll();
    });

    this.diceActionBarEl.querySelector('[data-act="clearSelect"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (clearDisabled) return;
      if (typeof onClearSelect === 'function') onClearSelect();
    });

    this._syncActionBarState();
  }

  hideDiceActionBar() {
    this._showCombos(null);
    this.diceActionBarEl.classList.add('is-hidden');
    this.diceActionBarEl.innerHTML = '';
    this._syncActionBarState();
  }

  showNudgeControls({ dieValue = 1, onDelta = null, onCancel = null } = {}) {
    this.hideDraftPickControls();
    this.hideDiceActionBar();

    this.nudgeControlsEl.classList.remove('is-hidden');
    this.nudgeControlsEl.innerHTML = `
      <div class="brass-panel__inner">
        <div class="nudge-bar-row">
          <div class="nudge-die-label">指尖微调 · 当前 <strong>${escapeHtml(dieValue)}</strong> 点</div>
          <button type="button" class="brass-btn brass-btn--sm brass-btn--crimson" data-act="minus">-1 点</button>
          <button type="button" class="brass-btn brass-btn--sm brass-btn--emerald" data-act="plus">+1 点</button>
          <button type="button" class="brass-btn brass-btn--sm" data-act="cancel">取消</button>
        </div>
      </div>
    `;

    this.nudgeControlsEl.querySelector('[data-act="minus"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof onDelta === 'function') onDelta(-1);
    });
    this.nudgeControlsEl.querySelector('[data-act="plus"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof onDelta === 'function') onDelta(1);
    });
    this.nudgeControlsEl.querySelector('[data-act="cancel"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.playClick();
      if (typeof onCancel === 'function') onCancel();
    });

    this._syncActionBarState();
  }

  hideNudgeControls() {
    this.nudgeControlsEl.classList.add('is-hidden');
    this.nudgeControlsEl.innerHTML = '';
    this._syncActionBarState();
  }

  // ==========================================================================
  // Balatro-Grade Scoring Banner, Step Pop Animation & Floating Popups
  // ==========================================================================

  showScoringBanner({
    patternName = '',
    chips = 0,
    mult = 1,
    total = null,
    isOpponent = false,
    visible = true,
  } = {}) {
    if (!visible) {
      this.scoringBanner.classList.add('is-hidden');
      this._scEls.caption.textContent = '';
      return;
    }

    const c = Math.max(0, Math.round(Number(chips) || 0));
    const m = Math.max(0, Number(mult) || 1);
    const t = total !== null && total !== undefined ? Math.max(0, Math.round(Number(total))) : Math.round(c * m);

    this._scoreState = { chips: c, mult: m, total: t };

    this.scoringBanner.classList.remove('is-hidden');
    this.scoringBanner.classList.toggle('scoring-banner--opponent', Boolean(isOpponent));
    this._scEls.who.classList.toggle('is-hidden', !isOpponent);
    this._scEls.pattern.textContent = patternName || '计分结算';

    this._scEls.chips.textContent = String(c);
    this._scEls.mult.textContent = formatMult(m);
    this._scEls.total.textContent = String(t);
    this._scEls.caption.textContent = '';
  }

  animateScoreStep(step = {}) {
    if (!step || typeof step !== 'object') return;

    if (step.sourceType === 'card') {
      const tray = this.scoringBanner.classList.contains('scoring-banner--opponent') ? this._hudEls.oppTray : this._hudEls.playerTray;
      const card = tray.children[step.cardIndex];
      if (card) triggerClassRestart(card, 'is-scoring');
    }

    const prevChips = this._scoreState.chips;
    const prevMult = this._scoreState.mult;

    const nextChips = step.chipsAfter ?? step.chips ?? prevChips;
    const nextMult = step.multAfter ?? step.mult ?? prevMult;
    const nextTotal =
      step.total ??
      step.finalScore ??
      Math.max(0, Math.round(Number(nextChips) * Number(nextMult)));

    this._scoreState = {
      chips: Math.max(0, Math.round(Number(nextChips))),
      mult: Math.max(0, Number(nextMult)),
      total: Math.max(0, Math.round(Number(nextTotal))),
    };

    this._scEls.chips.textContent = String(this._scoreState.chips);
    this._scEls.mult.textContent = formatMult(this._scoreState.mult);
    this._scEls.total.textContent = String(this._scoreState.total);

    const intensity = Number(step.intensity ?? 2);
    const kind = step.kind || '';
    const isDebuff = kind === 'debuff';
    const isFinal = Boolean(step.isFinal || step.sourceType === 'final' || step.target === 'total');
    const multChanged =
      step.target === 'mult' ||
      (step.multDelta !== undefined && Number(step.multDelta) !== 0) ||
      this._scoreState.mult !== prevMult;
    const chipsChanged =
      step.target === 'chips' ||
      (step.chipsDelta !== undefined && Number(step.chipsDelta) !== 0) ||
      this._scoreState.chips !== prevChips;

    const popClass = isDebuff
      ? 'is-hit-debuff'
      : intensity >= 4
      ? 'is-pop-mega'
      : 'is-pop';

    // Determine primary box to animate & anchor floating popup
    let anchorBox = this._scEls.totalBox;
    let variant = 'gold';

    if (isFinal) {
      triggerClassRestart(this._scEls.totalBox, intensity >= 4 ? 'is-pop-mega' : 'is-pop');
      anchorBox = this._scEls.totalBox;
      variant = intensity >= 4 ? 'boom' : 'gold';
    } else if (multChanged) {
      triggerClassRestart(this._scEls.multBox, popClass);
      triggerClassRestart(this._scEls.totalBox, 'is-pop');
      anchorBox = this._scEls.multBox;
      variant = isDebuff ? 'debuff' : 'mult';
    } else if (chipsChanged) {
      triggerClassRestart(this._scEls.chipsBox, popClass);
      triggerClassRestart(this._scEls.totalBox, 'is-pop');
      anchorBox = this._scEls.chipsBox;
      variant = isDebuff ? 'debuff' : kind === 'zhuangyuan' ? 'gold' : 'chips';
    } else {
      triggerClassRestart(this._scEls.totalBox, popClass);
      variant = isDebuff ? 'debuff' : 'buff';
    }

    // Caption line under dual multiplier boxes
    const sourceName = step.sourceName || step.label || '';
    const badge = step.badgeText || step.deltaText || '';
    if (sourceName || badge) {
      this._scEls.caption.textContent = sourceName && badge ? `「${sourceName}」 ${badge}` : (sourceName || badge);
    }

    // Spawn floating popup below & tossed slightly outward from the mutated box
    // so it NEVER covers the scoring banner pattern title, caption, or opponent 👀 eyes.
    const popupText = badge || (isFinal ? `=${this._scoreState.total}` : '');
    if (popupText) {
      const rect = anchorBox.getBoundingClientRect();
      const hasRect = rect.width > 0 && rect.height > 0;
      const isChipsBox = anchorBox === this._scEls.chipsBox;
      const isTotalBox = anchorBox === this._scEls.totalBox;
      const side = isChipsBox ? -1 : isTotalBox ? 1 : this._popupJitterIdx % 2 === 0 ? -1 : 1;

      const defaultX = hasRect
        ? isChipsBox
          ? rect.left + rect.width * 0.22
          : isTotalBox
          ? rect.right - rect.width * 0.22
          : rect.left + rect.width * 0.5 + side * 26
        : window.innerWidth * 0.5 + side * 72;
      const defaultY = hasRect ? rect.bottom + 40 : window.innerHeight * 0.36;

      const px = step.x ?? defaultX;
      const py = step.y ?? defaultY;
      this.spawnFloatingPopup(popupText, step.variant || variant, px, py, {
        downward: true,
        tossX: side * (isTotalBox ? 44 : 36),
        tossY: 28,
      });
    }

    // High-tier Zhuangyuan / Jackpot visual flash & shake
    if (intensity >= 4) {
      const flashColor = isDebuff ? '#c43b37' : '#f3c867';
      this.triggerFlash(flashColor, intensity >= 5 ? 0.52 : 0.3);
      this._triggerShake(intensity >= 5 ? 'lg' : 'sm');
    }
  }

  _triggerShake(size = 'sm') {
    const cls = size === 'lg' ? 'is-shaking-lg' : 'is-shaking-sm';
    this.root.classList.remove('is-shaking-sm', 'is-shaking-lg');
    void this.root.offsetWidth;
    this.root.classList.add(cls);
    if (this._shakeTimer) clearTimeout(this._shakeTimer);
    this._shakeTimer = setTimeout(() => {
      this.root.classList.remove('is-shaking-sm', 'is-shaking-lg');
    }, 560);
  }

  spawnFloatingPopup(text, variant = 'neutral', x = null, y = null, opts = null) {
    if (!text) return;
    const pop = document.createElement('div');
    const safeVariant = ['chips', 'mult', 'buff', 'debuff', 'gold', 'boom', 'neutral'].includes(variant)
      ? variant
      : 'neutral';
    const isDownward = Boolean(opts?.downward);
    pop.className = `floating-popup floating-popup--${safeVariant}${isDownward ? ' floating-popup--toss' : ''}`;
    pop.textContent = String(text);

    // Deterministic spread so rapid consecutive popups fan out cleanly without piling up
    const seq = this._popupJitterIdx;
    this._popupJitterIdx += 1;
    const jitterX = ((seq % 5) - 2) * (isDownward ? 12 : 14);
    const jitterY = isDownward ? (seq % 3) * 15 : 0;

    const px = Number.isFinite(Number(x)) ? Number(x) + jitterX : window.innerWidth * 0.5 + jitterX;
    const py = Number.isFinite(Number(y)) ? Number(y) + jitterY : window.innerHeight * 0.36 + jitterY;

    if (isDownward) {
      const dx = Number.isFinite(Number(opts?.tossX)) ? Number(opts.tossX) : 0;
      const dy = Number.isFinite(Number(opts?.tossY)) ? Number(opts.tossY) : 28;
      pop.style.setProperty('--pop-dx', `${Math.round(dx)}px`);
      pop.style.setProperty('--pop-dy', `${Math.round(dy)}px`);
    }

    pop.style.left = `${Math.round(Math.max(56, Math.min(window.innerWidth - 56, px)))}px`;
    pop.style.top = `${Math.round(Math.max(56, Math.min(window.innerHeight - 56, py)))}px`;

    this.popupLayer.appendChild(pop);

    let removed = false;
    const cleanup = () => {
      if (removed) return;
      removed = true;
      pop.remove();
    };
    pop.addEventListener('animationend', cleanup, { once: true });
    setTimeout(cleanup, 1200);
  }

  triggerFlash(color = '#f3c867', intensity = 0.35) {
    const alpha = Math.max(0.06, Math.min(0.85, Number(intensity) || 0.35));
    if (this._flashTimer) clearTimeout(this._flashTimer);

    this.flashEl.style.transition = 'none';
    this.flashEl.style.background = `radial-gradient(ellipse at 50% 45%, ${color}, rgba(0, 0, 0, 0) 74%)`;
    this.flashEl.style.opacity = String(alpha);
    void this.flashEl.offsetWidth;

    this.flashEl.style.transition = 'opacity 0.48s ease-out';
    this.flashEl.style.opacity = '0';

    this._flashTimer = setTimeout(() => {
      this.flashEl.style.opacity = '0';
    }, 520);
  }

  // ==========================================================================
  // Bobing + Modified Rules Compendium Modal (2-Column Folio + CSS Mini Dice)
  // ==========================================================================

  openRulesModal(patterns = null) {
    if (Array.isArray(patterns) && patterns.length > 0) {
      this._cachedPatterns = patterns;
    }
    const list = this._cachedPatterns || FALLBACK_PATTERNS;

    this.closeRulesModal(true);
    audio.playClick();

    const zyList = list.filter((p) => p.isZhuangyuan || p.category === 'zhuangyuan');
    const stdList = list.filter((p) => !p.isZhuangyuan && p.category !== 'zhuangyuan');

    const renderRow = (p, isZy) => {
      const diceArr = Array.isArray(p.exampleDice)
        ? p.exampleDice
        : (PATTERN_DICE_EXAMPLES[p.id] || [4, 0, 0, 0, 0, 0]);
      const diceHtml = diceArr.map(renderMiniDieHTML).join('');
      const scoreText = p.id === 'candian' || Number(p.baseChips) <= 0 ? '点数和' : `${p.baseChips} 分`;
      const reqText = p.requirement || p.description || '';

      return `
        <div class="rule-row${isZy ? ' rule-row--zy' : ''}">
          <div class="rule-dice-set">${diceHtml}</div>
          <div class="rule-info">
            <div class="rule-name">${escapeHtml(p.name)}</div>
            <div class="rule-desc">${escapeHtml(reqText)}</div>
          </div>
          <div class="rule-score">${scoreText}</div>
        </div>
      `;
    };

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="brass-panel rules-modal rules-sheet" role="dialog" aria-modal="true" aria-label="牌型图鉴">
        <div class="brass-panel__inner">
          <div class="modal-header">
            <div class="modal-title-group">
              <div class="modal-title">博 饼 诡 局 · 牌 型 图 鉴</div>
              <div class="modal-subtitle">红四为尊 · 单手得分 =（牌型基础分 ± 骰子与塔罗修正）× 最终倍率</div>
            </div>
            <button type="button" class="brass-btn brass-btn--sm" data-act="closeRules">关闭 [ESC]</button>
          </div>

          <div class="rules-columns">
            <div class="rules-col">
              <div class="rules-col__heading rules-col__heading--zy">
                <span>状 元 之 境</span>
                <span>高阶大牌</span>
              </div>
              ${zyList.map((p) => renderRow(p, true)).join('')}
            </div>

            <div class="rules-col">
              <div class="rules-col__heading">
                <span>经 典 与 保 底</span>
                <span>常胜牌型</span>
              </div>
              ${stdList.map((p) => renderRow(p, false)).join('')}
            </div>
          </div>

          <div class="rules-footnote">
            <span>◆ 任选至少 1 颗出分。金骰加点数 ×8 的基础分，冰骰加 1.5 倍率。</span>
            <span>◆ 打完全部手数，超过对手得 7 筹码。达到 2 倍得 14，3 倍得 21，以此类推。连胜三轮进商店。</span>
          </div>
        </div>
      </div>
    `;

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.closeRulesModal();
    });
    backdrop.querySelector('[data-act="closeRules"]')?.addEventListener('click', () => this.closeRulesModal());

    this._rulesEscHandler = (e) => {
      if (e.key === 'Escape') this.closeRulesModal();
    };
    window.addEventListener('keydown', this._rulesEscHandler);

    this.rulesModalEl = backdrop;
    this.root.appendChild(backdrop);
  }

  closeRulesModal(silent = false) {
    if (this._rulesEscHandler) {
      window.removeEventListener('keydown', this._rulesEscHandler);
      this._rulesEscHandler = null;
    }
    if (this.rulesModalEl) {
      if (!silent) audio.playClick();
      this.rulesModalEl.remove();
      this.rulesModalEl = null;
    }
  }

  toggleRulesModal(patterns = null) {
    if (this.rulesModalEl) {
      this.closeRulesModal();
    } else {
      this.openRulesModal(patterns);
    }
  }

  // ==========================================================================
  // Zero-Obstruction Diegetic 3D Shop Chrome (100% Open Viewport for 3D Shelves)
  // ==========================================================================

  showShopChrome({
    gold = null,
    greeting = '',
    burnActive = false,
    burnPrice = 5,
    onCancelBurn = null,
    rerollPrice = 0,
    onRestock = null,
    onLeave = null,
  } = {}) {
    const wasOpen = Boolean(this.shopChromeEl);

    if (!wasOpen) {
      this.hideCardTooltip();
      this.hideEyesPlaque();
      this.hideDraftPickControls();
      this.hideDiceActionBar();
      this.hideNudgeControls();
      this.showScoringBanner({ visible: false });
    }

    this.root.classList.add('is-shop-mode');

    // Sync top-left HUD gold plate if caller supplies gold directly
    if (gold !== null && gold !== undefined && Number.isFinite(Number(gold))) {
      const safeGold = Math.max(0, Math.trunc(Number(gold)));
      this._hudEls.gold.textContent = String(safeGold);
      if (this._hudPrev.gold !== null && this._hudPrev.gold !== safeGold) {
        triggerClassRestart(this._hudEls.goldPlate, 'is-bumping');
      }
      this._hudPrev.gold = safeGold;
    }

    this._shopCancelBurn = typeof onCancelBurn === 'function' ? onCancelBurn : null;
    this._shopLeaveCb = typeof onLeave === 'function' ? onLeave : null;

    if (!this.shopChromeEl) {
      const chrome = document.createElement('div');
      chrome.className = 'shop-chrome';
      chrome.innerHTML = `
        <div class="shop-chrome-header" data-shop="header">
          <div class="brass-panel shop-chrome-plate">
            <div class="brass-panel__inner">
              <div class="shop-chrome-title-row">
                <span class="shop-chrome-ornament" aria-hidden="true">◆</span>
                <span class="shop-chrome-title">暗 室 货 架</span>
                <span class="shop-chrome-ornament" aria-hidden="true">◆</span>
              </div>
              <div class="shop-chrome-hint" data-shop="hint">悬停货架物品细览 · 点击直接购入</div>
            </div>
          </div>
        </div>

        <div class="shop-leave-anchor">
          <button type="button" class="brass-btn shop-leave-btn" data-shop="restock" title="更换塔罗和道具，焚牌次数不变"></button>
          <button type="button" class="brass-btn brass-btn--primary shop-leave-btn" data-shop="leave">
            <span class="shop-leave-btn__glyph" aria-hidden="true">❖</span>
            <span>返回牌桌</span>
          </button>
        </div>
      `;

      const leaveBtn = chrome.querySelector('[data-shop="leave"]');
      leaveBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        audio.unlock();
        audio.playClick();
        this.hideCardTooltip();
        if (typeof this._shopLeaveCb === 'function') {
          this._shopLeaveCb();
        }
      });

      this.shopChromeEl = chrome;
      this.shopEl = chrome;
      this._shopEls = {
        header: chrome.querySelector('[data-shop="header"]'),
        hint: chrome.querySelector('[data-shop="hint"]'),
        restock: chrome.querySelector('[data-shop="restock"]'),
        leaveBtn,
      };
      this.root.appendChild(chrome);
    }

    const isBurn = Boolean(burnActive);
    const safeBurnPrice = Math.max(0, Math.trunc(Number(burnPrice ?? 5)));
    const trimmedGreeting = String(greeting ?? '').trim();
    const hintText = isBurn
      ? `🔥 焚牌祭坛已启 · 点选左下持牌投入铜炉（✦ ${safeBurnPrice}）`
      : trimmedGreeting || '悬停货架物品细览 · 点击直接购入';

    this._shopEls.header.classList.toggle('is-burning', isBurn);
    this._shopEls.hint.textContent = hintText;
    const { restock } = this._shopEls;
    restock.hidden = !onRestock;
    restock.disabled = isBurn || gold < rerollPrice;
    restock.textContent = `换货 ✦ ${rerollPrice}`;
    restock.onclick = onRestock;

    // Keep ESC binding alive if burnActive is enabled via showShopChrome alone
    this._syncBurnEscBinding(isBurn || this._burnCardMode);
  }

  hideShopChrome() {
    this.hideCardTooltip();
    this.root.classList.remove('is-shop-mode');
    this._shopCancelBurn = null;
    this._shopLeaveCb = null;
    if (this._burnCardMode) {
      this._burnCardMode = false;
      this._onCancelBurn = null;
      this._hudEls.burnBanner?.classList.add('is-hidden');
      this._hudEls.playerTray?.classList.remove('card-tray--burn-mode');
    }
    this._syncBurnEscBinding(false);
    if (this.shopChromeEl) {
      this.shopChromeEl.remove();
      this.shopChromeEl = null;
    }
    this.shopEl = null;
    this._shopEls = null;
  }

  // Backward-compatible aliases (zero 2D shelf lists — delegates directly to Diegetic 3D Shop Chrome)
  showShop(opts = {}) {
    if (!opts || typeof opts !== 'object') {
      this.showShopChrome();
      return;
    }
    const burnCfg = opts.stock?.burn || {};
    this.showShopChrome({
      gold: opts.gold,
      greeting: opts.greeting ?? opts.stock?.greeting ?? '',
      burnActive: Boolean(opts.burnActive),
      burnPrice: opts.burnPrice ?? burnCfg.price ?? opts.stock?.purgePrice ?? 5,
      onCancelBurn: opts.onCancelBurn ?? null,
      onLeave: opts.onLeave ?? null,
    });
  }

  hideShop() {
    this.hideShopChrome();
  }

  // ==========================================================================
  // Round Result Banner & Game Over Ledger
  // ==========================================================================

  showRoundBanner({
    won = false,
    playerScore = 0,
    opponentScore = 0,
    rewardGold = 0,
    baseGold = 0,
    bonusGold = 0,
    multiplier = 1,
    isCycleComplete = false,
    ante = 1,
    onContinue = null,
  } = {}) {
    this.hideRoundBanner();
    this.hideCardTooltip();

    const backdrop = document.createElement('div');
    backdrop.className = 'round-backdrop';

    const eyebrow = won
      ? isCycleComplete
        ? `第 ${toRoman(ante)} 局 三轮告捷 · 暗室已启`
        : `第 ${toRoman(ante)} 局 · 筹分压制`
      : `第 ${toRoman(ante)} 局 · 筹分不敌`;
    const title = won ? (isCycleComplete ? '大 局 告 捷' : '本 轮 胜 出') : '本 轮 落 败';
    const ctaText = won ? (isCycleComplete ? '步入暗室商店' : '进入下一轮') : '直面终局';

    backdrop.innerHTML = `
      <div class="brass-panel round-card ${won ? 'round-card--win' : 'round-card--lose'}">
        <div class="brass-panel__inner">
          <div class="result-eyebrow">${escapeHtml(eyebrow)}</div>
          <div class="result-title">${title}</div>

          <div class="result-scores">
            <div class="result-side">
              <span class="result-side__label">我方总分</span>
              <span class="result-side__num">${Math.round(Number(playerScore) || 0)}</span>
            </div>
            <div class="result-vs">VS</div>
            <div class="result-side">
              <span class="result-side__label">👀 暗影对手</span>
              <span class="result-side__num">${Math.round(Number(opponentScore) || 0)}</span>
            </div>
          </div>

          ${
            won && Number(rewardGold) > 0
              ? `<div class="result-reward"><span>${bonusGold ? `达 ${multiplier} 倍 · 基础 ${baseGold} + 超额 ${bonusGold} =` : '胜局赏筹'}</span><strong class="mono-num">✦ ${Math.trunc(rewardGold)}</strong></div>`
              : ''
          }

          <button type="button" class="brass-btn ${won ? 'brass-btn--primary' : 'brass-btn--crimson'}" data-act="continueRound">
            <span>${ctaText}</span>
          </button>
        </div>
      </div>
    `;

    backdrop.querySelector('[data-act="continueRound"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.playClick();
      this.hideRoundBanner();
      if (typeof onContinue === 'function') onContinue();
    });

    this.roundBannerEl = backdrop;
    this.root.appendChild(backdrop);
  }

  hideRoundBanner() {
    if (this.roundBannerEl) {
      this.roundBannerEl.remove();
      this.roundBannerEl = null;
    }
  }

  showGameOver({
    ante = 1,
    round = 1,
    totalWins = 0,
    bestSingleHand = 0,
    recordsSnapshot = null,
    presetName = '',
    onOpenRecords = null,
    onRestart = null,
  } = {}) {
    this.hideGameOver();
    this.hideRoundBanner();
    this.hideShopChrome();
    this.hideCardTooltip();
    this.hideEyesPlaque();
    this.hideDraftPickControls();
    this.hideDiceActionBar();
    this.hideNudgeControls();

    const totals = recordsSnapshot?.totals || null;
    const extraRows = totals
      ? `
            <div class="ledger-row">
              <span>历史最大胜局 / 进度</span>
              <strong>${totals.maxRoundsInRun} 局 · ${escapeHtml(formatStageLabel(totals.maxAnte, totals.maxRound))}</strong>
            </div>
            <div class="ledger-row">
              <span>累计游玩时间${presetName ? `（${escapeHtml(presetName)}）` : ''}</span>
              <strong>${escapeHtml(formatPlayTime(totals.totalPlayTimeMs))}</strong>
            </div>`
      : '';

    const backdrop = document.createElement('div');
    backdrop.className = 'gameover-backdrop';
    backdrop.innerHTML = `
      <div class="brass-panel gameover-card">
        <div class="brass-panel__inner">
          <div class="result-eyebrow">烛 火 熄 灭 · 契 约 终 结</div>
          <div class="result-title">骸 骨 尽 折</div>

          <div class="ledger-table">
            <div class="ledger-row">
              <span>止步局次</span>
              <strong>第 ${toRoman(ante)} 幕 · ${round}/3 局</strong>
            </div>
            <div class="ledger-row">
              <span>本局胜场</span>
              <strong>${Math.max(0, Math.trunc(Number(totalWins) || 0))} 胜</strong>
            </div>
            <div class="ledger-row">
              <span>单手最高爆分</span>
              <strong>${Math.max(0, Math.round(Number(bestSingleHand) || 0))} 分</strong>
            </div>
            ${extraRows}
          </div>

          <div class="gameover-actions">
            ${typeof onOpenRecords === 'function' ? '<button type="button" class="brass-btn" data-act="openRecords"><span>战 绩 簿</span></button>' : ''}
            <button type="button" class="brass-btn brass-btn--primary" data-act="restartRun">
              <span>重 启 赌 局</span>
            </button>
          </div>
        </div>
      </div>
    `;

    backdrop.querySelector('[data-act="openRecords"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.playClick();
      if (typeof onOpenRecords === 'function') onOpenRecords();
    });

    backdrop.querySelector('[data-act="restartRun"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.playLampSwitch();
      this.hideGameOver();
      if (typeof onRestart === 'function') onRestart();
    });

    this.gameOverEl = backdrop;
    this.root.appendChild(backdrop);
  }

  hideGameOver() {
    if (this.gameOverEl) {
      this.gameOverEl.remove();
      this.gameOverEl = null;
    }
  }

  // ==========================================================================
  // Top-Right Utility Plaques Binding & State Displays
  // ==========================================================================

  bindUtilityButtons({ onRules = null, onSpeed = null, onMute = null } = {}) {
    this._utilCallbacks = { onRules, onSpeed, onMute };

    // Replace nodes cleanly so re-binding never stacks duplicate listeners
    const rebind = (el, key, cb) => {
      if (!el) return el;
      const clone = el.cloneNode(true);
      el.replaceWith(clone);
      this._hudEls[key] = clone;
      clone.addEventListener('click', (e) => {
        e.stopPropagation();
        audio.unlock();
        if (typeof cb === 'function') cb();
      });
      return clone;
    };

    rebind(this._hudEls.btnRules, 'btnRules', () => {
      if (typeof this._utilCallbacks.onRules === 'function') {
        this._utilCallbacks.onRules();
      } else {
        this.toggleRulesModal();
      }
    });

    rebind(this._hudEls.btnSpeed, 'btnSpeed', () => {
      audio.playClick();
      if (typeof this._utilCallbacks.onSpeed === 'function') {
        this._utilCallbacks.onSpeed();
      }
    });

    rebind(this._hudEls.btnMute, 'btnMute', () => {
      if (typeof this._utilCallbacks.onMute === 'function') {
        this._utilCallbacks.onMute();
      }
    });
  }

  setSpeedDisplay(mult = 1) {
    const m = Number(mult) > 1 ? Number(mult) : 1;
    this._speedMult = m;
    const btn = this._hudEls.btnSpeed;
    if (!btn) return;
    btn.innerHTML = `<span>倍速 ${m}×</span>`;
    btn.classList.toggle('is-active', m > 1);
  }

  setMuteDisplay(muted = false) {
    this._muted = Boolean(muted);
    const btn = this._hudEls.btnMute;
    if (!btn) return;
    btn.innerHTML = `<span>${this._muted ? '声音 静' : '声音 开'}</span>`;
    btn.classList.toggle('is-muted', this._muted);
  }
}

export default GameUI;
