const WIDTH = 9, HEIGHT = 17;
const FALL_MS = 850, LOCK_MS = 450, MAX_RESETS = 8, CLEAR_MS = 350;
const SLOW_SPEED = 0.15, SLOW_IN = 80, SLOW_HOLD = 400, SLOW_OUT = 600;

// The first cell is the hinge. Small shapes occur twice per shuffle to
// give a player working in a narrow well frequent ways to repair a gap.
const shapes = [
  { color: '#c0ee45', cells: [[1,0],[0,0],[2,0]] },
  { color: '#ff8739', cells: [[0,1],[0,0],[1,1]] },
  { color: '#5cd5ee', cells: [[1,1],[0,1],[1,0],[2,0]] },
  { color: '#c196ff', cells: [[1,1],[0,1],[1,0],[0,2],[2,0]] },
  { color: '#ff657d', cells: [[1,1],[0,1],[0,0],[2,1],[2,0]] },
  { color: '#ffd260', cells: [[1,0],[0,0],[0,1],[1,1],[2,0]] },
  { color: '#5391ff', cells: [[1,1],[0,1],[0,0],[2,1]] },
];

const emptyRow = () => Array(WIDTH).fill(null);
const shift = (cells, dx, dy) => cells.map(([x, y]) => [x + dx, y + dy]);
const smooth = x => x * x * (3 - 2 * x);

export function riseInterval(gameMs) {
  const intervals = [60000, 30000, 25000, 20000, 16000, 12000];
  return intervals[Math.min(Math.floor(gameMs / 60000), intervals.length - 1)];
}

export class Game {
  constructor(onEvent = () => {}, rng = Math.random) {
    this.emit = onEvent;
    this.rng = rng;
    this.reset();
  }

  reset() {
    this.deck = [];
    this.gameMs = 0;
    this.recovery = SLOW_HOLD + SLOW_OUT;
    this.buffer = null;
    this.state = {
      grid: Array.from({ length: HEIGHT }, emptyRow),
      phase: 'playing', active: null, next: this.draw(), ghostY: 0,
      score: 0, lines: 0, combo: 0, bestCombo: 0, elapsed: 0,
      speed: 1, slow: false, garbageIn: riseInterval(0),
    };
    this.spawn();
  }

  draw() {
    if (!this.deck.length) this.deck = [0, 0, 1, 1, 2, 3, 4, 5, 6];
    const index = Math.floor(this.rng() * this.deck.length);
    return shapes[this.deck.splice(index, 1)[0]];
  }

  fits(cells, dy = 0) {
    return cells.every(([x, y]) => this.state.grid[y + dy]?.[x] === null);
  }

  landing(cells) {
    let d = 0;
    while (this.fits(cells, d + 1)) d++;
    return d;
  }

  spawn() {
    const s = this.state;
    const { cells, color } = s.next;
    const width = 1 + Math.max(...cells.map(([x]) => x));
    const start = shift(cells, Math.floor((WIDTH - width) / 2), 0);
    if (!this.fits(start)) return this.lose();
    s.phase = 'playing';
    s.active = { color, cells: start };
    s.ghostY = this.landing(start);
    s.next = this.draw();
    this.fall = this.contact = this.resets = 0;
    if (this.buffer) {
      this.action(this.buffer);
      this.buffer = null;
    }
  }

  lose() {
    this.state.phase = 'over';
    this.emit({ type: 'over' });
  }

  adjust(cells, type) {
    const s = this.state;
    if (!this.fits(cells)) return false;
    if (!s.ghostY && this.resets < MAX_RESETS) {
      this.contact = 0;
      this.resets++;
    }
    s.active.cells = cells;
    s.ghostY = this.landing(cells);
    this.emit({ type });
    return true;
  }

  turn(sign) {
    const { cells } = this.state.active;
    const [[cx, cy]] = cells;
    const rotated = cells.map(([x,y]) => [cx - sign * (y - cy), cy + sign * (x - cx)]);
    // Keep the hinge when possible, then try nearby legal cells. The
    // visible ceiling needs the same edge handling as the floor.
    const minY = Math.min(...rotated.map(([,y]) => y));
    const dy = Math.max(0, -minY);
    for (const dx of [0, -sign, sign]) {
      if (this.adjust(shift(rotated, dx, dy), 'rotate')) return;
    }
    if (!dy) this.adjust(shift(rotated, 0, -1), 'rotate');
  }

