const MUSIC = .55
// One mallet strike per clear. Use the nearer recording for each combo tier.
const strikes = [['clear',0],['clear',2],['clear2',1],['clear2',3],['clear2',5],['clear2',8]]

export class Sound {
  constructor() {
    this.track = document.getElementById('groove')
    this.clips = new Map()
    this.voices = new Set()
    this.lastTap = -1
  }

  setup() {
    const c = this.ctx = new AudioContext({ latencyHint:'interactive' })
    this.master = c.createGain()
    this.master.gain.value = this.muted ? 0 : .9
    const compressor = c.createDynamicsCompressor()
    compressor.threshold.value = -6
    compressor.knee.value = 6
    compressor.ratio.value = 5
    this.master.connect(compressor).connect(c.destination)

    // Stream the long loop, keeping only the short, latency-sensitive hits in RAM.
    this.track.preservesPitch = true
    this.music = c.createGain()
    this.music.gain.value = 0
    this.shelf = c.createBiquadFilter()
    this.shelf.type = 'highshelf'
    this.shelf.frequency.value = 2400
    c.createMediaElementSource(this.track).connect(this.shelf).connect(this.music).connect(this.master)
    const clips = document.getElementById('foley').content
    for (const el of clips.querySelectorAll('[data-clip]')) this.load(el)
  }

  async load(el) {
    const key = el.dataset.clip
    try {
      // The same tag holds a relative URL online and a data URI in offline HTML.
      const response = await fetch(el.getAttribute('src'))
      if (!response.ok) throw new Error(response.statusText)
      const clip = await this.ctx.decodeAudioData(await response.arrayBuffer())
      if (!this.clips.has(key)) this.clips.set(key, [])
      this.clips.get(key).push(clip)
    } catch (err) {
      console.warn('落拍音效加载失败',key,err)
    }
  }

  play() {
    if (!window.AudioContext || document.hidden) return
    if (!this.ctx) this.setup()
    if (this.ctx.state !== 'running') this.ctx.resume().catch(()=>{})
    clearTimeout(this.pauseTimer)
    if (this.track.paused) this.track.play().catch(()=>{})
    if (this.active) return
    this.active = true
    this.music.gain.setTargetAtTime(MUSIC,this.ctx.currentTime,.055)
  }

  stop(ended) {
    if (!this.active) return
    this.active = false
    const now = this.ctx.currentTime
    const level = this.music.gain
    level.cancelScheduledValues(now)
    level.setTargetAtTime(0,now,ended ? .065 : .015)
    if (document.hidden) this.track.pause()
    else this.pauseTimer = setTimeout(()=>this.track.pause(),ended ? 320 : 80)
    if (ended) {
      if (!this.muted) this.hit('sand',.5,.71)
      return
    }
    // Also cancel any clear impact still scheduled for the row flash.
    for (const voice of this.voices) {
      voice.level.gain.setTargetAtTime(0,now,.006)
      voice.source.stop(now+.025)
    }
  }

  mute(value) {
    this.muted = value
    if (this.ctx) this.master.gain.setTargetAtTime(value ? 0 : .9,this.ctx.currentTime,.008)
  }

  tick(speed) {
    if (!this.active) return
    const slow = (1-speed)/.85
    // The board snaps back to full speed on a drop. Ease the music back in.
    const rate = this.track.playbackRate
    const target = 1 - slow*.12
    if (rate === target) return
    this.track.playbackRate = Math.min(rate+.012, target)
    this.shelf.gain.setTargetAtTime(-5*slow,this.ctx.currentTime,.055)
  }

  duck(level,seconds) {
    const now = this.ctx.currentTime, gain = this.music.gain
    gain.cancelScheduledValues(now)
    gain.setTargetAtTime(MUSIC*level,now,.018)
    gain.setTargetAtTime(MUSIC,now+seconds,.10)
  }

  hit(name,volume,rate=1,delay=0,tonal=false) {
    const clips = this.clips.get(name)
    if (!clips) return
    const c = this.ctx, source = c.createBufferSource(), level = c.createGain()
    source.buffer = clips[0]
    if (clips.length > 1) clips.push(clips.shift())
    source.playbackRate.value = rate * (tonal ? 1 : .975+Math.random()*.05)
    level.gain.value = volume * (.94+Math.random()*.06)
    source.connect(level).connect(this.master)
    const voice = { source, level }
    this.voices.add(voice)
    source.onended = () => this.voices.delete(voice)
    source.start(c.currentTime+delay)
  }

  event(e) {
    if (!this.active || this.muted) return
    const now = this.ctx.currentTime
    switch (e.type) {
      case 'move':
      case 'rotate': {
        // Coalesced drags can cross several cells in a single frame.
        const gap = now-this.lastTap
        if (gap < .042) return
        this.lastTap = now
        const turn = e.type === 'rotate'
        this.hit(turn ? 'turn' : 'move',(turn ? .36 : .26)*(gap < .11 ? .68 : 1))
        break
      }
      case 'slowOn':
        this.hit('swish',.32)
        break
      case 'lock': {
        const force = Math.min(1,e.distance/12)
        this.hit('land',e.hard ? .56+.24*force : .39,e.hard ? .96 : 1.05)
        // A close wooden click keeps the impact audible on small speakers.
        this.hit('move',e.hard ? .30+.10*force : .14,.96,.012)
        if (e.hard) this.duck(.82,.07)
        navigator.vibrate?.(e.hard ? 22 : 12)
        break
      }
      case 'clear': {
        const n = Math.min(strikes.length,e.combo)
        const [key,steps] = strikes[n-1]
        const extra = Math.min(3,e.rows.length-1)
        this.duck(.56,.22+extra*.04)
        // The beam peaks and chips start to scatter 72–110 ms after lock.
        this.hit(key,(n <= 2 ? .60 : .69)-extra*.01,2**(steps/12),.072,true)
        this.hit('sand',(n >= 3 ? .35 : .21)+extra*.06,n >= 3 ? .95 : 1.16,.044)
        if (n >= 5) this.hit('swish',.21,1.07,.14)
        navigator.vibrate?.([18,65,18+n*4])
        break
      }
      case 'settle':
        if (e.count) this.hit('land',Math.min(.38,.15+e.count*.006),.90)
        break
      case 'rise':
        this.hit('sand',.38,.88)
        this.hit('land',.46,.79,.15)
        break
    }
  }
}
