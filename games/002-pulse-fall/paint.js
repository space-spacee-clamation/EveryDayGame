import * as T from '../../assets/vendor/three.module.min.js';

// Logical coordinates use the upper left corner as origin, one unit per cell.
// Colors are authored directly in display space in both backends.
const tones = new Map();
function rgb(hex) {
  if (!tones.has(hex)) {
    const n = parseInt(hex.slice(1), 16);
    tones.set(hex, new T.Vector3(n >> 16, n >> 8 & 255, n & 255).divideScalar(255));
  }
  return tones.get(hex);
}

// Distribute the subdivisions over the fillets, leaving each planar face intact.
function mould() {
  const geo = new T.BoxGeometry(1, 1, 1, 7, 7, 5);
  const { position, normal } = geo.attributes;
  const p = new T.Vector3();
  for (let i = 0; i < position.count; ++i) {
    p.fromBufferAttribute(position, i);
    const x = Math.sign(p.x), y = Math.sign(p.y), z = Math.sign(p.z);
    p.set(7*p.x-x*.5, 7*p.y-y*.5, 5*p.z-z*.5).normalize();
    normal.setXYZ(i, p.x, p.y, p.z);
    position.setXYZ(i, .354*x+.138*p.x, .348*y+.135*p.y, .042*z+.066*p.z);
  }
  return geo;
}

const climate = `
  uniform vec3 uHue, uNext;
  uniform float uFront, uPulse, uTime, uSlow, uStage;
  float front(vec2 p) {
    float ripple = .14*sin(p.x*6.+uTime*.59) + .05*sin(p.x*13.-uTime*.76);
    float d = p.y*17.-uFront-ripple*(4.*p.x*(1.-p.x));
    return 1.-smoothstep(-.30,.30,d);
  }
`;

const scenery = `
  varying vec2 st;
  uniform float uIntro;
  void main() {
    vec2 p = vec2(st.x, 1.-st.y);
    float f = front(p);
    vec3 hue = mix(uHue, uNext, f);
    vec2 centered = p-.5;
    float rim = abs(centered.x);
    float band = p.y-.08-.082*sin(3.9*p.x-1.7+sin(uTime*.32)*.5);
    float glow = 1. / (1.+110.*band*band);
    float grain = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    vec3 base = vec3(.011,.036,.045) + hue*(.12+.17*(1.-p.y)+.095*glow);
    float crest = 4.*f*(1.-f);
    float wake = max(0.,1.-abs(p.y*17.-uFront+.33)*.9);
    base += uNext*wake*wake*f*(.12+.10*uPulse)*clamp(17.5-uFront,0.,1.);
    base += (uNext*(.21+.17*uPulse) + vec3(.08))*crest*crest;
    base += vec3(.60,.60,.012)*(glow+.25*glow*glow*glow)*(1.-p.x*.77)*uIntro;
    base += vec3(.008,.018,.01)*(1.+sin(10.*p.y+3.*p.x+uTime*.2));
    base *= 1.-.58*rim*rim-.18*p.y*p.y;
    vec2 mark = fract(p*vec2(9.,17.)+.5)-.5;
    float aa = fwidth(mark.x)*.55;
    float spot = 1.-smoothstep(.023-aa,.023+aa,length(mark));
    base += spot*(.21*hue+vec3(.12));
    base += grain*.016;
    base = mix(base, base*.53 + vec3(.015,.026,.059),uSlow);
    gl_FragColor=vec4(base,1.);
  }
`;

const solidVertex = `
  attribute vec4 tint;
  varying vec4 paint;
  varying vec3 n;
  varying vec2 local, coord;
  void main() {
    paint=tint;
    n=normalize(mat3(instanceMatrix)*normal);
    local=position.xy;
    vec4 p=instanceMatrix*vec4(position,1.);
    // Slight cabinet projection leaves the front square and the skirt readable.
    p.xy += vec2(-.075,.217)*position.z;
    coord=vec2(p.x/9.,-p.y/17.);
    gl_Position=projectionMatrix*modelViewMatrix*p;
  }
`;