  action(name) {
    const s = this.state;
    if (s.phase === 'clearing' && this.clearAge >= CLEAR_MS - 100 &&
        ['left', 'right', 'cw', 'ccw'].includes(name)) {
      this.buffer = name;
    }
    if (s.phase !== 'playing' || !s.active) return;
    switch (name) {
      case 'left':
      case 'right':
        this.adjust(shift(s.active.cells, name === 'left' ? -1 : 1, 0), 'move');
        break;
      case 'cw': this.turn(1); break;
      case 'ccw': this.turn(-1); break;
      case 'drop': this.lock(true); break;
      case 'slowOn':
        if (s.slow) break;
        s.slow = true;
        this.entrySpeed = s.speed;
        this.holdAge = 0;
        this.emit({ type: name });
        break;
      case 'slowOff':
        if (!s.slow) break;
        s.slow = false;
        this.recovery = 0;
        this.emit({ type: name });
        break;
    }
  }

  lock(hard) {
    const s = this.state;
    const distance = hard ? this.landing(s.active.cells) : 0;
    const { color } = s.active;
    const cells = shift(s.active.cells, 0, distance);
    for (const [x,y] of cells) s.grid[y][x] = color;
    const wasSlow = s.slow;
    s.active = null;
    s.ghostY = 0;
    s.slow = false;
    s.speed = 1;
    this.recovery = SLOW_HOLD + SLOW_OUT;
    if (wasSlow) this.emit({ type: 'slowOff' });
    this.emit({ type: 'lock', cells, color, hard, distance });

    const rows = [];
    s.grid.forEach((row, y) => { if (row.every(Boolean)) rows.push(y); });
    if (!rows.length) {
      s.combo = 0;
      return this.finishTurn();
    }

    s.phase = 'clearing';
    s.lines += rows.length;
    s.combo++;
    s.bestCombo = Math.max(s.combo, s.bestCombo);
    const points = 100 * rows.length ** 2 + 50 * (s.combo - 1);
    s.score += points;
    const grid = s.grid.map(row => row.slice());
    this.clearAge = 0;
    let count = 0;
    const above = s.grid.filter((row, y) => {
      if (rows.includes(y)) return false;
      if (y < rows.at(-1)) count += row.filter(Boolean).length;
      return true;
    });
    this.pendingSettle = { type: 'settle', rows, count };
    s.grid = [...Array.from({ length: rows.length }, emptyRow), ...above];
    this.emit({ type: 'clear', grid, rows, points, combo: s.combo, lines: s.lines });
  }

  finishTurn() {
    const s = this.state;
    if (s.garbageIn <= 0) {
      if (s.grid[0].some(Boolean)) return this.lose();
      const first = Math.floor(this.rng() * WIDTH);
      const holes = [first];
      if (this.rng() < 0.25) {
        holes.push((first + 1 + Math.floor(this.rng() * (WIDTH - 1))) % WIDTH);
      }
      const row = Array(WIDTH).fill('#687078');
      for (const x of holes) row[x] = null;
      s.grid.shift();
      s.grid.push(row);
      s.garbageIn = riseInterval(this.gameMs);
      this.emit({ type: 'rise', holes });
    }
    this.spawn();
  }

  updateSpeed(dt) {
    const s = this.state;
    if (s.slow || this.recovery < SLOW_HOLD) {
      this.holdAge = Math.min(SLOW_IN, this.holdAge + dt);
      s.speed = this.entrySpeed + (SLOW_SPEED - this.entrySpeed) * smooth(this.holdAge / SLOW_IN);
    }
    if (!s.slow && this.recovery < SLOW_HOLD + SLOW_OUT) {
      this.recovery = Math.min(SLOW_HOLD + SLOW_OUT, this.recovery + dt);
      if (this.recovery >= SLOW_HOLD) {
        s.speed = SLOW_SPEED + (1 - SLOW_SPEED) * smooth((this.recovery - SLOW_HOLD) / SLOW_OUT);
      }
    }
  }

  update(dtMs) {
    const s = this.state;
    // Bound the time step so delayed frames cannot skip collisions. Real
    // time drives presentation, scaled time drives all three rule clocks.
    while (dtMs > 0 && s.phase !== 'over') {
      const dt = Math.min(dtMs, 10, s.phase === 'clearing' ? CLEAR_MS - this.clearAge : Infinity);
      dtMs -= dt;
      s.elapsed += dt;
      const speed = s.speed;
      this.updateSpeed(dt);
      const elapsed = dt * (speed + s.speed) / 2;
      this.gameMs += elapsed;
      s.garbageIn = Math.max(0, s.garbageIn - elapsed);
      if (s.phase === 'clearing') {
        this.clearAge += dt;
        if (this.clearAge >= CLEAR_MS) {
          this.emit(this.pendingSettle);
          this.finishTurn();
        }
      } else if (!s.ghostY) {
        this.contact += elapsed;
        if (this.contact >= LOCK_MS) this.lock(false);
      } else {
        this.fall += elapsed;
        if (this.fall >= FALL_MS) {
          this.fall -= FALL_MS;
          s.active.cells = shift(s.active.cells, 0, 1);
          s.ghostY--;
        }
      }
    }
  }
}
