import test from 'node:test'
import assert from 'node:assert/strict'
import { Sound } from '../games/002-pulse-fall/audio.js'
import { Music, playlist } from '../games/002-pulse-fall/music.js'

test('自动轮播覆盖全部配乐，手动选择保持单曲循环', () => {
  assert.deepEqual(playlist('auto'), ['lagoon','groove','prism','orbit'])
  for (const track of playlist('auto')) assert.deepEqual(playlist(track), [track])
})

test('the mixer restores both volume controls including zero', t => {
  const saved = new Map()
  for (const [name,value] of Object.entries({
    document: { querySelectorAll:()=>[{id:'orbit'}] },
    localStorage: { setItem:(k,v)=>saved.set(k,v), getItem:k=>saved.get(k) }
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{configurable:true,value})
    t.after(()=>{
      if (original) Object.defineProperty(globalThis,name,original)
      else delete globalThis[name]
    })
  }
  const before = new Music()
  before.choice = 'orbit'
  before.levels = { music:0, effects:43 }
  before.save()
  const after = new Music()
  assert.equal(after.choice,before.choice)
  assert.deepEqual(after.levels,before.levels)
})

function cues(event) {
  const hits = []
  const sound = Object.assign(Object.create(Sound.prototype),{
    active:true, ctx:{currentTime:0}, duck(){},
    hit(name,volume,rate,delay,pan) { hits.push({name,volume,rate,delay,pan}) }
  })
  sound.event(event)
  return hits
}

test('快降比自然接地多一次重击，落点控制声像', () => {
  const at = (x,hard) => cues({type:'lock', cells:[[x,16]], hard, distance:12})
  const left = at(0,true), right = at(8,true)
  assert.ok(left.some(hit=>hit.name==='press'))
  assert.ok(!at(0,false).some(hit=>hit.name==='press'))
  assert.ok(left[0].pan<0 && right[0].pan>0)
})

test('连消、跨越十行与多行激活不同强度，单次消行只敲击一次', () => {
  const clear = (combo,lines,rows=[16]) => cues({type:'clear',combo,lines,rows})
  const names = hits=>hits.map(hit=>hit.name)
  assert.ok(!names(clear(1,1)).includes('scatter'))
  assert.ok(names(clear(1,10)).includes('shards'))
  assert.ok(names(clear(1,11,[15,16])).includes('shards'))
  assert.ok(names(clear(2,2)).includes('scatter'))
  assert.ok(names(clear(1,3,[14,15,16])).includes('shards'))
  for(const combo of [1,2,3,4,5,6,99]) {
    const notes=clear(combo,42).filter(h=>h.name==='clear'||h.name==='clear2')
    assert.equal(notes.length,1)
    assert.ok(Number.isFinite(notes[0].rate))
  }
})
