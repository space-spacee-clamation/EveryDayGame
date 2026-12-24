/**
 * 《怒下头骨》（Skull Dice）— 主控流程与状态机集成引擎
 * 串联 rules.js（策划数值）、art-assets.js（PBR与塔罗）、
 * cg-engine.js（Three.js 渲染与 3D OBB 物理）、audio.js（配乐与空间拟音）与 ui.js（暗黑交互）。
 */

import {
  PATTERNS,
  SPECIAL_DICE,
  roundReward,
  CARDS,
  ITEMS,
  NARRATIVE,
  planDiceEdit,
  planWaxClone,
  transmuteDebuffToBuff,
  describeCardLiveNote,
  getPlayerRoundModifiers,
  scoreHand,
  planOpponentTurn,
  getRoundConfig,
  createDraftPool,
  generateShopStock,
  getItemById,
} from './rules.js';
import { CGSceneEngine } from './cg-engine.js';
import { audio } from './audio.js';
import { GameUI } from './ui.js';
import { PoolEditor } from './pool-editor.js';
import { RecordsStore } from './records-store.js';

// ============================================================================
// Utilities
// ============================================================================

function pickLine(arr, index = null) {
  if (!Array.isArray(arr) || arr.length === 0) return '';
  if (typeof index === 'number' && index >= 0 && index < arr.length) return arr[index];
  return arr[Math.floor(Math.random() * arr.length)];
}

function makeInstanceId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isTouchDevice() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(hover: none) and (pointer: coarse)').matches;
}

// ============================================================================
// Main Game Controller
// ============================================================================

class SkullDiceGame {
  constructor() {
    this.canvas = document.getElementById('webgl-stage');
    this.ui = new GameUI(document.getElementById('ui-root'));

    this.pool = new PoolEditor({
      onExternalChange: () => {
        this.ui.setPoolName(this.pool.name);
        this.records?.setActivePreset(this.pool.name);
      },
    });
    this.records = new RecordsStore();
    this.records.setActivePreset(this.pool.name);

    this.ui.onOpenPool = () => {
      this.ui.hideCardTooltip();
      this.records.pauseTimer();
      const dialog = this.pool.open(() => {
        this.ui.setPoolName(this.pool.name);
        this.records.setActivePreset(this.pool.name);
      });
      this.cg.paused = true;
      dialog.addEventListener('close', () => {
        this.cg.paused = false;
        this.records.resumeTimer();
        if (document.activeElement?.matches('[data-util="pool"]')) document.activeElement.blur();
      }, { once: true });
    };
    this.ui.onOpenRecords = () => {
      this.ui.hideCardTooltip();
      this.records.pauseTimer();
      const dialog = this.records.openDialog({
        currentPresetName: this.pool.name,
        customPresets: this.pool.custom,
      });
      this.cg.paused = true;
      dialog.addEventListener('close', () => {
        this.cg.paused = false;
        this.records.resumeTimer();
        if (document.activeElement?.matches('[data-util="records"]')) document.activeElement.blur();
      }, { once: true });
    };
    this.ui.setPoolName(this.pool.name);
    this.speedMult = 1;
    this.runToken = 0; // Incremented on restart to safely abort stale async sequences
    this.phase = 'title'; // 'title' | 'intro' | 'draft_inspect' | 'draft_shuffle' | 'draft_pick' | 'opponent_dice' | 'player_dice' | 'scoring' | 'shop' | 'gameover'

    // Persistent Run State
    this.ante = 1;
    this.round = 1;
    this.gold = 0;
    this.totalWins = 0;
    this.bestSingleHand = 0;
    this.playerCards = [];
    this.opponentCards = [];
    this.playerItems = [];

    // Per-Round Volatile State
    this.roundConfig = null;
    this.playerScore = 0;
    this.opponentScore = null;
    this.handsLeft = 3;
    this.rerollsLeft = 3;
    this.totalHandsThisRound = 3;
    this.handIndex = 0;
    this.rerollsUsedThisRound = 0;
    this.handRerollsUsed = 0;
    this.prevPatternRank = 0;
    this.oppPrevPatternRank = 0;
    this.doubleBuffsThisHand = false;

    // Draft State
    this.draftPool = [];
    this.pickedDraftIndices = [];
    this.banishedDraftIndices = new Set();
    this._draftConfirmResolve = null;

    // Player Dice State
    this.currentDiceValues = [];
    this.specialDice = [];
    this.currentDieTypes = [];
    this.selectedDiceIndices = [];
    this.diceInputLocked = true;
    this._playerHandResolve = null;

    // Active Item Modes
    this.armedItemIndex = null;
    this.armedItemId = null;
    this.pickDebuffMode = false;
    this.nudgeTargetIndex = null;
    this.itemBusy = false;

    // 3D Physical Shop State
    this.shopStock = null;
    this.burnCardMode = false;
    this.shopBusy = false;
    this._shopLeaveResolve = null;
    this._touchShopFocusedKey = null;

    // Eyes Plaque Guidance Cleanup Handle
    this._eyesPlaqueCleanup = null;

    // Initialize 3D CG & Rigid-Body Physics Engine
    this.cg = new CGSceneEngine(this.canvas, {
      onDiceImpact: (...args) => audio.playDiceImpact(...args),
      onDicePour: (pan, far, count) => audio.playPour(pan, far, count),
      onTableHover: () => audio.playHover(),
      onDiceHover: (index) => { if (index >= 0) audio.playHover(); },
      onDiceToggle: (index, selected) => this._handleDiceToggle(index, selected),
      onSkullClick: () => this._handleSkullClick(),
      onSkullShake: (count, far, speed) => audio.playSkullShake(count, far, speed),
      onCardHover: (cardOrBack, screenPos) => this._handleCardHover(cardOrBack, screenPos),
      onCardInspectTap: (card, screenPos) => this._handleCardInspectTap(card, screenPos),
      onCardLeave: () => this.ui.hideCardTooltip(),
      onCardPickChange: (indices) => this._handleDraftPickChange(indices),
      onCardPeekClick: (index) => this._handleCardPeekClick(index),
      onCardSlide: (pan, speed) => audio.playCardSlide(pan, speed),
      onCardFlip: () => audio.playCardFlip(),
      onCardShuffle: () => audio.playCardShuffle(),
      onShopHover: (entry, screenPos) => this._handleShopHover(entry, screenPos),
      onShopLeave: () => {
        this._touchShopFocusedKey = null;
        this.ui.hideCardTooltip();
      },
      onShopClick: (entry) => this._handleShopClick(entry),
    });

    this._bindHostAndGlobalEvents();
  }

  // --------------------------------------------------------------------------
  // Initialization & Host Sync
  // --------------------------------------------------------------------------

  start() {
    this.cg.start();
    this.cg.transitionCamera('TITLE_FAR', 10);

    this.ui.bindUtilityButtons({
      onRules: () => this.ui.toggleRulesModal(PATTERNS),
      onSpeed: () => this._toggleSpeed(),
      onMute: () => this._toggleMute(),
    });
    this.ui.setSpeedDisplay(this.speedMult);

    // Sync initial host mute state if embedded in EveryDayGame stage
    if (window.EDG) {
      const initMuted = Boolean(window.EDG.muted);
      audio.setMuted(initMuted);
      this.ui.setMuteDisplay(initMuted);
      window.EDG.onMuteChange((muted) => {
        audio.setMuted(Boolean(muted));
        this.ui.setMuteDisplay(Boolean(muted));
      });
    } else {
      this.ui.setMuteDisplay(false);
    }

    this._syncAllHud();

    // Optional direct 3D shop preview mode (?preview=shop) for instant QA inspection
    const params = new URLSearchParams(window.location.search);
    if (params.get('preview') === 'shop') {
      this._openShopPreview();
      return;
    }

    this.ui.showTitle(() => {
      this._beginIntroAndRun();
    });
  }

