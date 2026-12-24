import { createPainter } from './paint.js';

const colors = ['#61968c','#38f8a0','#378bff','#ff4939','#ffbc39'];
const LINES_PER_STAGE = 10;
const clamp = x => Math.min(1, Math.max(0, x));
const fade = (age, duration) => 1-clamp(age/duration);
const tau = Math.PI * 2;
const SHADOW = 0, TARGET = 1, LIGHT = 2, RING = 3, TRAIL = 4, BEAM = 5;

// Events persist just long enough for their individual animation envelopes.
// The renderer never writes to the simulation grid, even while rows collapse.
export function createRenderer(container) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText='display:block;width:100%;height:100%;pointer-events:none';
  canvas.setAttribute('aria-hidden','true');
  const paint = createPainter(canvas);
  container.appendChild(canvas);
  let time, now, progress, lock, clear, rise, settle, spin, lastState;
  function reset() {
    time=now=progress=0;
    rise=settle=spin=-10000;
    lock=clear=lastState=null;
  }
  reset();
  function resize() {
    const scale=Math.min(1.75,window.devicePixelRatio || 1);
    const {width,height}=container.getBoundingClientRect();
    if (!width || !height) return;
    const w=Math.round(width*scale), h=Math.round(height*scale);
    if(canvas.width!==w || canvas.height!==h) {
      paint.resize(w,h);
      if(lastState) draw(lastState,0);
    }
  }
  const observer=new ResizeObserver(resize);
  observer.observe(container);
  window.addEventListener('resize',resize);
  resize();

  function event(e) {
    if(e.type==='lock') {
      const cols=new Map();
      for(const [x,y] of e.cells) cols.set(x,Math.min(y,cols.get(x)??17));
      lock={...e,cols,start:now, cx:e.cells.reduce((sum,[x])=>sum+x+.5,0)/e.cells.length,
        floor:Math.max(...e.cells.map(([,y])=>y))+1};
      spin=-10000;
    }
    if(e.type==='clear') {
      const strength=clamp((e.combo-1)/5);
      const chips=Array.from({length:Math.min(48,e.rows.length*12+Math.floor(strength*14))},(_,i)=>{
        const x=Math.random()*9, y=e.rows[i%e.rows.length];
        return {x, y:y+.45, color:i%3===0 ? '#ffec8c' : e.grid[y][Math.floor(x)],
          vx:(x-4.5)*.38+Math.random()-.5, vy:-1.1-Math.random()*3.4,
          scale:.08+.21*Math.random(), turn:Math.random()*8-4};
      });
      clear={...e,strength,chips,start:now,x:lock?.cx??4.5};
    }
    if(e.type==='settle' && e.count!==0) settle=now;
    if(e.type==='rise') rise=now;
    if(e.type==='rotate') spin=now;
  }

  function ambient({front, hue, next, slow, pulse}) {
    for(let i=0; i<8+progress*5; i++) {
      // Most streaks travel down the sides, away from the active block.
      const edge=i%3!==0;
      const inset=.16+(i*1.37)%1.23;
      const x=(edge ? (i%2 ? inset : 9-inset) : (i*3.71+.18)%9)+Math.sin(time*.5+i)*.14;
      const y=(time*(.44+(i%5)*.19)+i*5.43)%17;
      const r=.1+.035*Math.sin(time*2+i*13);
      const h=edge ? r*(1+progress*.95) : r;
      paint.back(LIGHT,x,y,r,h,edge ? (y<front ? next : hue) : '#ffface',edge ? .86 : .52);
    }
    // Keep the new color visible on the rails even behind a tall stack.
    const intensity=clamp((front+.5)*2)*clamp((17.5-front)*2);
    if(intensity>0) {
      for(const x of [0,9]) {
        paint.front(LIGHT,x,front,1.8,1.25,next,(.48+.25*pulse)*intensity);
        paint.front(BEAM,x,front,.64,.078,'#ecfffa',.95*intensity);
        paint.front(TRAIL,x,front-.52,.13,1.04,next,.92*intensity);
      }
      for(let i=0;i<9;i++) {
        const length=.46+1.2*pulse+.27*Math.sin(time*2+i*7);
        paint.back(TRAIL,i+.5,front-length*.5,.052,length,next,(.32+.5*pulse)*intensity);
      }
    }
    if(slow>0) {
      for(const x of [0,9]) paint.back(LIGHT,x,8.5,3,26,'#8beaff',.52*slow);
    }
  }

  function fallTrail(age) {
    if (!lock.distance || age>200) return;
    const intensity=fade(age,200);
    const h=Math.min(lock.distance,8)*intensity;
    for(const [x,y] of lock.cols) {
      paint.back(TRAIL,x+.5,y-h*.5,1,h,lock.color,.75*intensity);
      for(const dx of [.14,.72,.86]) {
        const length=h*(1-dx*.5);
        paint.back(TRAIL,x+dx,y-length*.5,.055,length,'#ffffbf',intensity);
      }
    }
  }
  function impact(age) {
    if(age>220) return;
    const t=age/220, force=lock.hard?1:.55;
    const w=2+5*t, x=lock.cx, y=lock.floor-.075;
    paint.front(RING,x,y,w,w*.32,'#fff1a8',(1-t)*force);
    paint.front(BEAM,x,y,w,.22,lock.color,(1-t)*force);
    for(let i=0;i<10;i++) {
      const dir=i%2 ? 1 : -1;
      const dx=(.5+t*(1+i*.22))*dir;
      paint.front(BEAM,x+dx,y-t*(1+i*.15)+.9*t*t,.3,.082,
        i%3 ? '#ffefad' : lock.color, (1-t)*force,-dir*.55);
    }
  }

  function explosion(age) {
    const {x,rows,chips,strength}=clear;
    const t=clamp((age-72)/290);
    const alpha=clamp(age/82)*(1-t);
    const w=Math.min(1,age/110)*20;
    for(const y of rows) {
      paint.front(LIGHT,x,y+.5,22,4+strength*2,'#ffb20b',alpha);
      paint.front(BEAM,x,y+.5,w,2.6*(1-t),'#ffd222',alpha);
      paint.front(BEAM,x,y+.5,w,1.34*(1-t),'#ffffff',alpha*1.6);
      paint.front(BEAM,x,y+.5,w,.28,'#fffde3',alpha*1.7);
      if(t>0){
        const radius=.6+(4+4*strength)*t;
        paint.front(RING,x,y+.5,radius,radius,'#fff4ac',alpha);
        if(strength>0) paint.front(RING,x,y+.5,radius*1.55,radius*1.55,'#ffdc7d',alpha*strength);
      }
    }
    if(t<=0 || t>=1) return;
    for(const c of chips) {
      const r=c.scale*(1-t*t);
      paint.chip(0,c.x+c.vx*t,c.y+c.vy*t+3*t*t,r,r,c.color,(1-t)*.42,.3+c.turn*t);
    }
  }

  function draw(state,dtMs) {
    lastState=state;
    now+=dtMs;
    time+=dtMs*.001*(state.speed??1);
    const slow=clamp((1-(state.speed??1))/.85);
    const target=Math.min(colors.length-1,(state.lines??0)/LINES_PER_STAGE);
    progress+=(target-progress)*(1-Math.exp(-dtMs/330));
    if(Math.abs(target-progress)<.0005) progress=target;
    const stage=Math.min(colors.length-2,Math.floor(progress));
    // Enter and exit just off the board. The very first line reaches row 1.3.
    const env={time,stage,front:(progress-stage)*18-.5,hue:colors[stage],next:colors[stage+1],
      pulse:clamp((target-progress)*LINES_PER_STAGE),slow,intro:state.preview ? 1 : .1*fade(progress,1)};
    paint.begin(env);
    ambient(env);

    const age=lock ? now-lock.start : Infinity;
    const clearAge=clear ? now-clear.start : Infinity;
    const falling=clear && state.phase==='clearing';
    const grid=falling ? clear.grid : state.grid;
    const lift=fade(now-rise,190)**3;
    const rebound=Math.sin((now-settle)*.032)*fade(now-settle,130)*.075;
    const jolt=age<160 ? Math.sin(age*.054)*fade(age,160)*.055 : 0;
    const ghost=state.ghostY;
    if(lock) fallTrail(age);

    // Pass shadows and targets first so that overlapping tiles occlude them
    // in both the instanced and the immediate-mode backends.
    if(state.active && ghost>0) {
      for(const [x,y] of state.active.cells) {
        paint.back(TARGET,x+.5,y+ghost+.5,1,1,state.active.color,.78+.09*Math.sin(time*3));
      }
    }
    const shift=lift+jolt+rebound;
    for(let pass=0;pass<2;pass++){
      for(let y=0; y<grid.length; y++) {
        const full=falling && clear.rows.includes(y);
        if(full && clearAge>=110) continue;
        let offset=shift;
        if(falling && !full) {
          const t=clamp((clearAge-160)/190);
          for(const deleted of clear.rows) if(deleted>y) offset+=t*t;
        }
        for(let x=0;x<9;x++){
          const color=grid[y][x];
          if(!color) continue;
          const cy=y+.5+offset;
          if(pass===0) {
            paint.back(SHADOW,x+.59,cy+.17,1.53,1.57,'#000000',.59);
            continue;
          }
          const pulse=age<160 && lock.cells.some(([cx,cy])=>cx===x && cy===y)
            ? Math.sin(age*.026)*fade(age,160) : 0;
          const shine=full ? clamp((clearAge-30)/70) : color==='#687078'?-1:pulse*.23;
          paint.solid(0,x+.5,cy+pulse*.05,1+pulse*.022,1-pulse*.1,color,shine);
        }
      }
      if(state.active){
        const c=state.active.color;
        const turn=fade(now-spin,145);
        const charge=state.ghostY===0 ? .07+.075*Math.sin(now*.025) : 0;
        for(const [x,y] of state.active.cells) {
          if(pass===0) {
            paint.back(LIGHT,x+.5,y+.5,3,3,slow?'#a2faff':c,.24+.3*slow);
            paint.back(SHADOW,x+.61,y+.75,1.52,1.52,'#030d10',.7);
          } else {
            paint.solid(0,x+.5,y+.5+jolt,1,1,c,charge+.18*turn+.07*slow);
          }
        }
      }
    }
    // Give a precise read on multi-line placements without covering the stack.
    if (state.active && state.readyRows?.length && !state.preview) {
      const light = state.readyRows.length > 1 ? '#ffdf76' : '#cbff74';
      for (const row of state.readyRows) {
        for (const x of [.075, 8.925]) {
          paint.front(LIGHT,x,row+.5,1.65,1.55,light,.82);
          paint.front(BEAM,x,row+.5,1.04,.19,light,1,Math.PI/2);
        }
      }
    }
    if(lock) impact(age);
    if(clearAge<362) explosion(clearAge);
    if(state.garbageIn<3500) {
      const power=clamp(1-state.garbageIn/3500)*(.7+.23*Math.sin(now*.01));
      paint.front(BEAM,4.5,17,15,.36,'#ff9659',power);
    }
    paint.end();
  }
  function dispose() {
    observer.disconnect();
    window.removeEventListener('resize',resize);
    paint.dispose();
    canvas.remove();
  }
  return {draw,event,reset,dispose};
}
