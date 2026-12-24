import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, SHAPES, riseInterval } from '../games/002-pulse-fall/logic.js';
import { createTutorial } from '../games/002-pulse-fall/tutorial.js';
import { bindInput } from '../games/002-pulse-fall/input.js';

const grey = '#687078';

function round() {
  const events = [];
  const game = new Game(e => events.push(e), () => 0);
  return { game, s: game.state, events };
}

function nearlyFull(s, y) {
  s.grid[y].fill(grey);
  for (const [x] of s.active.cells) s.grid[y][x] = null;
}

test('默认每袋七种四格各一块，形状和颜色可辨', () => {
  const patterns = {
    I: ['####'], O: ['##','##'], T: ['.#.','###'], L: ['..#','###'],
    J: ['#..','###'], S: ['.##','##.'], Z: ['##.','.##'],
  };
  const { game, s } = round();
  const bag = [s.active, s.next, ...Array.from({ length: 5 }, () => game.draw())];
  assert.deepEqual(bag.map(shape => shape.id).sort(), Object.keys(patterns).sort());
  assert.equal(new Set(bag.map(shape => shape.color)).size, 7);
  for (const { id, cells } of bag) {
    const left = Math.min(...cells.map(([x]) => x));
    const expected = patterns[id].flatMap((row, y) =>
      [...row].flatMap((c, x) => c === '#' ? [[left + x, y]] : []));
    assert.deepEqual(cells.slice().sort(), expected.sort());
  }
});

test('三格与五格分别追加，切换即换袋，重开沿用当前选择', () => {
  const game = new Game(undefined, () => 0.68);
  for (const [tri, penta] of [[true,true], [false,true], [true,false], [false,false]]) {
    game.reset({ tri, penta });
    const ids = ['I','O','T','L','J','S','Z'];
    if (tri) ids.push('I3','L3');
    if (penta) ids.push('W5','U5','P5');
    for (let round = 0; round < 2; round++) {
      if (round) game.reset();
      const s = game.state;
      const pieces = [s.active, s.next, ...Array.from({ length: 2 * ids.length - 2 }, () => game.draw())];
      for (let i = 0; i < pieces.length; i += ids.length) {
        const bag = pieces.slice(i, i + ids.length);
        assert.deepEqual(bag.map(shape => shape.id).sort(), ids.slice().sort());
        assert.equal(bag.filter(shape => shape.cells.length === 3).length, tri ? 2 : 0);
        assert.equal(bag.filter(shape => shape.cells.length === 5).length, penta ? 3 : 0);
      }
      game.draw(); // Leave an unfinished bag for the next reset.
    }
  }
});

test('全部形状与预览一致，在空棋盘居中出生，投影与实际落点一致', () => {
  const { game, events } = round();
  game.reset({ tri: true, penta: true });
  const s = game.state;
  for (const shape of SHAPES) {
    assert.equal(s.active.id, shape.id);
    assert.equal(s.active.color, shape.color);
    const width = 1 + Math.max(...shape.cells.map(([x]) => x));
    const left = Math.floor((9 - width) / 2);
    assert.deepEqual(s.active.cells, shape.cells.map(([x,y]) => [x + left,y]));
    const target = s.active.cells.map(([x,y]) => [x, y + s.ghostY]);
    assert.equal(Math.max(...target.map(([,y]) => y)), 16);
    const next = s.next;
    game.action('drop');
    assert.deepEqual(events.at(-1).cells, target);
    assert.equal(s.active.id, next.id);
    for (const row of s.grid) row.fill(null);
    s.ghostY = game.landing(s.active.cells);
  }
});

