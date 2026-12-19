import { CARDS, POOL_PRESETS, inspectPool } from './rules.js';
import { renderTarotCardCanvas } from './art-assets.js';

const LEGACY_STORAGE_KEY = 'skull-dice.pools.v1';
const SAVE_SLOT = 'pools';
const SCHEMA_VERSION = 1;

export class PoolEditor {
  constructor({ onExternalChange } = {}) {
    this.custom = [];
    this.ids = POOL_PRESETS[0].ids;
    this._loadFromStore({ migrateLegacy: true });

    if (window.EDG?.save?.onChange) {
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
          this._loadFromStore({ migrateLegacy: false });
          onExternalChange?.();
        }
      });
    }
  }

  _sanitizeSaved(saved) {
    if (!saved || typeof saved !== 'object') return null;
    const custom = Array.isArray(saved.custom)
      ? saved.custom.filter(
          p => typeof p?.name === 'string' && p.name.trim() && p.name.length <= 16 && inspectPool(p.ids).valid
        )
      : [];
    const ids = inspectPool(saved.ids).valid ? saved.ids : POOL_PRESETS[0].ids;
    return { ids, custom };
  }

  _applySaved(saved) {
    const clean = this._sanitizeSaved(saved);
    if (!clean) {
      this.custom = [];
      this.ids = POOL_PRESETS[0].ids;
      return;
    }
    this.custom = clean.custom;
    this.ids = clean.ids;
  }

  _buildSummary() {
    const active = this.name;
    return this.custom.length > 0
      ? `当前：${active} · ${this.custom.length} 套自建预设`
      : `当前：${active}`;
  }

  _loadFromStore({ migrateLegacy = false } = {}) {
    const edgSave = window.EDG?.save;
    if (edgSave) {
      const saved = edgSave.get(SAVE_SLOT, {
        schemaVersion: SCHEMA_VERSION,
        fallback: null,
      });
      if (saved) {
        this._applySaved(saved);
        return;
      }
      if (migrateLegacy) {
        try {
          const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
          if (legacyRaw) {
            const legacyParsed = JSON.parse(legacyRaw);
            const clean = this._sanitizeSaved(legacyParsed);
            if (clean) {
              this._applySaved(clean);
              edgSave.migrateLegacyKey(LEGACY_STORAGE_KEY, SAVE_SLOT, {
                schemaVersion: SCHEMA_VERSION,
                label: '塔罗牌池',
                summary: this._buildSummary(),
                transform: raw => this._sanitizeSaved(raw),
              });
              return;
            }
          }
        } catch {
          // 隐私模式和损坏的旧档不影响本次游玩。
        }
      }
      this._applySaved(null);
      return;
    }

    try {
      const saved = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY));
      this._applySaved(saved);
    } catch {
      // 隐私模式和损坏的存档不影响本次游玩。
      this._applySaved(null);
    }
  }

  get presets() {
    return [...POOL_PRESETS, ...this.custom];
  }

  get name() {
    return this.presets.find(p => p.ids.length === this.ids.length &&
      p.ids.every(id => this.ids.includes(id)))?.name ?? '自选牌池';
  }

  persist() {
    const payload = { ids: this.ids, custom: this.custom };
    const edgSave = window.EDG?.save;
    if (edgSave) {
      edgSave.set(SAVE_SLOT, payload, {
        schemaVersion: SCHEMA_VERSION,
        label: '塔罗牌池',
        summary: this._buildSummary(),
      });
      return Boolean(edgSave.getStatus().persistent);
    }
    try {
      localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  open(onChange) {
    const dialog = document.createElement('dialog');
    dialog.className = 'pool-editor';
    dialog.setAttribute('aria-labelledby', 'pool-heading');
    dialog.innerHTML = `
      <header>
        <h2 id="pool-heading">塔罗牌池</h2>
        <select aria-label="选择牌池预设"></select>
        <button data-pool="delete" hidden>删除预设</button>
        <button data-pool="clear">清空</button>
        <button data-pool="close" aria-label="关闭牌池">✕</button>
      </header>
      <p>正负积分相抵即可启用。改动从下次盲抽和商店补货生效，已发的牌保留。</p>
      <div class="pool-totals">
        <strong class="buff"></strong>
        <output aria-live="polite"></output>
        <strong class="debuff"></strong>
      </div>
      <div class="pool-scroll">
        ${['buff', 'debuff'].map(kind => `
          <section class="${kind}" aria-label="${kind === 'buff' ? '增益牌' : '厄咒牌'}">
          ${CARDS.filter(card => card.kind === kind).map(card => `
            <button class="pool-card" data-id="${card.id}" aria-pressed="false">
              <canvas width="88" height="132" aria-hidden="true"></canvas>
              <span><b>${card.name}</b><small>${card.description}</small></span>
              <em>${card.points > 0 ? '+' : ''}${card.points}</em>
            </button>`).join('')}
          </section>`).join('')}
      </div>
      <footer>
        <input type="text" aria-label="预设名称" maxlength="16" placeholder="我的预设名称" />
        <button data-pool="save">保存预设</button>
        <span role="status"></span>
        <button class="brass-btn brass-btn--primary" data-pool="apply">应用牌池</button>
      </footer>`;
    // 原生模态框隔离 3D 点击，输入预设名时也不触发入局、倍速或翻图鉴。
    dialog.addEventListener('keydown', e => e.stopPropagation());
    document.body.appendChild(dialog);
    const query = selector => dialog.querySelector(selector);
    const button = key => query(`[data-pool="${key}"]`);
    const select = query('select');
    const name = query('input');
    const status = query('[role="status"]');
    const cards = [...dialog.querySelectorAll('.pool-card')];
    const selected = new Set(this.ids);
    const chosen = () => this.presets[Number(select.value)];
    const customIndex = () => Number(select.value) - POOL_PRESETS.length;
    const refreshOptions = index => {
      select.replaceChildren(new Option('自选牌池', '-1'));
      this.presets.forEach((p, i) => {
        const group = i < POOL_PRESETS.length ? '系统' : '我的';
        select.add(new Option(`${group} · ${p.name}`, String(i)));
      });
      select.value = String(index);
    };
    const update = () => {
      const { positive, negative, buffs, debuffs, valid } = inspectPool([...selected]);
      query('.pool-totals .buff').textContent = `增益 ${buffs.length} 张  +${positive}`;
      query('.pool-totals .debuff').textContent = `厄咒 ${debuffs.length} 张  ${negative}`;
      const diff = positive + negative;
      query('output').textContent = valid ? '◆ 积分平衡' : diff === 0 ? '请选择两色牌'
        : `还需 ${Math.abs(diff)} 分${diff > 0 ? '厄咒' : '增益'}`;
      dialog.classList.toggle('balanced', valid);
      cards.forEach(el => el.setAttribute('aria-pressed', String(selected.has(el.dataset.id))));
      button('apply').disabled = !valid;
      button('save').disabled = !valid || !name.value.trim();
      button('save').textContent = customIndex() >= 0 && name.value.trim() === chosen()?.name ? '更新预设' : '保存预设';
      button('delete').hidden = customIndex() < 0;
      button('delete').textContent = '删除预设';
      status.textContent = '';
    };
    const loadSelection = (ids, presetName = '') => {
      selected.clear();
      ids.forEach(id => selected.add(id));
      name.value = presetName;
      update();
    };
    const activeName = this.name;
    refreshOptions(this.presets.findIndex(p => p.name === activeName));
    loadSelection(this.ids, customIndex() >= 0 ? chosen().name : '');
    select.onchange = () => {
      loadSelection(chosen()?.ids ?? this.ids, customIndex() >= 0 ? chosen().name : '');
      query('.pool-scroll').scrollTop = 0;
    };
    name.oninput = update;
    cards.forEach(el => {
      const id = el.dataset.id;
      el.onclick = () => {
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
        if (customIndex() < 0) select.value = '-1';
        update();
      };
    });
    button('clear').onclick = () => {
      select.value = '-1';
      loadSelection([]);
    };
    button('close').onclick = () => dialog.close();
    button('save').onclick = () => {
      const title = name.value.trim();
      const preset = { name: title, ids: [...selected] };
      if (!title || !inspectPool(preset.ids).valid) return;
      if (title === '自选牌池') {
        status.textContent = '请换一个名称';
        return;
      }
      const existing = this.presets.findIndex(p => p.name === title);
      if (existing >= 0 && (customIndex() < 0 || existing !== Number(select.value))) {
        status.textContent = '名称已用，请换名';
        return;
      }
      if (existing < 0) this.custom.push(preset);
      else this.custom[customIndex()] = preset;
      refreshOptions(existing < 0 ? this.presets.length - 1 : existing);
      update();
      status.textContent = this.persist() ? '预设已保存' : '仅本次有效';
      onChange();
    };
    button('delete').onclick = () => {
      if (customIndex() < 0) return;
      if (button('delete').textContent !== '确认删除') {
        button('delete').textContent = '确认删除';
        return;
      }
      this.custom.splice(customIndex(), 1);
      refreshOptions(-1);
      loadSelection(this.ids);
      status.textContent = this.persist() ? '预设已删除' : '仅本次有效';
      onChange();
    };
    button('apply').onclick = () => {
      if (!inspectPool([...selected]).valid) return;
      this.ids = [...selected];
      const persisted = this.persist();
      onChange();
      if (persisted) dialog.close();
      else status.textContent = '已应用，仅本次有效';
    };

    // 只绘制滚入视野的缩略图，复用桌面塔罗的原始画面。
    const observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        const card = CARDS.find(c => c.id === target.dataset.id);
        const thumb = target.querySelector('canvas');
        thumb.getContext('2d').drawImage(renderTarotCardCanvas(card), 0, 0, thumb.width, thumb.height);
        observer.unobserve(target);
      }
    }, { root: query('.pool-scroll') });
    cards.forEach(el => observer.observe(el));
    dialog.onclose = () => {
      observer.disconnect();
      dialog.remove();
    };
    dialog.showModal();
    return dialog;
  }
}
