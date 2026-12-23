import { Game } from './logic.js'
import { bindInput } from './input.js'
import { createRenderer } from './render.js'
import { Sound } from './audio.js'
import { createTutorial } from './tutorial.js'

const el = id => document.getElementById(id)
const host = window.EDG
const audio = new Sound()
const view = createRenderer(el('board'))
const game = new Game(dispatch)
let mode = 'ready', last = performance.now(), best = 0, localMute = false
let tutorial
const controls = bindInput(document.body, name => (tutorial ?? game).action(name),
  () => mode === 'play' || mode === 'tutorial')

host.save.configure({ floatingButton: false })
const readBest = () => {
  const save = host.save.get('default', { schemaVersion:1, fallback:() => ({ best:0 }) })
  best = Number.isSafeInteger(save?.best) ? save.best : 0
}
const saveReady = host.save.ready().then(readBest)
host.save.onChange(readBest)
function saveBest() {
  if (game.state.score <= best) return
  best = game.state.score
  host.save.set('default', { best }, { schemaVersion:1, label:'最高分', summary:'个人最高分 ' + best })
}

// The attract screen is a separate board. It never modifies the upcoming game.
const colors = [null,'#c0ee45','#ff8739','#5cd5ee','#c196ff','#ff657d','#ffd260','#5391ff']
const demo = {
  ...game.state, preview:true,
  grid:Array.from({length:17},(_,i) =>
    [...(['440000000','744000022','774000332','766001133','566601776','553301776'][i-11] || '000000000')].map(n => colors[n])),
  active:{ color:colors[1], cells:[[3,2],[4,2],[5,2]] },
  ghostY:11,
  next:{ color:colors[2], cells:[[0,0],[0,1],[1,1]] }
}
const scoreLabel = n => String(n).padStart(6,'0')
let previousShape
function updateHUD(s) {
  const score = scoreLabel(s.score), lines = String(s.lines).padStart(3,'0')
  if (el('score').textContent !== score) el('score').textContent = score
  if (el('lines').textContent !== lines) el('lines').textContent = lines
  el('slow').classList.toggle('show',s.slow)
  el('warning').classList.toggle('show',s.garbageIn <= 2500)
  if (s.next === previousShape) return
  previousShape = s.next
  const preview = el('preview')
  const { cells, color } = s.next
  const cols = Math.max(...cells.map(([x])=>x))+1, rows = Math.max(...cells.map(([,y])=>y))+1
  const size = Math.min(preview.clientWidth/cols,preview.clientHeight/rows)
  preview.style.gridTemplate = 'repeat('+rows+', '+size+'px) / repeat('+cols+', '+size+'px)'
  preview.replaceChildren(...cells.map(([x,y]) => {
    const tile = document.createElement('i')
    Object.assign(tile.style,{ gridColumn:x+1, gridRow:y+1, backgroundColor:color })
    return tile
  }))
}
const currentBoard = () => mode === 'ready' ? demo : tutorial?.state ?? game.state
new ResizeObserver(() => {
  previousShape = null
  updateHUD(currentBoard())
}).observe(el('preview'))

function effects(event) {
  view.event(event)
  audio.event(event)
}
function dispatch(event) {
  effects(event)
  if (event.type === 'lock') controls.cancel()
  if (event.type === 'over') showResult('over')
  if (event.type === 'clear') {
    const reward = el('reward')
    reward.firstElementChild.textContent = '+' + event.points
    reward.lastElementChild.textContent = event.combo > 1
      ? 'COMBO ×' + event.combo
      : event.rows.length + (event.rows.length === 1 ? ' LINE' : ' LINES')
    reward.getAnimations().forEach(a => a.cancel())
    reward.animate([
      { opacity:0, scale:.7 },
      { opacity:1, scale:1.05, offset:.15 },
      { opacity:1, scale:1, offset:.48 },
      { opacity:0, translate:'0 -35%' }
    ], { duration:740, easing:'ease-out', delay:65 })
  }
}

