import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARDS, ITEMS, POOL_PRESETS, inspectPool, createDraftPool, generateShopStock,
  getRoundConfig, roundReward, scoreHand, getPlayerRoundModifiers,
  planWaxClone, transmuteDebuffToBuff, describeCardLiveNote,
} from '../games/001-skull-dice/assets/js/rules.js';
import {
  RecordsStore, sanitizeRecords, formatPlayTime, formatStageLabel, buildRecordsSummary,
} from '../games/001-skull-dice/assets/js/records-store.js';

test('平分不获胜，赏筹在每个整倍数边界递增', () => {
  for (const [score, expected] of [
    [0, 0], [99, 0], [100, 0], [101, 7], [199, 7], [200, 14], [201, 14],
    [299, 14], [300, 21], [400, 28], [1049, 70],
  ]) {
    const result = roundReward(score, 100, 7);
    assert.equal(result.won, expected > 0);
    assert.equal(result.rewardGold, expected);
    assert.equal(result.bonusGold, Math.max(0, expected - 7));
  }
  assert.equal(roundReward(400, 100, 9).rewardGold, 36);
  assert.equal(roundReward(0, null, 7).rewardGold, 0);
});

test('预设按积分平衡，44 张塔罗与 17 件道具唯一且拒绝非法牌池', () => {
  assert.equal(CARDS.length, 44);
  assert.equal(ITEMS.length, 17);
  assert.equal(POOL_PRESETS.length, 7);
  assert.equal(new Set(CARDS.map(c => c.id)).size, CARDS.length);
  assert.equal(new Set(ITEMS.map(c => c.id)).size, ITEMS.length);
  for (const card of CARDS) {
    assert.equal(Math.sign(card.points), card.kind === 'buff' ? 1 : -1);
  }
  for (const preset of POOL_PRESETS) {
    assert.ok(inspectPool(preset.ids).valid, preset.name);
  }
  const asymmetric = ['first_light', 'blood_eye', 'red_thorn'];
  assert.ok(inspectPool(asymmetric).valid);
  for (const ids of [null, [], ['blood_eye'], ['blood_eye', 'red_thorn'],
    [...asymmetric, 'unknown'], [...asymmetric, 'blood_eye']]) {
    assert.equal(inspectPool(ids).valid, false);
  }
});

test('盲抽始终红绿等量，商店与盲抽都只从指定池取牌', () => {
  for (const ids of [...POOL_PRESETS.map(p => p.ids), ['crimson_crown', 'eclipse']]) {
    for (let stage = 0; stage < 12; stage++) {
      const config = getRoundConfig(Math.floor(stage / 3) + 1, stage % 3 + 1);
      const rng = () => stage / 12;
      const draft = createDraftPool(config, rng, ids);
      assert.equal(draft.length, config.draftCount);
      assert.equal(draft.filter(c => c.kind === 'buff').length, draft.length / 2);
      assert.equal(new Set(draft.map(c => c.instanceId)).size, draft.length);
      const stock = generateShopStock(config.ante, [], [], rng, ids);
      assert.ok(stock.cards.length > 0 && stock.cards.every(c => c.kind === 'buff'));
      assert.ok([...draft, ...stock.cards].every(c => ids.includes(c.id)));
      assert.equal(stock.items.length, 3);
    }
  }
});