test('九列十七行，逐格下降，接地后保留调整时间', () => {
  const { game, s, events } = round();
  assert.equal(s.grid.length, 17);
  assert.equal(s.grid[0].length, 9);
  assert.equal(s.ghostY, 16);
  game.update(849);
  assert.equal(s.ghostY, 16);
  game.update(1);
  assert.equal(s.ghostY, 15);
  game.update(15 * 850 + 449);
  assert.equal(s.ghostY, 0);
  assert.equal(events.length, 0);
  game.action('left');
  game.update(449);
  assert.equal(events.length, 1);
  game.update(1);
  assert.equal(events[1].type, 'lock');
  assert.equal(events[1].hard, false);
  assert.equal(s.grid[16][2], '#c0ee45');
});

test('转到墙边再转回，有限修正并保留四向可逆性', () => {
  const { game, s, events } = round();
  game.update(850);
  const start = s.active.cells;
  game.action('cw');
  game.action('ccw');
  assert.deepEqual(s.active.cells, start);
  game.action('cw');
  for (let i = 0; i < 6; i++) game.action('left');
  assert.deepEqual(s.active.cells.map(([x]) => x), [0,0,0,0]);
  game.action('ccw');
  assert.deepEqual(s.active.cells.map(([x]) => x).sort(), [0,1,2,3]);
  assert.equal(events.filter(e => e.type === 'move').length, 4);
});

test('长条在天花板、右墙与地面均可双向旋转，方块原地转动', () => {
  for (const turn of ['cw','ccw']) {
    const { game, s } = round();
    game.action(turn);
    assert.deepEqual(s.active.cells.map(([,y]) => y).sort(), [0,1,2,3]);
    for (let i = 0; i < 4; i++) game.action('right');
    game.action(turn);
    assert.deepEqual(s.active.cells.map(([x]) => x).sort(), [5,6,7,8]);
    game.update(s.ghostY * 850);
    game.action(turn);
    assert.deepEqual(s.active.cells.map(([,y]) => y).sort(), [13,14,15,16]);
    assert.equal(s.ghostY, 0);
    game.action('drop');
    assert.equal(s.active.id, 'O');
    const start = s.active.cells.map(cell => cell.slice());
    game.action(turn);
    assert.deepEqual(s.active.cells, start);
  }
});

test('长条落在堆叠面上可转竖，狭窄竖槽内不能穿墙转横', () => {
  const { game, s } = round();
  s.grid[16].fill(grey, 2, 6);
  s.ghostY = game.landing(s.active.cells);
  game.update(15 * 850);
  game.action('cw');
  assert.deepEqual(s.active.cells.map(([,y]) => y).sort(), [12,13,14,15]);
  const vertical = s.active.cells;
  for (const row of s.grid.slice(12, 16)) row[3] = row[5] = grey;
  game.action('ccw');
  assert.deepEqual(s.active.cells, vertical);
});

test('教学左右移动与两次转向的八种组合都能清空底行', () => {
  for (const move of ['left','right']) {
    for (const first of ['cw','ccw']) {
      for (const second of ['cw','ccw']) {
        const events = [];
        const panel = { dataset: {}, classList: { remove() {}, toggle() {} } };
        const tutorial = createTutorial(panel, event => events.push(event));
        assert.equal(tutorial.state.active.id, 'I');
        for (const action of [move, first, 'slowOn', second, 'drop']) tutorial.action(action);
        assert.equal(panel.dataset.step, 5);
        assert.deepEqual(events.at(-1).rows, [16]);
        assert.ok(tutorial.state.grid.flat().every(cell => cell === null));
        assert.equal(tutorial.update(650), true);
      }
    }
  }
});

test('连续地面平移最多刷新八次锁定延迟', () => {
  const { game, events } = round();
  game.update(16 * 850);
  for (let i = 0; i < 9; i++) {
    game.update(400);
    game.action(i % 2 === 0 ? 'left' : 'right');
  }
  assert.equal(events.filter(e => e.type === 'lock').length, 0);
  game.update(50);
  assert.equal(events.filter(e => e.type === 'lock').length, 1);
});