function setMode(next) {
  document.body.dataset.mode = mode = next
  el('pause').disabled = next !== 'play'
  el('result').hidden = next !== 'pause' && next !== 'over'
  el('tutorial').hidden = next !== 'tutorial'
  if (next !== 'play') el('reward').getAnimations().forEach(a => a.cancel())
  last = performance.now()
}
const tutorialSeen = () => host.save.get('tutorial')?.seen === true
async function start(replay) {
  // Start both audio APIs inside the gesture, before waiting on host storage.
  audio.play()
  await saveReady
  if (mode !== 'ready') return
  if (!replay && tutorialSeen()) return play(true)
  document.activeElement?.blur()
  view.reset()
  tutorial = createTutorial(el('tutorial'), effects)
  setMode('tutorial')
  updateHUD(tutorial.state)
}
function finishTutorial() {
  if (mode !== 'tutorial') return
  if (!tutorialSeen()) {
    host.save.set('tutorial', { seen:true }, { schemaVersion:1, label:'新手引导', summary:'已看过新手引导' })
  }
  play(true)
}
function play(reset) {
  if (reset) {
    controls.cancel()
    tutorial = null
    view.reset()
    game.reset()
  }
  document.activeElement?.blur()
  setMode('play')
  audio.play()
  updateHUD(game.state)
}
function showResult(next) {
  controls.cancel()
  const s = game.state
  const ended = next === 'over'
  const seconds = Math.floor(s.elapsed / 1000)
  setMode(next)
  audio.stop(ended)
  const improved = s.score > best
  saveBest()
  el('caption').textContent = ended ? '本局结束' : '已暂停'
  el('time').textContent = Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0')
  el('finalScore').textContent = scoreLabel(s.score)
  el('finalLines').textContent = s.lines
  el('finalCombo').textContent = '×' + s.bestCombo
  el('record').textContent = (improved && ended ? '新纪录  ' : '个人最高  ') + scoreLabel(best)
  el('resume').textContent = ended ? '再来一局' : '继续游戏'
  el('restart').hidden = ended
}
function refreshMute() {
  const muted = host.muted || localMute
  el('sound').classList.toggle('muted',muted)
  el('sound').setAttribute('aria-label', host.muted ? '主站已静音' : muted ? '开启声音' : '静音')
  el('sound').disabled = host.muted
  audio.mute(muted)
}
host.onMuteChange(refreshMute)
el('sound').onclick = () => {
  localMute = !localMute
  refreshMute()
  el('sound').blur()
}
// A prior captured drag can suppress the synthesized touch click. Accept a
// release over the same button only. Mode guards deduplicate a following click.
const pause = () => { if (mode === 'play') showResult('pause') }
function bindButton(button, action) {
  button.onclick = action
  button.addEventListener('pointerup', e => {
    if (e.pointerType === 'touch' && e.isPrimary &&
        button.contains(document.elementFromPoint(e.clientX,e.clientY))) action()
  })
}
bindButton(el('pause'), pause)
bindButton(el('skip'), finishTutorial)
el('restart').onclick = () => play(true)
el('resume').onclick = () => play(mode === 'over')
el('stage').addEventListener('click',e => {
  if (mode === 'ready') start(el('replay').contains(e.target))
})
window.addEventListener('keydown',e => {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.target.closest?.('button') && ['Space','Enter'].includes(e.code)) return
  if (['KeyP','Escape'].includes(e.code)) {
    if (mode === 'play') showResult('pause')
    else if (mode === 'pause') play(false)
    e.preventDefault()
  } else if (mode === 'ready' && /^(Key[WASDQ]|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Space|Enter)$/.test(e.code)) {
    start()
    e.preventDefault()
    e.stopImmediatePropagation()
  } else if ((mode === 'pause' || mode === 'over') && e.code === 'Enter') {
    play(mode === 'over')
  }
},true)
window.addEventListener('blur',pause)
document.addEventListener('visibilitychange',() => {
  if (document.hidden) pause()
  if (mode === 'tutorial') {
    if (document.hidden) audio.stop()
    else audio.play()
  }
})
function tick(now) {
  const dt = Math.max(0,Math.min(100,now-last))
  last = now
  if (mode === 'play') {
    game.update(dt)
    updateHUD(game.state)
    audio.tick(game.state.speed)
  } else if (mode === 'tutorial' && !document.hidden) {
    if (tutorial.update(dt)) finishTutorial()
    else audio.tick(tutorial.state.speed)
  }
  if (mode === 'play' || mode === 'ready' || mode === 'tutorial') view.draw(currentBoard(), dt)
  requestAnimationFrame(tick)
}
refreshMute()
setMode('ready')
updateHUD(demo)
requestAnimationFrame(tick)