test('所有重调与新增条件牌在双方计分时准确触发，未满足条件不触发', () => {
  const straight = [1, 2, 3, 4, 5, 6];
  for (const [id, dice, opts, other, otherOpts] of [
    ['bone_pairs', [2, 2, 2, 2], {}, straight, {}],
    ['first_light', [4], {}, [4], { handIndex: 1 }],
    ['seven_bond', straight, {}, [4, 4], {}],
    ['echo_bell', [4], { handRerollsUsed: 1 }, [4], {}],
    ['lone_star', [4, 4], {}, [4, 4, 4], {}],
    ['rose_window', [1, 2, 3, 5], {}, [1, 2, 3, 4, 4], {}],
    ['astral_resonance', [2, 2, 5, 5], {}, [1, 2, 3, 5], {}],
    ['dying_wick', straight, { handIndex: 2 }, straight, { handIndex: 0 }],
    ['empty_seat', [4, 4], {}, straight, {}],
    ['silent_bell', straight, {}, straight, { handRerollsUsed: 1 }],
    ['red_thorn', [4], {}, [6], {}],
    ['thorn_bind', [4, 4], { allValues: [4, 4, 1] }, [4, 4], { allValues: [4, 4, 5] }],
    ['cracked_die', [4, 4], { allValues: [4, 4, 6] }, [4, 4], { allValues: [4, 4, 5] }],
    ['twin_shadow', [4, 4, 4, 4], {}, straight, {}],
    ['broken_crown', straight, {}, [4], {}],
    ['heavy_toll', [6, 5, 3], {}, [4, 4, 5], {}],
    ['eclipse', straight, { handIndex: 0 }, straight, { handIndex: 1 }],
    ['cold_streak', [4, 4], { handIndex: 1, prevPatternRank: 4 }, [4, 4, 4], { handIndex: 1, prevPatternRank: 4 }],
    ['odd_tax', [1, 3, 5], {}, [2, 4, 6], {}],
    ['reroll_curse', [4], { handRerollsUsed: 2 }, [4], { handRerollsUsed: 0 }],
    ['low_scorn', [4, 4], {}, [4, 4, 4], {}],
    ['crimson_void', [4, 6], {}, [1, 2, 3, 5], {}],
  ]) {
    for (const isOpponent of [false, true]) {
      const base = { isOpponent, selectedValues: dice, ...opts };
      const result = scoreHand({ ...base, cards: [id] });
      const plain = scoreHand(base);
      const sign = Math.sign(CARDS.find(c => c.id === id).points);
      assert.equal(Math.sign(result.finalScore - plain.finalScore), sign, `${id} (opp=${isOpponent})`);
      assert.deepEqual(result.triggeredCardIds, [id], `${id} triggered`);
      assert.deepEqual(
        scoreHand({ isOpponent, selectedValues: other, ...otherOpts, cards: [id] }).triggeredCardIds,
        [],
        `${id} not triggered`
      );
    }
  }
});

test('重调倍率与联动牌精确数值验证：合七封顶、赤潮共振、炼厄铜炉、步步登阶、镜影重鸣与双响神钟', () => {
  // 合七最多计 2 对 (+1.5)，并蒂骨莲 3 对 (1,1 + 1,1 + 6,6 = +36)，回声铜钟 (+1)，余烬孤注 (×2.3)
  const r1 = scoreHand({
    selectedValues: [1, 1, 1, 1, 6, 6, 6, 4, 3], handIndex: 2, handRerollsUsed: 1,
    cards: ['last_flame', 'seven_bond', 'bone_pairs', 'echo_bell', 'hourglass'],
  });
  assert.deepEqual(r1.triggeredCardIds, ['bone_pairs', 'seven_bond', 'echo_bell', 'last_flame']);
  assert.equal(r1.finalChips, r1.baseChips + 36);
  assert.equal(r1.finalMult, Math.round((1 + 1.5 + 1) * 2.3 * 100) / 100);
  assert.equal(getPlayerRoundModifiers(['hourglass', 'lead_weight']).extraRerolls, 0);

  // 步步登阶 + 契约筹码 + 赤潮共振 + 炼厄铜炉 + 厄运蔓延 + 镜影重鸣
  const r2 = scoreHand({
    selectedValues: [4, 4, 4, 4, 2, 2],
    handIndex: 1,
    prevPatternRank: 4, // 二举 < 四红(8)，触发升阶 +34
    cards: ['step_ladder', 'covenant_tally', 'scarlet_tide', 'pain_furnace', 'mirror_chime', 'odd_tax', 'curse_resonator'],
  });
  // step_ladder (+34), covenant_tally (12 + 6*5 = +42 -> capped at +30 extra = +42),
  // scarlet_tide (0.4 + 2*0.3 = +1.0 mult -> 2.0), pain_furnace (2 debuffs -> ×1.85 -> 3.7),
  // mirror_chime copies pain_furnace (×1.85 -> 6.85), curse_resonator (1 other debuff -> ×0.65 -> 4.45)
  assert.equal(r2.finalChips, 88 + 34 + 42);
  assert.equal(r2.finalMult, 4.45);
  assert.ok(r2.steps.some(s => s.sourceId === 'mirror_chime' && s.mirroredId === 'pain_furnace'));

  // 两张镜影重鸣不互相无限递归，各自复现最强非自身增益牌
  const rMirror = scoreHand({
    selectedValues: [4, 4, 4, 4],
    cards: ['crimson_crown', 'mirror_chime', 'mirror_chime'],
  });
  assert.equal(rMirror.finalMult, Math.round(1 * 2.5 * 2.5 * 2.5 * 100) / 100);

  // 裸镜影重鸣回退 ×1.65
  const rSoloMirror = scoreHand({ selectedValues: [4], cards: ['mirror_chime'] });
  assert.equal(rSoloMirror.finalMult, 1.65);

  // 双响神钟：增益牌各触发两次，厄咒不重复触发
  const rDouble = scoreHand({
    selectedValues: [4, 4, 4],
    cards: ['blood_eye', 'red_thorn'],
    doubleBuffs: true,
  });
  // blood_eye twice: +39 +39 = +78 -> chips = 38 + 78 = 116; red_thorn once: ×0.75
  assert.equal(rDouble.finalChips, 38 + 39 + 39);
  assert.equal(rDouble.finalMult, 0.75);
  assert.equal(rDouble.steps.filter(s => s.sourceId === 'blood_eye').length, 2);
  assert.equal(rDouble.steps.filter(s => s.sourceId === 'red_thorn').length, 1);

  // 实时徽章描述器
  assert.equal(describeCardLiveNote('pain_furnace', { cards: ['pain_furnace', 'odd_tax', 'blind_eye'] }).badge, '×1.85');
  assert.equal(describeCardLiveNote('covenant_tally', { cards: ['covenant_tally', 'blood_eye', 'scales'] }).badge, '+22');
});

