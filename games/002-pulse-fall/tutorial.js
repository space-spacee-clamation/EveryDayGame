import { Game } from './logic.js'

// A straight four-cell piece returns to horizontal after any two quarter
// turns. One move chooses the gap, so either rotation direction works.
export function createTutorial(panel, emit) {
  const practice = new Game(emit, () => 0)
  const s = practice.state
  const row = s.grid.at(-1)
  const grey = '#687078'
  const start = Math.min(...s.active.cells.map(([x]) => x))
  row.fill(grey, 0, start - 1)
  row.fill(grey, start + s.active.cells.length + 1)
  s.active.cells = s.active.cells.map(([x]) => [x, 7])
  practice.projectLanding()
  let step = 1, feedbackMs = 0
  panel.dataset.step = step
  panel.classList.remove('holding')

  function action(name) {
    const turn = name === 'cw' || name === 'ccw'
    if (step === 1 && (name === 'left' || name === 'right')) {
      practice.action(name)
      row.fill(grey)
      for (const [x] of s.active.cells) row[x] = null
      practice.projectLanding()
    } else if (step === 2 && turn) {
      practice.action(name)
    } else if (step === 3 && (name === 'slowOn' || name === 'slowOff')) {
      practice.action(name)
      panel.classList.toggle('holding', s.slow)
      return
    } else if (step === 3 && turn && s.slow) {
      practice.action(name)
      practice.action('slowOff')
      panel.classList.remove('holding')
    } else if (step === 4 && name === 'drop') {
      practice.action(name)
      s.score = s.lines = 0
    } else return
    panel.dataset.step = ++step
  }

  function update(dt) {
    // Keep the piece within reach while reading. Only slow motion and
    // the final clear animation run on the clock.
    if (step < 5) practice.updateSpeed(dt)
    else feedbackMs += dt
    return feedbackMs >= 650
  }
  return { state:s, action, update }
}