test('仅靠真实出牌和平移旋转完成一次消行', () => {
  const { game, s } = round();
  const commands = { A: 'left', D: 'right', S: 'drop', E: 'cw' };
  for (const key of 'AASDSEEEEDDDS') game.action(commands[key]);
  assert.equal(s.lines, 1);
  assert.equal(s.score, 100);
  assert.equal(s.grid.flat().filter(Boolean).length, 3);
});

test('放慢时间也延缓灰层，松手缓冲后恢复，下滑则立即锁定并恢复', () => {
  const { game, s, events } = round();
  game.action('slowOn');
  game.update(80);
  assert.ok(Math.abs(0.15 - s.speed) < 1e-6);
  const remaining = s.garbageIn;
  game.update(1000);
  assert.ok(Math.abs(remaining - s.garbageIn - 150) < 1e-6);
  assert.equal(s.ghostY, 16);
  game.action('slowOff');
  assert.equal(s.slow, false);
  game.update(400);
  assert.equal(s.speed, 0.15);
  game.update(300);
  assert.ok(s.speed > 0.15 && s.speed < 1);
  game.update(300);
  assert.equal(s.speed, 1);
  game.update(300);
  assert.equal(s.ghostY, 15);
  game.action('slowOn');
  game.update(200);
  game.action('drop');
  assert.equal(s.speed, 1);
  assert.equal(s.slow, false);
  assert.equal(events.at(-1).type, 'lock');
  assert.equal(events.at(-1).distance, 15);
  assert.equal(events.at(-1).hard, true);
});

test('混合灰行先消除再回落，再补灰层，末段可缓冲移动而非快降', () => {
  const { game, s, events } = round();
  nearlyFull(s, 16);
  s.grid[15][8] = '#ff8739';
  s.garbageIn = 0;
  game.action('drop');
  assert.equal(s.phase, 'clearing');
  assert.equal(s.active, null);
  const clear = events.at(-1);
  assert.deepEqual(clear.rows, [16]);
  assert.ok(clear.grid[16].every(Boolean));
  assert.equal(s.grid[16][8], '#ff8739');
  game.update(250);
  game.action('left');
  game.action('drop');
  game.update(100);
  assert.deepEqual(events.map(e => e.type), ['lock','clear','settle','rise','move']);
  assert.equal(events[2].count, 1);
  assert.equal(s.grid[15][8], '#ff8739');
  assert.equal(s.grid[16].filter(Boolean).length, 7);
  assert.ok(clear.grid[16].every(Boolean));
  assert.equal(s.active.cells[0][0], 2);
});

test('跨多行清除算一次连击，下一块不消除即中断，累计不回退', () => {
  const { game, s } = round();
  game.action('cw');
  for (const row of s.grid.slice(-4)) {
    row.fill(grey);
    row[4] = null;
  }
  game.action('drop');
  assert.equal(s.lines, 4);
  assert.equal(s.combo, 1);
  game.update(350);
  nearlyFull(s, 16);
  game.action('drop');
  assert.equal(s.combo, 2);
  assert.equal(s.lines, 5);
  game.update(350);
  game.action('drop');
  assert.equal(s.combo, 0);
  assert.equal(s.lines, 5);
  assert.equal(s.bestCombo, 2);
});

test('灰行保护和难度上限，溢出终局不重复触发，重开状态干净', () => {
  const { game, s, events } = round();
  assert.deepEqual([0,1,2,3,4,5,6,60].map(n => riseInterval(n * 60000)),
    [60000,30000,25000,20000,16000,12000,12000,12000]);
  game.update(59999);
  assert.equal(s.garbageIn, 1);
  game.update(1);
  assert.equal(events.some(e => e.type === 'rise'), false);
  game.action('drop');
  assert.equal(s.garbageIn, 30000);
  s.garbageIn = 0;
  s.grid[0][8] = grey;
  game.action('drop');
  game.action('drop');
  game.update(10000);
  assert.equal(s.phase, 'over');
  assert.equal(events.filter(e => e.type === 'over').length, 1);
  game.reset();
  assert.equal(game.state.phase, 'playing');
  assert.equal(game.state.elapsed, 0);
  assert.ok(game.state.grid.flat().every(cell => cell === null));
});

