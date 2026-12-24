import { Music } from './music.js'

const MUSIC = .46
const LINES_PER_STAGE = 10
const position = cells => cells?.length ? (cells.reduce((sum,[x])=>sum+x,0)/cells.length-4)*.12 : 0
// One mallet strike per clear. Use the nearer recording for each combo tier.
const strikes = [['clear',0],['clear',2],['clear2',1],['clear2',3],['clear2',5],['clear2',8]]

export class Sound {
  constructor() {
    this.score = new Music()
    this.clips = new Map()
    this.voices = new Set()
    this.lastTap = {move:-1, rotate:-1}
  }

  setup() {
    const c = this.ctx = new AudioContext({ latencyHint:'interactive' })
    this.master = c.createGain()
    this.master.gain.value = this.muted ? 0 : .9
    const compressor = c.createDynamicsCompressor()
    compressor.threshold.value = -6
    compressor.knee.value = 6
    compressor.ratio.value = 5
    compressor.attack.value = .003
    compressor.release.value = .14
    this.master.connect(compressor).connect(c.destination)

    // Keep user levels separate from the short dips on impact.
    this.effects = c.createGain()
    this.effects.connect(this.master)
    this.musicLevel = c.createGain()
    this.musicLevel.connect(this.master)
    this.updateLevels()
    this.music = c.createGain()
    this.music.gain.value = 0
    // Reveal the bass and brushed upper register of the same recording as
    // the board changes colour. Keep slow motion separate from this mix.
    this.body = c.createBiquadFilter()
    this.body.type = 'lowshelf'
    this.body.frequency.value = 220
    this.body.gain.value = -1.5
    this.air = c.createBiquadFilter()
    this.air.type = 'highshelf'
    this.air.frequency.value = 3900
    this.air.gain.value = -2
    this.shelf = c.createBiquadFilter()
    this.shelf.type = 'highshelf'
    this.shelf.frequency.value = 2400
    this.score.connect(c,this.body)
    this.body.connect(this.air).connect(this.shelf).connect(this.music).connect(this.musicLevel)
    const clips = document.getElementById('foley').content
    for (const el of clips.querySelectorAll('[data-clip]')) this.load(el)
  }

