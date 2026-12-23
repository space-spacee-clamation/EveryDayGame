const keys = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyW: 'cw', ArrowUp: 'cw', KeyQ: 'ccw',
  KeyS: 'drop', ArrowDown: 'drop', Space: 'drop',
  ShiftLeft: 'slowOn', ShiftRight: 'slowOn',
};
const nativeTarget = 'button, input, textarea, select, a, [contenteditable], [data-no-input]';
const HOLD_MS = 200;

export function bindInput(element, action, isPlaying) {
  const controller = new AbortController();
  const listen = (target, name, fn) => target.addEventListener(name, fn, { signal: controller.signal });
  let gesture = null, holdTimer, repeatTimer, moveKey, shiftKey;

  function release() {
    clearTimeout(holdTimer);
    const previous = gesture;
    gesture = null;
    if (!previous) return;
    if (element.hasPointerCapture(previous.id)) element.releasePointerCapture(previous.id);
    if (previous.mode === 'aim' && !shiftKey) action('slowOff');
  }

  function stopMoving() {
    clearTimeout(repeatTimer);
    moveKey = null;
  }

  function cancel() {
    stopMoving();
    release();
    if (shiftKey) action('slowOff');
    shiftKey = null;
  }

  function beginAim() {
    if (gesture?.mode !== 'tap' || !isPlaying()) return;
    gesture.mode = 'aim';
    gesture.x = gesture.lastX;
    gesture.y = gesture.lastY;
    action('slowOn');
  }

  function down(e) {
    if (!isPlaying() || gesture || !e.isPrimary || e.button !== 0 || e.target.closest(nativeTarget)) return;
    e.preventDefault();
    element.setPointerCapture(e.pointerId);
    const board = element.querySelector('[data-board]') || element;
    gesture = {
      id: e.pointerId, mode: 'tap', start: e.timeStamp,
      x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY,
      dir: 0, cell: Math.max(16, board.getBoundingClientRect().width / 9),
    };
    holdTimer = setTimeout(beginAim, HOLD_MS);
  }

  function track(e) {
    const g = gesture;
    if (e.pointerId !== g?.id) return;
    if (!isPlaying()) return cancel();
    if (g.mode === 'consumed') return;
    if (g.mode === 'tap' && e.timeStamp - g.start >= HOLD_MS) beginAim();
    const dx = (e.clientX - g.x) / g.cell;
    const dy = (e.clientY - g.y) / g.cell;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    if (g.mode === 'tap' && Math.hypot(dx,dy) >= 0.25) {
      clearTimeout(holdTimer);
      g.mode = 'swipe';
    }
    // A normal horizontal drag locks its axis. While aiming the player may
    // turn directly into a downward stroke from the last rotation detent.
    if (g.mode !== 'move' && dy >= 1.1 && dy >= 1.5 * Math.abs(dx)) {
      g.mode = 'consumed';
      action('drop');
      return;
    }
    if (g.mode === 'swipe' && dy <= -0.6 && -dy > Math.abs(dx)) {
      g.mode = 'consumed';
      action('ccw');
      return;
    }
    if (g.mode === 'swipe' && Math.abs(dx) >= 0.45 && Math.abs(dx) >= Math.abs(dy)) {
      g.mode = 'move';
    }
    if (g.mode !== 'move' && g.mode !== 'aim') return;
    const dir = Math.sign(dx);
    if (!dir) return;
    const aiming = g.mode === 'aim';
    let distance = Math.abs(dx);
    let threshold = aiming ? 0.9 : g.dir ? 0.8 : 0.45;
    if (g.dir && g.dir !== dir) threshold += 0.15;
    while (distance >= threshold) {
      g.dir = dir;
      g.x += threshold * g.cell * dir;
      g.y = e.clientY;
      distance -= threshold;
      threshold = aiming ? 0.9 : 0.8;
      if (aiming) action(dir > 0 ? 'cw' : 'ccw');
      else action(dir > 0 ? 'right' : 'left');
    }
  }

  function up(e) {
    track(e); // Some browsers coalesce the final delta into pointerup.
    if (e.pointerId !== gesture?.id) return;
    if (gesture.mode === 'tap') action('cw');
    release();
  }

  function keyDown(e) {
    const name = keys[e.code];
    if (!name || !isPlaying() || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (e.code === 'Space' && e.target.closest?.('button, a')) return;
    e.preventDefault();
    if (e.repeat) return;
    if (name === 'slowOn') shiftKey = e.code;
    if (name === 'left' || name === 'right') {
      stopMoving();
      moveKey = e.code;
      const repeat = () => {
        if (!isPlaying() || moveKey !== e.code) return stopMoving();
        action(name);
        repeatTimer = setTimeout(repeat, 65);
      };
      repeatTimer = setTimeout(repeat, 180);
    }
    action(name);
  }

  function keyUp(e) {
    if (moveKey === e.code) stopMoving();
    if (shiftKey === e.code) {
      shiftKey = null;
      if (gesture?.mode !== 'aim') action('slowOff');
    }
  }

  listen(element, 'pointerdown', down);
  listen(element, 'pointermove', track);
  listen(element, 'pointerup', up);
  for (const event of ['pointercancel', 'lostpointercapture']) {
    listen(element, event, e => { if (e.pointerId === gesture?.id) release(); });
  }
  listen(element, 'contextmenu', e => {
    if (isPlaying() && !e.target.closest(nativeTarget)) e.preventDefault();
  });
  listen(window, 'keydown', keyDown);
  listen(window, 'keyup', keyUp);
  listen(window, 'blur', cancel);
  listen(document, 'visibilitychange', () => { if (document.hidden) cancel(); });

  function off() {
    cancel();
    controller.abort();
  }
  off.cancel = cancel;
  return off;
}