  _bindHostAndGlobalEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof Element && e.target.closest('[data-util="pool"], [data-util="records"]')) return;
      if (document.querySelector('dialog[open]')) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      if (this.phase === 'title') return;

      if (e.key === 'r' || e.key === 'R') {
        audio.unlock();
        this.ui.toggleRulesModal(PATTERNS);
      } else if (e.key === '1') {
        this._setSpeed(1);
      } else if (e.key === '2') {
        this._setSpeed(2);
      }
    });
  }

  _toggleSpeed() {
    this._setSpeed(this.speedMult === 1 ? 2 : 1);
  }

  _setSpeed(mult) {
    this.speedMult = mult > 1 ? 2 : 1;
    this.ui.setSpeedDisplay(this.speedMult);
  }

  _toggleMute() {
    const next = !audio.isMuted();
    audio.setMuted(next);
    this.ui.setMuteDisplay(next);
  }

  sleep(ms) {
    const scaled = Math.max(16, Math.round(ms / this.speedMult));
    return new Promise((resolve) => setTimeout(resolve, scaled));
  }

  isStale(token) {
    return token !== this.runToken;
  }

  async speak(text, { holdMs = 0, mood = null, instant = false } = {}) {
    if (mood) this.cg.setEyesMood(mood);
    await this.ui.showSubtitle(text, {
      instant,
      holdMs: holdMs > 0 ? Math.round(holdMs / this.speedMult) : 0,
      onChar: () => audio.playVoiceMumble(mood),
    });
  }

  positionEyesPlaque() {
    const anchor = this.cg.getEyesAnchorScreenPos();
    if (!anchor || !anchor.visible) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const maxLeft = Math.max(vw * 0.50, vw - 178);
    const left = Math.max(vw * 0.50, Math.min(maxLeft, anchor.x + 24));
    const top = Math.max(vh * 0.13, Math.min(vh * 0.34, anchor.y - 18));
    this.ui.eyesPlaqueAnchor.style.left = `${Math.round(left)}px`;
    this.ui.eyesPlaqueAnchor.style.top = `${Math.round(top)}px`;
  }

  _clearEyesPlaqueWait() {
    if (typeof this._eyesPlaqueCleanup === 'function') {
      const fn = this._eyesPlaqueCleanup;
      this._eyesPlaqueCleanup = null;
      fn();
    }
  }

  waitEyesPlaque(label) {
    this._clearEyesPlaqueWait();
    return new Promise((resolve) => {
      let done = false;
      const hintText = isTouchDevice()
        ? '点击上方眼睛旁铭牌继续'
        : '点击眼睛旁铭牌 或 按 [Space] 继续';

      const onResize = () => this.positionEyesPlaque();

      const onKeyDown = (e) => {
        if (done) return;
        if (
          this.ui.rulesModalEl ||
          document.querySelector('dialog[open]') ||
          (e.target instanceof Element && e.target.closest('[data-util="pool"], [data-util="records"]'))
        ) return;
        if (e.code === 'Space' || e.code === 'Enter') {
          e.preventDefault();
          audio.unlock();
          audio.playClick();
          finish();
        }
      };

      const urgeTimer = setTimeout(() => {
        if (done) return;
        this.cg.setEyesAttentionPlaque(true);
        this.ui.setEyesPlaqueUrging(true);
      }, 2000);

      const cleanup = () => {
        clearTimeout(urgeTimer);
        window.removeEventListener('resize', onResize);
        window.removeEventListener('keydown', onKeyDown);
        this.cg.setEyesAttentionPlaque(false);
        this.ui.setEyesPlaqueUrging(false);
        this.ui.hideEyesPlaque();
      };

      const finish = () => {
        if (done) return;
        done = true;
        this._eyesPlaqueCleanup = null;
        cleanup();
        resolve();
      };

      this._eyesPlaqueCleanup = () => {
        if (done) return;
        done = true;
        cleanup();
      };

      this.positionEyesPlaque();
      window.addEventListener('resize', onResize);
      window.addEventListener('keydown', onKeyDown);
      this.ui.showEyesPlaque(label, finish, { hintText });
    });
  }

  // --------------------------------------------------------------------------
  // Run Lifecycle
  // --------------------------------------------------------------------------

  async _beginIntroAndRun() {
    const token = ++this.runToken;
    this.phase = 'intro';
    audio.unlock();
    audio.setScene('intro');

    this._resetRunState();
    this.records.startRun(this.pool.name, { ante: 1, round: 1 });
    this._syncAllHud();

    // Push camera smoothly from distant void to the hero billiard table
    await this.cg.transitionCamera('TABLE_HERO', 1450);
    if (this.isStale(token)) return;

    // Eyes rise slowly from darkness across the table
    audio.playEyes();
    await this.cg.summonEyes();
    if (this.isStale(token)) return;

    await this.speak('烛火渐稳。欢迎入座……今夜先盲分红绿塔罗，再以头骨掷骰，凭博饼论生死。', {
      mood: 'curious',
    });
    if (this.isStale(token)) return;

    await this.waitEyesPlaque('应约入局');
    if (this.isStale(token)) return;

    await this._runRound(token);
  }

  async _restartRun() {
    const token = ++this.runToken;
    this.phase = 'intro';
    audio.unlock();
    audio.setScene('intro');

    this._clearEyesPlaqueWait();
    this.ui.hideGameOver();
    this.ui.hideRoundBanner();
    this.ui.hideShopChrome();
    this.ui.hideDiceActionBar();
    this.ui.hideDraftPickControls();
    this.ui.hideNudgeControls();
    this.ui.showScoringBanner({ visible: false });

    this.cg.setShopInteractive(false);
    this.cg.clearShopFocus();
    this.cg.clearCardInspectFocus();
    this.cg.clearDice();
    this.cg.clearDraftCards();
    this.cg.hideSkull();

    this._resetRunState();
    this.records.startRun(this.pool.name, { ante: 1, round: 1 });
    this._syncAllHud();

    await this.cg.transitionCamera('TABLE_HERO', 800);
    if (this.isStale(token)) return;

    audio.playEyes();
    await this.cg.summonEyes();
    if (this.isStale(token)) return;

    await this.speak('烛火重燃。这一次，莫再让红四溜走。', { mood: 'curious' });
    if (this.isStale(token)) return;

    await this.sleep(360);
    if (this.isStale(token)) return;

    await this._runRound(token);
  }

  _resetRunState() {
    this.ante = 1;
    this.round = 1;
    this.gold = 0;
    this.totalWins = 0;
    this.bestSingleHand = 0;
    this.playerCards = [];
    this.opponentCards = [];
    this.playerItems = [];
    this.playerScore = 0;
    this.opponentScore = null;
    this.armedItemIndex = null;
    this.armedItemId = null;
    this.pickDebuffMode = false;
    this.nudgeTargetIndex = null;
    this.shopStock = null;
    this.burnCardMode = false;
    this.shopBusy = false;
    this._touchShopFocusedKey = null;
    this.prevPatternRank = 0;
    this.oppPrevPatternRank = 0;
    this.doubleBuffsThisHand = false;
    this.banishedDraftIndices = new Set();
    this.currentDieTypes = [];
  }

  _grantOpeningItems(ante, count) {
    if (count <= 0 || this.playerItems.length >= 3) return [];
    const granted = [];
    // Round 1 Ante 1 always grants 窥视之镜 so the player immediately feels Buckshot Roulette item synergy
    if (ante === 1 && this.playerItems.length === 0) {
      const mirror = getItemById('peep_mirror');
      if (mirror) {
        const inst = { ...mirror, instanceId: makeInstanceId(mirror.id) };
        this.playerItems.push(inst);
        granted.push(inst);
      }
    }
    const candidates = ITEMS.filter((it) => it.id !== 'loaded_six');
    while (granted.length < count && this.playerItems.length < 3) {
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      if (!pick) break;
      const inst = { ...pick, instanceId: makeInstanceId(pick.id) };
      this.playerItems.push(inst);
      granted.push(inst);
    }
    return granted;
  }

  _syncAllHud() {
    this.ui.updateHud({
      ante: this.ante,
      round: this.round,
      roundsPerAnte: 3,
      gold: this.gold,
      playerScore: this.playerScore,
      opponentScore: this.opponentScore,
      targetScore: this.opponentScore,
      handsLeft: this.handsLeft,
      rerollsLeft: this.rerollsLeft,
      reward: roundReward(this.playerScore, this.opponentScore, this.roundConfig?.winRewardGold ?? 0),
      hudVisible: this.phase !== 'title',
    });

    this.ui.renderCardTrays({
      playerCards: this.playerCards,
      opponentCards: this.opponentCards,
      pickDebuffMode: this.pickDebuffMode,
      pickDebuffLabel: this.armedItemId === 'alchemist_flame' ? '炼' : '厄',
      onPickDebuff: (card, idx) => this._handlePickDebuffForItem(card, idx),
      burnCardMode: this.burnCardMode,
      burnPrice: this.shopStock?.burn?.price ?? 5,
      onBurnCard: (card, origIdx) => this._handleBurnCardInShop(card, origIdx),
      onCancelBurn: () => this._setShopBurnMode(false),
      describeCard: (card, owner) => describeCardLiveNote(card, {
        cards: owner === 'opponent' ? this.opponentCards : this.playerCards,
        prevPatternRank: owner === 'opponent' ? this.oppPrevPatternRank : this.prevPatternRank,
      }),
    });

    const activeItemPhase =
      this.phase === 'draft_pick'
        ? 'draft_pick'
        : this.phase === 'player_dice' && !this.diceInputLocked
          ? 'player_dice'
          : null;

    this.ui.renderItemTray({
      items: this.playerItems,
      activePhase: activeItemPhase,
      activeItemId: this.armedItemId,
      onUseItem: (item, idx) => this._handleUseItem(item, idx),
      describeTarget: item => {
        if (item.id === 'wax_mold') {
          const plan = planWaxClone(this.currentDiceValues, this.selectedDiceIndices);
          return plan.error ? plan.error : `拓印 ${plan.face} 点 → 本手新增 1 颗同点幽灵骰`;
        }
        if (item.id === 'bell_overdrive') {
          if (this.doubleBuffsThisHand) return '本手双响神钟已生效';
          const buffCount = this.playerCards.filter(c => c.kind === 'buff').length;
          return buffCount > 0 ? `本手 ${buffCount} 张增益塔罗各触发两次` : '手中暂无增益塔罗可双响';
        }
        if (item.id === 'alchemist_flame') {
          const debuffCount = this.playerCards.filter(c => c.kind === 'debuff').length;
          return debuffCount > 0 ? `可选 ${debuffCount} 张厄咒炼为同稀有度增益` : '手中暂无厄咒可淬炼';
        }
        if (item.id === 'ash_banish') {
          const remaining = this.draftPool.length - this.banishedDraftIndices.size;
          return remaining > 1 ? '点选 1 张暗牌亮明并烧毁（双方均不得）' : '牌桌仅剩 1 张牌，无法烧毁';
        }
        const edit = planDiceEdit(item.id, this.currentDiceValues, this.selectedDiceIndices);
        if (!edit) return '';
        if (edit.error) return edit.error;
        const before = this.selectedDiceIndices.map(i => this.currentDiceValues[i]);
        return `${before.join('、')} → ${edit.faces.join('、')}`;
      },
    });
  }

  // --------------------------------------------------------------------------
  // Single Round Loop: Phase 1 (Draft) -> Phase 2A (Opponent) -> Phase 2B (Player)
  // --------------------------------------------------------------------------

  async _runRound(token) {
    if (this.isStale(token)) return;

    this.roundConfig = getRoundConfig(this.ante, this.round);
    this.specialDice = [];
    const mods = getPlayerRoundModifiers(this.playerCards);

    this.totalHandsThisRound = this.roundConfig.playerHands + mods.extraHands;
    this.handsLeft = this.totalHandsThisRound;
    this.rerollsLeft = Math.max(mods.minRerolls, this.roundConfig.playerRerolls + mods.extraRerolls);
    this.playerScore = 0;
    this.opponentScore = null;
    this.handIndex = 0;
    this.rerollsUsedThisRound = 0;
    this.handRerollsUsed = 0;
    this.prevPatternRank = 0;
    this.oppPrevPatternRank = 0;
    this.doubleBuffsThisHand = false;
    this.banishedDraftIndices = new Set();
    this.currentDieTypes = [];
    this.armedItemIndex = null;
    this.armedItemId = null;
    this.pickDebuffMode = false;
    this.nudgeTargetIndex = null;

    // Grant opening tactical relic(s) on Round 1 of each Ante
    if (this.round === 1 && this.roundConfig.anteOpeningGiftCount > 0) {
      const gifted = this._grantOpeningItems(this.ante, this.roundConfig.anteOpeningGiftCount);
      if (gifted.length > 0) {
        this._syncAllHud();
        gifted.forEach((it, i) => {
          setTimeout(() => {
            this.ui.spawnFloatingPopup(
              `✦ 获赠遗物：${it.name}`,
              'gold',
              window.innerWidth * 0.78,
              window.innerHeight * (0.74 - i * 0.06)
            );
          }, i * 180);
        });
      }
    }

    this._syncAllHud();

    // PHASE 1: Blind Draft
    await this._runDraftPhase(token);
    if (this.isStale(token)) return;

    // PHASE 2A: Opponent Skull Roll & AI Demo
    await this._runOpponentDicePhase(token);
    if (this.isStale(token)) return;

    // PHASE 2B: Player Skull Roll & Manual Scoring
    await this._runPlayerDicePhase(token);
    if (this.isStale(token)) return;

    // PHASE 3: Settlement
    await this._resolveRoundOutcome(token);
  }

  // --------------------------------------------------------------------------
  // Phase 1: Dark Blind Draft & Eye-Trackable Shuffle
  // --------------------------------------------------------------------------

  async _runDraftPhase(token) {
    this.phase = 'draft_inspect';
    audio.setScene('draft');
    this.pickedDraftIndices = [];
    this.banishedDraftIndices = new Set();
    this.draftPool = createDraftPool(this.roundConfig, Math.random, this.pool.ids);
    this._syncAllHud();

    await this.cg.transitionCamera('TABLE_DRAFT', 780);
    if (this.isStale(token)) return;

    this.cg.setEyesMood('curious');
    await this.cg.presentDraftCards(this.draftPool, this.speedMult);
    if (this.isStale(token)) return;

    this.cg.setCardInteractionMode('inspect');

    const revealLine = this.roundConfig.isTutorialRound
      ? isTouchDevice()
        ? '轻点桌面四张牌细看效果——绿芒为眷，赤棘为厄。记住位置后，点眼睛旁「收牌洗切」。'
        : '先悬停细看这四张牌——绿芒为眷，赤棘为厄。记住它们的位置，然后点眼睛旁铭牌或按空格洗牌。'
      : pickLine(NARRATIVE.firstReveal);
    await this.speak(revealLine, { mood: 'curious' });
    if (this.isStale(token)) return;

    await this.waitEyesPlaque('收牌洗切');
    if (this.isStale(token)) return;

    // Shuffle!
    this.phase = 'draft_shuffle';
    audio.setScene('blind');
    this.ui.hideCardTooltip();
    this.cg.clearCardInspectFocus();
    this.cg.setCardInteractionMode('none');
    this._syncAllHud();

    this.speak(pickLine(NARRATIVE.shuffleTaunt), { mood: 'smug' });

    await this.cg.shuffleDraftCards({
      swaps: this.roundConfig.shuffleSwaps,
      swapDurationMs: this.roundConfig.swapDurationMs,
      hasFakeSwap: this.roundConfig.hasFakeSwap,
      speedMult: this.speedMult,
    });
    if (this.isStale(token)) return;

    // Blind pick
    this.phase = 'draft_pick';
    this.pickedDraftIndices = [];
    this.cg.setCardInteractionMode('pick');
    this._syncAllHud();

    const pickHint =
      this.roundConfig.isTutorialRound && this.playerItems.some((it) => it.id === 'peep_mirror')
        ? '任意挑选 1～4 张牌（可用右下角「窥视之镜」偷看一张真身），其余全归对面。'
        : pickLine(NARRATIVE.draftPickPrompt);
    this.speak(pickHint, { mood: 'curious' });

    this._renderDraftPickBar();

    // Wait for player confirmation
    await new Promise((resolve) => {
      this._draftConfirmResolve = resolve;
    });
    if (this.isStale(token)) return;

    this.ui.hideDraftPickControls();
    this.ui.hideCardTooltip();
    this._cancelArmedItem(false);
    this.cg.setCardInteractionMode('none');

    const pickedSet = new Set(
      this.pickedDraftIndices.filter((idx) => !this.banishedDraftIndices.has(idx))
    );
    const takenCards = [];
    const leftCards = [];
    this.draftPool.forEach((card, idx) => {
      if (this.banishedDraftIndices.has(idx)) return;
      const copy = { ...card, uid: makeInstanceId(card.id) };
      if (pickedSet.has(idx)) takenCards.push(copy);
      else leftCards.push(copy);
    });

    await this.cg.resolveDraftPick([...pickedSet], this.speedMult);
    if (this.isStale(token)) return;

    this.playerCards.push(...takenCards);
    this.opponentCards.push(...leftCards);

    // Recompute round reroll modifiers immediately in case hourglass/lead_weight was just drafted!
    const updatedMods = getPlayerRoundModifiers(this.playerCards);
    this.totalHandsThisRound = this.roundConfig.playerHands + updatedMods.extraHands;
    this.handsLeft = this.totalHandsThisRound;
    this.rerollsLeft = Math.max(
      updatedMods.minRerolls,
      this.roundConfig.playerRerolls + updatedMods.extraRerolls
    );

    this._syncAllHud();

    const gotDebuff = takenCards.some((c) => c.kind === 'debuff');
    const gotBuff = takenCards.some((c) => c.kind === 'buff');
    if (gotDebuff && !gotBuff) {
      audio.playDebuffTrigger();
      this.cg.pulseTableLight(0xc43b37, 0.55);
      await this.speak(pickLine(NARRATIVE.draftResultDebuff), { mood: 'smug' });
    } else if (gotBuff && !gotDebuff) {
      audio.playBuffTrigger();
      this.cg.pulseTableLight(0x7be882, 0.5);
      await this.speak(pickLine(NARRATIVE.draftResultBuff), { mood: 'angry' });
    } else {
      audio.playCardFlip();
      await this.speak('恩赐与厄咒并收袖中。胜负如何，且看骨骰。', { mood: 'curious' });
    }
    if (this.isStale(token)) return;
    await this.sleep(420);
  }

  _handleCardHover(cardOrBack, screenPos) {
    if (!cardOrBack) return;
    const x = screenPos?.x ?? window.innerWidth * 0.5;
    const y = screenPos?.y ?? window.innerHeight * 0.45;
    if (cardOrBack.isBack) {
      if (this.armedItemId === 'peep_mirror') {
        this.ui.showCardTooltip(
          {
            name: '窥视暗面',
            kind: 'item',
            description: '点击这张背面牌，以裂镜映出其真容 2.5 秒。',
          },
          x,
          y,
          '窥视之镜'
        );
      } else if (this.armedItemId === 'ash_banish') {
        this.ui.showCardTooltip(
          {
            name: '黑蜡焚契',
            kind: 'burn',
            description: '点击这张背面牌，亮明真身后将其当场烧毁，双方皆不可得。',
          },
          x,
          y,
          '焚契黑蜡'
        );
      }
      return;
    }
    const ownerLabel = cardOrBack.kind === 'buff' ? '增益塔罗' : '厄咒塔罗';
    this.ui.showCardTooltip(cardOrBack, x, y, ownerLabel);
  }

  _handleCardInspectTap(card, screenPos) {
    if (this.phase !== 'draft_inspect' || !card || card.isBack) return;
    audio.unlock();
    audio.playHover();
    const x = screenPos?.x ?? window.innerWidth * 0.5;
    const y = screenPos?.y ?? window.innerHeight * 0.45;
    const ownerLabel = card.kind === 'buff' ? '增益塔罗' : '厄咒塔罗';
    this.ui.showCardTooltip(card, x, y, ownerLabel, null, {
      pinned: true,
      onDismiss: () => this.cg.clearCardInspectFocus(),
    });
  }

  _handleDraftPickChange(indices) {
    if (this.phase !== 'draft_pick') return;
    this.pickedDraftIndices = Array.isArray(indices)
      ? indices.filter((idx) => !this.banishedDraftIndices.has(idx))
      : [];
    this._renderDraftPickBar();
  }

  _renderDraftPickBar() {
    this.ui.showDraftPickControls({
      pickedCount: this.pickedDraftIndices.length,
      totalCount: Math.max(0, this.draftPool.length - this.banishedDraftIndices.size),
      onConfirm: () => {
        if (this.pickedDraftIndices.length < 1 || this.itemBusy) return;
        audio.playClick();
        const res = this._draftConfirmResolve;
        this._draftConfirmResolve = null;
        if (res) res();
      },
    });
  }

  async _handleCardPeekClick(index) {
    if (this.phase !== 'draft_pick' || this.itemBusy || this.banishedDraftIndices.has(index)) return;
    const card = this.draftPool[index];
    if (!card) return;

    if (this.armedItemId === 'peep_mirror') {
      this.itemBusy = true;
      this._consumeArmedItem();
      this.cg.setCardInteractionMode('none');
      audio.playItemUse();
      this.cg.pulseTableLight(0xe6c373, 0.55);
      this.speak(NARRATIVE.itemUse.peep_mirror, { mood: 'shocked' });

      this.ui.showCardTooltip(
        card,
        window.innerWidth * 0.58,
        window.innerHeight * 0.34,
        card.kind === 'buff' ? '镜中真身 · 增益' : '镜中真身 · 厄咒'
      );

      await this.cg.peekDraftCard(index, 2500);
      this.ui.hideCardTooltip();
      this.itemBusy = false;

      if (this.phase === 'draft_pick') {
        this.cg.setCardInteractionMode('pick');
        this._syncAllHud();
      }
      return;
    }

    if (this.armedItemId === 'ash_banish') {
      const remaining = this.draftPool.length - this.banishedDraftIndices.size;
      if (remaining <= 1) {
        this.ui.spawnFloatingPopup('牌桌至少需保留 1 张牌', 'neutral');
        this._cancelArmedItem(true);
        return;
      }
      this.itemBusy = true;
      this._consumeArmedItem();
      this.cg.setCardInteractionMode('none');
      audio.playBurnCard();
      this.cg.pulseTableLight(0xd9462f, 0.72);
      this.ui.triggerFlash('#d9462f', 0.28);
      this.speak(NARRATIVE.itemUse.ash_banish, { mood: 'angry' });

      this.ui.showCardTooltip(
        card,
        window.innerWidth * 0.58,
        window.innerHeight * 0.34,
        card.kind === 'buff' ? '黑蜡已焚 · 增益' : '黑蜡已焚 · 厄咒'
      );

      this.banishedDraftIndices.add(index);
      this.pickedDraftIndices = this.pickedDraftIndices.filter((i) => i !== index);
      await this.cg.banishDraftCard(index, 950);
      this.ui.hideCardTooltip();
      this.ui.spawnFloatingPopup(`已烧毁「${card.name}」`, 'debuff');
      this.itemBusy = false;

      if (this.phase === 'draft_pick') {
        this.cg.setCardInteractionMode('pick');
        this._syncAllHud();
        this._renderDraftPickBar();
      }
    }
  }

  // --------------------------------------------------------------------------
  // Phase 2A: Opponent 👀 Skull Roll & Embedded Tutorial AI
  // --------------------------------------------------------------------------

  async _runOpponentDicePhase(token) {
    this.phase = 'opponent_dice';
    audio.setScene('opponent');
    this.opponentScore = this.roundConfig.opponentFloor;
    this._syncAllHud();

    await this.cg.transitionCamera('TABLE_DICE', 720);
    if (this.isStale(token)) return;

    const startLine = this.roundConfig.isTutorialRound
      ? '对面先掷两手，看清它的锁骰与重投手法——血红 4 点为尊，右上可随时查 [R] 牌型。'
      : pickLine(NARRATIVE.opponentTurnStart);
    await this.speak(startLine, { mood: 'curious' });
    if (this.isStale(token)) return;

    // Show opponent base pressure floor transparently
    this.ui.spawnFloatingPopup(
      `暗影底分 +${this.roundConfig.opponentFloor}`,
      'debuff',
      window.innerWidth * 0.2,
      window.innerHeight * 0.2
    );

    await this.cg.presentSkull('opponent');
    if (this.isStale(token)) return;

    const oppMods = getPlayerRoundModifiers(this.opponentCards);
    let oppRerollsLeft = Math.max(
      oppMods.minRerolls,
      this.roundConfig.opponentHands * this.roundConfig.opponentRerollsPerHand + oppMods.extraRerolls
    );
    let oppRerollsUsedRound = 0;
    this.oppPrevPatternRank = 0;

    for (let h = 0; h < this.roundConfig.opponentHands; h += 1) {
      if (this.isStale(token)) return;

      let diceValues = await this.cg.rollDice({
        count: this.roundConfig.opponentDiceCount,
        owner: 'opponent',
        speedMult: this.speedMult,
      });
      if (this.isStale(token)) return;

      let oppRerollsUsed = 0;
      let decision = planOpponentTurn({
        diceValues,
        cards: this.opponentCards,
        canReroll: oppRerollsLeft > 0,
        ante: this.ante,
        round: this.round,
        handIndex: h,
        prevPatternRank: this.oppPrevPatternRank,
      });

      if (decision.action === 'reroll' && decision.rerollIndices.length > 0 && oppRerollsLeft > 0) {
        // Visually demonstrate locking valuable dice (tutorial on R1!)
        this.speak(decision.thoughtLine, { mood: 'curious' });
        if (decision.lockIndices.length > 0) {
          this.cg.setDiceSelection(decision.lockIndices, 'opponent');
          audio.playDiceLock(true);
        }
        await this.sleep(this.roundConfig.isTutorialRound && h === 0 ? 880 : 480);
        if (this.isStale(token)) return;

        oppRerollsLeft -= 1;
        oppRerollsUsed = 1;
        oppRerollsUsedRound += 1;
        diceValues = await this.cg.rerollUnlockedDice({
          keepIndices: decision.lockIndices,
          owner: 'opponent',
          speedMult: this.speedMult,
        });
        if (this.isStale(token)) return;

        decision = planOpponentTurn({
          diceValues,
          cards: this.opponentCards,
          canReroll: false,
          ante: this.ante,
          round: this.round,
          handIndex: h,
          prevPatternRank: this.oppPrevPatternRank,
        });
      }

      const scoredIndices = decision.selectedIndices.length > 0
        ? decision.selectedIndices
        : diceValues.map((_, i) => i);
      const selectedValues = scoredIndices.map((idx) => diceValues[idx]);

      this.cg.setDiceSelection(scoredIndices, 'opponent');
      await this.cg.arrangeDiceForScoring({
        scoredIndices,
        owner: 'opponent',
        speedMult: this.speedMult,
      });
      if (this.isStale(token)) return;

      const result = scoreHand({
        selectedValues,
        allValues: diceValues,
        cards: this.opponentCards,
        handIndex: h,
        totalHands: this.roundConfig.opponentHands,
        rerollsUsed: oppRerollsUsedRound,
        handRerollsUsed: oppRerollsUsed,
        prevPatternRank: this.oppPrevPatternRank,
        isOpponent: true,
      });

      await this._playScoringSequence(result, scoredIndices, {
        isOpponent: true,
        token,
      });
      if (this.isStale(token)) return;

      this.oppPrevPatternRank = result.pattern.rank;
      this.opponentScore += result.finalScore;
      this._syncAllHud();

      await this.sleep(h === 0 ? 450 : 620);
      if (this.isStale(token)) return;

      this.cg.clearDice();
      this.ui.showScoringBanner({ visible: false });
    }

    await this.speak(
      `对面定标 ${this.opponentScore} 分。${pickLine(NARRATIVE.opponentScore)}`,
      { mood: 'smug' }
    );
    await this.sleep(450);
  }

  // --------------------------------------------------------------------------
  // Phase 2B: Player Skull Roll, Locking/Rerolling & Manual Scoring
  // --------------------------------------------------------------------------

  async _runPlayerDicePhase(token) {
    this.phase = 'player_dice';
    audio.setScene('player');
    this.diceInputLocked = true;
    this._syncAllHud();

    const introPrompt = this.roundConfig.isTutorialRound
      ? '点骰锁定，点右上头骨重掷。打完三手，分数翻倍，赏筹也翻倍。'
      : pickLine(NARRATIVE.playerTurnStart);
    this.speak(introPrompt, { mood: 'curious' });

    while (this.handsLeft > 0) {
      if (this.isStale(token)) return;

      this.handRerollsUsed = 0;
      this.doubleBuffsThisHand = false;
      this.selectedDiceIndices = [];
      this.currentDieTypes = [
        ...Array(this.roundConfig.playerDiceCount).fill(null),
        ...this.specialDice,
      ];
      this.diceInputLocked = true;
      this._cancelArmedItem(false);
      this._syncAllHud();

      if (this.handsLeft === 1) audio.setScene('last');
      await this.cg.presentSkull('player');
      if (this.isStale(token)) return;

      this.currentDiceValues = await this.cg.rollDice({
        count: this.roundConfig.playerDiceCount + this.specialDice.length,
        specialColors: this.specialDice.map(id => SPECIAL_DICE[id].color),
        owner: 'player',
        speedMult: this.speedMult,
      });
      if (this.isStale(token)) return;

      // Enable interactive selection & reroll loop for this hand
      this.diceInputLocked = false;
      this.cg.setDiceInteractive(true);
      this.cg.setSkullInteractive(this.rerollsLeft > 0);
      this._syncAllHud();
      this._refreshDiceActionBar();

      // 即使已经领先也打完本轮，让最后一手效果照常触发。
      await new Promise((resolve) => {
        this._playerHandResolve = resolve;
      });
      if (this.isStale(token)) return;

      // Execute scoring sequence
      this.diceInputLocked = true;
      this._cancelArmedItem(false);
      this.cg.setDiceInteractive(false);
      this.cg.setSkullInteractive(false);
      this.ui.hideDiceActionBar();
      this.ui.hideNudgeControls();
      this._syncAllHud();

      const scoredIndices = this.selectedDiceIndices.slice().sort((a, b) => a - b);

      await this.cg.arrangeDiceForScoring({
        scoredIndices,
        owner: 'player',
        speedMult: this.speedMult,
      });
      if (this.isStale(token)) return;

      const result = this._scorePlayerSelection(scoredIndices);

      await this._playScoringSequence(result, scoredIndices, {
        isOpponent: false,
        token,
      });
      if (this.isStale(token)) return;

      this.playerScore += result.finalScore;
      this.prevPatternRank = result.pattern.rank;
      this.doubleBuffsThisHand = false;
      if (result.finalScore > this.bestSingleHand) {
        this.bestSingleHand = result.finalScore;
      }
      this.records.recordHandScore(result.finalScore, this.pool.name);
      this.handsLeft -= 1;
      this.handIndex += 1;
      this._syncAllHud();

      // 领先后显示下一档目标，最后一手仍然完整播放。
      if (this.handsLeft && this.playerScore > this.opponentScore) {
        const next = Math.floor(this.playerScore / this.opponentScore) + 1;
        this.speak(`还剩 ${this.handsLeft} 手，再得 ${next * this.opponentScore - this.playerScore} 分，赏筹升至 ${next} 倍。`, { mood: 'shocked' });
      } else if (result.pattern.isZhuangyuan || result.intensityTier >= 5) {
        await this.speak(pickLine(NARRATIVE.playerScoreZhuangyuan), { mood: 'shocked' });
      } else if (result.intensityTier >= 3) {
        await this.speak(pickLine(NARRATIVE.playerScoreHigh), { mood: 'angry' });
      } else {
        this.speak(pickLine(NARRATIVE.playerScoreNormal), { mood: 'curious' });
      }
      if (this.isStale(token)) return;

      await this.sleep(580);
      if (this.isStale(token)) return;

      this.cg.clearDice();
      this.ui.showScoringBanner({ visible: false });
    }

    this.cg.hideSkull();
  }

  _dieType(index) {
    const t = this.currentDieTypes[index];
    return t && t !== 'wax_ghost' ? t : undefined;
  }

  _isWaxGhostDie(index) {
    return this.currentDieTypes[index] === 'wax_ghost';
  }

  _handleDiceToggle(index, selected) {
    if (this.phase !== 'player_dice' || this.diceInputLocked || this.itemBusy) return;

    // If 'nudge_pip' is armed waiting for a die target, intercept click to open nudge bar!
    if (this.armedItemId === 'nudge_pip') {
      this.selectedDiceIndices = [index];
      this.cg.setDiceSelection(this.selectedDiceIndices, 'player');
      audio.playDiceLock(true);
      this._openNudgeBarForDie(index);
      return;
    }

    const pos = this.selectedDiceIndices.indexOf(index);
    if (selected && pos === -1) {
      this.selectedDiceIndices.push(index);
    } else if (!selected && pos !== -1) {
      this.selectedDiceIndices.splice(pos, 1);
    }
    this.selectedDiceIndices.sort((a, b) => a - b);
    audio.playDiceLock(selected, this.cg.getDicePan(index));
    this._refreshDiceActionBar();
  }

  _handleSkullClick() {
    if (this.phase !== 'player_dice' || this.diceInputLocked || this.itemBusy) return;
    this._performPlayerReroll();
  }

  async _performPlayerReroll() {
    if (this.phase !== 'player_dice' || this.diceInputLocked || this.itemBusy) return;
    if (this.rerollsLeft <= 0) {
      audio.playDiceLock(false);
      this.ui.spawnFloatingPopup('重掷次数已尽', 'debuff');
      return;
    }
    const ghostIndices = this.currentDiceValues
      .map((_, i) => i)
      .filter((i) => this._isWaxGhostDie(i));
    const keepSet = new Set([...this.selectedDiceIndices, ...ghostIndices]);
    if (keepSet.size >= this.currentDiceValues.length) {
      audio.playDiceLock(false);
      this.ui.spawnFloatingPopup('请至少松开 1 颗可重掷骰子（蜡骰不可重掷）', 'neutral');
      return;
    }

    this._cancelArmedItem(false);
    this.diceInputLocked = true;
    audio.playClick();
    this.rerollsLeft -= 1;
    this.rerollsUsedThisRound += 1;
    this.handRerollsUsed += 1;

    this.cg.setDiceInteractive(false);
    this.cg.setSkullInteractive(false);
    this.ui.hideDiceActionBar();
    this._syncAllHud();

    const prevSelected = this.selectedDiceIndices.slice();
    const keepIndices = [...keepSet].sort((a, b) => a - b);
    const token = this.runToken;

    this.currentDiceValues = await this.cg.rerollUnlockedDice({
      keepIndices,
      owner: 'player',
      speedMult: this.speedMult,
    });
    if (this.isStale(token)) return;

    this.selectedDiceIndices = prevSelected;
    this.cg.setDiceSelection(this.selectedDiceIndices, 'player');

    this.diceInputLocked = false;
    this.cg.setDiceInteractive(true);
    this.cg.setSkullInteractive(this.rerollsLeft > 0);
    this._syncAllHud();
    this._refreshDiceActionBar();
  }

  _scorePlayerSelection(indices) {
    return scoreHand({
      selectedValues: indices.map(i => this.currentDiceValues[i]),
      allValues: this.currentDiceValues,
      selectedDieTypes: indices.map(i => this._dieType(i)),
      cards: this.playerCards,
      handIndex: this.handIndex,
      totalHands: this.totalHandsThisRound,
      rerollsUsed: this.rerollsUsedThisRound,
      handRerollsUsed: this.handRerollsUsed,
      prevPatternRank: this.prevPatternRank,
      doubleBuffs: this.doubleBuffsThisHand,
    });
  }

  _refreshDiceActionBar() {
    if (this.phase !== 'player_dice' || this.diceInputLocked) return;
    if (this.nudgeTargetIndex !== null) return;

    const preview = this._scorePlayerSelection(this.selectedDiceIndices);
    const unlockedRerollable = this.currentDiceValues.some(
      (_, i) => !this.selectedDiceIndices.includes(i) && !this._isWaxGhostDie(i)
    );
    this.ui.showDiceActionBar({
      pattern: preview.pattern,
      selectedCount: this.selectedDiceIndices.length,
      preview,
      doubleBuffsActive: this.doubleBuffsThisHand,
      canScore: this.selectedDiceIndices.length > 0,
      canReroll: this.rerollsLeft > 0 && unlockedRerollable,
      handsLeft: this.handsLeft,
      rerollsLeft: this.rerollsLeft,
      onScore: () => {
        if (this.selectedDiceIndices.length === 0 || this.diceInputLocked || this.itemBusy) return;
        audio.playClick();
        const res = this._playerHandResolve;
        this._playerHandResolve = null;
        if (res) res('score');
      },
      onReroll: () => this._performPlayerReroll(),
      onSelectAll: () => {
        this.selectedDiceIndices = this.currentDiceValues.map((_, i) => i);
        this.cg.setDiceSelection(this.selectedDiceIndices, 'player');
        audio.playDiceLock(true);
        this._refreshDiceActionBar();
      },
      onClearSelect: () => {
        this.selectedDiceIndices = [];
        this.cg.setDiceSelection([], 'player');
        audio.playDiceLock(false);
        this._refreshDiceActionBar();
      },
    });
  }

  // --------------------------------------------------------------------------
  // Balatro-Grade Step-by-Step Scoring Playback
  // --------------------------------------------------------------------------

  async _playScoringSequence(result, scoredIndices, { isOpponent, token }) {
    const baseStepDelay = isOpponent ? 210 : 340;
    const steps = Array.isArray(result.steps) ? result.steps : [];

    this.ui.showScoringBanner({
      patternName: result.pattern.isZhuangyuan
        ? `【状元】${result.pattern.name}`
        : result.pattern.name,
      chips: 0,
      mult: 1,
      total: 0,
      isOpponent,
      visible: true,
    });

    // Quick sequential 3D dice pop pulse before/during pattern reveal
    for (let i = 0; i < scoredIndices.length; i += 1) {
      if (this.isStale(token)) return;
      this.cg.pulseDie(scoredIndices[i], isOpponent ? 0.65 : 1.0);
      audio.playScoreTick(i, false, this.cg.getDicePan(scoredIndices[i]));
      await this.sleep(isOpponent ? 65 : 105);
    }

    // Play each step in the Balatro Chips × Mult pipeline
    for (let i = 0; i < steps.length; i += 1) {
      if (this.isStale(token)) return;
      const step = steps[i];

      if (step.sourceType === 'die') this.cg.pulseDie(scoredIndices[step.dieIndex], 1.35);
      this.ui.animateScoreStep(step);

      if (step.sourceType === 'pattern') {
        audio.playScoreTick(scoredIndices.length + 1, false);
        if (result.pattern.isZhuangyuan) {
          this.cg.pulseTableLight(0xf5c865, 0.9);
          this.cg.addScreenShake(0.35);
        }
      } else if (step.kind === 'debuff') {
        audio.playDebuffTrigger();
        this.cg.pulseTableLight(0xc93530, 0.45);
        this.cg.addScreenShake(0.18);
      } else {
        const isMult = step.multDelta !== 0;
        audio.playScoreTick(scoredIndices.length + i + 2, isMult);
        this.cg.pulseTableLight(isMult ? 0xf2c86b : 0x7be882, 0.42 + step.intensity * 0.08);
        this.cg.addScreenShake(0.12 + step.intensity * 0.05);
      }

      await this.sleep(baseStepDelay + (step.intensity >= 4 ? 140 : 0));
    }

    if (this.isStale(token)) return;

    // Grand final score impact!
    const tier = isOpponent ? Math.min(3, result.intensityTier) : result.intensityTier;
    audio.playScoreBoom(tier);
    this.ui.animateScoreStep({
      isFinal: true,
      sourceType: 'final',
      sourceName: isOpponent ? '暗影定分' : '本手结算',
      badgeText: `+${result.finalScore}`,
      chipsAfter: result.finalChips,
      multAfter: result.finalMult,
      total: result.finalScore,
      intensity: tier,
    });

    if (!isOpponent) {
      if (tier >= 4) {
        this.cg.pulseTableLight(0xffd268, tier >= 5 ? 1.35 : 0.95);
        this.cg.addScreenShake(tier >= 5 ? 0.72 : 0.42);
      } else if (tier >= 3) {
        this.cg.pulseTableLight(0x88ef8e, 0.6);
        this.cg.addScreenShake(0.24);
      }
    }

    await this.sleep(isOpponent ? 320 : 540);
  }

  // --------------------------------------------------------------------------
  // Active Relics (Forbidden Items) Handling
  // --------------------------------------------------------------------------

  async _handleUseItem(item, index) {
    if (!item || this.playerItems[index] !== item || this.itemBusy || !item.usablePhases.includes(this.phase)) return;
    if (this.phase === 'player_dice' && this.diceInputLocked) return;

    // Clicking the already-armed item toggles it off
    if (this.armedItemIndex === index) {
      this._cancelArmedItem(true);
      return;
    }

    if (this.armedItemIndex !== null) this._cancelArmedItem(true);
    audio.playClick();

    // 1. Peep Mirror & Ash Banish (draft_pick)
    if ((item.id === 'peep_mirror' || item.id === 'ash_banish') && this.phase === 'draft_pick') {
      if (item.id === 'ash_banish' && this.draftPool.length - this.banishedDraftIndices.size <= 1) {
        this.ui.spawnFloatingPopup('牌桌至少需保留 1 张牌', 'neutral');
        return;
      }
      this.armedItemIndex = index;
      this.armedItemId = item.id;
      this.cg.setCardInteractionMode('peek');
      this.speak(
        item.id === 'ash_banish'
          ? '焚契黑蜡已燃——点选一张暗面塔罗，亮明真身后当场烧毁。'
          : '窥视之镜已举起——点选一张暗面塔罗偷看真身。',
        { mood: 'curious' }
      );
      this._syncAllHud();
      return;
    }

    // 2. Curse Pass & Alchemist Flame (draft_pick or player_dice)
    if (item.id === 'curse_pass' || item.id === 'alchemist_flame') {
      const hasDebuff = this.playerCards.some((c) => c.kind === 'debuff');
      if (!hasDebuff) {
        this.ui.spawnFloatingPopup(
          item.id === 'alchemist_flame' ? '手中暂无厄咒可淬炼' : '手中暂无厄咒可转赠',
          'neutral'
        );
        return;
      }
      this.armedItemIndex = index;
      this.armedItemId = item.id;
      this.pickDebuffMode = true;
      this.speak(
        item.id === 'alchemist_flame'
          ? '淬厄圣火已燃——在左下角点选 1 张厄咒牌，炼为同稀有度增益塔罗。'
          : '移祸江东——在左下角点选一张厄咒牌塞给对面。',
        { mood: 'shocked' }
      );
      this._syncAllHud();
      return;
    }

    // 3. Nudge Pip (player_dice)
    if (item.id === 'nudge_pip' && this.phase === 'player_dice' && !this.diceInputLocked) {
      this.armedItemIndex = index;
      this.armedItemId = item.id;
      this._syncAllHud();
      if (this.selectedDiceIndices.length === 1) {
        this._openNudgeBarForDie(this.selectedDiceIndices[0]);
      } else {
        this.speak('指尖微调——点选桌面上任意 1 颗骨骰以改易点数。', { mood: 'curious' });
      }
      return;
    }

    // 3.5 Bell Overdrive (player_dice — instant!)
    if (item.id === 'bell_overdrive' && this.phase === 'player_dice' && !this.diceInputLocked) {
      if (this.doubleBuffsThisHand) {
        this.ui.spawnFloatingPopup('本手双响神钟已生效', 'neutral');
        return;
      }
      if (!this.playerCards.some((c) => c.kind === 'buff')) {
        this.ui.spawnFloatingPopup('手中暂无增益塔罗可双响', 'neutral');
        return;
      }
      this.playerItems.splice(index, 1);
      this.doubleBuffsThisHand = true;
      audio.playItemUse();
      audio.playBuffTrigger();
      this.cg.pulseTableLight(0xf5c865, 0.95);
      this.cg.addScreenShake(0.28);
      this.ui.triggerFlash('#f5c865', 0.25);
      this.ui.spawnFloatingPopup('双响神钟 · 本手增益×2次', 'gold');
      this.speak(NARRATIVE.itemUse.bell_overdrive, { mood: 'shocked' });
      this._syncAllHud();
      this._refreshDiceActionBar();
      return;
    }

    // 3.6 Wax Mold (player_dice — clone 1 selected die for this hand!)
    if (item.id === 'wax_mold' && this.phase === 'player_dice' && !this.diceInputLocked) {
      const plan = planWaxClone(this.currentDiceValues, this.selectedDiceIndices);
      if (plan.error) {
        this.ui.spawnFloatingPopup(plan.error, 'neutral');
        return;
      }
      await this._useWaxMold(item, index, plan);
      return;
    }

    const edit = planDiceEdit(item.id, this.currentDiceValues, this.selectedDiceIndices);
    if (edit || item.id === 'loaded_six' || SPECIAL_DICE[item.id]) {
      await this._useDiceRelic(item, index, edit);
      return;
    }

    // 5. Extra Skull (+2 rerolls — instant!)
    if (item.id === 'extra_skull' && this.phase === 'player_dice' && !this.diceInputLocked) {
      this.playerItems.splice(index, 1);
      this.rerollsLeft += 2;
      audio.playItemUse();
      this.cg.pulseTableLight(0x88ef8e, 0.6);
      this.ui.spawnFloatingPopup('+2 重掷机会', 'buff', window.innerWidth * 0.24, window.innerHeight * 0.8);
      this.speak(NARRATIVE.itemUse.extra_skull, { mood: 'angry' });
      this.cg.setSkullInteractive(this.rerollsLeft > 0);
      this._syncAllHud();
      this._refreshDiceActionBar();
      return;
    }

    // 6. Force Reroll Opponent (player_dice — instant!)
    if (item.id === 'force_reroll' && this.phase === 'player_dice' && !this.diceInputLocked) {
      this.itemBusy = true;
      this.cg.setDiceInteractive(false);
      this.playerItems.splice(index, 1);
      const oldScore = this.opponentScore;

      audio.playItemUse();
      audio.playSkullShake(6, true, this.speedMult);
      this.cg.addScreenShake(0.65);
      this.cg.pulseTableLight(0xc93b36, 0.85);
      this.ui.triggerFlash('#c93b36', 0.34);
      this.speak(NARRATIVE.itemUse.force_reroll, { mood: 'shocked' });

      await this.sleep(480);

      // Re-simulate opponent's 2 hands cleanly under current rules & cards
      let nextOppTotal = this.roundConfig.opponentFloor;
      let simPrevRank = 0;
      for (let h = 0; h < this.roundConfig.opponentHands; h += 1) {
        const vals = Array.from(
          { length: this.roundConfig.opponentDiceCount },
          () => Math.floor(Math.random() * 6) + 1
        );
        const plan = planOpponentTurn({
          diceValues: vals,
          cards: this.opponentCards,
          canReroll: false,
          ante: this.ante,
          round: this.round,
          handIndex: h,
          prevPatternRank: simPrevRank,
        });
        const scoredVals = (plan.selectedIndices.length ? plan.selectedIndices : vals.map((_, i) => i)).map(
          (i) => vals[i]
        );
        const res = scoreHand({
          selectedValues: scoredVals,
          allValues: vals,
          cards: this.opponentCards,
          handIndex: h,
          totalHands: this.roundConfig.opponentHands,
          rerollsUsed: 0,
          prevPatternRank: simPrevRank,
          isOpponent: true,
        });
        simPrevRank = res.pattern.rank;
        nextOppTotal += res.finalScore;
      }
      this.oppPrevPatternRank = simPrevRank;

      this.opponentScore = nextOppTotal;
      const diff = nextOppTotal - oldScore;
      this.ui.spawnFloatingPopup(
        `暗影重摇 ${oldScore} → ${nextOppTotal}`,
        diff <= 0 ? 'buff' : 'debuff',
        window.innerWidth * 0.24,
        window.innerHeight * 0.22
      );

      this.itemBusy = false;
      this.cg.setDiceInteractive(true);
      this._syncAllHud();
      this._refreshDiceActionBar();
    }
  }

  async _useWaxMold(item, index, plan) {
    this.itemBusy = true;
    this.diceInputLocked = true;
    this.playerItems.splice(index, 1);
    this.cg.setDiceInteractive(false);
    this.cg.setSkullInteractive(false);
    this.ui.hideDiceActionBar();
    this._syncAllHud();
    audio.playItemUse();
    const token = this.runToken;

    this.cg.pulseTableLight(0xf2d4a2, 0.85);
    this.speak(NARRATIVE.itemUse.wax_mold, { mood: 'shocked' });
    const newIndex = this.currentDiceValues.length;
    this.currentDieTypes.push('wax_ghost');
    this.currentDiceValues = await this.cg.addClonedDie(plan.sourceIndex, plan.face, 0xf2d4a2, this.speedMult);
    if (this.isStale(token)) return;

    if (!this.selectedDiceIndices.includes(newIndex)) {
      this.selectedDiceIndices.push(newIndex);
      this.selectedDiceIndices.sort((a, b) => a - b);
    }
    this.cg.pulseDie(newIndex, 1.3);
    this.cg.setDiceSelection(this.selectedDiceIndices, 'player');
    this.ui.spawnFloatingPopup(`拓印 ${plan.face} 点幽灵骰`, 'gold');

    this.diceInputLocked = false;
    this.itemBusy = false;
    this.cg.setDiceInteractive(true);
    this.cg.setSkullInteractive(this.rerollsLeft > 0);
    this._syncAllHud();
    this._refreshDiceActionBar();
  }

  async _useDiceRelic(item, index, edit) {
    const selected = this.selectedDiceIndices;
    const special = SPECIAL_DICE[item.id];
    if (edit?.error) {
      this.ui.spawnFloatingPopup(edit.error, 'neutral');
      return;
    }
    if (special && this.currentDiceValues.length >= 9) {
      this.ui.spawnFloatingPopup('桌上最多容纳九颗骰子', 'neutral');
      return;
    }

    this.itemBusy = true;
    this.diceInputLocked = true;
    this.playerItems.splice(index, 1);
    this.cg.setDiceInteractive(false);
    this.cg.setSkullInteractive(false);
    this.ui.hideDiceActionBar();
    this._syncAllHud();
    audio.playItemUse();
    const token = this.runToken;

    if (special) {
      this.cg.pulseTableLight(special.color, 0.9);
      this.speak(`${special.name}入盅。本轮选它出分，${special.effect}。`, { mood: 'shocked' });
      const newIndex = this.currentDiceValues.length;
      this.specialDice.push(item.id);
      this.currentDieTypes.push(item.id);
      this.currentDiceValues = await this.cg.addSpecialDie(special.color, this.speedMult);
      selected.push(newIndex);
      this.cg.pulseDie(newIndex, 1.3);
    } else if (item.id === 'loaded_six') {
      audio.playScoreBoom(4);
      this.cg.addScreenShake(0.55);
      this.cg.pulseTableLight(0xf3c867, 1.0);
      this.ui.triggerFlash('#f3c867', 0.4);
      this.speak(NARRATIVE.itemUse.loaded_six, { mood: 'shocked' });
      await this.cg.setAllDiceValue(6);
      this.currentDiceValues.fill(6);
      this.selectedDiceIndices = this.currentDiceValues.map((_, i) => i);
    } else {
      const line = NARRATIVE.itemUse[item.id];
      if (line) this.speak(line, { mood: 'curious' });
      this.cg.pulseTableLight(edit.faces.includes(4) ? 0xd93832 : 0xb799ff, 0.65);
      await Promise.all(selected.map(async (i, slot) => {
        const face = edit.faces[slot];
        await this.cg.setDieFaceValue(i, face);
        this.currentDiceValues[i] = face;
      }));
    }
    if (this.isStale(token)) return;
    this.cg.setDiceSelection(this.selectedDiceIndices, 'player');
    this.diceInputLocked = false;
    this.itemBusy = false;
    this.cg.setDiceInteractive(true);
    this.cg.setSkullInteractive(this.rerollsLeft > 0);
    this._syncAllHud();
    this._refreshDiceActionBar();
  }

  _openNudgeBarForDie(dieIdx) {
    this.nudgeTargetIndex = dieIdx;
    const val = this.currentDiceValues[dieIdx] ?? 1;
    this.ui.showNudgeControls({
      dieValue: val,
      onDelta: async (delta) => {
        if (this.itemBusy || this.nudgeTargetIndex === null) return;
        this.itemBusy = true;
        this.cg.setDiceInteractive(false);
        const targetIdx = this.nudgeTargetIndex;
        const nextVal = ((this.currentDiceValues[targetIdx] - 1 + delta + 6) % 6) + 1;

        this._consumeArmedItem();
        this.nudgeTargetIndex = null;
        this.ui.hideNudgeControls();
        audio.playItemUse();
        this.cg.pulseTableLight(nextVal === 4 ? 0xd93832 : 0xe6c373, 0.55);
        this.speak(NARRATIVE.itemUse.nudge_pip, { mood: 'curious' });

        await this.cg.setDieFaceValue(targetIdx, nextVal);
        this.currentDiceValues[targetIdx] = nextVal;
        this.cg.pulseDie(targetIdx, 1.1);
        this.cg.setDiceInteractive(true);
        this.itemBusy = false;

        this._syncAllHud();
        this._refreshDiceActionBar();
      },
      onCancel: () => {
        this._cancelArmedItem(true);
      },
    });
  }

  _handlePickDebuffForItem(card, cardIdx) {
    if (!this.pickDebuffMode || !card || card.kind !== 'debuff') return;
    const modeItemId = this.armedItemId;
    const beforeMods = getPlayerRoundModifiers(this.playerCards);
    const [removed] = this.playerCards.splice(cardIdx, 1);
    if (!removed) return;

    if (modeItemId === 'alchemist_flame') {
      const gained = transmuteDebuffToBuff(removed, this.pool.ids, this.playerCards);
      if (gained) {
        this.playerCards.splice(cardIdx, 0, { ...gained, uid: makeInstanceId(gained.id) });
      }
      this._consumeArmedItem();
      this.pickDebuffMode = false;

      const afterMods = getPlayerRoundModifiers(this.playerCards);
      const rerollDelta = afterMods.extraRerolls - beforeMods.extraRerolls;
      if (rerollDelta !== 0) {
        this.rerollsLeft = Math.max(0, this.rerollsLeft + rerollDelta);
      }

      audio.playItemUse();
      audio.playBuffTrigger();
      this.cg.pulseTableLight(0xf3c867, 0.85);
      this.ui.triggerFlash('#f3c867', 0.24);
      this.ui.spawnFloatingPopup(
        gained ? `「${removed.name}」炼成「${gained.name}」！` : `已焚毁「${removed.name}」`,
        'gold'
      );
      this.speak(NARRATIVE.itemUse.alchemist_flame, { mood: 'shocked' });
    } else {
      this.opponentCards.push(removed);
      this._consumeArmedItem();
      this.pickDebuffMode = false;

      const afterMods = getPlayerRoundModifiers(this.playerCards);
      const rerollDelta = afterMods.extraRerolls - beforeMods.extraRerolls;
      if (rerollDelta !== 0) {
        this.rerollsLeft = Math.max(0, this.rerollsLeft + rerollDelta);
      }

      audio.playItemUse();
      audio.playDebuffTrigger();
      this.cg.pulseTableLight(0xc93530, 0.65);
      this.ui.spawnFloatingPopup(`「${removed.name}」已塞给对面！`, 'buff');
      this.speak(NARRATIVE.itemUse.curse_pass, { mood: 'angry' });
    }

    if (this.phase === 'player_dice' && !this.diceInputLocked) {
      this.cg.setSkullInteractive(this.rerollsLeft > 0);
    }
    this._syncAllHud();
    this._refreshDiceActionBar();
  }

  _consumeArmedItem() {
    if (this.armedItemIndex !== null && this.armedItemIndex >= 0 && this.armedItemIndex < this.playerItems.length) {
      this.playerItems.splice(this.armedItemIndex, 1);
    }
    this.armedItemIndex = null;
    this.armedItemId = null;
    this.pickDebuffMode = false;
    this.nudgeTargetIndex = null;
  }

  _cancelArmedItem(restoreUI = true) {
    const wasDraftTarget = this.armedItemId === 'peep_mirror' || this.armedItemId === 'ash_banish';
    this.armedItemIndex = null;
    this.armedItemId = null;
    this.pickDebuffMode = false;
    this.nudgeTargetIndex = null;

    if (wasDraftTarget && this.phase === 'draft_pick') {
      this.cg.setCardInteractionMode('pick');
    }
    this.ui.hideNudgeControls();
    if (restoreUI) {
      this._syncAllHud();
      if (this.phase === 'player_dice' && !this.diceInputLocked) {
        this._refreshDiceActionBar();
      }
    }
  }

  // --------------------------------------------------------------------------
  // Phase 3: Round Outcome & 3-Shelf Dark Shop
  // --------------------------------------------------------------------------

  async _resolveRoundOutcome(token) {
    if (this.isStale(token)) return;

    const baseGold = this.roundConfig.winRewardGold;
    const { won, multiplier, bonusGold, rewardGold } = roundReward(this.playerScore, this.opponentScore, baseGold);
    const isCycleComplete = this.round >= 3;

    if (won) {
      this.totalWins += 1;
      this.gold += rewardGold;
      this.records.recordRoundOutcome({
        won: true,
        ante: this.ante,
        round: this.round,
        roundScore: this.playerScore,
        runWins: this.totalWins,
        presetName: this.pool.name,
      });
      this._syncAllHud();

      audio.playOutcome(true);
      this.cg.pulseTableLight(0xf3c867, 0.85);
      const line = bonusGold > 0
        ? `打到它的 ${multiplier} 倍！多赏 ${bonusGold} 枚，合计 ${rewardGold} 枚筹码入袋。`
        : pickLine(NARRATIVE.roundWin);
      await this.speak(line, { mood: 'angry' });
      if (this.isStale(token)) return;

      audio.playCoin();
      await new Promise((resolve) => {
        this.ui.showRoundBanner({
          won: true,
          playerScore: this.playerScore,
          opponentScore: this.opponentScore,
          rewardGold,
          baseGold,
          bonusGold,
          multiplier,
          isCycleComplete,
          ante: this.ante,
          onContinue: resolve,
        });
      });
      if (this.isStale(token)) return;

      if (isCycleComplete) {
        await this._runShopPhase(token);
      } else {
        this.round += 1;
        await this._runRound(token);
      }
    } else {
      this.phase = 'gameover';
      this.records.recordRoundOutcome({
        won: false,
        ante: this.ante,
        round: this.round,
        roundScore: this.playerScore,
        runWins: this.totalWins,
        presetName: this.pool.name,
      });
      audio.playOutcome(false);
      this.cg.pulseTableLight(0xa82420, 0.75);
      await this.speak(pickLine(NARRATIVE.roundLose), { mood: 'smug' });
      if (this.isStale(token)) return;

      await new Promise((resolve) => {
        this.ui.showRoundBanner({
          won: false,
          playerScore: this.playerScore,
          opponentScore: this.opponentScore,
          rewardGold: 0,
          isCycleComplete: false,
          ante: this.ante,
          onContinue: resolve,
        });
      });
      if (this.isStale(token)) return;

      const snapshot = this.records.getSnapshot();
      this.ui.showGameOver({
        ante: this.ante,
        round: this.round,
        totalWins: this.totalWins,
        bestSingleHand: this.bestSingleHand,
        recordsSnapshot: snapshot,
        presetName: this.pool.name,
        onOpenRecords: () => this.ui.onOpenRecords?.(),
        onRestart: () => this._restartRun(),
      });
    }
  }

  async _openShopPreview() {
    const token = ++this.runToken;
    this._resetRunState();
    this.ante = 1;
    this.round = 3;
    this.gold = 21;
    const sampleBuff = CARDS.find((c) => c.kind === 'buff');
    const sampleDebuff = CARDS.find((c) => c.kind === 'debuff');
    if (sampleBuff) this.playerCards.push({ ...sampleBuff, uid: makeInstanceId(sampleBuff.id) });
    if (sampleDebuff) this.playerCards.push({ ...sampleDebuff, uid: makeInstanceId(sampleDebuff.id) });
    const mirror = getItemById('peep_mirror');
    if (mirror) this.playerItems.push({ ...mirror, instanceId: makeInstanceId(mirror.id) });
    await this._runShopPhase(token);
  }

  async _runShopPhase(token) {
    this.phase = 'shop';
    audio.setScene('shop');
    this.burnCardMode = false;
    this.shopBusy = false;
    this.cg.clearDice();
    this.cg.clearDraftCards();
    this.cg.hideSkull();
    this.cg.hideEyes();
    this.ui.clearSubtitle();
    this.ui.hideCardTooltip();

    this.shopStock = generateShopStock(this.ante, this.playerCards, this.playerItems, Math.random, this.pool.ids);
    this.cg.populateShopGoods(this.shopStock, {
      gold: this.gold,
      itemSlotsFull: this.playerItems.length >= 3,
    });
    this._syncAllHud();

    // Cinematic pull-back -> 110° turn -> push-in directly onto the 3D physical shelves
    await this.cg.transitionCamera('SHOP_VIEW', 1500);
    if (this.isStale(token)) return;

    this.cg.setShopInteractive(true);
    this.speak(this.shopStock.greeting, { instant: false });

    await new Promise((resolveLeave) => {
      this._shopLeaveResolve = resolveLeave;
      this._refreshShopChrome();
    });

    this.cg.setShopInteractive(false);
    this.cg.clearShopFocus();
    this.burnCardMode = false;
    this.shopBusy = false;
    this.shopStock = null;
    this._touchShopFocusedKey = null;
    this._shopLeaveResolve = null;
    this.ui.hideCardTooltip();
    this.ui.hideShopChrome();

    if (this.isStale(token)) return;

    // Return camera smoothly back to the billiard table
    audio.setScene('intro');
    await this.cg.transitionCamera('TABLE_HERO', 1450);
    if (this.isStale(token)) return;

    audio.playEyes();
    await this.cg.summonEyes();
    if (this.isStale(token)) return;

    this.ante += 1;
    this.round = 1;

    await this.speak(pickLine(NARRATIVE.anteAdvance), { mood: 'smug' });
    if (this.isStale(token)) return;

    await this.sleep(450);
    if (this.isStale(token)) return;

    await this._runRound(token);
  }

  _refreshShopChrome() {
    if (this.phase !== 'shop' || !this.shopStock) return;
    this._syncAllHud();
    this.ui.showShopChrome({
      gold: this.gold,
      greeting: isTouchDevice()
        ? '轻点查看详情 · 确认后购入或焚牌'
        : '悬停查看详情 · 点击购入或焚牌',
      burnActive: this.burnCardMode,
      burnPrice: this.shopStock.burn?.price ?? 5,
      onCancelBurn: () => this._setShopBurnMode(false),
      rerollPrice: this.shopStock.rerollPrice,
      onRestock: () => this._restockShop(),
      onLeave: () => {
        if (this.shopBusy) return;
        const res = this._shopLeaveResolve;
        this._shopLeaveResolve = null;
        if (res) res();
      },
    });
  }

  _restockShop() {
    if (this.phase !== 'shop' || this.shopBusy || this.burnCardMode || !this.shopStock) return;
    const { rerollPrice, burn } = this.shopStock;
    if (this.gold < rerollPrice) return;
    this.ui.hideCardTooltip();
    this.cg.clearShopFocus();
    this._touchShopFocusedKey = null;
    this.gold -= rerollPrice;
    this.shopStock = generateShopStock(this.ante, this.playerCards, this.playerItems, Math.random, this.pool.ids);
    // 换货只影响前两层，不能刷新本轮的焚牌次数。
    this.shopStock.burn.usedCount = burn.usedCount;
    this.cg.populateShopGoods(this.shopStock, {
      gold: this.gold,
      itemSlotsFull: this.playerItems.length >= 3,
    });
    audio.playCardShuffle();
    this._refreshShopChrome();
  }

  _setShopBurnMode(active) {
    if (this.phase !== 'shop' || !this.shopStock) return;
    this.burnCardMode = Boolean(active);
    this._refreshShopChrome();
  }

  _buildShopTooltipSpec(entry) {
    if (!entry || !this.shopStock) return null;

    if (entry.kind === 'card' && entry.data) {
      const canBuy = !entry.sold && this.gold >= entry.price;
      let priceLine;
      if (entry.sold) {
        priceLine = { text: '已售出', status: 'sold' };
      } else if (this.gold < entry.price) {
        priceLine = { text: `✦ ${entry.price} 筹码 · 筹码不足`, status: 'blocked' };
      } else {
        priceLine = { text: `✦ ${entry.price} 筹码 · 点击购入`, status: 'buy' };
      }
      return {
        card: entry.data,
        ownerLabel: '上层货架 · 塔罗牌',
        priceLine,
        action: entry.sold
          ? null
          : {
              label: canBuy ? `确认购入 · ✦ ${entry.price}` : `筹码不足（需 ✦ ${entry.price}）`,
              tone: 'buy',
              disabled: !canBuy,
            },
      };
    }

    if (entry.kind === 'item' && entry.data) {
      const slotFull = this.playerItems.length >= 3;
      const canBuy = !entry.sold && !slotFull && this.gold >= entry.price;
      let priceLine;
      if (entry.sold) {
        priceLine = { text: '已售出', status: 'sold' };
      } else if (slotFull) {
        priceLine = { text: `✦ ${entry.price} 筹码 · 道具槽已满 (3/3)`, status: 'blocked' };
      } else if (this.gold < entry.price) {
        priceLine = { text: `✦ ${entry.price} 筹码 · 筹码不足`, status: 'blocked' };
      } else {
        priceLine = { text: `✦ ${entry.price} 筹码 · 点击购入`, status: 'buy' };
      }
      return {
        card: { ...entry.data, kind: 'item' },
        ownerLabel: '中层货架 · 禁忌器',
        priceLine,
        action: entry.sold
          ? null
          : {
              label: canBuy
                ? `确认购入 · ✦ ${entry.price}`
                : slotFull
                  ? '道具槽已满 (3/3)'
                  : `筹码不足（需 ✦ ${entry.price}）`,
              tone: 'buy',
              disabled: !canBuy,
            },
      };
    }

    if (entry.kind === 'burn') {
      const burn = this.shopStock.burn || {};
      const remaining = Math.max(0, (burn.maxUses ?? 1) - (burn.usedCount ?? 0));
      const price = burn.price ?? 5;
      const canBurn = remaining > 0 && this.playerCards.length > 0 && this.gold >= price;
      let priceLine;
      if (remaining <= 0) {
        priceLine = { text: '本轮已焚毕', status: 'sold' };
      } else if (this.playerCards.length === 0) {
        priceLine = { text: '手中暂无可焚之牌', status: 'blocked' };
      } else if (this.gold < price) {
        priceLine = { text: `🔥 ✦ ${price} 筹码 · 筹码不足`, status: 'blocked' };
      } else {
        priceLine = { text: `🔥 ✦ ${price} 筹码 · 点击选牌焚毁`, status: 'burn' };
      }
      return {
        card: {
          name: burn.title || '黑焰焚牌祭坛',
          kind: 'burn',
          description: burn.description || '将手中任意 1 张塔罗（通常为厄咒牌）投入铜炉永久销毁。',
          flavor: '以骨筹为薪，焚去缠身厄运。',
        },
        ownerLabel: '下层货架 · 焚牌炉',
        priceLine,
        action:
          remaining <= 0
            ? null
            : {
                label: canBurn
                  ? `开启焚牌祭坛 · ✦ ${price}`
                  : this.playerCards.length === 0
                    ? '手中暂无可焚之牌'
                    : `筹码不足（需 ✦ ${price}）`,
                tone: 'burn',
                disabled: !canBurn,
              },
      };
    }

    return null;
  }

  _handleShopHover(entry, screenPos) {
    if (this.phase !== 'shop' || this.shopBusy || !entry || !this.shopStock) return;
    const spec = this._buildShopTooltipSpec(entry);
    if (!spec) return;
    const x = screenPos?.x ?? window.innerWidth * 0.5;
    const y = screenPos?.y ?? window.innerHeight * 0.45;
    this.ui.showCardTooltip(spec.card, x, y, spec.ownerLabel, spec.priceLine);
  }

  async _handleShopClick(entry) {
    if (this.phase !== 'shop' || this.shopBusy || !entry || !this.shopStock) return;
    audio.unlock();

    // Touch two-tap preview-then-confirm (zero accidental mobile purchases; PC mouse stays 1-click!)
    if (entry.pointerType === 'touch') {
      const slotKey = `${entry.kind}_${entry.index ?? 0}`;
      if (this._touchShopFocusedKey !== slotKey) {
        const spec = this._buildShopTooltipSpec(entry);
        if (!spec) return;
        this._touchShopFocusedKey = slotKey;
        audio.playHover();
        const x = entry.screenPos?.x ?? window.innerWidth * 0.5;
        const y = entry.screenPos?.y ?? window.innerHeight * 0.45;
        this.ui.showCardTooltip(spec.card, x, y, spec.ownerLabel, spec.priceLine, {
          pinned: true,
          action: spec.action
            ? {
                ...spec.action,
                onClick: () => {
                  this._touchShopFocusedKey = null;
                  this.cg.clearShopFocus();
                  this._executeShopAction(entry);
                },
              }
            : null,
          onDismiss: () => {
            this._touchShopFocusedKey = null;
            this.cg.clearShopFocus();
          },
        });
        return;
      }
      // Second tap directly on the focused 3D shelf item confirms!
      this._touchShopFocusedKey = null;
      this.ui.hideCardTooltip();
      this.cg.clearShopFocus();
    }

    await this._executeShopAction(entry);
  }

  async _executeShopAction(entry) {
    if (this.phase !== 'shop' || this.shopBusy || !entry || !this.shopStock) return;

    // Shelf 1: 3D Tarot Card Purchase
    if (entry.kind === 'card') {
      const card = this.shopStock.cards?.[entry.index];
      if (!card || card.purchased) return;
      if (this.gold < card.price) {
        audio.playDebuffTrigger();
        this.ui.spawnFloatingPopup(`筹码不足（需 ✦ ${card.price}）`, 'debuff');
        return;
      }

      this.shopBusy = true;
      this.burnCardMode = false;
      this.gold -= card.price;
      card.purchased = true;
      this.playerCards.push({ ...card, uid: makeInstanceId(card.id) });

      this.ui.hideCardTooltip();
      audio.playCoin();
      this.ui.spawnFloatingPopup(`购入「${card.name}」`, 'buff');
      this.speak(pickLine(NARRATIVE.shopBuyCard));

      await this.cg.playShopPurchaseFX('card', entry.index);
      if (this.phase !== 'shop' || !this.shopStock) return;

      this.cg.populateShopGoods(this.shopStock, {
        gold: this.gold,
        itemSlotsFull: this.playerItems.length >= 3,
      });
      this.shopBusy = false;
      this._refreshShopChrome();
      return;
    }

    // Shelf 2: 3D Forbidden Relic Purchase
    if (entry.kind === 'item') {
      const item = this.shopStock.items?.[entry.index];
      if (!item || item.purchased) return;
      if (this.playerItems.length >= 3) {
        audio.playDebuffTrigger();
        this.ui.spawnFloatingPopup('禁忌道具槽已满（上限 3 件）', 'neutral');
        return;
      }
      if (this.gold < item.price) {
        audio.playDebuffTrigger();
        this.ui.spawnFloatingPopup(`筹码不足（需 ✦ ${item.price}）`, 'debuff');
        return;
      }

      this.shopBusy = true;
      this.burnCardMode = false;
      this.gold -= item.price;
      item.purchased = true;
      this.playerItems.push({ ...item, instanceId: makeInstanceId(item.id) });

      this.ui.hideCardTooltip();
      audio.playCoin();
      this.ui.spawnFloatingPopup(`获得「${item.name}」`, 'gold');
      this.speak(pickLine(NARRATIVE.shopBuyItem));

      await this.cg.playShopPurchaseFX('item', entry.index);
      if (this.phase !== 'shop' || !this.shopStock) return;

      this.cg.populateShopGoods(this.shopStock, {
        gold: this.gold,
        itemSlotsFull: this.playerItems.length >= 3,
      });
      this.shopBusy = false;
      this._refreshShopChrome();
      return;
    }

    // Shelf 3: 3D Black-Flame Burn Brazier
    if (entry.kind === 'burn') {
      const burn = this.shopStock.burn || {};
      const remaining = Math.max(0, (burn.maxUses ?? 1) - (burn.usedCount ?? 0));
      if (remaining <= 0) {
        this.ui.spawnFloatingPopup('本轮铜炉已焚毕', 'neutral');
        return;
      }
      if (this.playerCards.length === 0) {
        this.ui.spawnFloatingPopup('手中暂无可焚之牌', 'neutral');
        return;
      }
      if (this.gold < (burn.price ?? 5)) {
        audio.playDebuffTrigger();
        this.ui.spawnFloatingPopup(`筹码不足（需 ✦ ${burn.price ?? 5}）`, 'debuff');
        return;
      }

      audio.playClick();
      this.ui.hideCardTooltip();
      const next = !this.burnCardMode;
      this._setShopBurnMode(next);
      if (next) {
        this.speak('黑焰骤起——在左下角点选 1 张塔罗投入铜炉焚毁。');
      }
    }
  }

  async _handleBurnCardInShop(card, origIdx) {
    if (this.phase !== 'shop' || !this.burnCardMode || this.shopBusy || !this.shopStock) return;
    const burn = this.shopStock.burn || {};
    const remaining = Math.max(0, (burn.maxUses ?? 1) - (burn.usedCount ?? 0));
    const price = burn.price ?? 5;
    if (remaining <= 0 || this.gold < price) return;
    if (origIdx < 0 || origIdx >= this.playerCards.length) return;

    this.shopBusy = true;
    this.burnCardMode = false;
    this.gold -= price;
    burn.usedCount = (burn.usedCount ?? 0) + 1;
    const [burned] = this.playerCards.splice(origIdx, 1);

    this.ui.hideCardTooltip();
    audio.playBurnCard();
    this.ui.triggerFlash('#d9462f', 0.36);
    this.ui.spawnFloatingPopup(`已焚毁「${burned.name}」`, 'debuff');
    this.speak(pickLine(NARRATIVE.shopBurnCard));

    await this.cg.playShopBurnFX();
    if (this.phase !== 'shop' || !this.shopStock) return;

    this.cg.populateShopGoods(this.shopStock, {
      gold: this.gold,
      itemSlotsFull: this.playerItems.length >= 3,
    });
    this.shopBusy = false;
    this._refreshShopChrome();
  }
}

// ============================================================================
// Bootstrap
// ============================================================================

const game = new SkullDiceGame();
game.start();
