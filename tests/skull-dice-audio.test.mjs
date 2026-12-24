import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AudioEngine, CLIPS } from '../games/001-skull-dice/assets/js/audio.js';
import { CGSceneEngine } from '../games/001-skull-dice/assets/js/cg-engine.js';

const game = new URL('../games/001-skull-dice/', import.meta.url);

test('离线清单收录全部声部，拟音采样不越界、无串音或空片段', () => {
  const page = readFileSync(new URL('index.html', game), 'utf8');
  const registry = JSON.parse(readFileSync(new URL('../registry.json', game)));
  const { files } = registry.games.find(g => g.slug === '001-skull-dice').package;
  const sources = [...page.matchAll(/data-sound="([^"]+)" src="\.\/([^"]+)"/g)];
  assert.deepEqual(sources.map(m => m[1]).sort(), ['cellar', 'foley', 'market', 'wager']);
  for (const [, , path] of sources) {
    assert.equal(files.find(f => f.path === path)?.size, readFileSync(new URL(path, game)).length);
  }

  const wav = readFileSync(new URL('assets/audio/foley.wav', game));
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  const bytesPerMs = wav.readUInt32LE(28) / 1000;
  const start = wav.indexOf('data') + 8;
  const length = wav.readUInt32LE(start - 4);
  let lastEnd = 0;
  for (const [ms, duration] of Object.values(CLIPS).flat().sort(([a], [b]) => a - b)) {
    const from = ms * bytesPerMs;
    const to = (ms + duration) * bytesPerMs;
    assert.ok(from >= lastEnd && to <= length);
    let peak = 0;
    for (let i = from; i < to; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(start + i)));
    assert.ok(peak > 1000 && peak < 32767, 'sample at ' + ms);
    lastEnd = to;
  }
});

test('同帧的微碰撞保持安静，各材质只保留最强一击及其位置', () => {
  const table = Object.create(CGSceneEngine.prototype);
  table._frameImpacts = new Map();
  table._recordImpact(0.08, 'felt', 1);
  assert.equal(table._frameImpacts.size, 0);
  table._recordImpact(0.2, 'felt', 1);
  table._recordImpact(0.9, 'felt', -1);
  table._recordImpact(0.7, 'felt', 0);
  table._recordImpact(0.5, 'dice', 2);
  assert.deepEqual([...table._frameImpacts], [
    ['felt', { strength: 0.9, x: -1 }],
    ['dice', { strength: 0.5, x: 2 }],
  ]);
});

test('群骰散落声每次倾倒只响一次，单骰重掷没有群骰声', () => {
  const engine = new AudioEngine();
  const cues = [];
  engine._play = name => cues.push(name);
  engine._allow = () => true;
  for (const count of [6, 1, 4]) {
    cues.length = 0;
    engine.playPour(0, false, count);
    engine.playDiceImpact(0.8, 'wood');
    assert.ok(!cues.includes('scatter'));
    engine.playDiceImpact(0.8, 'felt');
    engine.playDiceImpact(0.6, 'felt');
    assert.equal(cues.filter(c => c === 'scatter').length, count === 1 ? 0 : 1);
  }
});

test('音量独立且有界，静音不覆盖混音设置，无 AudioContext 时也可切换场景', () => {
  const engine = new AudioEngine();
  engine.setLevel('music', -1);
  engine.setLevel('room', 110);
  engine.setLevel('effects', 60);
  engine.setLevel('effects', NaN);
  engine.setMuted(true);
  engine.playOutcome(false);
  engine.setScene('shop');
  assert.equal(engine.isMuted(), true);
  engine.toggleMute();
  assert.deepEqual(engine.levels, { music: 0, room: 100, effects: 60 });
});