  updateLevels() {
    if (!this.ctx) return
    const { music, effects } = this.score.levels
    this.musicLevel.gain.setTargetAtTime(music/75,this.ctx.currentTime,.015)
    this.effects.gain.setTargetAtTime(effects/80,this.ctx.currentTime,.015)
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
    if (!window.AudioContext || document.hidden || this.unavailable) return
    if (!this.ctx) {
      try { this.setup() } catch (err) {
        this.unavailable = true
        console.warn('落拍音频初始化失败',err)
        return
      }
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(()=>{})
    clearTimeout(this.pauseTimer)
    if (!this.active && this.voices.size) this.cancelHits()
    this.score.play()
    if (this.active) return
    this.active = true
    const now = this.ctx.currentTime, gain = this.music.gain
    gain.cancelScheduledValues(now)
    gain.setTargetAtTime(MUSIC,now,.055)
  }

  stop(ended) {
    if (!this.active) return
    this.active = false
    const now = this.ctx.currentTime
    const level = this.music.gain
    level.cancelScheduledValues(now)
    level.setTargetAtTime(0,now,ended ? .065 : .015)
    if (document.hidden) this.score.pause()
    else this.pauseTimer = setTimeout(()=>this.score.pause(),ended ? 320 : 80)
    this.slow = 0
    this.shelf.gain.setTargetAtTime(0,now,.04)
    if (this.score.current) this.score.current.playbackRate = 1
    if (ended) {
      this.hit('sand',.24,.78)
      this.hit('rest',.38,1,.06)
      return
    }
    this.cancelHits()
  }

  cancelHits() {
    const now = this.ctx.currentTime
    // Also cancel any clear impact still scheduled for the row flash.
    for (const voice of this.voices) {
      voice.level.gain.setTargetAtTime(0,now,.006)
      voice.source.stop(now+.025)
    }
    this.voices.clear()
  }

  mute(value) {
    this.muted = value
    if (!this.master) return
    this.master.gain.setTargetAtTime(value ? 0 : .9,this.ctx.currentTime,.008)
    if (value) this.cancelHits()
  }

  tick({speed,lines=0,garbageIn}) {
    if (!this.active) return
    const warning = garbageIn <= 2500
    if (warning && !this.warning) this.hit('pulse',.24)
    this.warning = warning
    const progress = Math.min(1, lines / (4*LINES_PER_STAGE))
    if (this.progress !== progress) {
      this.progress = progress
      const now = this.ctx.currentTime
      this.body.gain.setTargetAtTime(-1.5 + 4*progress, now, .45)
      this.air.gain.setTargetAtTime(-2 + 3.5*progress, now, .45)
    }
    const slow = (1-speed)/.85
    // The board snaps back to full speed on a drop. Ease the music back in.
    const track = this.score.current
    if (this.slow !== slow) {
      if (slow === 0 && this.slow > 0 && this.slow < .2) this.hit('release',.14)
      this.slow = slow
      this.shelf.gain.setTargetAtTime(-9*slow,this.ctx.currentTime,.055)
    }
    if (track) {
      const rate = Math.min(track.playbackRate+.012, 1 - slow*.12)
      if (Math.abs(track.playbackRate-rate)>.003 || (rate===1 && track.playbackRate!==1)) track.playbackRate = rate
    }
  }

  duck(level,seconds) {
    const now = this.ctx.currentTime, gain = this.music.gain
    gain.cancelScheduledValues(now)
    gain.setTargetAtTime(MUSIC*level,now,.018)
    gain.setTargetAtTime(MUSIC,now+seconds,.10)
  }

  hit(name,volume,rate=1,delay=0,pan=0) {
    const clips = this.clips.get(name)
    if (!clips || this.muted || document.hidden || this.voices.size>=32) return
    const c = this.ctx, source = c.createBufferSource(), level = c.createGain()
    source.buffer = clips[0]
    if (clips.length > 1) clips.push(clips.shift())
    // Audio must not advance the gameplay random sequence.
    source.playbackRate.value = rate
    level.gain.value = volume
    source.connect(level)
    if (Math.abs(pan) > .05 && c.createStereoPanner) {
      const stereo = c.createStereoPanner()
      stereo.pan.value = pan
      level.connect(stereo).connect(this.effects)
    } else level.connect(this.effects)
    const voice = { source, level }
    this.voices.add(voice)
    source.onended = () => this.voices.delete(voice)
    source.start(c.currentTime+delay)
  }

  event(e,state) {
    if (!this.active) return
    if (this.muted) return
    const now = this.ctx.currentTime
    switch (e.type) {
      case 'move':
      case 'rotate': {
        // Coalesced drags can cross several cells in a single frame.
        const gap = now-this.lastTap[e.type]
        if (gap < .042) return
        this.lastTap[e.type] = now
        const turn = e.type === 'rotate'
        const pan = position(state?.active?.cells)
        this.hit(turn ? 'turn' : 'move',(turn ? .31 : .22)*(gap < .11 ? .68 : 1),1,0,pan)
        if (turn) this.hit('hinge',.19,1.17,0,pan)
        else if (gap > .12) this.hit('slide',.14,1,0,pan)
        break
      }
      case 'slowOn':
        this.hit('focus',.21)
        this.hit('swish',.17)
        break
      case 'lock': {
        const force = Math.min(1,e.distance/12)
        const pan = position(e.cells)
        this.hit('land',e.hard ? .41+.14*force : .34,e.hard ? .96 : 1.05,0,pan)
        // Follow the landing with a centred low thump and a localised wood click.
        if (e.hard) this.hit('press',.14+.18*force,1.08,.007)
        this.hit('seat',e.hard ? .29+.11*force : .17,1.22,0,pan)
        if (e.hard) this.duck(.82,.07)
        globalThis.navigator?.vibrate?.(e.hard ? 22 : 12)
        break
      }
      case 'clear': {
        const n = Math.min(strikes.length,e.combo)
        const [key,steps] = strikes[n-1]
        const extra = Math.min(3,e.rows.length-1)
        // Compare the last boundary crossed, even when a multi-clear goes past gold.
        const boundary = Math.min(4, Math.floor(e.lines / LINES_PER_STAGE)) * LINES_PER_STAGE
        const milestone = boundary > 0 && e.lines - e.rows.length < boundary
        this.duck(.60-.035*(n-1),.21+extra*.035+.013*(n-1))
        // The beam peaks and chips start to scatter 72–110 ms after lock.
        this.hit(key,(n <= 2 ? .60 : .69)-extra*.01,2**(steps/12),.072)
        this.hit('sand',(n >= 3 ? .35 : .21)+extra*.06,n >= 3 ? .95 : 1.16,.044)
        // Scatter the ceramic chips after the pitched strike. Even a four-line
        // clear should leave headroom for a sustained chain.
        if (n >= 2 || extra || milestone) {
          this.hit('scatter',.30+.09*(n-1)+.04*extra,.77+.036*n,.112)
        }
        if (n >= 5 || milestone || extra >= 2) this.hit('shards',.28,1.15,.14)
        globalThis.navigator?.vibrate?.([18,65,18+n*4])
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