const solidFragment = `
  varying vec4 paint;
  varying vec3 n;
  varying vec2 local, coord;
  void main() {
    vec3 N=normalize(n);
    float f=front(coord);
    float stage=(uStage+f)/4.;
    vec3 hue=mix(uHue,uNext,f);
    float matte=clamp(-paint.a,0.,1.);
    float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    float lit=dot(N,normalize(vec3(-.5,.95,1.25)));
    float spec=pow(max(0.,dot(N,normalize(vec3(-.08,.7,1.)))),18.);
    float edge=pow(1.-max(N.z,0.),2.);
    float sweep=sin(coord.y*16.+coord.x*3.+uTime*1.3);
    float luminance=dot(paint.rgb,vec3(.28,.58,.14));
    vec3 pigment=mix(vec3(luminance),paint.rgb,1.19);
    vec3 body=pigment * (.708+.35*lit+.115*local.y-.046*local.x);
    body += spec*(.32+.18*stage)*(1.-matte*.65)*(.86-.51*local.x);
    body += vec3(.077)*max(0.,N.x);
    body += hue*(.037+.24*stage)*(.72+.28*sweep)*(.35+edge)*(1.-matte*.8);
    body += uNext*4.*f*(1.-f)*(.075+.18*edge)*(1.-matte*.8);
    body += .085*max(0.,N.y);
    body *= 1.-.13*edge;
    if (matte>.5) {
      float groove=length(vec2(max(0.,abs(local.x)-.128),local.y));
      float under=length(vec2(max(0.,abs(local.x)-.128),local.y+.023));
      body+=.22*(1.-smoothstep(.022,.045,under));
      body*=.45+.55*smoothstep(.021,.042,groove);
    }
    body+=grain*(.031+.056*matte);
    body+=max(0.,paint.a)*vec3(1.,.94,.77);
    gl_FragColor=vec4(body,1.);
  }
`;

const spriteVertex = `
  attribute vec4 tint;
  attribute float kind;
  varying vec2 st;
  varying vec4 paint;
  varying float style;
  void main(){
    st=uv*2.-1.;
    paint=tint;
    style=kind;
    gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
  }
`;
const spriteFragment = `
  varying vec2 st;
  varying vec4 paint;
  varying float style;
  void main(){
    float a;
    if(style<1.5){
      vec2 q=abs(st)-.67;
      float d=length(max(q,0.))+min(max(q.x,q.y),0.);
      if(style<.5) a=1.-smoothstep(-.32,.33,d);
      else a=(1.-smoothstep(.2,.275,d))*(.15+.85*smoothstep(.09,.19,d));
    }else if(style<2.5){
      float t=max(0.,1.-length(st));
      a=t*t;
    }else if(style<3.5){
      float d=abs(length(st)-.94);
      a=1.-smoothstep(.002,.014+fwidth(d),d);
    }else if(style<4.5){
      a=(1.-abs(st.x)) * (1.-st.y)*.5;
    }else{
      a=(1.-smoothstep(.0,1.,abs(st.y))) * (1.-smoothstep(.6,1.,abs(st.x)));
    }
    gl_FragColor=vec4(paint.rgb,paint.a*a);
  }
`;

