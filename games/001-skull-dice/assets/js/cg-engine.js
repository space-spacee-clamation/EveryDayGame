/**
 * 《怒下头骨》（Skull Dice）— 实时 CG 图形渲染、程序化 3D 建模与子步进刚体物理引擎
 * 纯原生 ES Module（Three.js r170 + art-assets.js），零构建工具依赖。
 *
 * 架构组成：
 *  1. CG 渲染管线：WebGLRenderer (ACESFilmic / sRGB / PCFSoftShadowMap) + 漆黑指数雾
 *  2. 牌桌与灯光：斜角胡桃木围栏 + 深绿台球毡面 + 工业铸铁吊灯 + GLSL 体积光锥/FBM 飘烟 + 260 悬浮微尘
 *  3. 对面暗影实体（EyesEntity）：高光泽拟真立体眼球、自然眨眼、实时视线追踪、五态微表情与屏幕锚点投影
 *  4. 雕刻头骨骰盅（SkullCup）：程序化雕刻颅骨/眼窝/颧骨/鼻腔/齿弓、悬停发光与摇骰倾倒编排
 *  5. 骨骰刚体物理（DicePhysicsWorld）：7 材质组倒角骨骰（+Y=1,-Y=6,+Z=2,-Z=5,+X=3,-X=4 红四）+ 1/240s 子步进 OBB 碰撞引擎
 *  6. 桌面塔罗洗牌系统（CardTableSystem）：3D 镀金边塔罗牌、悬停/预选/窥视交互与可肉眼追踪弧线/假动作洗牌
 *  7. 暗黑商店角落（ShopAlcove）与多段运镜系统（CameraRig）：右侧 110° 三层焦木铁货架与平滑拉远旋转推近运镜
 */

import * as THREE from '../../../../assets/vendor/three.module.min.js';
import {
  createWoodPBRTextures,
  createFeltPBRTextures,
  createSkullBonePBRTextures,
  createShopCabinetPBRTextures,
  createDiceFaceMaterialSet,
  createTarotCardTexture,
} from './art-assets.js';

// ============================================================================
// 1. 数学与缓动工具
// ============================================================================

const TWO_PI = Math.PI * 2;
const DEG2RAD = Math.PI / 180;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

function easeOutCubic(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInCubic(t) {
  const c = clamp(t, 0, 1);
  return c * c * c;
}

function easeInOutCubic(t) {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) * 0.5;
}

function easeOutBack(t, s = 1.45) {
  const c = clamp(t, 0, 1) - 1;
  return 1 + (s + 1) * c * c * c + s * c * c;
}

function easeInOutQuad(t) {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) * 0.5;
}

function randRange(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

// ============================================================================
// 2. 骨骰常数与标准 6 面朝向映射
//    标准对立面之和为 7：+Y=1, -Y=6, +Z=2, -Z=5, +X=3, -X=4（红四）
// ============================================================================

const DIE_SIZE = 0.48;
const DIE_HALF = DIE_SIZE * 0.5; // 0.24
const DIE_BEVEL = 0.044;
const DIE_FLAT_HALF = DIE_HALF - DIE_BEVEL; // 0.196
const DIE_FLOOR_CLEARANCE = 0.003; // 极微防共面净空，杜绝底面与绿毡共面产生的接触阴影异常
const DIE_REST_Y = DIE_HALF + DIE_FLOOR_CLEARANCE; // 0.243

// 桌面绿毡与木框尺寸
const FELT_W = 5.8;
const tablePan = (x) => clamp(x / (FELT_W / 2), -1, 1) * 0.68;
const FELT_D = 3.6;
const RAIL_INNER_W = 5.6;
const RAIL_INNER_D = 3.4;
const RAIL_HEIGHT = 0.32;
const RAIL_THICK = 0.38;

// 骰子刚体物理内壁平面（与木框内缘 2.80 / 1.70 吻合，保证平放中心 |x|<=2.55, |z|<=1.45）
const PHYSICS_WALL_X = 2.79; // 2.55 + 0.24
const PHYSICS_WALL_Z = 1.69; // 1.45 + 0.24
const PHYSICS_SUBSTEP = 1 / 240;
const PHYSICS_GRAVITY = -26.5;

// 6 面局部法线表（索引 0..5 严格对应 7 材质组中的前 6 组）
const DICE_FACE_DEFS = [
  { value: 1, normal: new THREE.Vector3(0, 1, 0), uAxis: new THREE.Vector3(1, 0, 0), vAxis: new THREE.Vector3(0, 0, -1) },
  { value: 6, normal: new THREE.Vector3(0, -1, 0), uAxis: new THREE.Vector3(1, 0, 0), vAxis: new THREE.Vector3(0, 0, 1) },
  { value: 2, normal: new THREE.Vector3(0, 0, 1), uAxis: new THREE.Vector3(1, 0, 0), vAxis: new THREE.Vector3(0, 1, 0) },
  { value: 5, normal: new THREE.Vector3(0, 0, -1), uAxis: new THREE.Vector3(-1, 0, 0), vAxis: new THREE.Vector3(0, 1, 0) },
  { value: 3, normal: new THREE.Vector3(1, 0, 0), uAxis: new THREE.Vector3(0, 0, -1), vAxis: new THREE.Vector3(0, 1, 0) },
  { value: 4, normal: new THREE.Vector3(-1, 0, 0), uAxis: new THREE.Vector3(0, 0, 1), vAxis: new THREE.Vector3(0, 1, 0) },
];

// 将指定点数翻至 +Y 朝上的基准四元数
const VALUE_TO_UP_QUAT = {
  1: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0)),
  6: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)),
  2: new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI * 0.5, 0, 0)),
  5: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI * 0.5, 0, 0)),
  3: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI * 0.5)),
  4: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI * 0.5)),
};

// 8 个局部 OBB 顶点
const DIE_LOCAL_CORNERS = [
  new THREE.Vector3(-DIE_HALF, -DIE_HALF, -DIE_HALF),
  new THREE.Vector3(DIE_HALF, -DIE_HALF, -DIE_HALF),
  new THREE.Vector3(-DIE_HALF, DIE_HALF, -DIE_HALF),
  new THREE.Vector3(DIE_HALF, DIE_HALF, -DIE_HALF),
  new THREE.Vector3(-DIE_HALF, -DIE_HALF, DIE_HALF),
  new THREE.Vector3(DIE_HALF, -DIE_HALF, DIE_HALF),
  new THREE.Vector3(-DIE_HALF, DIE_HALF, DIE_HALF),
  new THREE.Vector3(DIE_HALF, DIE_HALF, DIE_HALF),
];

const UP_VEC = new THREE.Vector3(0, 1, 0);

// 商店角落相对原点偏转 110°（右侧稍偏后）
const SHOP_ANGLE = 110 * DEG2RAD;
const SHOP_DIST = 7.45;
const SHOP_DIR = new THREE.Vector3(Math.sin(SHOP_ANGLE), 0, -Math.cos(SHOP_ANGLE)); // (+0.9397, 0, +0.3420)
const SHOP_CENTER = SHOP_DIR.clone().multiplyScalar(SHOP_DIST); // (~7.00, 0, ~2.55)
const SHOP_FRONT_DIR = SHOP_DIR.clone().negate(); // 指向牌桌方向 (-0.9397, 0, -0.3420)
const SHOP_ROT_Y = Math.atan2(SHOP_FRONT_DIR.x, SHOP_FRONT_DIR.z);

// 动态水平视野锁定参考宽高比（PC 16:10 / 16:9 >= 1.55 时严格保持预设 baseFov 零改动）
const REF_ASPECT = 1.55;

// 镜头机位预设
const CAMERA_PRESETS = {
  TITLE_FAR: {
    pos: new THREE.Vector3(0, 4.95, 7.65),
    target: new THREE.Vector3(0, 0.72, -0.25),
    fov: 44,
  },
  TABLE_HERO: {
    pos: new THREE.Vector3(0, 3.12, 5.12),
    target: new THREE.Vector3(0, 0.42, -0.30),
    fov: 44,
  },
  TABLE_DRAFT: {
    pos: new THREE.Vector3(0, 4.38, 4.62),
    target: new THREE.Vector3(0, 0.32, -0.26),
    fov: 45,
  },
  TABLE_DICE: {
    pos: new THREE.Vector3(0, 3.48, 4.78),
    target: new THREE.Vector3(0, 0.26, -0.22),
    fov: 44,
  },
  SHOP_VIEW: {
    pos: SHOP_CENTER.clone().addScaledVector(SHOP_FRONT_DIR, 4.64).add(new THREE.Vector3(0, 1.50, 0)),
    target: SHOP_CENTER.clone().add(new THREE.Vector3(0, 1.36, 0)),
    fov: 44,
  },
};

// ============================================================================
// 3. 自定义 GLSL Shaders（体积光锥 FBM 飘烟、悬浮微尘、光环）
// ============================================================================

const VOLUMETRIC_CONE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const VOLUMETRIC_CONE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform vec3 uPulseColor;
  uniform float uPulseIntensity;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = rot * p * 2.02 + vec2(17.1, 13.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float ndv = abs(dot(normalize(vWorldNormal), viewDir));
    // 视角 Fresnel 边缘柔化，彻底消除圆锥硬边
    float fresnelSoft = pow(clamp(ndv, 0.0, 1.0), 1.85);

    // 高度衰减：灯口下方明亮，向桌面柔和衰减，顶部边缘略柔化
    float topFade = smoothstep(1.0, 0.88, vUv.y);
    float bottomFade = smoothstep(0.0, 0.78, vUv.y);
    float heightProfile = topFade * pow(bottomFade, 1.25);

    // 动态双层 2D FBM 飘烟纹理（无缝环形 UV 采样）
    float ang = vUv.x * 6.2831853;
    vec2 ringCoord = vec2(cos(ang), sin(ang)) * 1.45;
    vec2 smokeUv1 = vec2(ringCoord.x * 1.2 + uTime * 0.045, vUv.y * 3.1 - uTime * 0.085);
    vec2 smokeUv2 = vec2(ringCoord.y * 1.5 - uTime * 0.035, vUv.y * 2.3 - uTime * 0.052);
    float smoke1 = fbm(smokeUv1 + vec2(ringCoord.y * 0.6, 0.0));
    float smoke2 = fbm(smokeUv2 + vec2(smoke1 * 0.75, uTime * 0.02));
    float wisps = smoothstep(0.24, 0.88, smoke1 * 0.55 + smoke2 * 0.55);

    float beamCore = (0.58 + 0.68 * wisps) * fresnelSoft * heightProfile;
    vec3 col = mix(uColor, uPulseColor, clamp(uPulseIntensity * 0.55, 0.0, 0.85));
    float alpha = beamCore * uOpacity * (1.0 + uPulseIntensity * 0.65);

    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

const DUST_PARTICLE_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uConeOrigin;
  uniform float uConeTopR;
  uniform float uConeBotR;
  uniform float uConeHeight;

  attribute float aPhase;
  attribute float aScale;
  attribute float aSpeed;

  varying float vAlpha;

  void main() {
    vec3 pos = position;
    float t = uTime * aSpeed + aPhase;

    // 柔和湍流漂浮
    pos.x += sin(t * 0.72 + pos.y * 1.35) * 0.16 + cos(t * 0.31 + aPhase) * 0.09;
    pos.z += cos(t * 0.64 + pos.x * 1.15) * 0.16 + sin(t * 0.29 + aPhase * 1.7) * 0.09;
    float driftY = mod((pos.y - uConeOrigin.y + uConeHeight) + uTime * (0.032 + aSpeed * 0.018), uConeHeight);
    pos.y = uConeOrigin.y - uConeHeight + driftY;

    // 计算与光轴中心的径向距离，越靠近光轴越亮
    float yNorm = clamp((uConeOrigin.y - pos.y) / max(0.001, uConeHeight), 0.0, 1.0);
    float coneR = mix(uConeTopR, uConeBotR, yNorm);
    float radial = length(pos.xz - uConeOrigin.xz);
    float inCone = 1.0 - smoothstep(coneR * 0.12, coneR * 1.18, radial);
    float vertSoft = smoothstep(0.0, 0.14, yNorm) * smoothstep(1.0, 0.78, yNorm);
    float twinkle = 0.55 + 0.45 * sin(uTime * (1.2 + aSpeed * 0.9) + aPhase * 5.0);

    vAlpha = inCone * vertSoft * twinkle;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp((aScale * uPixelRatio * 48.0) / max(0.8, -mvPos.z), 1.5, 16.0);
  }
`;

const DUST_PARTICLE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;

  varying float vAlpha;

  void main() {
    vec2 d = gl_PointCoord - vec2(0.5);
    float r2 = dot(d, d);
    if (r2 > 0.25) discard;
    float soft = exp(-r2 * 16.0);
    float a = soft * vAlpha * uOpacity;
    gl_FragColor = vec4(uColor * a, a);
  }
`;

const DIE_RING_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DIE_RING_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uPulse;

  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    float ang = atan(p.y, p.x);
    float ringMain = exp(-pow((r - 0.62) / 0.105, 2.0));
    float ringInner = exp(-pow((r - 0.45) / 0.045, 2.0)) * 0.55;
    float runeTick = 0.72 + 0.28 * sin(ang * 12.0 + uTime * 2.4);
    float coreGlow = exp(-r * r * 3.8) * 0.42;

    // 计分脉冲扩散波纹
    float waveR = mix(0.35, 0.96, uPulse);
    float wave = exp(-pow((r - waveR) / 0.08, 2.0)) * (1.0 - uPulse) * 1.45;

    float intensity = (ringMain * runeTick + ringInner + coreGlow + wave) * smoothstep(1.0, 0.84, r);
    float a = clamp(intensity * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(uColor * (1.25 + uPulse * 0.8) * a, a);
  }
`;

// ============================================================================
// 4. 程序化 3D 几何构建器（斜角木框桌、7 组倒角骨骰、雕刻头骨骰盅、眼球巩膜贴图）
// ============================================================================

/**
 * 构建带平滑斜角与圆润转角的整圈胡桃木围栏（零接缝连续木纹 + 锐利斜角法线）
 */
function buildBeveledWoodRailGeometry() {
  const halfInW = RAIL_INNER_W * 0.5; // 2.80
  const halfInD = RAIL_INNER_D * 0.5; // 1.70
  const rInner = 0.14;
  const cornerSegs = 7;

  // 2D 围栏横截面轮廓（d=向外延伸，y=高度；每条边独立分段保证斜角高光锐利）
  const profile = [
    { d: 0.0, y: -0.04 }, // 内壁底
    { d: 0.0, y: 0.23 },  // 内壁顶
    { d: 0.065, y: RAIL_HEIGHT }, // 内倒角
    { d: 0.305, y: RAIL_HEIGHT }, // 顶面外沿
    { d: RAIL_THICK, y: 0.24 },   // 外倒角
    { d: RAIL_THICK, y: -0.28 },  // 外围裙底
    { d: 0.29, y: -0.32 },        // 底外斜切
    { d: 0.0, y: -0.32 },         // 底部内沿
  ];

  // 生成顺时针（俯视）闭合内缘路径点：{ x, z, ox, oz, s }
  // 4 个内圆角中心
  const cx = halfInW - rInner;
  const cz = halfInD - rInner;
  const path = [];

  // 角 0（左上角 -x, -z）：角度从 PI -> 1.5*PI（x = -cx + cos*r, z = -cz + sin*r）
  // Wait: 定义角度 phi 使得 (cos, sin) 为外法线 (ox, oz):
  //   -Z 后边：外法线 (0, -1) -> phi = -PI/2
  //   +X 右边：外法线 (1, 0)  -> phi = 0
  //   +Z 前边：外法线 (0, 1)  -> phi = PI/2
  //   -X 左边：外法线 (-1, 0) -> phi = PI
  // 顺时针走 4 个圆角：
  const corners = [
    { x: -cx, z: -cz, a0: Math.PI, a1: Math.PI * 1.5 },       // 左后角
    { x: cx, z: -cz, a0: Math.PI * 1.5, a1: Math.PI * 2.0 },  // 右后角
    { x: cx, z: cz, a0: 0, a1: Math.PI * 0.5 },               // 右前角
    { x: -cx, z: cz, a0: Math.PI * 0.5, a1: Math.PI },        // 左前角
  ];

  for (let c = 0; c < 4; c++) {
    const cr = corners[c];
    for (let k = 0; k <= cornerSegs; k++) {
      const a = lerp(cr.a0, cr.a1, k / cornerSegs);
      const ox = Math.cos(a);
      const oz = Math.sin(a);
      path.push({
        x: cr.x + ox * rInner,
        z: cr.z + oz * rInner,
        ox,
        oz,
        s: 0,
      });
    }
  }
  // 闭合回起点
  path.push({ ...path[0] });

  // 计算累计弧长供 UV.x 展开
  let totalLen = 0;
  for (let i = 1; i < path.length; i++) {
    totalLen += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
    path[i].s = totalLen;
  }

  // 计算截面周长供 UV.y 展开
  const profLen = [0];
  for (let j = 1; j < profile.length; j++) {
    const dl = Math.hypot(profile[j].d - profile[j - 1].d, profile[j].y - profile[j - 1].y);
    profLen.push(profLen[j - 1] + dl);
  }

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const uScale = 0.62;
  const vScale = 1.15;

  let vOffset = 0;
  // 每条横截面棱面单独构面，既保证倒角边界高光清晰，又沿圆角保持平滑法线
  for (let j = 0; j < profile.length - 1; j++) {
    const p0 = profile[j];
    const p1 = profile[j + 1];
    const dd = p1.d - p0.d;
    const dy = p1.y - p0.y;
    const segLen = Math.hypot(dd, dy) || 1;
    // 在 (O, Up) 局部平面中，切向为 (dd, dy)；外法线为 T × e_P = (-dy, dd) 在 (O, Up) 中？
    // 验算：顶面 p0->p1 向外 (+d, 0) => 法线 (0, +1) => (nO = -dy/segLen, nY = dd/segLen)!
    // 验算内壁：p0->p1 向上 (0, +dy) => nO = -1, nY = 0（指向毡面内腔）✓
    // 验算外壁：p0->p1 向下 (0, -dy) => nO = +1, nY = 0（指向桌外）✓
    // 验算内倒角：dd>0, dy>0 => nO < 0, nY > 0（朝内上方斜角反光！）✓
    const nO = -dy / segLen;
    const nY = dd / segLen;

    const ringCount = path.length;
    for (let i = 0; i < ringCount; i++) {
      const pt = path[i];
      const u = pt.s * uScale;

      // 顶点 0（p0）
      positions.push(pt.x + pt.ox * p0.d, p0.y, pt.z + pt.oz * p0.d);
      normals.push(pt.ox * nO, nY, pt.oz * nO);
      uvs.push(u, profLen[j] * vScale);

      // 顶点 1（p1）
      positions.push(pt.x + pt.ox * p1.d, p1.y, pt.z + pt.oz * p1.d);
      normals.push(pt.ox * nO, nY, pt.oz * nO);
      uvs.push(u, profLen[j + 1] * vScale);
    }

    for (let i = 0; i < ringCount - 1; i++) {
      const a = vOffset + i * 2;
      const b = vOffset + (i + 1) * 2;
      const c = vOffset + (i + 1) * 2 + 1;
      const d = vOffset + i * 2 + 1;
      // e_T × e_P 外法线逆时针绕序
      indices.push(a, b, c, a, c, d);
    }

    vOffset += ringCount * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * 构建 7 材质组倒角骨骰（边长 0.48）
 * Groups 0..5 精准对应：+Y=1, -Y=6, +Z=2, -Z=5, +X=3, -X=4（红四）
 * Group 6 为圆润倒角棱边与球形八角（陈年骨色）
 */
function buildChamferedDieGeometry() {
  const h = DIE_HALF;
  const f = DIE_FLAT_HALF;
  const b = DIE_BEVEL;

  // 每条轴的非均匀分段：中心 [-f, +f] 为单格主平顶面，外侧 3 环平滑圆角倒角
  const stops = [
    -h,
    -f - b * 0.88,
    -f - b * 0.52,
    -f,
    f,
    f + b * 0.52,
    f + b * 0.88,
    h,
  ];
  const nGrid = stops.length; // 8 顶点 = 7 格，中心格为 ix===3 && iy===3

  const positions = [];
  const normals = [];
  const uvs = [];

  // 为 7 个材质组分别收集索引
  const groupIndices = [[], [], [], [], [], [], []];

  const tmpRaw = new THREE.Vector3();
  const tmpCore = new THREE.Vector3();
  const tmpDiff = new THREE.Vector3();

  for (let faceIdx = 0; faceIdx < 6; faceIdx++) {
    const def = DICE_FACE_DEFS[faceIdx];
    const baseVertex = positions.length / 3;

    for (let iy = 0; iy < nGrid; iy++) {
      const sv = stops[iy];
      for (let ix = 0; ix < nGrid; ix++) {
        const su = stops[ix];

        // 立方体表面原始坐标
        tmpRaw
          .copy(def.normal)
          .multiplyScalar(h)
          .addScaledVector(def.uAxis, su)
          .addScaledVector(def.vAxis, sv);

        // 投影到内核心盒 [-f, f]^3 并沿差向量推出半径 b，形成 C1 连续圆角与球形角
        tmpCore.set(
          clamp(tmpRaw.x, -f, f),
          clamp(tmpRaw.y, -f, f),
          clamp(tmpRaw.z, -f, f)
        );
        tmpDiff.subVectors(tmpRaw, tmpCore);
        const dLen = tmpDiff.length();
        if (dLen > 1e-6) {
          tmpDiff.divideScalar(dLen);
        } else {
          tmpDiff.copy(def.normal);
        }

        positions.push(
          tmpCore.x + tmpDiff.x * b,
          tmpCore.y + tmpDiff.y * b,
          tmpCore.z + tmpDiff.z * b
        );
        normals.push(tmpDiff.x, tmpDiff.y, tmpDiff.z);

        // 主平面内 [-f, +f] 映射至 [0.04, 0.96]，避免圆角边界吃掉边缘污渍与点坑
        const u = clamp(0.5 + (su / f) * 0.46, 0.0, 1.0);
        const v = clamp(0.5 + (sv / f) * 0.46, 0.0, 1.0);
        uvs.push(u, v);
      }
    }

    for (let iy = 0; iy < nGrid - 1; iy++) {
      for (let ix = 0; ix < nGrid - 1; ix++) {
        const a = baseVertex + iy * nGrid + ix;
        const bIdx = baseVertex + iy * nGrid + (ix + 1);
        const c = baseVertex + (iy + 1) * nGrid + (ix + 1);
        const d = baseVertex + (iy + 1) * nGrid + ix;

        const isCenterFace = ix === 3 && iy === 3;
        const bucket = isCenterFace ? groupIndices[faceIdx] : groupIndices[6];
        // uAxis × vAxis = normal => 逆时针 (a, b, c), (a, c, d) 朝外
        bucket.push(a, bIdx, c, a, c, d);
      }
    }
  }

  const allIndices = [];
  const geo = new THREE.BufferGeometry();
  for (let g = 0; g < 7; g++) {
    const start = allIndices.length;
    const list = groupIndices[g];
    for (let i = 0; i < list.length; i++) allIndices.push(list[i]);
    geo.addGroup(start, list.length, g);
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(allIndices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * 构建雕刻颅腔几何体（变形人骨头骨 + 眉弓 + 颧骨 + 深陷眼窝 + 倒三角鼻腔 + 底部倾倒敞口）
 */
function buildSculptedCraniumGeometry() {
  // phiStart..phiLen 全周，theta 从顶 0 到底 0.72*PI 留出底部骰盅敞口（y_rim ≈ -0.371）
  const geo = new THREE.SphereGeometry(0.56, 40, 28, 0, TWO_PI, 0, Math.PI * 0.72);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);

    // 1. 整体人骨颅脑比例：前后略长、双颞略窄、颅顶微隆
    v.x *= 0.86;
    v.y *= 1.04;
    v.z *= 1.08;

    const nx = v.x / 0.56;
    const ny = v.y / 0.56;
    const nz = v.z / 0.56;

    // 颞骨区凹陷（侧面偏前）
    const templeMask = Math.exp(-Math.pow((Math.abs(nx) - 0.72) / 0.25, 2) - Math.pow((ny - 0.1) / 0.35, 2) - Math.pow((nz - 0.15) / 0.4, 2));
    v.x *= 1 - templeMask * 0.14;

    // 后枕骨微微突出
    if (nz < -0.2) {
      const occ = Math.exp(-Math.pow((ny + 0.05) / 0.45, 2)) * (-nz - 0.2);
      v.z -= occ * 0.09;
    }

    // 面部前侧雕刻（+Z 为正脸）
    if (nz > 0.15) {
      // 眉弓隆起
      const brow = Math.exp(-Math.pow((ny - 0.22) / 0.14, 2) - Math.pow(nx / 0.62, 2)) * clamp((nz - 0.25) * 1.6, 0, 1);
      v.z += brow * 0.075;

      // 左右深刻眼窝凹陷
      const leftOrb = Math.hypot((nx + 0.33) / 0.21, (ny + 0.02) / 0.19);
      const rightOrb = Math.hypot((nx - 0.33) / 0.21, (ny + 0.02) / 0.19);
      const orbDist = Math.min(leftOrb, rightOrb);
      if (orbDist < 1.25) {
        const depth = Math.pow(clamp(1 - orbDist / 1.12, 0, 1), 1.6) * clamp((nz - 0.2) * 1.5, 0, 1);
        v.z -= depth * 0.19;
      }

      // 颧骨弓（眼窝外下方外扩骨棱）
      const cheekL = Math.hypot((nx + 0.54) / 0.24, (ny + 0.26) / 0.17);
      const cheekR = Math.hypot((nx - 0.54) / 0.24, (ny + 0.26) / 0.17);
      const cheek = Math.max(0, 1 - Math.min(cheekL, cheekR));
      v.x += Math.sign(v.x) * cheek * 0.075;
      v.z += cheek * 0.055;

      // 倒三角鼻腔凹陷
      const noseW = lerp(0.06, 0.14, clamp((-ny - 0.08) / 0.26, 0, 1));
      const noseD = Math.hypot(nx / noseW, (ny + 0.24) / 0.15);
      if (noseD < 1.15) {
        const nd = Math.pow(clamp(1 - noseD / 1.05, 0, 1), 1.5) * clamp((nz - 0.35) * 2.0, 0, 1);
        v.z -= nd * 0.15;
      }

      // 上颌骨弓稍微前倾
      if (ny < -0.32) {
        const jawMask = Math.exp(-Math.pow(nx / 0.42, 2)) * clamp((-ny - 0.32) * 2.2, 0, 1);
        v.z += jawMask * 0.065;
        v.x *= 1 - jawMask * 0.12;
      }
    }

    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * 构建拟真眼球巩膜+虹膜微纹理（赋予 👀 潮湿、诡异、高光泽立体质感）
 */
function createEyeballCanvasTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // 略带冷象牙白的巩膜底色（边缘略微泛暗灰/淡血丝，衬托黑瞳孔）
  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.08, size * 0.5, size * 0.5, size * 0.52);
  grad.addColorStop(0.0, '#f4efe6');
  grad.addColorStop(0.62, '#e3dad0');
  grad.addColorStop(0.88, '#b9a89d');
  grad.addColorStop(1.0, '#78655d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // 极细微的巩膜边缘毛细血管，增加近看诡异细节
  ctx.strokeStyle = 'rgba(138, 42, 38, 0.22)';
  ctx.lineWidth = 1.1;
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * TWO_PI + (i % 3) * 0.14;
    const r0 = size * 0.49;
    const r1 = size * (0.28 + (i % 4) * 0.03);
    ctx.beginPath();
    ctx.moveTo(size * 0.5 + Math.cos(ang) * r0, size * 0.5 + Math.sin(ang) * r0);
    ctx.quadraticCurveTo(
      size * 0.5 + Math.cos(ang + 0.16) * (r0 + r1) * 0.5,
      size * 0.5 + Math.sin(ang + 0.16) * (r0 + r1) * 0.5,
      size * 0.5 + Math.cos(ang - 0.05) * r1,
      size * 0.5 + Math.sin(ang - 0.05) * r1
    );
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 程序化骨骰柔和接触阴影（Contact AO）椭圆暗影贴图（NormalBlending，黑褐柔边缘）
 */
function createDieContactShadowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1.0, 0.94);

  const grad = ctx.createRadialGradient(0, 0, size * 0.04, 0, 0, size * 0.48);
  grad.addColorStop(0.0, 'rgba(6, 4, 2, 0.72)');
  grad.addColorStop(0.28, 'rgba(7, 5, 3, 0.56)');
  grad.addColorStop(0.54, 'rgba(8, 5, 3, 0.25)');
  grad.addColorStop(0.78, 'rgba(9, 6, 3, 0.065)');
  grad.addColorStop(1.0, 'rgba(9, 6, 3, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.48, 0, TWO_PI);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 蚀刻古铜货架铭牌 / 价签贴图（支持层标、价签、焚牌祭坛牌及已售暗蚀态）
 */
function createBronzePlaqueTexture(text, opts = {}) {
  const {
    width = 256,
    height = 72,
    variant = 'gold', // 'tier' | 'gold' | 'unaffordable' | 'sold' | 'burn' | 'burnSold'
    fontSize = 32,
  } = opts;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const palettes = {
    tier: {
      bgTop: '#241910',
      bgMid: '#312214',
      bgBot: '#170f09',
      outerBorder: '#c99f54',
      innerBorder: 'rgba(216, 176, 102, 0.42)',
      text: '#ebd094',
      glow: 'rgba(240, 198, 112, 0.35)',
    },
    gold: {
      bgTop: '#23170d',
      bgMid: '#342312',
      bgBot: '#150d07',
      outerBorder: '#dfb462',
      innerBorder: 'rgba(235, 194, 112, 0.48)',
      text: '#fae0a2',
      glow: 'rgba(255, 206, 104, 0.45)',
    },
    unaffordable: {
      bgTop: '#211310',
      bgMid: '#2b1814',
      bgBot: '#140b09',
      outerBorder: '#9b5946',
      innerBorder: 'rgba(182, 102, 82, 0.36)',
      text: '#d49582',
      glow: 'rgba(210, 96, 74, 0.25)',
    },
    sold: {
      bgTop: '#161311',
      bgMid: '#1d1916',
      bgBot: '#0f0d0c',
      outerBorder: '#574c41',
      innerBorder: 'rgba(104, 92, 80, 0.28)',
      text: '#7c7064',
      glow: 'rgba(0, 0, 0, 0)',
    },
    burn: {
      bgTop: '#29120d',
      bgMid: '#3c1910',
      bgBot: '#180a07',
      outerBorder: '#e27b42',
      innerBorder: 'rgba(240, 126, 68, 0.48)',
      text: '#ffcca0',
      glow: 'rgba(255, 104, 48, 0.50)',
    },
    burnSold: {
      bgTop: '#171211',
      bgMid: '#1e1816',
      bgBot: '#0e0b0a',
      outerBorder: '#5c4943',
      innerBorder: 'rgba(112, 88, 80, 0.28)',
      text: '#82716b',
      glow: 'rgba(0, 0, 0, 0)',
    },
  };
  const pal = palettes[variant] || palettes.gold;

  // 金属渐变底板
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, pal.bgTop);
  bg.addColorStop(0.45, pal.bgMid);
  bg.addColorStop(1, pal.bgBot);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // 横向刷丝质感
  ctx.fillStyle = 'rgba(255, 232, 185, 0.035)';
  for (let y = 3; y < height; y += 5) {
    ctx.fillRect(0, y, width, 1);
  }

  // 双层古铜蚀刻边框
  ctx.strokeStyle = pal.outerBorder;
  ctx.lineWidth = 3;
  ctx.strokeRect(3.5, 3.5, width - 7, height - 7);

  ctx.strokeStyle = pal.innerBorder;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(8.5, 8.5, width - 17, height - 17);

  // 四角微小铆钉
  ctx.fillStyle = pal.outerBorder;
  const rivetOff = 12;
  for (const rx of [rivetOff, width - rivetOff]) {
    for (const ry of [rivetOff, height - rivetOff]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 2.3, 0, TWO_PI);
      ctx.fill();
    }
  }

  // 居中蚀刻文字
  ctx.save();
  ctx.font = `700 ${fontSize}px "Noto Serif SC", "Songti SC", "STSong", "Microsoft YaHei", Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = pal.text;
  ctx.fillText(String(text || ''), width * 0.5, height * 0.52);

  if (pal.glow !== 'rgba(0, 0, 0, 0)') {
    ctx.shadowColor = pal.glow;
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 0;
    ctx.fillText(String(text || ''), width * 0.5, height * 0.52);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// 绿绒衬板的压金圆纹与桌面光环呼应，边缘压暗模拟柜壁遮光。
function createShelfLining() {
  const canvas = document.createElement('canvas');
  canvas.width = 1536;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#081611';
  ctx.fillRect(0, 0, 1536, 320);
  for (let x of [256, 768, 1280]) {
    ctx.save();
    ctx.translate(x, 160);
    const light = ctx.createRadialGradient(0, 0, 5, 0, 0, 237);
    light.addColorStop(0, '#436044');
    light.addColorStop(0.6, '#233f30');
    light.addColorStop(1, '#091910');
    ctx.fillStyle = light;
    ctx.fillRect(-256, -160, 512, 320);
    ctx.strokeStyle = '#b598565c';
    ctx.lineWidth = 2;
    for (const radius of [127, 144]) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TWO_PI);
      ctx.stroke();
    }
    for (let i = 0; i < 48; i++) {
      ctx.rotate(TWO_PI / 48);
      ctx.fillStyle = i % 6 ? '#9b925880' : '#d8b36fa0';
      ctx.fillRect(-1.5, 130, 3, i % 6 ? 7 : 16);
    }
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(193 * side, 0);
      ctx.rotate(Math.PI / 4);
      ctx.strokeRect(-13, -13, 26, 26);
      ctx.fillRect(-5, -5, 10, 10);
      ctx.restore();
    }
    ctx.restore();
  }
  const shade = ctx.createLinearGradient(0, 0, 0, 320);
  shade.addColorStop(0, '#050300ee');
  shade.addColorStop(0.45, '#06030000');
  shade.addColorStop(1, '#050300cc');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 1536, 320);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 焚牌铜炉火焰片贴图（inner: 炽金橙火芯 / outer: 黑红冥焰外廓）
 */
function createShopFlameTexture(mode = 'inner') {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, w, h);

  // 构造摇曳泪滴形火舌轮廓
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.96);
  ctx.bezierCurveTo(w * 0.10, h * 0.88, w * 0.14, h * 0.52, w * 0.38, h * 0.24);
  ctx.quadraticCurveTo(w * 0.50, h * 0.04, w * 0.54, h * 0.06);
  ctx.quadraticCurveTo(w * 0.62, h * 0.20, w * 0.72, h * 0.34);
  ctx.bezierCurveTo(w * 0.92, h * 0.58, w * 0.88, h * 0.88, w * 0.5, h * 0.96);
  ctx.closePath();

  const grad = ctx.createRadialGradient(w * 0.5, h * 0.74, 4, w * 0.5, h * 0.52, h * 0.48);
  if (mode === 'outer') {
    grad.addColorStop(0.0, 'rgba(215, 42, 16, 0.92)');
    grad.addColorStop(0.35, 'rgba(130, 18, 12, 0.78)');
    grad.addColorStop(0.68, 'rgba(24, 6, 8, 0.62)');
    grad.addColorStop(1.0, 'rgba(10, 4, 6, 0.0)');
  } else {
    grad.addColorStop(0.0, 'rgba(255, 245, 195, 1.0)');
    grad.addColorStop(0.28, 'rgba(255, 168, 54, 0.92)');
    grad.addColorStop(0.64, 'rgba(226, 62, 22, 0.52)');
    grad.addColorStop(1.0, 'rgba(120, 14, 8, 0.0)');
  }
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 窥视之镜（peep_mirror）3D 镜面幽暗裂纹与窥瞳纹理
 */
