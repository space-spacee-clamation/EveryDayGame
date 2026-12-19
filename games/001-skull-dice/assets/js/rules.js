/**
 * 《怒下头骨》（Skull Dice）核心系统策划与确定性规则引擎
 * 纯原生 ES Module（零外部依赖、零构建），兼容浏览器与 Node ESM。
 *
 * 导出契约：
 * - PATTERNS, CARDS, ITEMS, SPECIAL_DICE, POOL_PRESETS, NARRATIVE
 * - evaluateSelection(diceValues)
 * - findBestSubset(diceValues, context?)
 * - getPlayerRoundModifiers(cards)
 * - scoreHand({ selectedValues, allValues, cards, handIndex, totalHands, rerollsUsed, isOpponent, handRerollsUsed?, prevPatternRank?, doubleBuffs? })
 * - planOpponentTurn({ diceValues, cards, canReroll, ante, round, handIndex, prevPatternRank? })
 * - planDiceEdit(id, values, indices), planWaxClone(values, indices, maxDice?)
 * - transmuteDebuffToBuff(debuffCard, poolIds?, ownedCards?, rng?)
 * - getRoundConfig(ante, round)
 * - createDraftPool(config, rng?, poolIds?)
 * - generateShopStock(ante, playerCards, playerItems, rng?, poolIds?)
 * - getCardById(id), getItemById(id), describeCardLiveNote(card, context?)
 */

// ============================================================================
// 基础工具函数（防御性边界校验 & 确定性数学）
// ============================================================================

function toFiniteInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round2(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * 清洗骰面数组：仅保留合法的 1..6 整数点数
 * @param {unknown} diceValues
 * @returns {number[]}
 */
function sanitizeDiceValues(diceValues) {
  if (!Array.isArray(diceValues) || diceValues.length === 0) return [];
  const clean = [];
  for (let i = 0; i < diceValues.length; i += 1) {
    const v = toFiniteInt(diceValues[i], 0);
    if (v >= 1 && v <= 6) clean.push(v);
  }
  return clean;
}

/**
 * 统计 1..6 各点数出现次数及总和
 * @param {number[]} values
 */
function tallyDice(values) {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    counts[v] += 1;
    sum += v;
  }
  return { counts, sum };
}

/**
 * Fisher-Yates 洗牌（无副作用，返回新数组）
 */
