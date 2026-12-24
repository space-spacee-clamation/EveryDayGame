const key = 'pulse-fall.audio.v1'
// Keep auto play in menu order. Fixed selections loop in the media element.
export function playlist(choice) {
  return choice === 'auto' ? ['lagoon','groove','prism','orbit'] : [choice]
}

// The old song keeps looping until play() confirms the incoming one is
// actually running. A slow connection must not leave a gap between songs.
export class Music {
  constructor() {
    this.tracks = new Map(Array.from(document.querySelectorAll('audio[data-track]'), el=>[el.id, el]))
    this.choice = 'auto'
    this.levels = {music:75,effects:80}
    try {
      const saved = JSON.parse(localStorage.getItem(key))
      if (this.tracks.has(saved?.choice)) this.choice = saved.choice
      for (const name of Object.keys(this.levels)) {
        const value = saved?.levels?.[name]
        if (Number.isFinite(value)) this.levels[name] = Math.max(0,Math.min(100,value))
      }
    } catch { /* Storage is optional in embedded and file: games. */ }
  }

  save() {
    try { localStorage.setItem(key, JSON.stringify({choice:this.choice,levels:this.levels})) } catch {}
  }

  connect(ctx, destination) {
    this.ctx = ctx
    this.gains = new Map()
    for (const el of this.tracks.values()) {
      const gain = ctx.createGain()
      gain.gain.value = 0
      el.preservesPitch = true
      ctx.createMediaElementSource(el).connect(gain).connect(destination)
      this.gains.set(el,gain)
      el.addEventListener('timeupdate',()=>{
        if (!this.playing || this.current !== el || this.pending || this.songs.length < 2) return
        if (el.duration-el.currentTime < .75 && !this.failed) {
          this.switchTo(this.songs[(this.songs.indexOf(el.id)+1) % this.songs.length])
        }
      })
    }
  }

  play() {
    this.playing = true
    this.failed = false
    this.songs = playlist(this.choice)
    const id = this.songs.includes(this.current?.id) ? this.current.id : this.songs[0]
    this.switchTo(id)
  }

  async switchTo(id) {
    const next = this.tracks.get(id)
    if (this.pending === next) return
    this.pending?.pause()
    this.pending = null
    if (this.current === next && !next.paused) return
    this.pending = next
    if (next !== this.current) {
      next.currentTime = 0
      next.playbackRate = this.current?.playbackRate ?? 1
    }
    try {
      await next.play()
    } catch {
      if (this.pending !== next) return
      this.pending = null
      const fallback = this.current?.id ?? 'groove'
      if (!this.failed && fallback !== id) {
        this.failed = true
        this.switchTo(fallback)
      } else this.failed = true
      return
    }
    if (this.pending !== next) return
    this.pending = null
    const old = this.current
    this.current = next
    const now = this.ctx.currentTime
    for (const [el,gain] of this.gains) {
      gain.gain.cancelScheduledValues(now)
      gain.gain.setTargetAtTime(el===next ? 1 : 0,now,old ? .12 : .035)
    }
    if (old && old !== next) setTimeout(()=>{
      if (old !== this.current && old !== this.pending) old.pause()
    },620)
  }

  pause() {
    this.playing = false
    this.pending = null
    for (const el of this.tracks.values()) el.pause()
  }
}

export function bindMixer(sound) {
  const music = sound.score
  const panel = document.getElementById('mix')
  const buttons = panel.querySelectorAll('[data-song]')
  function sync() {
    for (const btn of buttons) btn.setAttribute('aria-pressed',String(btn.dataset.song===music.choice))
  }
  const preview = () => {
    if (!sound.muted) sound.play()
  }
  document.getElementById('mixButton').onclick = () => {
    sync()
    panel.showModal()
    preview()
  }
  for (const btn of buttons) btn.onclick = () => {
    music.choice = btn.dataset.song
    music.save()
    sync()
    preview()
  }
  for (const slider of panel.querySelectorAll('input')) {
    const name = slider.dataset.level
    const output = slider.nextElementSibling
    slider.value = music.levels[name]
    output.value = slider.value+'%'
    slider.oninput = () => {
      music.levels[name] = slider.valueAsNumber
      output.value = slider.value+'%'
      sound.updateLevels()
    }
    slider.onchange = () => {
      music.save()
      if (name === 'effects') sound.event({type:'rotate'})
    }
  }
  document.getElementById('mixDone').onclick = () => panel.close()
  panel.onclose = () => sound.stop()
  document.addEventListener('visibilitychange',()=>{
    if (!panel.open) return
    if (document.hidden) sound.stop()
    else preview()
  })
}