function createPeepMirrorFaceTexture() {
  const w = 192;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const cx = w * 0.5;
  const cy = h * 0.5;

  const bg = ctx.createRadialGradient(cx - 18, cy - 28, 8, cx, cy, h * 0.52);
  bg.addColorStop(0, '#446874');
  bg.addColorStop(0.45, '#192a32');
  bg.addColorStop(0.85, '#0b1216');
  bg.addColorStop(1, '#05080a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // 镜心诡异幽青眼瞳纹章
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = '#7cf2ff';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ddebe8';
  ctx.beginPath();
  ctx.moveTo(-54, 0);
  ctx.quadraticCurveTo(0, -40, 54, 0);
  ctx.quadraticCurveTo(0, 40, -54, 0);
  ctx.closePath();
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.fillStyle = '#0c181d';
  ctx.beginPath();
  ctx.arc(0, 0, 21, 0, TWO_PI);
  ctx.fill();

  ctx.fillStyle = '#8ef8ff';
  ctx.beginPath();
  ctx.arc(6, -6, 6.5, 0, TWO_PI);
  ctx.fill();
  ctx.restore();

  // 锐利裂镜纹
  ctx.strokeStyle = 'rgba(220, 248, 255, 0.72)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(28, 34);
  ctx.lineTo(84, 108);
  ctx.lineTo(106, 152);
  ctx.lineTo(162, 214);
  ctx.moveTo(84, 108);
  ctx.lineTo(156, 74);
  ctx.moveTo(106, 152);
  ctx.lineTo(44, 196);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 魔鬼灌铅（loaded_six）黑金渗铅六点魔骰面贴图
 */
function createLoadedSixFaceTexture() {
  const s = 128;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, s, s);
  bg.addColorStop(0, '#2a2420');
  bg.addColorStop(0.5, '#191512');
  bg.addColorStop(1, '#362a1a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, s, s);

  // 古金嵌边
  ctx.strokeStyle = '#d4a34c';
  ctx.lineWidth = 6;
  ctx.strokeRect(5, 5, s - 10, s - 10);

  // 6 颗炽金凹点
  const xs = [36, 92];
  const ys = [30, 64, 98];
  for (const px of xs) {
    for (const py of ys) {
      const g = ctx.createRadialGradient(px - 2, py - 2, 1.5, px, py, 12);
      g.addColorStop(0, '#fff2bc');
      g.addColorStop(0.55, '#e8ae42');
      g.addColorStop(1, '#5c3c12');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, 11, 0, TWO_PI);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 移祸江东（curse_pass）焦黑赤纹羊皮卷轴纹理
 */
function createCurseScrollTexture() {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#3a2b1d');
  bg.addColorStop(0.5, '#523b26');
  bg.addColorStop(1, '#2a1c12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // 赤红咒印边条与符文线
  ctx.strokeStyle = '#b92e26';
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  ctx.strokeStyle = 'rgba(210, 56, 44, 0.78)';
  ctx.lineWidth = 2;
  for (let row = 0; row < 3; row++) {
    const y = 34 + row * 28;
    ctx.beginPath();
    ctx.moveTo(26, y);
    for (let x = 36; x < w - 28; x += 14) {
      ctx.lineTo(x, y + ((x + row * 7) % 3 === 0 ? -5 : 4));
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// 5. 对面暗影 👀 眼球实体（EyesEntity）
// ============================================================================

class EyesEntity {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.position.set(0, -0.95, -2.85);
    this.root.visible = false;
    scene.add(this.root);

    this.activePos = new THREE.Vector3(0, 1.48, -2.55);
    this.hiddenPos = new THREE.Vector3(0, -0.95, -2.85);

    this.summoned = false;
    this.mood = 'idle';
    this.lookTarget = new THREE.Vector3(0, 0.0, 0.5);
    this.attentionPlaque = false;
    this._attentionElapsed = 0;
    this._attentionBlinkCd = 0;
    this._currentYaw = 0;
    this._currentPitch = -0.18;

    this._blinkTimer = randRange(2.4, 4.8);
    this._blinkPhase = 0; // 0=open, >0 blinking
    this._blinkDuration = 0.17;
    this._shockTimer = 0;

    this._ownedGeos = [];
    this._ownedMats = [];
    this._ownedTex = [];
    this._tmpIrisColor = new THREE.Color();

    this._buildMeshes();
  }

  _trackGeo(g) {
    this._ownedGeos.push(g);
    return g;
  }

  _trackMat(m) {
    this._ownedMats.push(m);
    return m;
  }

  _buildMeshes() {
    const scleraTex = createEyeballCanvasTexture();
    this._ownedTex.push(scleraTex);

    this.scleraMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: scleraTex,
        color: 0xf4efe6,
        roughness: 0.12,
        metalness: 0.02,
        emissive: new THREE.Color(0x4a4035),
        emissiveIntensity: 0.62,
      })
    );

    this.irisMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x161210,
        roughness: 0.08,
        metalness: 0.12,
        emissive: new THREE.Color(0x0c0908),
        emissiveIntensity: 0.25,
      })
    );

    this.pupilMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x030303,
        roughness: 0.04,
        metalness: 0.15,
      })
    );

    this.catchlightMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfff2dc,
      })
    );

    this.lidMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x040303,
        roughness: 0.96,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    );

    const scleraGeo = this._trackGeo(new THREE.SphereGeometry(0.21, 28, 22));
    const irisGeo = this._trackGeo(new THREE.SphereGeometry(0.115, 22, 16, 0, TWO_PI, 0, Math.PI * 0.46));
    const pupilGeo = this._trackGeo(new THREE.SphereGeometry(0.082, 20, 14, 0, TWO_PI, 0, Math.PI * 0.42));
    const specGeo = this._trackGeo(new THREE.SphereGeometry(0.024, 10, 8));
    const specSmallGeo = this._trackGeo(new THREE.SphereGeometry(0.012, 8, 6));
    const upperLidGeo = this._trackGeo(new THREE.SphereGeometry(0.224, 24, 14, 0, TWO_PI, 0, Math.PI * 0.52));
    const lowerLidGeo = this._trackGeo(new THREE.SphereGeometry(0.222, 24, 14, 0, TWO_PI, Math.PI * 0.48, Math.PI * 0.52));

    this.eyes = [];
    const offsets = [-0.26, 0.26];

    for (let i = 0; i < 2; i++) {
      const socket = new THREE.Group();
      socket.position.set(offsets[i], 0, 0);
      // 略微扁椭圆轮廓（经典 👀 竖长神态）
      socket.scale.set(0.92, 1.15, 0.80);

      // 可独立追踪旋转的眼球内部组
      const eyeball = new THREE.Group();
      const sclera = new THREE.Mesh(scleraGeo, this.scleraMat);
      eyeball.add(sclera);

      const pupilGroup = new THREE.Group();
      pupilGroup.position.set(0, 0, 0.125);

      const iris = new THREE.Mesh(irisGeo, this.irisMat);
      iris.rotation.x = Math.PI * 0.5;
      iris.position.z = -0.015;
      pupilGroup.add(iris);

      const pupil = new THREE.Mesh(pupilGeo, this.pupilMat);
      pupil.rotation.x = Math.PI * 0.5;
      pupil.position.z = 0.022;
      pupilGroup.add(pupil);

      // 湿润双点高光（眼神灵动核心）
      const spec1 = new THREE.Mesh(specGeo, this.catchlightMat);
      spec1.position.set(-0.036, 0.038, 0.095);
      pupilGroup.add(spec1);

      const spec2 = new THREE.Mesh(specSmallGeo, this.catchlightMat);
      spec2.position.set(0.028, -0.026, 0.096);
      pupilGroup.add(spec2);

      eyeball.add(pupilGroup);
      socket.add(eyeball);

      // 上下暗影眼睑
      const upperLid = new THREE.Mesh(upperLidGeo, this.lidMat);
      upperLid.rotation.x = -0.78;
      socket.add(upperLid);

      const lowerLid = new THREE.Mesh(lowerLidGeo, this.lidMat);
      lowerLid.rotation.x = 0.72;
      socket.add(lowerLid);

      this.root.add(socket);
      this.eyes.push({
        side: i === 0 ? -1 : 1,
        socket,
        eyeball,
        pupilGroup,
        upperLid,
        lowerLid,
      });
    }

    // 暗处微弱轮廓灯（仅点亮眼球高光，不破坏漆黑背景）
    this.eyeLight = new THREE.PointLight(0xd9c2a2, 0.0, 2.2, 2.0);
    this.eyeLight.position.set(0, 0.25, 0.75);
    this.root.add(this.eyeLight);

    // 眼球右侧挂点（用于投影铭牌 UI 屏幕坐标）
    this.plaqueAnchorLocal = new THREE.Vector3(0.74, 0.02, 0.06);
  }

  setMood(mood) {
    const valid = ['idle', 'curious', 'smug', 'shocked', 'angry'];
    this.mood = valid.includes(mood) ? mood : 'idle';
    if (this.mood === 'shocked') {
      this._shockTimer = 0.45;
    }
  }

  setLookTarget(vec3) {
    this.lookTarget.copy(vec3);
  }

  setAttentionPlaque(active) {
    const next = Boolean(active);
    if (this.attentionPlaque === next) return;
    this.attentionPlaque = next;
    if (next) {
      this._attentionElapsed = 0;
      this._attentionBlinkCd = 0.24;
    }
  }

  triggerBlink() {
    if (this._blinkPhase <= 0) {
      this._blinkPhase = 0.001;
    }
  }

  update(dt, elapsed) {
    if (!this.root.visible) return;

    // 1. 情绪目标参数
    let upperOpen = -0.72;
    let lowerOpen = 0.72;
    let browTilt = 0.0;
    let pupilScale = 1.0;
    let headRoll = 0.0;
    let zBoost = 0.0;
    let irisEmissive = 0x0c0908;
    let irisEmissiveInt = 0.25;

    switch (this.mood) {
      case 'curious':
        upperOpen = -0.96;
        lowerOpen = 0.85;
        pupilScale = 1.14;
        headRoll = 0.11;
        zBoost = 0.14;
        break;
      case 'smug':
        upperOpen = -0.38;
        lowerOpen = 0.44;
        browTilt = -0.08;
        pupilScale = 0.90;
        headRoll = -0.06;
        break;
      case 'shocked':
        upperOpen = -1.16;
        lowerOpen = 1.05;
        pupilScale = 0.62;
        zBoost = -0.18;
        break;
      case 'angry':
        upperOpen = -0.44;
        lowerOpen = 0.56;
        browTilt = 0.34; // 内低外高 V 形怒眉
        pupilScale = 0.84;
        zBoost = 0.18;
        irisEmissive = 0x6e1410;
        irisEmissiveInt = 0.85;
        break;
      default:
        break;
    }

    // 2. 铭牌目光引导韵律（Diegetic Attention Gaze Cue）与自然随机眨眼
    let attentionFocus = 0;
    if (this.attentionPlaque) {
      this._attentionElapsed += dt;
      // 3.2s 呼吸周期：前 74% 坚定斜瞄右侧铭牌，后 26% 轻瞥回望玩家再果断瞄回铭牌
      const cycle = (this._attentionElapsed % 3.2) / 3.2;
      if (cycle < 0.74) {
        attentionFocus = 1.0;
      } else {
        const u = (cycle - 0.74) / 0.26;
        attentionFocus = 1.0 - 0.72 * Math.sin(u * Math.PI);
      }

      // 瞳孔微聚、上睑微扬、极轻向右侧铭牌偏头，直观传达“点我旁边这里”
      pupilScale *= lerp(0.96, 0.88, attentionFocus);
      upperOpen = Math.min(upperOpen, -0.78) - 0.06 * attentionFocus;
      headRoll -= 0.065 * attentionFocus;

      this._attentionBlinkCd -= dt;
      if (this._attentionBlinkCd <= 0 && this.mood !== 'shocked') {
        this.triggerBlink();
        this._attentionBlinkCd = randRange(2.9, 3.6);
        this._blinkTimer = randRange(3.2, 5.6);
      }
    }

    this._blinkTimer -= dt;
    if (this._blinkTimer <= 0 && this.mood !== 'shocked') {
      this._blinkPhase = 0.001;
      this._blinkTimer = randRange(2.4, 5.6);
    }

    let blinkAmount = 0;
    if (this._blinkPhase > 0) {
      this._blinkPhase += dt / this._blinkDuration;
      if (this._blinkPhase >= 1) {
        this._blinkPhase = 0;
      } else {
        blinkAmount = Math.sin(this._blinkPhase * Math.PI);
      }
    }

    // 3. 悬浮呼吸与微颤
    if (this.summoned) {
      const breathY = Math.sin(elapsed * 1.45) * 0.036;
      const swayX = Math.sin(elapsed * 0.68) * 0.035;
      let jitterX = 0;
      let jitterY = 0;
      if (this._shockTimer > 0) {
        this._shockTimer = Math.max(0, this._shockTimer - dt);
        const s = (this._shockTimer / 0.45) * 0.035;
        jitterX = (Math.random() - 0.5) * s;
        jitterY = (Math.random() - 0.5) * s;
      }

      this.root.position.x = damp(this.root.position.x, this.activePos.x + swayX + jitterX, 6, dt);
      this.root.position.y = damp(this.root.position.y, this.activePos.y + breathY + jitterY, 6, dt);
      this.root.position.z = damp(this.root.position.z, this.activePos.z + zBoost, 5, dt);
      this.root.rotation.z = damp(this.root.rotation.z, headRoll + Math.sin(elapsed * 0.85) * 0.02, 5, dt);
      this.eyeLight.intensity = damp(this.eyeLight.intensity, 0.95, 4, dt);
    }

    // 4. 实时视线追踪目标（铭牌注目引导优先于普通鼠标/骰子/卡牌追踪）
    let targetYaw;
    let targetPitch;
    let gazeLambda = 10;

    if (this.attentionPlaque) {
      // 指向眼睛右侧的铭牌局部锚点方向（plaqueAnchorLocal 位于 +X 右侧）
      const px = this.plaqueAnchorLocal.x;
      const py = this.plaqueAnchorLocal.y;
      const pz = Math.max(0.85, this.plaqueAnchorLocal.z + 0.92);
      const plaqueYaw = clamp(Math.atan2(px, pz), -0.60, 0.60);
      const plaquePitch = clamp(-Math.atan2(py, Math.hypot(px, pz)), -0.34, 0.42);

      const microYaw = Math.sin(elapsed * 2.1) * 0.018;
      const microPitch = Math.cos(elapsed * 1.65) * 0.014;
      targetYaw = clamp(lerp(0.14, plaqueYaw, attentionFocus) + microYaw, -0.60, 0.60);
      targetPitch = clamp(lerp(0.04, plaquePitch, attentionFocus) + microPitch, -0.34, 0.42);
      gazeLambda = 12.5;
    } else {
      const dx = this.lookTarget.x - this.root.position.x;
      const dy = this.lookTarget.y - this.root.position.y;
      const dz = Math.max(0.45, this.lookTarget.z - this.root.position.z);

      targetYaw = clamp(Math.atan2(dx, dz), -0.52, 0.52);
      targetPitch = clamp(-Math.atan2(dy, Math.hypot(dx, dz)), -0.34, 0.42);
    }

    this._currentYaw = damp(this._currentYaw, targetYaw, gazeLambda, dt);
    this._currentPitch = damp(this._currentPitch, targetPitch, gazeLambda, dt);

    // 更新虹膜微光（零每帧堆分配）
    this._tmpIrisColor.setHex(irisEmissive);
    this.irisMat.emissive.lerp(this._tmpIrisColor, 1 - Math.exp(-8 * dt));
    this.irisMat.emissiveIntensity = damp(this.irisMat.emissiveIntensity, irisEmissiveInt, 8, dt);

    for (let i = 0; i < this.eyes.length; i++) {
      const e = this.eyes[i];
      // 微弱立体会聚（斗鸡感微调）
      const conv = -e.side * 0.04;
      e.eyeball.rotation.y = clamp(this._currentYaw + conv, -0.64, 0.64);
      e.eyeball.rotation.x = this._currentPitch;

      const curS = damp(e.pupilGroup.scale.x, pupilScale, 9, dt);
      e.pupilGroup.scale.setScalar(curS);

      const lidUpperTarget = lerp(upperOpen, 0.08, blinkAmount);
      const lidLowerTarget = lerp(lowerOpen, -0.06, blinkAmount);
      e.upperLid.rotation.x = damp(e.upperLid.rotation.x, lidUpperTarget, 22, dt);
      e.lowerLid.rotation.x = damp(e.lowerLid.rotation.x, lidLowerTarget, 22, dt);
      e.upperLid.rotation.z = damp(e.upperLid.rotation.z, e.side * browTilt, 10, dt);
    }
  }

  getAnchorScreenPos(camera, width, height) {
    if (!this.root.visible || !this.summoned) {
      return { x: width * 0.58, y: height * 0.22, nx: 0.58, ny: 0.22, visible: false };
    }
    this.root.updateMatrixWorld(true);
    const worldPt = this.plaqueAnchorLocal.clone().applyMatrix4(this.root.matrixWorld);
    const projected = worldPt.project(camera);
    const inFront = projected.z >= -1 && projected.z <= 1;
    const nx = (projected.x + 1) * 0.5;
    const ny = (1 - projected.y) * 0.5;
    return {
      x: nx * width,
      y: ny * height,
      nx,
      ny,
      visible: inFront && nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1,
    };
  }

  dispose() {
    for (const g of this._ownedGeos) g.dispose();
    for (const m of this._ownedMats) m.dispose();
    for (const t of this._ownedTex) t.dispose();
    this._ownedGeos.length = 0;
    this._ownedMats.length = 0;
    this._ownedTex.length = 0;
  }
}

// ============================================================================
// 6. 雕刻 3D 头骨骰盅（SkullCup）
// ============================================================================

class SkullCup {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.visible = false;
    scene.add(this.root);

    this.visual = new THREE.Group();
    this.root.add(this.visual);

    this.interactive = false;
    this.hovered = false;
    this.busy = false;
    this.owner = 'player';

    // 骰子散落区上方、右后桌沿外。只有倾倒时才恢复完整尺寸。
    this.restScale = 0.66;
    this.playerRestPos = new THREE.Vector3(3.04, 1.40, -1.04);
    this.opponentRestPos = new THREE.Vector3(3.30, 1.25, -1.72);
    this.root.position.copy(this.playerRestPos);
    this.hiddenPos = new THREE.Vector3(2.85, 1.85, -3.45);

    this._ownedGeos = [];
    this._ownedMats = [];
    this.pickTargets = [];

    this._buildSkullMesh();
  }

  _trackGeo(g) {
    this._ownedGeos.push(g);
    return g;
  }

  _trackMat(m) {
    this._ownedMats.push(m);
    return m;
  }

  _buildSkullMesh() {
    const bonePBR = createSkullBonePBRTextures();

    this.boneMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: bonePBR.map,
        normalMap: bonePBR.normalMap,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughnessMap: bonePBR.roughnessMap,
        roughness: 0.76,
        metalness: 0.06,
        emissive: new THREE.Color(0xc89a3d),
        emissiveIntensity: 0.0,
      })
    );

    const cavityMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x070504,
        roughness: 0.96,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    );

    const brassRimMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7b5e2e,
        roughness: 0.36,
        metalness: 0.78,
        emissive: new THREE.Color(0xc89a3d),
        emissiveIntensity: 0.06,
      })
    );
    this.brassRimMat = brassRimMat;

    // 1. 雕刻人骨主颅腔
    const craniumGeo = this._trackGeo(buildSculptedCraniumGeometry());
    const cranium = new THREE.Mesh(craniumGeo, this.boneMat);
    cranium.castShadow = true;
    cranium.receiveShadow = true;
    cranium.userData.isSkull = true;
    this.visual.add(cranium);
    this.pickTargets.push(cranium);

    // 2. 深邃漆黑内颅衬壳（与外颅底部齐平，倾斜倒骰时可见内部暗影空间）
    const innerShellGeo = this._trackGeo(new THREE.SphereGeometry(0.49, 20, 14, 0, TWO_PI, 0, Math.PI * 0.72));
    const innerShell = new THREE.Mesh(innerShellGeo, cavityMat);
    innerShell.scale.set(0.80, 0.99, 1.02);
    this.visual.add(innerShell);

    // 3. 深陷暗黑眼窝内底
    const socketGeo = this._trackGeo(new THREE.SphereGeometry(0.125, 16, 12));
    for (const sx of [-0.185, 0.185]) {
      const sock = new THREE.Mesh(socketGeo, cavityMat);
      sock.position.set(sx, -0.015, 0.42);
      sock.scale.set(1.05, 0.92, 0.55);
      this.visual.add(sock);
    }

    // 4. 倒三角鼻腔暗影 + 鼻中隔骨片
    const noseHoleGeo = this._trackGeo(new THREE.ConeGeometry(0.068, 0.145, 3));
    const noseHole = new THREE.Mesh(noseHoleGeo, cavityMat);
    noseHole.position.set(0, -0.145, 0.485);
    noseHole.rotation.x = 0.18;
    this.visual.add(noseHole);

    const septumGeo = this._trackGeo(new THREE.BoxGeometry(0.016, 0.11, 0.05));
    const septum = new THREE.Mesh(septumGeo, this.boneMat);
    septum.position.set(0, -0.15, 0.50);
    this.visual.add(septum);

    // 5. 上颌骨缘与雕刻上齿弓（6 颗独立骨齿沿下颌前沿探出）
    const toothGeo = this._trackGeo(new THREE.BoxGeometry(0.054, 0.105, 0.048));
    for (let t = 0; t < 6; t++) {
      const frac = (t - 2.5) / 2.5; // -1 .. +1
      const ang = frac * 0.58;
      const tooth = new THREE.Mesh(toothGeo, this.boneMat);
      tooth.position.set(
        Math.sin(ang) * 0.255,
        -0.415 - (1 - Math.abs(frac)) * 0.014,
        Math.cos(ang) * 0.34 + 0.14
      );
      tooth.rotation.y = ang;
      tooth.castShadow = true;
      this.visual.add(tooth);
    }

    // 6. 骰盅底部古铜包边环（与颅底敞口 y=-0.371 精准齐平）
    const rimGeo = this._trackGeo(new THREE.TorusGeometry(0.382, 0.025, 12, 32));
    const rim = new THREE.Mesh(rimGeo, brassRimMat);
    rim.rotation.x = Math.PI * 0.5;
    rim.position.set(0, -0.374, 0.01);
    rim.scale.set(0.96, 1.21, 1.0);
    rim.castShadow = true;
    this.visual.add(rim);

    // 7. 不可见宽容点击球（提升射线点选体验）
    const hitGeo = this._trackGeo(new THREE.SphereGeometry(0.66, 12, 10));
    const hitMat = this._trackMat(new THREE.MeshBasicMaterial({ visible: false }));
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.userData.isSkull = true;
    this.visual.add(hitMesh);
    this.pickTargets.push(hitMesh);

    // 8. 古金光环随头骨悬停在桌外
    const auraGeo = this._trackGeo(new THREE.PlaneGeometry(1.38, 1.38));
    this.auraMat = this._trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(0xdcb056) },
          uOpacity: { value: 0.0 },
          uTime: { value: 0 },
          uPulse: { value: 0 },
        },
        vertexShader: DIE_RING_VERT,
        fragmentShader: DIE_RING_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.auraMesh = new THREE.Mesh(auraGeo, this.auraMat);
    this.auraMesh.rotation.x = -Math.PI * 0.5;
    this.auraMesh.scale.setScalar(this.restScale);
    this.auraMesh.visible = false;
    this.scene.add(this.auraMesh);
  }

  getMouthWorldPosition(out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    out.set(0, -0.38, 0.02).applyMatrix4(this.root.matrixWorld);
    return out;
  }

  update(dt, elapsed) {
    if (!this.root.visible) {
      this.auraMesh.visible = false;
      return;
    }

    this.auraMat.uniforms.uTime.value = elapsed;

    // 悬停放大与古金微光
    const targetScale = this.interactive && this.hovered && !this.busy ? 1.11 : 1.0;
    const s = damp(this.visual.scale.x, targetScale, 12, dt);
    this.visual.scale.setScalar(s);

    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.1);
    const targetEmissive = this.interactive && !this.busy ? (this.hovered ? 0.34 : 0.12 + pulse * 0.08) : 0.0;
    this.boneMat.emissiveIntensity = damp(this.boneMat.emissiveIntensity, targetEmissive, 10, dt);
    this.brassRimMat.emissiveIntensity = damp(
      this.brassRimMat.emissiveIntensity,
      this.interactive && !this.busy ? (this.hovered ? 0.65 : 0.28 + pulse * 0.15) : 0.05,
      10,
      dt
    );

    if (!this.busy) {
      const basePos = this.owner === 'opponent' ? this.opponentRestPos : this.playerRestPos;
      const bob = Math.sin(elapsed * 2.15) * (this.interactive ? 0.06 : 0.03);
      this.visual.position.y = damp(this.visual.position.y, bob, 8, dt);
      const idleYaw = this.owner === 'opponent' ? -0.38 : -0.58;
      this.visual.rotation.y = damp(this.visual.rotation.y, idleYaw + Math.sin(elapsed * 1.1) * 0.07, 6, dt);
      this.visual.rotation.x = damp(this.visual.rotation.x, this.interactive ? 0.08 : 0.04, 6, dt);
      this.visual.rotation.z = damp(this.visual.rotation.z, 0, 6, dt);

      const showAura = this.interactive && this.owner === 'player';
      this.auraMesh.visible = showAura;
      if (showAura) {
        this.auraMesh.position.copy(this.root.position);
        this.auraMesh.position.y -= 0.36;
        this.auraMat.uniforms.uOpacity.value = damp(
          this.auraMat.uniforms.uOpacity.value,
          this.hovered ? 0.85 : 0.42 + pulse * 0.18,
          10,
          dt
        );
      } else {
        this.auraMat.uniforms.uOpacity.value = damp(this.auraMat.uniforms.uOpacity.value, 0, 12, dt);
      }
      // 柔和回归待机坐标
      if (this.interactive && this.owner === 'player') {
        this.root.position.x = damp(this.root.position.x, basePos.x, 4, dt);
        this.root.position.y = damp(this.root.position.y, basePos.y, 4, dt);
        this.root.position.z = damp(this.root.position.z, basePos.z, 4, dt);
      }
    } else {
      this.visual.position.y = damp(this.visual.position.y, 0, 16, dt);
      this.auraMat.uniforms.uOpacity.value = damp(this.auraMat.uniforms.uOpacity.value, 0, 14, dt);
      if (this.auraMat.uniforms.uOpacity.value < 0.01) this.auraMesh.visible = false;
    }
  }

  dispose() {
    for (const g of this._ownedGeos) g.dispose();
    for (const m of this._ownedMats) m.dispose();
    this._ownedGeos.length = 0;
    this._ownedMats.length = 0;
  }
}

// ============================================================================
// 7. OBB 3D 刚体物理辅助（SAT 15 轴分离检测 + 精确顶面点数读数）
// ============================================================================

const _satAxisA = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _satAxisB = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _satDiff = new THREE.Vector3();
const _satCross = new THREE.Vector3();
const _satBestNormal = new THREE.Vector3();
const _tmpV1 = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _tmpV3 = new THREE.Vector3();
const _tmpQ = new THREE.Quaternion();
const _tmpMat4 = new THREE.Matrix4();

function readDieTopFaceValue(quat) {
  let bestVal = 1;
  let bestY = -Infinity;
  for (let i = 0; i < 6; i++) {
    _tmpV1.copy(DICE_FACE_DEFS[i].normal).applyQuaternion(quat);
    if (_tmpV1.y > bestY) {
      bestY = _tmpV1.y;
      bestVal = DICE_FACE_DEFS[i].value;
    }
  }
  return { value: bestVal, alignment: bestY };
}

/**
 * 计算保持当前水平朝向（Yaw）的纯平面着陆四元数
 */
function computeFlatAlignedQuaternion(quat, value) {
  const baseUp = VALUE_TO_UP_QUAT[value] || VALUE_TO_UP_QUAT[1];
  // 读取当前局部 +X 或 +Z 经 quat 后的水平投影以保留自然停靠角度
  // 更稳健：求把当前顶面法线旋转到 +Y 的最短增量四元数 qAlign，再乘以 quat！
  let topLocal = DICE_FACE_DEFS[0].normal;
  for (let i = 0; i < 6; i++) {
    if (DICE_FACE_DEFS[i].value === value) {
      topLocal = DICE_FACE_DEFS[i].normal;
      break;
    }
  }
  const worldTop = _tmpV1.copy(topLocal).applyQuaternion(quat).normalize();
  if (worldTop.y < -0.999) {
    return baseUp.clone();
  }
  const qAlign = new THREE.Quaternion().setFromUnitVectors(worldTop, UP_VEC);
  return qAlign.multiply(quat).normalize();
}

/**
 * 两个等尺寸立方体 OBB 的精确 15 轴 SAT 碰撞检测
 * 若相交，返回 { normal (由 A 指向 B), penetration, contactPoint }；否则 null
 */
function collideCubeOBB(posA, quatA, posB, quatB, halfExt) {
  // 包围球快速剔除（立方体半对角线 = halfExt * sqrt(3) ≈ 1.732 * halfExt）
  _satDiff.subVectors(posB, posA);
  const maxDist = halfExt * 3.5;
  const distSq = _satDiff.lengthSq();
  if (distSq > maxDist * maxDist) return null;

  _satAxisA[0].set(1, 0, 0).applyQuaternion(quatA);
  _satAxisA[1].set(0, 1, 0).applyQuaternion(quatA);
  _satAxisA[2].set(0, 0, 1).applyQuaternion(quatA);

  _satAxisB[0].set(1, 0, 0).applyQuaternion(quatB);
  _satAxisB[1].set(0, 1, 0).applyQuaternion(quatB);
  _satAxisB[2].set(0, 0, 1).applyQuaternion(quatB);

  let minOverlap = Infinity;
  let foundAxis = false;

  const testAxis = (axis) => {
    const lenSq = axis.lengthSq();
    if (lenSq < 1e-6) return true;
    const invLen = 1 / Math.sqrt(lenSq);
    const ax = axis.x * invLen;
    const ay = axis.y * invLen;
    const az = axis.z * invLen;

    const projA =
      halfExt *
      (Math.abs(ax * _satAxisA[0].x + ay * _satAxisA[0].y + az * _satAxisA[0].z) +
        Math.abs(ax * _satAxisA[1].x + ay * _satAxisA[1].y + az * _satAxisA[1].z) +
        Math.abs(ax * _satAxisA[2].x + ay * _satAxisA[2].y + az * _satAxisA[2].z));

    const projB =
      halfExt *
      (Math.abs(ax * _satAxisB[0].x + ay * _satAxisB[0].y + az * _satAxisB[0].z) +
        Math.abs(ax * _satAxisB[1].x + ay * _satAxisB[1].y + az * _satAxisB[1].z) +
        Math.abs(ax * _satAxisB[2].x + ay * _satAxisB[2].y + az * _satAxisB[2].z));

    const dist = Math.abs(_satDiff.x * ax + _satDiff.y * ay + _satDiff.z * az);
    const overlap = projA + projB - dist;
    if (overlap <= 0) return false;

    if (overlap < minOverlap) {
      minOverlap = overlap;
      _satBestNormal.set(ax, ay, az);
      if (_satDiff.dot(_satBestNormal) < 0) _satBestNormal.negate();
      foundAxis = true;
    }
    return true;
  };

  for (let i = 0; i < 3; i++) {
    if (!testAxis(_satAxisA[i])) return null;
  }
  for (let j = 0; j < 3; j++) {
    if (!testAxis(_satAxisB[j])) return null;
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      _satCross.crossVectors(_satAxisA[i], _satAxisB[j]);
      if (!testAxis(_satCross)) return null;
    }
  }

  if (!foundAxis) return null;

  // 估算支撑接触中点（由 A 沿 normal 的最远点与 B 沿 -normal 的最远点取中）
  const supportA = _tmpV1.copy(posA);
  for (let i = 0; i < 3; i++) {
    const sign = _satBestNormal.dot(_satAxisA[i]) >= 0 ? 1 : -1;
    supportA.addScaledVector(_satAxisA[i], sign * halfExt);
  }
  const supportB = _tmpV2.copy(posB);
  for (let j = 0; j < 3; j++) {
    const sign = _satBestNormal.dot(_satAxisB[j]) >= 0 ? -1 : 1;
    supportB.addScaledVector(_satAxisB[j], sign * halfExt);
  }

  const contactPoint = _tmpV3.addVectors(supportA, supportB).multiplyScalar(0.5);
  return {
    normal: _satBestNormal.clone(),
    penetration: minOverlap,
    contactPoint: contactPoint.clone(),
  };
}

// ============================================================================
// 8. 纯 3D 交互式三层暗黑商店角落（ShopAlcove）
// ============================================================================

const SHOP_CAB_W = 3.85;
const SHOP_CAB_H = 2.68;
const SHOP_CAB_D = 0.82;
const SHOP_SHELF_THICK = 0.076;
const SHOP_SHELF_YS = [0.28, 1.08, 1.88]; // 0: 底层焚牌炉, 1: 中层禁忌器, 2: 上层塔罗牌
const SHOP_SLOT_XS = [-1.08, 0.0, 1.08];

const DEFAULT_SHOP_PREVIEW_STOCK = {
  cards: [
    { id: 'blood_eye', motif: 'blood_eye', kind: 'buff', name: '赤瞳之眷', price: 7, purchased: false },
    { id: 'crimson_crown', motif: 'crimson_crown', kind: 'buff', name: '状元加冕', price: 12, purchased: false },
    { id: 'last_flame', motif: 'last_flame', kind: 'buff', name: '余烬孤注', price: 10, purchased: false },
  ],
  items: [
    { id: 'peep_mirror', motif: 'peep_mirror', name: '窥视之镜', shortTag: '偷看 1 张暗牌', price: 5, purchased: false },
    { id: 'loaded_six', motif: 'loaded_six', name: '魔鬼灌铅', shortTag: '全骰翻为 6 点', price: 11, purchased: false },
    { id: 'force_reroll', motif: 'force_reroll', name: '掀桌重摇', shortTag: '重摇对手本轮得分', price: 9, purchased: false },
  ],
  burn: {
    price: 5,
    maxUses: 1,
    usedCount: 0,
    canBurn: true,
    title: '黑焰焚牌',
    description: '将手牌中任意 1 张牌投入黑焰永久销毁。',
  },
};

class ShopAlcove {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.position.copy(SHOP_CENTER);
    this.root.rotation.y = SHOP_ROT_Y;
    scene.add(this.root);

    // 静态货架资源（dispose 时统一销毁，不触碰 art-assets 全局缓存）
    this._ownedGeos = [];
    this._ownedMats = [];
    this._ownedTex = [];

    // 动态商品资源（每次 populateGoods 原地重建销毁）
    this._dynamicGeos = [];
    this._dynamicMats = [];
    this._dynamicTex = [];

    // 独立特效组与飞行粒子/购买动画任务（不受 populateGoods 刷新打断）
    this.goodsGroup = new THREE.Group();
    this.root.add(this.goodsGroup);
    this.fxGroup = new THREE.Group();
    this.root.add(this.fxGroup);
    this._fxTasks = [];

    this._entries = new Map(); // key -> entry record
    this._pickMeshes = [];
    this._hoveredKey = null;

    this._candleFlames = [];
    this._brazierFlames = [];
    this._brazierEmbers = null;
    this._burnExhausted = false;
    this._burnFxTimer = 0;
    this._shopGoldPulse = 0;

    this._isFocused = false;
    this.lightTargetIntensity = 4.5;
    this.fillTargetIntensity = 0.35;

    this._tmpColor = new THREE.Color();
    this._burnColorCrimson = new THREE.Color(0xff2210);
    this._tmpWorld = new THREE.Vector3();