function shuffleArray(list, rng = Math.random) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const r = typeof rng === 'function' ? rng() : Math.random();
    const safeR = Number.isFinite(r) ? clamp(r, 0, 0.9999999) : 0;
    const j = Math.floor(safeR * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function pickRandom(list, rng = Math.random) {
  if (!Array.isArray(list) || list.length === 0) return '';
  const r = typeof rng === 'function' ? rng() : Math.random();
  const safeR = Number.isFinite(r) ? clamp(r, 0, 0.9999999) : 0;
  return list[Math.floor(safeR * list.length)];
}

// ============================================================================
// 一、改良博饼牌型表（PATTERNS）
// 共 14 个牌型：7 状元档 + 5 经典档 + 2 肉鸽保底/流派档
// 判定严格按分值强度降序执行（288 → 258 → ... → 18 → 16 → 8 → 残点），
// 避免出现“多带一颗红 4 导致 16 分三连被降级为 8 分一秀”的数值倒挂。
// ============================================================================

export const PATTERNS = Object.freeze([
  // --- 状元档（isZhuangyuan: true）---
  Object.freeze({
    id: 'chajinhua',
    name: '插金花',
    shortName: '插金花',
    category: 'zhuangyuan',
    isZhuangyuan: true,
    rank: 14,
    baseChips: 288,
    baseMult: 1,
    requirement: '含 4 颗红 4 且含 2 颗 1 点',
    description: '四红嵌双幺，骨盅极尊之象。',
  }),
  Object.freeze({
    id: 'mantanghong',
    name: '满堂红',
    shortName: '满堂红',
    category: 'zhuangyuan',
    isZhuangyuan: true,
    rank: 13,
    baseChips: 258,
    baseMult: 1,
    requirement: '含 6 颗红 4',
    description: '六面皆赤，烛影俱红。',
  }),
  Object.freeze({
    id: 'biandijin',
    name: '遍地锦',
    shortName: '遍地锦',
    category: 'zhuangyuan',
    isZhuangyuan: true,
    rank: 12,
    baseChips: 208,
    baseMult: 1,
    requirement: '含 6 颗 1 点',
    description: '六幺齐列，寒光遍地。',
  }),
  Object.freeze({
    id: 'heiliubo',
    name: '黑六勃',
    shortName: '黑六勃',
    category: 'zhuangyuan',
    isZhuangyuan: true,
    rank: 11,
    baseChips: 168,
    baseMult: 1,
    requirement: '含 6 颗相同非 4/非 1 点（2/3/5/6）',
    description: '六骨同墨，沉势如铁。',
  }),
  Object.freeze({
    id: 'wuhong',
    name: '五红',
    shortName: '五红',
    category: 'zhuangyuan',
    isZhuangyuan: true,
    rank: 10,
    baseChips: 128,
    baseMult: 1,
    requirement: '含 5 颗红 4',
    description: '五点朱砂，胜券已焚。',
  }),
  Object.freeze({
    id: 'wuzidengke',
    name: '五子登科',
    shortName: '五子登科',
    category: 'zhuangyuan',
    isZhuangyuan: true,
    rank: 9,
    baseChips: 108,
    baseMult: 1,
    requirement: '含 5 颗相同非 4 点',
    description: '五骨同鸣，破局登阶。',
  }),
  Object.freeze({
    id: 'sihong',
    name: '四红',
    shortName: '四红',
    category: 'zhuangyuan',
    isZhuangyuan: true,
    rank: 8,
    baseChips: 88,
    baseMult: 1,
    requirement: '含 4 颗红 4',
    description: '四红聚首，状元初成。',
  }),

  // --- 经典档（category: 'standard'）---
  Object.freeze({
    id: 'duitang',
    name: '对堂',
    shortName: '对堂',
    category: 'standard',
    isZhuangyuan: false,
    rank: 7,
    baseChips: 68,
    baseMult: 1,
    requirement: '同时包含 1、2、3、4、5、6 各至少 1 颗',
    description: '六门俱全，阴阳成列。',
  }),
  Object.freeze({
    id: 'sanhong',
    name: '三红',
    shortName: '三红',
    category: 'standard',
    isZhuangyuan: false,
    rank: 6,
    baseChips: 38,
    baseMult: 1,
    requirement: '含 3 颗红 4',
    description: '三赤成鼎，势不可轻。',
  }),
  Object.freeze({
    id: 'sijin',
    name: '四进',
    shortName: '四进',
    category: 'standard',
    isZhuangyuan: false,
    rank: 5,
    baseChips: 28,
    baseMult: 1,
    requirement: '含 4 颗相同非 4 点',
    description: '四骨同纹，稳中藏锋。',
  }),
  Object.freeze({
    id: 'erju',
    name: '二举',
    shortName: '二举',
    category: 'standard',
    isZhuangyuan: false,
    rank: 4,
    baseChips: 18,
    baseMult: 1,
    requirement: '含 2 颗红 4',
    description: '双红并立，已有锋芒。',
  }),

  // --- 肉鸽保底/流派档与一秀 ---
  Object.freeze({
    id: 'sanlian',
    name: '三连',
    shortName: '三连',
    category: 'fallback',
    isZhuangyuan: false,
    rank: 3,
    baseChips: 16,
    baseMult: 1,
    requirement: '含 3 颗相同非 4 点',
    description: '三骨连纹，另辟蹊径。',
  }),
  Object.freeze({
    id: 'yixiu',
    name: '一秀',
    shortName: '一秀',
    category: 'standard',
    isZhuangyuan: false,
    rank: 2,
    baseChips: 8,
    baseMult: 1,
    requirement: '含 1 颗红 4',
    description: '孤红微明，聊作落子。',
  }),
  Object.freeze({
    id: 'candian',
    name: '残点',
    shortName: '残点',
    category: 'fallback',
    isZhuangyuan: false,
    rank: 1,
    baseChips: 0, // 动态按选中骰子点数总和计分
    baseMult: 1,
    requirement: '未成以上牌型时，按选中骰子点数总和计分',
    description: '散骨残星，聚沙成筹。',
  }),
]);

const PATTERNS_BY_ID = Object.freeze(
  PATTERNS.reduce((acc, p) => {
    acc[p.id] = p;
    return acc;
  }, Object.create(null))
);

const EMPTY_PATTERN_RESULT = Object.freeze({
  id: 'none',
  name: '未选骰',
  shortName: '未选',
  category: 'none',
  isZhuangyuan: false,
  rank: 0,
  baseChips: 0,
  baseMult: 1,
  matchedPip: null,
  requirement: '至少选择 1 颗骰子',
  description: '骨尚未落，筹码无从计起。',
  diceCount: 0,
  sum: 0,
  counts: Object.freeze([0, 0, 0, 0, 0, 0, 0]),
});

const HIGH_HAND_IDS = new Set([
  'sijin',
  'sanhong',
  'duitang',
  'sihong',
  'wuzidengke',
  'wuhong',
  'heiliubo',
  'biandijin',
  'mantanghong',
  'chajinhua',
]);

const BONE_PRISM_IDS = new Set(['sanlian', 'sijin', 'wuzidengke', 'heiliubo']);

// ============================================================================
// 二、塔罗牌池（共 44 张：22 增益 + 22 厄咒，组牌积分 ±41 严格对称）。
// 组牌积分按稀有度分档（Com ±1 / Unc ±2 / Rar ±3），独立于商店售价与对局分数。
// 每张牌的 motif 严格与约定的美术图腾标识一致。
// pipelinePhase 控制双乘区触发顺序：
//   1   = 牌型基础分乘区修正（rust_chip）
//   2   = 筹码加算（Buff +Chips & 鎏金/回声骨骰）
//   3   = 筹码减算（Debuff -Chips）
//   4   = 倍率加算（Buff +Mult & 霜晶骨骰）
//   4.5 = 引擎共鸣倍率加算（scarlet_tide）
//   5   = 倍率乘算（Buff ×Mult）
//   5.5 = 增益重触发（mirror_chime）
//   6   = 倍率折算（Debuff ×Mult）
// ============================================================================

const POOL_COST = { common: 1, uncommon: 2, rare: 3 };

export const CARDS = Object.freeze([
  // --- 增益（9 Common + 7 Uncommon + 6 Rare = 22 张，+41 分）---
  {
    id: 'blood_eye',
    motif: 'blood_eye',
    name: '赤瞳之眷',
    kind: 'buff',
    rarity: 'common',
    price: 7,
    pipelinePhase: 2,
    shortTag: '每颗红4 +13分',
    description: '选中骰中每含 1 颗 4 点，基础分 +13。',
    flavor: '它偏爱那抹最刺眼的朱红。',
  },
  {
    id: 'skeleton_lift',
    motif: 'skeleton_lift',
    name: '骨手托运',
    kind: 'buff',
    rarity: 'uncommon',
    price: 9,
    pipelinePhase: 4,
    shortTag: '+0.4 / 高型+1倍',
    description: '基础倍率 +0.4；若本手为「四进 / 三红 / 对堂」或更高，改为 +1 倍率。',
    flavor: '桌底伸出的指骨，托起了摇摇欲坠的筹码。',
  },
  {
    id: 'twin_dice',
    motif: 'twin_dice',
    name: '双生契约',
    kind: 'buff',
    rarity: 'uncommon',
    price: 9,
    pipelinePhase: 5,
    shortTag: '含1点 ×1.55倍',
    description: '若本手包含 1 点，总倍率 ×1.55。',
    flavor: '一为始，亦为孪生之约。',
  },
  {
    id: 'crimson_crown',
    motif: 'crimson_crown',
    name: '状元加冕',
    kind: 'buff',
    rarity: 'rare',
    price: 12,
    pipelinePhase: 5,
    shortTag: '状元 ×2.5倍',
    description: '打出「状元」级牌型时，总倍率 ×2.5。',
    flavor: '戴上王冠的人，须接得住满桌艳羡与杀意。',
  },
  {
    id: 'hourglass',
    motif: 'hourglass',
    name: '逆时沙漏',
    kind: 'buff',
    rarity: 'common',
    price: 8,
    pipelinePhase: 2,
    shortTag: '+1重投 / 未重投+14分',
    description: '每回合额外 +1 次重投机会；若本手未重投即结算，额外 +14 分。',
    flavor: '留着不用的时间，才最昂贵。',
  },
  {
    id: 'scales',
    motif: 'scales',
    name: '贪婪天平',
    kind: 'buff',
    rarity: 'common',
    price: 7,
    pipelinePhase: 2,
    shortTag: '未选骰每颗 +7分',
    description: '本手未打出的剩余桌面骰子每有 1 颗，+7 分。',
    flavor: '懂得割舍的赌徒，天平自会向他倾斜。',
  },
  {
    id: 'six_star',
    motif: 'six_star',
    name: '六道星阵',
    kind: 'buff',
    rarity: 'common',
    price: 7,
    pipelinePhase: 2,
    shortTag: '每颗6点 +16分',
    description: '若本手包含 6 点，每颗 6 点 +16 分。',
    flavor: '六点成阵，凡骨亦可压红四。',
  },
  {
    id: 'bone_prism',
    motif: 'bone_prism',
    name: '骨棱增幅',
    kind: 'buff',
    rarity: 'uncommon',
    price: 9,
    pipelinePhase: 5,
    shortTag: '同点牌型 ×2.25倍',
    description: '打出「三连 / 四进 / 五子登科 / 黑六勃」时，总倍率 ×2.25。',
    flavor: '棱面折射微光，将整齐的骨纹成倍放大。',
  },
  {
    id: 'lucky_skull',
    motif: 'lucky_skull',
    name: '冥骨佑护',
    kind: 'buff',
    rarity: 'common',
    price: 7,
    pipelinePhase: 2,
    shortTag: '每满15点 +20分',
    description: '本手点数总和每达到 15 点，+20 分。',
    flavor: '沉甸甸的骨头，总能压住飘忽的运气。',
  },
  {
    id: 'last_flame',
    motif: 'last_flame',
    name: '余烬孤注',
    kind: 'buff',
    rarity: 'rare',
    price: 12,
    pipelinePhase: 5,
    shortTag: '最后一手 ×2.3倍',
    description: '本回合最后一手出分时，总倍率 ×2.3。',
    flavor: '烛火熄灭前的那一瞬，烧得最烈。',
  },
  {
    id: 'bone_pairs',
    motif: 'bone_pairs',
    name: '并蒂骨莲',
    kind: 'buff',
    rarity: 'common',
    price: 7,
    pipelinePhase: 2,
    shortTag: '每对同点 +12分',
    description: '每凑成一对同点骰，基础分 +12。四颗同点算两对。',
    flavor: '一朵开在桌上，一朵开在泉下。',
  },
  {
    id: 'first_light',
    motif: 'first_light',
    name: '破晓灯芯',
    kind: 'buff',
    rarity: 'common',
    price: 6,
    pipelinePhase: 2,
    shortTag: '首手 +48分',
    description: '每回合第一手出分，基础分 +48。',
    flavor: '今夜的第一束光，归先出手的人。',
  },
  {
    id: 'seven_bond',
    motif: 'seven_bond',
    name: '合七星契',
    kind: 'buff',
    rarity: 'uncommon',
    price: 9,
    pipelinePhase: 4,
    shortTag: '每对合七 +0.75倍',
    description: '选中骰中，每对点数之和为 7 的骰子使倍率 +0.75（最多计 2 对，每骰仅配一次）。',
    flavor: '相背的两面，也能在桌上重逢。',
  },
  {
    id: 'echo_bell',
    motif: 'echo_bell',
    name: '回声铜钟',
    kind: 'buff',
    rarity: 'uncommon',
    price: 9,
    pipelinePhase: 4,
    shortTag: '本手重掷 +1倍',
    description: '本手至少重掷过一次，倍率 +1。',
    flavor: '第二声钟响，才是真正的赌约。',
  },
  {
    id: 'lone_star',
    motif: 'lone_star',
    name: '孤星独掷',
    kind: 'buff',
    rarity: 'rare',
    price: 12,
    pipelinePhase: 5,
    shortTag: '出1～2颗 ×3倍',
    description: '只打出 1 或 2 颗骰子时，总倍率 ×3。',
    flavor: '不必满天星斗，一点便可照路。',
  },
  {
    id: 'rose_window',
    motif: 'rose_window',
    name: '万象花窗',
    kind: 'buff',
    rarity: 'rare',
    price: 12,
    pipelinePhase: 5,
    shortTag: '≥4颗全互异 ×3.2倍',
    description: '选中至少 4 颗骰子且点数互不相同，总倍率 ×3.2。',
    flavor: '每一面都折射出另一种命运。',
  },
  // --- 新增 6 张高联动增益塔罗 ---
  {
    id: 'step_ladder',
    motif: 'step_ladder',
    name: '步步登阶',
    kind: 'buff',
    rarity: 'common',
    price: 7,
    pipelinePhase: 2,
    shortTag: '基础+10 / 升阶+34分',
    description: '基础分 +10；若本手牌型高于本轮上一手，改为基础分 +34。',
    flavor: '莫急着掀底牌，一步高于一步才最致命。',
  },
  {
    id: 'covenant_tally',
    motif: 'covenant_tally',
    name: '契约筹码',
    kind: 'buff',
    rarity: 'common',
    price: 7,
    pipelinePhase: 2,
    shortTag: '+12 / 每持他牌+5分',
    description: '基础分 +12；你每持有 1 张其他塔罗牌（含厄咒），额外 +5 分（额外上限 +30）。',
    flavor: '无论恩赐或诅咒，签下的契约皆有分量。',
  },
  {
    id: 'scarlet_tide',
    motif: 'scarlet_tide',
    name: '赤潮共振',
    kind: 'buff',
    rarity: 'uncommon',
    price: 9,
    pipelinePhase: 4.5,
    shortTag: '+0.4 / 每触发他眷+0.3倍',
    description: '倍率 +0.4；本手此前每触发 1 张其他增益塔罗，倍率再 +0.3。',
    flavor: '一张牌响，只是微澜；满桌齐鸣，便是赤潮。',
  },
  {
    id: 'pain_furnace',
    motif: 'pain_furnace',
    name: '炼厄铜炉',
    kind: 'buff',
    rarity: 'uncommon',
    price: 9,
    pipelinePhase: 5,
    shortTag: '×1.35 / 每厄+0.25倍',
    description: '总倍率 ×1.35；你每持有 1 张厄咒牌，该系数再 +0.25（最多计 4 张，上限 ×2.35）。',
    flavor: '火候足时，缠身的诅咒便是上好柴薪。',
  },
  {
    id: 'astral_resonance',
    motif: 'astral_resonance',
    name: '骨相共鸣',
    kind: 'buff',
    rarity: 'rare',
    price: 12,
    pipelinePhase: 5,
    shortTag: '每组对子 ×1.4倍',
    description: '选中骰中，每有 1 种点数达到 2 颗及以上，总倍率 ×1.4（最多叠 3 组，最高 ×2.74）。',
    flavor: '成双的骨面彼此呼应，星轨便为之偏转。',
  },
  {
    id: 'mirror_chime',
    motif: 'mirror_chime',
    name: '镜影重鸣',
    kind: 'buff',
    rarity: 'rare',
    price: 12,
    pipelinePhase: 5.5,
    shortTag: '重触发最强增益牌',
    description: '使本手已触发且增幅最大的另 1 张增益牌再触发一次（不复制自身）；若无他牌触发，改为总倍率 ×1.65。',
    flavor: '铜镜不生光，却能把最烈的那道光再映一遍。',
  },

  // --- 厄咒（9 Common + 7 Uncommon + 6 Rare = 22 张，-41 分；留给对面同样生效）---
  {
    id: 'thorn_bind',
    motif: 'thorn_bind',
    name: '荆棘缚骰',
    kind: 'debuff',
    rarity: 'common',
    price: 0,
    pipelinePhase: 6,
    shortTag: '桌面含1点 ×0.84倍',
    description: '若桌面全部骰子中包含 1 点，总倍率 ×0.84。',
    flavor: '枯刺缠住孤幺，只要它还在桌上，势头便骤敛。',
  },
  {
    id: 'blind_eye',
    motif: 'blind_eye',
    name: '失明之眼',
    kind: 'debuff',
    rarity: 'common',
    price: 0,
    pipelinePhase: 3,
    shortTag: '无红4 -24分',
    description: '若本手不含 4 点，基础分 -24（最低保底 2 分）。',
    flavor: '不见赤色，便沦入盲目之罚。',
  },
  {
    id: 'lead_weight',
    motif: 'lead_weight',
    name: '沉重铅块',
    kind: 'debuff',
    rarity: 'uncommon',
    price: 0,
    pipelinePhase: 3,
    shortTag: '-1重投 & -4分',
    description: '每回合最大重投次数 -1（最低保底 1），且本手基础分 -4。',
    flavor: '坠在腕间的灰铅，拖慢每一次翻盘。',
  },
  {
    id: 'rust_chip',
    motif: 'rust_chip',
    name: '锈蚀筹码',
    kind: 'debuff',
    rarity: 'uncommon',
    price: 0,
    pipelinePhase: 1,
    shortTag: '基础分 ×0.72',
    description: '所有牌型基础分 ×0.72。',
    flavor: '青锈侵骨，价值悄然剥蚀。',
  },
  {
    id: 'cracked_die',
    motif: 'cracked_die',
    name: '裂面厄骰',
    kind: 'debuff',
    rarity: 'common',
    price: 0,
    pipelinePhase: 3,
    shortTag: '桌面每颗6点 -7分',
    description: '桌面全部骰子中每有 1 颗 6 点，本手基础分 -7。',
    flavor: '最沉的六点面上，早已爬满裂纹。',
  },
  {
    id: 'greed_tax',
    motif: 'greed_tax',
    name: '抽血赌税',
    kind: 'debuff',
    rarity: 'common',
    price: 0,
    pipelinePhase: 3,
    shortTag: '每次重投 -5分',
    description: '本回合每使用过 1 次重投，本手基础分 -5。',
    flavor: '每一次反悔，都要用筹码偿还。',
  },
  {
    id: 'hollow_chain',
    motif: 'hollow_chain',
    name: '锁链枷锁',
    kind: 'debuff',
    rarity: 'uncommon',
    price: 0,
    pipelinePhase: 6,
    shortTag: '选>3颗 ×0.74倍',
    description: '若本手选中超过 3 颗骰子，总倍率 ×0.74。',
    flavor: '贪心攥得太满，锁链便会收紧。',
  },
  {
    id: 'ash_curse',
    motif: 'ash_curse',
    name: '灰烬枯竭',
    kind: 'debuff',
    rarity: 'rare',
    price: 0,
    pipelinePhase: 6,
    shortTag: '总倍率 ×0.72',
    description: '固定使本手总倍率 ×0.72。',
    flavor: '炉灰漫过桌面，压暗所有乘势。',
  },
  {
    id: 'dying_wick',
    motif: 'dying_wick',
    name: '残灯将熄',
    kind: 'debuff',
    rarity: 'common',
    price: 0,
    pipelinePhase: 3,
    shortTag: '末手 -24分',
    description: '每回合最后一手出分，基础分 -24。',
    flavor: '灯油见底，黑暗开始讨债。',
  },
  {
    id: 'empty_seat',
    motif: 'empty_seat',
    name: '空席之债',
    kind: 'debuff',
    rarity: 'common',
    price: 0,
    pipelinePhase: 3,
    shortTag: '每缺1种点 -3分',
    description: '选中骰中 1～6 每缺少 1 种点数，基础分 -3（成对堂则免罚）。',
    flavor: '空下的座位，也有人替你记账。',
  },
  {
    id: 'silent_bell',
    motif: 'silent_bell',
    name: '缄默丧钟',
    kind: 'debuff',
    rarity: 'common',
    price: 0,
    pipelinePhase: 3,
    shortTag: '未重掷 -16分',
    description: '本手未重掷就出分，基础分 -16。',
    flavor: '连回声也不肯回答。',
  },
  {
    id: 'red_thorn',
    motif: 'red_thorn',
    name: '朱砂逆刺',
    kind: 'debuff',
    rarity: 'uncommon',
    price: 0,
    pipelinePhase: 6,
    shortTag: '含红4 ×0.75倍',
    description: '打出任意一颗红四，总倍率 ×0.75。',
    flavor: '越鲜艳的果实，越难下咽。',
  },
  {
    id: 'twin_shadow',
    motif: 'twin_shadow',
    name: '重影噬骨',
    kind: 'debuff',
    rarity: 'uncommon',
    price: 0,
    pipelinePhase: 3,
    shortTag: '每对同点 -14分',
    description: '每凑成一对同点骰，基础分 -14。四颗同点算两对。',
    flavor: '每一双眼睛背后，都藏着另一双。',
  },
  {
    id: 'broken_crown',
    motif: 'broken_crown',
    name: '折桂之刑',
    kind: 'debuff',
    rarity: 'rare',
    price: 0,
    pipelinePhase: 6,
    shortTag: '四进及以上 ×0.58倍',
    description: '打出四进、三红、对堂或更高牌型时，总倍率 ×0.58。',
    flavor: '冠冕越重，断裂的声响越清脆。',
  },
  {
    id: 'heavy_toll',
    motif: 'heavy_toll',
    name: '沉金渡口',
    kind: 'debuff',
    rarity: 'rare',
    price: 0,
    pipelinePhase: 6,
    shortTag: '满14点 ×0.55倍',
    description: '选中骰点数总和达到 14 时，总倍率 ×0.55。',
    flavor: '船夫只称分量。',
  },
  {
    id: 'eclipse',
    motif: 'eclipse',
    name: '初月蚀日',
    kind: 'debuff',
    rarity: 'rare',
    price: 0,
    pipelinePhase: 6,
    shortTag: '第1、3手 ×0.5倍',
    description: '每回合第 1、3 手（奇数手）出分，总倍率 ×0.5。',
    flavor: '首尾两线微光，皆被它吞下。',
  },
  // --- 新增 6 张博弈厄咒塔罗 ---
  {
    id: 'cold_streak',
    motif: 'cold_streak',
    name: '盛极而衰',
    kind: 'debuff',
    rarity: 'common',
    price: 0,
    pipelinePhase: 6,
    shortTag: '未升阶 ×0.6倍',
    description: '首手之后，若本手牌型不高于本轮上一手，总倍率 ×0.6。',
    flavor: '第一手燃得太旺，余下的路便只剩寒灰。',
  },
  {
    id: 'odd_tax',
    motif: 'odd_tax',
    name: '奇门截筹',
    kind: 'debuff',
    rarity: 'common',
    price: 0,
    pipelinePhase: 3,
    shortTag: '每颗奇数点 -8分',
    description: '选中骰中，每有 1 颗奇数点（1 / 3 / 5），基础分 -8。',
    flavor: '逢单必折，偶骨方得安行。',
  },
  {
    id: 'reroll_curse',
    motif: 'reroll_curse',
    name: '悔手折势',
    kind: 'debuff',
    rarity: 'uncommon',
    price: 0,
    pipelinePhase: 6,
    shortTag: '本手每重掷 ×0.84',
    description: '本手每重掷 1 次，本手总倍率 ×0.84（可叠乘）。',
    flavor: '反悔的代价，不在筹码，而在势头。',
  },
  {
    id: 'low_scorn',
    motif: 'low_scorn',
    name: '鄙俗之罚',
    kind: 'debuff',
    rarity: 'uncommon',
    price: 0,
    pipelinePhase: 6,
    shortTag: '低于三红 ×0.55倍',
    description: '打出低于「三红」的牌型（残点/一秀/二举/三连/四进）时，总倍率 ×0.55。',
    flavor: '暗幕之后，容不下敷衍的散骨。',
  },
  {
    id: 'curse_resonator',
    motif: 'curse_resonator',
    name: '厄运蔓延',
    kind: 'debuff',
    rarity: 'rare',
    price: 0,
    pipelinePhase: 6,
    shortTag: '×0.74 / 每他厄×0.88',
    description: '总倍率 ×0.74；你每持有 1 张其他厄咒牌，再额外 ×0.88（最多计 3 张，最低 ×0.50）。',
    flavor: '一根赤棘尚可拔除，成林之后便再难抽身。',
  },
  {
    id: 'crimson_void',
    motif: 'crimson_void',
    name: '赤墨双禁',
    kind: 'debuff',
    rarity: 'rare',
    price: 0,
    pipelinePhase: 6,
    shortTag: '含4或6 ×0.64 / 兼含×0.48',
    description: '选中骰含 4 点或 6 点时总倍率 ×0.64；同时包含 4 点与 6 点时改为 ×0.48。',
    flavor: '赤与墨皆成禁忌，唯有素骨可渡。',
  },
].map(card => Object.freeze({
  ...card,
  points: POOL_COST[card.rarity] * (card.kind === 'buff' ? 1 : -1),
})));

const CARDS_BY_ID = Object.freeze(
  CARDS.reduce((acc, card) => {
    acc[card.id] = card;
    return acc;
  }, Object.create(null))
);

export const POOL_PRESETS = Object.freeze([
  { name: '万象齐聚', ids: CARDS.map(card => card.id) },
  { name: '红四争魁', ids: [
    'blood_eye', 'skeleton_lift', 'crimson_crown', 'bone_pairs',
    'blind_eye', 'red_thorn', 'twin_shadow', 'low_scorn',
  ] },
  { name: '孤注留骰', ids: [
    'scales', 'lone_star', 'twin_dice', 'first_light',
    'empty_seat', 'hollow_chain', 'thorn_bind', 'heavy_toll',
  ] },
  { name: '逆时回响', ids: [
    'hourglass', 'echo_bell', 'last_flame', 'seven_bond',
    'greed_tax', 'silent_bell', 'dying_wick', 'eclipse', 'rust_chip',
  ] },
  { name: '炼厄反噬', ids: [
    'covenant_tally', 'blood_eye', 'hourglass', 'pain_furnace', 'scarlet_tide', 'mirror_chime',
    'curse_resonator', 'lead_weight', 'reroll_curse', 'odd_tax', 'thorn_bind', 'blind_eye',
  ] },
  { name: '群星共鸣', ids: [
    'bone_pairs', 'six_star', 'seven_bond', 'bone_prism', 'astral_resonance', 'rose_window',
    'odd_tax', 'empty_seat', 'twin_shadow', 'hollow_chain', 'crimson_void', 'heavy_toll',
  ] },
  { name: '步步燃灯', ids: [
    'step_ladder', 'first_light', 'lucky_skull', 'skeleton_lift', 'last_flame', 'mirror_chime',
    'cold_streak', 'dying_wick', 'silent_bell', 'low_scorn', 'broken_crown', 'eclipse',
  ] },
].map(({ name, ids }) => Object.freeze({ name, ids: Object.freeze(ids) })));

export function inspectPool(ids) {
  const unique = new Set(Array.isArray(ids) ? ids : []);
  const cards = CARDS.filter(card => unique.has(card.id));
  const buffs = cards.filter(card => card.points > 0);
  const debuffs = cards.filter(card => card.points < 0);
  const positive = buffs.reduce((sum, card) => sum + card.points, 0);
  const negative = debuffs.reduce((sum, card) => sum + card.points, 0);
  const valid = cards.length === ids?.length && positive > 0 && positive + negative === 0;
  return { buffs, debuffs, positive, negative, valid };
}

function resolvePool(ids) {
  const pool = inspectPool(ids);
  return pool.valid ? pool : inspectPool(POOL_PRESETS[0].ids);
}

// ============================================================================
// 三、主动消耗道具（ITEMS）
// ============================================================================

export const SPECIAL_DICE = Object.freeze({
  gilded_die: {
    name: '鎏金骨骰',
    color: 0xffb536,
    effect: '基础分加点数的 8 倍',
    chipsPerPip: 8,
    shortTag: '加金骰 · 点数×8分',
    flavor: '越沉的金子，落地越响。',
  },
  frost_die: {
    name: '霜晶骨骰',
    color: 0x68dfff,
    effect: '倍率 +1',
    mult: 1.0,
    shortTag: '加冰骰 · +1倍',
    flavor: '霜花封住的，是另一次机会。',
  },
  echo_die: {
    name: '回声骨骰',
    color: 0xbe8cff,
    effect: '基础分 +16；每颗紫骰可与 1 颗未选的同点骰配对再 +20 分（不重复配对）',
    baseChips: 16,
    pairBonus: 20,
    shortTag: '加紫骰 · 同点留骰再+20分',
    flavor: '让一颗骨骰留在暗处，听它回答。',
  },
});

export const ITEMS = Object.freeze([
  Object.freeze({
    id: 'peep_mirror',
    motif: 'peep_mirror',
    name: '窥视之镜',
    price: 5,
    usablePhases: Object.freeze(['draft_pick']),
    needsTarget: 'draft_card',
    durationMs: 2500,
    shortTag: '偷看 1 张暗牌',
    description: '盲抽阶段偷看 1 张背面牌的真身（持续 2.5 秒）。',
    flavor: '裂镜照不出你的脸，只映出牌背的诡计。',
  }),
  Object.freeze({
    id: 'ash_banish',
    motif: 'ash_banish',
    name: '焚契黑蜡',
    price: 6,
    usablePhases: Object.freeze(['draft_pick']),
    needsTarget: 'draft_card',
    shortTag: '烧毁 1 张暗牌',
    description: '盲抽阶段烧毁桌上 1 张背面牌（亮明真身后移出牌桌，双方均不得；至少留 1 张）。',
    flavor: '滴下黑蜡，把那张令你不安的牌从今夜抹去。',
  }),
  Object.freeze({
    id: 'nudge_pip',
    motif: 'nudge_pip',
    name: '指尖微调',
    price: 6,
    usablePhases: Object.freeze(['player_dice']),
    needsTarget: 'selected_die',
    shortTag: '选中骰 ±1 点',
    description: '将当前选中的 1 颗骰子点数 +1 或 -1（1 与 6 首尾循环）。',
    flavor: '趁烛影晃动，轻轻拨正它的一分偏颇。',
  }),
  Object.freeze({
    id: 'loaded_six',
    motif: 'loaded_six',
    name: '魔鬼灌铅',
    price: 13,
    usablePhases: Object.freeze(['player_dice']),
    needsTarget: 'none',
    shortTag: '全骰翻为 6 点',
    description: '将桌面上全部骰子强行翻面为 6 点（瞬间铸成黑六勃）。',
    flavor: '铅汁凝固在骰腹，从此万骨皆朝六。',
  }),
  Object.freeze({
    id: 'curse_pass',
    motif: 'curse_pass',
    name: '移祸江东',
    price: 8,
    usablePhases: Object.freeze(['draft_pick', 'player_dice']),
    needsTarget: 'player_debuff',
    shortTag: '转赠 1 张厄运牌',
    description: '将自己手牌中的 1 张厄咒牌直接丢给对面。',
    flavor: '既是对弈，厄运自当礼尚往来。',
  }),
  Object.freeze({
    id: 'alchemist_flame',
    motif: 'alchemist_flame',
    name: '淬厄圣火',
    price: 9,
    usablePhases: Object.freeze(['draft_pick', 'player_dice']),
    needsTarget: 'player_debuff',
    shortTag: '1 张厄咒炼为增益',
    description: '将自己手中的 1 张厄咒牌就地销毁，并从当前牌池随机转化为 1 张同稀有度的增益塔罗。',
    flavor: '火候够时，焚厄的黑焰也能炼出金纹。',
  }),
  Object.freeze({
    id: 'force_reroll',
    motif: 'force_reroll',
    name: '掀桌重摇',
    price: 7,
    usablePhases: Object.freeze(['player_dice']),
    needsTarget: 'none',
    shortTag: '重摇对手本轮得分',
    description: '把对面本回合已掷出的得分当场推翻重摇（高风险反杀）。',
    flavor: '不认这一局的命，便连它的盅一并掀翻。',
  }),
  Object.freeze({
    id: 'extra_skull',
    motif: 'extra_skull',
    name: '碎骨续命',
    price: 6,
    usablePhases: Object.freeze(['player_dice']),
    needsTarget: 'none',
    shortTag: '本回合 +2 重投',
    description: '本回合立即额外获得 +2 次重投机会。',
    flavor: '捏碎一截旧骨，向暗夜再赊两次机会。',
  }),
  Object.freeze({
    id: 'bell_overdrive',
    motif: 'bell_overdrive',
    name: '双响神钟',
    price: 9,
    usablePhases: Object.freeze(['player_dice']),
    needsTarget: 'none',
    shortTag: '本手增益双倍触发',
    description: '本手出分时，你持有的所有增益塔罗牌额外触发一次（厄咒不重复触发，每手限用 1 次）。',
    flavor: '钟锤连击两声，满桌金纹齐声应和。',
  }),
  Object.freeze({
    id: 'wax_mold',
    motif: 'wax_mold',
    name: '拓骨蜡模',
    price: 7,
    usablePhases: Object.freeze(['player_dice']),
    needsTarget: 'selected_die',
    shortTag: '本手复制 1 颗骰',
    description: '先选 1 颗骰子，立即在桌上拓印 1 颗同点数的幽灵蜡骰（仅限本手出分，不可重掷，上限 9 骰）。',
    flavor: '趁热拓下骨纹，这一手便多出一枚杀招。',
  }),
  Object.freeze({
    id: 'red_ink', motif: 'red_ink', name: '四点朱砂', price: 6,
    usablePhases: Object.freeze(['player_dice']), needsTarget: 'selected_die',
    shortTag: '一颗改为红4',
    description: '先选中 1 颗骰子，使用后直接将它改成红四。',
    flavor: '落笔四点，朱砂入骨。',
  }),
  Object.freeze({
    id: 'reverse_seal', motif: 'reverse_seal', name: '阴阳骨符', price: 8,
    usablePhases: Object.freeze(['player_dice']), needsTarget: 'selected_dice',
    shortTag: '翻转选中骰',
    description: '将选中的骰子全部翻到对面。1 与 6、2 与 5、3 与 4 互换。',
    flavor: '正反相合，恰是七点。',
  }),
  Object.freeze({
    id: 'even_pliers', motif: 'even_pliers', name: '均骨钳', price: 8,
    usablePhases: Object.freeze(['player_dice']), needsTarget: 'selected_dice',
    shortTag: '两骰平分点数',
    description: '选两颗点数不同且同为奇数或同为偶数的骰子，改为它们的平均点数。选 2 和 6 就能造出一对红四。',
    flavor: '锉下的骨屑，一粒也不浪费。',
  }),
  Object.freeze({
    id: 'gap_compass', motif: 'gap_compass', name: '补缺罗盘', price: 5,
    usablePhases: Object.freeze(['player_dice']), needsTarget: 'selected_die',
    shortTag: '用重复点数补缺',
    description: '选一颗与其他骰同点的骰子。从它的下一点起循环找出桌上缺少的第一个点数，改成该点。6 的下一点是 1。',
    flavor: '铜针总指向那把空椅子。',
  }),
  ...Object.entries(SPECIAL_DICE).map(([id, die]) => Object.freeze({
    id, motif: id, name: die.name, price: 10,
    usablePhases: Object.freeze(['player_dice']), needsTarget: 'none',
    shortTag: die.shortTag,
    description: `立即加掷一颗${die.name}，保留到本回合结束。每次选它出分时，${die.effect}。可重掷、改点。`,
    flavor: die.flavor,
  })),
]);

// 拓骨蜡模目标预览与校验（纯函数，无副作用）
export function planWaxClone(values, indices, maxDice = 9) {
  if (!Array.isArray(values) || values.length >= maxDice) {
    return { error: `桌上最多容纳 ${maxDice} 颗骰子` };
  }
  if (!Array.isArray(indices) || indices.length !== 1) {
    return { error: '先选中 1 颗要拓印的骰子' };
  }
  const sourceIndex = indices[0];
  const face = toFiniteInt(values[sourceIndex], 0);
  if (face < 1 || face > 6) {
    return { error: '请重新选择骰子' };
  }
  return { sourceIndex, face };
}

// 淬厄圣火：将 1 张厄咒牌转化为当前牌池同稀有度随机增益牌（若小池缺同稀有度则回退至池内任意增益）
export function transmuteDebuffToBuff(debuffCard, poolIds = null, ownedCards = [], rng = Math.random) {
  const { buffs } = resolvePool(poolIds);
  if (buffs.length === 0) return null;
  const targetRarity = debuffCard?.rarity || 'common';
  const sameRarity = buffs.filter(c => c.rarity === targetRarity);
  const candidates = sameRarity.length > 0 ? sameRarity : buffs;

  const ownedCounts = Object.create(null);
  for (const entry of resolveCardEntries(ownedCards)) {
    ownedCounts[entry.card.id] = (ownedCounts[entry.card.id] || 0) + 1;
  }
  const preferred = candidates.filter(c => (ownedCounts[c.id] || 0) < 2);
  const source = preferred.length > 0 ? preferred : candidates;
  const r = typeof rng === 'function' ? rng() : Math.random();
  const safeR = Number.isFinite(r) ? clamp(r, 0, 0.9999999) : 0;
  return source[Math.floor(safeR * source.length)] || source[0];
}

// 预览与实际使用共用同一次目标判定。非法操作没有改点或消费道具的副作用。
export function planDiceEdit(id, values, indices) {
  const chosen = indices.map(i => values[i]);
  const [a, b] = chosen;
  if (new Set(indices).size !== indices.length || chosen.some(v => !Number.isInteger(v) || v < 1 || v > 6)) {
    return { error: '请重新选择骰子' };
  }
  switch (id) {
    case 'red_ink':
      return chosen.length === 1 && a !== 4 ? { faces: [4] } : { error: '先选一颗非红四的骰子' };
    case 'reverse_seal':
      return chosen.length ? { faces: chosen.map(v => 7 - v) } : { error: '先选中要翻面的骰子' };
    case 'even_pliers': {
      if (chosen.length !== 2 || a === b || (a + b) % 2) {
        return { error: '选两颗点数不同的奇数骰或两颗点数不同的偶数骰' };
      }
      const mid = (a + b) / 2;
      return { faces: [mid, mid] };
    }
    case 'gap_compass':
      if (chosen.length !== 1 || values.filter(v => v === a).length < 2) {
        return { error: '先选一颗桌上有重复点数的骰子' };
      }
      for (let offset = 0; offset < 5; offset++) {
        const next = (a + offset) % 6 + 1;
        if (!values.includes(next)) return { faces: [next] };
      }
      return { error: '点数已齐，无需补缺' };
    default:
      return null;
  }
}

const ITEMS_BY_ID = Object.freeze(
  ITEMS.reduce((acc, item) => {
    acc[item.id] = item;
    return acc;
  }, Object.create(null))
);

// ============================================================================
// 四、暗黑桌面叙事台词库（NARRATIVE）
// 克制、诡异、带仪式感的暗黑桌游文学风
// ============================================================================

export const NARRATIVE = Object.freeze({
  opening: Object.freeze([
    '烛火渐稳。坐下吧，今夜只凭骨骰论生死。',
    '暗幕之后，那双眼睛已经等你很久了。',
    '筹码落桌，契约既成。赢满三局，方可窥见暗市。',
  ]),
  firstReveal: Object.freeze([
    '先看清桌面上的牌——金纹为眷，赤棘为厄。片刻之后，它们将隐入暗面。',
    '记住你想要的那一叶。烛影一晃，真假便不再分明。',
    '恩赐与诅咒同列一席。盯紧了，别眨眼。',
  ]),
  shuffleTaunt: Object.freeze([
    '骨指翻飞。你的眼睛，跟得上这局移形换位吗？',
    '左还是右？切莫轻信刚才那一瞬的残影。',
    '牌背皆同，唯人心自乱。',
    '它在做假手势——还是你多疑了？',
  ]),
  draftPickPrompt: Object.freeze([
    '选走一叶，余下的便归对面。',
    '落指无悔。你挑中的，或许正是它故意留给你的。',
    '取眷，或避厄——伸手吧。',
  ]),
  draftResultBuff: Object.freeze([
    '眼力尚可。这一叶恩赐，归你掌中。',
    '金纹入袖，筹算渐明。',
    '它微微眯起了眼——看来你取走了它中意的那张。',
  ]),
  draftResultDebuff: Object.freeze([
    '低笑自暗处传来。你亲手拾起了它的诅咒。',
    '赤棘缠腕。但别忘了，此局尚未落定。',
    '厄运入局。若熬不过，便只能待暗市焚之。',
  ]),
  opponentTurnStart: Object.freeze([
    '对面先掷。看清它的手法——红四为尊，同点亦可成势。',
    '暗处的骨盅轻响，它已开始替你立下今局的标尺。',
    '两手定分。它从不急躁，只算最冷的胜率。',
  ]),
  opponentReroll: Object.freeze([
    '它扣下关键骨骰，余者再掷。',
    '“尚不足以服众。”它拨回散骰，重摇一次。',
    '指节轻叩桌面，未成之势被它推倒重来。',
  ]),
  opponentScore: Object.freeze([
    '骨落无声。这便是你今局必须越过的线。',
    '它收回指骨，安静地等待你的回答。',
    '筹码已定。它抬眼看你，似笑非笑。',
  ]),
  playerTurnStart: Object.freeze([
    '轮到你了。三手出分，三次重投——选定你愿押上的骨骰。',
    '骨盅在手。要孤注拆型，还是留骰图后手？',
    '超越它的筹码，这一局才算活下来。',
  ]),
  playerScoreNormal: Object.freeze([
    '骨落成局，稳步向前。',
    '不算出奇，却足以续命。',
    '筹码微涨，局势仍在胶着。',
  ]),
  playerScoreHigh: Object.freeze([
    '双乘齐鸣！桌面的烛火骤然拔高了一寸。',
    '好一手精准的算计，暗处的目光第一次收紧。',
    '骨纹相映，筹码如潮倾泻。',
  ]),
  playerScoreZhuangyuan: Object.freeze([
    '状元临桌！满室金光惊动了暗幕后的旧主。',
    '罕见之象！它沉默良久，指节在桌沿缓缓收紧。',
    '红四映骨，这一手足以改写整场赌约。',
  ]),
  roundWin: Object.freeze([
    '你越过了它的标尺。收下这七枚骨筹，继续前行。',
    '这一局你赢了。七枚筹码落袋，暗处的笑意略淡一分。',
    '胜负已分。七筹入手，别让手感冷下来。',
  ]),
  roundLose: Object.freeze([
    '烛火熄灭。你的筹码，终究差了半步。',
    '骨骰归暗，赌约终结。它轻轻合上了桌布。',
    '未能越过此关。下次入座，记得算清每一枚红四。',
  ]),
  shopEnter: Object.freeze([
    '连胜三局，暗市为你启门。买眷、购器，或将厄运付之一炬。',
    '三座黑漆货架自雾中浮现。花光骨筹，下一幕它会多添一颗骨骰。',
    '欢迎来到幕间暗市。此处只认筹码，不问来路。',
  ]),
  shopBuyCard: Object.freeze([
    '新叶入袖，构筑再添一重锋芒。',
    '筹码换得恩赐，愿它在下一幕替你咬开破口。',
  ]),
  shopBuyItem: Object.freeze([
    '器物落袋。危急之时，它能替你撬动命数。',
    '一件趁手的违禁之物，暗市商贩对此缄口不言。',
  ]),
  shopBurnCard: Object.freeze([
    '黑焰吞噬了那张厄牌，灰烬散尽，桌面轻了一分。',
    '焚厄成灰。少一道枷锁，便多一分胜机。',
  ]),
  anteAdvance: Object.freeze([
    '幕布重开。对面在盅中多添了一颗骨骰，赌注更深了。',
    '新的大轮启幕。暗处递来几件行囊之物，也抬高了生死之线。',
    '更高一层的牌桌已备好。它的骰子更多，手也更快了。',
  ]),
  itemUse: Object.freeze({
    peep_mirror: '裂镜映出暗面真容，仅此一瞬。',
    ash_banish: '黑蜡滴落，那张暗牌化作飞灰，今夜无人可得。',
    nudge_pip: '指尖微拂，骰面悄然易数。',
    loaded_six: '铅髓坠底，满桌骨骰齐翻六点！',
    curse_pass: '你将厄运推过中线，对面无声接下。',
    alchemist_flame: '黑焰转金！缠身厄咒已被炼为新眷。',
    force_reroll: '桌面一震！它方才的得分被当场推翻重摇。',
    extra_skull: '旧骨应声碎裂，换来两次额外重掷。',
    bell_overdrive: '双响神钟鸣彻牌桌——本手所有增益塔罗将连鸣两次！',
    wax_mold: '热蜡脱模，一枚同点幽灵骨骰悄然落桌。',
    red_ink: '朱砂落骨，红四已成。',
    reverse_seal: '阴阳倒转，骨面翻覆。',
    even_pliers: '铁钳锉骨，双骰归于同数。',
    gap_compass: '铜针定北，空缺之点已然补全。',
  }),
});

// ============================================================================
// 五、基础查询函数
// ============================================================================

export function getCardById(id) {
  if (typeof id !== 'string' || !id) return null;
  return CARDS_BY_ID[id] || null;
}

export function getItemById(id) {
  if (typeof id !== 'string' || !id) return null;
  return ITEMS_BY_ID[id] || null;
}

/**
 * 为动态成长/联动类塔罗牌生成当前实时计数徽章与提示文本（用于卡槽小徽章与悬浮说明）
 */
export function describeCardLiveNote(card, { cards = [], prevPatternRank = 0 } = {}) {
  const def = typeof card === 'string' ? getCardById(card) : card;
  if (!def) return null;
  const entries = resolveCardEntries(cards);
  const totalCards = entries.length;
  const debuffCount = entries.filter(e => e.card.kind === 'debuff').length;

  switch (def.id) {
    case 'covenant_tally': {
      const other = Math.max(0, totalCards - 1);
      const bonus = 12 + Math.min(30, other * 5);
      return { badge: `+${bonus}`, detail: `当前持牌加成：+${bonus} 分（共 ${totalCards} 张牌）` };
    }
    case 'pain_furnace': {
      const stacks = Math.min(4, debuffCount);
      const mult = round2(1.35 + stacks * 0.25);
      return { badge: `×${mult}`, detail: `当前炼厄倍率：×${mult}（持有 ${debuffCount} 张厄咒）` };
    }
    case 'curse_resonator': {
      const otherDebuffs = Math.min(3, Math.max(0, debuffCount - 1));
      const factor = Math.max(0.5, round2(0.74 * Math.pow(0.88, otherDebuffs)));
      return { badge: `×${factor}`, detail: `当前蔓延折算：×${factor}（其他厄咒 ${otherDebuffs} 张）` };
    }
    case 'step_ladder': {
      if (prevPatternRank > 0) {
        const prev = PATTERNS.find(p => p.rank === prevPatternRank);
        return {
          badge: `>${prev?.shortName ?? prevPatternRank}`,
          detail: `上一手为「${prev?.name ?? '未知'}」，打出更高牌型即享 +34 分`,
        };
      }
      return { badge: '+10', detail: '首手 +10 分，后续高于上一手改为 +34 分' };
    }
    case 'cold_streak': {
      if (prevPatternRank > 0) {
        const prev = PATTERNS.find(p => p.rank === prevPatternRank);
        return {
          badge: `>${prev?.shortName ?? prevPatternRank}`,
          detail: `须打出高于「${prev?.name ?? '未知'}」的牌型，否则 ×0.6`,
        };
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * 将输入卡牌列表（支持卡牌对象或卡牌 ID 字符串）解析为标准卡牌对象数组（保留原始槽位索引）
 */
function resolveCardEntries(cards) {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  const entries = [];
  for (let i = 0; i < cards.length; i += 1) {
    const raw = cards[i];
    if (!raw) continue;
    const id = typeof raw === 'string' ? raw : raw.id;
    const def = getCardById(id);
    if (def) {
      entries.push({ card: def, originalIndex: i });
    }
  }
  return entries;
}

// ============================================================================
// 六、牌型判定引擎（evaluateSelection）与最优子集搜索（findBestSubset）
// ============================================================================

/**
 * 评估任意 1..9（甚至更多）颗选中骰子的最高优先级改良博饼牌型
 * @param {number[]} diceValues
 */
export function evaluateSelection(diceValues) {
  const clean = sanitizeDiceValues(diceValues);
  if (clean.length === 0) {
    return {
      ...EMPTY_PATTERN_RESULT,
      counts: [0, 0, 0, 0, 0, 0, 0],
    };
  }

  const { counts, sum } = tallyDice(clean);
  const c4 = counts[4];
  const c1 = counts[1];

  // 查找各频次的最大非 4 点（以及非 4/非 1 点）
  let bestNon46 = null; // 2,3,5,6 中 >=6 的最大点
  let bestNon45 = null; // 1,2,3,5,6 中 >=5 的最大点
  let bestNon44 = null; // 1,2,3,5,6 中 >=4 的最大点
  let bestNon43 = null; // 1,2,3,5,6 中 >=3 的最大点

  for (let pip = 6; pip >= 1; pip -= 1) {
    if (pip === 4) continue;
    const cnt = counts[pip];
    if (pip !== 1 && cnt >= 6 && bestNon46 === null) bestNon46 = pip;
    if (cnt >= 5 && bestNon45 === null) bestNon45 = pip;
    if (cnt >= 4 && bestNon44 === null) bestNon44 = pip;
    if (cnt >= 3 && bestNon43 === null) bestNon43 = pip;
  }

  let matchedPattern = PATTERNS_BY_ID.candian;
  let matchedPip = null;

  // 严格按高分/高优先级顺序判定
  if (c4 >= 4 && c1 >= 2) {
    matchedPattern = PATTERNS_BY_ID.chajinhua;
    matchedPip = 4;
  } else if (c4 >= 6) {
    matchedPattern = PATTERNS_BY_ID.mantanghong;
    matchedPip = 4;
  } else if (c1 >= 6) {
    matchedPattern = PATTERNS_BY_ID.biandijin;
    matchedPip = 1;
  } else if (bestNon46 !== null) {
    matchedPattern = PATTERNS_BY_ID.heiliubo;
    matchedPip = bestNon46;
  } else if (c4 >= 5) {
    matchedPattern = PATTERNS_BY_ID.wuhong;
    matchedPip = 4;
  } else if (bestNon45 !== null) {
    matchedPattern = PATTERNS_BY_ID.wuzidengke;
    matchedPip = bestNon45;
  } else if (c4 >= 4) {
    matchedPattern = PATTERNS_BY_ID.sihong;
    matchedPip = 4;
  } else if (
    counts[1] >= 1 &&
    counts[2] >= 1 &&
    counts[3] >= 1 &&
    counts[4] >= 1 &&
    counts[5] >= 1 &&
    counts[6] >= 1
  ) {
    matchedPattern = PATTERNS_BY_ID.duitang;
    matchedPip = null;
  } else if (c4 >= 3) {
    matchedPattern = PATTERNS_BY_ID.sanhong;
    matchedPip = 4;
  } else if (bestNon44 !== null) {
    matchedPattern = PATTERNS_BY_ID.sijin;
    matchedPip = bestNon44;
  } else if (c4 >= 2) {
    matchedPattern = PATTERNS_BY_ID.erju;
    matchedPip = 4;
  } else if (bestNon43 !== null) {
    matchedPattern = PATTERNS_BY_ID.sanlian;
    matchedPip = bestNon43;
  } else if (c4 >= 1) {
    matchedPattern = PATTERNS_BY_ID.yixiu;
    matchedPip = 4;
  } else {
    matchedPattern = PATTERNS_BY_ID.candian;
    matchedPip = null;
  }

  const baseChips =
    matchedPattern.id === 'candian' ? sum : matchedPattern.baseChips;

  return {
    id: matchedPattern.id,
    name: matchedPattern.name,
    shortName: matchedPattern.shortName,
    category: matchedPattern.category,
    isZhuangyuan: matchedPattern.isZhuangyuan,
    rank: matchedPattern.rank,
    baseChips,
    baseMult: matchedPattern.baseMult,
    matchedPip,
    requirement: matchedPattern.requirement,
    description: matchedPattern.description,
    diceCount: clean.length,
    sum,
    counts,
  };
}

/**
 * 寻找给定骰面数组的最佳出分子集。
 * - 默认按纯牌型得分最大化搜索，平分时优先选更精简的核心构型（利于视觉清晰与拆型策略）。
 * - 若提供可选 context（含 cards / handIndex 等），则直接按 scoreHand 最终得分最大化搜索！
 * @param {number[]} diceValues
 * @param {object} [context]
 */
export function findBestSubset(diceValues, context = null) {
  if (!Array.isArray(diceValues) || diceValues.length === 0) {
    return {
      indices: [],
      values: [],
      pattern: evaluateSelection([]),
      baseChips: 0,
      estimatedScore: 0,
    };
  }

  // 保留原数组中的有效下标映射，避免非法值打乱索引
  const validItems = [];
  for (let i = 0; i < diceValues.length; i += 1) {
    const v = toFiniteInt(diceValues[i], 0);
    if (v >= 1 && v <= 6) {
      validItems.push({ index: i, value: v });
    }
  }

  if (validItems.length === 0) {
    return {
      indices: [],
      values: [],
      pattern: evaluateSelection([]),
      baseChips: 0,
      estimatedScore: 0,
    };
  }

  const allCleanValues = validItems.map((it) => it.value);
  const useScoringContext = Boolean(
    context && Array.isArray(context.cards) && context.cards.length > 0
  );

  // 正常骰子数 1..9 时 2^n - 1 <= 511，可做精确穷举；防御性处理 >10 颗情况
  const n = validItems.length;
  if (n > 10) {
    const fullPattern = evaluateSelection(allCleanValues);
    const est = useScoringContext
      ? scoreHand({
          selectedValues: allCleanValues,
          allValues: allCleanValues,
          cards: context.cards,
          handIndex: context.handIndex ?? 0,
          totalHands: context.totalHands ?? (context.isOpponent ? 2 : 3),
          rerollsUsed: context.rerollsUsed ?? 0,
          handRerollsUsed: context.handRerollsUsed,
          prevPatternRank: context.prevPatternRank ?? 0,
          doubleBuffs: Boolean(context.doubleBuffs),
          isOpponent: Boolean(context.isOpponent),
        }).finalScore
      : fullPattern.baseChips;
    return {
      indices: validItems.map((it) => it.index),
      values: allCleanValues,
      pattern: fullPattern,
      baseChips: fullPattern.baseChips,
      estimatedScore: est,
    };
  }

  let bestScore = -1;
  let bestRank = -1;
  let bestLen = Infinity;
  let bestSum = -1;
  let bestIndices = [];
  let bestValues = [];
  let bestPattern = null;

  const totalMasks = (1 << n) - 1;
  for (let mask = 1; mask <= totalMasks; mask += 1) {
    const subIndices = [];
    const subValues = [];
    let subSum = 0;

    for (let bit = 0; bit < n; bit += 1) {
      if ((mask & (1 << bit)) !== 0) {
        subIndices.push(validItems[bit].index);
        subValues.push(validItems[bit].value);
        subSum += validItems[bit].value;
      }
    }

    const pattern = evaluateSelection(subValues);
    let score = pattern.baseChips;

    if (useScoringContext) {
      const scored = scoreHand({
        selectedValues: subValues,
        allValues: allCleanValues,
        cards: context.cards,
        handIndex: context.handIndex ?? 0,
        totalHands: context.totalHands ?? (context.isOpponent ? 2 : 3),
        rerollsUsed: context.rerollsUsed ?? 0,
        handRerollsUsed: context.handRerollsUsed,
        prevPatternRank: context.prevPatternRank ?? 0,
        doubleBuffs: Boolean(context.doubleBuffs),
        isOpponent: Boolean(context.isOpponent),
      });
      score = scored.finalScore;
    }

    // 决胜顺序：
    // 1. 最终得分更高
    // 2. 同分时牌型 rank 更高（例如二举 18 优于残点 18）
    // 3. 仍同分时，骰子数更精简（直观展示构成核心，且不浪费剩余骰）
    // 4. 仍同分时，选中点数和更高
    const isBetter =
      score > bestScore ||
      (score === bestScore && pattern.rank > bestRank) ||
      (score === bestScore &&
        pattern.rank === bestRank &&
        subValues.length < bestLen) ||
      (score === bestScore &&
        pattern.rank === bestRank &&
        subValues.length === bestLen &&
        subSum > bestSum);

    if (isBetter) {
      bestScore = score;
      bestRank = pattern.rank;
      bestLen = subValues.length;
      bestSum = subSum;
      bestIndices = subIndices;
      bestValues = subValues;
      bestPattern = pattern;
    }
  }

  return {
    indices: bestIndices,
    values: bestValues,
    pattern: bestPattern || evaluateSelection([]),
    baseChips: bestPattern ? bestPattern.baseChips : 0,
    estimatedScore: Math.max(0, bestScore),
  };
}

// ============================================================================
// 七、回合资源修正（getPlayerRoundModifiers）与双乘区计分管线（scoreHand）
// ============================================================================

/**
 * 计算持有卡牌对每回合基础资源（重投数 / 出手数）的静态修正
 * 注意：调用方应用 extraRerolls 时应遵守 minRerolls (1) 保底。
 * @param {Array<object|string>} cards
 * @returns {{ extraRerolls: number, extraHands: number, minRerolls: number }}
 */
export function getPlayerRoundModifiers(cards) {
  const entries = resolveCardEntries(cards);
  let extraRerolls = 0;
  let extraHands = 0;

  for (let i = 0; i < entries.length; i += 1) {
    const id = entries[i].card.id;
    if (id === 'hourglass') {
      extraRerolls += 1;
    } else if (id === 'lead_weight') {
      extraRerolls -= 1;
    }
  }

  return {
    extraRerolls,
    extraHands,
    minRerolls: 1,
  };
}

/**
 * 按单手最终得分划分视听爆发档位（1~5）
 */
function computeIntensityTier(finalScore) {
  if (finalScore >= 300) return 5;
  if (finalScore >= 150) return 4;
  if (finalScore >= 70) return 3;
  if (finalScore >= 25) return 2;
  return 1;
}

/**
 * Balatro 双乘区确定性计分管线（Chips × Mult）
 * 返回每张触发牌的有序 steps 事件流，驱动逐张弹跳、音调爬升与震屏爆分。
 */
export function scoreHand({
  selectedValues = [],
  allValues = null,
  cards = [],
  handIndex = 0,
  totalHands,
  rerollsUsed = 0,
  handRerollsUsed = null,
  prevPatternRank = 0,
  doubleBuffs = false,
  isOpponent = false,
  selectedDieTypes = [],
} = {}) {
  const selectedClean = sanitizeDiceValues(selectedValues);
  const allClean = Array.isArray(allValues)
    ? sanitizeDiceValues(allValues)
    : selectedClean;

  const defaultHands = isOpponent ? 2 : 3;
  const safeTotalHands = Math.max(1, toFiniteInt(totalHands ?? defaultHands, defaultHands));
  const safeHandIndex = clamp(
    toFiniteInt(handIndex, 0),
    0,
    safeTotalHands - 1
  );
  const safeRerollsUsed = Math.max(0, toFiniteInt(rerollsUsed, 0));
  const safeHandRerollsUsed =
    handRerollsUsed === null || handRerollsUsed === undefined
      ? safeRerollsUsed
      : Math.max(0, toFiniteInt(handRerollsUsed, 0));
  const safePrevRank = Math.max(0, toFiniteInt(prevPatternRank, 0));

  const isLastHand = safeHandIndex >= safeTotalHands - 1;
  const unselectedCount = Math.max(0, allClean.length - selectedClean.length);
  const pattern = evaluateSelection(selectedClean);

  if (selectedClean.length === 0 || pattern.id === 'none') {
    return {
      pattern,
      baseChips: 0,
      baseMult: 1,
      finalChips: 0,
      finalMult: 1,
      finalScore: 0,
      intensityTier: 1,
      steps: [],
      triggeredCardIds: [],
      isLastHand,
      unselectedCount,
    };
  }

  let chips = Math.max(0, pattern.baseChips);
  let mult = Math.max(0.1, round2(pattern.baseMult));

  const steps = [];
  const triggeredCardIds = [];

  // Step 0：牌型基础分
  const baseIntensity = pattern.isZhuangyuan
    ? 4
    : pattern.baseChips >= 38
      ? 3
      : pattern.baseChips >= 16
        ? 2
        : 1;

  steps.push({
    sourceType: 'pattern',
    sourceId: pattern.id,
    sourceName: pattern.name,
    kind: pattern.isZhuangyuan ? 'zhuangyuan' : 'pattern',
    badgeText: `+${chips} 分`,
    chipsDelta: chips,
    multDelta: 0,
    chipsAfter: chips,
    multAfter: mult,
    intensity: baseIntensity,
  });

  // 按双乘区管线阶段稳定排序（同阶段内保持手牌从左到右的顺序）
  const resolvedCards = resolveCardEntries(cards);
  const totalCardCount = resolvedCards.length;
  const otherCardCount = Math.max(0, totalCardCount - 1);
  let debuffCardCount = 0;
  for (let i = 0; i < resolvedCards.length; i += 1) {
    if (resolvedCards[i].card.kind === 'debuff') debuffCardCount += 1;
  }
  const otherDebuffCount = Math.max(0, debuffCardCount - 1);

  const orderedEntries = resolvedCards.slice();
  selectedClean.forEach((_, index) => {
    const id = selectedDieTypes[index];
    if (id !== 'gilded_die' && id !== 'frost_die' && id !== 'echo_die') return;
    orderedEntries.push({
      card: {
        id,
        name: SPECIAL_DICE[id].name,
        kind: 'buff',
        pipelinePhase: id === 'frost_die' ? 4 : 2,
      },
      dieIndex: index,
      originalIndex: (cards?.length || 0) + index,
    });
  });
  orderedEntries.sort((a, b) => {
    const phaseDiff = a.card.pipelinePhase - b.card.pipelinePhase;
    return phaseDiff !== 0 ? phaseDiff : a.originalIndex - b.originalIndex;
  });

  const allCounts = tallyDice(allClean).counts;
  const unselectedCounts = [0, 0, 0, 0, 0, 0, 0];
  for (let pip = 1; pip <= 6; pip += 1) {
    unselectedCounts[pip] = Math.max(0, allCounts[pip] - pattern.counts[pip]);
  }

  const c1 = pattern.counts[1];
  const c4 = pattern.counts[4];
  const c6 = pattern.counts[6];
  const sum = pattern.sum;
  const pairs = pattern.counts.reduce((n, count) => n + Math.floor(count / 2), 0);
  const distinctSelectedCount = pattern.counts.filter(Boolean).length;
  const pairKindCount = pattern.counts.filter(cnt => cnt >= 2).length;
  const oddSelectedCount = pattern.counts[1] + pattern.counts[3] + pattern.counts[5];

  const triggeredBuffIndices = new Set();
  const triggeredBuffEntries = [];

  const evaluateCardEffect = (entry, curChips, curMult, { mutateUnselected = false } = {}) => {
    const { card, originalIndex, dieIndex } = entry;
    let nextChips = curChips;
    let nextMult = curMult;
    let triggered = false;
    let badgeText = '';
    let stepIntensity = 2;

    const addChips = (amount, customIntensity = null) => {
      if (!amount) return;
      nextChips = Math.max(0, nextChips + amount);
      triggered = true;
      badgeText = `${amount > 0 ? '+' : ''}${amount} 分`;
      stepIntensity = customIntensity ?? (Math.abs(amount) >= 30 ? 3 : 2);
    };
    const addMult = (amount, customIntensity = null) => {
      if (!amount) return;
      nextMult = round2(nextMult + amount);
      triggered = true;
      badgeText = `+${amount} 倍`;
      stepIntensity = customIntensity ?? (amount >= 1 ? 3 : 2);
    };
    const scaleMult = (factor, customIntensity = null) => {
      nextMult = Math.max(0.1, round2(nextMult * factor));
      triggered = true;
      badgeText = `×${factor} 倍`;
      stepIntensity = customIntensity ?? (factor >= 2 ? 4 : factor < 0.65 ? 3 : 2);
    };

    switch (card.id) {
      case 'gilded_die':
        addChips(selectedClean[dieIndex] * SPECIAL_DICE.gilded_die.chipsPerPip);
        break;
      case 'frost_die':
        addMult(SPECIAL_DICE.frost_die.mult, 3);
        break;
      case 'echo_die': {
        const pip = selectedClean[dieIndex];
        let bonus = SPECIAL_DICE.echo_die.baseChips;
        let paired = false;
        if (unselectedCounts[pip] > 0) {
          if (mutateUnselected) unselectedCounts[pip] -= 1;
          bonus += SPECIAL_DICE.echo_die.pairBonus;
          paired = true;
        }
        addChips(bonus, paired ? 3 : 2);
        break;
      }

      // --- 增益塔罗 ---
      case 'blood_eye': {
        if (c4 > 0) addChips(c4 * 13, c4 >= 3 ? 4 : c4 >= 2 ? 3 : 2);
        break;
      }
      case 'skeleton_lift': {
        const bonusMult = HIGH_HAND_IDS.has(pattern.id) ? 1 : 0.4;
        addMult(bonusMult, bonusMult >= 1 ? 3 : 2);
        break;
      }
      case 'twin_dice': {
        if (c1 > 0) scaleMult(1.55, 3);
        break;
      }
      case 'crimson_crown': {
        if (pattern.isZhuangyuan) scaleMult(2.5, 5);
        break;
      }
      case 'hourglass': {
        if (safeHandRerollsUsed === 0) addChips(14, 2);
        break;
      }
      case 'scales': {
        if (unselectedCount > 0) addChips(unselectedCount * 7, unselectedCount >= 3 ? 3 : 2);
        break;
      }
      case 'six_star': {
        if (c6 > 0) addChips(c6 * 16, c6 >= 3 ? 4 : c6 >= 2 ? 3 : 2);
        break;
      }
      case 'bone_prism': {
        if (BONE_PRISM_IDS.has(pattern.id)) scaleMult(2.25, 4);
        break;
      }
      case 'lucky_skull': {
        const tiers = Math.floor(sum / 15);
        if (tiers > 0) addChips(tiers * 20, tiers >= 2 ? 4 : 3);
        break;
      }
      case 'last_flame': {
        if (isLastHand) scaleMult(2.3, 4);
        break;
      }
      case 'bone_pairs': {
        if (pairs > 0) addChips(pairs * 12);
        break;
      }
      case 'first_light': {
        if (safeHandIndex === 0) addChips(48, 3);
        break;
      }
      case 'seven_bond': {
        const c = pattern.counts;
        const bondPairs = Math.min(2, Math.min(c[1], c[6]) + Math.min(c[2], c[5]) + Math.min(c[3], c[4]));
        if (bondPairs > 0) addMult(round2(bondPairs * 0.75), bondPairs >= 2 ? 4 : 3);
        break;
      }
      case 'echo_bell': {
        if (safeHandRerollsUsed > 0) addMult(1, 3);
        break;
      }
      case 'lone_star': {
        if (selectedClean.length <= 2) scaleMult(3, 4);
        break;
      }
      case 'rose_window': {
        if (selectedClean.length >= 4 && distinctSelectedCount === selectedClean.length) {
          scaleMult(3.2, 5);
        }
        break;
      }
      case 'step_ladder': {
        const climbed = safeHandIndex > 0 && safePrevRank > 0 && pattern.rank > safePrevRank;
        addChips(climbed ? 34 : 10, climbed ? 3 : 2);
        break;
      }
      case 'covenant_tally': {
        const bonus = 12 + Math.min(30, otherCardCount * 5);
        addChips(bonus, bonus >= 30 ? 3 : 2);
        break;
      }
      case 'scarlet_tide': {
        const priorBuffs = triggeredBuffIndices.has(originalIndex)
          ? Math.max(0, triggeredBuffIndices.size - 1)
          : triggeredBuffIndices.size;
        const bonusMult = round2(0.4 + priorBuffs * 0.3);
        addMult(bonusMult, bonusMult >= 1.3 ? 4 : bonusMult >= 0.7 ? 3 : 2);
        break;
      }
      case 'pain_furnace': {
        const factor = round2(1.35 + Math.min(4, debuffCardCount) * 0.25);
        scaleMult(factor, factor >= 2 ? 4 : 3);
        break;
      }
      case 'astral_resonance': {
        const groups = Math.min(3, pairKindCount);
        if (groups > 0) {
          const factor = round2(Math.pow(1.4, groups));
          scaleMult(factor, groups >= 3 ? 5 : groups === 2 ? 4 : 3);
        }
        break;
      }
      case 'mirror_chime': {
        scaleMult(1.65, 3);
        break;
      }

      // --- 厄咒塔罗 ---
      case 'thorn_bind': {
        if (allCounts[1] > 0) scaleMult(0.84, 2);
        break;
      }
      case 'blind_eye': {
        if (c4 === 0) {
          const floor = curChips >= 2 ? 2 : curChips;
          nextChips = Math.max(floor, nextChips - 24);
          triggered = true;
          badgeText = '-24 分';
          stepIntensity = 3;
        }
        break;
      }
      case 'lead_weight': {
        addChips(-4, 1);
        break;
      }
      case 'rust_chip': {
        if (nextChips > 0) {
          nextChips = Math.max(1, Math.round(nextChips * 0.72));
          triggered = true;
          badgeText = '×0.72 分';
          stepIntensity = 2;
        }
        break;
      }
      case 'cracked_die': {
        if (allCounts[6] > 0) addChips(-allCounts[6] * 7, allCounts[6] >= 2 ? 3 : 2);
        break;
      }
      case 'greed_tax': {
        if (safeRerollsUsed > 0) addChips(-safeRerollsUsed * 5, safeRerollsUsed >= 2 ? 3 : 2);
        break;
      }
      case 'hollow_chain': {
        if (selectedClean.length > 3) scaleMult(0.74, 2);
        break;
      }
      case 'ash_curse': {
        scaleMult(0.72, 3);
        break;
      }
      case 'dying_wick': {
        if (isLastHand) addChips(-24, 3);
        break;
      }
      case 'empty_seat': {
        const missing = 6 - distinctSelectedCount;
        if (missing > 0) addChips(-missing * 3, missing >= 4 ? 2 : 1);
        break;
      }
      case 'silent_bell': {
        if (!safeHandRerollsUsed) addChips(-16, 2);
        break;
      }
      case 'red_thorn': {
        if (c4 > 0) scaleMult(0.75, 2);
        break;
      }
      case 'twin_shadow': {
        if (pairs > 0) addChips(-pairs * 14, pairs >= 2 ? 3 : 2);
        break;
      }
      case 'broken_crown': {
        if (HIGH_HAND_IDS.has(pattern.id)) scaleMult(0.58, 3);
        break;
      }
      case 'heavy_toll': {
        if (sum >= 14) scaleMult(0.55, 3);
        break;
      }
      case 'eclipse': {
        if (safeHandIndex % 2 === 0) scaleMult(0.5, 3);
        break;
      }
      case 'cold_streak': {
        if (safeHandIndex > 0 && safePrevRank > 0 && pattern.rank <= safePrevRank) {
          scaleMult(0.6, 3);
        }
        break;
      }
      case 'odd_tax': {
        if (oddSelectedCount > 0) addChips(-oddSelectedCount * 8, oddSelectedCount >= 3 ? 3 : 2);
        break;
      }
      case 'reroll_curse': {
        if (safeHandRerollsUsed > 0) {
          scaleMult(round2(Math.pow(0.84, safeHandRerollsUsed)), safeHandRerollsUsed >= 2 ? 3 : 2);
        }
        break;
      }
      case 'low_scorn': {
        if (pattern.rank < PATTERNS_BY_ID.sanhong.rank) scaleMult(0.55, 3);
        break;
      }
      case 'curse_resonator': {
        const factor = Math.max(0.5, round2(0.74 * Math.pow(0.88, Math.min(3, otherDebuffCount))));
        scaleMult(factor, factor <= 0.6 ? 4 : 3);
        break;
      }
      case 'crimson_void': {
        if (c4 > 0 && c6 > 0) scaleMult(0.48, 4);
        else if (c4 > 0 || c6 > 0) scaleMult(0.64, 3);
        break;
      }
      default:
        break;
    }

    return { nextChips, nextMult, triggered, badgeText, stepIntensity };
  };

  const executeEntry = (entry, { isMirrorCopy = false, mirrorOwner = null, repeatPass = 0 } = {}) => {
    const { card, originalIndex, dieIndex } = entry;

    // 镜影重鸣：在当前 (chips, mult) 下挑出再触发收益最高的已触发增益牌，保证永不选弱牌
    if (!isMirrorCopy && card.id === 'mirror_chime' && triggeredBuffEntries.length > 0) {
      let bestTarget = null;
      let bestGain = -Infinity;
      const curTotal = chips * mult;
      for (let k = 0; k < triggeredBuffEntries.length; k += 1) {
        const cand = triggeredBuffEntries[k];
        const probe = evaluateCardEffect(cand, chips, mult, { mutateUnselected: false });
        if (!probe.triggered) continue;
        const gain = probe.nextChips * probe.nextMult - curTotal;
        const better =
          !bestTarget ||
          gain > bestGain + 1e-6 ||
          (Math.abs(gain - bestGain) <= 1e-6 &&
            cand.card.pipelinePhase > bestTarget.card.pipelinePhase);
        if (better) {
          bestGain = gain;
          bestTarget = cand;
        }
      }
      if (bestTarget) {
        return executeEntry(bestTarget, {
          isMirrorCopy: true,
          mirrorOwner: entry,
          repeatPass,
        });
      }
    }

    const prevChips = chips;
    const prevMult = mult;
    const outcome = evaluateCardEffect(entry, chips, mult, { mutateUnselected: true });
    chips = outcome.nextChips;
    mult = outcome.nextMult;

    if (outcome.triggered) {
      const creditEntry = isMirrorCopy && mirrorOwner ? mirrorOwner : entry;
      const creditCard = creditEntry.card;
      const isDie = !isMirrorCopy && dieIndex !== undefined;

      if (!isDie && repeatPass === 0) {
        triggeredCardIds.push(creditCard.id);
      }

      if (
        !isDie &&
        !isMirrorCopy &&
        creditCard.kind === 'buff' &&
        creditCard.id !== 'mirror_chime' &&
        !triggeredBuffIndices.has(originalIndex)
      ) {
        triggeredBuffIndices.add(originalIndex);
        triggeredBuffEntries.push(entry);
      }

      const displayName = isMirrorCopy
        ? `${creditCard.name} · 复现「${card.name}」`
        : repeatPass > 0
          ? `${creditCard.name} · 双响`
          : creditCard.name;

      steps.push({
        sourceType: isDie ? 'die' : 'card',
        sourceId: creditCard.id,
        ...(isDie ? { dieIndex } : { cardIndex: creditEntry.originalIndex }),
        motif: creditCard.motif,
        sourceName: displayName,
        kind: creditCard.kind,
        badgeText: outcome.badgeText,
        chipsDelta: chips - prevChips,
        multDelta: round2(mult - prevMult),
        chipsAfter: chips,
        multAfter: mult,
        intensity: isMirrorCopy || repeatPass > 0 ? Math.min(5, outcome.stepIntensity + 1) : outcome.stepIntensity,
        ...(repeatPass > 0 ? { retrigger: true } : {}),
        ...(isMirrorCopy ? { mirroredId: card.id } : {}),
      });
    }
    return outcome.triggered;
  };

  for (let i = 0; i < orderedEntries.length; i += 1) {
    const entry = orderedEntries[i];
    const repeats = doubleBuffs && entry.dieIndex === undefined && entry.card.kind === 'buff' ? 2 : 1;
    for (let pass = 0; pass < repeats; pass += 1) {
      executeEntry(entry, { repeatPass: pass });
    }
  }

  const rawFinal = chips * mult;
  const finalScore = Number.isFinite(rawFinal)
    ? Math.max(0, Math.round(rawFinal))
    : 0;
  const intensityTier = computeIntensityTier(finalScore);

  return {
    pattern,
    baseChips: pattern.baseChips,
    baseMult: pattern.baseMult,
    finalChips: chips,
    finalMult: mult,
    finalScore,
    intensityTier,
    steps,
    triggeredCardIds,
    isLastHand,
    unselectedCount,
  };
}

// ============================================================================
// 八、对手 AI 决策引擎（planOpponentTurn）
// 兼顾理性强度与极高可读性（第 1 轮天然充当“无说教沉浸式教程”）
// ============================================================================

export function planOpponentTurn({
  diceValues = [],
  cards = [],
  canReroll = false,
  ante = 1,
  round = 1,
  handIndex = 0,
  prevPatternRank = 0,
} = {}) {
  const validItems = [];
  if (Array.isArray(diceValues)) {
    for (let i = 0; i < diceValues.length; i += 1) {
      const v = toFiniteInt(diceValues[i], 0);
      if (v >= 1 && v <= 6) validItems.push({ index: i, value: v });
    }
  }

  if (validItems.length === 0) {
    return {
      action: 'score',
      lockIndices: [],
      rerollIndices: [],
      selectedIndices: [],
      selectedValues: [],
      expectedPattern: evaluateSelection([]),
      expectedScore: 0,
      reason: 'empty_dice',
      thoughtLine: '盅中无骨，此手暂歇。',
    };
  }

  const cleanValues = validItems.map((it) => it.value);
  const safeHandIndex = clamp(toFiniteInt(handIndex, 0), 0, 1);
  const cardEntries = resolveCardEntries(cards);
  const cardIdSet = new Set(cardEntries.map((e) => e.card.id));

  // 计算如果现在直接结算的最佳打法
  const bestNow = findBestSubset(diceValues, {
    cards,
    handIndex: safeHandIndex,
    totalHands: 2,
    rerollsUsed: canReroll ? 0 : 1,
    handRerollsUsed: canReroll ? 0 : 1,
    prevPatternRank,
    isOpponent: true,
  });

  const fullEval = evaluateSelection(cleanValues);
  const { counts } = fullEval;
  const c4 = counts[4];

  const makeScoreDecision = (reason, thoughtLine) => ({
    action: 'score',
    lockIndices: [],
    rerollIndices: [],
    selectedIndices: bestNow.indices,
    selectedValues: bestNow.values,
    expectedPattern: bestNow.pattern,
    expectedScore: bestNow.estimatedScore,
    reason,
    thoughtLine,
  });

  // 1. 无法重投或骰子过少 → 直接结算
  if (!canReroll || validItems.length < 2) {
    let line = `已成「${bestNow.pattern.name}」，就此落定。`;
    if (bestNow.pattern.isZhuangyuan) {
      line = `「${bestNow.pattern.name}」已现，筹码尽收。`;
    } else if (bestNow.pattern.id === 'candian') {
      line = '散骨聚数，聊作落子。';
    }
    return makeScoreDecision('no_reroll_left', line);
  }

  // 2. 已达成「三红 / 对堂 / 状元」→ 直接结算不重投
  const alreadyStrong =
    fullEval.isZhuangyuan ||
    fullEval.id === 'duitang' ||
    fullEval.id === 'sanhong' ||
    bestNow.pattern.isZhuangyuan ||
    bestNow.pattern.id === 'duitang' ||
    bestNow.pattern.id === 'sanhong';

  if (alreadyStrong) {
    const strongName = bestNow.pattern.name;
    const line = bestNow.pattern.isZhuangyuan
      ? `「${strongName}」天成，何须再掷。`
      : `已见「${strongName}」，收盅落筹。`;
    return makeScoreDecision('already_strong', line);
  }

  // 若持有「逆时沙漏」且不重投已具备高分（如四进 / 骨棱三连），直接锁定吃满 +20 分
  if (
    cardIdSet.has('hourglass') &&
    (bestNow.pattern.id === 'sijin' || bestNow.estimatedScore >= 42)
  ) {
    return makeScoreDecision(
      'keep_hourglass_bonus',
      '沙漏未倾，此分已足，不予重掷。'
    );
  }

  // 若持有「抽血赌税」或「悔手折势」且当前已有「四进」或高分，不冒重投风险
  if (
    (cardIdSet.has('greed_tax') || cardIdSet.has('reroll_curse')) &&
    (bestNow.pattern.id === 'sijin' || bestNow.estimatedScore >= 36)
  ) {
    return makeScoreDecision(
      'avoid_reroll_curse',
      '重掷代价沉重，留此「' + bestNow.pattern.name + '」便罢。'
    );
  }

  // 统计非 4 同点与不同点数数量
  let bestNon4Pip = 0;
  let bestNon4Count = 0;
  let uniqueCount = 0;
  for (let pip = 6; pip >= 1; pip -= 1) {
    if (counts[pip] > 0) uniqueCount += 1;
    if (pip === 4) continue;
    if (counts[pip] > bestNon4Count) {
      bestNon4Count = counts[pip];
      bestNon4Pip = pip;
    }
  }

  const buildRerollDecision = (lockSet, reason, thoughtLine) => {
    const lockIndices = [];
    const rerollIndices = [];
    for (let i = 0; i < validItems.length; i += 1) {
      const idx = validItems[i].index;
      if (lockSet.has(idx)) {
        lockIndices.push(idx);
      } else {
        rerollIndices.push(idx);
      }
    }
    // 防止全部被锁导致空重投
    if (rerollIndices.length === 0) {
      return makeScoreDecision(
        'nothing_to_reroll',
        `全骨皆定，以「${bestNow.pattern.name}」结算。`
      );
    }
    return {
      action: 'reroll',
      lockIndices,
      rerollIndices,
      selectedIndices: bestNow.indices,
      selectedValues: bestNow.values,
      expectedPattern: bestNow.pattern,
      expectedScore: bestNow.estimatedScore,
      reason,
      thoughtLine,
    };
  };

  // 3. 决策分支一：恰有 5 个不同点且仅缺 1 门即可成「对堂 68 分」
  // （若红 4 已有 2 颗，或身怀赤瞳之眷且已有红 4，则优先锁红 4 追多红爆分）
  const prioritizeRedFourOverDuitang = c4 >= 2 || (c4 >= 1 && cardIdSet.has('blood_eye'));
  if (uniqueCount === 5 && !prioritizeRedFourOverDuitang && validItems.length >= 6) {
    const seenPips = new Set();
    const lockSet = new Set();
    for (let i = 0; i < validItems.length; i += 1) {
      const it = validItems[i];
      if (!seenPips.has(it.value)) {
        seenPips.add(it.value);
        lockSet.add(it.index);
      }
    }
    return buildRerollDecision(
      lockSet,
      'chase_duitang',
      '五象已齐，仅缺一门……留五搏对堂。'
    );
  }

  // 4. 决策分支二：优先锁住所有红 4（1~2 颗红 4）追三红/四红（身背赤墨双禁且无赤瞳时避红4）
  const avoidRedFour = cardIdSet.has('crimson_void') && !cardIdSet.has('blood_eye');
  if (c4 >= 1 && !avoidRedFour) {
    const lockSet = new Set();
    for (let i = 0; i < validItems.length; i += 1) {
      if (validItems[i].value === 4) {
        lockSet.add(validItems[i].index);
      }
    }
    const line =
      c4 >= 2
        ? '双红入骨，余骰重掷，叩问三红。'
        : '红四已现，余骨重掷……';
    return buildRerollDecision(lockSet, 'chase_red_four', line);
  }

  // 5. 决策分支三：无红 4，但有 >=3 颗相同非 4 点 → 锁该同点追四进/五子登科
  // （除非该点是 6 且同时受裂面厄骰/赤墨双禁压制且无六道星阵/骨棱增幅）
  const avoidSixTrap =
    bestNon4Pip === 6 &&
    (cardIdSet.has('cracked_die') || cardIdSet.has('crimson_void')) &&
    !cardIdSet.has('six_star') &&
    !cardIdSet.has('bone_prism');

  if (bestNon4Count >= 3 && !avoidSixTrap) {
    const lockSet = new Set();
    for (let i = 0; i < validItems.length; i += 1) {
      if (validItems[i].value === bestNon4Pip) {
        lockSet.add(validItems[i].index);
      }
    }
    const line =
      bestNon4Count >= 4
        ? `四进既成，留骨孤注，欲请五子登科。`
        : `三骨同相（${bestNon4Pip}），锁此一脉，余骰再摇。`;
    return buildRerollDecision(lockSet, 'chase_of_a_kind', line);
  }

  // 6. 决策分支四：无红 4、无三连，但对手持有「六道星阵」且无「裂面厄骰」，且已有 2 颗 6 点
  if (
    cardIdSet.has('six_star') &&
    !cardIdSet.has('cracked_die') &&
    counts[6] >= 2
  ) {
    const lockSet = new Set();
    for (let i = 0; i < validItems.length; i += 1) {
      if (validItems[i].value === 6) lockSet.add(validItems[i].index);
    }
    return buildRerollDecision(
      lockSet,
      'chase_six_synergy',
      '六星微亮，留双六而重掷余骨。'
    );
  }

  // 7. 决策分支五：有 5 个不同点（不含 4，例如 1,2,3,5,6）→ 留 5 搏红 4 成对堂！
  if (uniqueCount === 5 && validItems.length >= 6) {
    const seenPips = new Set();
    const lockSet = new Set();
    for (let i = 0; i < validItems.length; i += 1) {
      const it = validItems[i];
      if (!seenPips.has(it.value)) {
        seenPips.add(it.value);
        lockSet.add(it.index);
      }
    }
    return buildRerollDecision(
      lockSet,
      'chase_duitang_red_four',
      '独缺红四便可成对堂……重掷余骰一搏。'
    );
  }

  // 8. 决策分支六：高 Ante 时若有大对子（5 或 6）且不受失明之眼/裂面厄骰克制，锁对子追三连
  const safeAnte = Math.max(1, toFiniteInt(ante, 1));
  if (
    safeAnte >= 2 &&
    !cardIdSet.has('blind_eye') &&
    bestNon4Count === 2 &&
    bestNon4Pip >= 5 &&
    !(bestNon4Pip === 6 && cardIdSet.has('cracked_die'))
  ) {
    const lockSet = new Set();
    for (let i = 0; i < validItems.length; i += 1) {
      if (validItems[i].value === bestNon4Pip) lockSet.add(validItems[i].index);
    }
    return buildRerollDecision(
      lockSet,
      'chase_high_pair',
      `留此双${bestNon4Pip}，再探余骰。`
    );
  }

  // 9. 默认：满盅全重摇追红 4（首轮教学中极易读懂！）
  const emptyLock = new Set();
  const fullRerollLine = cardIdSet.has('blind_eye')
    ? '失明之厄在身，盘面无红，满盅尽翻！'
    : round === 1 && safeAnte === 1
      ? '盘面无红四，满盅尽翻，再掷一轮。'
      : '盘面无红，满盅尽翻，再问天命。';

  return buildRerollDecision(emptyLock, 'full_reroll', fullRerollLine);
}

// ============================================================================
// 九、大循环进度配置（getRoundConfig）、盲抽牌池（createDraftPool）与暗黑商店（generateShopStock）
// ============================================================================

const FLOOR_TABLE = Object.freeze({
  1: Object.freeze([18, 32, 48]),
  2: Object.freeze([65, 90, 120]),
  3: Object.freeze([160, 210, 275]),
  4: Object.freeze([340, 430, 540]),
});

const ROUND_SUBTITLES = Object.freeze([
  '初试骨盅',
  '暗流翻涌',
  '血月终盘',
]);

function toRomanNumeral(num) {
  const map = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let n = Math.max(1, Math.min(39, num));
  let out = '';
  for (let i = 0; i < map.length; i += 1) {
    while (n >= map[i][0]) {
      out += map[i][1];
      n -= map[i][0];
    }
  }
  return out;
}

function calcOpponentFloor(ante, round) {
  if (FLOOR_TABLE[ante]) {
    return FLOOR_TABLE[ante][round - 1];
  }
  // Ante >= 5：基于 Ante 4 稳健指数递推（每大轮约 ×1.45）
  const baseAtAnte4 = FLOOR_TABLE[4][round - 1];
  const mult = Math.pow(1.45, ante - 4);
  return Math.round((baseAtAnte4 * mult) / 5) * 5;
}

// 平分仍判负。首次严格领先拿基础赏筹，之后每满一倍目标再加一份。
export function roundReward(score, target, baseGold) {
  const won = target > 0 && score > target;
  const multiplier = won ? Math.floor(score / target) : 0;
  const bonusGold = Math.max(0, multiplier - 1) * baseGold;
  return { won, multiplier, bonusGold, rewardGold: multiplier * baseGold };
}

/**
 * 获取指定大轮（ante >= 1）与小回合（round 1..3）的完整规则配置
 * @param {number} ante
 * @param {number} round
 */
export function getRoundConfig(ante = 1, round = 1) {
  const safeAnte = Math.max(1, toFiniteInt(ante, 1));
  const safeRound = clamp(toFiniteInt(round, 1), 1, 3);
  const stageIndex = (safeAnte - 1) * 3 + safeRound;

  const opponentDiceCount = Math.min(9, 5 + safeAnte);
  const opponentFloor = calcOpponentFloor(safeAnte, safeRound);

  // 每桌绿、红牌等量，第三轮起各发三张。
  const draftBuffCount = stageIndex <= 2 ? 2 : 3;
  const draftDebuffCount = draftBuffCount;
  const draftCount = draftBuffCount + draftDebuffCount;
  let shuffleSwaps = 6;
  let swapDurationMs = 340;
  let hasFakeSwap = false;
  let revealDurationMs = 2600;

  if (stageIndex === 1) {
    shuffleSwaps = 6;
    swapDurationMs = 340;
    hasFakeSwap = false;
    revealDurationMs = 2600;
  } else if (stageIndex === 2) {
    shuffleSwaps = 8;
    swapDurationMs = 295;
    hasFakeSwap = false;
    revealDurationMs = 2400;
  } else if (stageIndex === 3) {
    shuffleSwaps = 9;
    swapDurationMs = 265;
    hasFakeSwap = true;
    revealDurationMs = 2200;
  } else if (stageIndex === 4) {
    shuffleSwaps = 10;
    swapDurationMs = 245;
    hasFakeSwap = true;
    revealDurationMs = 2100;
  } else if (stageIndex === 5) {
    shuffleSwaps = 11;
    swapDurationMs = 225;
    hasFakeSwap = true;
    revealDurationMs = 2000;
  } else if (stageIndex === 6) {
    shuffleSwaps = 12;
    swapDurationMs = 210;
    hasFakeSwap = true;
    revealDurationMs = 1900;
  } else {
    shuffleSwaps = Math.min(14, 12 + Math.floor((stageIndex - 5) / 2));
    swapDurationMs = Math.max(165, 205 - (stageIndex - 6) * 8);
    hasFakeSwap = true;
    revealDurationMs = 1800;
  }

  const draft = {
    total: draftCount,
    buffCount: draftBuffCount,
    debuffCount: draftDebuffCount,
    playerPickCount: 1,
    opponentPickCount: 1,
    shuffleSwaps,
    swapDurationMs,
    hasFakeSwap,
    revealDurationMs,
  };

  return {
    ante: safeAnte,
    round: safeRound,
    roundsPerAnte: 3,
    stageIndex,
    isTutorialRound: safeAnte === 1 && safeRound === 1,
    title: `第 ${toRomanNumeral(safeAnte)} 幕 · ${ROUND_SUBTITLES[safeRound - 1]}`,

    // 经济与开局补给
    winRewardGold: 7,
    anteOpeningGiftCount: safeRound === 1 ? (safeAnte === 1 ? 1 : 2) : 0,

    // 玩家资源
    playerDiceCount: 6,
    playerHands: 3,
    playerRerolls: 3,

    // 对手压力参数
    opponentDiceCount,
    opponentHands: 2,
    opponentRerollsPerHand: 1,
    opponentFloor,

    // 盲抽配置（顶层平铺 + 嵌套 draft 双兼容）
    draftCount,
    draftBuffCount,
    draftDebuffCount,
    shuffleSwaps,
    swapDurationMs,
    hasFakeSwap,
    revealDurationMs,
    draft,
  };
}

/**
 * 每一色优先不重复，极小的自选池抽空后会重新洗入。
 * @param {object} [config]
 * @param {() => number} [rng]
 * @param {string[]} [poolIds]
 */
export function createDraftPool(config = null, rng = Math.random, poolIds = null) {
  const resolved = config || getRoundConfig(1, 1);
  const buffCount = Math.max(
    0,
    toFiniteInt(
      resolved.draftBuffCount ?? resolved.draft?.buffCount,
      2
    )
  );
  const debuffCount = Math.max(
    0,
    toFiniteInt(
      resolved.draftDebuffCount ?? resolved.draft?.debuffCount,
      2
    )
  );

  // 第一小局避开强依赖状元或依赖他牌的 crimson_crown / mirror_chime，保证新手首局即获得立竿见影的构筑爽感
  const isFirstTutorial = Boolean(
    resolved.isTutorialRound || (resolved.ante === 1 && resolved.round === 1)
  );
  const { buffs, debuffs } = resolvePool(poolIds);
  const tutorialExcluded = new Set(['crimson_crown', 'mirror_chime']);
  const filteredTutorialBuffs = buffs.filter((c) => !tutorialExcluded.has(c.id));
  const buffSource = isFirstTutorial && filteredTutorialBuffs.length >= buffCount
    ? filteredTutorialBuffs
    : buffs;

  const pickedBuffs = drawDistinct(buffSource, buffCount, rng);
  const pickedDebuffs = drawDistinct(debuffs, debuffCount, rng);

  const combined = shuffleArray([...pickedBuffs, ...pickedDebuffs], rng);

  return combined.map((card, slotIndex) => ({
    ...card,
    slotIndex,
    instanceId: `draft_${resolved.ante ?? 1}_${resolved.round ?? 1}_${slotIndex}_${card.id}`,
    revealed: false,
    owner: null,
  }));
}

function drawDistinct(pool, count, rng = Math.random) {
  if (!Array.isArray(pool) || pool.length === 0 || count <= 0) return [];
  const out = [];
  let bag = shuffleArray(pool, rng);
  while (out.length < count) {
    if (bag.length === 0) bag = shuffleArray(pool, rng);
    out.push(bag.pop());
  }
  return out;
}

function weightedSampleWithoutReplacement(pool, count, weightFn, rng = Math.random) {
  const remaining = pool.slice();
  const picked = [];
  const target = Math.min(count, remaining.length);

  for (let step = 0; step < target; step += 1) {
    let totalWeight = 0;
    const weights = remaining.map((item) => {
      const w = Math.max(0.05, Number(weightFn(item)) || 0.05);
      totalWeight += w;
      return w;
    });

    const r = typeof rng === 'function' ? rng() : Math.random();
    const safeR = Number.isFinite(r) ? clamp(r, 0, 0.9999999) : 0;
    let cursor = safeR * totalWeight;
    let chosenIdx = remaining.length - 1;

    for (let i = 0; i < weights.length; i += 1) {
      cursor -= weights[i];
      if (cursor <= 0) {
        chosenIdx = i;
        break;
      }
    }

    picked.push(remaining[chosenIdx]);
    remaining.splice(chosenIdx, 1);
  }

  return picked;
}

/**
 * 生成 3 货架暗黑商店库存：
 * - cards: 最多 3 张不重复的增益塔罗牌
 * - items: 3 件主动消耗道具
 * - burn: 焚牌删卡服务配置
 * @param {number} ante
 * @param {Array<object|string>} [playerCards]
 * @param {Array<object|string>} [playerItems]
 * @param {() => number} [rng]
 * @param {string[]} [poolIds]
 */
export function generateShopStock(
  ante = 1,
  playerCards = [],
  playerItems = [],
  rng = Math.random,
  poolIds = null
) {
  const safeAnte = Math.max(1, toFiniteInt(ante, 1));
  const ownedCardEntries = resolveCardEntries(playerCards);
  const ownedCardCounts = Object.create(null);
  let ownedDebuffCount = 0;

  for (let i = 0; i < ownedCardEntries.length; i += 1) {
    const c = ownedCardEntries[i].card;
    ownedCardCounts[c.id] = (ownedCardCounts[c.id] || 0) + 1;
    if (c.kind === 'debuff') ownedDebuffCount += 1;
  }

  const ownedItemCounts = Object.create(null);
  if (Array.isArray(playerItems)) {
    for (let i = 0; i < playerItems.length; i += 1) {
      const raw = playerItems[i];
      if (!raw) continue;
      const id = typeof raw === 'string' ? raw : raw.id;
      if (id) ownedItemCounts[id] = (ownedItemCounts[id] || 0) + 1;
    }
  }

  // 货架 1：3 张 Buff 牌（随 Ante 提升 rare 权重，略降已大量持有的重复牌权重）
  const shopCardsRaw = weightedSampleWithoutReplacement(
    resolvePool(poolIds).buffs,
    3,
    (card) => {
      let w =
        card.rarity === 'rare'
          ? 0.55 + Math.min(0.9, (safeAnte - 1) * 0.35)
          : card.rarity === 'uncommon'
            ? 1.0 + Math.min(0.4, (safeAnte - 1) * 0.15)
            : 1.25;
      const copies = ownedCardCounts[card.id] || 0;
      if (copies >= 2) w *= 0.35;
      else if (copies === 1) w *= 0.72;
      return w;
    },
    rng
  );

  const cards = shopCardsRaw.map((card, idx) => ({
    ...card,
    stockId: `shop_card_${safeAnte}_${idx}_${card.id}`,
    purchased: false,
  }));

  // 货架 2：3 件主动道具（根据玩家是否身背 Debuff 与当前幕数智能调整权重）
  const shopItemsRaw = weightedSampleWithoutReplacement(
    ITEMS,
    3,
    (item) => {
      let w = 1.0;
      if (item.id === 'curse_pass') {
        w = ownedDebuffCount > 0 ? 1.85 : 0.3;
      } else if (item.id === 'alchemist_flame') {
        w = ownedDebuffCount > 0 ? 1.85 : 0.35;
      } else if (item.id === 'bell_overdrive') {
        w = safeAnte >= 2 ? 1.2 : 0.45;
      } else if (item.id === 'loaded_six') {
        w = safeAnte >= 2 ? 1.1 : 0.75;
      }
      const held = ownedItemCounts[item.id] || 0;
      if (held >= 2) w *= 0.45;
      return w;
    },
    rng
  );

  const items = shopItemsRaw.map((item, idx) => ({
    ...item,
    stockId: `shop_item_${safeAnte}_${idx}_${item.id}`,
    purchased: false,
  }));

  // 货架 3：焚牌删卡服务（默认 5 筹码，每大轮 +2，封顶 12）
  const burnPrice = Math.min(12, 5 + (safeAnte - 1) * 2);
  const rerollPrice = Math.min(8, 3 + (safeAnte - 1));

  return {
    ante: safeAnte,
    cards,
    items,
    burn: {
      price: burnPrice,
      maxUses: 1,
      usedCount: 0,
      canBurn: ownedCardEntries.length > 0,
      ownedDebuffCount,
      title: '黑焰焚牌',
      description: '将手牌中任意 1 张牌（通常为厄运牌）投入黑焰永久销毁。',
    },
    rerollPrice,
    greeting: pickRandom(NARRATIVE.shopEnter, rng),
  };
}