function webgl(canvas, context) {
  const renderer = new T.WebGLRenderer({ canvas, context });
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(0, 9, 0, -17, .1, 30);
  camera.position.z = 10;
  const uniforms = {
    uTime:{value:0}, uSlow:{value:0}, uFront:{value:0}, uPulse:{value:0}, uStage:{value:0},
    uHue:{value:null}, uNext:{value:null}, uIntro:{value:0}
  };
  const bg = new T.Mesh(new T.PlaneGeometry(9,17), new T.ShaderMaterial({
    uniforms, depthWrite:false, depthTest:false,
    vertexShader:`varying vec2 st;void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:climate+scenery
  }));
  bg.position.set(4.5,-8.5,-3);
  scene.add(bg);
  const matrix = new T.Matrix4();
  const chunk = new T.Object3D();
  function batch(order, count, solid) {
    const geo = solid ? mould() : new T.PlaneGeometry();
    const mat = new T.ShaderMaterial({
      uniforms, transparent:true, depthWrite:solid, depthTest:solid,
      vertexShader:solid ? solidVertex : spriteVertex,
      fragmentShader:solid ? climate+solidFragment : spriteFragment
    });
    const mesh = new T.InstancedMesh(geo, mat, count);
    mesh.renderOrder=order;
    mesh.frustumCulled=false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    const tint = new T.InstancedBufferAttribute(new Float32Array(count*4),4);
    const kind = new T.InstancedBufferAttribute(new Float32Array(count),1);
    geo.setAttribute('tint',tint);
    if (!solid) geo.setAttribute('kind',kind);
    scene.add(mesh);
    function add(type,x,y,w,h,color,alpha,angle=0) {
      const i=mesh.count;
      if (i>=count) return;
      const v=rgb(color);
      tint.setXYZW(i,v.x,v.y,v.z,alpha);
      if(solid && angle) {
        chunk.rotation.set(angle*.9,angle*.6,angle);
        chunk.position.set(x,-y,1);
        chunk.scale.set(w,h,w*3);
        chunk.updateMatrix();
        mesh.setMatrixAt(i,chunk.matrix);
      }else {
        const cos=Math.cos(angle),sin=Math.sin(angle);
        matrix.set(w*cos,h*sin,0,x, -w*sin,h*cos,0,-y, 0,0,1,0, 0,0,0,1);
        mesh.setMatrixAt(i,matrix);
      }
      kind.setX(i,type);
      mesh.count++;
    }
    return { mesh, add, flush(){
      if (!mesh.count) return;
      mesh.instanceMatrix.needsUpdate = true;
      tint.needsUpdate = true;
      if (!solid) kind.needsUpdate = true;
    }};
  }
  const back=batch(1,256,false), blocks=batch(2,170,true), front=batch(3,150,false), debris=batch(4,64,true);
  const groups=[back,blocks,front,debris];
  return {
    resize(w,h){ renderer.setSize(w,h,false); },
    begin(env){
      for (const g of groups) g.mesh.count=0;
      uniforms.uTime.value=env.time;
      uniforms.uSlow.value=env.slow;
      uniforms.uFront.value=env.front;
      uniforms.uPulse.value=env.pulse;
      uniforms.uStage.value=env.stage;
      uniforms.uHue.value=rgb(env.hue);
      uniforms.uNext.value=rgb(env.next);
      uniforms.uIntro.value=env.intro;
    },
    solid:blocks.add, back:back.add, front:front.add, chip:debris.add,
    end(){
      for(const g of groups) g.flush();
      renderer.render(scene,camera);
    },
    dispose(){
      for (const o of scene.children) {
        o.geometry.dispose();
        o.material.dispose();
        o.dispose?.();
      }
      renderer.dispose();
    }
  };
}

export function createPainter(canvas) {
  const context = canvas.getContext('webgl2', {antialias:true, alpha:false, powerPreference:'low-power'});
  if (context) return webgl(canvas, context);
  return flat(canvas);
}

// Same event choreography on devices without WebGL2. Cache the mould per color.
function flat(canvas) {
  const ctx=canvas.getContext('2d', {alpha:false});
  const stamps=new Map();
  let light;
  const rounded=(g,x,y,w,h,r)=>{
    g.beginPath();
    if (g.roundRect) g.roundRect(x,y,w,h,r);
    else g.rect(x,y,w,h);
  };
  function stamp(color){
    if (stamps.has(color)) return stamps.get(color);
    const tile=document.createElement('canvas');
    tile.width=tile.height=112;
    const g=tile.getContext('2d');
    g.fillStyle=color;
    rounded(g,1,2,110,110,16); g.fill();
    g.fillStyle='#0005'; g.fill();
    rounded(g,1,1,109,104,16); g.fillStyle=color; g.fill();
    const bevel=g.createLinearGradient(0,1,0,105);
    bevel.addColorStop(0,'#ffff');
    bevel.addColorStop(.085,'#fff2');
    bevel.addColorStop(.8,'#0000');
    bevel.addColorStop(1,'#0004');
    g.fillStyle=bevel; g.fill();
    const glint=g.createRadialGradient(41,6,0,41,6,79);
    glint.addColorStop(0,'#fff7');glint.addColorStop(1,'#fff0');
    g.save();g.clip();g.scale(1,.14);g.fillStyle=glint;g.fillRect(0,0,110,104);g.restore();
    g.lineWidth=2;
    g.strokeStyle='#ffffff30'; g.stroke();
    if (color==='#687078') {
      g.fillStyle='#171d20';
      rounded(g,38,51,36,7,3); g.fill();
    }
    stamps.set(color,tile);
    return tile;
  }
  function solid(_,x,y,w,h,c,a,t=0){
    ctx.save();
    ctx.translate(x,y);ctx.rotate(t);
    ctx.drawImage(stamp(c),-w/2,-h/2,w,h);
    rounded(ctx,-.49*w,-.485*h,.975*w,.935*h,.13*w);
    // Use world height, not the translated tile's local gradient coordinates.
    const passed=y<light.front;
    ctx.fillStyle=passed ? light.next : light.hue;
    ctx.globalAlpha=c==='#687078' ? .025 : .035+.014*(light.stage+Number(passed));
    ctx.fill();
    if(a>0){ctx.fillStyle='#fffbd8';ctx.globalAlpha=Math.min(1,a);ctx.fill();}
    ctx.restore();
  }
  const shade=document.createElement('canvas');
  shade.width=shade.height=96;
  const shadow=shade.getContext('2d');
  shadow.fillStyle='#000';
  for(let i=0;i<20;i++){
    shadow.globalAlpha=.15-i*.007;
    rounded(shadow,26-i,26-i,44+i*2,44+i*2,i+3);
    shadow.fill();
  }
  function sprite(type,x,y,w,h,color,a,t=0){
    ctx.save();
    ctx.translate(x,y);ctx.rotate(t);ctx.scale(w,h);
    ctx.globalAlpha=Math.min(1,Math.max(0,a));
    ctx.fillStyle=ctx.strokeStyle=color;
    if(type===0){
      ctx.drawImage(shade,-.5,-.5,1,1);
    } else if(type===1){
      rounded(ctx,-.45,-.45,.9,.9,.12);
      ctx.lineWidth=.046;ctx.stroke();ctx.globalAlpha*=.16;
      ctx.fill();
    } else if(type===3) {
      ctx.beginPath();ctx.arc(0,0,.46,0,Math.PI*2);ctx.lineWidth=.011;ctx.stroke();
    } else {
      const g=type===2 ? ctx.createRadialGradient(0,0,0,0,0,.5)
        : type===4 ? ctx.createLinearGradient(0,.5,0,-.5) : ctx.createLinearGradient(0,-.5,0,.5);
      if(type===5) g.addColorStop(0,color+'00');
      g.addColorStop(type === 5 ? .5 : 0, color);
      g.addColorStop(1,color+'00');
      ctx.fillStyle=g;ctx.fillRect(-.5,-.5,1,1);
    }
    ctx.restore();
  }
  return {
    resize(w,h){canvas.width=w;canvas.height=h;ctx.setTransform(w/9,0,0,h/17,0,0);},
    begin(env){
      light=env;
      const a=env.front;
      const tint=ctx.createLinearGradient(.5,a-.30,.5,a+.30);
      tint.addColorStop(0,env.next);tint.addColorStop(1,env.hue);
      ctx.fillStyle='#060e14';ctx.fillRect(0,0,9,17);
      ctx.fillStyle=tint;ctx.globalAlpha=.26;ctx.fillRect(0,0,9,17);
      ctx.globalAlpha=1;
      // Crossfade the reflected glow near the top before the next stage.
      const reflected=Math.min(1,Math.max(0,a/5));
      sprite(2,1,2,17,15,env.hue,.19*(1-reflected));
      sprite(2,1,2,17,15,env.next,.19*reflected);
      sprite(2,2,1,16,8,'#e5f22b',.5*env.intro,.3);
      if(a>-.5 && a<17.5) {
        const power=Math.min(1,2*a+1,35-2*a);
        sprite(5,4.5,a-.27,17,1.3,env.next,(.14+.08*env.pulse)*power);
        sprite(5,4.5,a,17,.28,env.next,(.26+.22*env.pulse)*power);
      }
      ctx.fillStyle='#ddffcc55';
      for(let i=1;i<9;i++)for(let j=1;j<17;j++)ctx.fillRect(i-.022,j-.022,.044,.044);
      ctx.globalAlpha=.48*env.slow;ctx.fillStyle='#000314';ctx.fillRect(0,0,9,17);ctx.globalAlpha=1;
    },
    solid,chip:solid,back:sprite,front:sprite,end(){},dispose(){stamps.clear();}
  };
}