test('全屏单指识别、长按切换和键盘焦点取消', t => {
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  const element = Object.assign(new EventTarget(), {
    querySelector: () => null, closest: () => null,
    getBoundingClientRect: () => ({ width: 360 }),
    hasPointerCapture: () => false, setPointerCapture() {},
  });
  let playing = true;
  const actions = [];
  const off = bindInput(element, action => actions.push(action), () => playing);
  t.after(() => {
    off();
    delete globalThis.window;
    delete globalThis.document;
  });
  function pointer(type, clientX, clientY, timeStamp = 0) {
    const e = Object.assign(new Event(type), { pointerId: 1, isPrimary: true, button: 0, clientX, clientY });
    Object.defineProperty(e, 'timeStamp', { value: timeStamp });
    element.dispatchEvent(e);
  }
  pointer('pointerdown', 0, 0);
  pointer('pointerup', 1, 0);
  pointer('pointerdown', 0, 50);
  pointer('pointerup', 1, 0);
  pointer('pointerdown', 0, 0);
  pointer('pointermove', 1, 55);
  pointer('pointerup', 1, 55);
  pointer('pointerdown', 30, 0);
  pointer('pointermove', 71, 0, 230);
  pointer('pointermove', 18, 0, 285);
  pointer('pointerup', 18, 0, 290);
  pointer('pointerdown', 10, 1);
  pointer('pointerup', 66, 1);
  pointer('pointerdown', 0, 0);
  pointer('pointercancel', 0, 0);
  assert.deepEqual(actions, ['cw', 'ccw', 'drop', 'slowOn', 'cw', 'ccw', 'slowOff', 'right', 'right']);
  actions.length = 0;
  const key = code => window.dispatchEvent(Object.assign(new Event('keydown'), { code }));
  key('KeyW');
  assert.deepEqual(actions, [], 'W 不再旋转');
  key('KeyA'); key('KeyD'); key('KeyQ'); key('KeyE'); key('KeyS');
  assert.deepEqual(actions, ['left','right','ccw','cw','drop']);
  actions.length = 0;
  key('ArrowLeft'); key('ArrowRight'); key('ArrowUp'); key('ArrowDown'); key('Space');
  assert.deepEqual(actions, ['left','right','cw','drop','drop']);
  actions.length = 0;
  key('ShiftLeft'); key('KeyQ'); key('KeyE');
  window.dispatchEvent(new Event('blur'));
  playing = false;
  key('ArrowLeft');
  playing = true;
  off();
  key('ArrowRight');
  assert.deepEqual(actions, ['slowOn','ccw','cw','slowOff']);
});

test('投影按实际缺口预告多行，移动后取消，接地时保持，锁定后清除', () => {
  const { game,s,events } = round();
  for (const row of s.grid.slice(-4)) {
    row.fill(grey);
    row[4] = null;
  }
  game.action('cw');
  assert.deepEqual([...s.readyRows].sort(), [13,14,15,16]);
  game.action('left');
  assert.deepEqual(s.readyRows, []);
  game.action('right');
  game.update(850*s.ghostY);
  assert.equal(s.ghostY, 0);
  const projected = [...s.readyRows].sort();
  game.action('drop');
  assert.deepEqual(projected, events.at(-1).rows);
  assert.deepEqual(s.readyRows, []);
});

test('消行尾声允许一转一移，去掉重复输入，拒绝跨块快降', () => {
  const { game,s,events } = round();
  nearlyFull(s, 16);
  game.action('drop');
  game.update(199);
  game.action('right');
  game.update(1);
  for (const input of ['cw','cw','right','left','drop']) game.action(input);
  game.update(150);
  assert.equal(s.active.id, 'O');
  assert.deepEqual(events.map(e=>e.type), ['lock','clear','settle','rotate','move']);
  assert.equal(s.active.cells[0][0],2);
  assert.deepEqual(s.readyRows, []);
});