    this._buildAlcove();
    this.populateGoods(DEFAULT_SHOP_PREVIEW_STOCK, { gold: 20, itemSlotsFull: false });
  }

  _trackGeo(g) {
    this._ownedGeos.push(g);
    return g;
  }

  _trackMat(m) {
    this._ownedMats.push(m);
    return m;
  }

  _trackTex(t) {
    this._ownedTex.push(t);
    return t;
  }

  _trackDynGeo(g) {
    this._dynamicGeos.push(g);
    return g;
  }

  _trackDynMat(m) {
    this._dynamicMats.push(m);
    return m;
  }

  _trackDynTex(t) {
    this._dynamicTex.push(t);
    return t;
  }

  _buildAlcove() {
    const cabPBR = createShopCabinetPBRTextures();
    this._cabinetMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: cabPBR.map,
        normalMap: cabPBR.normalMap,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: cabPBR.roughnessMap,
        roughness: 0.86,
        metalness: 0.16,
      })
    );

    this._ironMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2a2422,
        roughness: 0.52,
        metalness: 0.78,
      })
    );

    this._brassMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9c793e,
        roughness: 0.34,
        metalness: 0.82,
      })
    );

    this._velvetMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x451412,
        roughness: 0.92,
        metalness: 0.04,
      })
    );

    this._cardEdgeMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb48e48,
        roughness: 0.32,
        metalness: 0.78,
        emissive: new THREE.Color(0x4d3512),
        emissiveIntensity: 0.16,
      })
    );

    this._plaqueBackingMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b2c1a,
        roughness: 0.44,
        metalness: 0.72,
      })
    );

    // 预构建共享静态微缩几何与程序化遗物细节贴图（零重复开销、零泄漏）
    this._shopCardGeo = this._trackGeo(new THREE.BoxGeometry(0.40, 0.60, 0.018));
    this._shopRingGeo = this._trackGeo(new THREE.PlaneGeometry(0.76, 0.76));
    this._burnRingGeo = this._trackGeo(new THREE.PlaneGeometry(1.18, 1.18));
    this._miniDieGeo = this._trackGeo(buildChamferedDieGeometry());
    this._miniCraniumGeo = this._trackGeo(buildSculptedCraniumGeometry());

    this._innerFlameTex = this._trackTex(createShopFlameTexture('inner'));
    this._outerFlameTex = this._trackTex(createShopFlameTexture('outer'));
    this._mirrorFaceTex = this._trackTex(createPeepMirrorFaceTexture());
    this._loadedSixTex = this._trackTex(createLoadedSixFaceTexture());
    this._curseScrollTex = this._trackTex(createCurseScrollTexture());

    const W = SHOP_CAB_W;
    const H = SHOP_CAB_H;
    const D = SHOP_CAB_D;

    // 1. 三层暗黑焦木铁货架主体（W = 3.85, H = 2.68, D = 0.82）
    const backBoard = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(W, H, 0.08)), this._cabinetMat);
    backBoard.position.set(0, H * 0.5, -D * 0.5 + 0.04);
    backBoard.receiveShadow = true;
    this.root.add(backBoard);

    const lining = this._trackMat(new THREE.MeshStandardMaterial({
      map: this._trackTex(createShelfLining()),
      normalMap: createFeltPBRTextures().normalMap,
      roughness: 0.98,
    }));
    const liningGeo = this._trackGeo(new THREE.PlaneGeometry(W - 0.24, 0.74));
    for (const sy of SHOP_SHELF_YS.slice(1)) {
      const panel = new THREE.Mesh(liningGeo, lining);
      panel.position.set(0, sy + 0.4, -D * 0.5 + 0.085);
      this.root.add(panel);
    }

    // 左右厚侧立板
    const sideGeo = this._trackGeo(new THREE.BoxGeometry(0.14, H, D));
    const cornerBarGeo = this._trackGeo(new THREE.BoxGeometry(0.036, H, 0.036));
    for (const sx of [-W * 0.5 + 0.07, W * 0.5 - 0.07]) {
      const side = new THREE.Mesh(sideGeo, this._cabinetMat);
      side.position.set(sx, H * 0.5, 0);
      side.receiveShadow = true;
      this.root.add(side);

      // 侧柱锻铁角条
      const cornerBar = new THREE.Mesh(cornerBarGeo, this._ironMat);
      cornerBar.position.set(sx + (sx < 0 ? -0.056 : 0.056), H * 0.5, D * 0.5 - 0.01);
      this.root.add(cornerBar);
    }

    // 底部底座与顶部厚檐
    const plinth = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(W + 0.16, 0.22, D + 0.10)), this._cabinetMat);
    plinth.position.set(0, 0.11, 0.02);
    this.root.add(plinth);

    const crown = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(W + 0.26, 0.16, D + 0.16)), this._cabinetMat);
    crown.position.set(0, H + 0.06, 0.04);
    this.root.add(crown);

    const crownTrim = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(W + 0.28, 0.028, 0.03)), this._brassMat);
    crownTrim.position.set(0, H + 0.02, D * 0.5 + 0.115);
    this.root.add(crownTrim);

    // 三层搁板（y = 0.28, 1.08, 1.88）+ 前沿锻铁护条 + 左前缘 3D 蚀刻古铜层标铭牌
    const shelfGeo = this._trackGeo(new THREE.BoxGeometry(W - 0.18, SHOP_SHELF_THICK, D - 0.05));
    const ironStripGeo = this._trackGeo(new THREE.BoxGeometry(W - 0.14, 0.042, 0.026));
    const tierPlaqueGeo = this._trackGeo(new THREE.BoxGeometry(0.32, 0.134, 0.02));
    const tierLabels = ['焚牌炉', '禁忌器', '塔罗牌'];
    const filletGeo = this._trackGeo(new THREE.BoxGeometry(W - 0.14, 0.009, 0.018));

    for (let i = 0; i < SHOP_SHELF_YS.length; i++) {
      const sy = SHOP_SHELF_YS[i];
      const board = new THREE.Mesh(shelfGeo, this._cabinetMat);
      board.position.set(0, sy, 0.01);
      board.receiveShadow = true;
      this.root.add(board);

      const strip = new THREE.Mesh(ironStripGeo, this._ironMat);
      strip.position.set(0, sy, D * 0.5 - 0.012);
      this.root.add(strip);
      for (const offset of [-0.032, 0.032]) {
        const edge = new THREE.Mesh(filletGeo, this._brassMat);
        edge.position.set(0, sy + offset, D * 0.5 - 0.005);
        this.root.add(edge);
      }

      // 左前缘 3D 蚀刻古铜层标铭牌（精确避开槽位 0 价签）
      const tierTex = this._trackTex(
        createBronzePlaqueTexture(tierLabels[i], {
          width: 208,
          height: 84,
          variant: 'tier',
          fontSize: 38,
        })
      );
      const tierFaceMat = this._trackMat(
        new THREE.MeshStandardMaterial({
          map: tierTex,
          roughness: 0.42,
          metalness: 0.36,
          emissive: new THREE.Color(0x5a4018),
          emissiveIntensity: 0.24,
        })
      );
      const tierPlaque = new THREE.Mesh(tierPlaqueGeo, [
        this._plaqueBackingMat,
        this._plaqueBackingMat,
        this._plaqueBackingMat,
        this._plaqueBackingMat,
        tierFaceMat,
        this._plaqueBackingMat,
      ]);
      tierPlaque.position.set(-1.73, sy, D * 0.5 + 0.016);
      tierPlaque.rotation.x = -0.06;
      this.root.add(tierPlaque);
    }

    // 暗黑地面延展至虚空
    const floorStub = new THREE.Mesh(
      this._trackGeo(new THREE.PlaneGeometry(8.2, 5.4)),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x0b0806, roughness: 0.95, metalness: 0.02 }))
    );
    floorStub.rotation.x = -Math.PI * 0.5;
    floorStub.position.set(0, 0.0, 0.95);
    this.root.add(floorStub);

    // 2. 下层常驻宏伟 3D 黑焰焚厄铜炉与两侧融蜡跳动烛台
    this._buildBrazierAltar();

    // 3. 商店悬吊暖光灯具 + 聚光灯（聚焦 22.0）+ 柔前补光 + 体积光锥 + 飘尘
    this._buildShopLightingAndAtmosphere();
  }

  _buildBrazierAltar() {
    const sy = SHOP_SHELF_YS[0] + SHOP_SHELF_THICK * 0.5; // 0.318
    const brazierGroup = new THREE.Group();
    brazierGroup.position.set(0, sy, 0.06);
    this.root.add(brazierGroup);
    this._brazierGroup = brazierGroup;

    // 铜炉三足底盘与雕塑炉体（LatheGeometry 宽口暗金黑铁炉）
    const baseRing = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.28, 0.33, 0.045, 20)), this._ironMat);
    baseRing.position.y = 0.022;
    brazierGroup.add(baseRing);

    const legGeo = this._trackGeo(new THREE.BoxGeometry(0.065, 0.14, 0.07));
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * TWO_PI + Math.PI * 0.16;
      const leg = new THREE.Mesh(legGeo, this._brassMat);
      leg.position.set(Math.cos(ang) * 0.23, 0.085, Math.sin(ang) * 0.23);
      leg.rotation.y = -ang;
      leg.rotation.z = 0.22;
      brazierGroup.add(leg);
    }

    const bowlProfile = [
      new THREE.Vector2(0.0, 0.08),
      new THREE.Vector2(0.18, 0.09),
      new THREE.Vector2(0.29, 0.15),
      new THREE.Vector2(0.34, 0.24),
      new THREE.Vector2(0.32, 0.31),
      new THREE.Vector2(0.37, 0.345),
      new THREE.Vector2(0.34, 0.365),
      new THREE.Vector2(0.28, 0.33),
      new THREE.Vector2(0.26, 0.25),
    ];
    const bowlMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b2c20,
        roughness: 0.48,
        metalness: 0.78,
      })
    );
    const bowl = new THREE.Mesh(this._trackGeo(new THREE.LatheGeometry(bowlProfile, 28)), bowlMat);
    brazierGroup.add(bowl);

    // 炉口古铜宽边与两侧耳环
    const lipRing = new THREE.Mesh(this._trackGeo(new THREE.TorusGeometry(0.35, 0.022, 10, 28)), this._brassMat);
    lipRing.rotation.x = Math.PI * 0.5;
    lipRing.position.y = 0.345;
    brazierGroup.add(lipRing);

    const handleGeo = this._trackGeo(new THREE.TorusGeometry(0.065, 0.014, 8, 16));
    for (const sx of [-0.36, 0.36]) {
      const handle = new THREE.Mesh(handleGeo, this._brassMat);
      handle.position.set(sx, 0.26, 0);
      handle.rotation.y = Math.PI * 0.5;
      brazierGroup.add(handle);
    }

    // 炉内灼热碳床与不规则余烬块
    this._emberMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3a1008,
        emissive: new THREE.Color(0xff4a16),
        emissiveIntensity: 1.9,
        roughness: 0.82,
      })
    );
    const emberDisc = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.28, 0.24, 0.05, 18)), this._emberMat);
    emberDisc.position.y = 0.31;
    brazierGroup.add(emberDisc);

    const coalGeo = this._trackGeo(new THREE.DodecahedronGeometry(0.065, 0));
    const coalOffsets = [
      [-0.12, 0.34, 0.05],
      [0.11, 0.345, 0.06],
      [0.0, 0.355, -0.04],
      [-0.06, 0.335, -0.10],
      [0.09, 0.335, -0.09],
    ];
    for (let i = 0; i < coalOffsets.length; i++) {
      const [cx, cy, cz] = coalOffsets[i];
      const coal = new THREE.Mesh(coalGeo, this._emberMat);
      coal.position.set(cx, cy, cz);
      coal.rotation.set(i * 1.1, i * 0.8, i * 0.5);
      coal.scale.set(1.1, 0.72, 1.0);
      brazierGroup.add(coal);
    }

    // 多层半透明黑红/橙金跳动火焰片（外层黑红冥焰 + 内层炽金橙芯）
    const flamePlaneGeo = this._trackGeo(new THREE.PlaneGeometry(0.38, 0.48));
    flamePlaneGeo.translate(0, 0.21, 0); // 底部锚点对齐炉口

    const flameConfigs = [
      { mode: 'outer', x: 0, z: 0, rotY: 0.0, sx: 1.18, sy: 1.12, phase: 0.0 },
      { mode: 'outer', x: -0.05, z: 0.03, rotY: 0.95, sx: 0.96, sy: 1.04, phase: 1.6 },
      { mode: 'outer', x: 0.05, z: -0.02, rotY: -0.92, sx: 0.96, sy: 1.02, phase: 3.1 },
      { mode: 'inner', x: 0, z: 0.015, rotY: 0.32, sx: 0.78, sy: 0.88, phase: 0.7 },
      { mode: 'inner', x: -0.04, z: 0.02, rotY: -0.58, sx: 0.64, sy: 0.76, phase: 2.3 },
      { mode: 'inner', x: 0.04, z: 0.02, rotY: 1.25, sx: 0.62, sy: 0.72, phase: 4.1 },
    ];
    for (let i = 0; i < flameConfigs.length; i++) {
      const cfg = flameConfigs[i];
      const isOuter = cfg.mode === 'outer';
      const fMat = this._trackMat(
        new THREE.MeshBasicMaterial({
          map: isOuter ? this._outerFlameTex : this._innerFlameTex,
          color: new THREE.Color(isOuter ? 0xd93a24 : 0xffcc70),
          transparent: true,
          opacity: isOuter ? 0.78 : 0.92,
          depthWrite: false,
          blending: isOuter ? THREE.NormalBlending : THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        })
      );
      const mesh = new THREE.Mesh(flamePlaneGeo, fMat);
      mesh.position.set(cfg.x, 0.31, cfg.z);
      mesh.rotation.y = cfg.rotY;
      mesh.renderOrder = isOuter ? 3 : 4;
      brazierGroup.add(mesh);
      this._brazierFlames.push({
        mesh,
        mat: fMat,
        isOuter,
        baseSx: cfg.sx,
        baseSy: cfg.sy,
        phase: cfg.phase,
      });
    }

    // 炉口持续上升火星粒子（36 颗）
    const emberCount = 36;
    const ePos = new Float32Array(emberCount * 3);
    const eMeta = [];
    for (let i = 0; i < emberCount; i++) {
      const angle = randRange(0, TWO_PI);
      const rad = randRange(0.02, 0.22);
      const life = randRange(0, 1);
      eMeta.push({
        baseX: Math.cos(angle) * rad,
        baseZ: Math.sin(angle) * rad,
        life,
        speed: randRange(0.45, 0.95),
        swirl: randRange(-2.2, 2.2),
        amp: randRange(0.03, 0.08),
      });
      ePos[i * 3] = eMeta[i].baseX;
      ePos[i * 3 + 1] = 0.34 + life * 0.44;
      ePos[i * 3 + 2] = eMeta[i].baseZ;
    }
    const eGeo = this._trackGeo(new THREE.BufferGeometry());
    eGeo.setAttribute('position', new THREE.BufferAttribute(ePos, 3));
    const eMat = this._trackMat(
      new THREE.PointsMaterial({
        color: 0xff8c38,
        size: 0.034,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      })
    );
    const ePts = new THREE.Points(eGeo, eMat);
    ePts.renderOrder = 5;
    brazierGroup.add(ePts);
    this._brazierEmbers = { geo: eGeo, mat: eMat, positions: ePos, meta: eMeta };

    // 铜炉火焰局部暖光（自然照亮底层与中层下沿，焚牌时骤燃猩红）
    this.brazierLight = new THREE.PointLight(0xff6b24, 1.0, 3.6, 1.55);
    this.brazierLight.position.set(0, sy + 0.44, 0.28);
    this.root.add(this.brazierLight);

    // 两侧融蜡跳动烛台（4 根高低错落）
    const waxMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xddd0b8, roughness: 0.72 }));
    const candleFlameGeo = this._trackGeo(new THREE.PlaneGeometry(0.13, 0.21));
    const flameMat = this._trackMat(new THREE.MeshBasicMaterial({
      map: this._innerFlameTex, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    const candleSpecs = [
      { x: -1.32, z: 0.06, h: 0.30 },
      { x: -1.04, z: 0.15, h: 0.19 },
      { x: 1.04, z: 0.14, h: 0.26 },
      { x: 1.32, z: 0.04, h: 0.17 },
    ];
    for (let i = 0; i < candleSpecs.length; i++) {
      const c = candleSpecs[i];
      const holder = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.088, 0.115, 0.036, 12)), this._brassMat);
      holder.position.set(c.x, sy + 0.018, c.z);
      this.root.add(holder);

      const wax = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.040, 0.048, c.h, 10)), waxMat);
      wax.position.set(c.x, sy + 0.036 + c.h * 0.5, c.z);
      this.root.add(wax);

      const flame = new THREE.Mesh(candleFlameGeo, flameMat);
      flame.position.set(c.x, sy + 0.036 + c.h + 0.082, c.z);
      this.root.add(flame);
      this._candleFlames.push({ mesh: flame, baseY: flame.position.y, phase: i * 1.9 });
    }
  }

  _buildShopLightingAndAtmosphere() {
    const shadePoints = [
      new THREE.Vector2(0.05, 0.26),
      new THREE.Vector2(0.11, 0.20),
      new THREE.Vector2(0.25, 0.10),
      new THREE.Vector2(0.38, 0.0),
    ];
    const shopLampGroup = new THREE.Group();
    shopLampGroup.position.set(0, 3.55, 1.24);
    this.root.add(shopLampGroup);

    const cord = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 2.5, 6)), this._ironMat);
    cord.position.y = 1.45;
    shopLampGroup.add(cord);

    const shade = new THREE.Mesh(this._trackGeo(new THREE.LatheGeometry(shadePoints, 24)), this._ironMat);
    shopLampGroup.add(shade);

    const bulb = new THREE.Mesh(
      this._trackGeo(new THREE.SphereGeometry(0.078, 14, 12)),
      this._trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffd496,
          emissive: new THREE.Color(0xffb452),
          emissiveIntensity: 2.1,
        })
      )
    );
    bulb.position.y = 0.04;
    shopLampGroup.add(bulb);

    // 货架主暖聚光灯（聚焦强度 22.0，均匀覆盖三层宽幅货架）
    this.spotLight = new THREE.SpotLight(0xffc982, 4.5, 12.5, Math.PI * 0.40, 0.64, 1.22);
    this.spotLight.position.set(0, 3.46, 1.28);
    this.spotTarget = new THREE.Object3D();
    this.spotTarget.position.set(0, 1.32, 0.0);
    this.root.add(this.spotTarget);
    this.spotLight.target = this.spotTarget;
    this.root.add(this.spotLight);

    // 货架柔和前补光（清晰照亮塔罗卡面、3D 禁忌器正面与古铜价签，无死黑背光）
    this.frontFillLight = new THREE.PointLight(0xffe2b5, 0.35, 9.0, 1.15);
    this.frontFillLight.position.set(0, 1.52, 2.38);
    this.root.add(this.frontFillLight);

    // 商店体积光锥
    const coneGeo = this._trackGeo(new THREE.CylinderGeometry(0.32, 2.65, 3.55, 32, 12, true));
    this.coneMat = this._trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(0xffc074) },
          uOpacity: { value: 0.065 },
          uPulseColor: { value: new THREE.Color(0xffd27a) },
          uPulseIntensity: { value: 0 },
        },
        vertexShader: VOLUMETRIC_CONE_VERT,
        fragmentShader: VOLUMETRIC_CONE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    const cone = new THREE.Mesh(coneGeo, this.coneMat);
    cone.position.set(0, 1.78, 0.78);
    cone.rotation.x = -0.26;
    this.root.add(cone);

    // 80 颗商店漂浮微尘
    const count = 80;
    const dPos = new Float32Array(count * 3);
    const dPhase = new Float32Array(count);
    const dScale = new Float32Array(count);
    const dSpeed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      dPos[i * 3] = randRange(-1.95, 1.95);
      dPos[i * 3 + 1] = randRange(0.25, 3.25);
      dPos[i * 3 + 2] = randRange(-0.15, 1.55);
      dPhase[i] = randRange(0, TWO_PI);
      dScale[i] = randRange(0.45, 1.15);
      dSpeed[i] = randRange(0.4, 1.1);
    }
    const dustGeo = this._trackGeo(new THREE.BufferGeometry());
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    dustGeo.setAttribute('aPhase', new THREE.BufferAttribute(dPhase, 1));
    dustGeo.setAttribute('aScale', new THREE.BufferAttribute(dScale, 1));
    dustGeo.setAttribute('aSpeed', new THREE.BufferAttribute(dSpeed, 1));

    this.dustMat = this._trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
          uConeOrigin: { value: new THREE.Vector3(0, 3.45, 0.95) },
          uConeTopR: { value: 0.48 },
          uConeBotR: { value: 2.55 },
          uConeHeight: { value: 3.25 },
          uColor: { value: new THREE.Color(0xffd28d) },
          uOpacity: { value: 0.35 },
        },
        vertexShader: DUST_PARTICLE_VERT,
        fragmentShader: DUST_PARTICLE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const dustPts = new THREE.Points(dustGeo, this.dustMat);
    this.root.add(dustPts);
  }

  _clearDynamicGoods() {
    this._hoveredKey = null;
    this._pickMeshes.length = 0;

    for (const entry of this._entries.values()) {
      for (const g of entry.ownGeos) g.dispose();
      for (const m of entry.ownMats) m.dispose();
      for (const t of entry.ownTex) t.dispose();
      entry.ownGeos.length = 0;
      entry.ownMats.length = 0;
      entry.ownTex.length = 0;
    }
    this._entries.clear();

    while (this.goodsGroup.children.length > 0) {
      this.goodsGroup.remove(this.goodsGroup.children[0]);
    }

    for (const g of this._dynamicGeos) g.dispose();
    for (const m of this._dynamicMats) m.dispose();
    for (const t of this._dynamicTex) t.dispose();
    this._dynamicGeos.length = 0;
    this._dynamicMats.length = 0;
    this._dynamicTex.length = 0;
  }

  _createHoverRing(radiusGeo, colorHex) {
    const mat = this._trackDynMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(colorHex) },
          uOpacity: { value: 0.0 },
          uTime: { value: 0 },
          uPulse: { value: 0 },
        },
        vertexShader: DIE_RING_VERT,
        fragmentShader: DIE_RING_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const mesh = new THREE.Mesh(radiusGeo, mat);
    mesh.rotation.x = -Math.PI * 0.5;
    mesh.visible = false;
    return { mesh, mat };
  }

  _createPricePlaque(text, variant, width, height) {
    const tex = this._trackDynTex(
      createBronzePlaqueTexture(text, {
        width: 432,
        height: 80,
        variant,
        fontSize: 40,
      })
    );
    // 价签使用独立色彩，避免烛火与正面聚光遮掉数字。
    const faceMat = this._trackDynMat(new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    const geo = this._trackDynGeo(new THREE.BoxGeometry(width, height, 0.018));
    return new THREE.Mesh(geo, [
      this._plaqueBackingMat,
      this._plaqueBackingMat,
      this._plaqueBackingMat,
      this._plaqueBackingMat,
      faceMat,
      this._plaqueBackingMat,
    ]);
  }

  /**
   * 为中层禁忌器搭建 3D 程序化实体模型
   */
  _buildRelicModel(itemId, ownGeos, ownMats) {
    const g = new THREE.Group();
    const tGeo = (geo) => {
      ownGeos.push(geo);
      return geo;
    };
    const tMat = (mat) => {
      ownMats.push(mat);
      return mat;
    };
    const accentMats = [];
    const skullBonePBR = createSkullBonePBRTextures();

    const boneMat = tMat(
      new THREE.MeshStandardMaterial({
        map: skullBonePBR.map,
        normalMap: skullBonePBR.normalMap,
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: skullBonePBR.roughnessMap,
        roughness: 0.62,
        metalness: 0.06,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0.0,
      })
    );

    const bronzeMat = tMat(
      new THREE.MeshStandardMaterial({
        color: 0xb28a46,
        roughness: 0.32,
        metalness: 0.82,
        emissive: new THREE.Color(0x3a280e),
        emissiveIntensity: 0.08,
      })
    );

    const darkIronMat = tMat(
      new THREE.MeshStandardMaterial({
        color: 0x2a2422,
        roughness: 0.46,
        metalness: 0.80,
      })
    );

    switch (itemId) {
      case 'even_pliers': {
        // 交叉钳柄、象牙钳口与一颗夹在中央的红四。
        const tool = new THREE.Group();
        tool.position.y = 0.27;
        tool.rotation.z = -0.24;
        g.add(tool);
        const enamel = tMat(new THREE.MeshStandardMaterial({
          color: 0x991e13, emissive: 0xd0210a, emissiveIntensity: 0.42, roughness: 0.32,
        }));
        accentMats.push({ mat: enamel, base: 0.42, hover: 1.05 });
        const curve = (points, radius) => tGeo(new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0))),
          12, radius, 8, false
        ));
        const lever = curve([[-0.135, -0.195], [-0.104, -0.102], [0, 0], [0.094, 0.078]], 0.024);
        const grip = curve([[-0.135, -0.195], [-0.125, -0.146], [-0.095, -0.092]], 0.032);
        const jaw = curve([[0.079, 0.066], [0.117, 0.124], [0.081, 0.192]], 0.031);
        const end = tGeo(new THREE.OctahedronGeometry(0.038));
        for (const side of [-1, 1]) {
          const arm = new THREE.Group();
          arm.scale.x = side;
          arm.position.z = side * 0.021;
          arm.add(new THREE.Mesh(lever, bronzeMat), new THREE.Mesh(grip, enamel), new THREE.Mesh(jaw, boneMat));
          const cap = new THREE.Mesh(end, bronzeMat);
          cap.position.set(-0.135, -0.195, 0);
          arm.add(cap);
          tool.add(arm);
        }
        const pivot = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.106, 12)), bronzeMat);
        pivot.rotation.x = Math.PI / 2;
        const ruby = new THREE.Mesh(end, enamel);
        ruby.position.z = 0.054;
        const four = new THREE.Mesh(this._miniDieGeo, tMat(new THREE.MeshStandardMaterial({
          map: createDiceFaceMaterialSet()[3].map, roughness: 0.54,
        })));
        four.scale.setScalar(0.283);
        four.position.y = 0.157;
        tool.add(pivot, ruby, four);
        break;
      }
      case 'gap_compass': {
        // 铜制吊环，孔雀绿盘面。第六个刻度留空，由发光的指针补齐。
        const compass = new THREE.Group();
        compass.position.y = 0.235;
        compass.rotation.x = -0.16;
        g.add(compass);
        const jade = tMat(new THREE.MeshStandardMaterial({
          color: 0x082a23, emissive: 0x084838, emissiveIntensity: 0.38, roughness: 0.32,
        }));
        const light = tMat(new THREE.MeshStandardMaterial({
          color: 0x82ffda, emissive: 0x37ffbf, emissiveIntensity: 0.85, roughness: 0.24,
        }));
        accentMats.push({ mat: light, base: 0.85, hover: 1.65 });
        const body = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.2, 0.182, 0.067, 32)), bronzeMat);
        body.rotation.x = Math.PI / 2;
        const dial = new THREE.Mesh(tGeo(new THREE.CircleGeometry(0.181, 32)), jade);
        dial.position.z = 0.035;
        const bezel = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.19, 0.018, 8, 36)), bronzeMat);
        bezel.position.z = 0.036;
        const bail = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.041, 0.011, 8, 18)), bronzeMat);
        bail.position.y = 0.23;
        compass.add(body, dial, bezel, bail);
        const boss = tGeo(new THREE.OctahedronGeometry(0.025));
        for (let i = 0; i < 6; i++) {
          if (i === 1) continue;
          const a = i * Math.PI / 3;
          const mark = new THREE.Mesh(boss, boneMat);
          mark.position.set(Math.sin(a) * 0.148, Math.cos(a) * 0.148, 0.041);
          mark.rotation.z = -a;
          mark.scale.set(0.65, 1.15, 0.5);
          compass.add(mark);
        }
        const spindle = new THREE.Group();
        spindle.rotation.z = -Math.PI / 3;
        spindle.position.z = 0.066;
        const needleGeo = tGeo(new THREE.ConeGeometry(0.042, 0.17, 4));
        const needle = new THREE.Mesh(needleGeo, light);
        needle.position.y = 0.085;
        const tail = new THREE.Mesh(needleGeo, boneMat);
        tail.rotation.z = Math.PI;
        tail.scale.y = 0.7;
        tail.position.y = -0.0595;
        const pin = new THREE.Mesh(boss, bronzeMat);
        pin.position.z = 0.04;
        spindle.add(needle, tail, pin);
        compass.add(spindle);
        break;
      }
      case 'ash_banish': {
        // 焚契黑蜡：黑曜石蜡柱 + 铜碟 + 赤金黑焰 + 焦边暗牌残角
        const root = new THREE.Group();
        g.add(root);
        const saucer = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.17, 0.14, 0.032, 20)), bronzeMat);
        saucer.position.y = 0.025;
        root.add(saucer);
        const waxMat = tMat(new THREE.MeshStandardMaterial({
          color: 0x1d161b, roughness: 0.48, metalness: 0.14,
          emissive: 0x3b0f0a, emissiveIntensity: 0.25,
        }));
        const candle = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.068, 0.082, 0.24, 16)), waxMat);
        candle.position.set(0.03, 0.16, 0.01);
        root.add(candle);
        const flameMat = tMat(new THREE.MeshStandardMaterial({
          color: 0xff5a36, emissive: 0xff4622, emissiveIntensity: 1.05, roughness: 0.2,
        }));
        accentMats.push({ mat: flameMat, base: 1.05, hover: 1.9 });
        const flame = new THREE.Mesh(tGeo(new THREE.ConeGeometry(0.045, 0.15, 10)), flameMat);
        flame.position.set(0.03, 0.355, 0.01);
        root.add(flame);
        const cardShard = new THREE.Mesh(tGeo(new THREE.BoxGeometry(0.16, 0.21, 0.012)), darkIronMat);
        cardShard.position.set(-0.085, 0.15, -0.04);
        cardShard.rotation.set(0.14, 0.35, 0.18);
        root.add(cardShard);
        break;
      }
      case 'wax_mold': {
        // 拓骨蜡模：铜质对开蜡模 + 悬浮泛金幽灵骨骰
        const root = new THREE.Group();
        root.position.y = 0.24;
        g.add(root);
        const waxGlow = tMat(new THREE.MeshStandardMaterial({
          color: 0xf4dca8, emissive: 0xf2c872, emissiveIntensity: 0.72, roughness: 0.28, metalness: 0.2,
        }));
        accentMats.push({ mat: waxGlow, base: 0.72, hover: 1.55 });
        const moldBase = new THREE.Mesh(tGeo(new THREE.BoxGeometry(0.32, 0.08, 0.26)), bronzeMat);
        moldBase.position.y = -0.17;
        root.add(moldBase);
        const faces = createDiceFaceMaterialSet();
        const mats = DICE_FACE_DEFS.map(({ value }) => tMat(new THREE.MeshStandardMaterial({
          color: 0xfef0d0, map: faces[value - 1].map, normalMap: faces[value - 1].normalMap, roughness: 0.42,
        })));
        for (const offset of [-0.075, 0.075]) {
          const die = new THREE.Mesh(this._miniDieGeo, [...mats, waxGlow]);
          die.scale.setScalar(offset < 0 ? 0.42 : 0.36);
          die.position.set(offset, offset < 0 ? 0.02 : 0.09, offset * 0.35);
          die.rotation.set(0.38, -0.52 + offset, 0.18);
          root.add(die);
        }
        break;
      }
      case 'alchemist_flame': {
        // 淬厄圣火：古铜炼金圣杯 + 赤转金菱形晶焰
        const root = new THREE.Group();
        g.add(root);
        const stem = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.036, 0.095, 0.15, 14)), bronzeMat);
        stem.position.y = 0.085;
        root.add(stem);
        const cup = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.145, 0.068, 0.12, 16)), bronzeMat);
        cup.position.y = 0.21;
        root.add(cup);
        const coreMat = tMat(new THREE.MeshStandardMaterial({
          color: 0xffe07c, emissive: 0xf5b942, emissiveIntensity: 0.95, roughness: 0.18, metalness: 0.25,
        }));
        accentMats.push({ mat: coreMat, base: 0.95, hover: 1.85 });
        const emberMat = tMat(new THREE.MeshStandardMaterial({
          color: 0xd9382e, emissive: 0xc92c24, emissiveIntensity: 0.68, roughness: 0.25,
        }));
        const outerFlame = new THREE.Mesh(tGeo(new THREE.OctahedronGeometry(0.105, 0)), emberMat);
        outerFlame.scale.set(0.85, 1.35, 0.85);
        outerFlame.position.y = 0.35;
        root.add(outerFlame);
        const innerStar = new THREE.Mesh(tGeo(new THREE.OctahedronGeometry(0.072, 0)), coreMat);
        innerStar.scale.set(0.75, 1.45, 0.75);
        innerStar.position.y = 0.42;
        root.add(innerStar);
        break;
      }
      case 'bell_overdrive': {
        // 双响神钟：青铜古钟 + 双环共振金光波纹
        const root = new THREE.Group();
        root.position.y = 0.02;
        g.add(root);
        const bellBody = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.065, 0.145, 0.23, 18)), bronzeMat);
        bellBody.position.y = 0.21;
        root.add(bellBody);
        const crown = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.042, 0.014, 8, 16)), bronzeMat);
        crown.position.y = 0.35;
        root.add(crown);
        const clapperMat = tMat(new THREE.MeshStandardMaterial({
          color: 0xffe28a, emissive: 0xffc84a, emissiveIntensity: 0.85, roughness: 0.22, metalness: 0.5,
        }));
        accentMats.push({ mat: clapperMat, base: 0.85, hover: 1.75 });
        const clapper = new THREE.Mesh(tGeo(new THREE.SphereGeometry(0.038, 12, 10)), clapperMat);
        clapper.position.y = 0.085;
        root.add(clapper);
        for (const radius of [0.19, 0.25]) {
          const ring = new THREE.Mesh(tGeo(new THREE.TorusGeometry(radius, 0.0085, 8, 32)), clapperMat);
          ring.position.y = 0.22;
          ring.rotation.x = Math.PI * 0.42;
          root.add(ring);
        }
        break;
      }
      case 'echo_die':
      case 'gilded_die':
      case 'frost_die':
      case 'red_ink':
      case 'reverse_seal': {
        const colors = { echo_die: 0xbe8cff, gilded_die: 0xffb536, frost_die: 0x68dfff, red_ink: 0xff4433, reverse_seal: 0xbc98ff };
        const color = colors[itemId];
        const glow = tMat(new THREE.MeshStandardMaterial({
          color, emissive: color, emissiveIntensity: 0.65, metalness: 0.32, roughness: 0.34,
        }));
        accentMats.push({ mat: glow, base: 0.65, hover: 1.45 });
        const dieRoot = new THREE.Group();
        dieRoot.position.y = 0.29;
        dieRoot.rotation.set(0.46, -0.48, 0.24);
        g.add(dieRoot);
        const faces = createDiceFaceMaterialSet();
        const mats = DICE_FACE_DEFS.map(({ value }) => tMat(new THREE.MeshStandardMaterial({
          color: itemId === 'red_ink' ? 0xffe7d4 : color,
          map: faces[value - 1].map, normalMap: faces[value - 1].normalMap, roughness: 0.55,
        })));
        const die = new THREE.Mesh(this._miniDieGeo, [...mats, glow]);
        die.scale.setScalar(0.51);
        if (itemId === 'red_ink') die.rotation.y = Math.PI / 2;
        dieRoot.add(die);
        if (itemId === 'echo_die') {
          // 两侧对称声波与翻面符、金骰、冰骰的环形轮廓区分。
          die.scale.setScalar(0.44);
          for (const radius of [0.205, 0.267]) {
            const wave = tGeo(new THREE.TorusGeometry(radius, radius < 0.22 ? 0.014 : 0.009, 8, 18, 1.16));
            for (const phase of [0, Math.PI]) {
              const arc = new THREE.Mesh(wave, glow);
              arc.position.y = dieRoot.position.y;
              arc.rotation.z = phase - 0.58;
              g.add(arc);
            }
          }
          break;
        }
        const ring = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.235, 0.008, 8, 44)), glow);
        ring.rotation.x = itemId === 'reverse_seal' ? 0.15 : 1.22;
        ring.rotation.z = -0.56;
        dieRoot.add(ring);
        if (itemId === 'reverse_seal') {
          for (const sign of [-1, 1]) {
            const arrow = new THREE.Mesh(tGeo(new THREE.ConeGeometry(0.034, 0.065, 4)), glow);
            arrow.position.x = sign * 0.235;
            arrow.rotation.z = sign === 1 ? 0 : Math.PI;
            ring.add(arrow);
          }
        }
        break;
      }
      case 'peep_mirror': {
        // 窥视之镜：古铜雕花椭圆手镜框 + 幽暗青光裂纹镜面 + 中心瞳孔纹章
        const mirrorRoot = new THREE.Group();
        mirrorRoot.position.y = 0.03;
        mirrorRoot.rotation.x = -0.14;
        g.add(mirrorRoot);

        // 雕花把手与球形柄尾
        const handle = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.022, 0.030, 0.16, 12)), bronzeMat);
        handle.position.y = 0.08;
        mirrorRoot.add(handle);

        const pommel = new THREE.Mesh(tGeo(new THREE.SphereGeometry(0.032, 12, 10)), bronzeMat);
        pommel.position.y = 0.015;
        mirrorRoot.add(pommel);

        const collar = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.032, 0.011, 8, 16)), bronzeMat);
        collar.rotation.x = Math.PI * 0.5;
        collar.position.y = 0.16;
        mirrorRoot.add(collar);

        // 椭圆古铜镜框与背面铜板
        const frameGroup = new THREE.Group();
        frameGroup.position.y = 0.31;
        mirrorRoot.add(frameGroup);

        const ovalRim = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.145, 0.020, 12, 32)), bronzeMat);
        ovalRim.scale.set(0.84, 1.08, 1.0);
        frameGroup.add(ovalRim);

        const backDisc = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.138, 0.138, 0.016, 24)), bronzeMat);
        backDisc.rotation.x = Math.PI * 0.5;
        backDisc.scale.set(0.84, 1.0, 1.08);
        backDisc.position.z = -0.008;
        frameGroup.add(backDisc);

        // 幽光裂镜与窥瞳正面
        const glassMat = tMat(
          new THREE.MeshStandardMaterial({
            map: this._mirrorFaceTex,
            roughness: 0.12,
            metalness: 0.25,
            emissive: new THREE.Color(0x52c8dc),
            emissiveMap: this._mirrorFaceTex,
            emissiveIntensity: 0.55,
          })
        );
        accentMats.push({ mat: glassMat, base: 0.55, hover: 1.15 });
        const glassDisc = new THREE.Mesh(tGeo(new THREE.CircleGeometry(0.134, 24)), glassMat);
        glassDisc.scale.set(0.84, 1.08, 1.0);
        glassDisc.position.z = 0.004;
        frameGroup.add(glassDisc);

        // 四方雕花菱钉
        const studGeo = tGeo(new THREE.OctahedronGeometry(0.022, 0));
        for (const [sx, sy] of [[0, 0.162], [0, -0.162], [-0.126, 0], [0.126, 0]]) {
          const stud = new THREE.Mesh(studGeo, bronzeMat);
          stud.position.set(sx, sy, 0.01);
          frameGroup.add(stud);
        }
        break;
      }

      case 'nudge_pip': {
        // 指尖微调：倾斜微缩骨骰 + 悬停上方/侧方的纤细象牙骨指与翡翠微光弧
        const pin = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.014, 0.028, 0.06, 10)), bronzeMat);
        pin.position.set(0.04, 0.03, 0);
        g.add(pin);

        // 真实 7 材质微缩倒角骨骰
        const faceSet = createDiceFaceMaterialSet();
        const dieMats = [];
        for (let f = 0; f < 6; f++) {
          const val = DICE_FACE_DEFS[f].value;
          const pack = faceSet[val - 1];
          dieMats.push(
            tMat(
              new THREE.MeshStandardMaterial({
                map: pack.map,
                normalMap: pack.normalMap,
                roughnessMap: pack.roughnessMap,
                roughness: 0.65,
                metalness: 0.05,
                emissive: new THREE.Color(0x524632),
                emissiveIntensity: 0.12,
              })
            )
          );
        }
        dieMats.push(
          tMat(
            new THREE.MeshStandardMaterial({
              color: 0xcab895,
              roughness: 0.48,
              metalness: 0.04,
            })
          )
        );
        const miniDie = new THREE.Mesh(this._miniDieGeo, dieMats);
        miniDie.scale.setScalar(0.46);
        miniDie.position.set(0.04, 0.175, 0.01);
        miniDie.rotation.set(0.42, 0.55, -0.35);
        g.add(miniDie);

        // 纤细象牙骨指与古铜指环从左上方轻拨骨骰
        const fingerGroup = new THREE.Group();
        fingerGroup.position.set(-0.17, 0.35, 0.04);
        fingerGroup.rotation.z = -0.52;
        fingerGroup.rotation.y = 0.22;
        g.add(fingerGroup);

        const segSpecs = [
          { x: 0.0, len: 0.095, r0: 0.024, r1: 0.021 },
          { x: 0.105, len: 0.082, r0: 0.020, r1: 0.017 },
          { x: 0.195, len: 0.068, r0: 0.016, r1: 0.011 },
        ];
        const jointGeo = tGeo(new THREE.SphereGeometry(0.022, 10, 8));
        for (let s = 0; s < segSpecs.length; s++) {
          const sp = segSpecs[s];
          const boneSeg = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(sp.r1, sp.r0, sp.len, 10)), boneMat);
          boneSeg.rotation.z = -Math.PI * 0.5;
          boneSeg.position.x = sp.x + sp.len * 0.5;
          fingerGroup.add(boneSeg);

          const knuckle = new THREE.Mesh(jointGeo, boneMat);
          knuckle.scale.setScalar(1 - s * 0.16);
          knuckle.position.x = sp.x;
          fingerGroup.add(knuckle);
        }
        const fingerRing = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.024, 0.006, 8, 16)), bronzeMat);
        fingerRing.rotation.y = Math.PI * 0.5;
        fingerRing.position.x = 0.145;
        fingerGroup.add(fingerRing);

        // 翡翠拨动灵光弧
        const arcMat = tMat(
          new THREE.MeshStandardMaterial({
            color: 0x72eb96,
            emissive: new THREE.Color(0x4ad882),
            emissiveIntensity: 1.15,
            roughness: 0.25,
          })
        );
        accentMats.push({ mat: arcMat, base: 1.15, hover: 2.1 });
        const arc = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.165, 0.008, 8, 24, Math.PI * 0.72)), arcMat);
        arc.position.set(0.04, 0.20, 0.02);
        arc.rotation.z = -0.35;
        g.add(arc);
        break;
      }

      case 'loaded_six': {
        // 魔鬼灌铅：黑金渗铅硕大六点魔骰斜立于三爪锻铁托上 + 融铅炽金微光滴珠
        const cradleBase = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.04, 12)), darkIronMat);
        cradleBase.position.y = 0.02;
        g.add(cradleBase);

        const prongGeo = tGeo(new THREE.CylinderGeometry(0.012, 0.020, 0.16, 8));
        for (let k = 0; k < 3; k++) {
          const ang = (k / 3) * TWO_PI + 0.4;
          const prong = new THREE.Mesh(prongGeo, darkIronMat);
          prong.position.set(Math.cos(ang) * 0.09, 0.09, Math.sin(ang) * 0.09);
          prong.rotation.z = -Math.cos(ang) * 0.32;
          prong.rotation.x = Math.sin(ang) * 0.32;
          g.add(prong);
        }

        // 硕大黑金六点魔骰
        const sixMat = tMat(
          new THREE.MeshStandardMaterial({
            map: this._loadedSixTex,
            roughness: 0.30,
            metalness: 0.65,
            emissive: new THREE.Color(0xd99628),
            emissiveMap: this._loadedSixTex,
            emissiveIntensity: 0.45,
          })
        );
        accentMats.push({ mat: sixMat, base: 0.45, hover: 1.05 });

        const dieMesh = new THREE.Mesh(tGeo(new THREE.BoxGeometry(0.24, 0.24, 0.24)), sixMat);
        dieMesh.position.y = 0.255;
        dieMesh.rotation.set(0.58, 0.65, 0.28);
        g.add(dieMesh);

        // 顶部熔铅炽金滴珠与光环
        const moltenMat = tMat(
          new THREE.MeshStandardMaterial({
            color: 0xffd272,
            roughness: 0.14,
            metalness: 0.88,
            emissive: new THREE.Color(0xffaa30),
            emissiveIntensity: 1.35,
          })
        );
        accentMats.push({ mat: moltenMat, base: 1.35, hover: 2.3 });
        const dropGeo = tGeo(new THREE.SphereGeometry(0.024, 10, 8));
        const dropPos = [
          [-0.03, 0.44, 0.02, 1.0],
          [0.04, 0.39, 0.06, 0.72],
          [-0.06, 0.33, 0.09, 0.58],
        ];
        for (const [dx, dy, dz, sc] of dropPos) {
          const drop = new THREE.Mesh(dropGeo, moltenMat);
          drop.position.set(dx, dy, dz);
          drop.scale.set(sc * 0.85, sc * 1.35, sc * 0.85);
          g.add(drop);
        }
        break;
      }

      case 'curse_pass': {
        // 移祸江东：暗红火漆封印的焦黑羊皮卷轴 + 缠绕荆棘丝
        const scrollGroup = new THREE.Group();
        scrollGroup.position.y = 0.23;
        scrollGroup.rotation.z = -0.34;
        scrollGroup.rotation.y = 0.18;
        g.add(scrollGroup);

        const scrollMat = tMat(
          new THREE.MeshStandardMaterial({
            map: this._curseScrollTex,
            roughness: 0.78,
            metalness: 0.06,
            emissive: new THREE.Color(0x5c1410),
            emissiveIntensity: 0.26,
          })
        );
        const body = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.068, 0.068, 0.36, 18)), scrollMat);
        body.rotation.z = Math.PI * 0.5;
        scrollGroup.add(body);

        // 两端黑骨轴头
        const rod = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.016, 0.016, 0.44, 10)), darkIronMat);
        rod.rotation.z = Math.PI * 0.5;
        scrollGroup.add(rod);

        const finialGeo = tGeo(new THREE.SphereGeometry(0.028, 10, 8));
        for (const sx of [-0.22, 0.22]) {
          const f = new THREE.Mesh(finialGeo, bronzeMat);
          f.position.x = sx;
          scrollGroup.add(f);
        }

        // 鲜红火漆封印章
        const waxSealMat = tMat(
          new THREE.MeshStandardMaterial({
            color: 0xb81d18,
            roughness: 0.26,
            metalness: 0.12,
            emissive: new THREE.Color(0xe62c22),
            emissiveIntensity: 0.72,
          })
        );
        accentMats.push({ mat: waxSealMat, base: 0.72, hover: 1.55 });
        const seal = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.056, 0.062, 0.022, 16)), waxSealMat);
        seal.rotation.x = Math.PI * 0.5;
        seal.position.set(0, 0, 0.068);
        scrollGroup.add(seal);

        // 缠绕荆棘丝带与锐刺
        const vineMat = tMat(
          new THREE.MeshStandardMaterial({
            color: 0x3b1212,
            roughness: 0.65,
            metalness: 0.25,
            emissive: new THREE.Color(0x7c1510),
            emissiveIntensity: 0.38,
          })
        );
        const vine = new THREE.Mesh(tGeo(new THREE.TorusKnotGeometry(0.115, 0.010, 48, 6, 2, 3)), vineMat);
        vine.scale.set(1.45, 0.76, 0.76);
        scrollGroup.add(vine);

        const thornGeo = tGeo(new THREE.ConeGeometry(0.012, 0.044, 5));
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * TWO_PI;
          const thorn = new THREE.Mesh(thornGeo, waxSealMat);
          thorn.position.set(Math.cos(ang) * 0.14, Math.sin(ang) * 0.088, Math.cos(ang * 2) * 0.06);
          thorn.rotation.set(ang, 0, ang + 0.5);
          scrollGroup.add(thorn);
        }
        break;
      }

      case 'force_reroll': {
        // 掀桌重摇：倒扣斜倾暗金微缩骷髅盅 + 震裂熔岩纹石座
        const stoneMat = tMat(
          new THREE.MeshStandardMaterial({
            color: 0x262220,
            roughness: 0.88,
            metalness: 0.12,
          })
        );
        const fissureMat = tMat(
          new THREE.MeshStandardMaterial({
            color: 0xff7028,
            emissive: new THREE.Color(0xff5a18),
            emissiveIntensity: 1.45,
            roughness: 0.3,
          })
        );
        accentMats.push({ mat: fissureMat, base: 1.45, hover: 2.4 });

        // 震裂石座（核心熔火裂隙 + 4 块外倾崩裂玄武岩石块）
        const crackCore = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.15, 0.17, 0.045, 10)), fissureMat);
        crackCore.position.y = 0.025;
        g.add(crackCore);

        const slabGeo = tGeo(new THREE.CylinderGeometry(0.075, 0.095, 0.072, 5));
        for (let k = 0; k < 4; k++) {
          const ang = (k / 4) * TWO_PI + 0.38;
          const slab = new THREE.Mesh(slabGeo, stoneMat);
          slab.position.set(Math.cos(ang) * 0.105, 0.042, Math.sin(ang) * 0.105);
          slab.rotation.set(Math.sin(ang) * 0.24, ang, -Math.cos(ang) * 0.24);
          g.add(slab);
        }

        // 斜倾暗金雕刻微缩骷髅盅
        const darkGoldSkullMat = tMat(
          new THREE.MeshStandardMaterial({
            map: skullBonePBR.map,
            normalMap: skullBonePBR.normalMap,
            color: 0x9c7b42,
            roughness: 0.36,
            metalness: 0.68,
            emissive: new THREE.Color(0x4c280a),
            emissiveIntensity: 0.22,
          })
        );
        const skullGroup = new THREE.Group();
        skullGroup.position.set(0.01, 0.255, 0.01);
        skullGroup.rotation.set(0.32, -0.28, -0.44);
        g.add(skullGroup);

        const miniSkull = new THREE.Mesh(this._miniCraniumGeo, darkGoldSkullMat);
        miniSkull.scale.setScalar(0.285);
        skullGroup.add(miniSkull);

        const rim = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.112, 0.012, 8, 22)), bronzeMat);
        rim.rotation.x = Math.PI * 0.5;
        rim.position.y = -0.106;
        skullGroup.add(rim);

        // 炽橙发光眼窝
        const eyeGeo = tGeo(new THREE.SphereGeometry(0.024, 10, 8));
        for (const sx of [-0.052, 0.052]) {
          const eye = new THREE.Mesh(eyeGeo, fissureMat);
          eye.position.set(sx, -0.005, 0.118);
          skullGroup.add(eye);
        }
        break;
      }

      case 'extra_skull': {
        // 碎骨续命：双叠泛翠绿灵光的裂纹古骨杯
        const soulMat = tMat(
          new THREE.MeshStandardMaterial({
            color: 0x6ef29e,
            emissive: new THREE.Color(0x3ce07c),
            emissiveIntensity: 1.45,
            roughness: 0.18,
          })
        );
        accentMats.push({ mat: soulMat, base: 1.45, hover: 2.5 });

        const specs = [
          { x: -0.065, y: 0.155, z: -0.025, rx: 0.08, ry: -0.34, rz: 0.16, sc: 0.245 },
          { x: 0.068, y: 0.305, z: 0.032, rx: -0.12, ry: 0.24, rz: -0.14, sc: 0.26 },
        ];
        const eyeGeo = tGeo(new THREE.SphereGeometry(0.022, 10, 8));
        const rimGeo = tGeo(new THREE.TorusGeometry(0.098, 0.010, 8, 20));
        for (let i = 0; i < specs.length; i++) {
          const s = specs[i];
          const sg = new THREE.Group();
          sg.position.set(s.x, s.y, s.z);
          sg.rotation.set(s.rx, s.ry, s.rz);
          g.add(sg);

          const cranium = new THREE.Mesh(this._miniCraniumGeo, boneMat);
          cranium.scale.setScalar(s.sc);
          sg.add(cranium);

          const rim = new THREE.Mesh(rimGeo, bronzeMat);
          rim.rotation.x = Math.PI * 0.5;
          rim.position.y = -0.37 * s.sc;
          sg.add(rim);

          for (const ex of [-0.18 * s.sc, 0.18 * s.sc]) {
            const eye = new THREE.Mesh(eyeGeo, soulMat);
            eye.position.set(ex, -0.01 * s.sc, 0.42 * s.sc);
            sg.add(eye);
          }
        }

        // 翠绿灵光基底环
        const soulRing = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.145, 0.008, 8, 24)), soulMat);
        soulRing.rotation.x = Math.PI * 0.5;
        soulRing.position.y = 0.03;
        g.add(soulRing);
        break;
      }

      default: {
        // 兜底古铜圣器星盘
        const core = new THREE.Mesh(tGeo(new THREE.OctahedronGeometry(0.14, 0)), bronzeMat);
        core.position.y = 0.24;
        g.add(core);
        const ring = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.18, 0.012, 8, 24)), bronzeMat);
        ring.position.y = 0.24;
        g.add(ring);
        break;
      }
    }

    return { group: g, accentMats };
  }

  /**
   * 动态刷新三层货架 3D 实体商品、古铜价签与已售状态
   */
  populateGoods(stock, state = {}) {
    const { gold = 0, itemSlotsFull = false } = state || {};
    this._clearDynamicGoods();

    const safeStock = stock || DEFAULT_SHOP_PREVIEW_STOCK;
    const cards = Array.isArray(safeStock.cards) ? safeStock.cards.slice(0, 3) : [];
    const items = Array.isArray(safeStock.items) ? safeStock.items.slice(0, 3) : [];
    const burn = safeStock.burn || null;

    const D = SHOP_CAB_D;
    const plaqueZ = D * 0.5 + 0.018;

    // ------------------------------------------------------------------------
    // 上层货架一（y = 1.88）：最多 3 张真实 3D 镀金塔罗牌 + 黑铁支架 + 古铜价签
    // ------------------------------------------------------------------------
    const cardShelfTop = SHOP_SHELF_YS[2] + SHOP_SHELF_THICK * 0.5;
    const easelBackGeo = this._trackDynGeo(new THREE.BoxGeometry(0.18, 0.24, 0.025));
    const easelLedgeGeo = this._trackDynGeo(new THREE.BoxGeometry(0.28, 0.026, 0.14));
    const cardHitGeo = this._trackDynGeo(new THREE.BoxGeometry(0.56, 0.72, 0.26));
    const hitMat = this._trackDynMat(new THREE.MeshBasicMaterial({ visible: false }));

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      if (!card) continue;
      const cx = (i - (cards.length - 1) / 2) * SHOP_SLOT_XS[2];
      const price = Number(card.price) || 0;
      const sold = Boolean(card.purchased);
      const affordable = !sold && gold >= price;

      // 黑铁支架（已售也留存空架）
      const easelLedge = new THREE.Mesh(easelLedgeGeo, this._ironMat);
      easelLedge.position.set(cx, cardShelfTop + 0.013, 0.02);
      this.goodsGroup.add(easelLedge);

      const easelBack = new THREE.Mesh(easelBackGeo, this._ironMat);
      easelBack.position.set(cx, cardShelfTop + 0.13, -0.075);
      easelBack.rotation.x = 0.28;
      this.goodsGroup.add(easelBack);

      const tagText = sold ? '已售' : `${card.name}  ✦ ${price}`;
      const tagVariant = sold ? 'sold' : affordable ? 'gold' : 'unaffordable';
      const plaque = this._createPricePlaque(tagText, tagVariant, 0.84, 0.151);
      plaque.position.set(cx, SHOP_SHELF_YS[2], plaqueZ);
      plaque.rotation.x = -0.06;
      this.goodsGroup.add(plaque);

      if (sold) continue;

      const ownGeos = [];
      const ownMats = [];
      const ownTex = [];

      const frontMat = new THREE.MeshStandardMaterial({
        map: createTarotCardTexture(card, 'idle'),
        roughness: 0.87,
        metalness: 0.025,
        emissive: new THREE.Color(0x6b4e20),
        emissiveIntensity: 0.10,
      });
      ownMats.push(frontMat);

      const backMat = new THREE.MeshStandardMaterial({
        map: createTarotCardTexture(null, 'idle'),
        roughness: 0.44,
        metalness: 0.18,
      });
      ownMats.push(backMat);

      const cardMesh = new THREE.Mesh(this._shopCardGeo, [
        this._cardEdgeMat,
        this._cardEdgeMat,
        this._cardEdgeMat,
        this._cardEdgeMat,
        frontMat,
        backMat,
      ]);

      const visualGroup = new THREE.Group();
      const basePos = new THREE.Vector3(cx, cardShelfTop + 0.32, 0.045);
      const baseRotX = -0.14;
      const baseRotY = (i - 1) * -0.075;
      visualGroup.position.copy(basePos);
      visualGroup.rotation.set(baseRotX, baseRotY, 0);
      visualGroup.add(cardMesh);
      this.goodsGroup.add(visualGroup);

      // 底部悬停光环
      const ringColor = card.kind === 'debuff' ? 0xd93a2e : 0xe5be62;
      const ring = this._createHoverRing(this._shopRingGeo, ringColor);
      ring.mesh.position.set(cx, cardShelfTop + 0.008, 0.05);
      this.goodsGroup.add(ring.mesh);

      // 宽容不可见射线点击盒
      const key = `card:${i}`;
      plaque.userData.shopEntryKey = key;
      this._pickMeshes.push(plaque);
      const hitMesh = new THREE.Mesh(cardHitGeo, hitMat);
      hitMesh.position.set(cx, cardShelfTop + 0.33, 0.08);
      hitMesh.userData.shopEntryKey = key;
      this.goodsGroup.add(hitMesh);
      this._pickMeshes.push(hitMesh);

      this._entries.set(key, {
        key,
        kind: 'card',
        index: i,
        data: card,
        price,
        sold: false,
        affordable,
        visualGroup,
        hitMesh,
        frontMat,
        ringMesh: ring.mesh,
        ringMat: ring.mat,
        basePos,
        baseRotX,
        baseRotY,
        anchorLocal: new THREE.Vector3(cx, cardShelfTop + 0.34, 0.14),
        hoverBlend: 0,
        cardTexState: 'idle',
        accentMats: [],
        ownGeos,
        ownMats,
        ownTex,
      });
    }

    // ------------------------------------------------------------------------
    // 中层货架二（y = 1.08）：最多 3 件 3D 程序化禁忌器 + 古铜底座 + 徽章铭牌 + 价签
    // ------------------------------------------------------------------------
    const itemShelfTop = SHOP_SHELF_YS[1] + SHOP_SHELF_THICK * 0.5;
    const pedBaseGeo = this._trackDynGeo(new THREE.CylinderGeometry(0.22, 0.26, 0.055, 8));
    const pedPadGeo = this._trackDynGeo(new THREE.CylinderGeometry(0.19, 0.20, 0.016, 16));
    const itemHitGeo = this._trackDynGeo(new THREE.BoxGeometry(0.58, 0.68, 0.32));

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const cx = SHOP_SLOT_XS[i];
      const price = Number(item.price) || 0;
      const sold = Boolean(item.purchased);
      const affordable = !sold && !itemSlotsFull && gold >= price;

      // 古铜八角展示底座 + 暗红天鹅绒垫
      const ped = new THREE.Mesh(pedBaseGeo, this._brassMat);
      ped.position.set(cx, itemShelfTop + 0.028, 0.02);
      this.goodsGroup.add(ped);

      const pad = new THREE.Mesh(pedPadGeo, this._velvetMat);
      pad.position.set(cx, itemShelfTop + 0.062, 0.02);
      this.goodsGroup.add(pad);

      // 名称和售价合并到货架边缘。
      const tagText = sold ? '已售' : `${item.name}  ✦ ${price}`;
      const tagVariant = sold ? 'sold' : affordable ? 'gold' : 'unaffordable';
      const plaque = this._createPricePlaque(tagText, tagVariant, 0.84, 0.151);
      plaque.position.set(cx, SHOP_SHELF_YS[1], plaqueZ);
      plaque.rotation.x = -0.06;
      this.goodsGroup.add(plaque);

      if (sold) continue;

      const ownGeos = [];
      const ownMats = [];
      const ownTex = [];

      const { group: relicMeshGroup, accentMats } = this._buildRelicModel(item.id, ownGeos, ownMats);
      const visualGroup = new THREE.Group();
      const basePos = new THREE.Vector3(cx, itemShelfTop + 0.070, 0.02);
      const baseRotY = (i - 1) * -0.10;
      visualGroup.position.copy(basePos);
      visualGroup.rotation.set(0, baseRotY, 0);
      visualGroup.add(relicMeshGroup);
      this.goodsGroup.add(visualGroup);

      // 悬停古金底座光环
      const ring = this._createHoverRing(this._shopRingGeo, 0xe8be62);
      ring.mesh.position.set(cx, itemShelfTop + 0.008, 0.02);
      this.goodsGroup.add(ring.mesh);

      const key = `item:${i}`;
      plaque.userData.shopEntryKey = key;
      this._pickMeshes.push(plaque);
      const hitMesh = new THREE.Mesh(itemHitGeo, hitMat);
      hitMesh.position.set(cx, itemShelfTop + 0.33, 0.08);
      hitMesh.userData.shopEntryKey = key;
      this.goodsGroup.add(hitMesh);
      this._pickMeshes.push(hitMesh);

      this._entries.set(key, {
        key,
        kind: 'item',
        index: i,
        data: item,
        price,
        sold: false,
        affordable,
        visualGroup,
        hitMesh,
        frontMat: null,
        ringMesh: ring.mesh,
        ringMat: ring.mat,
        basePos,
        baseRotX: 0,
        baseRotY,
        anchorLocal: new THREE.Vector3(cx, itemShelfTop + 0.34, 0.14),
        hoverBlend: 0,
        cardTexState: null,
        accentMats,
        ownGeos,
        ownMats,
        ownTex,
      });
    }

    // ------------------------------------------------------------------------
    // 下层货架三（y = 0.28）：焚牌祭坛铜炉价签与交互盒
    // ------------------------------------------------------------------------
    if (burn) {
      const burnShelfTop = SHOP_SHELF_YS[0] + SHOP_SHELF_THICK * 0.5;
      const burnPrice = Number(burn.price) || 5;
      const maxUses = Math.max(1, Number(burn.maxUses) || 1);
      const usedCount = Number(burn.usedCount) || 0;
      const burnSold = usedCount >= maxUses;
      const burnAffordable = !burnSold && gold >= burnPrice && burn.canBurn !== false;
      this._burnExhausted = burnSold;

      const burnText = burnSold ? '本轮已焚毕' : `焚牌 ✦ ${burnPrice}`;
      const burnVariant = burnSold ? 'burnSold' : burnAffordable ? 'burn' : 'unaffordable';
      const burnPlaque = this._createPricePlaque(burnText, burnVariant, 0.84, 0.151);
      burnPlaque.position.set(0, SHOP_SHELF_YS[0], plaqueZ);
      burnPlaque.rotation.x = -0.06;
      this.goodsGroup.add(burnPlaque);

      if (!burnSold) {
        const ring = this._createHoverRing(this._burnRingGeo, 0xf05a28);
        ring.mesh.position.set(0, burnShelfTop + 0.008, 0.06);
        this.goodsGroup.add(ring.mesh);

        const key = 'burn:0';
        burnPlaque.userData.shopEntryKey = key;
        this._pickMeshes.push(burnPlaque);
        const burnHitGeo = this._trackDynGeo(new THREE.BoxGeometry(1.06, 0.68, 0.58));
        const hitMesh = new THREE.Mesh(burnHitGeo, hitMat);
        hitMesh.position.set(0, burnShelfTop + 0.34, 0.10);
        hitMesh.userData.shopEntryKey = key;
        this.goodsGroup.add(hitMesh);
        this._pickMeshes.push(hitMesh);

        this._entries.set(key, {
          key,
          kind: 'burn',
          index: 0,
          data: burn,
          price: burnPrice,
          sold: false,
          affordable: burnAffordable,
          visualGroup: this._brazierGroup,
          hitMesh,
          frontMat: null,
          ringMesh: ring.mesh,
          ringMat: ring.mat,
          basePos: new THREE.Vector3(0, burnShelfTop, 0.06),
          baseRotX: 0,
          baseRotY: 0,
          anchorLocal: new THREE.Vector3(0, burnShelfTop + 0.36, 0.18),
          hoverBlend: 0,
          cardTexState: null,
          accentMats: [],
          ownGeos: [],
          ownMats: [],
          ownTex: [],
        });
      }
    }
  }

  getPickTargets() {
    return this._pickMeshes;
  }

  /**
   * 对三层货架可交互商品执行即时射线检测，返回命中的未售出商品记录（未命中返回 null）
   * @param {THREE.Raycaster} raycaster
   */
  raycast(raycaster) {
    if (!raycaster || this._pickMeshes.length === 0) return null;
    const hits = raycaster.intersectObjects(this._pickMeshes, false);
    for (let i = 0; i < hits.length; i++) {
      const key = hits[i].object.userData.shopEntryKey;
      const rec = this.getEntryByKey(key);
      if (rec && !rec.sold) return rec;
    }
    return null;
  }

  getEntryByKey(key) {
    return key ? this._entries.get(key) || null : null;
  }

  setHoveredKey(key) {
    this._hoveredKey = key && this._entries.has(key) ? key : null;
  }

  getHoveredKey() {
    return this._hoveredKey;
  }

  getEntryWorldAnchor(entry, out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    out.copy(entry.anchorLocal).applyMatrix4(this.root.matrixWorld);
    return out;
  }

  _getSlotCenterLocal(kind, index) {
    if (kind === 'burn') {
      return new THREE.Vector3(0, SHOP_SHELF_YS[0] + SHOP_SHELF_THICK * 0.5 + 0.36, 0.08);
    }
    const cx = SHOP_SLOT_XS[clamp(Math.trunc(Number(index) || 0), 0, 2)];
    if (kind === 'card') {
      return new THREE.Vector3(cx, SHOP_SHELF_YS[2] + SHOP_SHELF_THICK * 0.5 + 0.32, 0.06);
    }
    return new THREE.Vector3(cx, SHOP_SHELF_YS[1] + SHOP_SHELF_THICK * 0.5 + 0.26, 0.06);
  }

  /**
   * 购买特效：3D 商品向前微跃、泛起古金光闪与金砂粒子并优雅收走（不受随后 populateGoods 刷新打断）
   */
  playPurchaseFX(kind, index) {
    const key = `${kind}:${index}`;
    const entry = this._entries.get(key);
    this._shopGoldPulse = 1.0;

    const fxGeos = [];
    const fxMats = [];
    const fxTex = [];
    const fxObjects = [];

    let detachedGroup = null;
    let startPos = this._getSlotCenterLocal(kind, index);
    let startRotX = 0;
    let startRotY = 0;

    if (entry && entry.kind !== 'burn' && entry.visualGroup && entry.visualGroup.parent === this.goodsGroup) {
      detachedGroup = entry.visualGroup;
      startPos = detachedGroup.position.clone();
      startRotX = detachedGroup.rotation.x;
      startRotY = detachedGroup.rotation.y;

      // 转移视觉组至 fxGroup，并接管其独享资源生命周期
      this.goodsGroup.remove(detachedGroup);
      this.fxGroup.add(detachedGroup);
      fxObjects.push(detachedGroup);

      while (entry.ownGeos.length > 0) fxGeos.push(entry.ownGeos.pop());
      while (entry.ownMats.length > 0) fxMats.push(entry.ownMats.pop());
      while (entry.ownTex.length > 0) fxTex.push(entry.ownTex.pop());

      // 立即禁用该槽位二次拾取
      if (entry.hitMesh) {
        const idx = this._pickMeshes.indexOf(entry.hitMesh);
        if (idx >= 0) this._pickMeshes.splice(idx, 1);
      }
      if (entry.ringMesh) entry.ringMesh.visible = false;
      if (this._hoveredKey === key) this._hoveredKey = null;
      this._entries.delete(key);
    }

    // 古金扩散光闪脉冲环
    const burstRingMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffe08a) },
        uOpacity: { value: 1.0 },
        uTime: { value: 0 },
        uPulse: { value: 0 },
      },
      vertexShader: DIE_RING_VERT,
      fragmentShader: DIE_RING_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    fxMats.push(burstRingMat);
    const burstRing = new THREE.Mesh(this._shopRingGeo, burstRingMat);
    burstRing.position.copy(startPos).add(new THREE.Vector3(0, 0.04, 0.14));
    burstRing.renderOrder = 7;
    this.fxGroup.add(burstRing);
    fxObjects.push(burstRing);

    // 28 颗古金闪耀粒子向四周飞散
    const pCount = 28;
    const pArr = new Float32Array(pCount * 3);
    const pVel = [];
    for (let i = 0; i < pCount; i++) {
      const a = randRange(0, TWO_PI);
      const r = randRange(0.02, 0.12);
      pArr[i * 3] = startPos.x + Math.cos(a) * r;
      pArr[i * 3 + 1] = startPos.y + randRange(-0.08, 0.14);
      pArr[i * 3 + 2] = startPos.z + randRange(0, 0.12);
      pVel.push({
        vx: Math.cos(a) * randRange(0.45, 1.35),
        vy: randRange(0.35, 1.45),
        vz: randRange(0.45, 1.45),
      });
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    fxGeos.push(pGeo);
    const pMat = new THREE.PointsMaterial({
      color: 0xffdc7d,
      size: 0.048,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    fxMats.push(pMat);
    const pPts = new THREE.Points(pGeo, pMat);
    pPts.renderOrder = 8;
    this.fxGroup.add(pPts);
    fxObjects.push(pPts);

    // 收集被分离商品的材质以便施加古金脉冲光闪
    const glowMats = [];
    if (detachedGroup) {
      detachedGroup.traverse((obj) => {
        if (obj.isMesh && obj.material) {
          const list = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of list) {
            if (m && m.emissive && fxMats.includes(m)) glowMats.push(m);
          }
        }
      });
    }

    return new Promise((resolve) => {
      const duration = 0.56;
      const task = {
        elapsed: 0,
        duration,
        fxObjects,
        fxGeos,
        fxMats,
        fxTex,
        resolve,
        step: (dt, totalElapsed) => {
          task.elapsed += dt;
          const t = clamp(task.elapsed / duration, 0, 1);

          burstRingMat.uniforms.uTime.value = totalElapsed;
          burstRingMat.uniforms.uPulse.value = t;
          burstRingMat.uniforms.uOpacity.value = (1 - t) * 1.15;
          burstRing.scale.setScalar(0.75 + easeOutCubic(t) * 1.15);

          // 粒子飞散与淡出
          for (let i = 0; i < pCount; i++) {
            const v = pVel[i];
            pArr[i * 3] += v.vx * dt;
            pArr[i * 3 + 1] += v.vy * dt;
            pArr[i * 3 + 2] += v.vz * dt;
            v.vy -= 1.4 * dt;
          }
          pGeo.attributes.position.needsUpdate = true;
          pMat.opacity = Math.pow(1 - t, 1.35);

          // 3D 商品向前微跃、金光闪耀并收起
          if (detachedGroup) {
            const leap = easeOutBack(Math.min(1, t * 1.45), 1.25);
            const vanish = t > 0.42 ? easeInCubic((t - 0.42) / 0.58) : 0;
            detachedGroup.position.set(
              startPos.x,
              startPos.y + leap * 0.16 - vanish * 0.22,
              startPos.z + leap * 0.46 + vanish * 0.32
            );
            detachedGroup.rotation.set(
              lerp(startRotX, 0.12, t),
              startRotY + t * 1.65,
              0
            );
            const sc = (1 + Math.sin(Math.min(1, t * 1.6) * Math.PI) * 0.18) * Math.max(0.01, 1 - vanish);
            detachedGroup.scale.setScalar(sc);

            const flash = Math.sin(Math.min(1, t * 1.8) * Math.PI) * 1.15;
            for (const m of glowMats) {
              m.emissive.setHex(0xffd268);
              m.emissiveIntensity = flash;
            }
          }

          return t >= 1;
        },
      };
      this._fxTasks.push(task);
    });
  }

  /**
   * 焚牌特效：3D 黑焰铜炉火光骤燃猩红，向上爆射一波火星灰烬粒子！
   */
  playBurnFX() {
    this._burnFxTimer = 1.25;

    const fxGeos = [];
    const fxMats = [];
    const fxTex = [];
    const fxObjects = [];

    const origin = new THREE.Vector3(0, SHOP_SHELF_YS[0] + SHOP_SHELF_THICK * 0.5 + 0.34, 0.06);

    // 60 颗爆射猩红火星 + 灰烬粒子
    const sparkCount = 60;
    const sPos = new Float32Array(sparkCount * 3);
    const sCol = new Float32Array(sparkCount * 3);
    const sVel = [];
    for (let i = 0; i < sparkCount; i++) {
      const a = randRange(0, TWO_PI);
      const r = randRange(0.01, 0.24);
      sPos[i * 3] = origin.x + Math.cos(a) * r;
      sPos[i * 3 + 1] = origin.y + randRange(-0.02, 0.06);
      sPos[i * 3 + 2] = origin.z + Math.sin(a) * r;

      const isAsh = i % 4 === 0;
      if (isAsh) {
        sCol[i * 3] = 0.52;
        sCol[i * 3 + 1] = 0.36;
        sCol[i * 3 + 2] = 0.32;
      } else if (i % 3 === 0) {
        sCol[i * 3] = 1.0;
        sCol[i * 3 + 1] = 0.78;
        sCol[i * 3 + 2] = 0.34;
      } else {
        sCol[i * 3] = 1.0;
        sCol[i * 3 + 1] = 0.24;
        sCol[i * 3 + 2] = 0.12;
      }

      sVel.push({
        vx: Math.cos(a) * randRange(0.18, 0.92),
        vy: randRange(1.05, 2.65),
        vz: Math.sin(a) * randRange(0.15, 0.78) + randRange(0.10, 0.35),
        swirl: randRange(-4.5, 4.5),
      });
    }

    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    sGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3));
    fxGeos.push(sGeo);

    const sMat = new THREE.PointsMaterial({
      size: 0.052,
      vertexColors: true,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    fxMats.push(sMat);
    const sPts = new THREE.Points(sGeo, sMat);
    sPts.renderOrder = 8;
    this.fxGroup.add(sPts);
    fxObjects.push(sPts);

    return new Promise((resolve) => {
      let resolved = false;
      const duration = 1.18;
      const task = {
        elapsed: 0,
        duration,
        fxObjects,
        fxGeos,
        fxMats,
        fxTex,
        resolve: () => {
          if (!resolved) {
            resolved = true;
            resolve();
          }
        },
        step: (dt) => {
          task.elapsed += dt;
          const t = clamp(task.elapsed / duration, 0, 1);

          if (!resolved && task.elapsed >= 0.72) {
            resolved = true;
            resolve();
          }

          for (let i = 0; i < sparkCount; i++) {
            const v = sVel[i];
            const dampDrag = Math.exp(-1.55 * dt);
            v.vx *= dampDrag;
            v.vy *= Math.exp(-1.15 * dt);
            v.vz *= dampDrag;

            sPos[i * 3] += (v.vx + Math.sin(task.elapsed * 7.5 + i) * 0.14) * dt;
            sPos[i * 3 + 1] += v.vy * dt;
            sPos[i * 3 + 2] += (v.vz + Math.cos(task.elapsed * 6.5 + i) * 0.10) * dt;
          }
          sGeo.attributes.position.needsUpdate = true;
          sMat.opacity = Math.pow(1 - t, 1.4);

          return t >= 1;
        },
      };
      this._fxTasks.push(task);
    });
  }

  _cleanupFxTask(task) {
    for (const obj of task.fxObjects) {
      if (obj.parent) obj.parent.remove(obj);
    }
    for (const g of task.fxGeos) g.dispose();
    for (const m of task.fxMats) m.dispose();
    for (const t of task.fxTex) t.dispose();
    if (typeof task.resolve === 'function') {
      try {
        task.resolve();
      } catch {}
    }
  }

  setActiveFocus(isFocused) {
    this._isFocused = Boolean(isFocused);
    this.lightTargetIntensity = this._isFocused ? 22.0 : 4.5;
    this.fillTargetIntensity = this._isFocused ? 5.2 : 0.35;
  }

  update(dt, elapsed, pixelRatio) {
    // 1. 货架主暖聚光灯 + 柔前补光 + 购买金光脉冲
    if (this._shopGoldPulse > 0.001) {
      this._shopGoldPulse = Math.max(0, this._shopGoldPulse * Math.exp(-4.2 * dt));
    } else {
      this._shopGoldPulse = 0;
    }

    const flicker = 1.0 + Math.sin(elapsed * 7.4) * 0.016 + Math.sin(elapsed * 19.3) * 0.009;
    this.spotLight.intensity = damp(this.spotLight.intensity, this.lightTargetIntensity * flicker + this._shopGoldPulse * 10.0, 4.2, dt);
    this.frontFillLight.intensity = damp(this.frontFillLight.intensity, this.fillTargetIntensity + this._shopGoldPulse * 2.2, 4.5, dt);

    const visRatio = clamp(this.spotLight.intensity / 22.0, 0.14, 1.0);
    this.coneMat.uniforms.uTime.value = elapsed;
    this.coneMat.uniforms.uOpacity.value = 0.085 * visRatio;
    this.coneMat.uniforms.uPulseIntensity.value = this._shopGoldPulse;
    this.dustMat.uniforms.uTime.value = elapsed;
    this.dustMat.uniforms.uPixelRatio.value = pixelRatio;
    this.dustMat.uniforms.uOpacity.value = 0.44 * visRatio;

    // 2. 更新三层 3D 商品悬停前探、微浮放大、贴图切换与底部光环
    let burnHoverBlend = 0;
    for (const entry of this._entries.values()) {
      const isHovered = this._hoveredKey === entry.key && !entry.sold;
      entry.hoverBlend = damp(entry.hoverBlend, isHovered ? 1 : 0, 12, dt);
      const h = entry.hoverBlend;

      if (entry.kind === 'card') {
        entry.visualGroup.position.set(
          entry.basePos.x,
          entry.basePos.y + h * 0.055,
          entry.basePos.z + h * 0.175
        );
        entry.visualGroup.rotation.set(
          lerp(entry.baseRotX, -0.02, h),
          lerp(entry.baseRotY, 0, h),
          0
        );
        entry.visualGroup.scale.setScalar(1 + h * 0.10);

        const desiredTex = isHovered ? 'hover' : 'idle';
        if (entry.frontMat && entry.cardTexState !== desiredTex) {
          entry.cardTexState = desiredTex;
          entry.frontMat.map = createTarotCardTexture(entry.data, desiredTex);
          entry.frontMat.needsUpdate = true;
        }
        if (entry.frontMat) {
          entry.frontMat.emissiveIntensity = damp(entry.frontMat.emissiveIntensity, isHovered ? 0.28 : 0.10, 12, dt);
        }
      } else if (entry.kind === 'item') {
        const idleFloat = Math.sin(elapsed * 2.2 + entry.index * 1.45) * 0.010;
        entry.visualGroup.position.set(
          entry.basePos.x,
          entry.basePos.y + idleFloat + h * 0.075,
          entry.basePos.z + h * 0.185
        );
        const spinAdd = h > 0.02 ? Math.sin(elapsed * 2.4 + entry.index) * 0.34 * h : 0;
        entry.visualGroup.rotation.set(0, entry.baseRotY * (1 - h) + spinAdd, 0);
        entry.visualGroup.scale.setScalar(1 + h * 0.11);

        for (let a = 0; a < entry.accentMats.length; a++) {
          const rec = entry.accentMats[a];
          const pulse = Math.sin(elapsed * 2.8 + entry.index + a) * 0.12;
          rec.mat.emissiveIntensity = lerp(rec.base + pulse, rec.hover, h);
        }
      } else if (entry.kind === 'burn') {
        burnHoverBlend = h;
      }

      if (entry.ringMesh && entry.ringMat) {
        const showRing = h > 0.015;
        entry.ringMesh.visible = showRing;
        if (showRing) {
          entry.ringMat.uniforms.uTime.value = elapsed;
          entry.ringMat.uniforms.uOpacity.value = h * (entry.kind === 'burn' ? 0.92 : 0.86);
        }
      }
    }

    // 3. 更新黑焰焚厄铜炉火焰、火星粒子与猩红焚牌爆发
    if (this._burnFxTimer > 0) {
      this._burnFxTimer = Math.max(0, this._burnFxTimer - dt);
    }
    const burnBurst = this._burnFxTimer > 0 ? Math.sin(clamp(this._burnFxTimer / 1.25, 0, 1) * Math.PI) : 0;
    const burnActiveScale = this._burnExhausted ? 0.36 : 1.0;

    if (this._emberMat) {
      this._emberMat.emissiveIntensity =
        (this._burnExhausted ? 0.55 : 1.65 + 0.45 * Math.sin(elapsed * 3.8)) + burnHoverBlend * 0.95 + burnBurst * 2.8;
    }

    const targetBrazierLight =
      (this._isFocused ? (this._burnExhausted ? 0.6 : 2.4) : 0.7) +
      burnHoverBlend * 1.9 +
      burnBurst * 12.5;
    this.brazierLight.intensity = damp(this.brazierLight.intensity, targetBrazierLight, 10, dt) * (0.94 + Math.sin(elapsed * 14.2) * 0.06);
    this._tmpColor.setHex(0xff6b24).lerp(this._burnColorCrimson, clamp(burnBurst * 0.9 + burnHoverBlend * 0.3, 0, 1));
    this.brazierLight.color.copy(this._tmpColor);

    for (let i = 0; i < this._brazierFlames.length; i++) {
      const f = this._brazierFlames[i];
      const w1 = Math.sin(elapsed * 8.6 + f.phase);
      const w2 = Math.cos(elapsed * 13.4 + f.phase * 1.3);
      const scaleBoost = burnActiveScale * (1.0 + burnHoverBlend * 0.30 + burnBurst * 1.15);
      f.mesh.scale.set(
        f.baseSx * (0.92 + w1 * 0.10) * (1 + burnHoverBlend * 0.16 + burnBurst * 0.45),
        f.baseSy * (0.88 + w2 * 0.16) * scaleBoost,
        1
      );
      f.mesh.rotation.z = w1 * 0.08;
      if (f.isOuter) {
        f.mat.color.setHex(burnBurst > 0.1 ? 0xff2814 : 0xd93a24);
        f.mat.opacity = clamp((this._burnExhausted ? 0.32 : 0.78) + burnBurst * 0.22, 0, 1);
      } else {
        f.mat.color.setHex(burnBurst > 0.1 ? 0xff6228 : 0xffcc70);
        f.mat.opacity = clamp((this._burnExhausted ? 0.28 : 0.90) + burnBurst * 0.15, 0, 1);
      }
    }

    if (this._brazierEmbers) {
      const { geo, mat, positions, meta } = this._brazierEmbers;
      const spdBoost = 1 + burnHoverBlend * 0.55 + burnBurst * 1.8;
      for (let i = 0; i < meta.length; i++) {
        const m = meta[i];
        m.life += dt * m.speed * spdBoost;
        if (m.life >= 1) m.life -= 1;
        const hFrac = m.life;
        positions[i * 3] = m.baseX * (1 - hFrac * 0.25) + Math.sin(elapsed * 3.5 + m.swirl + hFrac * 4) * m.amp;
        positions[i * 3 + 1] = 0.33 + hFrac * (this._burnExhausted ? 0.22 : 0.52 + burnBurst * 0.38);
        positions[i * 3 + 2] = m.baseZ * (1 - hFrac * 0.25) + Math.cos(elapsed * 3.1 + m.swirl) * m.amp;
      }
      geo.attributes.position.needsUpdate = true;
      mat.opacity = this._burnExhausted ? 0.25 : 0.85;
    }

    // 4. 两侧融蜡跳动烛火
    for (let i = 0; i < this._candleFlames.length; i++) {
      const f = this._candleFlames[i];
      const wob = Math.sin(elapsed * 11.5 + f.phase);
      f.mesh.scale.set(0.92 + wob * 0.08, 0.90 + Math.cos(elapsed * 9.2 + f.phase) * 0.16, 0.92 - wob * 0.08);
      f.mesh.position.y = f.baseY + wob * 0.004;
    }

    // 5. 推进独立特效队列（购买跃起与焚牌爆发）
    if (this._fxTasks.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this._fxTasks.length; i++) {
        const task = this._fxTasks[i];
        const done = task.step(dt, elapsed);
        if (done) {
          this._cleanupFxTask(task);
        } else {
          this._fxTasks[writeIdx++] = task;
        }
      }
      this._fxTasks.length = writeIdx;
    }
  }

  dispose() {
    for (const task of this._fxTasks) {
      this._cleanupFxTask(task);
    }
    this._fxTasks.length = 0;

    this._clearDynamicGoods();

    for (const g of this._ownedGeos) g.dispose();
    for (const m of this._ownedMats) m.dispose();
    for (const t of this._ownedTex) t.dispose();
    this._ownedGeos.length = 0;
    this._ownedMats.length = 0;
    this._ownedTex.length = 0;
  }
}

