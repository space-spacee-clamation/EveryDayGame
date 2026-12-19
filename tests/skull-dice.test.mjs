import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARDS, ITEMS, POOL_PRESETS, inspectPool, createDraftPool, generateShopStock,
  getRoundConfig, roundReward, scoreHand, getPlayerRoundModifiers,
} from '../games/001-skull-dice/assets/js/rules.js';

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

test('预设按积分平衡，拒绝重复、空池、单色和未知牌', () => {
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

test('新增效果在双方计分时按条件触发，未满足条件不触发', () => {
  const straight = [1, 2, 3, 4, 5, 6];
  for (const [id, dice, opts, other, otherOpts] of [
    ['bone_pairs', [2,2,2,2], {}, straight],
    ['first_light', [4], {}, [4], { handIndex: 1 }],
    ['seven_bond', straight, {}, [4,4]],
    ['echo_bell', [4], { handRerollsUsed: 1 }, [4]],
    ['lone_star', [4,4], {}, [4,4,4]],
    ['rose_window', straight, {}, [1,2,3,4,4]],
    ['dying_wick', straight, { handIndex: 2 }, straight],
    ['empty_seat', [4,4], { allValues: [4,4,5] }, [4,4]],
    ['silent_bell', straight, {}, straight, { handRerollsUsed: 1 }],
    ['red_thorn', [4], {}, [6]],
    ['twin_shadow', [4,4,4,4], {}, straight],
    ['broken_crown', straight, {}, [4]],
    ['heavy_toll', straight, {}, [6,6,6,1]],
    ['eclipse', straight, {}, straight, { handIndex: 1 }],
  ]) {
    for (const isOpponent of [false, true]) {
      const base = { isOpponent, selectedValues: dice, ...opts };
      const result = scoreHand({ ...base, cards: [id] });
      const plain = scoreHand(base);
      const sign = Math.sign(CARDS.find(c => c.id === id).points);
      assert.equal(Math.sign(result.finalScore - plain.finalScore), sign, id);
      assert.deepEqual(result.triggeredCardIds, [id]);
      assert.deepEqual(scoreHand({ isOpponent, selectedValues: other, ...otherOpts, cards: [id] }).triggeredCardIds, [], id);
    }
  }
});

test('合七和同点按不重复配对计分，重投与末手效果可叠加', () => {
  const result = scoreHand({
    selectedValues: [1,1,1,1,6,6,6,4,3], handIndex: 2, handRerollsUsed: 1,
    cards: ['last_flame', 'seven_bond', 'bone_pairs', 'echo_bell', 'hourglass'],
  });
  assert.deepEqual(result.triggeredCardIds, ['bone_pairs', 'seven_bond', 'echo_bell', 'last_flame']);
  assert.equal(result.finalChips, result.baseChips + 48);
  assert.equal(result.finalMult, (result.baseMult + 4 + 1.5) * 2);
  assert.equal(getPlayerRoundModifiers(['hourglass', 'lead_weight']).extraRerolls, 0);
});

test('特殊骰跟随选中位置和改点值，在倍率乘算之前计入且不会冒充塔罗', () => {
  const result = scoreHand({
    selectedValues: [6, 4, 1], selectedDieTypes: [undefined, 'gilded_die', 'frost_die'],
    cards: ['twin_dice', 'blood_eye'],
  });
  assert.equal(result.finalChips, result.baseChips + 18 + 4 * 8);
  assert.equal(result.finalMult, (result.baseMult + 1.5) * 1.5);
  assert.deepEqual(result.steps.filter(s => s.sourceType === 'die').map(s => s.dieIndex), [1, 2]);
  assert.deepEqual(result.triggeredCardIds, ['blood_eye', 'twin_dice']);
  assert.equal(scoreHand({ selectedValues: [6], allValues: [6,4,1] }).steps.length, 1);
  assert.equal(scoreHand({ selectedValues: [], selectedDieTypes: ['gilded_die'] }).finalScore, 0);
});
