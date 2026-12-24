import { Game, SHAPES } from './logic.js'
import { bindInput } from './input.js'
import { createRenderer } from './render.js'
import { Sound } from './audio.js'
import { bindMixer } from './music.js'
import { createTutorial } from './tutorial.js'
const el = id => document.getElementById(id)
const host = window.EDG
const audio = new Sound()
bindMixer(audio)
const view = createRenderer(el('board'))
const game = new Game(dispatch)
let mode = 'ready', last = performance.now(), best = 0, localMute = false
let tutorial
const controls = bindInput(document.body, name => (tutorial ?? game).action(name),
  () => mode === 'play' || mode === 'tutorial')

host.save.configure({ floatingButton: false })
let pieces
const pieceSummary = ({ tri, penta }) => [tri && '三格', penta && '五格'].filter(Boolean).join('＋') || '标准'
function readSave() {
  const save = host.save.get('default', { schemaVersion:1, fallback:() => ({ best:0 }) })
  best = Number.isSafeInteger(save?.best) ? save.best : 0
  const saved = host.save.get('pieces', { schemaVersion:1 })
  pieces = { tri:saved?.tri === true, penta:saved?.penta === true }
  el('pieceSummary').textContent = pieceSummary(pieces)
}
const saveReady = host.save.ready().then(readSave)
host.save.onChange(readSave)
function saveBest() {
  if (game.state.score <= best) return
  best = game.state.score
  host.save.set('default', { best }, { schemaVersion:1, label:'最高分', summary:'个人最高分 ' + best })
}
// The attract screen is a separate board. It never modifies the upcoming game.
const standard = Object.fromEntries(SHAPES.filter(s => s.cells.length === 4).map(s => [s.id, s]))
const stack = [
  'S........',
  'SS......I',
  'TSJ...OOI',
  'TTJ..LOOI',
  'TJJ..LZZI',
  'IIII.LLZZ'
]
const demo = {
  ...game.state, preview:true,
  grid:Array.from({length:17},(_,i) =>
    [...(stack[i-11] || '.........')].map(id => standard[id]?.color ?? null)),
  active:{ color:standard.T.color, cells:standard.T.cells.map(([x,y]) => [x+3,y+1]) },
  ghostY:11,
  next:standard.L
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
  drawShape(el('preview'), s.next)
}
function drawShape(preview, { cells, color }, tileSize) {
  const cols = Math.max(...cells.map(([x])=>x))+1, rows = Math.max(...cells.map(([,y])=>y))+1
  const size = tileSize ?? Math.min(preview.clientWidth/cols,preview.clientHeight/rows) + 'px'
  preview.style.gridTemplate = 'repeat('+rows+', '+size+') / repeat('+cols+', '+size+')'
  preview.replaceChildren(...cells.map(([x,y]) => {
    const tile = document.createElement('i')
    Object.assign(tile.style,{ gridColumn:x+1, gridRow:y+1, backgroundColor:color })
    return tile
  }))
}
for (const group of document.querySelectorAll('.shapes')) {
  for (const shape of SHAPES.filter(s => s.cells.length === Number(group.dataset.size))) {
    const preview = document.createElement('span')
    drawShape(preview, shape, 'var(--tile)')
    group.append(preview)
  }
}
const settings = el('pieces')
const dialogsOpen = () => settings.open || el('mix').open
// A short landscape board has room for one secondary action below Start.
const shortScreen = matchMedia('(min-aspect-ratio: 4/5) and (max-height: 430px)')
function placeSettings() {
  document.querySelector(shortScreen.matches ? 'aside' : '.menu').append(el('pieceSettings'))
}
shortScreen.addEventListener('change', placeSettings)
placeSettings()
el('pieceSettings').onclick = async () => {
  await saveReady
  if (mode !== 'ready') return
  el('tri').checked = pieces.tri
  el('penta').checked = pieces.penta
  settings.showModal()
}
el('piecesDone').onclick = () => {
  const tri = el('tri').checked, penta = el('penta').checked
  if (tri !== pieces.tri || penta !== pieces.penta) {
    pieces = { tri, penta }
    const summary = pieceSummary(pieces)
    el('pieceSummary').textContent = summary
    host.save.set('pieces', pieces, { schemaVersion:1, label:'方块设置', summary })
  }
  settings.close()
}
const currentBoard = () => mode === 'ready' ? demo : tutorial?.state ?? game.state
new ResizeObserver(() => {
  previousShape = null
  updateHUD(currentBoard())
}).observe(el('preview'))