// ============================================================================
// 9. 主 CG 引擎类（CGSceneEngine）
// ============================================================================

export class CGSceneEngine {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} [callbacks]
   */
  constructor(canvas, callbacks = {}) {
    if (!canvas) {
      throw new Error('CGSceneEngine requires a valid HTMLCanvasElement.');
    }

    this.canvas = canvas;
    this.callbacks = callbacks || {};

    this._disposed = false;
    this._running = false;
    this.paused = false;
    this._rafId = null;
    this._lastTime = 0;
    this._elapsed = 0;
    this._pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this._width = canvas.clientWidth || window.innerWidth || 1280;
    this._height = canvas.clientHeight || window.innerHeight || 720;

    // 引擎统一管理的动画更新器与待解决 Promise
    this._updaters = [];
    this._pendingResolvers = new Set();

    // 操作令牌（防御并发动画调用）
    this._cameraOpToken = 0;
    this._eyesOpToken = 0;
    this._skullOpToken = 0;
    this._diceOpToken = 0;
    this._cardOpToken = 0;

    // 资源追踪（仅释放引擎自建的几何/材质/贴图，绝不误释放 art-assets 全局缓存）
    this._ownedGeos = [];
    this._ownedMats = [];
    this._ownedTex = [];

    // 灯光脉冲与镜头震动状态
    this._trauma = 0;
    this._baseSpotColor = new THREE.Color(0xffcb86);
    this._tmpSpotColor = new THREE.Color(0xffcb86);
    this._pulseColor = new THREE.Color(0xffcb86);
    this._pulseIntensity = 0;

    // 射线与指针交互状态
    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2(0, 0);
    this._pointerClient = { x: this._width * 0.5, y: this._height * 0.5 };
    this._pointerTablePoint = new THREE.Vector3(0, 0, 0.4);
    this._tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // 骰子物理系统状态
    this._diceGroup = null;
    this._dice = [];
    this._dieGeo = null;
    this._dieRingGeo = null;
    this._dieShadowGeo = null;
    this._dieAoTex = null;
    this._diceInteractive = false;
    this._hoveredDieIndex = -1;
    this._dicePhysicsActive = false;
    this._diceSimSpeed = 1;
    this._diceSimAccumulator = 0;
    this._diceRollElapsed = 0;
    this._diceRollResolve = null;
    this._frameImpacts = new Map();

    // 塔罗牌系统状态
    this._cardsGroup = null;
    this._draftCards = []; // 按 origIndex (0..N-1) 索引，永久对应 presentDraftCards(cards) 顺序
    this._draftSlots = []; // 按当前视觉槽位 (0..N-1) 索引，指向 _draftCards 中的实体
    this._cardGeo = null;
    this._cardMode = 'none'; // 'inspect' | 'pick' | 'peek' | 'none'
    this._hoveredCardOrigIndex = -1;
    this._cardBaseScale = 1.0;

    // 3D 商店货架交互状态
    this._shopInteractive = false;
    this._hoveredShopKey = null;

    // 镜头状态
    this._currentPreset = 'TITLE_FAR';
    this._camPos = CAMERA_PRESETS.TITLE_FAR.pos.clone();
    this._camTarget = CAMERA_PRESETS.TITLE_FAR.target.clone();
    this._camFov = CAMERA_PRESETS.TITLE_FAR.fov;
    this._camActive = false;

    this._initRendererAndScene();
    this._buildHeroTable();
    this._buildHangingLampAndAtmosphere();
    this._buildEntities();
    this._bindEvents();
    this.resize();
  }

  // --------------------------------------------------------------------------
  // 初始化：渲染器、场景、相机、主桌、灯光与所有子系统
  // --------------------------------------------------------------------------

  _trackGeo(g) {
    this._ownedGeos.push(g);
    return g;
  }

  _trackMat(m) {
    this._ownedMats.push(m);
    return m;
  }

  _emit(name, ...args) {
    const fn = this.callbacks && this.callbacks[name];
    if (typeof fn === 'function') {
      try {
        fn(...args);
      } catch (err) {
        console.error(`[CGSceneEngine] Callback ${name} error:`, err);
      }
    }
  }

  _initRendererAndScene() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(this._pixelRatio);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x020202);
    this.scene.fog = new THREE.FogExp2(0x020202, 0.068);

    this.camera = new THREE.PerspectiveCamera(
      this._computeEffectiveFov(this._camFov),
      this._width / Math.max(1, this._height),
      0.1,
      45
    );
    this.camera.position.copy(this._camPos);
    this.camera.lookAt(this._camTarget);
  }

  /**
   * 动态水平视野守恒（Horizontal-FOV Preservation）：
   * - aspect >= REF_ASPECT (1.55，即标准 16:10 / 16:9 PC 桌面端) 时严格返回 baseFov，零改动
   * - aspect < 1.55（窄屏 / 竖屏手机）时按水平视野守恒自动拓宽垂直 FOV，确保牌桌、头骨与三层货架完整入镜
   */
  _computeEffectiveFov(baseFov) {
    const aspect = this._width / Math.max(1, this._height);
    if (aspect >= REF_ASPECT) return baseFov;
    const baseRad = THREE.MathUtils.degToRad(baseFov);
    const ratio = REF_ASPECT / Math.max(aspect, 0.45);
    const effRad = 2 * Math.atan(Math.tan(baseRad * 0.5) * ratio);
    const maxFov = aspect < 0.85 ? 112 : 78;
    return clamp(THREE.MathUtils.radToDeg(effRad), baseFov, maxFov);
  }

  _buildHeroTable() {
    this.tableGroup = new THREE.Group();
    this.scene.add(this.tableGroup);

    // 1. 绿毡桌面（W=5.8, D=3.6，顶面严格位于 y=0）
    const feltPBR = createFeltPBRTextures();
    feltPBR.map.repeat.set(2.2, 1.4);
    feltPBR.normalMap.repeat.set(2.2, 1.4);
    feltPBR.roughnessMap.repeat.set(2.2, 1.4);

    const feltMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: feltPBR.map,
        normalMap: feltPBR.normalMap,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: feltPBR.roughnessMap,
        roughness: 0.92,
        metalness: 0.02,
      })
    );

    const feltMesh = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(FELT_W, 0.18, FELT_D)), feltMat);
    feltMesh.position.set(0, -0.09, 0);
    feltMesh.receiveShadow = true;
    this.tableGroup.add(feltMesh);

    // 内沿深色压痕阴影细条（模拟绿毡塞入木框缝隙的 AO 折痕）
    const seamMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x031107,
        transparent: true,
        opacity: 0.58,
      })
    );
    const seamThickness = 0.065;
    const seamLongGeo = this._trackGeo(new THREE.PlaneGeometry(RAIL_INNER_W, seamThickness));
    const seamShortGeo = this._trackGeo(new THREE.PlaneGeometry(seamThickness, RAIL_INNER_D));
    for (const sz of [-RAIL_INNER_D * 0.5 + seamThickness * 0.5, RAIL_INNER_D * 0.5 - seamThickness * 0.5]) {
      const m = new THREE.Mesh(seamLongGeo, seamMat);
      m.rotation.x = -Math.PI * 0.5;
      m.position.set(0, 0.002, sz);
      this.tableGroup.add(m);
    }
    for (const sx of [-RAIL_INNER_W * 0.5 + seamThickness * 0.5, RAIL_INNER_W * 0.5 - seamThickness * 0.5]) {
      const m = new THREE.Mesh(seamShortGeo, seamMat);
      m.rotation.x = -Math.PI * 0.5;
      m.position.set(sx, 0.002, 0);
      this.tableGroup.add(m);
    }

    // 2. 四周做旧胡桃木斜角围栏（Beveled Wooden Rail Frame）
    const woodPBR = createWoodPBRTextures();
    const woodMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: woodPBR.map,
        normalMap: woodPBR.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughnessMap: woodPBR.roughnessMap,
        roughness: 0.85,
        metalness: 0.08,
      })
    );

    const railGeo = this._trackGeo(buildBeveledWoodRailGeometry());
    const railMesh = new THREE.Mesh(railGeo, woodMat);
    railMesh.castShadow = true;
    railMesh.receiveShadow = true;
    this.tableGroup.add(railMesh);

    // 3. 桌底黑木承重裙框与四只沉重方腿（远景 TITLE_FAR / 运镜时呈现完整实体牌桌）
    const legMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: woodPBR.map,
        color: 0x523624,
        roughness: 0.86,
        metalness: 0.06,
      })
    );
    const underBody = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(5.65, 0.24, 3.45)), legMat);
    underBody.position.set(0, -0.24, 0);
    this.tableGroup.add(underBody);

    const legGeo = this._trackGeo(new THREE.BoxGeometry(0.24, 2.8, 0.24));
    for (const lx of [-2.58, 2.58]) {
      for (const lz of [-1.48, 1.48]) {
        const leg = new THREE.Mesh(legGeo, legMat);
        leg.position.set(lx, -1.72, lz);
        this.tableGroup.add(leg);
      }
    }

    // 4. 古旧黄铜转角护片（微弱反光点缀台球牌桌工艺）
    const brassCornerMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7c5e2c,
        roughness: 0.34,
        metalness: 0.84,
      })
    );
    const cornerStudGeo = this._trackGeo(new THREE.CylinderGeometry(0.032, 0.036, 0.014, 10));
    const studOffsets = [
      [-2.96, -1.86],
      [2.96, -1.86],
      [-2.96, 1.86],
      [2.96, 1.86],
    ];
    for (const [sx, sz] of studOffsets) {
      const stud = new THREE.Mesh(cornerStudGeo, brassCornerMat);
      stud.position.set(sx, RAIL_HEIGHT + 0.005, sz);
      this.tableGroup.add(stud);
    }
  }

  _buildHangingLampAndAtmosphere() {
    // 吊灯枢轴悬于天花板暗处 y=6.2，灯罩口悬于 y=3.55
    this.lampPivot = new THREE.Group();
    this.lampPivot.position.set(0, 6.2, 0);
    this.scene.add(this.lampPivot);

    const lampHead = new THREE.Group();
    lampHead.position.set(0, 3.55 - 6.2, 0); // 世界 y = 3.55
    this.lampPivot.add(lampHead);

    // 铸铁吊线
    const cordMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x181412,
        roughness: 0.72,
        metalness: 0.55,
      })
    );
    const cord = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 2.75, 8)), cordMat);
    cord.position.y = 1.55;
    lampHead.add(cord);

    // 黄铜灯头螺口
    const collar = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(0.072, 0.095, 0.16, 16)),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x624a28, roughness: 0.42, metalness: 0.78 }))
    );
    collar.position.y = 0.34;
    lampHead.add(collar);

    // LatheGeometry 旧工业弧形铸铁灯罩
    const shadeProfile = [
      new THREE.Vector2(0.07, 0.30),
      new THREE.Vector2(0.14, 0.24),
      new THREE.Vector2(0.29, 0.15),
      new THREE.Vector2(0.45, 0.05),
      new THREE.Vector2(0.54, -0.02),
      new THREE.Vector2(0.51, -0.04),
    ];
    const outerShadeMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x261a14,
        roughness: 0.56,
        metalness: 0.72,
        side: THREE.FrontSide,
      })
    );
    const innerShadeMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9b37c,
        roughness: 0.48,
        metalness: 0.18,
        emissive: new THREE.Color(0xffaa4c),
        emissiveIntensity: 0.75,
        side: THREE.BackSide,
      })
    );
    const shadeGeo = this._trackGeo(new THREE.LatheGeometry(shadeProfile, 36));
    lampHead.add(new THREE.Mesh(shadeGeo, outerShadeMat));
    lampHead.add(new THREE.Mesh(shadeGeo, innerShadeMat));

    // 暖黄钨丝灯泡
    this.bulbMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd59c,
        emissive: new THREE.Color(0xffb355),
        emissiveIntensity: 2.2,
        roughness: 0.18,
        metalness: 0.0,
      })
    );
    const bulb = new THREE.Mesh(this._trackGeo(new THREE.SphereGeometry(0.105, 18, 14)), this.bulbMat);
    bulb.scale.set(0.88, 1.18, 0.88);
    bulb.position.y = 0.05;
    lampHead.add(bulb);

    // 主聚光灯（2048x2048 PCFSoftShadowMap，收紧视锥深度区间杜绝接触自阴影条纹）
    this.mainSpotLight = new THREE.SpotLight(0xffcb86, 52, 16, Math.PI * 0.36, 0.62, 1.35);
    this.mainSpotLight.position.set(0, -0.06, 0);
    this.mainSpotLight.castShadow = true;
    this.mainSpotLight.shadow.mapSize.set(2048, 2048);
    this.mainSpotLight.shadow.bias = -0.00018;
    this.mainSpotLight.shadow.normalBias = 0.036;
    this.mainSpotLight.shadow.radius = 2.6;
    this.mainSpotLight.shadow.camera.near = 1.25;
    this.mainSpotLight.shadow.camera.far = 6.2;
    this.mainSpotLight.shadow.focus = 1.0;

    this.mainSpotTarget = new THREE.Object3D();
    this.mainSpotTarget.position.set(0, 0, 0);
    this.scene.add(this.mainSpotTarget);
    this.mainSpotLight.target = this.mainSpotTarget;
    lampHead.add(this.mainSpotLight);

    // 三点桌游补光：暖暗环境光（0.36）+ 绿毡暖反光 + 前侧暖补光（Front Soft Fill，确保骰子竖直立面呈现温润象牙层次）
    this.hemiLight = new THREE.HemisphereLight(0x463220, 0x080604, 0.36);
    this.scene.add(this.hemiLight);

    this.frontFillLight = new THREE.DirectionalLight(0xffe4bc, 0.52);
    this.frontFillLight.position.set(0.6, 2.2, 4.2);
    this.frontFillLight.castShadow = false;
    this.scene.add(this.frontFillLight);

    this.tableBounceLight = new THREE.PointLight(0xffaa56, 1.35, 7.2, 1.85);
    this.tableBounceLight.position.set(0, 0.72, 0.18);
    this.scene.add(this.tableBounceLight);

    // 自定义 GLSL 体积光锥与 FBM 流动烟雾
    const coneHeight = 3.72;
    const coneGeo = this._trackGeo(new THREE.CylinderGeometry(0.36, 3.38, coneHeight, 48, 18, true));
    this.volumetricMat = this._trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(0xffc982) },
          uOpacity: { value: 0.115 },
          uPulseColor: { value: new THREE.Color(0xffcb86) },
          uPulseIntensity: { value: 0.0 },
        },
        vertexShader: VOLUMETRIC_CONE_VERT,
        fragmentShader: VOLUMETRIC_CONE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    const coneMesh = new THREE.Mesh(coneGeo, this.volumetricMat);
    coneMesh.position.set(0, -coneHeight * 0.5 - 0.02, 0);
    coneMesh.renderOrder = 5;
    lampHead.add(coneMesh);

    // 260 颗漂浮微尘粒子（Suspended Dust Motes）
    const dustCount = 260;
    const positions = new Float32Array(dustCount * 3);
    const phases = new Float32Array(dustCount);
    const scales = new Float32Array(dustCount);
    const speeds = new Float32Array(dustCount);

    for (let i = 0; i < dustCount; i++) {
      const y = randRange(0.12, 3.45);
      const yFrac = clamp((3.52 - y) / 3.45, 0, 1);
      const maxR = lerp(0.55, 3.25, yFrac);
      const r = Math.sqrt(Math.random()) * maxR;
      const theta = randRange(0, TWO_PI);

      positions[i * 3] = Math.cos(theta) * r;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(theta) * r;
      phases[i] = randRange(0, TWO_PI);
      scales[i] = randRange(0.38, 1.25);
      speeds[i] = randRange(0.35, 1.15);
    }

    const dustGeo = this._trackGeo(new THREE.BufferGeometry());
    dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    dustGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    dustGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    dustGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

    this.dustMat = this._trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPixelRatio: { value: this._pixelRatio },
          uConeOrigin: { value: new THREE.Vector3(0, 3.52, 0) },
          uConeTopR: { value: 0.45 },
          uConeBotR: { value: 3.15 },
          uConeHeight: { value: 3.45 },
          uColor: { value: new THREE.Color(0xffd699) },
          uOpacity: { value: 0.62 },
        },
        vertexShader: DUST_PARTICLE_VERT,
        fragmentShader: DUST_PARTICLE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );

    this.dustPoints = new THREE.Points(dustGeo, this.dustMat);
    this.dustPoints.renderOrder = 6;
    this.scene.add(this.dustPoints);
  }

  _buildEntities() {
    this.eyes = new EyesEntity(this.scene);
    this.skull = new SkullCup(this.scene);
    this.shop = new ShopAlcove(this.scene);

    // 骰子组与共享几何（含程序化 Contact AO 软接触阴影贴图）
    this._diceGroup = new THREE.Group();
    this.scene.add(this._diceGroup);
    this._dieGeo = this._trackGeo(buildChamferedDieGeometry());
    this._dieRingGeo = this._trackGeo(new THREE.PlaneGeometry(0.92, 0.92));
    this._dieShadowGeo = this._trackGeo(new THREE.PlaneGeometry(0.80, 0.80));
    this._dieAoTex = createDieContactShadowTexture();
    this._ownedTex.push(this._dieAoTex);

    // 卡牌组与共享几何（0.92 x 1.38 x 0.022，平放桌面时 +Y 为正面、-Y 为背面）
    this._cardsGroup = new THREE.Group();
    this.scene.add(this._cardsGroup);
    const cardGeo = new THREE.BoxGeometry(0.92, 0.022, 1.38);
    // 校准 -Y 牌背 UV（Group 3，顶点索引 12..15），保证绕 Z 轴翻转 180° 后牌背图案正立无倒置
    const cardUv = cardGeo.attributes.uv;
    for (let vi = 12; vi <= 15; vi++) {
      cardUv.setXY(vi, 1 - cardUv.getX(vi), 1 - cardUv.getY(vi));
    }
    cardUv.needsUpdate = true;
    this._cardGeo = this._trackGeo(cardGeo);
    this._cardEdgeMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa48244,
        roughness: 0.34,
        metalness: 0.74,
        emissive: new THREE.Color(0x5a4018),
        emissiveIntensity: 0.14,
      })
    );
  }

  // --------------------------------------------------------------------------
  // 生命周期与事件绑定
  // --------------------------------------------------------------------------

  _bindEvents() {
    this.canvas.style.touchAction = 'none';
    this._onResize = () => this.resize();
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onPointerDown = (e) => this._handlePointerDown(e);
    this._onPointerLeave = (e) => this._handlePointerLeave(e);

    window.addEventListener('resize', this._onResize);
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.canvas.parentElement || this.canvas);
    }
  }

  start() {
    if (this._disposed || this._running) return;
    this._running = true;
    this._lastTime = performance.now();
    const tick = (now) => {
      if (!this._running || this._disposed) return;
      this._rafId = requestAnimationFrame(tick);
      const rawDt = (now - this._lastTime) * 0.001;
      this._lastTime = now;
      if (this.paused) return;
      const dt = clamp(rawDt, 0.001, 0.05);
      this._update(dt);
      this.renderer.render(this.scene, this.camera);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  resize() {
    if (this._disposed) return;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width > 0 ? rect.width : window.innerWidth || 1280));
    const h = Math.max(1, Math.round(rect.height > 0 ? rect.height : window.innerHeight || 720));
    this._width = w;
    this._height = h;
    this._pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.renderer.setPixelRatio(this._pixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = this._computeEffectiveFov(this._camFov);
    this.camera.updateProjectionMatrix();

    if (this.dustMat) {
      this.dustMat.uniforms.uPixelRatio.value = this._pixelRatio;
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._running = false;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }

    // 安全解决所有未决动画 Promise，防止外部 await 永久挂起
    for (const res of this._pendingResolvers) {
      try {
        res();
      } catch {}
    }
    this._pendingResolvers.clear();
    this._updaters.length = 0;

    if (this._diceRollResolve) {
      const r = this._diceRollResolve;
      this._diceRollResolve = null;
      try {
        r(this.getDiceValues());
      } catch {}
    }

    window.removeEventListener('resize', this._onResize);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    this.canvas.style.cursor = '';
    this.canvas.style.touchAction = '';

    this._shopInteractive = false;
    this._hoveredShopKey = null;

    this.clearDice();
    this.clearDraftCards();
    this.eyes.dispose();
    this.skull.dispose();
    this.shop.dispose();

    for (const g of this._ownedGeos) g.dispose();
    for (const m of this._ownedMats) m.dispose();
    for (const t of this._ownedTex) t.dispose();
    this._ownedGeos.length = 0;
    this._ownedMats.length = 0;
    this._ownedTex.length = 0;

    this.renderer.dispose();
  }

  // --------------------------------------------------------------------------
  // 内部动画调度器（挂接主 RAF 循环）
  // --------------------------------------------------------------------------

  _runTween(durationSec, onStep, onComplete = null, tokenCheck = null) {
    if (this._disposed) return Promise.resolve();
    const dur = Math.max(0.001, durationSec);
    return new Promise((resolve) => {
      const done = () => {
        this._pendingResolvers.delete(done);
        resolve();
      };
      this._pendingResolvers.add(done);

      let elapsed = 0;
      this._updaters.push((dt) => {
        if (tokenCheck && !tokenCheck()) {
          done();
          return true;
        }
        elapsed += dt;
        const t = clamp(elapsed / dur, 0, 1);
        onStep(t, dt);
        if (t >= 1) {
          if (onComplete) onComplete();
          done();
          return true;
        }
        return false;
      });
    });
  }

  _delay(durationSec, tokenCheck = null) {
    return this._runTween(durationSec, () => {}, null, tokenCheck);
  }

  // --------------------------------------------------------------------------
  // 主帧更新循环
  // --------------------------------------------------------------------------

  _update(dt) {
    this._elapsed += dt;

    // 1. 推进注册动画更新器
    if (this._updaters.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this._updaters.length; i++) {
        const fn = this._updaters[i];
        const finished = fn(dt);
        if (!finished) {
          this._updaters[writeIdx++] = fn;
        }
      }
      this._updaters.length = writeIdx;
    }

    // 2. 更新头顶吊灯微摆、电压微颤与脉冲光
    this._updateLampAndAtmosphere(dt);

    // 3. 更新物理骨骰（1/240s 子步进 + 选骰浮起与光环动画）
    this._updateDiceSystem(dt);

    // 4. 更新塔罗牌平滑姿态与交互动画
    this._updateCardSystem(dt);

    // 5. 更新对面 👀 眼睛视线追踪与表情
    this._updateEyesTracking(dt);

    // 6. 更新头骨骰盅呼吸与交互光效
    this.skull.update(dt, this._elapsed);

    // 7. 更新商店角落灯光与烛火
    this.shop.update(dt, this._elapsed, this._pixelRatio);

    // 8. 更新镜头震动与最终相机矩阵
    this._updateCameraFinal(dt);
  }

  _updateLampAndAtmosphere(dt) {
    const t = this._elapsed;

    // 轻微工业吊灯摆动
    this.lampPivot.rotation.z = Math.sin(t * 0.78) * 0.014 + Math.sin(t * 1.92) * 0.004;
    this.lampPivot.rotation.x = Math.cos(t * 0.63) * 0.009;

    // 略微同步聚光落点微移
    this.mainSpotTarget.position.set(Math.sin(t * 0.78) * 0.06, 0, Math.cos(t * 0.63) * 0.04);

    // 复古钨丝电压微颤
    const hum = 1.0 + Math.sin(t * 11.7) * 0.014 + Math.sin(t * 27.3) * 0.008 + Math.sin(t * 4.1) * 0.012;

    // 衰减外触发的牌桌灯光脉冲
    if (this._pulseIntensity > 0.001) {
      this._pulseIntensity = Math.max(0, this._pulseIntensity * Math.exp(-5.4 * dt));
    } else {
      this._pulseIntensity = 0;
    }

    const baseSpot = this._currentPreset === 'SHOP_VIEW' ? 20 : 52;
    const targetIntensity = baseSpot * hum + this._pulseIntensity * 34;
    this.mainSpotLight.intensity = damp(this.mainSpotLight.intensity, targetIntensity, 14, dt);

    if (this.frontFillLight) {
      const targetFill = this._currentPreset === 'SHOP_VIEW' ? 0.12 : 0.52;
      this.frontFillLight.intensity = damp(this.frontFillLight.intensity, targetFill, 8, dt);
    }

    this._tmpSpotColor.copy(this._baseSpotColor).lerp(this._pulseColor, clamp(this._pulseIntensity * 0.65, 0, 0.85));
    this.mainSpotLight.color.copy(this._tmpSpotColor);

    this.bulbMat.emissiveIntensity = 2.2 * hum + this._pulseIntensity * 1.4;
    this.volumetricMat.uniforms.uTime.value = t;
    this.volumetricMat.uniforms.uPulseColor.value.copy(this._pulseColor);
    this.volumetricMat.uniforms.uPulseIntensity.value = this._pulseIntensity;
    this.volumetricMat.uniforms.uOpacity.value = (this._currentPreset === 'SHOP_VIEW' ? 0.05 : 0.115) * hum;

    this.dustMat.uniforms.uTime.value = t;
  }

  _updateEyesTracking(dt) {
    if (!this.eyes.root.visible) return;

    // 视线追踪优先级：滚动中的骰子质心 > 当前悬停卡牌 > 玩家指针桌面落点
    if (this._dicePhysicsActive && this._dice.length > 0) {
      _tmpV1.set(0, 0, 0);
      let cnt = 0;
      for (let i = 0; i < this._dice.length; i++) {
        const d = this._dice[i];
        if (!d.locked && !d.settled) {
          _tmpV1.add(d.pos);
          cnt++;
        }
      }
      if (cnt > 0) {
        _tmpV1.divideScalar(cnt);
        this.eyes.setLookTarget(_tmpV1);
      }
    } else if (this._hoveredCardOrigIndex >= 0 && this._draftCards[this._hoveredCardOrigIndex]) {
      this.eyes.setLookTarget(this._draftCards[this._hoveredCardOrigIndex].mesh.position);
    } else if (this._hoveredDieIndex >= 0 && this._dice[this._hoveredDieIndex]) {
      this.eyes.setLookTarget(this._dice[this._hoveredDieIndex].mesh.position);
    } else {
      this.eyes.setLookTarget(this._pointerTablePoint);
    }

    this.eyes.update(dt, this._elapsed);
  }

  _updateCameraFinal(dt) {
    // 衰减镜头创伤震动
    if (this._trauma > 0) {
      this._trauma = Math.max(0, this._trauma - 1.85 * dt);
    }

    const shake = this._trauma * this._trauma;
    const t = this._elapsed;

    // 极微弱呼吸感镜头漂移（静止机位也具备活 CG 质感）
    const breatheX = Math.sin(t * 0.42) * 0.022;
    const breatheY = Math.cos(t * 0.56) * 0.016;

    const shakeX = shake * (Math.sin(t * 53.1) * 0.14 + Math.cos(t * 37.7) * 0.09);
    const shakeY = shake * (Math.cos(t * 47.3) * 0.12 + Math.sin(t * 61.9) * 0.07);
    const shakeRoll = shake * Math.sin(t * 43.2) * 0.042;

    this.camera.position.set(
      this._camPos.x + breatheX + shakeX,
      this._camPos.y + breatheY + shakeY,
      this._camPos.z
    );
    this.camera.lookAt(
      this._camTarget.x + shakeX * 0.35,
      this._camTarget.y + shakeY * 0.35,
      this._camTarget.z
    );
    if (Math.abs(shakeRoll) > 1e-5) {
      this.camera.rotateZ(shakeRoll);
    }
    const effFov = this._computeEffectiveFov(this._camFov);
    if (Math.abs(this.camera.fov - effFov) > 0.01) {
      this.camera.fov = effFov;
      this.camera.updateProjectionMatrix();
    }
  }

  // --------------------------------------------------------------------------
  // 镜头与冲击反馈公开 API
  // --------------------------------------------------------------------------

  addScreenShake(trauma = 0.35) {
    const val = Number(trauma);
    if (!Number.isFinite(val) || val <= 0) return;
    this._trauma = clamp(this._trauma + val, 0, 1.0);
  }

  pulseTableLight(colorHex = 0xffd580, intensity = 0.85) {
    try {
      this._pulseColor.set(colorHex);
    } catch {
      this._pulseColor.setHex(0xffd580);
    }
    const amt = clamp(Number(intensity) || 0.7, 0.1, 2.5);
    this._pulseIntensity = Math.max(this._pulseIntensity, amt);
  }

  /**
   * 平滑运镜切换；进入或离开 SHOP_VIEW 自动执行“拉远 -> 旋转 110° -> 推近”三段曲线运镜
   */
  transitionCamera(preset, durationMs = 1100) {
    const targetCfg = CAMERA_PRESETS[preset] || CAMERA_PRESETS.TABLE_HERO;
    const prevPreset = this._currentPreset;
    this._currentPreset = CAMERA_PRESETS[preset] ? preset : 'TABLE_HERO';

    const token = ++this._cameraOpToken;
    const startPos = this._camPos.clone();
    const startTarget = this._camTarget.clone();
    const startFov = this._camFov;

    const endPos = targetCfg.pos.clone();
    const endTarget = targetCfg.target.clone();
    const endFov = targetCfg.fov;

    const enteringShop = this._currentPreset === 'SHOP_VIEW' && prevPreset !== 'SHOP_VIEW';
    const leavingShop = prevPreset === 'SHOP_VIEW' && this._currentPreset !== 'SHOP_VIEW';

    this.shop.setActiveFocus(this._currentPreset === 'SHOP_VIEW');

    const durSec = Math.max(0.08, (Number(durationMs) || 1100) * 0.001);

    if (enteringShop || leavingShop) {
      // 三段电影感曲线：拉远至室心 -> 旋转转向 110° 暗黑货架 -> 推近定格（返回时反向）
      const midPullBack = new THREE.Vector3(0.45, 3.65, 6.25);
      const midSwing = new THREE.Vector3(2.15, 2.75, 4.05);
      const posCurve = enteringShop
        ? new THREE.CatmullRomCurve3([startPos, midPullBack, midSwing, endPos], false, 'centripetal', 0.5)
        : new THREE.CatmullRomCurve3([startPos, midSwing, midPullBack, endPos], false, 'centripetal', 0.5);

      const midTargetA = new THREE.Vector3(1.6, 0.75, 0.25);
      const midTargetB = new THREE.Vector3(4.8, 1.05, 1.65);
      const targetCurve = enteringShop
        ? new THREE.CatmullRomCurve3([startTarget, midTargetA, midTargetB, endTarget], false, 'centripetal', 0.5)
        : new THREE.CatmullRomCurve3([startTarget, midTargetB, midTargetA, endTarget], false, 'centripetal', 0.5);

      return this._runTween(
        Math.max(durSec, 1.05),
        (rawT) => {
          const t = easeInOutCubic(rawT);
          posCurve.getPoint(t, this._camPos);
          targetCurve.getPoint(t, this._camTarget);
          this._camFov = lerp(startFov, endFov, t);
        },
        () => {
          this._camPos.copy(endPos);
          this._camTarget.copy(endTarget);
          this._camFov = endFov;
        },
        () => this._cameraOpToken === token
      );
    }

    return this._runTween(
      durSec,
      (rawT) => {
        const t = easeInOutCubic(rawT);
        this._camPos.lerpVectors(startPos, endPos, t);
        this._camTarget.lerpVectors(startTarget, endTarget, t);
        this._camFov = lerp(startFov, endFov, t);
      },
      () => {
        this._camPos.copy(endPos);
        this._camTarget.copy(endTarget);
        this._camFov = endFov;
      },
      () => this._cameraOpToken === token
    );
  }

  // --------------------------------------------------------------------------
  // 对面 👀 眼睛实体公开 API
  // --------------------------------------------------------------------------

  summonEyes() {
    const token = ++this._eyesOpToken;
    this.eyes.root.visible = true;
    this.eyes.summoned = false;
    const fromPos = this.eyes.root.position.y < 0.2 ? this.eyes.hiddenPos.clone() : this.eyes.root.position.clone();
    const toPos = this.eyes.activePos.clone();

    return this._runTween(
      0.92,
      (rawT) => {
        const t = easeOutCubic(rawT);
        this.eyes.root.position.lerpVectors(fromPos, toPos, t);
        const sc = lerp(0.55, 1.0, easeOutBack(rawT, 1.1));
        this.eyes.root.scale.setScalar(sc);
        this.eyes.eyeLight.intensity = lerp(0, 0.95, t);
      },
      () => {
        this.eyes.root.position.copy(toPos);
        this.eyes.root.scale.setScalar(1);
        this.eyes.summoned = true;
        this.eyes.triggerBlink();
      },
      () => this._eyesOpToken === token
    );
  }

  hideEyes() {
    const token = ++this._eyesOpToken;
    this.eyes.summoned = false;
    this.eyes.setAttentionPlaque(false);
    const fromPos = this.eyes.root.position.clone();
    const toPos = this.eyes.hiddenPos.clone();

    return this._runTween(
      0.65,
      (rawT) => {
        const t = easeInCubic(rawT);
        this.eyes.root.position.lerpVectors(fromPos, toPos, t);
        this.eyes.root.scale.setScalar(lerp(1, 0.45, t));
        this.eyes.eyeLight.intensity = lerp(0.95, 0, t);
      },
      () => {
        this.eyes.root.visible = false;
        this.eyes.root.position.copy(toPos);
      },
      () => this._eyesOpToken === token
    );
  }

  setEyesMood(mood) {
    this.eyes.setMood(mood);
  }

  /**
   * 开启/关闭对面 👀 眼球向右侧交互铭牌斜瞄引导（Diegetic Attention Gaze Cue）
   * @param {boolean} active
   */
  setEyesAttentionPlaque(active) {
    if (this._disposed || !this.eyes) return;
    this.eyes.setAttentionPlaque(Boolean(active));
  }

  getEyesAnchorScreenPos() {
    return this.eyes.getAnchorScreenPos(this.camera, this._width, this._height);
  }

  // --------------------------------------------------------------------------
  // 头骨骰盅公开 API
  // --------------------------------------------------------------------------

  presentSkull(owner = 'player') {
    const token = ++this._skullOpToken;
    this.skull.owner = owner === 'opponent' ? 'opponent' : 'player';
    this.skull.busy = true;
    const targetPos = this.skull.owner === 'opponent' ? this.skull.opponentRestPos : this.skull.playerRestPos;

    if (!this.skull.root.visible) {
      this.skull.root.visible = true;
      this.skull.root.position.copy(this.skull.hiddenPos);
      this.skull.root.scale.setScalar(0.5);
    }

    const startPos = this.skull.root.position.clone();
    const startScale = this.skull.root.scale.x;

    return this._runTween(
      0.65,
      (rawT) => {
        const t = easeOutCubic(rawT);
        this.skull.root.position.lerpVectors(startPos, targetPos, t);
        this.skull.root.scale.setScalar(lerp(startScale, this.skull.restScale, t));
      },
      () => {
        this.skull.root.position.copy(targetPos);
        this.skull.root.scale.setScalar(this.skull.restScale);
        this.skull.busy = false;
      },
      () => this._skullOpToken === token
    );
  }

  hideSkull() {
    const token = ++this._skullOpToken;
    this.skull.interactive = false;
    this.skull.hovered = false;
    this.skull.busy = true;
    if (!this.skull.root.visible) {
      this.skull.busy = false;
      return Promise.resolve();
    }

    const startPos = this.skull.root.position.clone();
    const endPos = this.skull.hiddenPos.clone();
    const startScale = this.skull.root.scale.x;

    return this._runTween(
      0.55,
      (rawT) => {
        const t = easeInCubic(rawT);
        this.skull.root.position.lerpVectors(startPos, endPos, t);
        this.skull.root.scale.setScalar(lerp(startScale, 0.4, t));
      },
      () => {
        this.skull.root.visible = false;
        this.skull.busy = false;
      },
      () => this._skullOpToken === token
    );
  }

  setSkullInteractive(enabled) {
    const flag = Boolean(enabled);
    this.skull.interactive = flag;
    if (flag) {
      this.skull.owner = 'player';
      if (!this.skull.root.visible) {
        this.presentSkull('player');
      }
    } else {
      this.skull.hovered = false;
    }
  }

  // --------------------------------------------------------------------------
  // 真实 3D 子步进刚体骨骰系统（DicePhysicsWorld）
  // --------------------------------------------------------------------------

  _createDieEntity(index, color = null) {
    const faceSet = createDiceFaceMaterialSet(); // 按 value 1..6 顺序，索引 0..5
    const skullBonePBR = createSkullBonePBRTextures();

    // 按 DICE_FACE_DEFS 顺序构建 6 面材质：+Y=1, -Y=6, +Z=2, -Z=5, +X=3, -X=4
    const mats = [];
    for (let g = 0; g < 6; g++) {
      const val = DICE_FACE_DEFS[g].value;
      const texPack = faceSet[val - 1];
      mats.push(
        new THREE.MeshStandardMaterial({
          map: texPack.map,
          normalMap: texPack.normalMap,
          normalScale: new THREE.Vector2(1.15, 1.15),
          roughnessMap: texPack.roughnessMap,
          roughness: 0.72,
          metalness: 0.04,
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0.0,
        })
      );
    }

    // 第 7 材质组：陈年骨色倒角棱边与圆角
    mats.push(
      new THREE.MeshStandardMaterial({
        color: 0xcab895,
        normalMap: skullBonePBR.normalMap,
        normalScale: new THREE.Vector2(0.28, 0.28),
        roughness: 0.48,
        metalness: 0.04,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0.0,
      })
    );

    const mesh = new THREE.Mesh(this._dieGeo, mats);
    mesh.castShadow = true;
    // 杜绝小尺寸倒角立方体自身发生自阴影条纹与底座黑斑异常，接触影由下方程序化 Contact AO 平面承载
    mesh.receiveShadow = false;
    mesh.userData.dieIndex = index;
    this._diceGroup.add(mesh);

    // 程序化软接触阴影平面（Contact AO，NormalBlending 半透明黑褐软径向渐变，随高度动态衰减）
    const aoMat = new THREE.MeshBasicMaterial({
      map: this._dieAoTex,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      blending: THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const aoMesh = new THREE.Mesh(this._dieShadowGeo, aoMat);
    aoMesh.rotation.x = -Math.PI * 0.5;
    aoMesh.position.y = 0.003;
    aoMesh.renderOrder = 1;
    aoMesh.visible = false;
    this._diceGroup.add(aoMesh);

    // 底部荧光光环（翡翠绿高光仅保留于此，绝不污染骨骰本体）
    const ringMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x2fb880) },
        uOpacity: { value: 0.0 },
        uTime: { value: 0 },
        uPulse: { value: 0 },
      },
      vertexShader: DIE_RING_VERT,
      fragmentShader: DIE_RING_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ringMesh = new THREE.Mesh(this._dieRingGeo, ringMat);
    ringMesh.rotation.x = -Math.PI * 0.5;
    ringMesh.position.y = 0.010;
    ringMesh.renderOrder = 2;
    ringMesh.visible = false;
    this._diceGroup.add(ringMesh);

    return {
      index,
      specialTint: color ? new THREE.Color(color) : null,
      mesh,
      mats,
      aoMesh,
      aoMat,
      ringMesh,
      ringMat,
      // 刚体物理状态（静止基底净空 y = DIE_HALF + 0.003）
      pos: new THREE.Vector3(0, DIE_REST_Y, 0),
      vel: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      angVel: new THREE.Vector3(),
      // 逻辑与表现状态
      value: 1,
      settled: true,
      lowEnergyTime: 0,
      aligning: false,
      alignFromQuat: new THREE.Quaternion(),
      alignTargetQuat: new THREE.Quaternion(),
      alignProgress: 0,
      locked: false,
      selected: false,
      selectStyle: 'player', // 'player' | 'opponent' | 'scored'
      dimmed: false,
      hoverAmount: 0,
      selectLift: 0,
      pulseTime: 0,
      pulseIntensity: 0,
      pulseDuration: 0.42,
      flipping: false,
    };
  }

  clearDice() {
    this._diceOpToken++;
    this._dicePhysicsActive = false;
    this._hoveredDieIndex = -1;
    if (this._diceRollResolve) {
      const r = this._diceRollResolve;
      this._diceRollResolve = null;
      r([]);
    }

    for (let i = 0; i < this._dice.length; i++) {
      const d = this._dice[i];
      this._diceGroup.remove(d.mesh);
      this._diceGroup.remove(d.aoMesh);
      this._diceGroup.remove(d.ringMesh);
      for (const m of d.mats) m.dispose();
      d.aoMat.dispose();
      d.ringMat.dispose();
    }
    this._dice.length = 0;
  }

  getDiceValues() {
    return this._dice.map((d) => d.value);
  }

  setDiceInteractive(enabled) {
    this._diceInteractive = Boolean(enabled);
    if (!this._diceInteractive && this._hoveredDieIndex !== -1) {
      this._hoveredDieIndex = -1;
      this._emit('onDiceHover', -1, 0);
    }
  }

  setDiceSelection(indices = [], style = 'player') {
    const selSet = new Set(Array.isArray(indices) ? indices : []);
    const normStyle = style === 'opponent' ? 'opponent' : style === 'scored' ? 'scored' : 'player';
    for (let i = 0; i < this._dice.length; i++) {
      const d = this._dice[i];
      d.selected = selSet.has(i);
      if (d.selected) {
        d.selectStyle = normStyle;
      }
    }
  }

  pulseDie(index, intensity = 1.0) {
    const d = this._dice[index];
    if (!d) return;
    d.pulseTime = 0.001;
    d.pulseIntensity = clamp(Number(intensity) || 1.0, 0.35, 2.2);
    d.pulseDuration = 0.42;
  }

  setDieFaceValue(index, newValue) {
    const d = this._dice[index];
    const targetVal = clamp(Math.trunc(Number(newValue) || 1), 1, 6);
    if (!d) return Promise.resolve();

    const oldVal = d.value;
    d.value = targetVal;
    d.settled = true;
    d.aligning = false;
    d.flipping = true;

    const startPos = d.pos.clone();
    const startQuat = d.quat.clone();
    // 目标精确平放四元数（附带轻微自然偏航）
    const yawQuat = new THREE.Quaternion().setFromAxisAngle(UP_VEC, randRange(-0.18, 0.18));
    const endQuat = yawQuat.multiply(VALUE_TO_UP_QUAT[targetVal].clone()).normalize();
    const midSpinAxis = new THREE.Vector3(randRange(-1, 1), 0.25, randRange(-1, 1)).normalize();
    const extraFlip = oldVal === targetVal ? 0 : Math.PI * 2;
    const token = this._diceOpToken;

    return this._runTween(
      0.38,
      (rawT) => {
        const t = easeInOutCubic(rawT);
        const hop = Math.sin(rawT * Math.PI) * 0.52;
        d.pos.set(startPos.x, startPos.y + hop, startPos.z);

        d.quat.slerpQuaternions(startQuat, endQuat, t);
        if (extraFlip > 0) {
          _tmpQ.setFromAxisAngle(midSpinAxis, extraFlip * rawT * (1 - rawT) * 1.45);
          d.quat.premultiply(_tmpQ).normalize();
        }
      },
      () => {
        d.pos.copy(startPos);
        d.pos.y = DIE_REST_Y;
        d.quat.copy(endQuat);
        d.value = targetVal;
        d.flipping = false;
        this._emit('onDiceImpact', 0.48, 'felt', tablePan(d.pos.x));
        this.pulseDie(index, 1.05);
      },
      () => this._diceOpToken === token && this._dice[index] === d
    );
  }

  async setAllDiceValue(newValue) {
    const targetVal = clamp(Math.trunc(Number(newValue) || 6), 1, 6);
    const token = this._diceOpToken;
    this.addScreenShake(0.32);
    this.pulseTableLight(0xd93829, 0.95);

    const tasks = [];
    for (let i = 0; i < this._dice.length; i++) {
      tasks.push(
        (async () => {
          if (i > 0) {
            await this._delay(0.05 * i, () => this._diceOpToken === token);
          }
          if (this._diceOpToken !== token) return;
          await this.setDieFaceValue(i, targetVal);
        })()
      );
    }
    await Promise.all(tasks);
  }

  /**
   * 完整头骨摇骰 + 真实子步进 OBB 物理滚落，返回最终点数数组
   */
  async rollDice({ count = 6, owner = 'player', speedMult = 1, specialColors = [] } = {}) {
    const diceCount = clamp(Math.trunc(Number(count) || 6), 1, 9);
    const spd = clamp(Number(speedMult) || 1, 0.5, 3);
    const isOpp = owner === 'opponent';

    this.clearDice();
    const token = ++this._diceOpToken;
    const skullToken = ++this._skullOpToken;

    this._diceInteractive = false;
    this.skull.owner = isOpp ? 'opponent' : 'player';
    this.skull.busy = true;
    this.skull.interactive = false;
    this.skull.hovered = false;

    // 创建骰子实体并初始隐藏于头骨内部
    for (let i = 0; i < diceCount; i++) {
      const d = this._createDieEntity(i, specialColors[i - (diceCount - specialColors.length)]);
      d.mesh.visible = false;
      d.settled = false;
      d.locked = false;
      this._dice.push(d);
    }

    const activeIndices = this._dice.map((_, i) => i);
    await this._choreographSkullPour(activeIndices, isOpp, spd, token, skullToken);
    if (this._diceOpToken !== token) return this.getDiceValues();

    return this._waitForDicePhysicsSettle(spd, token);
  }

  // 只把新骰从盅里掷出。原骰保留点数、选中状态与桌面位置。
  async addSpecialDie(color, speedMult) {
    const index = this._dice.length;
    const die = this._createDieEntity(index, color);
    die.mesh.visible = false;
    die.settled = false;
    this._dice.push(die);
    const token = ++this._diceOpToken;
    const skullToken = ++this._skullOpToken;
    this.skull.busy = true;
    await this._choreographSkullPour([index], false, speedMult, token, skullToken);
    return this._waitForDicePhysicsSettle(speedMult, token);
  }

  // 拓骨蜡模：在被复制骰旁凭空凝结 1 颗同点幽灵蜡骰（仅限本手）
  async addClonedDie(sourceIndex, faceValue, color = 0xf2d4a2, speedMult = 1) {
    const targetVal = clamp(Math.trunc(Number(faceValue) || 1), 1, 6);
    const spd = clamp(Number(speedMult) || 1, 0.5, 3);
    const index = this._dice.length;
    const die = this._createDieEntity(index, color);
    const src = this._dice[sourceIndex];

    // 寻一处不与现有骰子重叠的桌面落点
    const basePos = src ? src.pos.clone() : new THREE.Vector3(0, DIE_REST_Y, 0.55);
    const candidateOffsets = [
      [0.64, 0.08], [-0.64, 0.08], [0.0, 0.64], [0.0, -0.64],
      [0.58, 0.52], [-0.58, 0.52], [0.58, -0.52], [-0.58, -0.52],
      [1.15, 0.0], [-1.15, 0.0],
    ];
    let targetX = clamp(basePos.x + 0.64, -2.55, 2.55);
    let targetZ = clamp(basePos.z, -0.65, 1.45);
    for (const [ox, oz] of candidateOffsets) {
      const cx = clamp(basePos.x + ox, -2.55, 2.55);
      const cz = clamp(basePos.z + oz, -0.65, 1.45);
      const clear = this._dice.every((other) => {
        const dx = other.pos.x - cx;
        const dz = other.pos.z - cz;
        return dx * dx + dz * dz >= 0.30;
      });
      if (clear) {
        targetX = cx;
        targetZ = cz;
        break;
      }
    }

    const yawQuat = new THREE.Quaternion().setFromAxisAngle(UP_VEC, randRange(-0.14, 0.14));
    const endQuat = yawQuat.multiply(VALUE_TO_UP_QUAT[targetVal].clone()).normalize();

    die.pos.set(basePos.x, DIE_REST_Y + 0.12, basePos.z);
    die.quat.copy(endQuat);
    die.value = targetVal;
    die.settled = true;
    die.aligning = false;
    die.flipping = true;
    die.mesh.visible = true;
    die.mesh.position.copy(die.pos);
    die.mesh.quaternion.copy(die.quat);
    die.mesh.scale.setScalar(0.15);
    this._dice.push(die);

    const token = ++this._diceOpToken;
    const startPos = die.pos.clone();
    const endPos = new THREE.Vector3(targetX, DIE_REST_Y, targetZ);
    await this._runTween(
      0.36 / spd,
      (rawT) => {
        const t = easeOutCubic(rawT);
        die.pos.lerpVectors(startPos, endPos, t);
        die.pos.y = DIE_REST_Y + Math.sin(rawT * Math.PI) * 0.46;
        die.mesh.position.copy(die.pos);
        die.mesh.scale.setScalar(lerp(0.15, 1.0, t));
      },
      () => {
        die.pos.copy(endPos);
        die.mesh.position.copy(endPos);
        die.mesh.scale.setScalar(1.0);
        die.value = targetVal;
        die.flipping = false;
        this._emit('onDiceImpact', 0.53, 'felt', tablePan(die.pos.x));
        this.pulseDie(index, 1.25);
      },
      () => this._diceOpToken === token && this._dice[index] === die
    );
    return this.getDiceValues();
  }

  /**
   * 锁定骰子留在桌边发光守位，其余骰子飞回头骨重摇并物理滚落
   */
  async rerollUnlockedDice({ keepIndices = [], owner = 'player', speedMult = 1 } = {}) {
    if (this._dice.length === 0) {
      return this.rollDice({ count: 6, owner, speedMult });
    }

    const spd = clamp(Number(speedMult) || 1, 0.5, 3);
    const isOpp = owner === 'opponent';
    const keepSet = new Set(Array.isArray(keepIndices) ? keepIndices : []);

    const rerollIndices = [];
    const keptList = [];
    for (let i = 0; i < this._dice.length; i++) {
      if (keepSet.has(i)) {
        keptList.push(this._dice[i]);
      } else {
        rerollIndices.push(i);
      }
    }

    if (rerollIndices.length === 0) {
      return this.getDiceValues();
    }

    const token = ++this._diceOpToken;
    const skullToken = ++this._skullOpToken;
    this._diceInteractive = false;
    this.skull.owner = isOpp ? 'opponent' : 'player';
    this.skull.busy = true;
    this.skull.interactive = false;
    this.skull.hovered = false;

    // 1. 将锁定骰子平滑排到安全守位（不挡中央落点），并标记为刚体静态碰撞体
    const parkZ = isOpp ? -1.26 : 1.24;
    const parkStep = 0.62;
    const parkStartX = -((keptList.length - 1) * parkStep) * 0.5;
    const parkTasks = keptList.map((d, k) => {
      d.locked = true;
      d.settled = true;
      d.selected = true;
      d.selectStyle = isOpp ? 'opponent' : 'player';
      const fromP = d.pos.clone();
      const toP = new THREE.Vector3(clamp(parkStartX + k * parkStep, -2.25, 2.25), DIE_REST_Y, parkZ);
      const fromQ = d.quat.clone();
      const toQ = computeFlatAlignedQuaternion(d.quat, d.value);
      return this._runTween(
        0.34 / spd,
        (rawT) => {
          const t = easeOutCubic(rawT);
          d.pos.lerpVectors(fromP, toP, t);
          d.pos.y += Math.sin(rawT * Math.PI) * 0.24;
          d.quat.slerpQuaternions(fromQ, toQ, t);
        },
        () => {
          d.pos.copy(toP);
          d.quat.copy(toQ);
        },
        () => this._diceOpToken === token
      );
    });

    // 2. 重摇骰子清除锁定态，准备飞回头骨
    for (let i = 0; i < rerollIndices.length; i++) {
      const d = this._dice[rerollIndices[i]];
      d.locked = false;
      d.selected = false;
      d.settled = false;
      d.dimmed = false;
    }

    await Promise.all([
      ...parkTasks,
      this._choreographSkullPour(rerollIndices, isOpp, spd, token, skullToken),
    ]);
    if (this._diceOpToken !== token) return this.getDiceValues();

    return this._waitForDicePhysicsSettle(spd, token);
  }

  /**
   * 头骨浮出 -> 吸收待掷骰子 -> 剧烈摇晃 -> 俯身倾斜倾倒并施加真实 3D 线/角初速度 -> 退回桌边
   */
  async _choreographSkullPour(indices, isOpp, spd, diceToken, skullToken) {
    const alive = () => this._diceOpToken === diceToken && this._skullOpToken === skullToken;

    // 准备摇骰位置
    const shakePos = isOpp ? new THREE.Vector3(0.42, 1.82, -1.35) : new THREE.Vector3(1.52, 1.72, 0.72);
    const pourPos = isOpp ? new THREE.Vector3(0.18, 1.46, -0.92) : new THREE.Vector3(1.18, 1.38, 0.44);
    const restPos = isOpp ? this.skull.opponentRestPos : this.skull.playerRestPos;

    if (!this.skull.root.visible) {
      this.skull.root.visible = true;
      this.skull.root.position.copy(isOpp ? new THREE.Vector3(0.8, 2.0, -3.2) : new THREE.Vector3(2.8, 1.4, 1.4));
      this.skull.root.scale.setScalar(0.65);
    }

    const startSkullPos = this.skull.root.position.clone();
    const startSkullScale = this.skull.root.scale.x;
    const baseYaw = isOpp ? 0.12 : -1.05;

    // 阶段 1：头骨移至摇骰位，同时已可见的待重摇骰子飞入颅骨腔内
    const visibleDice = indices.map((idx) => this._dice[idx]).filter((d) => d && d.mesh.visible);
    const dieStartPositions = visibleDice.map((d) => d.pos.clone());

    await this._runTween(
      0.34 / spd,
      (rawT) => {
        const t = easeOutCubic(rawT);
        this.skull.root.position.lerpVectors(startSkullPos, shakePos, t);
        this.skull.root.scale.setScalar(lerp(startSkullScale, 1.0, t));
        this.skull.visual.rotation.set(0.08, lerp(this.skull.visual.rotation.y, baseYaw, t), 0);

        const mouth = this.skull.getMouthWorldPosition(_tmpV1);
        for (let k = 0; k < visibleDice.length; k++) {
          const d = visibleDice[k];
          const dtCurve = easeInCubic(rawT);
          d.pos.lerpVectors(dieStartPositions[k], mouth, dtCurve);
          d.pos.y += Math.sin(rawT * Math.PI) * 0.35;
          d.mesh.scale.setScalar(lerp(1.0, 0.35, dtCurve));
        }
      },
      () => {
        for (const d of visibleDice) {
          d.mesh.visible = false;
          d.mesh.scale.setScalar(1.0);
        }
      },
      alive
    );
    if (!alive()) return;

    // 阶段 2：一段摇盅采样覆盖完整动作，避免倍速下多次触发。
    const shakeDur = 0.54 / spd;
    this._emit('onSkullShake', indices.length, isOpp, spd);

    await this._runTween(
      shakeDur,
      (rawT) => {
        const env = Math.sin(rawT * Math.PI);
        const w = rawT * Math.PI * 8.5;
        this.skull.root.position.set(
          shakePos.x + Math.sin(w) * 0.22 * env,
          shakePos.y + Math.abs(Math.cos(w * 1.15)) * 0.16 * env,
          shakePos.z + Math.cos(w * 0.9) * 0.14 * env
        );
        this.skull.visual.rotation.set(
          0.12 + Math.sin(w * 1.1) * 0.36 * env,
          baseYaw + Math.cos(w * 0.85) * 0.28 * env,
          Math.sin(w * 1.25) * 0.42 * env
        );
      },
      null,
      alive
    );
    if (!alive()) return;

    // 阶段 3：俯身倾斜倾倒骰子并释放进入真实 3D 刚体物理引擎
    const tiltRotX = isOpp ? 1.18 : 0.65;
    const tiltRotZ = isOpp ? -0.18 : 1.05;
    let released = false;

    await this._runTween(
      0.28 / spd,
      (rawT) => {
        const t = easeInOutCubic(rawT);
        this.skull.root.position.lerpVectors(shakePos, pourPos, t);
        this.skull.visual.rotation.set(
          lerp(0.12, tiltRotX, t),
          baseYaw,
          lerp(0, tiltRotZ, t)
        );

        if (!released && rawT >= 0.48) {
          released = true;
          this._releaseDiceFromSkull(indices, isOpp, spd);
        }
      },
      () => {
        if (!released) {
          this._releaseDiceFromSkull(indices, isOpp, spd);
        }
      },
      alive
    );
    if (!alive()) return;

    // 阶段 4：头骨优雅退回桌边待命（非阻塞，与骰子翻滚并发进行！）
    const afterPourPos = this.skull.root.position.clone();
    const afterPourRot = this.skull.visual.rotation.clone();
    const endYaw = isOpp ? -0.38 : -0.58;

    this._runTween(
      0.52 / spd,
      (rawT) => {
        const t = easeOutCubic(rawT);
        this.skull.root.position.lerpVectors(afterPourPos, restPos, t);
        this.skull.root.scale.setScalar(lerp(1, this.skull.restScale, t));
        this.skull.visual.rotation.set(
          lerp(afterPourRot.x, 0.05, t),
          lerp(afterPourRot.y, endYaw, t),
          lerp(afterPourRot.z, 0, t)
        );
      },
      () => {
        this.skull.root.position.copy(restPos);
        this.skull.busy = false;
      },
      () => this._skullOpToken === skullToken
    );
  }

  _releaseDiceFromSkull(indices, isOpp, spd) {
    const mouth = this.skull.getMouthWorldPosition(new THREE.Vector3());
    const n = indices.length;
    this._emit('onDicePour', tablePan(mouth.x), isOpp, n);

    // 向桌面中心抛掷的基准方向
    const throwDir = isOpp
      ? new THREE.Vector3(randRange(-0.18, 0.18), -0.32, 1.0).normalize()
      : new THREE.Vector3(-0.92, -0.34, -0.38).normalize();

    for (let k = 0; k < n; k++) {
      const d = this._dice[indices[k]];
      if (!d) continue;

      // 在敞口下方按环形微错开排布，防止释放首帧完全重叠
      const ringAng = (k / Math.max(1, n)) * TWO_PI + randRange(-0.25, 0.25);
      const ringRad = n === 1 ? 0 : 0.24 + (k % 2) * 0.14;
      const spreadX = Math.cos(ringAng) * ringRad;
      const spreadZ = Math.sin(ringAng) * ringRad;
      const stackY = Math.floor(k / 3) * 0.34;

      d.pos.set(
        clamp(mouth.x + spreadX, -2.15, 2.15),
        Math.max(0.88, mouth.y - 0.08 + stackY),
        clamp(mouth.z + spreadZ, -1.25, 1.15)
      );

      // 随机 3D 均匀姿态（真随机，无作弊偏置）
      d.quat.setFromEuler(
        new THREE.Euler(randRange(0, TWO_PI), randRange(0, TWO_PI), randRange(0, TWO_PI))
      );

      // 富有动感的抛出初速度 + 3D 角动量
      const speedMag = randRange(3.4, 5.4);
      d.vel.set(
        throwDir.x * speedMag + randRange(-1.35, 1.35),
        randRange(-2.6, -0.6),
        throwDir.z * speedMag + randRange(-1.15, 1.15)
      );

      d.angVel.set(
        randRange(-15, 15),
        randRange(-13, 13),
        randRange(-15, 15)
      );

      d.settled = false;
      d.aligning = false;
      d.lowEnergyTime = 0;
      d.mesh.visible = true;
      d.mesh.scale.setScalar(1);
      d.mesh.position.copy(d.pos);
      d.mesh.quaternion.copy(d.quat);
    }

    this._diceSimSpeed = spd;
    this._diceSimAccumulator = 0;
    this._diceRollElapsed = 0;
    this._dicePhysicsActive = true;
  }

  _waitForDicePhysicsSettle(spd, token) {
    return new Promise((resolve) => {
      if (this._diceOpToken !== token || this._disposed || !this._dicePhysicsActive) {
        resolve(this.getDiceValues());
        return;
      }
      const onSettled = (vals) => {
        this._pendingResolvers.delete(onSettled);
        resolve(vals);
      };
      this._diceRollResolve = onSettled;
      this._pendingResolvers.add(onSettled);
    });
  }

  getDicePan(index) {
    return tablePan(this._dice[index]?.pos.x ?? 0);
  }

  _recordImpact(strength, surface, x) {
    // 多次物理子步共用一帧音频，每种接触面保留最重的碰撞。
    if (strength >= 0.13 && strength > (this._frameImpacts.get(surface)?.strength ?? 0)) {
      this._frameImpacts.set(surface, { strength, x });
    }
  }

  _updateDiceSystem(dt) {
    if (this._dice.length === 0) return;

    // 1. 若物理模拟活跃，以固定 1/240s 子步推进刚体引擎
    if (this._dicePhysicsActive) {
      const spd = this._diceSimSpeed;
      const simDt = Math.min(dt, 0.045) * spd;
      this._diceSimAccumulator += simDt;
      this._diceRollElapsed += dt;

      let steps = 0;
      const maxSteps = 18;
      while (this._diceSimAccumulator >= PHYSICS_SUBSTEP && steps < maxSteps) {
        this._stepDicePhysicsSubstep(PHYSICS_SUBSTEP);
        this._diceSimAccumulator -= PHYSICS_SUBSTEP;
        steps++;
      }
      if (steps >= maxSteps) {
        this._diceSimAccumulator = 0;
      }
      for (const [surface, hit] of this._frameImpacts) {
        this._emit('onDiceImpact', hit.strength, surface, tablePan(hit.x), this.skull.owner === 'opponent');
      }
      this._frameImpacts.clear();

      // 收敛判定与 2.4s / speedMult 安全兜底
      const maxRollTime = 2.4 / spd;
      const softNudgeTime = 1.65 / spd;
      let allSettled = true;

      for (let i = 0; i < this._dice.length; i++) {
        const d = this._dice[i];
        if (d.locked || d.settled) continue;

        if (d.aligning) {
          d.alignProgress = Math.min(1, d.alignProgress + (dt * spd) / 0.12);
          const ease = easeOutCubic(d.alignProgress);
          d.quat.slerpQuaternions(d.alignFromQuat, d.alignTargetQuat, ease);
          d.pos.y = lerp(d.pos.y, DIE_REST_Y, ease);
          if (d.alignProgress >= 1) {
            d.quat.copy(d.alignTargetQuat);
            d.pos.y = DIE_REST_Y;
            d.vel.set(0, 0, 0);
            d.angVel.set(0, 0, 0);
            d.aligning = false;
            d.settled = true;
          } else {
            allSettled = false;
          }
          continue;
        }

        const faceInfo = readDieTopFaceValue(d.quat);
        const linSpeed = d.vel.length();
        const angSpeed = d.angVel.length();
        const nearFloor = d.pos.y <= DIE_REST_Y + 0.065;

        if (nearFloor && linSpeed < 0.24 && angSpeed < 0.72 && faceInfo.alignment > 0.86) {
          d.lowEnergyTime += dt * spd;
          if (d.lowEnergyTime >= 0.11) {
            d.value = faceInfo.value;
            d.aligning = true;
            d.alignProgress = 0;
            d.alignFromQuat.copy(d.quat);
            d.alignTargetQuat.copy(computeFlatAlignedQuaternion(d.quat, d.value));
            d.vel.set(0, 0, 0);
            d.angVel.set(0, 0, 0);
          }
        } else {
          d.lowEnergyTime = Math.max(0, d.lowEnergyTime - dt * 1.5);
          // 防止某颗骰子卡在棱角平衡点或叠在另一颗骰子顶上
          if (this._diceRollElapsed > softNudgeTime) {
            if (d.pos.y > DIE_REST_Y + 0.14 && linSpeed < 0.5) {
              d.vel.x += (d.pos.x >= 0 ? -1 : 1) * 1.6;
              d.vel.z += (d.pos.z >= 0 ? -1 : 1) * 1.2;
            }
            d.vel.multiplyScalar(Math.exp(-4.5 * dt));
            d.angVel.multiplyScalar(Math.exp(-5.0 * dt));
          }
        }

        if (this._diceRollElapsed >= maxRollTime - 0.14) {
          // 强制安全磁吸收敛，绝不卡死
          const forcedFace = readDieTopFaceValue(d.quat);
          d.value = forcedFace.value;
          d.aligning = true;
          d.alignProgress = 0;
          d.alignFromQuat.copy(d.quat);
          d.alignTargetQuat.copy(computeFlatAlignedQuaternion(d.quat, d.value));
          d.vel.set(0, 0, 0);
          d.angVel.set(0, 0, 0);
        }

        if (!d.settled) allSettled = false;
      }

      if (allSettled || this._diceRollElapsed >= maxRollTime + 0.15) {
        // 最终收尾：确保所有未静止骰子完全平贴桌面且彼此无重叠
        for (let i = 0; i < this._dice.length; i++) {
          const d = this._dice[i];
          if (!d.settled) {
            const info = readDieTopFaceValue(d.quat);
            d.value = info.value;
            d.quat.copy(computeFlatAlignedQuaternion(d.quat, d.value));
            d.pos.y = DIE_REST_Y;
            d.vel.set(0, 0, 0);
            d.angVel.set(0, 0, 0);
            d.aligning = false;
            d.settled = true;
          }
        }
        this._resolveFinalFlatOverlaps();
        this._dicePhysicsActive = false;

        if (this._diceRollResolve) {
          const resolveFn = this._diceRollResolve;
          this._diceRollResolve = null;
          resolveFn(this.getDiceValues());
        }
      }
    }

    // 2. 同步 3D 网格表现（浮起、微倾、Contact AO 接触影、悬停高光、脉冲跳跃、光环渲染）
    const t = this._elapsed;
    for (let i = 0; i < this._dice.length; i++) {
      const d = this._dice[i];
      if (!d.mesh.visible) {
        d.aoMesh.visible = false;
        d.ringMesh.visible = false;
        continue;
      }

      const isHovered = this._diceInteractive && this._hoveredDieIndex === i;
      d.hoverAmount = damp(d.hoverAmount, isHovered ? 1 : 0, 14, dt);

      // 选中态浮起 +0.22 与微倾（仅当骰子已落定且未处于翻面中）
      const targetLift = d.settled && !d.flipping && d.selected ? 0.22 : 0;
      d.selectLift = damp(d.selectLift, targetLift, 13, dt);

      // 脉冲跳跃动画（计分触发 / 道具变点）
      let pulseHop = 0;
      let pulseScale = 1;
      let pulseFlash = 0;
      let ringWave = 0;
      if (d.pulseTime > 0) {
        d.pulseTime += dt;
        const p = clamp(d.pulseTime / d.pulseDuration, 0, 1);
        if (p >= 1) {
          d.pulseTime = 0;
        } else {
          pulseHop = Math.sin(p * Math.PI) * 0.32 * d.pulseIntensity;
          pulseScale = 1 + Math.sin(p * Math.PI) * 0.24 * Math.min(1.3, d.pulseIntensity);
          pulseFlash = Math.pow(1 - p, 1.5) * 0.72 * Math.min(1.4, d.pulseIntensity);
          ringWave = p;
        }
      }

      const idleBob = d.selected && d.settled && !d.flipping ? Math.sin(t * 3.1 + i * 1.15) * 0.022 : 0;
      const hoverLift = d.settled && !d.flipping ? d.hoverAmount * 0.055 : 0;
      const basePosY = d.settled && !d.flipping ? Math.max(d.pos.y, DIE_REST_Y) : d.pos.y;

      d.mesh.position.set(d.pos.x, basePosY + d.selectLift + hoverLift + idleBob + pulseHop, d.pos.z);

      // 保持真实物理四元数 d.quat 独立，仅叠加轻度视觉微倾
      if (d.selectLift > 0.01 && d.settled && !d.flipping) {
        const tiltFrac = d.selectLift / 0.22;
        _tmpQ.setFromEuler(
          new THREE.Euler(
            0.12 * tiltFrac + Math.sin(t * 2.3 + i) * 0.03 * tiltFrac,
            0,
            Math.cos(t * 2.0 + i) * 0.035 * tiltFrac
          )
        );
        d.mesh.quaternion.multiplyQuaternions(_tmpQ, d.quat);
      } else {
        d.mesh.quaternion.copy(d.quat);
      }

      const targetSc = (d.dimmed ? 0.92 : 1.0) * (1 + d.hoverAmount * 0.05) * pulseScale;
      d.mesh.scale.setScalar(targetSc);

      // 程序化 Contact AO 接触暗影：贴近绿毡 y=0.003，随浮空高度 (y - DIE_HALF) 动态衰减透明度与柔和扩散尺寸
      const heightAboveFelt = Math.max(0, d.mesh.position.y - DIE_HALF);
      const aoFade = Math.exp(-heightAboveFelt * 2.45);
      const aoScale = (1.0 + Math.min(heightAboveFelt, 0.95) * 0.42) * targetSc;
      d.aoMesh.visible = aoFade > 0.025;
      if (d.aoMesh.visible) {
        d.aoMesh.position.set(d.mesh.position.x, 0.003, d.mesh.position.z);
        d.aoMesh.scale.setScalar(aoScale);
        d.aoMat.opacity = 0.68 * aoFade * (d.dimmed ? 0.72 : 1.0);
      }

      // 材质发光与暗淡状态（克制暖象牙香槟微光 / 对手暗红暖边，翡翠绿仅保留于毡面光环，骨骰绝不发绿！）
      let emColHex = 0x000000;
      let emInt = 0;
      if (pulseFlash > 0.01) {
        emColHex = d.value === 4 ? 0xff4636 : 0xffcc68;
        emInt = pulseFlash;
      } else if (d.hoverAmount > 0.02) {
        emColHex = 0xe5cca0;
        emInt = 0.12 * d.hoverAmount;
      } else if (d.selected && d.settled) {
        if (d.selectStyle === 'opponent') {
          emColHex = 0xc84538;
          emInt = 0.06;
        } else if (d.selectStyle === 'scored') {
          emColHex = 0xe5be68;
          emInt = 0.065;
        } else {
          emColHex = 0xe5cca0;
          emInt = 0.045;
        }
      }

      const tintShade = d.dimmed ? 0.56 : 1.0;
      for (let m = 0; m < d.mats.length; m++) {
        const mat = d.mats[m];
        mat.emissive.setHex(emColHex);
        mat.emissiveIntensity = emInt;
        // 第 7 材质为陈年骨色底，其余 6 面为纯白贴图乘法
        if (d.specialTint) {
          mat.color.copy(d.specialTint).multiplyScalar(tintShade);
          if (m === 6) {
            mat.emissive.copy(d.specialTint);
            mat.emissiveIntensity = (0.45 + emInt) * tintShade;
          }
        } else if (m === 6) {
          mat.color.setRGB(0.79 * tintShade, 0.72 * tintShade, 0.58 * tintShade);
        } else {
          mat.color.setRGB(tintShade, tintShade, tintShade);
        }
      }

      // 底部荧光光环状态（翠绿荧光 0x2fb880 仅保留于毡面光环）
      const showRing = (d.selected && d.settled) || d.hoverAmount > 0.05 || pulseFlash > 0.05;
      d.ringMesh.visible = showRing;
      if (showRing) {
        d.ringMesh.position.set(d.pos.x, 0.010, d.pos.z);
        const ringColor =
          d.selectStyle === 'opponent'
            ? 0xd9382e
            : d.selectStyle === 'scored'
            ? 0xf0c259
            : d.selected
            ? 0x2fb880
            : 0xe6be6a;
        d.ringMat.uniforms.uColor.value.setHex(ringColor);
        d.ringMat.uniforms.uTime.value = t;
        d.ringMat.uniforms.uPulse.value = ringWave;
        const targetRingOp = d.selected ? 0.88 : Math.max(d.hoverAmount * 0.55, pulseFlash);
        d.ringMat.uniforms.uOpacity.value = damp(d.ringMat.uniforms.uOpacity.value, targetRingOp, 14, dt);
      } else {
        d.ringMat.uniforms.uOpacity.value = 0;
      }
    }
  }

  /**
   * 固定 1/240s 子步刚体 OBB 动力学：重力、8 顶点桌面/木框角冲量碰撞、15 轴 OBB 骰子互撞
   */
  _stepDicePhysicsSubstep(hSub) {
    const invMass = 1.0;
    // 立方体绕质心转动惯量 I = (1/6) * m * S^2
    const inertia = (DIE_SIZE * DIE_SIZE) / 6.0;
    const invI = 1.0 / inertia;

    const wallPlanes = [
      { nx: 0, ny: 1, nz: 0, d: DIE_FLOOR_CLEARANCE, surface: 'felt', e: 0.36, mu: 0.56 },
      { nx: -1, ny: 0, nz: 0, d: -PHYSICS_WALL_X, surface: 'wood', e: 0.44, mu: 0.42 },
      { nx: 1, ny: 0, nz: 0, d: -PHYSICS_WALL_X, surface: 'wood', e: 0.44, mu: 0.42 },
      { nx: 0, ny: 0, nz: -1, d: -PHYSICS_WALL_Z, surface: 'wood', e: 0.44, mu: 0.42 },
      { nx: 0, ny: 0, nz: 1, d: -PHYSICS_WALL_Z, surface: 'wood', e: 0.44, mu: 0.42 },
    ];

    // 1. 积分 + 8 顶点平面碰撞（绿毡桌面 y=0 与四面木框内壁）
    for (let i = 0; i < this._dice.length; i++) {
      const d = this._dice[i];
      if (d.locked || d.settled || d.aligning || !d.mesh.visible) continue;

      // 重力与轻微空气阻尼
      d.vel.y += PHYSICS_GRAVITY * hSub;
      const linDamp = Math.max(0, 1 - 0.16 * hSub);
      const angDamp = Math.max(0, 1 - 0.24 * hSub);
      d.vel.multiplyScalar(linDamp);
      d.angVel.multiplyScalar(angDamp);

      // 位置积分
      d.pos.addScaledVector(d.vel, hSub);

      // 四元数角速度积分 dq = 0.5 * (w, 0) * q
      const wx = d.angVel.x;
      const wy = d.angVel.y;
      const wz = d.angVel.z;
      const qx = d.quat.x;
      const qy = d.quat.y;
      const qz = d.quat.z;
      const qw = d.quat.w;
      const halfDt = 0.5 * hSub;
      d.quat.set(
        qx + halfDt * (wx * qw + wy * qz - wz * qy),
        qy + halfDt * (wy * qw + wz * qx - wx * qz),
        qz + halfDt * (wz * qw + wx * qy - wy * qx),
        qw + halfDt * (-wx * qx - wy * qy - wz * qz)
      ).normalize();

      // 预计算 8 顶点世界偏移 r_k = q * localCorner_k
      let touchedFloor = false;

      for (let pIdx = 0; pIdx < wallPlanes.length; pIdx++) {
        const pl = wallPlanes[pIdx];
        let maxPen = 0;
        let contactCount = 0;
        const contactR = [];

        for (let c = 0; c < 8; c++) {
          const rx = DIE_LOCAL_CORNERS[c].x;
          const ry = DIE_LOCAL_CORNERS[c].y;
          const rz = DIE_LOCAL_CORNERS[c].z;
          // 旋转局部角点
          _tmpV1.set(rx, ry, rz).applyQuaternion(d.quat);
          const wxPos = d.pos.x + _tmpV1.x;
          const wyPos = d.pos.y + _tmpV1.y;
          const wzPos = d.pos.z + _tmpV1.z;

          // 平面方程 n·X - d >= 0；穿透 pen = -(n·X - d)
          const signedDist = pl.nx * wxPos + pl.ny * wyPos + pl.nz * wzPos - pl.d;
          if (signedDist < 0) {
            const pen = -signedDist;
            if (pen > maxPen) maxPen = pen;
            contactR.push(_tmpV1.x, _tmpV1.y, _tmpV1.z);
            contactCount++;
          }
        }

        if (contactCount > 0) {
          if (pIdx === 0) touchedFloor = true;

          // 沿法线一次性修正最大穿透
          d.pos.x += pl.nx * maxPen;
          d.pos.y += pl.ny * maxPen;
          d.pos.z += pl.nz * maxPen;

          // 顺序冲量遍历全部穿透顶点（多点平落自动产生精确复正力矩，单角磕碰产生真实翻滚角冲量）
          const relax = contactCount > 1 ? 0.72 / contactCount : 1.0;
          let maxImpactSpeed = 0;

          for (let k = 0; k < contactCount; k++) {
            const rx = contactR[k * 3];
            const ry = contactR[k * 3 + 1];
            const rz = contactR[k * 3 + 2];

            // 接触点相对速度 vRel = v + w × r
            const vx = d.vel.x + (d.angVel.y * rz - d.angVel.z * ry);
            const vy = d.vel.y + (d.angVel.z * rx - d.angVel.x * rz);
            const vz = d.vel.z + (d.angVel.x * ry - d.angVel.y * rx);

            const vN = vx * pl.nx + vy * pl.ny + vz * pl.nz;
            if (vN >= 0) continue;

            if (-vN > maxImpactSpeed) maxImpactSpeed = -vN;

            // 低速静止阈值关闭弹跳恢复系数，避免微抖死循环
            const eEff = -vN < 0.78 ? 0.0 : pl.e;

            // rn = r × n
            const rnx = ry * pl.nz - rz * pl.ny;
            const rny = rz * pl.nx - rx * pl.nz;
            const rnz = rx * pl.ny - ry * pl.nx;
            const denomN = invMass + invI * (rnx * rnx + rny * rny + rnz * rnz);

            const jN = (-(1 + eEff) * vN / denomN) * relax;
            const jNx = pl.nx * jN;
            const jNy = pl.ny * jN;
            const jNz = pl.nz * jN;

            // 应用法向线冲量与角冲量 τ = r × J / I
            d.vel.x += jNx * invMass;
            d.vel.y += jNy * invMass;
            d.vel.z += jNz * invMass;

            d.angVel.x += (ry * jNz - rz * jNy) * invI;
            d.angVel.y += (rz * jNx - rx * jNz) * invI;
            d.angVel.z += (rx * jNy - ry * jNx) * invI;

            // 切向库仑摩擦冲量（基于更新后的切向相对速度）
            const tvx = d.vel.x + (d.angVel.y * rz - d.angVel.z * ry);
            const tvy = d.vel.y + (d.angVel.z * rx - d.angVel.x * rz);
            const tvz = d.vel.z + (d.angVel.x * ry - d.angVel.y * rx);
            const tvN = tvx * pl.nx + tvy * pl.ny + tvz * pl.nz;
            const tx = tvx - tvN * pl.nx;
            const ty = tvy - tvN * pl.ny;
            const tz = tvz - tvN * pl.nz;
            const tSpeed = Math.hypot(tx, ty, tz);

            if (tSpeed > 1e-4) {
              const tux = tx / tSpeed;
              const tuy = ty / tSpeed;
              const tuz = tz / tSpeed;
              const rtx = ry * tuz - rz * tuy;
              const rty = rz * tux - rx * tuz;
              const rtz = rx * tuy - ry * tux;
              const denomT = invMass + invI * (rtx * rtx + rty * rty + rtz * rtz);

              let jT = (-tSpeed / denomT) * relax;
              const maxFric = pl.mu * jN;
              jT = clamp(jT, -maxFric, maxFric);

              const jTx = tux * jT;
              const jTy = tuy * jT;
              const jTz = tuz * jT;

              d.vel.x += jTx * invMass;
              d.vel.y += jTy * invMass;
              d.vel.z += jTz * invMass;

              d.angVel.x += (ry * jTz - rz * jTy) * invI;
              d.angVel.y += (rz * jTx - rx * jTz) * invI;
              d.angVel.z += (rx * jTy - ry * jTx) * invI;
            }
          }

          if (maxImpactSpeed > 0.65) {
            const intensity01 = clamp((maxImpactSpeed - 0.55) / 8.5, 0.08, 1.0);
            this._recordImpact(intensity01, pl.surface, d.pos.x);
          }
        }
      }

      // 绿毡表面滚动阻尼，防止平放后原地旋转过久
      if (touchedFloor) {
        d.angVel.multiplyScalar(Math.max(0, 1 - 2.6 * hSub));
        if (d.vel.lengthSq() < 0.8) {
          d.vel.x *= Math.max(0, 1 - 3.4 * hSub);
          d.vel.z *= Math.max(0, 1 - 3.4 * hSub);
        }
      }
    }

    // 2. 骰子间 3D OBB 弹性碰撞与穿透分离
    const count = this._dice.length;
    for (let i = 0; i < count; i++) {
      const a = this._dice[i];
      if (!a.mesh.visible) continue;
      const aStatic = a.locked || a.settled || a.aligning;

      for (let j = i + 1; j < count; j++) {
        const b = this._dice[j];
        if (!b.mesh.visible) continue;
        const bStatic = b.locked || b.settled || b.aligning;
        if (aStatic && bStatic) continue;

        const hit = collideCubeOBB(a.pos, a.quat, b.pos, b.quat, DIE_HALF);
        if (!hit) continue;

        const n = hit.normal; // A -> B
        const pen = hit.penetration;

        // 位置穿透修正
        if (aStatic) {
          b.pos.addScaledVector(n, pen);
        } else if (bStatic) {
          a.pos.addScaledVector(n, -pen);
        } else {
          a.pos.addScaledVector(n, -pen * 0.5);
          b.pos.addScaledVector(n, pen * 0.5);
        }

        const rA = _tmpV1.subVectors(hit.contactPoint, a.pos);
        const rB = _tmpV2.subVectors(hit.contactPoint, b.pos);

        // 接触点速度差 vB - vA
        const vAx = aStatic ? 0 : a.vel.x + (a.angVel.y * rA.z - a.angVel.z * rA.y);
        const vAy = aStatic ? 0 : a.vel.y + (a.angVel.z * rA.x - a.angVel.x * rA.z);
        const vAz = aStatic ? 0 : a.vel.z + (a.angVel.x * rA.y - a.angVel.y * rA.x);

        const vBx = bStatic ? 0 : b.vel.x + (b.angVel.y * rB.z - b.angVel.z * rB.y);
        const vBy = bStatic ? 0 : b.vel.y + (b.angVel.z * rB.x - b.angVel.x * rB.z);
        const vBz = bStatic ? 0 : b.vel.z + (b.angVel.x * rB.y - b.angVel.y * rB.x);

        const rvx = vBx - vAx;
        const rvy = vBy - vAy;
        const rvz = vBz - vAz;
        const vN = rvx * n.x + rvy * n.y + rvz * n.z;
        if (vN >= 0) continue;

        const invMA = aStatic ? 0 : invMass;
        const invMB = bStatic ? 0 : invMass;
        const invIA = aStatic ? 0 : invI;
        const invIB = bStatic ? 0 : invI;

        const rAnX = rA.y * n.z - rA.z * n.y;
        const rAnY = rA.z * n.x - rA.x * n.z;
        const rAnZ = rA.x * n.y - rA.y * n.x;

        const rBnX = rB.y * n.z - rB.z * n.y;
        const rBnY = rB.z * n.x - rB.x * n.z;
        const rBnZ = rB.x * n.y - rB.y * n.x;

        const denom =
          invMA +
          invMB +
          invIA * (rAnX * rAnX + rAnY * rAnY + rAnZ * rAnZ) +
          invIB * (rBnX * rBnX + rBnY * rBnY + rBnZ * rBnZ);

        if (denom < 1e-6) continue;

        const eDice = -vN < 0.65 ? 0.08 : 0.48;
        const jN = (-(1 + eDice) * vN) / denom;
        const jx = n.x * jN;
        const jy = n.y * jN;
        const jz = n.z * jN;

        if (!aStatic) {
          a.vel.x -= jx * invMA;
          a.vel.y -= jy * invMA;
          a.vel.z -= jz * invMA;
          a.angVel.x -= (rA.y * jz - rA.z * jy) * invIA;
          a.angVel.y -= (rA.z * jx - rA.x * jz) * invIA;
          a.angVel.z -= (rA.x * jy - rA.y * jx) * invIA;
        }
        if (!bStatic) {
          b.vel.x += jx * invMB;
          b.vel.y += jy * invMB;
          b.vel.z += jz * invMB;
          b.angVel.x += (rB.y * jz - rB.z * jy) * invIB;
          b.angVel.y += (rB.z * jx - rB.x * jz) * invIB;
          b.angVel.z += (rB.x * jy - rB.y * jx) * invIB;
        }

        if (-vN > 0.72) {
          const intensity01 = clamp((-vN - 0.6) / 7.5, 0.08, 1.0);
          this._recordImpact(intensity01, 'dice', (a.pos.x + b.pos.x) * 0.5);
        }
      }
    }
  }

  /**
   * 落地后极轻微水平去重（保证静止状态下绝无两颗骰子相互穿模）
   */
  _resolveFinalFlatOverlaps() {
    // 斜视下前后间距会缩短。沿纵深多留一点位置，避免加骰后挡住后排点数。
    const minSep = DIE_SIZE * 1.2;
    for (let iter = 0; iter < 8; iter++) {
      for (let i = 0; i < this._dice.length; i++) {
        const a = this._dice[i];
        if (!a.mesh.visible) continue;
        for (let j = i + 1; j < this._dice.length; j++) {
          const b = this._dice[j];
          if (!b.mesh.visible) continue;
          let dx = b.pos.x - a.pos.x;
          let dz = b.pos.z - a.pos.z;
          let dist = Math.hypot(dx, dz * 0.64);
          if (dist < minSep) {
            if (dist < 1e-4) {
              dx = 0.0001;
              dz = 0;
              dist = dx;
            }
            const push = (minSep - dist) * (a.locked || b.locked ? 1 : 0.5);
            const ux = dx / dist;
            const uz = dz / dist;
            if (!a.locked) {
              a.pos.x = clamp(a.pos.x - ux * push, -2.5, 2.5);
              a.pos.z = clamp(a.pos.z - uz * push, -1.4, 1.4);
            }
            if (!b.locked) {
              b.pos.x = clamp(b.pos.x + ux * push, -2.5, 2.5);
              b.pos.z = clamp(b.pos.z + uz * push, -1.4, 1.4);
            }
          }
        }
      }
    }
  }

  /**
   * 计分排阵：平滑飞排成整齐队形，并将计分牌型骰子（靠前高亮）与未用骰子（退后略暗）视觉切分
   */
  arrangeDiceForScoring({ scoredIndices = [], owner = 'player', speedMult = 1 } = {}) {
    if (this._dice.length === 0) return Promise.resolve();

    const spd = clamp(Number(speedMult) || 1, 0.5, 3);
    const token = ++this._diceOpToken;
    this._dicePhysicsActive = false;
    this._diceInteractive = false;

    const scoredSet = new Set(Array.isArray(scoredIndices) ? scoredIndices : []);
    const scoredList = [];
    const unusedList = [];

    for (let i = 0; i < this._dice.length; i++) {
      const d = this._dice[i];
      d.locked = false;
      d.settled = true;
      d.aligning = false;
      if (scoredSet.has(i)) {
        scoredList.push(d);
      } else {
        unusedList.push(d);
      }
    }

    const hasBoth = scoredList.length > 0 && unusedList.length > 0;
    const isOpp = owner === 'opponent';

    const buildRowTargets = (list, zRow, stepMax) => {
      const n = list.length;
      if (n === 0) return [];
      const step = Math.min(stepMax, 4.4 / Math.max(1, n - 1));
      const startX = -((n - 1) * step) * 0.5;
      return list.map((d, k) => ({
        die: d,
        fromPos: d.pos.clone(),
        toPos: new THREE.Vector3(startX + k * step, DIE_REST_Y, zRow),
        fromQuat: d.quat.clone(),
        // 统一正向对齐相机（0° 偏航，读点清晰利落）
        toQuat: (VALUE_TO_UP_QUAT[d.value] || VALUE_TO_UP_QUAT[1]).clone(),
      }));
    };

    const scoredZ = hasBoth ? (isOpp ? -0.18 : 0.34) : 0.06;
    const unusedZ = isOpp ? -1.04 : -0.82;

    const plans = [
      ...buildRowTargets(scoredList, scoredZ, 0.72),
      ...buildRowTargets(unusedList, unusedZ, 0.64),
    ];

    for (const d of scoredList) {
      d.selected = true;
      d.selectStyle = isOpp ? 'opponent' : 'scored';
      d.dimmed = false;
    }
    for (const d of unusedList) {
      d.selected = false;
      d.dimmed = true;
    }

    return this._runTween(
      0.56 / spd,
      (rawT) => {
        const t = easeInOutCubic(rawT);
        for (let i = 0; i < plans.length; i++) {
          const p = plans[i];
          p.die.pos.lerpVectors(p.fromPos, p.toPos, t);
          p.die.pos.y += Math.sin(rawT * Math.PI) * 0.36;
          p.die.quat.slerpQuaternions(p.fromQuat, p.toQuat, t);
        }
      },
      () => {
        for (let i = 0; i < plans.length; i++) {
          const p = plans[i];
          p.die.pos.copy(p.toPos);
          p.die.quat.copy(p.toQuat);
        }
      },
      () => this._diceOpToken === token
    );
  }

  // --------------------------------------------------------------------------
  // 3D 桌面塔罗牌与可眼追物理洗牌系统（CardTableSystem）
  // --------------------------------------------------------------------------

  _getDraftSlotPosition(slotIndex, totalCount, out = new THREE.Vector3()) {
    const n = Math.max(1, totalCount);
    const step = n >= 6 ? 0.87 : n === 5 ? 1.02 : 1.18;
    const startX = -((n - 1) * step) * 0.5;
    out.set(startX + slotIndex * step, 0.015, 0.02);
    return out;
  }

  clearDraftCards() {
    this._cardOpToken++;
    this._cardMode = 'none';
    if (this._hoveredCardOrigIndex !== -1) {
      this._hoveredCardOrigIndex = -1;
      this._emit('onCardLeave');
    }

    for (let i = 0; i < this._draftCards.length; i++) {
      const entry = this._draftCards[i];
      this._cardsGroup.remove(entry.mesh);
      entry.frontMat.dispose();
      entry.backMat.dispose();
    }
    this._draftCards.length = 0;
    this._draftSlots.length = 0;
  }

  _applyCardTextures(entry, state) {
    const norm = state === 'selected' ? 'selected' : state === 'hover' ? 'hover' : 'idle';
    if (entry.visualState === norm) return;
    entry.visualState = norm;

    const frontTex = createTarotCardTexture(entry.card, norm);
    const backTex = createTarotCardTexture(null, norm);

    if (entry.frontMat.map !== frontTex) {
      entry.frontMat.map = frontTex;
      entry.frontMat.needsUpdate = true;
    }
    if (entry.backMat.map !== backTex) {
      entry.backMat.map = backTex;
      entry.backMat.needsUpdate = true;
    }

    const glowAmt = norm === 'selected' ? 0.24 : norm === 'hover' ? 0.16 : 0.0;
    const glowHex =
      norm === 'selected'
        ? 0xd4a64a
        : this._cardMode === 'peek'
        ? 0xb8d4e8
        : entry.faceUp && entry.card?.kind === 'debuff'
        ? 0xc43628
        : 0xd9b05a;
    entry.frontMat.emissive.setHex(glowHex);
    entry.frontMat.emissiveIntensity = glowAmt;
    entry.backMat.emissive.setHex(glowHex);
    entry.backMat.emissiveIntensity = glowAmt;
  }

  /**
   * 展示桌面选牌池（4~6 张自适应缩放防重叠），从对面黑暗中依次滑落正面摊开
   */
  async presentDraftCards(cards = [], speedMult = 1) {
    this.clearDraftCards();
    if (!Array.isArray(cards) || cards.length === 0) return;

    const spd = clamp(Number(speedMult) || 1, 0.5, 3);
    const token = ++this._cardOpToken;
    const n = cards.length;
    this._cardBaseScale = n >= 6 ? 0.85 : n === 5 ? 0.94 : 1.0;

    for (let i = 0; i < n; i++) {
      const card = cards[i];
      const frontMat = new THREE.MeshStandardMaterial({
        map: createTarotCardTexture(card, 'idle'),
        roughness: 0.42,
        metalness: 0.14,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
      });
      const backMat = new THREE.MeshStandardMaterial({
        map: createTarotCardTexture(null, 'idle'),
        roughness: 0.46,
        metalness: 0.18,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
      });

      // BoxGeometry 材质组顺序：[+X, -X, +Y(正面), -Y(背面), +Z, -Z]
      const mesh = new THREE.Mesh(this._cardGeo, [
        this._cardEdgeMat,
        this._cardEdgeMat,
        frontMat,
        backMat,
        this._cardEdgeMat,
        this._cardEdgeMat,
      ]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.scale.setScalar(this._cardBaseScale);
      mesh.position.set(0, 0.45, -3.25);
      mesh.rotation.set(0.35, 0, 0);
      mesh.userData.cardOrigIndex = i;
      this._cardsGroup.add(mesh);

      const targetPos = this._getDraftSlotPosition(i, n, new THREE.Vector3());
      const entry = {
        origIndex: i,
        slotIndex: i,
        card,
        mesh,
        frontMat,
        backMat,
        basePos: targetPos.clone(),
        faceUp: true,
        picked: false,
        peeking: false,
        animating: true,
        visualState: 'idle',
        hoverBlend: 0,
        pickBlend: 0,
      };
      this._draftCards.push(entry);
      this._draftSlots.push(entry);
    }

    // 依次滑落展开
    const tasks = this._draftCards.map((entry, idx) => {
      const startPos = new THREE.Vector3((idx - (n - 1) * 0.5) * 0.25, 0.48, -3.15);
      const endPos = entry.basePos.clone();
      return (async () => {
        if (idx > 0) {
          await this._delay((0.085 * idx) / spd, () => this._cardOpToken === token);
        }
        if (this._cardOpToken !== token) return;
        this._emit('onCardSlide', tablePan(endPos.x), spd);
        await this._runTween(
          0.44 / spd,
          (rawT) => {
            const t = easeOutCubic(rawT);
            entry.mesh.position.lerpVectors(startPos, endPos, t);
            entry.mesh.position.y += Math.sin(rawT * Math.PI) * 0.34;
            entry.mesh.rotation.set(lerp(0.32, 0, t), 0, 0);
          },
          () => {
            entry.mesh.position.copy(endPos);
            entry.mesh.rotation.set(0, 0, 0);
            entry.animating = false;
          },
          () => this._cardOpToken === token
        );
      })();
    });

    await Promise.all(tasks);
  }

  setCardInteractionMode(mode) {
    const valid = ['inspect', 'pick', 'peek', 'none'];
    this._cardMode = valid.includes(mode) ? mode : 'none';
    if (this._cardMode === 'none' && this._hoveredCardOrigIndex !== -1) {
      this._hoveredCardOrigIndex = -1;
      this._emit('onCardLeave');
    }
    // 刷新各牌贴图态
    for (let i = 0; i < this._draftCards.length; i++) {
      const e = this._draftCards[i];
      const st = e.picked && this._cardMode === 'pick' ? 'selected' : 'idle';
      this._applyCardTextures(e, st);
    }
  }

  /**
   * 清除桌面塔罗牌悬停抬起焦点（供外层关闭触屏固定说明卡时复位 3D 卡牌）
   */
  clearCardInspectFocus() {
    if (this._disposed) return;
    if (this._hoveredCardOrigIndex !== -1) {
      const prev = this._draftCards[this._hoveredCardOrigIndex];
      this._hoveredCardOrigIndex = -1;
      if (prev && !prev.animating && !prev.peeking) {
        const st = prev.picked && this._cardMode === 'pick' ? 'selected' : 'idle';
        this._applyCardTextures(prev, st);
      }
    }
  }

  /**
   * 物理可肉眼追踪洗牌：
   * 1) 从右向左依次收拢叠齐 -> 2) 整体翻转 180° 背面朝上 -> 3) 重新平摊开 ->
   * 4) 3D 弧线两两交换洗牌（含前后错层避穿模与可选 1~2 次半途折返假动作）
   * 底层 origIndex 永久绑定原卡与网格，视觉槽位 _draftSlots 实时精准同步！
   */
  async shuffleDraftCards({ swaps = 5, swapDurationMs = 520, hasFakeSwap = false, speedMult = 1 } = {}) {
    const n = this._draftSlots.length;
    if (n < 2) return [];

    const spd = clamp(Number(speedMult) || 1, 0.5, 3);
    const token = ++this._cardOpToken;
    const alive = () => this._cardOpToken === token;

    this.setCardInteractionMode('none');
    for (const e of this._draftCards) {
      e.animating = true;
      e.picked = false;
      this._applyCardTextures(e, 'idle');
    }

    const deckCenter = new THREE.Vector3(0, 0.015, 0.02);

    // 步骤 1：从右向左依次收拢叠齐（slot N-1 -> 0）
    const gatherTasks = [];
    for (let step = 0; step < n; step++) {
      const slotIdx = n - 1 - step;
      const entry = this._draftSlots[slotIdx];
      const stackOrder = step;
      const startPos = entry.mesh.position.clone();
      const targetPos = new THREE.Vector3(deckCenter.x, deckCenter.y + stackOrder * 0.025, deckCenter.z);

      gatherTasks.push(
        (async () => {
          if (step > 0) {
            await this._delay((0.065 * step) / spd, alive);
          }
          if (!alive()) return;
          if (step % 2 === 0) this._emit('onCardSlide');
          await this._runTween(
            0.28 / spd,
            (rawT) => {
              const t = easeInOutCubic(rawT);
              entry.mesh.position.lerpVectors(startPos, targetPos, t);
              entry.mesh.position.y += Math.sin(rawT * Math.PI) * (0.18 + stackOrder * 0.02);
              entry.mesh.rotation.set(0, 0, 0);
            },
            () => {
              entry.mesh.position.copy(targetPos);
            },
            alive
          );
        })()
      );
    }
    await Promise.all(gatherTasks);
    if (!alive()) return this._draftSlots.map((e) => e.origIndex);

    await this._delay(0.11 / spd, alive);
    if (!alive()) return this._draftSlots.map((e) => e.origIndex);

    // 步骤 2：整叠牌悬空整体翻转 180°（正面 -> 背面朝上）
    this._emit('onCardFlip');
    const flipCenterY = deckCenter.y + ((n - 1) * 0.025) * 0.5;
    await this._runTween(
      0.46 / spd,
      (rawT) => {
        const t = easeInOutCubic(rawT);
        const lift = Math.sin(rawT * Math.PI) * 0.62;
        const rotZ = lerp(0, Math.PI, t);
        const cosZ = Math.cos(rotZ);
        const sinZ = Math.sin(rotZ);

        for (let step = 0; step < n; step++) {
          const entry = this._draftSlots[n - 1 - step];
          const relY = deckCenter.y + step * 0.025 - flipCenterY;
          entry.mesh.position.set(
            deckCenter.x - relY * sinZ,
            flipCenterY + relY * cosZ + lift,
            deckCenter.z
          );
          entry.mesh.rotation.set(0, 0, rotZ);
        }
      },
      () => {
        for (let i = 0; i < n; i++) {
          const entry = this._draftSlots[i];
          entry.faceUp = false;
          entry.mesh.rotation.set(0, 0, Math.PI);
        }
      },
      alive
    );
    if (!alive()) return this._draftSlots.map((e) => e.origIndex);

    await this._delay(0.1 / spd, alive);
    if (!alive()) return this._draftSlots.map((e) => e.origIndex);

    // 步骤 3：背面朝上重新平摊回桌面槽位
    const spreadTasks = this._draftSlots.map((entry, slotIdx) => {
      const startPos = entry.mesh.position.clone();
      const endPos = this._getDraftSlotPosition(slotIdx, n, new THREE.Vector3());
      entry.basePos.copy(endPos);
      entry.slotIndex = slotIdx;

      return (async () => {
        if (slotIdx > 0) {
          await this._delay((0.055 * slotIdx) / spd, alive);
        }
        if (!alive()) return;
        if (slotIdx % 2 === 0) this._emit('onCardSlide');
        await this._runTween(
          0.3 / spd,
          (rawT) => {
            const t = easeOutCubic(rawT);
            entry.mesh.position.lerpVectors(startPos, endPos, t);
            entry.mesh.position.y += Math.sin(rawT * Math.PI) * 0.14;
            entry.mesh.rotation.set(0, 0, Math.PI);
          },
          () => {
            entry.mesh.position.copy(endPos);
            entry.mesh.rotation.set(0, 0, Math.PI);
          },
          alive
        );
      })();
    });
    await Promise.all(spreadTasks);
    if (!alive()) return this._draftSlots.map((e) => e.origIndex);

    await this._delay(0.14 / spd, alive);
    if (!alive()) return this._draftSlots.map((e) => e.origIndex);

    // 步骤 4：规划真实交换 + 可选 1~2 次半途折返假动作序列
    const realSwapCount = clamp(Math.trunc(Number(swaps) || 5), 1, 16);
    const fakeCount = hasFakeSwap ? (realSwapCount >= 6 ? 2 : 1) : 0;
    const moves = [];
    for (let i = 0; i < realSwapCount; i++) moves.push({ fake: false });

    // 把假动作穿插在中间偏后的位置，最具心理博弈张力
    for (let f = 0; f < fakeCount; f++) {
      const insertAt = Math.min(moves.length, Math.max(1, Math.floor((moves.length * (f + 1)) / (fakeCount + 1))));
      moves.splice(insertAt, 0, { fake: true });
    }

    const baseSwapSec = clamp(Number(swapDurationMs) || 520, 180, 1400) * 0.001 / spd;
    let lastPairKey = '';

    for (let m = 0; m < moves.length; m++) {
      if (!alive()) break;
      const isFake = moves[m].fake;

      // 挑选一对不同的视觉槽位，避免连续两次重复同一对
      let a = 0;
      let b = 1;
      for (let tries = 0; tries < 10; tries++) {
        a = Math.floor(Math.random() * n);
        b = Math.floor(Math.random() * (n - 1));
        if (b >= a) b += 1;
        if (a > b) {
          const tmp = a;
          a = b;
          b = tmp;
        }
        const key = `${a}-${b}`;
        if (key !== lastPairKey || n <= 2) {
          lastPairKey = key;
          break;
        }
      }

      const cardA = this._draftSlots[a];
      const cardB = this._draftSlots[b];
      const posA = this._getDraftSlotPosition(a, n, new THREE.Vector3());
      const posB = this._getDraftSlotPosition(b, n, new THREE.Vector3());

      // 越远的两张牌弧线幅度略大，肉眼追踪清晰且绝不穿模
      const span = Math.abs(posB.x - posA.x);
      const zArc = clamp(0.46 + span * 0.16, 0.48, 0.92);
      const flipSign = Math.random() < 0.5 ? 1 : -1;

      this._emit('onCardShuffle');

      if (!isFake) {
        // 真实两两弧线交换：A 走前弧、B 走后弧（高度亦错开）
        await this._runTween(
          baseSwapSec,
          (rawT) => {
            const t = easeInOutQuad(rawT);
            const arc = Math.sin(t * Math.PI);

            cardA.mesh.position.set(
              lerp(posA.x, posB.x, t),
              posA.y + arc * 0.24,
              posA.z + arc * zArc * flipSign
            );
            cardB.mesh.position.set(
              lerp(posB.x, posA.x, t),
              posB.y + arc * 0.11,
              posB.z - arc * zArc * flipSign
            );

            // 轻微跟随弧线切向偏转，增强手工滑牌手感
            cardA.mesh.rotation.set(0, Math.sin(t * Math.PI) * 0.14 * flipSign, Math.PI);
            cardB.mesh.rotation.set(0, -Math.sin(t * Math.PI) * 0.14 * flipSign, Math.PI);
          },
          () => {
            cardA.mesh.position.copy(posB);
            cardB.mesh.position.copy(posA);
            cardA.mesh.rotation.set(0, 0, Math.PI);
            cardB.mesh.rotation.set(0, 0, Math.PI);

            // 同步底层视觉槽位映射
            cardA.basePos.copy(posB);
            cardB.basePos.copy(posA);
            cardA.slotIndex = b;
            cardB.slotIndex = a;
            this._draftSlots[a] = cardB;
            this._draftSlots[b] = cardA;
          },
          alive
        );
      } else {
        // 假动作半途折返：冲出约 46% 几乎交错时骤停弹回原槽位（不交换 _draftSlots！）
        await this._runTween(
          baseSwapSec * 1.06,
          (rawT) => {
            // 0..0.52 冲出到 0.46，0.52..1.0 利落折返归位
            const u = rawT < 0.52
              ? easeOutCubic(rawT / 0.52) * 0.46
              : (1 - easeInOutCubic((rawT - 0.52) / 0.48)) * 0.46;
            const arc = Math.sin(u * Math.PI);

            cardA.mesh.position.set(
              lerp(posA.x, posB.x, u),
              posA.y + arc * 0.22,
              posA.z + arc * zArc * flipSign
            );
            cardB.mesh.position.set(
              lerp(posB.x, posA.x, u),
              posB.y + arc * 0.10,
              posB.z - arc * zArc * flipSign
            );
            cardA.mesh.rotation.set(0, arc * 0.16 * flipSign, Math.PI);
            cardB.mesh.rotation.set(0, -arc * 0.16 * flipSign, Math.PI);
          },
          () => {
            cardA.mesh.position.copy(posA);
            cardB.mesh.position.copy(posB);
            cardA.mesh.rotation.set(0, 0, Math.PI);
            cardB.mesh.rotation.set(0, 0, Math.PI);
          },
          alive
        );
      }

      if (m < moves.length - 1 && alive()) {
        await this._delay(0.055 / spd, alive);
      }
    }

    for (const e of this._draftCards) {
      e.animating = false;
    }

    return this._draftSlots.map((e) => e.origIndex);
  }

  /**
   * 发动「窥视之镜」：将指定背面牌悬空翻面展示真身 durationMs 毫秒，再翻回背面
   */
  async peekDraftCard(index, durationMs = 2500) {
    const entry = this._draftCards[index];
    if (!entry) return;

    const token = this._cardOpToken;
    const alive = () => this._cardOpToken === token && this._draftCards[index] === entry;

    entry.peeking = true;
    entry.animating = true;
    const restPos = entry.basePos.clone();
    const pickOffsetZ = entry.picked ? 0.36 : 0;
    const startPos = entry.mesh.position.clone();
    const peekPos = new THREE.Vector3(restPos.x, 0.78, restPos.z + pickOffsetZ + 0.12);

    this._emit('onCardFlip');
    this._applyCardTextures(entry, 'hover');

    // 悬空翻开面向玩家
    await this._runTween(
      0.30,
      (rawT) => {
        const t = easeOutCubic(rawT);
        entry.mesh.position.lerpVectors(startPos, peekPos, t);
        entry.mesh.rotation.set(lerp(0, 0.42, t), 0, lerp(Math.PI, 0, t));
      },
      () => {
        entry.faceUp = true;
        entry.mesh.position.copy(peekPos);
        entry.mesh.rotation.set(0.42, 0, 0);
      },
      alive
    );
    if (!alive()) return;

    // 悬空停留供玩家看清卡面（期间轻微浮空呼吸）
    const holdSec = Math.max(0.25, (Number(durationMs) || 2500) * 0.001);
    await this._runTween(
      holdSec,
      (rawT) => {
        entry.mesh.position.y = peekPos.y + Math.sin(rawT * Math.PI * 3.0) * 0.025;
      },
      null,
      alive
    );
    if (!alive()) return;

    // 翻回背面并平稳落位
    this._emit('onCardFlip');
    const curPos = entry.mesh.position.clone();
    const endPos = new THREE.Vector3(restPos.x, restPos.y + (entry.picked ? 0.05 : 0), restPos.z + pickOffsetZ);
    await this._runTween(
      0.28,
      (rawT) => {
        const t = easeInOutCubic(rawT);
        entry.mesh.position.lerpVectors(curPos, endPos, t);
        entry.mesh.rotation.set(lerp(0.42, 0, t), 0, lerp(0, Math.PI, t));
      },
      () => {
        entry.faceUp = false;
        entry.peeking = false;
        entry.animating = false;
        entry.mesh.position.copy(endPos);
        entry.mesh.rotation.set(0, 0, Math.PI);
        this._applyCardTextures(entry, entry.picked ? 'selected' : 'idle');
      },
      alive
    );
  }

  /**
   * 发动「焚契黑蜡」：将指定背面牌悬空亮明真身，随即在黑焰中收缩湮灭并移出桌面
   */
  async banishDraftCard(index, revealMs = 950) {
    const entry = this._draftCards[index];
    if (!entry || entry.banished) return;

    const token = this._cardOpToken;
    const alive = () => this._cardOpToken === token && this._draftCards[index] === entry;

    entry.peeking = true;
    entry.animating = true;
    entry.picked = false;
    const startPos = entry.mesh.position.clone();
    const peekPos = new THREE.Vector3(entry.basePos.x, 0.78, entry.basePos.z + 0.14);

    this._emit('onCardFlip');
    this._applyCardTextures(entry, 'hover');

    await this._runTween(
      0.28,
      (rawT) => {
        const t = easeOutCubic(rawT);
        entry.mesh.position.lerpVectors(startPos, peekPos, t);
        entry.mesh.rotation.set(lerp(0, 0.42, t), 0, lerp(Math.PI, 0, t));
      },
      () => {
        entry.faceUp = true;
        entry.mesh.position.copy(peekPos);
        entry.mesh.rotation.set(0.42, 0, 0);
      },
      alive
    );
    if (!alive()) return;

    const holdSec = Math.max(0.25, (Number(revealMs) || 950) * 0.001);
    await this._runTween(
      holdSec,
      (rawT) => {
        entry.mesh.position.y = peekPos.y + Math.sin(rawT * Math.PI * 2.5) * 0.025;
      },
      null,
      alive
    );
    if (!alive()) return;

    const burnStart = entry.mesh.position.clone();
    await this._runTween(
      0.34,
      (rawT) => {
        const t = easeInCubic(rawT);
        entry.mesh.position.set(burnStart.x, burnStart.y + t * 0.65, burnStart.z);
        entry.mesh.rotation.y = t * Math.PI * 1.4;
        entry.mesh.scale.setScalar(this._cardBaseScale * Math.max(0.01, 1 - t));
      },
      () => {
        entry.banished = true;
        entry.peeking = false;
        entry.animating = false;
        entry.picked = false;
        entry.mesh.visible = false;
      },
      alive
    );
  }

  /**
   * 结算选牌：翻开被选中的牌短暂停留展示 -> 选中牌飞向玩家近侧收起，未选中牌飞入对面 👀 黑暗 -> 清空桌面
   */
  async resolveDraftPick(pickedIndices = [], speedMult = 1) {
    if (this._draftCards.length === 0) return;

    const spd = clamp(Number(speedMult) || 1, 0.5, 3);
    const token = ++this._cardOpToken;
    const alive = () => this._cardOpToken === token;

    this.setCardInteractionMode('none');
    const pickedSet = new Set(Array.isArray(pickedIndices) ? pickedIndices : []);

    for (const e of this._draftCards) {
      e.animating = true;
    }

    // 阶段 1：翻开所有被选中的牌（若有），亮出真身
    const activeCards = this._draftCards.filter((e) => !e.banished);
    const pickedEntries = activeCards.filter((e) => pickedSet.has(e.origIndex));
    if (pickedEntries.length > 0) {
      this._emit('onCardFlip');
      const flipTasks = pickedEntries.map((entry, k) => {
        const fromPos = entry.mesh.position.clone();
        const showPos = new THREE.Vector3(entry.basePos.x, 0.44, entry.basePos.z + 0.36);
        const startRotZ = entry.mesh.rotation.z;
        this._applyCardTextures(entry, 'selected');

        return (async () => {
          if (k > 0) await this._delay((0.06 * k) / spd, alive);
          if (!alive()) return;
          await this._runTween(
            0.34 / spd,
            (rawT) => {
              const t = easeOutCubic(rawT);
              entry.mesh.position.lerpVectors(fromPos, showPos, t);
              entry.mesh.rotation.set(lerp(0, 0.28, t), 0, lerp(startRotZ, 0, t));
            },
            () => {
              entry.faceUp = true;
              entry.mesh.position.copy(showPos);
              entry.mesh.rotation.set(0.28, 0, 0);
            },
            alive
          );
        })();
      });
      await Promise.all(flipTasks);
      if (!alive()) return;

      // 短暂停留展示选中的卡牌内容
      await this._delay(0.72 / spd, alive);
      if (!alive()) return;
    } else {
      await this._delay(0.24 / spd, alive);
      if (!alive()) return;
    }

    // 阶段 2：选中牌飞向玩家近侧收起，未选中牌飞入对面 👀 暗影
    this._emit('onCardSlide');
    const flyTasks = activeCards.map((entry, idx) => {
      const isPicked = pickedSet.has(entry.origIndex);
      const fromPos = entry.mesh.position.clone();
      const fromRotX = entry.mesh.rotation.x;
      const fromRotZ = entry.mesh.rotation.z;
      const toPos = isPicked
        ? new THREE.Vector3(entry.basePos.x * 0.45, 0.38, 3.65)
        : new THREE.Vector3(entry.basePos.x * 0.25, 1.28, -3.35);

      return (async () => {
        await this._delay((0.035 * idx) / spd, alive);
        if (!alive()) return;
        await this._runTween(
          0.44 / spd,
          (rawT) => {
            const t = easeInCubic(rawT);
            entry.mesh.position.lerpVectors(fromPos, toPos, t);
            entry.mesh.position.y += Math.sin(rawT * Math.PI) * 0.26;
            entry.mesh.rotation.set(
              lerp(fromRotX, isPicked ? 0.55 : -0.35, t),
              0,
              fromRotZ
            );
            entry.mesh.scale.setScalar(this._cardBaseScale * lerp(1.0, 0.62, t));
          },
          null,
          alive
        );
      })();
    });

    await Promise.all(flyTasks);
    if (!alive()) return;

    this.clearDraftCards();
  }

  _updateCardSystem(dt) {
    if (this._draftCards.length === 0) return;

    for (let i = 0; i < this._draftCards.length; i++) {
      const e = this._draftCards[i];
      if (e.banished || e.animating || e.peeking) continue;

      const isHover = this._cardMode !== 'none' && this._hoveredCardOrigIndex === e.origIndex;
      e.hoverBlend = damp(e.hoverBlend, isHover ? 1 : 0, 14, dt);
      e.pickBlend = damp(e.pickBlend, e.picked ? 1 : 0, 12, dt);

      // 根据交互模式确定目标抬升、前拉与倾斜姿态
      let targetY = e.basePos.y;
      let targetZ = e.basePos.z;
      let targetRotX = 0;
      const targetRotZ = e.faceUp ? 0 : Math.PI;

      if (this._cardMode === 'inspect') {
        targetY += e.hoverBlend * 0.19;
        targetZ += e.hoverBlend * 0.08;
        targetRotX = e.hoverBlend * 0.24;
      } else if (this._cardMode === 'pick') {
        targetY += e.pickBlend * 0.055 + e.hoverBlend * 0.11;
        targetZ += e.pickBlend * 0.38 + e.hoverBlend * 0.06;
        targetRotX = e.hoverBlend * 0.12;
      } else if (this._cardMode === 'peek') {
        targetY += e.pickBlend * 0.055 + e.hoverBlend * 0.17;
        targetZ += e.pickBlend * 0.38;
        targetRotX = e.hoverBlend * 0.16;
      }

      e.mesh.position.x = damp(e.mesh.position.x, e.basePos.x, 12, dt);
      e.mesh.position.y = damp(e.mesh.position.y, targetY, 14, dt);
      e.mesh.position.z = damp(e.mesh.position.z, targetZ, 12, dt);
      e.mesh.rotation.x = damp(e.mesh.rotation.x, targetRotX, 14, dt);
      e.mesh.rotation.y = damp(e.mesh.rotation.y, 0, 12, dt);
      e.mesh.rotation.z = damp(e.mesh.rotation.z, targetRotZ, 14, dt);

      const scaleBoost = 1 + e.hoverBlend * 0.05 + e.pickBlend * 0.025;
      e.mesh.scale.setScalar(this._cardBaseScale * scaleBoost);

      // 动态切换贴图状态（'selected' > 'hover' > 'idle'）
      const desiredState = e.picked && this._cardMode === 'pick' ? 'selected' : isHover ? 'hover' : 'idle';
      this._applyCardTextures(e, desiredState);
    }
  }

  // --------------------------------------------------------------------------
  // 3D 三层实体商店货架公开 API（动态铺货 / 射线开关 / 购买与焚牌特效）
  // --------------------------------------------------------------------------

  /**
   * 动态刷新三层 3D 实体货架陈列（上层塔罗牌 / 中层程序化禁忌器 / 下层黑焰焚牌炉）
   * @param {object} stock - generateShopStock 生成的商店库存
   * @param {object} [state] - { gold, itemSlotsFull }
   */
  populateShopGoods(stock, state = {}) {
    if (this._disposed || !this.shop) return;
    const { gold = 0, itemSlotsFull = false } = state || {};
    if (this._hoveredShopKey !== null) {
      this._hoveredShopKey = null;
      this.shop.setHoveredKey(null);
      this._emit('onShopLeave');
    }
    this.shop.populateGoods(stock, { gold, itemSlotsFull });
  }

  /**
   * 开启/关闭 3D 商店货架 Raycaster 悬停与点击交互
   */
  setShopInteractive(enabled) {
    if (this._disposed) return;
    const flag = Boolean(enabled);
    this._shopInteractive = flag;
    if (!flag && this._hoveredShopKey !== null) {
      this._hoveredShopKey = null;
      if (this.shop) this.shop.setHoveredKey(null);
      this.canvas.style.cursor = '';
      this._emit('onShopLeave');
    }
  }

  /**
   * 清除 3D 商店货架商品悬停前探发光焦点（供外层关闭触屏固定说明卡时复位 3D 货架商品）
   */
  clearShopFocus() {
    if (this._disposed) return;
    this._hoveredShopKey = null;
    if (this.shop) {
      this.shop.setHoveredKey(null);
    }
  }

  /**
   * 播放 3D 商品购买特效（向前微跃、古金光闪、金砂飞散并收起）
   */
  playShopPurchaseFX(kind, index = 0) {
    if (this._disposed || !this.shop) return Promise.resolve();
    const key = `${kind}:${index}`;
    if (this._hoveredShopKey === key) {
      this._hoveredShopKey = null;
      this.shop.setHoveredKey(null);
      this._emit('onShopLeave');
    }
    return this.shop.playPurchaseFX(kind, index);
  }

  /**
   * 播放 3D 黑焰铜炉焚牌爆发特效（火光骤燃猩红 + 爆射火星灰烬粒子 + 微震）
   */
  playShopBurnFX() {
    if (this._disposed || !this.shop) return Promise.resolve();
    this.addScreenShake(0.24);
    return this.shop.playBurnFX();
  }

  // --------------------------------------------------------------------------
  // 指针射线拾取与交互调度（3D 商店货架 / 卡牌 / 骨骰 / 头骨骰盅）
  // --------------------------------------------------------------------------

  _updatePointerFromEvent(e) {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    this._pointerClient.x = e.clientX;
    this._pointerClient.y = e.clientY;
    this._pointerNdc.x = (localX / w) * 2 - 1;
    this._pointerNdc.y = -(localY / h) * 2 + 1;

    this._raycaster.setFromCamera(this._pointerNdc, this.camera);
    // 投影至桌面平面供对面 👀 视线追踪
    if (this._raycaster.ray.intersectPlane(this._tablePlane, _tmpV1)) {
      this._pointerTablePoint.set(clamp(_tmpV1.x, -3.5, 3.5), 0.1, clamp(_tmpV1.z, -2.2, 2.5));
    }
  }

  _projectCardScreenPos(entry) {
    const worldPos = entry.mesh.position.clone().add(new THREE.Vector3(0, 0.2, 0));
    worldPos.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: this._pointerClient.x,
      y: this._pointerClient.y,
      cardX: rect.left + (worldPos.x + 1) * 0.5 * rect.width,
      cardY: rect.top + (1 - worldPos.y) * 0.5 * rect.height,
      index: entry.origIndex,
      slotIndex: entry.slotIndex,
    };
  }

  _buildShopCallbackPayload(rec, pointerType = 'mouse') {
    const worldPos = this.shop.getEntryWorldAnchor(rec, _tmpV1);
    worldPos.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    const screenPos = {
      x: this._pointerClient.x,
      y: this._pointerClient.y,
      itemX: rect.left + (worldPos.x + 1) * 0.5 * rect.width,
      itemY: rect.top + (1 - worldPos.y) * 0.5 * rect.height,
    };
    const entry = {
      kind: rec.kind,
      index: rec.index,
      data: rec.data,
      price: rec.price,
      sold: Boolean(rec.sold),
      pointerType: pointerType || 'mouse',
      screenPos,
    };
    return { entry, screenPos };
  }

  _handlePointerMove(e) {
    if (this._disposed) return;
    this._updatePointerFromEvent(e);
    // 触屏交互由 _handlePointerDown 即时射线拾取驱动，避免触屏微抖动触发鼠标悬停/离开态冲突
    if (e.pointerType === 'touch') return;

    let anyInteractiveHover = false;

    // 0. 3D 商店货架实体射线拾取（开启商店交互时优先响应）
    let hitShopKey = null;
    if (this._shopInteractive && this.shop) {
      const hitRec = this.shop.raycast(this._raycaster);
      if (hitRec) {
        hitShopKey = hitRec.key;
        anyInteractiveHover = true;
      }
    }

    if (hitShopKey !== this._hoveredShopKey) {
      this._hoveredShopKey = hitShopKey;
      if (this.shop) this.shop.setHoveredKey(hitShopKey);
      if (hitShopKey) {
        this._emit('onTableHover');
        const rec = this.shop.getEntryByKey(hitShopKey);
        if (rec) {
          const { entry, screenPos } = this._buildShopCallbackPayload(rec);
          this._emit('onShopHover', entry, screenPos);
        }
      } else {
        this._emit('onShopLeave');
      }
    } else if (hitShopKey) {
      const rec = this.shop.getEntryByKey(hitShopKey);
      if (rec) {
        const { entry, screenPos } = this._buildShopCallbackPayload(rec);
        this._emit('onShopHover', entry, screenPos);
      }
    }

    // 1. 塔罗牌射线拾取
    let hitCardOrig = -1;
    if (!anyInteractiveHover && this._cardMode !== 'none' && this._draftCards.length > 0) {
      const cardMeshes = [];
      for (let i = 0; i < this._draftCards.length; i++) {
        const entry = this._draftCards[i];
        if (!entry.banished && !entry.animating && !entry.peeking) cardMeshes.push(entry.mesh);
      }
      if (cardMeshes.length > 0) {
        const hits = this._raycaster.intersectObjects(cardMeshes, false);
        if (hits.length > 0) {
          hitCardOrig = hits[0].object.userData.cardOrigIndex;
          anyInteractiveHover = true;
        }
      }
    }

    if (hitCardOrig !== this._hoveredCardOrigIndex) {
      this._hoveredCardOrigIndex = hitCardOrig;
      if (hitCardOrig >= 0) {
        this._emit('onTableHover');
        const entry = this._draftCards[hitCardOrig];
        const payload = entry.faceUp ? entry.card : { isBack: true, index: entry.origIndex };
        this._emit('onCardHover', payload, this._projectCardScreenPos(entry));
      } else {
        this._emit('onCardLeave');
      }
    } else if (hitCardOrig >= 0) {
      // 鼠标移动时持续刷新 tooltip 坐标
      const entry = this._draftCards[hitCardOrig];
      const payload = entry.faceUp ? entry.card : { isBack: true, index: entry.origIndex };
      this._emit('onCardHover', payload, this._projectCardScreenPos(entry));
    }

    // 2. 骨骰射线拾取
    let hitDieIdx = -1;
    if (!anyInteractiveHover && this._diceInteractive && !this._dicePhysicsActive && this._dice.length > 0) {
      const dieMeshes = [];
      for (let i = 0; i < this._dice.length; i++) {
        const d = this._dice[i];
        if (d.mesh.visible && d.settled && !d.flipping) dieMeshes.push(d.mesh);
      }
      if (dieMeshes.length > 0) {
        const hits = this._raycaster.intersectObjects(dieMeshes, false);
        if (hits.length > 0) {
          hitDieIdx = hits[0].object.userData.dieIndex;
          anyInteractiveHover = true;
        }
      }
    }

    if (hitDieIdx !== this._hoveredDieIndex) {
      this._hoveredDieIndex = hitDieIdx;
      const val = hitDieIdx >= 0 && this._dice[hitDieIdx] ? this._dice[hitDieIdx].value : 0;
      this._emit('onDiceHover', hitDieIdx, val);
    }

    // 3. 头骨骰盅射线拾取
    let hitSkull = false;
    if (!anyInteractiveHover && this.skull.interactive && !this.skull.busy && this.skull.root.visible) {
      const hits = this._raycaster.intersectObjects(this.skull.pickTargets, false);
      if (hits.length > 0) {
        hitSkull = true;
        anyInteractiveHover = true;
      }
    }
    this.skull.hovered = hitSkull;

    this.canvas.style.cursor = anyInteractiveHover ? 'pointer' : '';
  }

  _handlePointerDown(e) {
    if (this._disposed) return;
    const pointerType = e.pointerType || 'mouse';
    if (pointerType === 'mouse' && e.button !== 0) return;
    if (pointerType === 'touch' && e.isPrimary === false) return;
    const isTouch = pointerType === 'touch';

    // 入口统一依据 clientX/clientY 即时刷新 NDC 与射线（触屏绝不依赖前置 pointermove）
    this._updatePointerFromEvent(e);

    // 0. 3D 商店货架实体点击
    if (this._shopInteractive && this.shop) {
      const hitRec = this.shop.raycast(this._raycaster);
      if (hitRec) {
        if (isTouch) {
          this._hoveredShopKey = hitRec.key;
          this.shop.setHoveredKey(hitRec.key);
        }
        const { entry } = this._buildShopCallbackPayload(hitRec, pointerType);
        this._emit('onShopClick', entry);
        return;
      }
      if (isTouch) {
        if (this._hoveredShopKey !== null) {
          this._hoveredShopKey = null;
          this.shop.setHoveredKey(null);
        }
        this._emit('onShopLeave');
        return;
      }
    }

    // 1a. 阶段一塔罗看牌模式（仅触屏点击触发固定悬停高亮与 onCardInspectTap；鼠标悬停保持零改动）
    if (this._cardMode === 'inspect' && isTouch) {
      const cardMeshes = [];
      for (let i = 0; i < this._draftCards.length; i++) {
        const entry = this._draftCards[i];
        if (!entry.animating && !entry.peeking) cardMeshes.push(entry.mesh);
      }
      let hitEntry = null;
      if (cardMeshes.length > 0) {
        const hits = this._raycaster.intersectObjects(cardMeshes, false);
        if (hits.length > 0) {
          const origIdx = hits[0].object.userData.cardOrigIndex;
          const candidate = this._draftCards[origIdx];
          if (candidate && candidate.faceUp) {
            hitEntry = candidate;
          }
        }
      }
      if (hitEntry) {
        if (this._hoveredCardOrigIndex !== -1 && this._hoveredCardOrigIndex !== hitEntry.origIndex) {
          const prev = this._draftCards[this._hoveredCardOrigIndex];
          if (prev && !prev.animating && !prev.peeking) {
            this._applyCardTextures(prev, 'idle');
          }
        }
        this._hoveredCardOrigIndex = hitEntry.origIndex;
        this._applyCardTextures(hitEntry, 'hover');
        this._emit('onCardInspectTap', hitEntry.card, this._projectCardScreenPos(hitEntry));
      } else {
        if (this._hoveredCardOrigIndex !== -1) {
          const prev = this._draftCards[this._hoveredCardOrigIndex];
          this._hoveredCardOrigIndex = -1;
          if (prev && !prev.animating && !prev.peeking) {
            this._applyCardTextures(prev, 'idle');
          }
        }
        this._emit('onCardLeave');
      }
      return;
    }

    // 1b. 塔罗牌选牌 / 窥视点击
    if (this._cardMode === 'pick' || this._cardMode === 'peek') {
      const cardMeshes = [];
      for (let i = 0; i < this._draftCards.length; i++) {
        const entry = this._draftCards[i];
        if (!entry.banished && !entry.animating && !entry.peeking) cardMeshes.push(entry.mesh);
      }
      if (cardMeshes.length > 0) {
        const hits = this._raycaster.intersectObjects(cardMeshes, false);
        if (hits.length > 0) {
          const origIdx = hits[0].object.userData.cardOrigIndex;
          const entry = this._draftCards[origIdx];
          if (entry && !entry.banished) {
            if (this._cardMode === 'pick') {
              entry.picked = !entry.picked;
              this._applyCardTextures(entry, entry.picked ? 'selected' : isTouch ? 'idle' : 'hover');
              this._emit('onCardSlide', tablePan(entry.mesh.position.x), entry.picked ? 1 : 2);
              const pickedIndices = this._draftCards
                .filter((c) => c.picked && !c.banished)
                .map((c) => c.origIndex);
              this._emit('onCardPickChange', pickedIndices);
            } else if (this._cardMode === 'peek') {
              this._emit('onCardPeekClick', origIdx);
            }
          }
          return;
        }
      }
    }

    // 2. 骨骰点击（切换选中/锁定）
    if (this._diceInteractive && !this._dicePhysicsActive && this._dice.length > 0) {
      const dieMeshes = [];
      for (let i = 0; i < this._dice.length; i++) {
        const d = this._dice[i];
        if (d.mesh.visible && d.settled && !d.flipping) dieMeshes.push(d.mesh);
      }
      if (dieMeshes.length > 0) {
        const hits = this._raycaster.intersectObjects(dieMeshes, false);
        if (hits.length > 0) {
          const idx = hits[0].object.userData.dieIndex;
          const d = this._dice[idx];
          if (d) {
            d.selected = !d.selected;
            if (d.selected) d.selectStyle = 'player';
            this._emit('onDiceToggle', idx, d.selected);
          }
          return;
        }
      }
    }

    // 3. 头骨骰盅点击（重投触发）
    if (this.skull.interactive && !this.skull.busy && this.skull.root.visible) {
      const hits = this._raycaster.intersectObjects(this.skull.pickTargets, false);
      if (hits.length > 0) {
        this._emit('onSkullClick');
      }
    }
  }

  _handlePointerLeave(e) {
    if (this._disposed) return;
    // 触屏抬指时浏览器会自动触发 pointerleave：保留触屏锁定的卡牌/商店 3D 高亮焦点，由点击空白处或 clear*Focus 复位
    if (e && e.pointerType === 'touch') {
      if (this._hoveredDieIndex !== -1) {
        this._hoveredDieIndex = -1;
        this._emit('onDiceHover', -1, 0);
      }
      this.skull.hovered = false;
      return;
    }
    if (this._hoveredShopKey !== null) {
      this._hoveredShopKey = null;
      if (this.shop) this.shop.setHoveredKey(null);
      this._emit('onShopLeave');
    }
    if (this._hoveredCardOrigIndex !== -1) {
      this._hoveredCardOrigIndex = -1;
      this._emit('onCardLeave');
    }
    if (this._hoveredDieIndex !== -1) {
      this._hoveredDieIndex = -1;
      this._emit('onDiceHover', -1, 0);
    }
    this.skull.hovered = false;
    this.canvas.style.cursor = '';
  }
}