test('特殊骰（含修复后的回声骨骰）精确计分且不重复配对未选骰', () => {
  const result = scoreHand({
    selectedValues: [6, 4, 1],
    allValues: [6, 4, 1, 5, 2, 3],
    selectedDieTypes: [undefined, 'gilded_die', 'frost_die'],
    cards: ['twin_dice', 'blood_eye'],
  });
  assert.equal(result.finalChips, result.baseChips + 13 + 4 * 8);
  assert.equal(result.finalMult, Math.round((1 + 1.0) * 1.55 * 100) / 100);
  assert.deepEqual(result.steps.filter(s => s.sourceType === 'die').map(s => s.dieIndex), [1, 2]);
  assert.deepEqual(result.triggeredCardIds, ['blood_eye', 'twin_dice']);

  // 两颗同为 4 点的紫骰选中，但桌上只留 1 颗未选 4 点 -> 第一颗 +36，第二颗 +16
  const echoRes = scoreHand({
    selectedValues: [4, 4],
    allValues: [4, 4, 4, 2, 3, 5],
    selectedDieTypes: ['echo_die', 'echo_die'],
  });
  assert.equal(echoRes.finalChips, echoRes.baseChips + 36 + 16);
  assert.deepEqual(
    echoRes.steps.filter(s => s.sourceId === 'echo_die').map(s => s.chipsDelta),
    [36, 16]
  );
  assert.equal(scoreHand({ selectedValues: [6], allValues: [6, 4, 1] }).steps.length, 1);
  assert.equal(scoreHand({ selectedValues: [], selectedDieTypes: ['gilded_die'] }).finalScore, 0);
});