function effects(event) {
  view.event(event)
  audio.event(event,currentBoard())
}
function dispatch(event) {
  effects(event)
  if (event.type === 'lock') controls.cancel()
  if (event.type === 'over') showResult('over')
  if (event.type === 'clear') {
    const reward = el('reward')
    reward.firstElementChild.textContent = '+' + event.points
    const count = event.rows.length
    const rows = count + (count === 1 ? ' LINE' : ' LINES')
    reward.lastElementChild.textContent = event.combo > 1
      ? (count > 1 ? rows + ' · ' : '') + 'COMBO ×' + event.combo
      : rows
    reward.style.setProperty('--power', Math.min(1,(event.combo-1)/5))
    reward.getAnimations().forEach(a => a.cancel())
    reward.animate([
      { opacity:0, scale:.7 },
      { opacity:1, scale:1.05 + .025*Math.min(5,event.combo-1), offset:.15 },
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
  if (next !== 'play') el('reward').getAnimations().forEach(a=>a.cancel())
  last = performance.now()
}
const tutorialSeen = () => host.save.get('tutorial')?.seen === true
async function start(replay) {
  if (mode !== 'ready' || dialogsOpen()) return
  // Start both audio APIs inside the gesture, before waiting on host storage.
  audio.play()
  await saveReady
  if (mode !== 'ready' || dialogsOpen()) return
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
    game.reset(pieces)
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
// A captured board drag can suppress the next synthetic click. Handle the
// touch release once, before a mode change puts another button under it.
const pause = () => { if (mode === 'play') showResult('pause') }
function bindButton(button, action) {
  button.onclick = action
  button.addEventListener('touchend', e => {
    const touch=e.changedTouches[0]
    if (!touch || e.touches.length || !e.cancelable) return
    e.preventDefault()
    if (!button.disabled && button.contains(document.elementFromPoint(touch.clientX,touch.clientY))) action()
  }, {passive:false})
}
bindButton(el('pause'), pause)
bindButton(el('skip'), finishTutorial)
bindButton(el('restart'), () => {
  if (mode==='pause' || mode==='over') play(true)
})
function resume() {
  if (mode!=='pause' && mode!=='over') return
  play(mode === 'over')
}
bindButton(el('resume'), resume)
bindButton(el('home'), () => {
  if (mode!=='pause' && mode!=='over') return
  view.reset()
  setMode('ready')
  updateHUD(demo)
  el('start').focus()
})
el('stage').addEventListener('click',e => {
  if (mode === 'ready' && !dialogsOpen() && !e.target.closest('#pieceSettings, #result')) {
    start(el('replay').contains(e.target))
  }
})
window.addEventListener('keydown',e => {
  if (dialogsOpen() || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.target.closest?.('button') && ['Space','Enter','ShiftLeft','ShiftRight'].includes(e.code)) return
  if (['KeyP','Escape'].includes(e.code)) {
    if (mode === 'play') showResult('pause')
    else if (mode === 'pause') play(false)
    e.preventDefault()
  } else if (mode === 'ready' && /^(Key[QEADS]|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Space|Enter)$/.test(e.code)) {
    start()
    e.preventDefault()
    e.stopImmediatePropagation()
  } else if ((mode === 'pause' || mode === 'over') && e.code === 'Enter') {
    resume()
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
    audio.tick(game.state)
  } else if (mode === 'tutorial' && !document.hidden) {
    if (tutorial.update(dt)) finishTutorial()
    else audio.tick(tutorial.state)
  }
  if (mode === 'play' || mode === 'ready' || mode === 'tutorial') view.draw(currentBoard(), dt)
  requestAnimationFrame(tick)
}
refreshMute()
setMode('ready')
updateHUD(demo)
requestAnimationFrame(tick)
