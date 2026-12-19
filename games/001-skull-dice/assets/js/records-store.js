import { POOL_PRESETS } from './rules.js';

const LEGACY_STORAGE_KEY = 'skull-dice.records.v1';
const SAVE_SLOT = 'records';
const SCHEMA_VERSION = 1;
const MAX_PRESET_ENTRIES = 24;
const MAX_PLAYTIME_TICK_MS = 5 * 60 * 1000;

function toNonNegInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : fallback;
}

function toStageRank(ante, round) {
  const safeAnte = Math.max(0, toNonNegInt(ante, 0));
  const safeRound = Math.min(3, Math.max(0, toNonNegInt(round, 0)));
  return safeAnte > 0 ? (safeAnte - 1) * 3 + Math.max(1, safeRound) : 0;
}

function toRoman(num) {
  const map = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let n = Math.max(1, Math.min(39, toNonNegInt(num, 1) || 1));
  let out = '';
  for (let i = 0; i < map.length; i += 1) {
    while (n >= map[i][0]) {
      out += map[i][1];
      n -= map[i][0];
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

export function formatPlayTime(ms) {
  const totalSec = Math.floor(Math.max(0, toNonNegInt(ms, 0)) / 1000);
  if (totalSec <= 0) return '0 秒';
  if (totalSec < 60) return `${totalSec} 秒`;
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
  }
  return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
}

export function formatStageLabel(ante, round) {
  const safeAnte = toNonNegInt(ante, 0);
  const safeRound = Math.min(3, Math.max(1, toNonNegInt(round, 1) || 1));
  if (safeAnte <= 0) return '尚未入局';
  return `第 ${toRoman(safeAnte)} 幕 · 第 ${safeRound} 局`;
}

export function createEmptyPresetRecord() {
  return {
    runs: 0,
    totalPlayTimeMs: 0,
    totalRoundsWon: 0,
    maxRoundsInRun: 0,
    maxAnte: 0,
    maxRound: 0,
    bestSingleHand: 0,
    bestRoundScore: 0,
    lastPlayedAt: 0,
  };
}

export function createEmptyRecords() {
  return {
    totals: {
      totalPlayTimeMs: 0,
      totalRuns: 0,
      totalRoundsWon: 0,
      maxRoundsInRun: 0,
      maxAnte: 0,
      maxRound: 0,
      bestSingleHand: 0,
      bestRoundScore: 0,
      lastPlayedAt: 0,
    },
    byPreset: {},
  };
}

function sanitizePresetRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const maxAnte = toNonNegInt(raw.maxAnte, 0);
  const maxRound = maxAnte > 0 ? Math.min(3, Math.max(1, toNonNegInt(raw.maxRound, 1))) : 0;
  return {
    runs: toNonNegInt(raw.runs, 0),
    totalPlayTimeMs: toNonNegInt(raw.totalPlayTimeMs, 0),
    totalRoundsWon: toNonNegInt(raw.totalRoundsWon, 0),
    maxRoundsInRun: toNonNegInt(raw.maxRoundsInRun, 0),
    maxAnte,
    maxRound,
    bestSingleHand: toNonNegInt(raw.bestSingleHand, 0),
    bestRoundScore: toNonNegInt(raw.bestRoundScore, 0),
    lastPlayedAt: toNonNegInt(raw.lastPlayedAt, 0),
  };
}

export function sanitizeRecords(raw) {
  const empty = createEmptyRecords();
  if (!raw || typeof raw !== 'object') return empty;
  const srcTotals = raw.totals && typeof raw.totals === 'object' ? raw.totals : {};
  const maxAnte = toNonNegInt(srcTotals.maxAnte, 0);
  const maxRound = maxAnte > 0 ? Math.min(3, Math.max(1, toNonNegInt(srcTotals.maxRound, 1))) : 0;

  const totals = {
    totalPlayTimeMs: toNonNegInt(srcTotals.totalPlayTimeMs, 0),
    totalRuns: toNonNegInt(srcTotals.totalRuns, 0),
    totalRoundsWon: toNonNegInt(srcTotals.totalRoundsWon, 0),
    maxRoundsInRun: toNonNegInt(srcTotals.maxRoundsInRun, 0),
    maxAnte,
    maxRound,
    bestSingleHand: toNonNegInt(srcTotals.bestSingleHand, 0),
    bestRoundScore: toNonNegInt(srcTotals.bestRoundScore, 0),
    lastPlayedAt: toNonNegInt(srcTotals.lastPlayedAt, 0),
  };

  const byPreset = {};
  if (raw.byPreset && typeof raw.byPreset === 'object') {
    const entries = Object.entries(raw.byPreset)
      .filter(([name]) => typeof name === 'string' && name.trim().length > 0 && name.length <= 24)
      .map(([name, entry]) => [name.trim(), sanitizePresetRecord(entry)])
      .filter(([, entry]) => Boolean(entry));
    entries.sort((a, b) => (b[1].lastPlayedAt || 0) - (a[1].lastPlayedAt || 0));
    for (const [name, entry] of entries.slice(0, MAX_PRESET_ENTRIES)) {
      byPreset[name] = entry;
    }
  }

  return { totals, byPreset };
}

export function buildRecordsSummary(data) {
  const t = data?.totals;
  if (!t || (t.totalRuns === 0 && t.totalPlayTimeMs === 0 && t.maxRoundsInRun === 0)) {
    return '暂无战绩记录';
  }
  const parts = [];
  if (t.maxAnte > 0) parts.push(`最高 ${formatStageLabel(t.maxAnte, t.maxRound)}`);
  parts.push(`最大连胜 ${t.maxRoundsInRun} 局`);
  parts.push(`游玩 ${formatPlayTime(t.totalPlayTimeMs)}`);
  return parts.join(' · ').slice(0, 80);
}

export class RecordsStore {
  constructor({ onExternalChange } = {}) {
    this.data = createEmptyRecords();
    this._activePreset = POOL_PRESETS[0].name;
    this._sessionActive = false;
    this._sessionPaused = false;
    this._lastTickAt = 0;
    this._flushTimer = null;
    this._onExternalChange = onExternalChange;

    this._loadFromStore();

    if (typeof window !== 'undefined' && window.EDG?.save?.onChange) {
      window.EDG.save.onChange(({ reason, slot }) => {
        if (slot && slot !== SAVE_SLOT) return;
        if (
          reason === 'init' ||
          reason === 'import' ||
          reason === 'clear' ||
          reason === 'remove' ||
          reason === 'sync' ||
          reason === 'seed_reset'
        ) {
          this._loadFromStore();
          this._onExternalChange?.(this.data);
        }
      });
    }

    if (typeof document !== 'undefined') {
      this._onVisibilityChange = () => {
        if (document.hidden) {
          this.flushPlayTime({ persist: true });
          this._lastTickAt = 0;
        } else if (this._sessionActive && !this._sessionPaused) {
          this._lastTickAt = Date.now();
        }
      };
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }

    if (typeof window !== 'undefined') {
      this._onPageHide = () => {
        this.flushPlayTime({ persist: true });
      };
      window.addEventListener('pagehide', this._onPageHide);
    }
  }

  _loadFromStore() {
    const edgSave = typeof window !== 'undefined' ? window.EDG?.save : null;
    if (edgSave) {
      const saved = edgSave.get(SAVE_SLOT, {
        schemaVersion: SCHEMA_VERSION,
        fallback: null,
      });
      this.data = sanitizeRecords(saved);
      return;
    }

    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
        this.data = sanitizeRecords(raw ? JSON.parse(raw) : null);
        return;
      } catch {
        // 隐私模式或损坏旧档时回退空记录
      }
    }
    this.data = createEmptyRecords();
  }

  persist() {
    const payload = sanitizeRecords(this.data);
    this.data = payload;
    const edgSave = typeof window !== 'undefined' ? window.EDG?.save : null;
    if (edgSave) {
      edgSave.set(SAVE_SLOT, payload, {
        schemaVersion: SCHEMA_VERSION,
        label: '战绩与预设记录',
        summary: buildRecordsSummary(payload),
      });
      return Boolean(edgSave.getStatus().persistent);
    }
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  _ensurePreset(presetName) {
    const key = typeof presetName === 'string' && presetName.trim()
      ? presetName.trim().slice(0, 24)
      : this._activePreset || POOL_PRESETS[0].name;
    if (!this.data.byPreset[key]) {
      this.data.byPreset[key] = createEmptyPresetRecord();
      const keys = Object.keys(this.data.byPreset);
      if (keys.length > MAX_PRESET_ENTRIES) {
        keys.sort((a, b) => (this.data.byPreset[a].lastPlayedAt || 0) - (this.data.byPreset[b].lastPlayedAt || 0));
        for (const oldKey of keys.slice(0, keys.length - MAX_PRESET_ENTRIES)) {
          if (oldKey !== key) delete this.data.byPreset[oldKey];
        }
      }
    }
    return this.data.byPreset[key];
  }

  setActivePreset(presetName) {
    const next = typeof presetName === 'string' && presetName.trim()
      ? presetName.trim().slice(0, 24)
      : POOL_PRESETS[0].name;
    if (next === this._activePreset) return;
    this.flushPlayTime({ persist: false });
    this._activePreset = next;
  }

  startRun(presetName, { ante = 1, round = 1 } = {}) {
    this.flushPlayTime({ persist: false });
    const now = Date.now();
    this.setActivePreset(presetName);
    const preset = this._ensurePreset(this._activePreset);
    this.data.totals.totalRuns += 1;
    this.data.totals.lastPlayedAt = now;
    preset.runs += 1;
    preset.lastPlayedAt = now;

    this._updateStage(this.data.totals, ante, round);
    this._updateStage(preset, ante, round);

    this._sessionActive = true;
    this._sessionPaused = false;
    this._lastTickAt = now;
    this._ensureTimer();
    this.persist();
  }

  pauseTimer() {
    this.flushPlayTime({ persist: false });
    this._sessionPaused = true;
    this._lastTickAt = 0;
  }

  resumeTimer() {
    this._sessionPaused = false;
    if (this._sessionActive && (typeof document === 'undefined' || !document.hidden)) {
      this._lastTickAt = Date.now();
    }
  }

  endRun() {
    this.flushPlayTime({ persist: true });
    this._sessionActive = false;
    this._sessionPaused = false;
    this._lastTickAt = 0;
    this._clearTimer();
  }

  _ensureTimer() {
    if (this._flushTimer || typeof setInterval === 'undefined') return;
    this._flushTimer = setInterval(() => {
      if (this._sessionActive && !this._sessionPaused) {
        this.flushPlayTime({ persist: true });
      }
    }, 30000);
  }

  _clearTimer() {
    if (this._flushTimer) {
      clearInterval(this._flushTimer);
      this._flushTimer = null;
    }
  }

  flushPlayTime({ persist = false } = {}) {
    if (!this._sessionActive || this._sessionPaused || !this._lastTickAt) return 0;
    const now = Date.now();
    const rawDelta = now - this._lastTickAt;
    this._lastTickAt = now;
    if (!Number.isFinite(rawDelta) || rawDelta <= 0) return 0;
    const delta = Math.min(rawDelta, MAX_PLAYTIME_TICK_MS);
    const preset = this._ensurePreset(this._activePreset);
    this.data.totals.totalPlayTimeMs += delta;
    this.data.totals.lastPlayedAt = now;
    preset.totalPlayTimeMs += delta;
    preset.lastPlayedAt = now;
    if (persist) this.persist();
    return delta;
  }

  _updateStage(target, ante, round) {
    const nextRank = toStageRank(ante, round);
    const curRank = toStageRank(target.maxAnte, target.maxRound);
    if (nextRank > curRank) {
      target.maxAnte = toNonNegInt(ante, 1);
      target.maxRound = Math.min(3, Math.max(1, toNonNegInt(round, 1)));
    }
  }

  recordHandScore(handScore, presetName = null) {
    const score = toNonNegInt(handScore, 0);
    if (score <= 0) return false;
    const preset = this._ensurePreset(presetName || this._activePreset);
    let improved = false;
    if (score > this.data.totals.bestSingleHand) {
      this.data.totals.bestSingleHand = score;
      improved = true;
    }
    if (score > preset.bestSingleHand) {
      preset.bestSingleHand = score;
      improved = true;
    }
    if (improved) {
      this.flushPlayTime({ persist: false });
      this.persist();
    }
    return improved;
  }

  recordRoundOutcome({ won, ante, round, roundScore = 0, runWins = 0, presetName = null } = {}) {
    this.flushPlayTime({ persist: false });
    const now = Date.now();
    const preset = this._ensurePreset(presetName || this._activePreset);
    const safeScore = toNonNegInt(roundScore, 0);
    const safeRunWins = toNonNegInt(runWins, 0);

    this._updateStage(this.data.totals, ante, round);
    this._updateStage(preset, ante, round);

    if (safeScore > this.data.totals.bestRoundScore) this.data.totals.bestRoundScore = safeScore;
    if (safeScore > preset.bestRoundScore) preset.bestRoundScore = safeScore;

    if (won) {
      this.data.totals.totalRoundsWon += 1;
      preset.totalRoundsWon += 1;
      if (safeRunWins > this.data.totals.maxRoundsInRun) this.data.totals.maxRoundsInRun = safeRunWins;
      if (safeRunWins > preset.maxRoundsInRun) preset.maxRoundsInRun = safeRunWins;
    } else {
      this._sessionActive = false;
      this._lastTickAt = 0;
      this._clearTimer();
    }

    this.data.totals.lastPlayedAt = now;
    preset.lastPlayedAt = now;
    this.persist();
  }

  reset() {
    this.data = createEmptyRecords();
    const edgSave = typeof window !== 'undefined' ? window.EDG?.save : null;
    if (edgSave) {
      edgSave.remove(SAVE_SLOT);
    } else if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    this._onExternalChange?.(this.data);
  }

  getSnapshot() {
    this.flushPlayTime({ persist: false });
    return sanitizeRecords(this.data);
  }

  openDialog({ currentPresetName = '', customPresets = [] } = {}) {
    this.flushPlayTime({ persist: true });
    const dialog = document.createElement('dialog');
    dialog.className = 'records-dialog';
    dialog.setAttribute('aria-labelledby', 'records-heading');

    const renderBody = () => {
      const snap = this.getSnapshot();
      const t = snap.totals;
      const presetNames = [];
      const seen = new Set();
      for (const p of POOL_PRESETS) {
        presetNames.push(p.name);
        seen.add(p.name);
      }
      for (const p of customPresets) {
        if (p?.name && !seen.has(p.name)) {
          presetNames.push(p.name);
          seen.add(p.name);
        }
      }
      for (const name of Object.keys(snap.byPreset)) {
        if (!seen.has(name)) {
          presetNames.push(name);
          seen.add(name);
        }
      }

      const rowsHtml = presetNames.map((name) => {
        const rec = snap.byPreset[name] || createEmptyPresetRecord();
        const isCurrent = name === currentPresetName;
        const isBuiltIn = POOL_PRESETS.some(p => p.name === name);
        const tag = isCurrent ? '<em class="rec-tag rec-tag--active">当前</em>' : isBuiltIn ? '' : '<em class="rec-tag">自建</em>';
        const played = rec.runs > 0 || rec.totalPlayTimeMs > 0;
        return `
          <tr class="${isCurrent ? 'is-current' : ''} ${played ? '' : 'is-empty'}">
            <td><strong>${escapeHtml(name)}</strong>${tag}</td>
            <td class="mono-num">${rec.runs}</td>
            <td class="mono-num">${rec.maxRoundsInRun} 局</td>
            <td>${escapeHtml(formatStageLabel(rec.maxAnte, rec.maxRound))}</td>
            <td class="mono-num">${rec.bestSingleHand > 0 ? rec.bestSingleHand : '—'}</td>
            <td class="mono-num">${formatPlayTime(rec.totalPlayTimeMs)}</td>
          </tr>`;
      }).join('');

      dialog.innerHTML = `
        <header class="records-header">
          <div>
            <h2 id="records-heading">赌局战绩簿</h2>
            <p class="records-sub">自动写入统一存档（槽位 <code>records</code>），支持导入导出与离线互通。</p>
          </div>
          <button type="button" class="brass-btn brass-btn--sm" data-rec="close" aria-label="关闭战绩">✕</button>
        </header>
        <section class="records-summary" aria-label="总体战绩">
          <div class="rec-stat">
            <span>累计游玩时间</span>
            <strong class="mono-num">${formatPlayTime(t.totalPlayTimeMs)}</strong>
          </div>
          <div class="rec-stat">
            <span>单局最大胜局</span>
            <strong class="mono-num">${t.maxRoundsInRun} 局</strong>
          </div>
          <div class="rec-stat">
            <span>最高抵达进度</span>
            <strong>${escapeHtml(formatStageLabel(t.maxAnte, t.maxRound))}</strong>
          </div>
          <div class="rec-stat">
            <span>单手最高爆分</span>
            <strong class="mono-num">${t.bestSingleHand > 0 ? t.bestSingleHand : '—'}</strong>
          </div>
          <div class="rec-stat">
            <span>累计开局 / 胜局</span>
            <strong class="mono-num">${t.totalRuns} / ${t.totalRoundsWon}</strong>
          </div>
          <div class="rec-stat">
            <span>单轮最高总分</span>
            <strong class="mono-num">${t.bestRoundScore > 0 ? t.bestRoundScore : '—'}</strong>
          </div>
        </section>
        <section class="records-presets" aria-label="各牌池预设记录">
          <h3>牌池预设记录</h3>
          <div class="records-table-wrap">
            <table class="records-table">
              <thead>
                <tr>
                  <th>预设名称</th>
                  <th>开局</th>
                  <th>最大局数</th>
                  <th>最高进度</th>
                  <th>最高单手</th>
                  <th>游玩时长</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </section>
        <footer class="records-footer">
          <button type="button" class="brass-btn brass-btn--sm brass-btn--crimson" data-rec="reset">清空战绩</button>
          <span class="records-status" role="status"></span>
          <button type="button" class="brass-btn brass-btn--sm brass-btn--primary" data-rec="close-ok">合上账簿</button>
        </footer>`;

      const resetBtn = dialog.querySelector('[data-rec="reset"]');
      const statusEl = dialog.querySelector('.records-status');
      dialog.querySelector('[data-rec="close"]')?.addEventListener('click', () => dialog.close());
      dialog.querySelector('[data-rec="close-ok"]')?.addEventListener('click', () => dialog.close());
      resetBtn?.addEventListener('click', () => {
        if (resetBtn.dataset.armed !== '1') {
          resetBtn.dataset.armed = '1';
          resetBtn.textContent = '确认清空战绩';
          if (statusEl) statusEl.textContent = '再次点击将永久清空本地战绩（不影响自建牌池预设）';
          return;
        }
        this.reset();
        renderBody();
        const nextStatus = dialog.querySelector('.records-status');
        if (nextStatus) nextStatus.textContent = '战绩已清空';
      });
    };

    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    renderBody();
    document.body.appendChild(dialog);
    dialog.addEventListener('close', () => {
      dialog.remove();
    }, { once: true });
    dialog.showModal();
    return dialog;
  }
}