test('拓骨蜡模与淬厄圣火纯函数规则校验', () => {
  assert.deepEqual(planWaxClone([1, 4, 5, 6, 2, 3], [1]), { sourceIndex: 1, face: 4 });
  assert.ok(planWaxClone([1, 4, 5, 6, 2, 3], []).error);
  assert.ok(planWaxClone([1, 4, 5, 6, 2, 3], [0, 1]).error);
  assert.ok(planWaxClone([1, 2, 3, 4, 5, 6, 1, 2, 3], [0]).error);

  const rareDebuff = CARDS.find(c => c.id === 'curse_resonator');
  const transmuted = transmuteDebuffToBuff(rareDebuff, POOL_PRESETS[0].ids, [], () => 0.1);
  assert.equal(transmuted.kind, 'buff');
  assert.equal(transmuted.rarity, 'rare');

  // 非对称小池缺同稀有度时自动回退至池内增益
  const fallbackBuff = transmuteDebuffToBuff(
    CARDS.find(c => c.id === 'red_thorn'),
    ['first_light', 'blood_eye', 'red_thorn'],
    [],
    () => 0
  );
  assert.ok(fallbackBuff && fallbackBuff.kind === 'buff');
});

test('战绩记录系统：统计游玩时间、最大局数、预设记录并与 EDG.save 槽位互通', () => {
  assert.equal(formatPlayTime(0), '0 秒');
  assert.equal(formatPlayTime(45_000), '45 秒');
  assert.equal(formatPlayTime(125_000), '2 分 5 秒');
  assert.equal(formatPlayTime(3_900_000), '1 小时 5 分');
  assert.equal(formatStageLabel(0, 0), '尚未入局');
  assert.equal(formatStageLabel(3, 2), '第 III 幕 · 第 2 局');

  // 注入模拟 window.EDG.save 测试真实存档槽位写入与回读
  const slotBag = new Map();
  const listeners = [];
  globalThis.window = {
    EDG: {
      save: {
        get: (slot, { fallback = null } = {}) => (slotBag.has(slot) ? structuredClone(slotBag.get(slot).data) : fallback),
        set: (slot, data, meta) => { slotBag.set(slot, { data: structuredClone(data), meta }); },
        remove: (slot) => { slotBag.delete(slot); },
        getStatus: () => ({ persistent: true }),
        onChange: (fn) => { listeners.push(fn); },
      },
    },
    addEventListener: () => {},
  };

  try {
    const store = new RecordsStore();
    store.startRun('炼厄反噬', { ante: 1, round: 1 });
    store._lastTickAt = Date.now() - 12_500;
    store.recordHandScore(240, '炼厄反噬');
    store.recordRoundOutcome({ won: true, ante: 1, round: 1, roundScore: 310, runWins: 1, presetName: '炼厄反噬' });
    store.recordRoundOutcome({ won: true, ante: 2, round: 2, roundScore: 680, runWins: 5, presetName: '炼厄反噬' });
    store.recordRoundOutcome({ won: false, ante: 2, round: 3, roundScore: 190, runWins: 5, presetName: '炼厄反噬' });

    const savedEntry = slotBag.get('records');
    assert.ok(savedEntry, 'records slot persisted to EDG.save');
    assert.equal(savedEntry.meta.label, '战绩与预设记录');
    assert.ok(savedEntry.meta.summary.includes('最大连胜 5 局'));
    assert.equal(savedEntry.data.totals.totalRuns, 1);
    assert.equal(savedEntry.data.totals.maxRoundsInRun, 5);
    assert.equal(savedEntry.data.totals.maxAnte, 2);
    assert.equal(savedEntry.data.totals.maxRound, 3);
    assert.equal(savedEntry.data.totals.bestSingleHand, 240);
    assert.ok(savedEntry.data.totals.totalPlayTimeMs >= 12_000);
    assert.equal(savedEntry.data.byPreset['炼厄反噬'].maxRoundsInRun, 5);

    // 重新实例化时自动从 EDG.save 恢复
    const reloaded = new RecordsStore();
    assert.equal(reloaded.data.totals.maxRoundsInRun, 5);
    assert.equal(reloaded.data.byPreset['炼厄反噬'].bestSingleHand, 240);
    assert.ok(buildRecordsSummary(reloaded.data).length <= 80);

    // 清空与损坏数据兜底
    reloaded.reset();
    assert.equal(slotBag.has('records'), false);
    assert.equal(sanitizeRecords({ totals: { totalRuns: -5, maxAnte: 'bad' } }).totals.totalRuns, 0);
  } finally {
    delete globalThis.window;
  }
});
