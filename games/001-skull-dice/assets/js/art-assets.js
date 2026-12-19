import * as THREE from '../../../../assets/vendor/three.module.min.js';

// ============================================================================
// 1. DETERMINISTIC PRNG, PERIODIC NOISE & COLOR UTILITIES
// ============================================================================

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2DPeriodic(ix, iy, px, py, seed) {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function valueNoise2D(u, v, periodX, periodY, seed) {
  const gx = u * periodX;
  const gy = v * periodY;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2DPeriodic(x0, y0, periodX, periodY, seed);
  const n10 = hash2DPeriodic(x0 + 1, y0, periodX, periodY, seed);
  const n01 = hash2DPeriodic(x0, y0 + 1, periodX, periodY, seed);
  const n11 = hash2DPeriodic(x0 + 1, y0 + 1, periodX, periodY, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function fbm2D(u, v, basePeriodX, basePeriodY, octaves, seed, persistence = 0.5) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let px = basePeriodX;
  let py = basePeriodY;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(u, v, px, py, seed + i * 97) * amp;
    norm += amp;
    amp *= persistence;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

function ridgeFbm2D(u, v, basePeriodX, basePeriodY, octaves, seed) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let px = basePeriodX;
  let py = basePeriodY;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(u, v, px, py, seed + i * 131);
    const r = 1 - Math.abs(n * 2 - 1);
    sum += r * r * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasToTexture(canvas, options = {}) {
  const {
    srgb = false,
    repeat = false,
    anisotropy = 4,
    generateMipmaps = true,
  } = options;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = generateMipmaps;
  tex.minFilter = generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function drawWrapped(ctx, size, fn, x = null, y = null, margin = size) {
  const wrapX = x === null
    ? [-1, 0, 1]
    : [
        ...(x < margin ? [1] : []),
        0,
        ...(x > size - margin ? [-1] : []),
      ];
  const wrapY = y === null
    ? [-1, 0, 1]
    : [
        ...(y < margin ? [1] : []),
        0,
        ...(y > size - margin ? [-1] : []),
      ];

  for (let ix = 0; ix < wrapX.length; ix++) {
    const ox = wrapX[ix];
    for (let iy = 0; iy < wrapY.length; iy++) {
      const oy = wrapY[iy];
      if (ox === 0 && oy === 0) {
        fn(ctx);
      } else {
        ctx.save();
        ctx.translate(ox * size, oy * size);
        fn(ctx);
        ctx.restore();
      }
    }
  }
}

function mergeHeightCanvasDelta(heightField, detailCanvas, scale) {
  const w = detailCanvas.width;
  const h = detailCanvas.height;
  const data = detailCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  for (let i = 0, p = 0; i < heightField.length; i++, p += 4) {
    // 128 is neutral; <128 recesses, >128 raises
    const delta = (data[p] - 128) / 128;
    heightField[i] += delta * scale;
  }
}

// ============================================================================
// 2. HEIGHT-TO-NORMAL SOBEL FILTER (TANGENT SPACE)
// ============================================================================

/**
 * Converts a 2D Float32Array height field into a tangent-space RGB Normal Map canvas.
 * Follows OpenGL/Three.js convention: +X right (R), +Y up in UV (G), +Z out (B).
 *
 * @param {Float32Array} heightFloatArray
 * @param {number} width
 * @param {number} height
 * @param {number} [strength=2.2]
 * @param {boolean} [wrap=true]
 * @returns {HTMLCanvasElement}
 */
export function heightFieldToNormalCanvas(
  heightFloatArray,
  width,
  height,
  strength = 2.2,
  wrap = true
) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const dst = img.data;

  const sample = (x, y) => {
    let sx = x;
    let sy = y;
    if (wrap) {
      sx = (sx + width) % width;
      sy = (sy + height) % height;
    } else {
      if (sx < 0) sx = 0;
      else if (sx >= width) sx = width - 1;
      if (sy < 0) sy = 0;
      else if (sy >= height) sy = height - 1;
    }
    return heightFloatArray[sy * width + sx];
  };

  for (let y = 0; y < height; y++) {
    const yPrev = y - 1;
    const yNext = y + 1;
    for (let x = 0; x < width; x++) {
      const xPrev = x - 1;
      const xNext = x + 1;

      const tl = sample(xPrev, yPrev);
      const t = sample(x, yPrev);
      const tr = sample(xNext, yPrev);
      const l = sample(xPrev, y);
      const r = sample(xNext, y);
      const bl = sample(xPrev, yNext);
      const b = sample(x, yNext);
      const br = sample(xNext, yNext);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

      // In Three.js (flipY=true), canvas +y maps to UV -v, so +dY corresponds to +ny (upward normal).
      const nx = -dX * strength;
      const ny = dY * strength;
      const nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);

      const p = (y * width + x) * 4;
      dst[p] = clamp(Math.round((nx * invLen * 0.5 + 0.5) * 255), 0, 255);
      dst[p + 1] = clamp(Math.round((ny * invLen * 0.5 + 0.5) * 255), 0, 255);
      dst[p + 2] = clamp(Math.round((nz * invLen * 0.5 + 0.5) * 255), 0, 255);
      dst[p + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

// ============================================================================
// 3. SCENE PBR MATERIAL TRIPLETS (512x512 ALBEDO + NORMAL + ROUGHNESS)
// ============================================================================

const pbrCache = new Map();

function buildGrayscaleCanvasFromFloat(arr, width, height) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const dst = img.data;
  for (let i = 0, p = 0; i < arr.length; i++, p += 4) {
    const v = clamp(Math.round(arr[i] * 255), 0, 255);
    dst[p] = v;
    dst[p + 1] = v;
    dst[p + 2] = v;
    dst[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Aged dark reddish-brown walnut tabletop / rail PBR textures (512x512, tileable).
 * Palette: #3b1e10 ~ #1a0c06, with warm amber edge scuffing and fine scratches.
 */
export function createWoodPBRTextures() {
  if (pbrCache.has('wood')) return pbrCache.get('wood');

  const size = 512;
  const albedoCanvas = makeCanvas(size, size);
  const albedoCtx = albedoCanvas.getContext('2d');
  const albedoImg = albedoCtx.createImageData(size, size);
  const aDst = albedoImg.data;

  const heightField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      // Longitudinal warped walnut grain rings
      const warpX = fbm2D(u, v, 3, 2, 4, 101) * 0.14;
      const warpY = fbm2D(u, v, 2, 6, 3, 203) * 0.08;
      const ringCoord = (v + warpX) * 14.0 + fbm2D(u + warpY, v, 4, 8, 3, 307) * 2.4;
      const ring = 0.5 + 0.5 * Math.sin(ringCoord * Math.PI * 2);
      const ringSharp = Math.pow(ring, 1.55);

      // Fine fibrous wood streaks + subtle cross chatoyancy
      const fineFiber = fbm2D(u, v, 6, 48, 3, 409);
      const crossWear = fbm2D(u, v, 4, 4, 4, 521);

      // Elongated dark wood pores
      const poreNoise = valueNoise2D(u, v, 16, 128, 613);
      const pore = smoothstep(0.84, 0.96, poreNoise);

      // Burnished scuffing / rubbed amber edge wear patches
      const scuffMask = smoothstep(0.62, 0.84, crossWear) * (0.45 + 0.55 * fineFiber);

      // Base dark walnut (#1a0c06 -> #3b1e10)
      let r = lerp(26, 59, ringSharp * 0.72 + fineFiber * 0.28);
      let g = lerp(12, 30, ringSharp * 0.70 + fineFiber * 0.30);
      let b = lerp(6, 16, ringSharp * 0.65 + fineFiber * 0.35);

      // Subtle warm amber wear highlights (#6d3c1e)
      r = lerp(r, 108, scuffMask * 0.58);
      g = lerp(g, 60, scuffMask * 0.52);
      b = lerp(b, 28, scuffMask * 0.45);

      // Darken inside wood pores
      r *= 1 - pore * 0.52;
      g *= 1 - pore * 0.56;
      b *= 1 - pore * 0.58;

      aDst[p] = clamp(Math.round(r), 0, 255);
      aDst[p + 1] = clamp(Math.round(g), 0, 255);
      aDst[p + 2] = clamp(Math.round(b), 0, 255);
      aDst[p + 3] = 255;

      // Height: gentle grain relief + recessed pores
      heightField[idx] = 0.5 + ringSharp * 0.14 + fineFiber * 0.08 - pore * 0.28;

      // Roughness: 0.35 (rubbed worn patina) to 0.78 (coarse wood pores)
      let rough = lerp(0.58, 0.46, ringSharp) + (1 - fineFiber) * 0.08;
      rough = lerp(rough, 0.35, scuffMask * 0.85);
      rough = lerp(rough, 0.78, pore);
      roughField[idx] = clamp(rough, 0.35, 0.78);
    }
  }
  albedoCtx.putImageData(albedoImg, 0, 0);

  // Vector detail overlay: synchronized scratches, scuff marks, dice dents
  const heightDetail = makeCanvas(size, size);
  const hCtx = heightDetail.getContext('2d');
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);

  const roughCanvas = buildGrayscaleCanvasFromFloat(roughField, size, size);
  const rCtx = roughCanvas.getContext('2d');

  const rng = mulberry32(91011);

  // Scratches & edge gouges (lighter amber raw wood exposed inside, recessed in height)
  for (let i = 0; i < 64; i++) {
    const x0 = rng() * size;
    const y0 = rng() * size;
    const angle = (rng() - 0.5) * 0.65 + (rng() < 0.28 ? Math.PI * 0.5 : 0);
    const len = 18 + rng() * 95;
    const cx = x0 + Math.cos(angle + (rng() - 0.5) * 0.2) * len * 0.5;
    const cy = y0 + Math.sin(angle + (rng() - 0.5) * 0.2) * len * 0.5;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    const w = 0.7 + rng() * 1.9;
    const isLightScuff = rng() < 0.68;

    const strokePath = (ctx) => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.stroke();
    };

    albedoCtx.save();
    albedoCtx.lineCap = 'round';
    albedoCtx.lineWidth = w;
    albedoCtx.strokeStyle = isLightScuff
      ? `rgba(126, 74, 38, ${0.18 + rng() * 0.26})`
      : `rgba(14, 7, 3, ${0.28 + rng() * 0.3})`;
    drawWrapped(albedoCtx, size, strokePath);
    albedoCtx.restore();

    hCtx.save();
    hCtx.lineCap = 'round';
    hCtx.lineWidth = w + 0.5;
    hCtx.strokeStyle = `rgba(52, 52, 52, ${0.35 + rng() * 0.45})`;
    drawWrapped(hCtx, size, strokePath);
    hCtx.restore();

    rCtx.save();
    rCtx.lineCap = 'round';
    rCtx.lineWidth = w + 0.6;
    // Slight raw wood roughness inside scratch, lower along rubbed rim
    rCtx.strokeStyle = isLightScuff ? 'rgba(98, 98, 98, 0.45)' : 'rgba(182, 182, 182, 0.4)';
    drawWrapped(rCtx, size, strokePath);
    rCtx.restore();
  }

  // Subtle dice impact dimples on the rail
  for (let i = 0; i < 28; i++) {
    const dx = rng() * size;
    const dy = rng() * size;
    const rad = 2.5 + rng() * 6.5;
    const drawDent = (ctx, fillStyle) => {
      const grad = ctx.createRadialGradient(dx, dy, 0, dx, dy, rad);
      grad.addColorStop(0, fillStyle);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(dx, dy, rad, 0, Math.PI * 2);
      ctx.fill();
    };
    drawWrapped(albedoCtx, size, (c) => drawDent(c, 'rgba(18, 9, 4, 0.32)'));
    drawWrapped(hCtx, size, (c) => {
      const grad = c.createRadialGradient(dx, dy, 0, dx, dy, rad);
      grad.addColorStop(0, 'rgba(40, 40, 40, 0.55)');
      grad.addColorStop(1, 'rgba(128, 128, 128, 0)');
      c.fillStyle = grad;
      c.beginPath();
      c.arc(dx, dy, rad, 0, Math.PI * 2);
      c.fill();
    });
  }

  mergeHeightCanvasDelta(heightField, heightDetail, 0.42);
  const normalCanvas = heightFieldToNormalCanvas(heightField, size, size, 2.5, true);

  const result = {
    map: canvasToTexture(albedoCanvas, { srgb: true, repeat: true, anisotropy: 8 }),
    normalMap: canvasToTexture(normalCanvas, { srgb: false, repeat: true, anisotropy: 8 }),
    roughnessMap: canvasToTexture(roughCanvas, { srgb: false, repeat: true, anisotropy: 8 }),
  };
  pbrCache.set('wood', result);
  return result;
}

/**
 * Classic deep billiard green baize felt PBR textures (512x512, tileable).
 * Palette: #0d4723 ~ #062612, with worn chalk dust mottling and high-frequency wool fibers.
 */
export function createFeltPBRTextures() {
  if (pbrCache.has('felt')) return pbrCache.get('felt');

  const size = 512;
  const albedoCanvas = makeCanvas(size, size);
  const albedoCtx = albedoCanvas.getContext('2d');
  const albedoImg = albedoCtx.createImageData(size, size);
  const aDst = albedoImg.data;

  const heightField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      // Subtle diagonal baize twill weave
      const weaveA = Math.sin((x + y) * 0.78) * 0.5 + 0.5;
      const weaveB = Math.sin((x - y) * 0.78) * 0.5 + 0.5;
      const weave = weaveA * 0.55 + weaveB * 0.45;

      // Multi-scale felt fuzz & wear patches
      const microFuzz = fbm2D(u, v, 32, 32, 3, 701);
      const midMottle = fbm2D(u, v, 6, 6, 4, 809);
      const chalkPatch = smoothstep(0.56, 0.84, fbm2D(u, v, 3, 3, 4, 919));

      // Gentle radial center-wear brightening (subtle enough to tile gracefully)
      const cx = (u - 0.5) * 2;
      const cy = (v - 0.5) * 2;
      const centerWear = clamp(1 - Math.hypot(cx, cy) * 0.88, 0, 1) * 0.35;

      // Deep billiard felt (#062612 -> #0d4723)
      const baseMix = clamp(midMottle * 0.55 + microFuzz * 0.32 + weave * 0.13 + centerWear * 0.45, 0, 1);
      let r = lerp(6, 15, baseMix);
      let g = lerp(38, 76, baseMix);
      let b = lerp(18, 37, baseMix);

      // Faint billiard chalk / aged dust mottling
      const dust = chalkPatch * (0.35 + centerWear * 1.1) * (0.6 + 0.4 * microFuzz);
      r = lerp(r, 76, dust * 0.42);
      g = lerp(g, 114, dust * 0.42);
      b = lerp(b, 86, dust * 0.42);

      aDst[p] = clamp(Math.round(r), 0, 255);
      aDst[p + 1] = clamp(Math.round(g), 0, 255);
      aDst[p + 2] = clamp(Math.round(b), 0, 255);
      aDst[p + 3] = 255;

      // Micro-bump heightfield
      heightField[idx] = 0.5 + (microFuzz - 0.5) * 0.52 + (weave - 0.5) * 0.16 + dust * 0.08;

      // Roughness strictly matte velvet-baize (0.82 ~ 0.96)
      const rough = lerp(0.84, 0.96, microFuzz * 0.7 + (1 - centerWear) * 0.3) - dust * 0.03;
      roughField[idx] = clamp(rough, 0.82, 0.96);
    }
  }
  albedoCtx.putImageData(albedoImg, 0, 0);

  // Tile-wrapped crisp wool micro-fibers & faint dice-slide scuffs
  const heightDetail = makeCanvas(size, size);
  const hCtx = heightDetail.getContext('2d');
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);

  const roughCanvas = buildGrayscaleCanvasFromFloat(roughField, size, size);
  const rCtx = roughCanvas.getContext('2d');
  const rng = mulberry32(44201);

  for (let i = 0; i < 1600; i++) {
    const fx = rng() * size;
    const fy = rng() * size;
    const ang = rng() * Math.PI * 2;
    const len = 3 + rng() * 8;
    const bx = fx + Math.cos(ang + 0.4) * len * 0.5;
    const by = fy + Math.sin(ang + 0.4) * len * 0.5;
    const ex = fx + Math.cos(ang) * len;
    const ey = fy + Math.sin(ang) * len;
    const light = rng() < 0.46;

    const fiber = (ctx) => {
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.quadraticCurveTo(bx, by, ex, ey);
      ctx.stroke();
    };

    albedoCtx.lineWidth = 0.65;
    albedoCtx.strokeStyle = light
      ? `rgba(42, 108, 62, ${0.10 + rng() * 0.16})`
      : `rgba(3, 18, 8, ${0.14 + rng() * 0.18})`;
    drawWrapped(albedoCtx, size, fiber, fx, fy, len + 4);

    hCtx.lineWidth = 0.75;
    hCtx.strokeStyle = light ? 'rgba(176, 176, 176, 0.35)' : 'rgba(84, 84, 84, 0.35)';
    drawWrapped(hCtx, size, fiber, fx, fy, len + 4);
  }

  // Subtle pale chalk smudges / worn play trails
  for (let i = 0; i < 18; i++) {
    const sx = rng() * size;
    const sy = rng() * size;
    const rad = 18 + rng() * 44;
    drawWrapped(albedoCtx, size, (c) => {
      const g = c.createRadialGradient(sx, sy, 2, sx, sy, rad);
      g.addColorStop(0, 'rgba(145, 178, 152, 0.065)');
      g.addColorStop(1, 'rgba(145, 178, 152, 0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(sx, sy, rad, 0, Math.PI * 2);
      c.fill();
    }, sx, sy, rad + 2);
    drawWrapped(rCtx, size, (c) => {
      const g = c.createRadialGradient(sx, sy, 2, sx, sy, rad);
      g.addColorStop(0, 'rgba(214, 214, 214, 0.18)');
      g.addColorStop(1, 'rgba(214, 214, 214, 0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(sx, sy, rad, 0, Math.PI * 2);
      c.fill();
    }, sx, sy, rad + 2);
  }

  mergeHeightCanvasDelta(heightField, heightDetail, 0.25);
  const normalCanvas = heightFieldToNormalCanvas(heightField, size, size, 1.8, true);

  const result = {
    map: canvasToTexture(albedoCanvas, { srgb: true, repeat: true, anisotropy: 8 }),
    normalMap: canvasToTexture(normalCanvas, { srgb: false, repeat: true, anisotropy: 8 }),
    roughnessMap: canvasToTexture(roughCanvas, { srgb: false, repeat: true, anisotropy: 8 }),
  };
  pbrCache.set('felt', result);
  return result;
}

/**
 * Yellowed antique ivory / cranial skull bone PBR textures (512x512, tileable).
 * Palette: #cfc0a0 ~ #8e7b5c, with trabecular bone pores, dark grime stains & cranial suture cracks.
 */
export function createSkullBonePBRTextures() {
  if (pbrCache.has('skullBone')) return pbrCache.get('skullBone');

  const size = 512;
  const albedoCanvas = makeCanvas(size, size);
  const albedoCtx = albedoCanvas.getContext('2d');
  const albedoImg = albedoCtx.createImageData(size, size);
  const aDst = albedoImg.data;

  const heightField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const stain = fbm2D(u, v, 3, 3, 4, 1103);
      const marbling = fbm2D(u, v, 8, 8, 4, 1217);
      const microGrain = fbm2D(u, v, 24, 24, 3, 1307);

      // Porous bone pitting clusters
      const poreZone = smoothstep(0.52, 0.78, fbm2D(u, v, 5, 5, 3, 1423));
      const pitRaw = valueNoise2D(u, v, 64, 64, 1511);
      const pit = smoothstep(0.76, 0.94, pitRaw) * (0.35 + 0.65 * poreZone);

      // Subtle ridge-based hairline fissures
      const ridge = ridgeFbm2D(u, v, 4, 4, 3, 1609);
      const microCrack = smoothstep(0.91, 0.985, ridge);

      // Aged bone base (#8e7b5c -> #cfc0a0)
      const boneTone = clamp(stain * 0.58 + marbling * 0.30 + microGrain * 0.12, 0, 1);
      let r = lerp(142, 211, boneTone);
      let g = lerp(123, 196, boneTone);
      let b = lerp(92, 164, boneTone);

      // Deep sepia stain accumulation
      const grime = smoothstep(0.66, 0.92, 1 - stain);
      r = lerp(r, 94, grime * 0.55);
      g = lerp(g, 74, grime * 0.55);
      b = lerp(b, 48, grime * 0.58);

      // Darken inside bone pits and micro-cracks
      const recess = clamp(pit * 0.7 + microCrack * 0.9, 0, 1);
      r = lerp(r, 56, recess * 0.72);
      g = lerp(g, 43, recess * 0.74);
      b = lerp(b, 29, recess * 0.76);

      aDst[p] = clamp(Math.round(r), 0, 255);
      aDst[p + 1] = clamp(Math.round(g), 0, 255);
      aDst[p + 2] = clamp(Math.round(b), 0, 255);
      aDst[p + 3] = 255;

      heightField[idx] = 0.56 + (marbling - 0.5) * 0.14 + (microGrain - 0.5) * 0.06 - pit * 0.26 - microCrack * 0.36;

      // Worn ivory bosses satin (0.38~0.52), porous/grime/cracks rough (0.76~0.94)
      let rough = lerp(0.56, 0.38, boneTone);
      rough = lerp(rough, 0.78, grime * 0.7);
      rough = lerp(rough, 0.92, recess);
      roughField[idx] = clamp(rough, 0.36, 0.94);
    }
  }
  albedoCtx.putImageData(albedoImg, 0, 0);

  // Vector cranial suture cracks & dendritic fractures
  const heightDetail = makeCanvas(size, size);
  const hCtx = heightDetail.getContext('2d');
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);

  const roughCanvas = buildGrayscaleCanvasFromFloat(roughField, size, size);
  const rCtx = roughCanvas.getContext('2d');
  const rng = mulberry32(77309);

  function drawSutureCrack(startX, startY, angle, steps, stepLen, width, depth) {
    let x = startX;
    let y = startY;
    let ang = angle;
    const pts = [[x, y]];
    for (let s = 0; s < steps; s++) {
      // Sawtooth zigzag characteristic of cranial sutures
      const zigzag = (s % 2 === 0 ? 1 : -1) * (0.28 + rng() * 0.42);
      ang += (rng() - 0.5) * 0.35;
      x += Math.cos(ang + zigzag) * stepLen;
      y += Math.sin(ang + zigzag) * stepLen;
      pts.push([x, y]);
      if (depth > 0 && rng() < 0.14) {
        drawSutureCrack(x, y, ang + (rng() < 0.5 ? 0.85 : -0.85), Math.floor(steps * 0.45), stepLen * 0.82, width * 0.65, depth - 1);
      }
    }

    const strokeCrack = (ctx) => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    };

    // Subtle yellowed stain halo along fissure
    albedoCtx.save();
    albedoCtx.lineCap = 'round';
    albedoCtx.lineJoin = 'round';
    albedoCtx.lineWidth = width * 3.8;
    albedoCtx.strokeStyle = 'rgba(92, 70, 44, 0.22)';
    drawWrapped(albedoCtx, size, strokeCrack);
    albedoCtx.lineWidth = width;
    albedoCtx.strokeStyle = 'rgba(42, 30, 19, 0.78)';
    drawWrapped(albedoCtx, size, strokeCrack);
    albedoCtx.restore();

    hCtx.save();
    hCtx.lineCap = 'round';
    hCtx.lineJoin = 'round';
    hCtx.lineWidth = width * 1.4;
    hCtx.strokeStyle = 'rgba(26, 26, 26, 0.85)';
    drawWrapped(hCtx, size, strokeCrack);
    hCtx.restore();

    rCtx.save();
    rCtx.lineCap = 'round';
    rCtx.lineJoin = 'round';
    rCtx.lineWidth = width * 2.2;
    rCtx.strokeStyle = 'rgba(232, 232, 232, 0.75)';
    drawWrapped(rCtx, size, strokeCrack);
    rCtx.restore();
  }

  for (let c = 0; c < 9; c++) {
    drawSutureCrack(rng() * size, rng() * size, rng() * Math.PI * 2, 16 + Math.floor(rng() * 14), 5.5 + rng() * 4, 1.0 + rng() * 0.9, 1);
  }

  // Scattered trabecular micro-pinprick pores
  for (let i = 0; i < 360; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const pr = 0.6 + rng() * 1.4;
    const dot = (ctx) => {
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    };
    albedoCtx.fillStyle = `rgba(62, 47, 31, ${0.28 + rng() * 0.42})`;
    drawWrapped(albedoCtx, size, dot, px, py, pr + 2);
    hCtx.fillStyle = 'rgba(48, 48, 48, 0.65)';
    drawWrapped(hCtx, size, dot, px, py, pr + 2);
  }

  mergeHeightCanvasDelta(heightField, heightDetail, 0.48);
  const normalCanvas = heightFieldToNormalCanvas(heightField, size, size, 3.1, true);

  const result = {
    map: canvasToTexture(albedoCanvas, { srgb: true, repeat: true, anisotropy: 8 }),
    normalMap: canvasToTexture(normalCanvas, { srgb: false, repeat: true, anisotropy: 8 }),
    roughnessMap: canvasToTexture(roughCanvas, { srgb: false, repeat: true, anisotropy: 8 }),
  };
  pbrCache.set('skullBone', result);
  return result;
}

/**
 * Charred weathered dark oak & rusted blackened iron shelf cabinet PBR textures (512x512, tileable).
 */
export function createShopCabinetPBRTextures() {
  if (pbrCache.has('shopCabinet')) return pbrCache.get('shopCabinet');

  const size = 512;
  const albedoCanvas = makeCanvas(size, size);
  const albedoCtx = albedoCanvas.getContext('2d');
  const albedoImg = albedoCtx.createImageData(size, size);
  const aDst = albedoImg.data;

  const heightField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    // Top & bottom forged-iron edging bands (approx 11% height at top/bottom edge)
    const ironEdgeDist = Math.min(v, 1 - v);
    const isIronBand = ironEdgeDist < 0.095;
    const ironBevel = smoothstep(0.088, 0.102, ironEdgeDist);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      // Charred oak grain with alligatoring fissure network
      const warp = fbm2D(u, v, 3, 4, 3, 2111) * 0.12;
      const oakGrain = fbm2D(u + warp, v, 4, 28, 4, 2203);
      const charCrackle = ridgeFbm2D(u, v, 10, 18, 3, 2311);
      const fissure = smoothstep(0.84, 0.96, charCrackle);

      // Rust patches concentrated near iron straps and aged streaks
      const rustNoise = fbm2D(u, v, 6, 6, 4, 2417);
      const edgeProximity = smoothstep(0.24, 0.06, ironEdgeDist);
      const rustMask = smoothstep(0.56 - edgeProximity * 0.22, 0.78 - edgeProximity * 0.15, rustNoise);

      // Plank seams (3 horizontal planks between iron straps)
      const plankPos = ((v - 0.095) / 0.81) * 3;
      const plankFrac = plankPos - Math.floor(plankPos);
      const plankSeam = !isIronBand && (plankFrac < 0.022 || plankFrac > 0.978) ? 1 : 0;

      // Charred oak colors (#110d0a -> #2e1f16)
      let r = lerp(16, 46, oakGrain * 0.75 + (1 - fissure) * 0.25);
      let g = lerp(12, 31, oakGrain * 0.72 + (1 - fissure) * 0.28);
      let b = lerp(10, 22, oakGrain * 0.68 + (1 - fissure) * 0.32);

      r *= 1 - fissure * 0.65;
      g *= 1 - fissure * 0.68;
      b *= 1 - fissure * 0.70;

      if (plankSeam) {
        r *= 0.25;
        g *= 0.22;
        b *= 0.2;
      }

      // Blackened forged iron strap (#1e2124 -> #383c42)
      const metalPitting = fbm2D(u, v, 20, 20, 3, 2521);
      const ir = lerp(26, 58, metalPitting);
      const ig = lerp(29, 61, metalPitting);
      const ib = lerp(33, 66, metalPitting);

      r = lerp(ir, r, ironBevel);
      g = lerp(ig, g, ironBevel);
      b = lerp(ib, b, ironBevel);

      // Oxidized flaking rust (#6f2d14 -> #9a4119)
      const rustVar = fbm2D(u, v, 16, 16, 3, 2633);
      const rr = lerp(92, 152, rustVar);
      const rg = lerp(36, 66, rustVar);
      const rb = lerp(16, 26, rustVar);
      const rustBlend = rustMask * (isIronBand ? 0.82 : 0.45);
      r = lerp(r, rr, rustBlend);
      g = lerp(g, rg, rustBlend);
      b = lerp(b, rb, rustBlend);

      aDst[p] = clamp(Math.round(r), 0, 255);
      aDst[p + 1] = clamp(Math.round(g), 0, 255);
      aDst[p + 2] = clamp(Math.round(b), 0, 255);
      aDst[p + 3] = 255;

      // Height: raised iron straps, sunken plank seams & charred splits, crusty rust
      const woodH = 0.46 + oakGrain * 0.14 - fissure * 0.28 - plankSeam * 0.32;
      const ironH = 0.72 + metalPitting * 0.10 + rustMask * 0.08;
      heightField[idx] = lerp(ironH, woodH, ironBevel);

      // Roughness: rubbed iron semi-gloss (0.34~0.50), charred oak matte (0.74~0.92), rust very matte (0.94)
      let rough = lerp(lerp(0.36, 0.54, metalPitting), lerp(0.74, 0.90, 1 - oakGrain + fissure * 0.4), ironBevel);
      rough = lerp(rough, 0.95, rustBlend);
      roughField[idx] = clamp(rough, 0.32, 0.96);
    }
  }
  albedoCtx.putImageData(albedoImg, 0, 0);

  // Add forged iron rivets along both iron bands + rust streaks
  const heightDetail = makeCanvas(size, size);
  const hCtx = heightDetail.getContext('2d');
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);

  const roughCanvas = buildGrayscaleCanvasFromFloat(roughField, size, size);
  const rCtx = roughCanvas.getContext('2d');
  const rng = mulberry32(31415);

  const rivetRows = [size * 0.048, size * 0.952];
  const rivetCount = 8;
  for (const ry of rivetRows) {
    for (let i = 0; i < rivetCount; i++) {
      const rx = ((i + 0.5) / rivetCount) * size;
      const rad = 7.5;

      // Rust drip halo beneath top rivets
      albedoCtx.save();
      const rustGrad = albedoCtx.createRadialGradient(rx, ry + 3, 2, rx, ry + 10, rad * 2.4);
      rustGrad.addColorStop(0, 'rgba(130, 48, 18, 0.52)');
      rustGrad.addColorStop(1, 'rgba(130, 48, 18, 0)');
      albedoCtx.fillStyle = rustGrad;
      albedoCtx.beginPath();
      albedoCtx.arc(rx, ry + 8, rad * 2.4, 0, Math.PI * 2);
      albedoCtx.fill();

      // Domed hammered iron rivet head
      const rvGrad = albedoCtx.createRadialGradient(rx - 2, ry - 2, 1, rx, ry, rad);
      rvGrad.addColorStop(0, '#72777e');
      rvGrad.addColorStop(0.55, '#3b3e44');
      rvGrad.addColorStop(0.88, '#17191c');
      rvGrad.addColorStop(1, '#09090a');
      albedoCtx.fillStyle = rvGrad;
      albedoCtx.beginPath();
      albedoCtx.arc(rx, ry, rad, 0, Math.PI * 2);
      albedoCtx.fill();
      albedoCtx.restore();

      // Raised hemispherical height for rivet
      const hGrad = hCtx.createRadialGradient(rx, ry, 0, rx, ry, rad + 1);
      hGrad.addColorStop(0, 'rgb(245, 245, 245)');
      hGrad.addColorStop(0.75, 'rgb(196, 196, 196)');
      hGrad.addColorStop(0.92, 'rgb(74, 74, 74)');
      hGrad.addColorStop(1, 'rgb(128, 128, 128)');
      hCtx.fillStyle = hGrad;
      hCtx.beginPath();
      hCtx.arc(rx, ry, rad + 1, 0, Math.PI * 2);
      hCtx.fill();

      // Burnished metallic gloss on rivet crown
      const rGrad = rCtx.createRadialGradient(rx - 1, ry - 1, 0, rx, ry, rad);
      rGrad.addColorStop(0, 'rgb(74, 74, 74)');
      rGrad.addColorStop(1, 'rgb(148, 148, 148)');
      rCtx.fillStyle = rGrad;
      rCtx.beginPath();
      rCtx.arc(rx, ry, rad, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  // Deep char gouges across the oak boards
  for (let i = 0; i < 36; i++) {
    const x0 = rng() * size;
    const y0 = size * (0.12 + rng() * 0.76);
    const len = 24 + rng() * 88;
    const drawGouge = (ctx) => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + len, y0 + (rng() - 0.5) * 3);
      ctx.stroke();
    };
    albedoCtx.lineWidth = 1.4 + rng() * 1.4;
    albedoCtx.strokeStyle = 'rgba(8, 5, 3, 0.65)';
    drawWrapped(albedoCtx, size, drawGouge);
    hCtx.lineWidth = 2.0;
    hCtx.strokeStyle = 'rgba(32, 32, 32, 0.7)';
    drawWrapped(hCtx, size, drawGouge);
  }

  mergeHeightCanvasDelta(heightField, heightDetail, 0.52);
  const normalCanvas = heightFieldToNormalCanvas(heightField, size, size, 3.0, true);

  const result = {
    map: canvasToTexture(albedoCanvas, { srgb: true, repeat: true, anisotropy: 8 }),
    normalMap: canvasToTexture(normalCanvas, { srgb: false, repeat: true, anisotropy: 8 }),
    roughnessMap: canvasToTexture(roughCanvas, { srgb: false, repeat: true, anisotropy: 8 }),
  };
  pbrCache.set('shopCabinet', result);
  return result;
}

// ============================================================================
// 4. 3D BONE DICE SIX-FACE PBR MATERIAL SET (256x256 x 6, RED-4 RULE)
// ============================================================================

const DICE_PIP_LAYOUTS = {
  1: { radius: 0.132, depth: 0.92, pips: [[0.5, 0.5]] },
  2: { radius: 0.094, depth: 0.80, pips: [[0.27, 0.27], [0.73, 0.73]] },
  3: { radius: 0.090, depth: 0.78, pips: [[0.25, 0.25], [0.5, 0.5], [0.75, 0.75]] },
  4: { radius: 0.098, depth: 0.86, pips: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]] },
  5: { radius: 0.088, depth: 0.78, pips: [[0.25, 0.25], [0.75, 0.25], [0.5, 0.5], [0.25, 0.75], [0.75, 0.75]] },
  6: {
    radius: 0.085,
    depth: 0.76,
    pips: [
      [0.28, 0.23], [0.72, 0.23],
      [0.28, 0.50], [0.72, 0.50],
      [0.28, 0.77], [0.72, 0.77],
    ],
  },
};

let diceFaceCache = null;

/**
 * Generates 6 PBR material texture triplets (256x256 each) for a carved antique bone die.
 * Enforces the "Red Four" visual rule: value === 4 pips are dried blood crimson (#9d1915 ~ #c4281f),
 * while 1/2/3/5/6 pips are deep charcoal ink (#15110e), all with true hemispherical recessed normals.
 *
 * @returns {Array<{value: number, map: THREE.CanvasTexture, normalMap: THREE.CanvasTexture, roughnessMap: THREE.CanvasTexture}>}
 */
export function createDiceFaceMaterialSet() {
  if (diceFaceCache) return diceFaceCache;

  const size = 256;
  const results = [];

  for (let value = 1; value <= 6; value++) {
    const layout = DICE_PIP_LAYOUTS[value];
    const isRedFour = value === 4;
    const seedBase = 5000 + value * 733;

    const albedoCanvas = makeCanvas(size, size);
    const albedoCtx = albedoCanvas.getContext('2d');
    const albedoImg = albedoCtx.createImageData(size, size);
    const aDst = albedoImg.data;

    const heightField = new Float32Array(size * size);
    const roughField = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = y * size + x;
        const p = idx * 4;

        // Aged ivory bone base (#ded3b8) with organic marbling & micro pores
        const boneNoise = fbm2D(u, v, 4, 4, 4, seedBase + 11);
        const microBone = fbm2D(u, v, 18, 18, 3, seedBase + 29);
        const striation = fbm2D(u, v, 3, 24, 3, seedBase + 47);

        // Edge grime & weathered dark amber vignette near face borders
        const edgeX = Math.abs(u - 0.5) * 2;
        const edgeY = Math.abs(v - 0.5) * 2;
        const boxEdge = Math.max(edgeX, edgeY);
        const cornerDist = Math.hypot(edgeX, edgeY);
        const grimeNoise = fbm2D(u, v, 6, 6, 3, seedBase + 61);
        const edgeGrime = smoothstep(0.68, 1.0, boxEdge + (grimeNoise - 0.5) * 0.14) * 0.72
          + smoothstep(0.95, 1.38, cornerDist) * 0.38;

        // Subtle rounded face edge drop-off in heightfield
        const edgeBevel = smoothstep(0.84, 1.0, boxEdge) * 0.16;

        // Base aged ivory color (#ded3b8 = 222, 211, 184)
        let r = lerp(206, 229, boneNoise * 0.65 + striation * 0.25 + microBone * 0.10);
        let g = lerp(192, 217, boneNoise * 0.65 + striation * 0.25 + microBone * 0.10);
        let b = lerp(161, 189, boneNoise * 0.62 + striation * 0.26 + microBone * 0.12);

        // Apply weathered edge dirt & antique patina
        const gAmt = clamp(edgeGrime, 0, 1);
        r = lerp(r, 118, gAmt * 0.62);
        g = lerp(g, 97, gAmt * 0.65);
        b = lerp(b, 69, gAmt * 0.70);

        let hVal = 0.65 + (boneNoise - 0.5) * 0.05 + (microBone - 0.5) * 0.03 - edgeBevel;
        let rough = lerp(0.34, 0.48, 1 - boneNoise) + gAmt * 0.22;

        // Evaluate closest hemispherical recessed pip
        let minNormDist = 999;
        for (let k = 0; k < layout.pips.length; k++) {
          const dx = u - layout.pips[k][0];
          const dy = v - layout.pips[k][1];
          const d = Math.hypot(dx, dy) / layout.radius;
          if (d < minNormDist) minNormDist = d;
        }

        if (minNormDist < 1.24) {
          // Subtle rim stain / blood halo right around the carved lip
          const rimHalo = (1 - smoothstep(0.96, 1.22, minNormDist)) * (0.65 + 0.35 * microBone);
          if (isRedFour) {
            // Subtle coagulated dark blood seepage ring into bone pores
            r = lerp(r, 128, rimHalo * 0.48);
            g = lerp(g, 38, rimHalo * 0.56);
            b = lerp(b, 30, rimHalo * 0.58);
          } else {
            // Subtle soot/grime ring around carved ink pip
            r = lerp(r, 134, rimHalo * 0.34);
            g = lerp(g, 118, rimHalo * 0.36);
            b = lerp(b, 94, rimHalo * 0.38);
          }
        }

        if (minNormDist < 1.04) {
          // Smooth lip bevel into true hemispherical scoop
          const clampedD = clamp(minNormDist, 0, 1);
          const hemi = Math.sqrt(Math.max(0, 1 - clampedD * clampedD));
          const lipSmooth = 1 - smoothstep(0.92, 1.04, minNormDist);
          hVal -= hemi * layout.depth * 0.62 * lipSmooth;

          // Subtle micro-bevel ring for crisp rim specular catchlight
          const paintMask = 1 - smoothstep(0.88, 1.01, minNormDist);
          if (isRedFour) {
            // Dried blood crimson (#9d1915 core -> #c4281f wall -> dark rim #6b110d)
            const wallGlow = smoothstep(0.25, 0.85, clampedD) * (1 - smoothstep(0.85, 1.0, clampedD));
            const pr = lerp(150, 196, wallGlow * 0.72 + microBone * 0.28) * (0.78 + 0.22 * hemi);
            const pg = lerp(22, 42, wallGlow * 0.65 + microBone * 0.35) * (0.72 + 0.28 * hemi);
            const pb = lerp(18, 32, wallGlow * 0.60 + microBone * 0.40) * (0.72 + 0.28 * hemi);
            r = lerp(r, pr, paintMask);
            g = lerp(g, pg, paintMask);
            b = lerp(b, pb, paintMask);
            // Slightly sinister dried-blood lacquer contrast vs satin bone
            const pipRough = lerp(0.56, 0.76, clampedD);
            rough = lerp(rough, pipRough, paintMask);
          } else {
            // Deep charcoal ink (#15110e core -> #2c241d rim)
            const inkShade = lerp(21, 44, clampedD * 0.7 + microBone * 0.3);
            r = lerp(r, inkShade, paintMask);
            g = lerp(g, inkShade * 0.84, paintMask);
            b = lerp(b, inkShade * 0.72, paintMask);
            // Matte charcoal ink interior creates crisp specular contrast
            rough = lerp(rough, lerp(0.86, 0.94, 1 - clampedD), paintMask);
          }
        }

        aDst[p] = clamp(Math.round(r), 0, 255);
        aDst[p + 1] = clamp(Math.round(g), 0, 255);
        aDst[p + 2] = clamp(Math.round(b), 0, 255);
        aDst[p + 3] = 255;

        heightField[idx] = hVal;
        roughField[idx] = clamp(rough, 0.30, 0.95);
      }
    }
    albedoCtx.putImageData(albedoImg, 0, 0);

    // Subtle carved ring around the big 1-pip + random bone scratches & hairline cracks
    const heightDetail = makeCanvas(size, size);
    const hCtx = heightDetail.getContext('2d');
    hCtx.fillStyle = 'rgb(128,128,128)';
    hCtx.fillRect(0, 0, size, size);

    const roughCanvas = buildGrayscaleCanvasFromFloat(roughField, size, size);
    const rCtx = roughCanvas.getContext('2d');
    const rng = mulberry32(seedBase + 999);

    if (value === 1) {
      // Faint antique ornamental ring etched around the solitary 1-pip
      albedoCtx.save();
      albedoCtx.strokeStyle = 'rgba(84, 66, 44, 0.32)';
      albedoCtx.lineWidth = 1.4;
      albedoCtx.beginPath();
      albedoCtx.arc(size * 0.5, size * 0.5, size * 0.165, 0, Math.PI * 2);
      albedoCtx.stroke();
      albedoCtx.restore();

      hCtx.save();
      hCtx.strokeStyle = 'rgba(72, 72, 72, 0.55)';
      hCtx.lineWidth = 1.6;
      hCtx.beginPath();
      hCtx.arc(size * 0.5, size * 0.5, size * 0.165, 0, Math.PI * 2);
      hCtx.stroke();
      hCtx.restore();
    }

    // Fine tumbling scratches & micro-chips across the ivory face
    for (let s = 0; s < 16; s++) {
      const sx = 12 + rng() * (size - 24);
      const sy = 12 + rng() * (size - 24);
      const ang = rng() * Math.PI * 2;
      const len = 8 + rng() * 34;
      const ex = sx + Math.cos(ang) * len;
      const ey = sy + Math.sin(ang) * len;
      const mx = (sx + ex) * 0.5 + (rng() - 0.5) * 5;
      const my = (sy + ey) * 0.5 + (rng() - 0.5) * 5;

      const drawScratch = (ctx) => {
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(mx, my, ex, ey);
        ctx.stroke();
      };

      albedoCtx.lineWidth = 0.65 + rng() * 0.7;
      albedoCtx.strokeStyle = `rgba(92, 74, 48, ${0.16 + rng() * 0.24})`;
      drawScratch(albedoCtx);

      hCtx.lineWidth = 0.9;
      hCtx.strokeStyle = `rgba(62, 62, 62, ${0.32 + rng() * 0.35})`;
      drawScratch(hCtx);

      rCtx.lineWidth = 1.2;
      rCtx.strokeStyle = 'rgba(180, 180, 180, 0.4)';
      drawScratch(rCtx);
    }

    // 1~2 subtle hairline bone cracks near an edge
    const crackCount = 1 + (value % 2);
    for (let c = 0; c < crackCount; c++) {
      const edgeSide = Math.floor(rng() * 4);
      let cx = edgeSide === 0 ? 0 : edgeSide === 1 ? size : rng() * size;
      let cy = edgeSide === 2 ? 0 : edgeSide === 3 ? size : rng() * size;
      let ang = Math.atan2(size * 0.5 - cy, size * 0.5 - cx) + (rng() - 0.5) * 0.7;
      const pts = [[cx, cy]];
      const steps = 6 + Math.floor(rng() * 6);
      for (let k = 0; k < steps; k++) {
        ang += (rng() - 0.5) * 0.55;
        cx += Math.cos(ang) * (4 + rng() * 6);
        cy += Math.sin(ang) * (4 + rng() * 6);
        pts.push([cx, cy]);
      }
      const traceCrack = (ctx) => {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
        ctx.stroke();
      };
      albedoCtx.lineWidth = 1.0;
      albedoCtx.strokeStyle = 'rgba(66, 48, 30, 0.52)';
      traceCrack(albedoCtx);
      hCtx.lineWidth = 1.2;
      hCtx.strokeStyle = 'rgba(34, 34, 34, 0.75)';
      traceCrack(hCtx);
    }

    mergeHeightCanvasDelta(heightField, heightDetail, 0.26);
    const normalCanvas = heightFieldToNormalCanvas(heightField, size, size, 3.8, false);

    results.push({
      value,
      map: canvasToTexture(albedoCanvas, { srgb: true, repeat: false, anisotropy: 8 }),
      normalMap: canvasToTexture(normalCanvas, { srgb: false, repeat: false, anisotropy: 8 }),
      roughnessMap: canvasToTexture(roughCanvas, { srgb: false, repeat: false, anisotropy: 8 }),
    });
  }

  diceFaceCache = results;
  return results;
}

// ============================================================================
// 5. TAROT CARD WOODCUT ETCHING ENGINE (512x768)
// ============================================================================

const TAROT_W = 512;
const TAROT_H = 768;

const tarotSourceCache = new Map();
const tarotTextureCache = new Map();
const tarotDataURLCache = new Map();

function normalizeCardState(state) {
  if (state === 'selected' || state === 'active' || state === 'picked') return 'selected';
  if (state === 'hover' || state === 'hovered') return 'hover';
  return 'idle';
}

function getTarotCacheKey(cardOrNull, state) {
  const normState = normalizeCardState(state);
  if (!cardOrNull || cardOrNull === 'back' || cardOrNull.isBack === true) {
    return `back_${normState}`;
  }
  const idPart = cardOrNull.id || cardOrNull.motif || 'card';
  const motifPart = cardOrNull.motif || 'default';
  const kindPart = cardOrNull.kind === 'debuff' ? 'debuff' : 'buff';
  return `${idPart}:${motifPart}:${kindPart}_${normState}`;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawDiamond(ctx, cx, cy, rx, ry, fill, stroke = null, lw = 1) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function drawFourPointStar(ctx, cx, cy, outerR, innerR, fill, stroke = null) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4 - Math.PI / 2;
    const rad = i % 2 === 0 ? outerR : innerR;
    const x = cx + Math.cos(ang) * rad;
    const y = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

function drawCardStockPaperTexture(ctx, w, h, palette, seed) {
  const rng = mulberry32(seed);

  // Deep radial parchment-ink base
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.46, 30, w * 0.5, h * 0.5, h * 0.66);
  bg.addColorStop(0, palette.bgCenter);
  bg.addColorStop(0.55, palette.bgMid);
  bg.addColorStop(1, palette.bgEdge);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Organic antique ink-wash mottling
  for (let i = 0; i < 28; i++) {
    const mx = rng() * w;
    const my = rng() * h;
    const mr = 45 + rng() * 140;
    const mg = ctx.createRadialGradient(mx, my, 4, mx, my, mr);
    const bright = rng() < 0.45;
    mg.addColorStop(0, bright ? palette.mottleLight : palette.mottleDark);
    mg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine copperplate engraving crosshatch grain around vignette edges
  ctx.save();
  ctx.strokeStyle = palette.hatchColor;
  ctx.lineWidth = 0.7;
  for (let i = -h; i < w + h; i += 14) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h * 0.42, h);
    ctx.stroke();
  }
  ctx.restore();

  // Distressed cardstock paper specks & fibers
  ctx.save();
  for (let i = 0; i < 420; i++) {
    const px = rng() * w;
    const py = rng() * h;
    const r = 0.5 + rng() * 1.4;
    ctx.fillStyle = rng() < 0.5
      ? `rgba(218, 194, 146, ${0.025 + rng() * 0.045})`
      : `rgba(0, 0, 0, ${0.08 + rng() * 0.14})`;
    ctx.fillRect(px, py, r, r);
  }
  ctx.restore();

  // Heavy vignette framing
  const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.25, w * 0.5, h * 0.5, h * 0.62);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(0.75, 'rgba(0,0,0,0.34)');
  vig.addColorStop(1, 'rgba(0,0,0,0.78)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
}

function drawBronzeTarotFrame(ctx, w, h, options) {
  const {
    bronzeMain = '#b79253',
    bronzeBright = '#e3c382',
    bronzeDark = '#5c431f',
    accentGlow = '#f4c96b',
    state = 'idle',
    seed = 101,
  } = options;
  const rng = mulberry32(seed);
  const isHover = state === 'hover';
  const isSelected = state === 'selected';

  ctx.save();

  // State outer rim aura (hover / selected)
  if (isHover || isSelected) {
    const intensity = isSelected ? 1.0 : 0.72;
    ctx.save();
    ctx.shadowColor = accentGlow;
    ctx.shadowBlur = isSelected ? 34 : 22;
    ctx.strokeStyle = accentGlow;
    ctx.lineWidth = isSelected ? 6.5 : 4.2;
    ctx.globalAlpha = 0.85 * intensity;
    drawRoundedRectPath(ctx, 14, 14, w - 28, h - 28, 16);
    ctx.stroke();

    // Inner ambient backlight along frame
    ctx.shadowBlur = isSelected ? 18 : 10;
    ctx.lineWidth = isSelected ? 2.4 : 1.6;
    ctx.globalAlpha = 0.52 * intensity;
    drawRoundedRectPath(ctx, 28, 28, w - 56, h - 56, 10);
    ctx.stroke();
    ctx.restore();
  }

  // Outer antique bronze border (double-layered copperplate bevel)
  const borderGrad = ctx.createLinearGradient(0, 0, w, h);
  borderGrad.addColorStop(0, bronzeBright);
  borderGrad.addColorStop(0.28, bronzeMain);
  borderGrad.addColorStop(0.5, bronzeDark);
  borderGrad.addColorStop(0.76, bronzeMain);
  borderGrad.addColorStop(1, bronzeBright);

  ctx.strokeStyle = borderGrad;
  ctx.lineWidth = 3.2;
  drawRoundedRectPath(ctx, 18, 18, w - 36, h - 36, 14);
  ctx.stroke();

  // Fine dark engraved gap + secondary inner frame
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.lineWidth = 1.6;
  drawRoundedRectPath(ctx, 23, 23, w - 46, h - 46, 11);
  ctx.stroke();

  ctx.strokeStyle = isSelected ? accentGlow : bronzeMain;
  ctx.globalAlpha = isSelected ? 0.92 : 0.78;
  ctx.lineWidth = 1.4;
  drawRoundedRectPath(ctx, 29, 29, w - 58, h - 58, 8);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Delicate etched corner bracket cutouts & diamond pip clusters (restrained, zero text!)
  const corners = [
    [46, 46, 1, 1],
    [w - 46, 46, -1, 1],
    [46, h - 46, 1, -1],
    [w - 46, h - 46, -1, -1],
  ];

  for (const [cx, cy, sx, sy] of corners) {
    ctx.save();
    // Subtle corner L-filigree
    ctx.strokeStyle = bronzeMain;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(cx - sx * 16, cy + sy * 28);
    ctx.lineTo(cx - sx * 16, cy - sy * 16);
    ctx.lineTo(cx + sx * 28, cy - sy * 16);
    ctx.stroke();

    // Main corner diamond + two flanking micro-diamonds
    const coreColor = (isHover || isSelected) ? accentGlow : bronzeBright;
    if (isHover || isSelected) {
      ctx.shadowColor = accentGlow;
      ctx.shadowBlur = isSelected ? 14 : 8;
    }
    drawDiamond(ctx, cx + sx * 4, cy + sy * 4, 7.5, 10.5, coreColor, bronzeDark, 1.1);
    drawDiamond(ctx, cx + sx * 18, cy + sy * 4, 3.6, 5.2, bronzeMain, null);
    drawDiamond(ctx, cx + sx * 4, cy + sy * 18, 5.2, 3.6, bronzeMain, null);
    ctx.restore();
  }

  // Top & bottom midpoint diamond ornaments on frame rail
  for (const my of [23.5, h - 23.5]) {
    drawDiamond(ctx, w * 0.5, my, 9, 5.5, isSelected ? accentGlow : bronzeBright, bronzeDark, 1);
    drawDiamond(ctx, w * 0.5 - 20, my, 4, 2.8, bronzeMain, null);
    drawDiamond(ctx, w * 0.5 + 20, my, 4, 2.8, bronzeMain, null);
  }
  // Left & right midpoint tiny ticks
  for (const mx of [23.5, w - 23.5]) {
    drawDiamond(ctx, mx, h * 0.5, 5, 9, isSelected ? accentGlow : bronzeBright, bronzeDark, 1);
  }

  // Subtle distressed wear breaks on the bronze linework
  ctx.fillStyle = 'rgba(8, 7, 6, 0.35)';
  for (let i = 0; i < 30; i++) {
    const side = i % 4;
    const px = side < 2 ? 16 + rng() * (w - 32) : side === 2 ? 16 : w - 24;
    const py = side >= 2 ? 16 + rng() * (h - 32) : side === 0 ? 16 : h - 24;
    ctx.fillRect(px, py, 2 + rng() * 5, 2 + rng() * 5);
  }

  // Floating magical dust / ember particles for hover & selected states
  if (isHover || isSelected) {
    const count = isSelected ? 52 : 28;
    ctx.save();
    for (let i = 0; i < count; i++) {
      // Concentrate sparks near border and around central sigil
      const nearEdge = rng() < 0.65;
      let px, py;
      if (nearEdge) {
        const edge = Math.floor(rng() * 4);
        const inset = 12 + rng() * 44;
        if (edge === 0) { px = rng() * w; py = inset; }
        else if (edge === 1) { px = rng() * w; py = h - inset; }
        else if (edge === 2) { px = inset; py = rng() * h; }
        else { px = w - inset; py = rng() * h; }
      } else {
        const ang = rng() * Math.PI * 2;
        const rad = 110 + rng() * 145;
        px = w * 0.5 + Math.cos(ang) * rad;
        py = h * 0.5 + Math.sin(ang) * rad * 1.15;
      }
      const pr = 1.1 + rng() * (isSelected ? 3.2 : 2.2);
      ctx.shadowColor = accentGlow;
      ctx.shadowBlur = pr * 4;
      ctx.fillStyle = rng() < 0.38 ? '#ffffff' : accentGlow;
      ctx.globalAlpha = 0.32 + rng() * 0.65;
      if (rng() < 0.25) {
        drawFourPointStar(ctx, px, py, pr * 2.2, pr * 0.55, ctx.fillStyle);
      } else {
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// 5A. TAROT CARD BACK — GUILLOCHÉ SPIROGRAPH & MIRRORED EERIE EYES (👀)
// ============================================================================

function drawEerieEyePairShrine(ctx, cx, cy, mirrorY, state) {
  ctx.save();
  ctx.translate(cx, cy);
  if (mirrorY) ctx.scale(1, -1);

  const isGlowing = state === 'hover' || state === 'selected';
  const rOuter = 54;

  // Radial bronze engraved sunburst behind circular shrine
  ctx.save();
  ctx.strokeStyle = isGlowing ? 'rgba(244, 201, 107, 0.55)' : 'rgba(183, 146, 83, 0.36)';
  ctx.lineWidth = 1.1;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const r0 = rOuter + 4;
    const r1 = rOuter + (i % 3 === 0 ? 15 : 8);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();

  // Deep obsidian medallion interior
  const medGrad = ctx.createRadialGradient(0, -6, 4, 0, 0, rOuter);
  medGrad.addColorStop(0, '#171514');
  medGrad.addColorStop(0.65, '#090808');
  medGrad.addColorStop(1, '#040303');
  ctx.fillStyle = medGrad;
  ctx.beginPath();
  ctx.arc(0, 0, rOuter, 0, Math.PI * 2);
  ctx.fill();

  // Double etched bronze circular bezel
  ctx.strokeStyle = isGlowing ? '#f0cf82' : '#b79253';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(0, 0, rOuter, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(218, 178, 104, 0.55)';
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.arc(0, 0, rOuter - 6, 0, Math.PI * 2);
  ctx.stroke();

  // Pair of eerie pale-white emoji-inspired peeking eyes (👀)
  const eyeOffsets = [-17.5, 17.5];
  for (const ex of eyeOffsets) {
    ctx.save();
    ctx.translate(ex, 0);

    // Subtle spectral white/ivory aura around each eyeball
    ctx.shadowColor = isGlowing ? 'rgba(255, 245, 214, 0.92)' : 'rgba(232, 238, 245, 0.65)';
    ctx.shadowBlur = isGlowing ? 16 : 10;

    // Oval sclera (classic 👀 tall oval silhouette)
    const scleraGrad = ctx.createRadialGradient(-2, -4, 2, 0, 0, 22);
    scleraGrad.addColorStop(0, '#ffffff');
    scleraGrad.addColorStop(0.68, '#ebe7dd');
    scleraGrad.addColorStop(1, '#9c9586');
    ctx.fillStyle = scleraGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, 14.5, 20.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle dark eyelid crease ring
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#2d241b';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Side-glancing dark obsidian iris/pupil (eerie side-eye like 👀!)
    const pupilX = -4.2;
    const pupilY = 1.5;
    ctx.fillStyle = '#0c0b0d';
    ctx.beginPath();
    ctx.ellipse(pupilX, pupilY, 6.8, 9.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Faint bronze-amber inner iris ring for eerie tabletop depth
    ctx.strokeStyle = isGlowing ? 'rgba(244, 201, 107, 0.55)' : 'rgba(164, 134, 86, 0.35)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(pupilX, pupilY, 5.2, 7.2, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Crisp eerie white catchlight glint
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(pupilX + 2.2, pupilY - 3.2, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(pupilX - 1.8, pupilY + 3.0, 1.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  ctx.restore();
}

function renderCardBack(ctx, w, h, state) {
  const isHover = state === 'hover';
  const isSelected = state === 'selected';

  drawCardStockPaperTexture(
    ctx,
    w,
    h,
    {
      bgCenter: '#1b1713',
      bgMid: '#100e0c',
      bgEdge: '#060505',
      mottleLight: 'rgba(138, 108, 62, 0.08)',
      mottleDark: 'rgba(0, 0, 0, 0.32)',
      hatchColor: 'rgba(182, 146, 84, 0.045)',
    },
    303
  );

  const cx = w * 0.5;
  const cy = h * 0.5;

  // Delicate vertical & horizontal sacred geometry axes
  ctx.save();
  ctx.strokeStyle = 'rgba(186, 148, 84, 0.24)';
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.moveTo(cx, 54);
  ctx.lineTo(cx, h - 54);
  ctx.moveTo(56, cy);
  ctx.lineTo(w - 56, cy);
  ctx.stroke();

  // Tall Gothic pointed arch filigree framing the back composition
  ctx.strokeStyle = 'rgba(196, 158, 92, 0.35)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 184, 306, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.ellipse(cx, cy, 192, 314, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Symmetrical Bronze-Gold Guilloché / Spirograph Rose Lattice
  ctx.save();
  ctx.translate(cx, cy);
  if (isHover || isSelected) {
    ctx.shadowColor = '#f4c96b';
    ctx.shadowBlur = isSelected ? 16 : 9;
  }

  // Layer 1: Outer elliptical guilloché wave ribbons
  const drawGuilloche = (R, r, d, loops, scaleY, strokeStyle, lw) => {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lw;
    ctx.beginPath();
    const steps = 720;
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * Math.PI * 2 * loops;
      const x = (R - r) * Math.cos(t) + d * Math.cos(((R - r) / r) * t);
      const y = ((R - r) * Math.sin(t) - d * Math.sin(((R - r) / r) * t)) * scaleY;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };

  drawGuilloche(132, 11, 34, 1, 1.28, 'rgba(182, 140, 72, 0.44)', 1.15);
  drawGuilloche(128, 16, 42, 1, 1.22, 'rgba(222, 182, 104, 0.52)', 1.05);
  drawGuilloche(112, 7, 26, 1, 1.04, 'rgba(240, 204, 126, 0.58)', 0.95);

  // Layer 2: Interlocking 12-petal rose curve spirograph core
  for (let pass = 0; pass < 3; pass++) {
    ctx.strokeStyle = pass === 1
      ? (isSelected ? 'rgba(255, 228, 152, 0.85)' : 'rgba(222, 184, 108, 0.72)')
      : 'rgba(164, 124, 62, 0.45)';
    ctx.lineWidth = pass === 1 ? 1.35 : 0.95;
    ctx.beginPath();
    const aRad = 122 - pass * 14;
    const bRad = 44 + pass * 10;
    const rot = pass * (Math.PI / 12);
    const segs = 480;
    for (let i = 0; i <= segs; i++) {
      const th = (i / segs) * Math.PI * 2;
      const rad = aRad * 0.55 + bRad * Math.cos(6 * (th + rot));
      const x = Math.cos(th) * rad;
      const y = Math.sin(th) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }

  // Layer 3: Concentric astrolabe rings & central starburst compass
  ctx.strokeStyle = '#cfa75e';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(0, 0, 56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(232, 196, 124, 0.55)';
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.arc(0, 0, 48, 0, Math.PI * 2);
  ctx.stroke();

  // Radial engraved filigree ticks inside central medallion
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 30, Math.sin(a) * 30);
    ctx.lineTo(Math.cos(a) * (i % 2 === 0 ? 48 : 41), Math.sin(a) * (i % 2 === 0 ? 48 : 41));
    ctx.stroke();
  }

  // Central bronze compass rosette
  drawFourPointStar(ctx, 0, 0, 32, 9, isSelected ? '#ffe092' : '#d6b066', '#4a3416');
  ctx.save();
  ctx.rotate(Math.PI / 4);
  drawFourPointStar(ctx, 0, 0, 22, 6, '#9c783c', '#3c2910');
  ctx.restore();
  drawDiamond(ctx, 0, 0, 7, 7, '#14110e', '#f0cf82', 1.4);

  ctx.restore();

  // Top & bottom mirrored eerie peeking eyes shrines (👀)
  drawEerieEyePairShrine(ctx, cx, 168, false, state);
  drawEerieEyePairShrine(ctx, cx, h - 168, true, state);

  // Subtle ornamental side crescent clasps
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(cx + side * 166, cy);
    drawDiamond(ctx, 0, 0, 8, 15, '#c9a35d', '#493314', 1.2);
    drawDiamond(ctx, 0, -24, 3.5, 6, '#8f6e39', null);
    drawDiamond(ctx, 0, 24, 3.5, 6, '#8f6e39', null);
    ctx.restore();
  }

  drawBronzeTarotFrame(ctx, w, h, {
    bronzeMain: '#be9854',
    bronzeBright: '#edd08d',
    bronzeDark: '#5b411c',
    accentGlow: '#f6cb6d',
    state,
    seed: 551,
  });
}

// ============================================================================
// 5B. WOODCUT ILLUSTRATION PRIMITIVES FOR THE 18 TAROT MOTIFS
// ============================================================================

function drawEtchedIsoDie(ctx, cx, cy, size, opts = {}) {
  const {
    topVal = 4,
    leftVal = 5,
    rightVal = 6,
    tint = '#e4d8bd',
    shadeLeft = '#b2a183',
    shadeRight = '#7b6b52',
    outline = '#19140f',
    glowColor = null,
    tilt = 0,
    cracked = false,
    crackGlow = '#ff3b2c',
  } = opts;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);

  if (glowColor) {
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 24;
  }

  const dx = size * 0.866;
  const dy = size * 0.5;

  // Isometric cube vertices
  const top = [0, -size];
  const right = [dx, -dy];
  const center = [0, 0];
  const left = [-dx, -dy];
  const botLeft = [-dx, dy];
  const bot = [0, size];
  const botRight = [dx, dy];

  const fillFace = (pts, color) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    ctx.stroke();
  };

  fillFace([top, right, center, left], tint);
  fillFace([left, center, bot, botLeft], shadeLeft);
  fillFace([center, right, botRight, bot], shadeRight);

  // Subtle engraving hatch strokes on darker faces
  ctx.save();
  ctx.strokeStyle = 'rgba(20, 14, 9, 0.22)';
  ctx.lineWidth = 1.0;
  for (let i = 1; i <= 5; i++) {
    const t = i / 6;
    ctx.beginPath();
    ctx.moveTo(lerp(center[0], bot[0], t), lerp(center[1], bot[1], t));
    ctx.lineTo(lerp(right[0], botRight[0], t), lerp(right[1], botRight[1], t));
    ctx.stroke();
  }
  ctx.restore();

  // Helper to project UV (0..1, 0..1) onto a parallelogram face (origin, uVec, vVec)
  const drawFacePips = (val, o, uVec, vVec) => {
    const layout = DICE_PIP_LAYOUTS[val] || DICE_PIP_LAYOUTS[1];
    const isRed = val === 4;
    const pipR = size * (val === 1 ? 0.16 : 0.105);

    for (const [pu, pv] of layout.pips) {
      const px = o[0] + uVec[0] * pu + vVec[0] * pv;
      const py = o[1] + uVec[1] * pu + vVec[1] * pv;

      // Affine-foreshortened ellipse matching face orientation
      ctx.save();
      ctx.translate(px, py);
      const ux = uVec[0] / size;
      const uy = uVec[1] / size;
      const vx = vVec[0] / size;
      const vy = vVec[1] / size;
      ctx.transform(ux, uy, vx, vy, 0, 0);

      ctx.beginPath();
      ctx.arc(0, 0, pipR, 0, Math.PI * 2);
      ctx.fillStyle = isRed ? '#b61e18' : '#18130f';
      ctx.fill();
      ctx.strokeStyle = isRed ? '#540a08' : '#090706';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Tiny inner specular highlight
      ctx.fillStyle = isRed ? 'rgba(255, 130, 110, 0.45)' : 'rgba(220, 200, 165, 0.22)';
      ctx.beginPath();
      ctx.arc(pipR * 0.28, pipR * 0.28, pipR * 0.26, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  drawFacePips(topVal, top, [dx, dy], [-dx, dy]);
  drawFacePips(leftVal, left, [dx, dy], [0, size]);
  drawFacePips(rightVal, center, [dx, -dy], [0, size]);

  // Highlight bone bevel ridges
  ctx.strokeStyle = 'rgba(255, 246, 224, 0.42)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(left[0], left[1]);
  ctx.lineTo(center[0], center[1]);
  ctx.lineTo(right[0], right[1]);
  ctx.moveTo(center[0], center[1]);
  ctx.lineTo(bot[0], bot[1]);
  ctx.stroke();

  if (cracked) {
    ctx.save();
    ctx.shadowColor = crackGlow;
    ctx.shadowBlur = 12;
    ctx.strokeStyle = crackGlow;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(top[0] + 6, top[1] + 10);
    ctx.lineTo(-4, -size * 0.45);
    ctx.lineTo(10, -size * 0.14);
    ctx.lineTo(-2, size * 0.22);
    ctx.lineTo(8, size * 0.65);
    ctx.stroke();

    ctx.strokeStyle = '#1b0505';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function drawTarotArrow(ctx, x, y, len, dirUp, color, glowColor) {
  ctx.save();
  ctx.translate(x, y);
  const s = dirUp ? -1 : 1;
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 12;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';

  // Shaft
  ctx.beginPath();
  ctx.moveTo(0, -s * len * 0.5);
  ctx.lineTo(0, s * len * 0.5);
  ctx.stroke();

  // Sharp gothic arrowhead
  const tipY = s * len * 0.5;
  ctx.beginPath();
  ctx.moveTo(0, tipY + s * 10);
  ctx.lineTo(-9, tipY - s * 10);
  ctx.lineTo(0, tipY - s * 4);
  ctx.lineTo(9, tipY - s * 10);
  ctx.closePath();
  ctx.fill();

  // Tail fletching diamond
  drawDiamond(ctx, 0, -s * len * 0.5, 4, 6, color, null);
  ctx.restore();
}

function drawEngravedSkull(ctx, cx, cy, scale = 1, opts = {}) {
  const {
    boneLight = '#e5d9bc',
    boneMid = '#baa886',
    boneDark = '#6b5b43',
    eyeGlow = null,
    grin = true,
    cracked = true,
  } = opts;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  // Cranium dome & cheekbones
  const grad = ctx.createRadialGradient(-16, -28, 8, 0, -10, 74);
  grad.addColorStop(0, boneLight);
  grad.addColorStop(0.55, boneMid);
  grad.addColorStop(1, boneDark);

  ctx.fillStyle = grad;
  ctx.strokeStyle = '#18120c';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(-42, 16);
  ctx.bezierCurveTo(-62, -4, -64, -56, -34, -74);
  ctx.bezierCurveTo(-12, -88, 12, -88, 34, -74);
  ctx.bezierCurveTo(64, -56, 62, -4, 42, 16);
  // Cheekbone tuck into maxilla/jaw
  ctx.lineTo(34, 34);
  ctx.quadraticCurveTo(28, 56, 18, 60);
  ctx.lineTo(-18, 60);
  ctx.quadraticCurveTo(-28, 56, -34, 34);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Woodcut crosshatch shadow under temples & cheeks
  ctx.save();
  ctx.strokeStyle = 'rgba(26, 18, 12, 0.28)';
  ctx.lineWidth = 1.1;
  for (let i = -32; i <= 32; i += 8) {
    ctx.beginPath();
    ctx.moveTo(-48, i * 0.5 - 24);
    ctx.lineTo(-34, i * 0.5 - 16);
    ctx.moveTo(48, i * 0.5 - 24);
    ctx.lineTo(34, i * 0.5 - 16);
    ctx.stroke();
  }
  ctx.restore();

  // Hollow eye sockets
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side * 22, -12);
    ctx.rotate(side * 0.14);
    ctx.fillStyle = '#0d0908';
    ctx.beginPath();
    ctx.ellipse(0, 0, 15.5, 13.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#332619';
    ctx.lineWidth = 2;
    ctx.stroke();

    if (eyeGlow) {
      ctx.shadowColor = eyeGlow;
      ctx.shadowBlur = 18;
      ctx.fillStyle = eyeGlow;
      ctx.beginPath();
      ctx.arc(0, 1, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Inverted-heart nasal cavity
  ctx.fillStyle = '#110b09';
  ctx.beginPath();
  ctx.moveTo(0, -1);
  ctx.lineTo(-8, 17);
  ctx.quadraticCurveTo(0, 13, 8, 17);
  ctx.closePath();
  ctx.fill();

  // Grinning teeth & jaw slits
  ctx.strokeStyle = '#16100b';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(-26, 36);
  ctx.quadraticCurveTo(0, grin ? 46 : 36, 26, 36);
  ctx.stroke();

  for (let tx = -20; tx <= 20; tx += 8) {
    ctx.beginPath();
    ctx.moveTo(tx, 29);
    ctx.lineTo(tx, 52);
    ctx.stroke();
  }

  // Cranial fracture line
  if (cracked) {
    ctx.strokeStyle = '#2d2015';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(12, -78);
    ctx.lineTo(6, -58);
    ctx.lineTo(15, -46);
    ctx.lineTo(8, -32);
    ctx.stroke();
  }

  ctx.restore();
}

function drawSkeletonHand(ctx, cx, cy, scale = 1, boneTint = '#dfd2b4') {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  const drawBoneSegment = (x0, y0, x1, y1, w) => {
    const ang = Math.atan2(y1 - y0, x1 - x0);
    const len = Math.hypot(x1 - x0, y1 - y0);
    ctx.save();
    ctx.translate(x0, y0);
    ctx.rotate(ang);
    ctx.fillStyle = boneTint;
    ctx.strokeStyle = '#1b140d';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(0, -w * 0.65);
    ctx.quadraticCurveTo(len * 0.5, -w * 0.35, len, -w * 0.6);
    ctx.arc(len, 0, w * 0.6, -Math.PI / 2, Math.PI / 2);
    ctx.quadraticCurveTo(len * 0.5, w * 0.35, 0, w * 0.65);
    ctx.arc(0, 0, w * 0.65, Math.PI / 2, -Math.PI / 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };

  // Wrist radius & ulna
  drawBoneSegment(-12, 118, -16, 56, 10);
  drawBoneSegment(12, 118, 16, 56, 10);

  // Carpal cluster
  ctx.fillStyle = '#c4b391';
  ctx.strokeStyle = '#1b140d';
  ctx.lineWidth = 2;
  for (const [kx, ky, kr] of [[-12, 48, 8], [0, 46, 9], [12, 48, 8], [-6, 36, 8], [8, 36, 8]]) {
    ctx.beginPath();
    ctx.arc(kx, ky, kr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // 5 articulated cradling skeletal fingers
  const fingers = [
    // Thumb (left)
    [[-16, 36], [-48, 14], [-66, -16], [-62, -40]],
    // Index
    [[-14, 28], [-32, -16], [-44, -60], [-36, -96]],
    // Middle
    [[0, 24], [-4, -22], [-6, -70], [0, -108]],
    // Ring
    [[14, 28], [28, -16], [42, -58], [36, -94]],
    // Pinky
    [[22, 34], [48, 4], [64, -28], [58, -56]],
  ];

  for (const pts of fingers) {
    for (let i = 0; i < pts.length - 1; i++) {
      const w = 7.2 - i * 1.4;
      drawBoneSegment(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], w);
    }
  }

  ctx.restore();
}

function drawThornVine(ctx, pts, width, strokeColor, thornColor) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Dark outline
  ctx.strokeStyle = '#140405';
  ctx.lineWidth = width + 3.2;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) * 0.5;
    const my = (pts[i][1] + pts[i + 1][1]) * 0.5;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
  ctx.stroke();

  // Main crimson-bronze vine stem
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = width;
  ctx.stroke();

  // Razor-sharp thorns along curve points
  ctx.fillStyle = thornColor;
  ctx.strokeStyle = '#190505';
  ctx.lineWidth = 1.4;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    const ang = Math.atan2(ny - y, nx - x);
    const side = i % 2 === 0 ? 1 : -1;
    const perp = ang + side * 1.25;
    const tLen = 14 + (i % 3) * 4;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(ang) * 4, y + Math.sin(ang) * 4);
    ctx.lineTo(x + Math.cos(perp) * tLen, y + Math.sin(perp) * tLen);
    ctx.lineTo(x - Math.cos(ang) * 4, y - Math.sin(ang) * 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawChainLink(ctx, cx, cy, angle, rx, ry) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.strokeStyle = '#0e0c0d';
  ctx.lineWidth = 8.5;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#6c6a6d';
  ctx.lineWidth = 4.6;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(220, 212, 200, 0.45)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.ellipse(-1, -1, rx - 1, ry - 1, 0, -Math.PI * 0.8, -Math.PI * 0.15);
  ctx.stroke();
  ctx.restore();
}

// ============================================================================
// 6. ALL 18 DEDICATED TAROT MOTIF RENDERERS (10 BUFF + 8 DEBUFF)
// ============================================================================

function drawTarotBackdropAura(ctx, w, h, kind, state) {
  const cx = w * 0.5;
  const cy = h * 0.5;
  const isBuff = kind === 'buff';
  const boost = state === 'selected' ? 1.35 : state === 'hover' ? 1.15 : 1.0;

  ctx.save();
  // Atmospheric smoke cloud behind emblem
  const smokeGrad = ctx.createRadialGradient(cx, cy, 18, cx, cy, 240);
  if (isBuff) {
    smokeGrad.addColorStop(0, `rgba(110, 240, 134, ${0.26 * boost})`);
    smokeGrad.addColorStop(0.45, `rgba(38, 128, 72, ${0.20 * boost})`);
    smokeGrad.addColorStop(1, 'rgba(8, 22, 14, 0)');
  } else {
    smokeGrad.addColorStop(0, `rgba(255, 76, 58, ${0.26 * boost})`);
    smokeGrad.addColorStop(0.45, `rgba(148, 22, 24, ${0.22 * boost})`);
    smokeGrad.addColorStop(1, 'rgba(24, 5, 6, 0)');
  }
  ctx.fillStyle = smokeGrad;
  ctx.fillRect(30, 30, w - 60, h - 60);

  // Subtle swirling ink/smoke ribbons
  const rng = mulberry32(isBuff ? 8812 : 9914);
  for (let i = 0; i < 8; i++) {
    const sx = cx + (rng() - 0.5) * 180;
    const sy = cy + (rng() - 0.5) * 260;
    const sr = 48 + rng() * 90;
    const g = ctx.createRadialGradient(sx, sy, 4, sx, sy, sr);
    g.addColorStop(0, isBuff ? 'rgba(92, 222, 122, 0.085)' : 'rgba(218, 42, 36, 0.095)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sacred astrolabe circle halo behind centerpiece
  ctx.strokeStyle = isBuff ? 'rgba(164, 218, 146, 0.28)' : 'rgba(216, 114, 96, 0.28)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, 178, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash(isBuff ? [3, 6] : [12, 7]);
  ctx.beginPath();
  ctx.arc(cx, cy, 166, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Radial fine copperplate sun/curse rays
  ctx.strokeStyle = isBuff ? 'rgba(146, 232, 152, 0.14)' : 'rgba(232, 78, 62, 0.15)';
  ctx.lineWidth = 1.1;
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    const r0 = 72;
    const r1 = i % 2 === 0 ? 176 : 142;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Subtle directional arcane chevrons at top & bottom (upward for buff, downward for debuff)
  const chevColor = isBuff ? 'rgba(139, 240, 138, 0.42)' : 'rgba(255, 77, 59, 0.44)';
  ctx.strokeStyle = chevColor;
  ctx.lineWidth = 2.0;
  for (const [cyPos, dir] of isBuff ? [[114, -1], [h - 114, -1]] : [[114, 1], [h - 114, 1]]) {
    for (let k = 0; k < 2; k++) {
      const oy = cyPos + k * 12 * dir;
      ctx.beginPath();
      ctx.moveTo(cx - 24, oy - 8 * dir);
      ctx.lineTo(cx, oy + 6 * dir);
      ctx.lineTo(cx + 24, oy - 8 * dir);
      ctx.stroke();
    }
  }

  ctx.restore();
}

// 新牌采用同一圈黄铜刻度，中央分别刻出与触发条件对应的徽记。
const SEAL_PATHS = {
  bone_pairs: 'M0 98Q-109 102 -123 -14Q-42 -1 0 98Q42 -1 123 -14Q109 102 0 98M0 68Q-82 0 0 -116Q82 0 0 68Z',
  first_light: 'M-116 40H116M-80 40A80 80 0 0 1 80 40M-76 70H76M-35 96H35M0 -64V-126M-66 -42L-104 -93M66 -42L104 -93',
  seven_bond: 'M0 -127L124 28L-96 78L54 -112V112L-124 -28L96 -78L0 127L-96 -78L124 -28L-54 112V-112L96 78L-124 28Z',
  echo_bell: 'M-85 59Q-58 42 -58 -22A58 58 0 0 1 58 -22Q58 42 85 59ZM-24 75Q0 116 24 75M-86 -74Q-138 -21 -95 31M86 -74Q138 -21 95 31',
  lone_star: 'M0 -137L22 -28L105 -68L38 0L105 68L22 28L0 137L-22 28L-105 68L-38 0L-105 -68L-22 -28Z',
  rose_window: 'M0 -125Q95 -40 0 0Q-95 -40 0 -125M0 125Q95 40 0 0Q-95 40 0 125M125 0Q40 95 0 0Q40 -95 125 0M-125 0Q-40 95 0 0Q-40 -95 -125 0',
  dying_wick: 'M-40 80V-18L4 -8L40 -18V80M-78 82H78M-42 106H42M0 -16Q-32 -63 16 -89Q41 -103 25 -126M45 -51L73 -78',
  empty_seat: 'M-86 115L-72 -13L-85 -96L0 -122L85 -96L72 -13L86 115M-78 26H78L64 -18H-64L-78 26M-22 -69H22',
  silent_bell: 'M-85 59Q-58 42 -58 -22A58 58 0 0 1 58 -22Q58 42 85 59ZM-24 75Q0 116 24 75M-101 100L101 -100M-101 -100L101 100',
  red_thorn: 'M-112 106L91 -103L63 -18L132 -30M112 106L-91 -103L-63 -18L-132 -30M0 130L-22 87H22Z',
  twin_shadow: 'M-123 -51Q-52 -125 52 -51Q-52 28 -123 -51ZM123 51Q52 125 -52 51Q52 -28 123 51Z',
  broken_crown: 'M-70 62L-116 -65L-43 -22L0 -105L43 -22L116 -65L70 62ZM-70 88H70M25 -115L-24 6L11 -1L-24 115',
  heavy_toll: 'M-122 23L-68 75H68L122 23ZM0 20V-116L74 -6H0L-74 -6L0 -83M-116 101Q-56 84 0 101T116 101',
  eclipse: 'M-20 -109A112 112 0 1 0 105 41A97 97 0 0 1 -20 -109ZM60 -98V-2M12 -50H108',
  step_ladder: 'M-104 96H104M-88 96V48H-28V0H32V-48H88V96M0 -62V-122M-24 -94L0 -122L24 -94',
  covenant_tally: 'M-82 -104H82V104H-82ZM-50 -52H50M-50 -16H50M-50 20H50M-50 56H20M44 40L64 60M64 40L44 60',
  scarlet_tide: 'M-116 58Q-58 8 0 58T116 58M-104 12Q-52 -36 0 12T104 12M-86 -34Q-43 -78 0 -34T86 -34M0 -116V-72',
  pain_furnace: 'M-84 18H84L62 94H-62ZM-104 18H104M-44 94L-62 118M44 94L62 118M0 8Q-58 -22 -28 -78Q-4 -52 0 -118Q4 -52 28 -78Q58 -22 0 8Z',
  astral_resonance: 'M0 -118L102 58H-102ZM0 118L102 -58H-102ZM-96 0A96 42 0 1 0 96 0A96 42 0 1 0 -96 0',
  mirror_chime: 'M0 -122V122M-22 -84Q-108 0 -22 84M22 -84Q108 0 22 84M-54 -46Q-94 0 -54 46M54 -46Q94 0 54 46',
  cold_streak: 'M-96 -74H-34V-24H28V26H96M-72 54H72M0 10V116M-26 84L0 116L26 84',
  odd_tax: 'M-92 -88H92M-74 -88V96M74 -88V96M-36 -40V52M0 -52V64M36 -40V52M-64 46L64 -46',
  reroll_curse: 'M78 -24A82 82 0 1 0 56 64M84 -74L78 -24L28 -30M-94 94L94 -94',
  low_scorn: 'M-112 -46Q0 42 112 -46M-84 -78H84M0 4V98M-40 60L0 98L40 60M-64 114H64',
  curse_resonator: 'M0 -24A24 24 0 1 0 0 24A24 24 0 1 0 0 -24M0 -24V-120M-22 -84L0 -62L22 -84M21 12L104 60M82 22L74 42L96 48M-21 12L-104 60M-82 22L-74 42L-96 48',
  crimson_void: 'M-44 -44A52 52 0 1 0 44 44A52 52 0 1 0 -44 -44M-104 -104L104 104M104 -104L-104 104',
};

function drawSeal(ctx, motif, kind, x, y) {
  const glow = kind === 'buff' ? '#81f6ab' : '#ff583d';
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = '#bc965a';
  for (const radius of [147, 158]) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.lineWidth = radius === 147 ? 4 : 2;
    ctx.stroke();
  }
  for (let i = 0; i < 36; i++) {
    ctx.rotate(Math.PI / 18);
    ctx.fillStyle = '#e9c986';
    ctx.fillRect(-2, 159, 4, i % 3 === 0 ? 18 : 7);
    if (i % 9 === 0) drawFourPointStar(ctx, 0, 183, 16, 6, glow);
  }
  const path = new Path2D(SEAL_PATHS[motif]);
  ctx.shadowColor = glow;
  ctx.shadowBlur = 22;
  ctx.strokeStyle = glow;
  ctx.lineWidth = 10;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke(path);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#fff0b9';
  ctx.lineWidth = 3;
  ctx.stroke(path);
  if (motif === 'red_thorn') drawEtchedIsoDie(ctx, 0, -4, 74, { topVal: 4, glowColor: glow });
  if (motif === 'bone_pairs') {
    for (const dir of [-1, 1]) drawEtchedIsoDie(ctx, dir * 53, -12, 49, { topVal: 2, glowColor: glow });
  }
  if (motif === 'twin_shadow') {
    for (const dir of [-1, 1]) drawFourPointStar(ctx, 40 * dir, 51 * dir, 32, 14, glow);
  }
  if (motif === 'astral_resonance') {
    drawEtchedIsoDie(ctx, 0, 0, 56, { topVal: 6, glowColor: glow });
  }
  if (motif === 'crimson_void') {
    drawEtchedIsoDie(ctx, -46, -42, 46, { topVal: 4, glowColor: glow });
    drawEtchedIsoDie(ctx, 46, 42, 46, { topVal: 6, glowColor: glow });
  }
  if (motif === 'mirror_chime') {
    drawFourPointStar(ctx, 0, 0, 34, 14, '#fff0b9', glow);
  }
  ctx.restore();
}

function drawMotif(ctx, motif, kind, w, h, state) {
  const cx = w * 0.5;
  const cy = h * 0.5;
  const glowGreen = '#8bf08a';
  const glowRed = '#ff4d3b';
  const goldBright = '#edd08a';

  if (SEAL_PATHS[motif]) return drawSeal(ctx, motif, kind, cx, cy);
  switch (motif) {
    // ------------------------------------------------------------------------
    // BUFF MOTIFS (10)
    // ------------------------------------------------------------------------
    case 'skeleton_lift': {
      // Three ascending emerald-gold blessing arrows
      drawTarotArrow(ctx, cx - 108, cy - 12, 136, true, '#9bf29a', glowGreen);
      drawTarotArrow(ctx, cx + 108, cy - 12, 136, true, '#9bf29a', glowGreen);
      drawTarotArrow(ctx, cx, cy - 166, 94, true, '#e8f8b2', glowGreen);

      // Articulated skeletal hand rising from below
      drawSkeletonHand(ctx, cx, cy + 124, 1.05, '#e2d6b8');

      // Levitating glowing bone die cradled above fingertips
      drawEtchedIsoDie(ctx, cx, cy - 42, 74, {
        topVal: 4,
        leftVal: 6,
        rightVal: 5,
        glowColor: glowGreen,
        tilt: -0.06,
      });

      // Blessing ring beneath levitating die
      ctx.save();
      ctx.strokeStyle = 'rgba(139, 240, 138, 0.72)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 28, 76, 18, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'blood_eye': {
      // Grand antique-gold divine eye with embedded crimson 4-pip die
      ctx.save();
      ctx.translate(cx, cy);

      // Radiating golden lashes / solar needles
      ctx.strokeStyle = '#d4af64';
      ctx.lineWidth = 1.8;
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const r0 = 112;
        const r1 = i % 2 === 0 ? 164 : 138;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0 * 0.72);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1 * 0.82);
        ctx.stroke();
      }

      // Outer golden-bronze almond eye contour
      ctx.shadowColor = '#8bf08a';
      ctx.shadowBlur = 18;
      const eyeGrad = ctx.createRadialGradient(0, 0, 20, 0, 0, 152);
      eyeGrad.addColorStop(0, '#2a0909');
      eyeGrad.addColorStop(0.58, '#17110c');
      eyeGrad.addColorStop(1, '#3a2b18');
      ctx.fillStyle = eyeGrad;
      ctx.strokeStyle = goldBright;
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(-162, 0);
      ctx.bezierCurveTo(-86, -116, 86, -116, 162, 0);
      ctx.bezierCurveTo(86, 116, -86, 116, -162, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Concentric gold-crimson iris rings
      ctx.shadowBlur = 0;
      const irisGrad = ctx.createRadialGradient(0, 0, 16, 0, 0, 82);
      irisGrad.addColorStop(0, '#a61b16');
      irisGrad.addColorStop(0.55, '#5e110e');
      irisGrad.addColorStop(0.85, '#b68a3e');
      irisGrad.addColorStop(1, '#261a0c');
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 82, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = goldBright;
      ctx.lineWidth = 2.6;
      ctx.stroke();

      ctx.restore();

      // Crimson-4 bone die embedded directly inside the divine pupil
      drawEtchedIsoDie(ctx, cx, cy + 4, 52, {
        topVal: 4,
        leftVal: 4,
        rightVal: 4,
        tint: '#f0dfbe',
        glowColor: '#ff4b3a',
        tilt: 0.04,
      });

      // Upper & lower divine tear diamonds
      drawDiamond(ctx, cx, cy - 134, 8, 16, goldBright, '#3b2910', 1.2);
      drawDiamond(ctx, cx, cy + 134, 8, 16, '#c4281f', '#3b0908', 1.2);
      break;
    }

    case 'twin_dice': {
      // Interlocking golden-emerald resonance rings linking two floating dice
      ctx.save();
      ctx.translate(cx, cy);
      ctx.shadowColor = glowGreen;
      ctx.shadowBlur = 16;
      ctx.strokeStyle = goldBright;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.ellipse(-42, -32, 92, 54, -0.55, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#92f094';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(42, 32, 92, 54, -0.55, 0, Math.PI * 2);
      ctx.stroke();

      // Golden chain/orbital beads along link
      for (let i = 0; i < 8; i++) {
        const t = (i / 8) * Math.PI * 2;
        const bx = Math.cos(t) * 108;
        const by = Math.sin(t) * 108;
        drawDiamond(ctx, bx, by, 4.5, 4.5, goldBright, null);
      }
      ctx.restore();

      // Twin tilted dice in harmonic dialogue
      drawEtchedIsoDie(ctx, cx - 64, cy - 58, 62, {
        topVal: 4,
        leftVal: 3,
        rightVal: 6,
        glowColor: glowGreen,
        tilt: -0.18,
      });
      drawEtchedIsoDie(ctx, cx + 64, cy + 58, 62, {
        topVal: 4,
        leftVal: 6,
        rightVal: 2,
        glowColor: goldBright,
        tilt: 0.16,
      });

      // Central harmonic spark star
      drawFourPointStar(ctx, cx, cy, 24, 6, '#e6ffd6', '#2e7d3c');
      break;
    }

    case 'crimson_crown': {
      // Regal gothic thorny golden crown hovering over crimson 4-die
      drawEtchedIsoDie(ctx, cx, cy + 56, 78, {
        topVal: 4,
        leftVal: 4,
        rightVal: 1,
        tint: '#ead9b8',
        glowColor: '#e0392c',
        tilt: 0,
      });

      ctx.save();
      ctx.translate(cx, cy - 82);
      ctx.shadowColor = '#f4c96b';
      ctx.shadowBlur = 18;

      // Crown metallic gradient
      const cGrad = ctx.createLinearGradient(-105, -70, 105, 42);
      cGrad.addColorStop(0, '#9a712c');
      cGrad.addColorStop(0.32, '#f5d88c');
      cGrad.addColorStop(0.55, '#c69943');
      cGrad.addColorStop(0.82, '#fae29e');
      cGrad.addColorStop(1, '#7a561e');

      ctx.fillStyle = cGrad;
      ctx.strokeStyle = '#1b1106';
      ctx.lineWidth = 3.0;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-102, 34);
      ctx.lineTo(-116, -42);
      ctx.lineTo(-64, -8);
      ctx.lineTo(-42, -74);
      ctx.lineTo(-14, -18);
      ctx.lineTo(0, -96);
      ctx.lineTo(14, -18);
      ctx.lineTo(42, -74);
      ctx.lineTo(64, -8);
      ctx.lineTo(116, -42);
      ctx.lineTo(102, 34);
      ctx.quadraticCurveTo(0, 54, -102, 34);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Thorny filigree barbs along crown base band
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#38240c';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-98, 16);
      ctx.quadraticCurveTo(0, 34, 98, 16);
      ctx.stroke();

      // Blood-ruby jewels inset into crown spires & band
      drawDiamond(ctx, 0, 10, 10, 14, '#c9231c', '#ffe29a', 1.4);
      drawDiamond(ctx, -56, 4, 7, 10, '#a81c17', '#ffe29a', 1.2);
      drawDiamond(ctx, 56, 4, 7, 10, '#a81c17', '#ffe29a', 1.2);
      drawFourPointStar(ctx, 0, -96, 13, 3.5, '#fff3c4', '#7a5216');
      ctx.restore();
      break;
    }

    case 'hourglass': {
      ctx.save();
      ctx.translate(cx, cy);

      // Ornate gothic bronze top & bottom pedestals + curved bone columns
      const brass = ctx.createLinearGradient(-110, 0, 110, 0);
      brass.addColorStop(0, '#6a4c21');
      brass.addColorStop(0.5, '#e8c77f');
      brass.addColorStop(1, '#6a4c21');

      // Curved side pillars
      ctx.strokeStyle = '#d7c6a2';
      ctx.lineWidth = 7;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 96, -158);
        ctx.bezierCurveTo(side * 124, -64, side * 124, 64, side * 96, 158);
        ctx.stroke();
        ctx.strokeStyle = '#1b140d';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = '#d7c6a2';
        ctx.lineWidth = 7;
      }

      // Glass bulbs
      ctx.fillStyle = 'rgba(20, 38, 28, 0.52)';
      ctx.strokeStyle = '#c4d8c2';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-82, -148);
      ctx.bezierCurveTo(-82, -52, -14, -22, -10, 0);
      ctx.bezierCurveTo(-14, 22, -82, 52, -82, 148);
      ctx.lineTo(82, 148);
      ctx.bezierCurveTo(82, 52, 14, 22, 10, 0);
      ctx.bezierCurveTo(14, -22, 82, -52, 82, -148);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Upper bone-dust pile draining down
      ctx.fillStyle = '#ddd0b2';
      ctx.beginPath();
      ctx.moveTo(-58, -88);
      ctx.quadraticCurveTo(0, -76, 58, -88);
      ctx.bezierCurveTo(46, -42, 10, -20, 0, -4);
      ctx.bezierCurveTo(-10, -20, -46, -42, -58, -88);
      ctx.closePath();
      ctx.fill();

      // Glowing emerald sand stream & lower luminous mound
      ctx.save();
      ctx.shadowColor = glowGreen;
      ctx.shadowBlur = 18;
      ctx.strokeStyle = '#9ef59b';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(0, 106);
      ctx.stroke();

      const sandGrad = ctx.createLinearGradient(0, 74, 0, 146);
      sandGrad.addColorStop(0, '#b7ffad');
      sandGrad.addColorStop(0.5, '#55d976');
      sandGrad.addColorStop(1, '#1c6d3c');
      ctx.fillStyle = sandGrad;
      ctx.beginPath();
      ctx.moveTo(-74, 146);
      ctx.quadraticCurveTo(0, 62, 74, 146);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Top & bottom molded bronze plates
      ctx.fillStyle = brass;
      ctx.strokeStyle = '#19120a';
      ctx.lineWidth = 2.6;
      for (const py of [-166, 148]) {
        drawRoundedRectPath(ctx, -114, py, 228, 18, 6);
        ctx.fill();
        ctx.stroke();
      }
      drawFourPointStar(ctx, 0, -184, 14, 4, goldBright, '#4a3312');
      drawFourPointStar(ctx, 0, 184, 14, 4, goldBright, '#4a3312');

      ctx.restore();
      break;
    }

    case 'scales': {
      ctx.save();
      ctx.translate(cx, cy);

      const brass = '#d9b56a';
      // Central brass pillar & ornate base
      ctx.fillStyle = brass;
      ctx.strokeStyle = '#1a1209';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-7, -138);
      ctx.lineTo(7, -138);
      ctx.lineTo(14, 134);
      ctx.lineTo(-14, 134);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Stepped tripod pedestal
      ctx.beginPath();
      ctx.moveTo(-66, 152);
      ctx.quadraticCurveTo(0, 122, 66, 152);
      ctx.lineTo(74, 166);
      ctx.lineTo(-74, 166);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Tilted balance beam (favoring the lucky bone die slightly)
      const tiltAng = -0.09;
      ctx.save();
      ctx.translate(0, -118);
      ctx.rotate(tiltAng);
      ctx.beginPath();
      ctx.moveTo(-132, 0);
      ctx.quadraticCurveTo(0, -22, 132, 0);
      ctx.quadraticCurveTo(0, 14, -132, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      drawDiamond(ctx, 0, -4, 12, 16, '#f6db96', '#3d2a0f', 2);
      ctx.restore();

      // Gravity-vertical hanging chains + brass pans from beam endpoints
      const beamSpan = 122;
      const leftAnchorX = -beamSpan * Math.cos(tiltAng);
      const leftAnchorY = -118 - beamSpan * Math.sin(tiltAng);
      const rightAnchorX = beamSpan * Math.cos(tiltAng);
      const rightAnchorY = -118 + beamSpan * Math.sin(tiltAng);

      const pans = [
        { ax: leftAnchorX, ay: leftAnchorY, py: leftAnchorY + 118, type: 'die' },
        { ax: rightAnchorX, ay: rightAnchorY, py: rightAnchorY + 118, type: 'chips' },
      ];
      for (const pan of pans) {
        ctx.strokeStyle = '#c8a55c';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(pan.ax, pan.ay + 4);
        ctx.lineTo(pan.ax - 42, pan.py);
        ctx.moveTo(pan.ax, pan.ay + 4);
        ctx.lineTo(pan.ax + 42, pan.py);
        ctx.moveTo(pan.ax, pan.ay + 4);
        ctx.lineTo(pan.ax, pan.py + 4);
        ctx.stroke();

        // Brass bowl
        ctx.fillStyle = '#c69e50';
        ctx.strokeStyle = '#1b1209';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(pan.ax - 48, pan.py);
        ctx.quadraticCurveTo(pan.ax, pan.py + 38, pan.ax + 48, pan.py);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        if (pan.type === 'chips') {
          // Stacked antique gambling chips on right pan
          for (let s = 0; s < 4; s++) {
            const sy = pan.py - 4 - s * 11;
            ctx.fillStyle = s % 2 === 0 ? '#a8221c' : '#2a8f4c';
            ctx.strokeStyle = '#f1d590';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.ellipse(pan.ax, sy, 28, 9, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }
      ctx.restore();

      // Glowing bone die resting squarely on left pan
      drawEtchedIsoDie(ctx, cx + leftAnchorX, cy + leftAnchorY + 86, 38, {
        topVal: 4,
        leftVal: 6,
        rightVal: 5,
        glowColor: glowGreen,
        tilt: -0.04,
      });
      break;
    }

    case 'six_star': {
      // Hexagram magic circle levitating a crisp 6-pip bone die
      ctx.save();
      ctx.translate(cx, cy);
      ctx.shadowColor = glowGreen;
      ctx.shadowBlur = 18;

      // Double outer circle + rune ticks
      ctx.strokeStyle = goldBright;
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.arc(0, 0, 152, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#8ef08d';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 138, 0, Math.PI * 2);
      ctx.stroke();

      // Two interlaced equilateral triangles (Hexagram)
      const drawTri = (rot, stroke, lw) => {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let i = 0; i < 3; i++) {
          const a = rot + (i * Math.PI * 2) / 3;
          const x = Math.cos(a) * 144;
          const y = Math.sin(a) * 144;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();
      };

      drawTri(-Math.PI / 2, goldBright, 4.2);
      drawTri(Math.PI / 2, goldBright, 4.2);
      drawTri(-Math.PI / 2, '#9bf599', 1.5);
      drawTri(Math.PI / 2, '#9bf599', 1.5);

      // 6 glowing vertex stars
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 3;
        drawFourPointStar(ctx, Math.cos(a) * 144, Math.sin(a) * 144, 14, 4, '#d9ffcf', '#286c36');
      }
      ctx.restore();

      // Prominent 6-pip bone die levitating at center
      drawEtchedIsoDie(ctx, cx, cy, 68, {
        topVal: 6,
        leftVal: 6,
        rightVal: 6,
        glowColor: glowGreen,
        tilt: 0,
      });
      break;
    }

    case 'bone_prism': {
      ctx.save();
      ctx.translate(cx, cy);

      // Incoming pale light beam from left
      ctx.save();
      ctx.shadowColor = '#f4f0dc';
      ctx.shadowBlur = 14;
      ctx.strokeStyle = 'rgba(244, 236, 206, 0.85)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(-210, 42);
      ctx.lineTo(-42, -6);
      ctx.stroke();
      ctx.restore();

      // Three diverging emerald/jade/gold refracted beams exiting right
      const beams = [
        { yEnd: -102, color: '#a8ff9e', w: 12 },
        { yEnd: -22, color: '#53e683', w: 15 },
        { yEnd: 62, color: '#e6d27a', w: 11 },
      ];
      for (const b of beams) {
        ctx.save();
        ctx.shadowColor = b.color;
        ctx.shadowBlur = 20;
        const grad = ctx.createLinearGradient(30, -8, 212, b.yEnd);
        grad.addColorStop(0, b.color);
        grad.addColorStop(1, 'rgba(80, 230, 120, 0.08)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = b.w;
        ctx.beginPath();
        ctx.moveTo(28, -8);
        ctx.lineTo(212, b.yEnd);
        ctx.stroke();
        ctx.restore();
      }

      // Faceted triangular ivory-bone crystal prism
      ctx.shadowColor = glowGreen;
      ctx.shadowBlur = 20;
      const top = [0, -148];
      const left = [-116, 114];
      const right = [116, 114];
      const core = [8, 28];

      const drawFacet = (pts, col) => {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.fillStyle = col;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#1b140d';
        ctx.lineWidth = 2.6;
        ctx.stroke();
      };

      drawFacet([top, left, core], '#ece2c8');
      drawFacet([top, core, right], '#c8bc9b');
      drawFacet([left, right, core], '#85785c');

      // Internal glowing core crystal star
      drawFourPointStar(ctx, 4, 4, 24, 6, '#dcffd4', '#318744');
      ctx.restore();
      break;
    }

    case 'lucky_skull': {
      // Grinning gothic skull with vivid emerald flames erupting from both sockets
      drawEngravedSkull(ctx, cx, cy + 36, 1.48, {
        boneLight: '#ece0c4',
        boneMid: '#c4b390',
        boneDark: '#736146',
        eyeGlow: '#9bff9a',
        grin: true,
        cracked: true,
      });

      // Twin flickering emerald flames rising dynamically from eye sockets
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(cx + side * 32, cy + 16);
        ctx.shadowColor = glowGreen;
        ctx.shadowBlur = 24;

        const flameGrad = ctx.createLinearGradient(0, 12, 0, -148);
        flameGrad.addColorStop(0, '#e8ffda');
        flameGrad.addColorStop(0.35, '#72f584');
        flameGrad.addColorStop(0.75, '#1fa653');
        flameGrad.addColorStop(1, 'rgba(20, 120, 60, 0)');
        ctx.fillStyle = flameGrad;

        ctx.beginPath();
        ctx.moveTo(0, 12);
        ctx.bezierCurveTo(-28, -22, -16, -78, side * 14, -144);
        ctx.bezierCurveTo(side * 24 + 14, -74, 28, -20, 0, 12);
        ctx.closePath();
        ctx.fill();

        // Bright white-green flame core
        ctx.fillStyle = '#f2ffe8';
        ctx.beginPath();
        ctx.moveTo(0, 6);
        ctx.bezierCurveTo(-11, -16, -6, -46, side * 6, -76);
        ctx.bezierCurveTo(12, -44, 11, -14, 0, 6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      break;
    }

    case 'last_flame': {
      ctx.save();
      ctx.translate(cx, cy);

      // Wrought-bronze candle dish & stem
      ctx.fillStyle = '#b9924d';
      ctx.strokeStyle = '#181109';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(0, 152, 92, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Dripping ivory tallow candle body
      const waxGrad = ctx.createLinearGradient(-34, 20, 34, 140);
      waxGrad.addColorStop(0, '#efe4cb');
      waxGrad.addColorStop(0.6, '#cbbca0');
      waxGrad.addColorStop(1, '#8c7a5c');
      ctx.fillStyle = waxGrad;
      ctx.beginPath();
      ctx.moveTo(-34, 148);
      ctx.lineTo(-32, 34);
      ctx.quadraticCurveTo(0, 44, 32, 34);
      ctx.lineTo(34, 148);
      ctx.quadraticCurveTo(0, 158, -34, 148);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Melted wax drips
      for (const [dx, dy, len] of [[-22, 38, 36], [-4, 42, 54], [18, 36, 28]]) {
        ctx.beginPath();
        ctx.moveTo(dx - 5, dy);
        ctx.lineTo(dx - 4, dy + len);
        ctx.arc(dx, dy + len, 4, Math.PI, 0, true);
        ctx.lineTo(dx + 5, dy);
        ctx.fill();
        ctx.stroke();
      }

      // Solitary blazing golden-emerald flame cradling a bone die
      ctx.shadowColor = '#ffd275';
      ctx.shadowBlur = 28;
      const fGrad = ctx.createRadialGradient(0, -44, 10, 0, -44, 128);
      fGrad.addColorStop(0, '#fff7cc');
      fGrad.addColorStop(0.45, '#f2c15a');
      fGrad.addColorStop(0.78, '#6ce680');
      fGrad.addColorStop(1, 'rgba(60, 210, 105, 0)');
      ctx.fillStyle = fGrad;
      ctx.beginPath();
      ctx.moveTo(0, 32);
      ctx.bezierCurveTo(-86, -12, -74, -122, 0, -182);
      ctx.bezierCurveTo(74, -122, 86, -12, 0, 32);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Warm glowing bone die cradled inside the flame halo
      drawEtchedIsoDie(ctx, cx, cy - 52, 56, {
        topVal: 4,
        leftVal: 1,
        rightVal: 6,
        tint: '#fff1cc',
        shadeLeft: '#dfb977',
        shadeRight: '#a67d3f',
        glowColor: '#ffe082',
        tilt: 0.05,
      });
      break;
    }

    // ------------------------------------------------------------------------
    // DEBUFF MOTIFS (8)
    // ------------------------------------------------------------------------
    case 'thorn_bind': {
      // Three downward crimson doom arrows
      drawTarotArrow(ctx, cx - 112, cy + 16, 134, false, '#ff5342', glowRed);
      drawTarotArrow(ctx, cx + 112, cy + 16, 134, false, '#ff5342', glowRed);
      drawTarotArrow(ctx, cx, cy + 166, 92, false, '#ff725e', glowRed);

      // Trapped bone die at center
      drawEtchedIsoDie(ctx, cx, cy - 18, 76, {
        topVal: 2,
        leftVal: 1,
        rightVal: 3,
        tint: '#d6c8ad',
        shadeLeft: '#9e8d74',
        shadeRight: '#635443',
        glowColor: '#b81d18',
        tilt: 0.08,
      });

      // Spiraling blood-crimson thorny brambles strangling the die
      drawThornVine(
        ctx,
        [
          [cx - 118, cy - 92],
          [cx - 64, cy - 42],
          [cx + 6, cy - 64],
          [cx + 76, cy - 22],
          [cx + 108, cy + 36],
        ],
        6.5,
        '#9c1d1a',
        '#e34438'
      );
      drawThornVine(
        ctx,
        [
          [cx + 116, cy - 96],
          [cx + 58, cy - 12],
          [cx - 16, cy + 28],
          [cx - 86, cy + 6],
          [cx - 116, cy + 72],
        ],
        7.0,
        '#7d1414',
        '#ff5244'
      );
      drawThornVine(
        ctx,
        [
          [cx - 88, cy - 128],
          [cx - 16, cy - 88],
          [cx + 42, cy + 20],
          [cx - 12, cy + 84],
        ],
        5.2,
        '#b82520',
        '#ff6a56'
      );
      break;
    }

    case 'blind_eye': {
      ctx.save();
      ctx.translate(cx, cy - 18);

      // Outer bruised dark bronze eyelid contour
      const lidGrad = ctx.createRadialGradient(0, -10, 14, 0, 0, 150);
      lidGrad.addColorStop(0, '#592622');
      lidGrad.addColorStop(0.65, '#2b1312');
      lidGrad.addColorStop(1, '#120708');
      ctx.fillStyle = lidGrad;
      ctx.strokeStyle = '#c49658';
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.moveTo(-158, 0);
      ctx.bezierCurveTo(-84, -92, 84, -92, 158, 0);
      ctx.bezierCurveTo(84, 92, -84, 92, -158, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Heavy stitched seam sealing the eye shut
      ctx.strokeStyle = '#0e0404';
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      ctx.moveTo(-144, 0);
      ctx.quadraticCurveTo(0, 14, 144, 0);
      ctx.stroke();

      // Crossed surgical/ritual X-stitches
      ctx.strokeStyle = '#d9c6a2';
      ctx.lineWidth = 3.0;
      ctx.lineCap = 'round';
      for (let sx = -102; sx <= 102; sx += 34) {
        const sy = 6 * (1 - (sx / 140) * (sx / 140));
        ctx.beginPath();
        ctx.moveTo(sx - 12, sy - 20);
        ctx.lineTo(sx + 12, sy + 20);
        ctx.moveTo(sx + 12, sy - 20);
        ctx.lineTo(sx - 12, sy + 20);
        ctx.stroke();

        // Dark puncture holes
        ctx.fillStyle = '#3b0707';
        ctx.beginPath();
        ctx.arc(sx - 12, sy - 20, 2.8, 0, Math.PI * 2);
        ctx.arc(sx + 12, sy + 20, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Viscous streaming blood tears & falling droplets
      ctx.shadowColor = glowRed;
      ctx.shadowBlur = 14;
      const drips = [
        { x: -64, len: 124, w: 9 },
        { x: -16, len: 176, w: 12 },
        { x: 34, len: 146, w: 10 },
        { x: 82, len: 92, w: 7 },
      ];
      for (const d of drips) {
        const dGrad = ctx.createLinearGradient(d.x, 8, d.x, d.len);
        dGrad.addColorStop(0, '#780f0e');
        dGrad.addColorStop(0.6, '#c7221b');
        dGrad.addColorStop(1, '#ff4838');
        ctx.fillStyle = dGrad;
        ctx.beginPath();
        ctx.moveTo(d.x - d.w * 0.45, 6);
        ctx.lineTo(d.x - d.w * 0.3, d.len - d.w);
        ctx.bezierCurveTo(d.x - d.w, d.len + 6, d.x + d.w, d.len + 6, d.x + d.w * 0.3, d.len - d.w);
        ctx.lineTo(d.x + d.w * 0.45, 6);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      break;
    }

    case 'lead_weight': {
      // Heavy iron chain dragging a bone die down toward a massive lead plumb bob
      drawEtchedIsoDie(ctx, cx, cy - 124, 52, {
        topVal: 1,
        leftVal: 2,
        rightVal: 1,
        tint: '#d5c7ab',
        tilt: 0.14,
      });

      // Vertical heavy iron chain links
      for (let i = 0; i < 6; i++) {
        const ly = cy - 64 + i * 24;
        drawChainLink(ctx, cx, ly, i % 2 === 0 ? 0 : Math.PI * 0.12, i % 2 === 0 ? 11 : 6, 15);
      }

      // Massive faceted cast-lead plumb weight
      ctx.save();
      ctx.translate(cx, cy + 104);
      ctx.shadowColor = '#a81c18';
      ctx.shadowBlur = 18;
      const lGrad = ctx.createLinearGradient(-64, -40, 64, 70);
      lGrad.addColorStop(0, '#5a5c63');
      lGrad.addColorStop(0.42, '#34363b');
      lGrad.addColorStop(1, '#141518');

      ctx.fillStyle = lGrad;
      ctx.strokeStyle = '#0c0c0e';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-26, -54);
      ctx.lineTo(26, -54);
      ctx.lineTo(66, -12);
      ctx.lineTo(44, 54);
      ctx.lineTo(0, 96);
      ctx.lineTo(-44, 54);
      ctx.lineTo(-66, -12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Engraved bronze warning band & downward curse chevron on weight
      ctx.strokeStyle = '#c94c38';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-58, -10);
      ctx.lineTo(58, -10);
      ctx.stroke();
      drawTarotArrow(ctx, 0, 24, 52, false, '#e84838', glowRed);
      ctx.restore();
      break;
    }

    case 'rust_chip': {
      ctx.save();
      ctx.translate(cx, cy);

      // Outer corroded gambling chip disc (missing fractured chunk on upper-right)
      ctx.shadowColor = '#b5241c';
      ctx.shadowBlur = 18;
      const chipGrad = ctx.createRadialGradient(-24, -24, 16, 0, 0, 144);
      chipGrad.addColorStop(0, '#7a3b24');
      chipGrad.addColorStop(0.55, '#471d14');
      chipGrad.addColorStop(1, '#1f0d0a');

      ctx.fillStyle = chipGrad;
      ctx.strokeStyle = '#c49658';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(0, 0, 134, 0.25, Math.PI * 1.62);
      ctx.lineTo(14, -44);
      ctx.lineTo(58, -12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Edge stripe inlays around intact rim
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#c9b898';
      ctx.lineWidth = 10;
      for (let i = 0; i < 8; i++) {
        const a = 0.45 + i * 0.56;
        if (a > Math.PI * 1.56) continue;
        ctx.beginPath();
        ctx.arc(0, 0, 122, a, a + 0.26);
        ctx.stroke();
      }

      // Inner etched circle & deep rust fissures
      ctx.strokeStyle = '#9c5230';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, 84, 0.32, Math.PI * 1.58);
      ctx.stroke();

      // Jagged spiderweb cracks radiating across chip face
      ctx.strokeStyle = '#120505';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(14, -44);
      ctx.lineTo(-22, 12);
      ctx.lineTo(-98, 48);
      ctx.moveTo(-22, 12);
      ctx.lineTo(-8, 118);
      ctx.moveTo(-22, 12);
      ctx.lineTo(-96, -54);
      ctx.stroke();

      // Detached broken-off chip shard floating away upper-right
      ctx.save();
      ctx.translate(42, -38);
      ctx.rotate(0.28);
      ctx.fillStyle = '#5c2618';
      ctx.strokeStyle = '#c49658';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(36, -68);
      ctx.arc(-26, 20, 112, -0.95, -0.05);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Cracked central skull-emblem stamp
      drawDiamond(ctx, -12, 6, 26, 36, '#260d0b', '#c94934', 2.2);
      ctx.restore();
      break;
    }

    case 'cracked_die': {
      // Sinister crimson miasma erupting behind the fracturing 6-die
      ctx.save();
      const mist = ctx.createRadialGradient(cx, cy, 12, cx, cy, 174);
      mist.addColorStop(0, 'rgba(255, 62, 46, 0.52)');
      mist.addColorStop(0.55, 'rgba(154, 18, 20, 0.28)');
      mist.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = mist;
      ctx.beginPath();
      ctx.arc(cx, cy, 174, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Split 6-pip die with glowing crimson fracture fissure
      drawEtchedIsoDie(ctx, cx - 10, cy + 4, 86, {
        topVal: 6,
        leftVal: 6,
        rightVal: 6,
        tint: '#dbd0b6',
        shadeLeft: '#a69579',
        shadeRight: '#695845',
        glowColor: glowRed,
        tilt: -0.08,
        cracked: true,
        crackGlow: '#ff3b2c',
      });

      // Flying shattered bone splinters & crimson mist tendrils
      ctx.save();
      ctx.fillStyle = '#d9ccb0';
      ctx.strokeStyle = '#1b110d';
      ctx.lineWidth = 2;
      const shards = [
        [cx + 88, cy - 82, 18, 0.4],
        [cx + 114, cy - 18, 14, -0.5],
        [cx - 104, cy - 72, 13, 0.9],
        [cx + 68, cy + 92, 16, -0.3],
      ];
      for (const [sx, sy, sz, rot] of shards) {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(rot);
        ctx.beginPath();
        ctx.moveTo(0, -sz);
        ctx.lineTo(sz * 0.8, sz * 0.4);
        ctx.lineTo(-sz * 0.7, sz * 0.7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
      break;
    }

    case 'greed_tax': {
      ctx.save();
      ctx.translate(cx, cy + 8);

      // Surrounding blood-dripping iron spikes
      ctx.fillStyle = '#5e1a18';
      ctx.strokeStyle = '#150505';
      ctx.lineWidth = 2.2;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.save();
        ctx.rotate(a);
        ctx.beginPath();
        ctx.moveTo(-10, -118);
        ctx.lineTo(0, -168);
        ctx.lineTo(10, -118);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Bloated dark crimson leather coin pouch
      const sackGrad = ctx.createRadialGradient(-22, 18, 12, 0, 24, 124);
      sackGrad.addColorStop(0, '#8c221f');
      sackGrad.addColorStop(0.55, '#4c1011');
      sackGrad.addColorStop(1, '#1d0506');
      ctx.fillStyle = sackGrad;
      ctx.strokeStyle = '#140404';
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(-54, -74);
      ctx.bezierCurveTo(-118, -14, -124, 108, 0, 126);
      ctx.bezierCurveTo(124, 108, 118, -14, 54, -74);
      ctx.lineTo(74, -122);
      ctx.quadraticCurveTo(0, -96, -74, -122);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Cinched bronze rope collar
      ctx.strokeStyle = '#c89e52';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(-58, -74);
      ctx.quadraticCurveTo(0, -58, 58, -74);
      ctx.stroke();

      // Torn gaping monstrous maw across belly of coin sack
      ctx.fillStyle = '#120304';
      ctx.beginPath();
      ctx.moveTo(-78, 12);
      ctx.quadraticCurveTo(0, -34, 78, 12);
      ctx.quadraticCurveTo(0, 68, -78, 12);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#d43a2e';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Razor white fangs upper & lower jaws
      ctx.fillStyle = '#eee3cc';
      ctx.strokeStyle = '#1c0b09';
      ctx.lineWidth = 1.6;
      for (let fx = -54; fx <= 54; fx += 22) {
        const fH = 26 - Math.abs(fx) * 0.16;
        // Upper fang
        ctx.beginPath();
        ctx.moveTo(fx - 9, -6);
        ctx.lineTo(fx, -6 + fH);
        ctx.lineTo(fx + 9, -6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Lower fang
        ctx.beginPath();
        ctx.moveTo(fx - 8, 36);
        ctx.lineTo(fx, 36 - fH * 0.85);
        ctx.lineTo(fx + 8, 36);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      break;
    }

    case 'hollow_chain': {
      // Helpless bone die locked behind heavy criss-crossed black iron chains & padlock
      drawEtchedIsoDie(ctx, cx, cy, 82, {
        topVal: 5,
        leftVal: 3,
        rightVal: 2,
        tint: '#cfc2a6',
        shadeLeft: '#96876d',
        shadeRight: '#5e5241',
        tilt: 0,
      });

      // Diagonal X iron chains clamped tightly across die
      for (const diag of [-1, 1]) {
        for (let i = -4; i <= 4; i++) {
          const t = i * 32;
          const lx = cx + t * 0.82;
          const ly = cy + t * diag * 0.88;
          const baseAng = Math.atan2(diag * 0.88, 0.82);
          drawChainLink(ctx, lx, ly, baseAng + (i % 2 === 0 ? 0 : 0.14), i % 2 === 0 ? 18 : 11, 10);
        }
      }

      // Central cursed iron padlock sealing the X intersection
      ctx.save();
      ctx.translate(cx, cy + 12);
      ctx.shadowColor = glowRed;
      ctx.shadowBlur = 16;

      // Shackle loop
      ctx.strokeStyle = '#6f7075';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(0, -26, 24, Math.PI, 0);
      ctx.stroke();

      // Padlock body
      const pGrad = ctx.createLinearGradient(-34, -22, 34, 42);
      pGrad.addColorStop(0, '#4d4c52');
      pGrad.addColorStop(0.5, '#252428');
      pGrad.addColorStop(1, '#111013');
      ctx.fillStyle = pGrad;
      ctx.strokeStyle = '#b9362c';
      ctx.lineWidth = 2.6;
      drawRoundedRectPath(ctx, -36, -24, 72, 64, 10);
      ctx.fill();
      ctx.stroke();

      // Crimson glowing keyhole
      ctx.fillStyle = '#ff4b3a';
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-4, 4);
      ctx.lineTo(-8, 24);
      ctx.lineTo(8, 24);
      ctx.lineTo(4, 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'ash_curse': {
      // Withered bone die crumbling away on upper-right into ash, smoke & glowing cinders
      ctx.save();
      // Clip lower-left intact portion of decaying die
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(cx + 38, cy - 110);
      ctx.lineTo(cx + 8, cy - 36);
      ctx.lineTo(cx + 42, cy + 4);
      ctx.lineTo(cx + 22, cy + 56);
      ctx.lineTo(cx + 76, cy + 124);
      ctx.lineTo(cx - 180, cy + 200);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.clip();

      drawEtchedIsoDie(ctx, cx - 18, cy + 26, 84, {
        topVal: 3,
        leftVal: 2,
        rightVal: 1,
        tint: '#b8ac98',
        shadeLeft: '#807566',
        shadeRight: '#4c433b',
        tilt: -0.05,
        cracked: true,
        crackGlow: '#ff5233',
      });
      ctx.restore();

      // Crumbling charcoal flakes, swirling ash plumes & glowing crimson embers
      const rng = mulberry32(6619);
      ctx.save();
      for (let i = 0; i < 64; i++) {
        const prog = rng();
        const fx = cx - 10 + prog * 158 + (rng() - 0.5) * 44;
        const fy = cy + 36 - prog * 210 + (rng() - 0.5) * 58;
        const sz = (1 - prog * 0.65) * (4 + rng() * 11);
        const isEmber = rng() < 0.34;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(rng() * Math.PI);
        if (isEmber) {
          ctx.shadowColor = '#ff4830';
          ctx.shadowBlur = 10;
          ctx.fillStyle = rng() < 0.5 ? '#ff6942' : '#ffd078';
        } else {
          ctx.fillStyle = rng() < 0.5 ? '#4c4542' : '#8a7f74';
        }
        ctx.globalAlpha = 0.35 + (1 - prog) * 0.65;
        ctx.beginPath();
        ctx.moveTo(0, -sz * 0.6);
        ctx.lineTo(sz * 0.7, 0);
        ctx.lineTo(sz * 0.2, sz * 0.6);
        ctx.lineTo(-sz * 0.6, sz * 0.2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      break;
    }

    // ------------------------------------------------------------------------
    // GRACEFUL FALLBACK
    // ------------------------------------------------------------------------
    default: {
      drawEtchedIsoDie(ctx, cx, cy, 78, {
        topVal: kind === 'debuff' ? 1 : 4,
        leftVal: 5,
        rightVal: 6,
        glowColor: kind === 'debuff' ? glowRed : glowGreen,
      });
      break;
    }
  }
}

function renderCardFront(ctx, w, h, card, state) {
  const kind = card.kind === 'debuff' ? 'debuff' : 'buff';
  const isBuff = kind === 'buff';
  const motif = card.motif || 'skeleton_lift';

  let seed = 1009;
  for (let i = 0; i < motif.length; i++) {
    seed = (seed * 31 + motif.charCodeAt(i)) | 0;
  }

  drawCardStockPaperTexture(
    ctx,
    w,
    h,
    isBuff
      ? {
          bgCenter: '#132a1d',
          bgMid: '#0b1810',
          bgEdge: '#040806',
          mottleLight: 'rgba(84, 186, 114, 0.08)',
          mottleDark: 'rgba(0, 0, 0, 0.34)',
          hatchColor: 'rgba(136, 206, 148, 0.045)',
        }
      : {
          bgCenter: '#2b0d10',
          bgMid: '#180709',
          bgEdge: '#070203',
          mottleLight: 'rgba(204, 48, 42, 0.09)',
          mottleDark: 'rgba(0, 0, 0, 0.36)',
          hatchColor: 'rgba(218, 92, 76, 0.045)',
        },
    seed
  );

  drawTarotBackdropAura(ctx, w, h, kind, state);
  drawMotif(ctx, motif, kind, w, h, state);

  drawBronzeTarotFrame(ctx, w, h, {
    bronzeMain: isBuff ? '#b59d5e' : '#b27c4e',
    bronzeBright: isBuff ? '#e5d495' : '#dfb07c',
    bronzeDark: isBuff ? '#4c4322' : '#522c1b',
    accentGlow: isBuff ? '#8bf08a' : '#ff4d3b',
    state,
    seed: seed + 77,
  });
}

function getCachedTarotSourceCanvas(cardOrNull, state = 'idle') {
  const normState = normalizeCardState(state);
  const key = getTarotCacheKey(cardOrNull, normState);
  if (tarotSourceCache.has(key)) {
    return tarotSourceCache.get(key);
  }

  const canvas = makeCanvas(TAROT_W, TAROT_H);
  const ctx = canvas.getContext('2d');

  // Slight dark card rounded clip with crisp antique corners
  ctx.save();
  drawRoundedRectPath(ctx, 2, 2, TAROT_W - 4, TAROT_H - 4, 22);
  ctx.clip();

  if (!cardOrNull || cardOrNull === 'back' || cardOrNull.isBack === true) {
    renderCardBack(ctx, TAROT_W, TAROT_H, normState);
  } else {
    renderCardFront(ctx, TAROT_W, TAROT_H, cardOrNull, normState);
  }
  ctx.restore();

  tarotSourceCache.set(key, canvas);
  return canvas;
}

// ============================================================================
// 7. TAROT PUBLIC API & CACHES
// ============================================================================

/**
 * Renders a 512x768 dark bronze etched tarot card onto a fresh Canvas element
 * (backed by an internal per-(card, state) render cache for fast reuse).
 *
 * @param {object|null} cardOrNull - Card descriptor ({ id, kind, motif, isBack }) or null for card back
 * @param {'idle'|'hover'|'selected'} [state='idle']
 * @returns {HTMLCanvasElement}
 */
export function renderTarotCardCanvas(cardOrNull, state = 'idle') {
  const src = getCachedTarotSourceCanvas(cardOrNull, state);
  const out = makeCanvas(TAROT_W, TAROT_H);
  out.getContext('2d').drawImage(src, 0, 0);
  return out;
}

/**
 * Returns a cached Three.js CanvasTexture (SRGBColorSpace) for the given tarot card & interaction state.
 *
 * @param {object|null} cardOrNull
 * @param {'idle'|'hover'|'selected'} [state='idle']
 * @returns {THREE.CanvasTexture}
 */
export function createTarotCardTexture(cardOrNull, state = 'idle') {
  const normState = normalizeCardState(state);
  const key = getTarotCacheKey(cardOrNull, normState);
  if (tarotTextureCache.has(key)) {
    return tarotTextureCache.get(key);
  }

  const src = getCachedTarotSourceCanvas(cardOrNull, normState);
  const tex = canvasToTexture(src, {
    srgb: true,
    repeat: false,
    anisotropy: 8,
    generateMipmaps: true,
  });
  tarotTextureCache.set(key, tex);
  return tex;
}

/**
 * Returns a cached PNG data URL for the given tarot card & interaction state.
 *
 * @param {object|null} cardOrNull
 * @param {'idle'|'hover'|'selected'} [state='idle']
 * @returns {string}
 */
export function getTarotCardDataURL(cardOrNull, state = 'idle') {
  const normState = normalizeCardState(state);
  const key = getTarotCacheKey(cardOrNull, normState);
  if (tarotDataURLCache.has(key)) {
    return tarotDataURLCache.get(key);
  }

  const src = getCachedTarotSourceCanvas(cardOrNull, normState);
  const url = src.toDataURL('image/png');
  tarotDataURLCache.set(key, url);
  return url;
}

// ============================================================================
// 8. ACTIVE ITEM ANTIQUE BRONZE ETCHED EMBLEMS (160x160)
// ============================================================================

const itemEmblemCache = new Map();

function drawItemMedallionBase(ctx, size, accentColor) {
  const cx = size * 0.5;
  const cy = size * 0.5;
  const r = size * 0.44;

  // Dark obsidian coin backdrop
  const bg = ctx.createRadialGradient(cx, cy - 8, 6, cx, cy, r);
  bg.addColorStop(0, '#221c16');
  bg.addColorStop(0.7, '#110d0a');
  bg.addColorStop(1, '#080605');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle colored inner ambient glow
  const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, r * 0.85);
  glow.addColorStop(0, accentColor);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.85, 0, Math.PI * 2);
  ctx.fill();

  // Double antique bronze etched ring
  const rimGrad = ctx.createLinearGradient(0, 0, size, size);
  rimGrad.addColorStop(0, '#e8c780');
  rimGrad.addColorStop(0.5, '#9d773c');
  rimGrad.addColorStop(1, '#e8c780');
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 3.0;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(218, 182, 112, 0.42)';
  ctx.lineWidth = 1.1;
  ctx.setLineDash([2.5, 4]);
  ctx.beginPath();
  ctx.arc(cx, cy, r - 6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 4 cardinal micro-diamonds
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    drawDiamond(ctx, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 4, 4, '#edd08d', '#493416', 0.9);
  }
}

/**
 * Generates a cached 160x160 antique bronze etched icon data URL for each active item.
 *
 * @param {string} iconMotif
 * @returns {string}
 */
export function getItemEmblemDataURL(iconMotif) {
  const key = String(iconMotif || 'default');
  if (itemEmblemCache.has(key)) {
    return itemEmblemCache.get(key);
  }

  const size = 160;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  const accentMap = {
    peep_mirror: 'rgba(134, 212, 232, 0.22)',
    nudge_pip: 'rgba(139, 240, 138, 0.22)',
    loaded_six: 'rgba(232, 182, 92, 0.24)',
    curse_pass: 'rgba(232, 62, 52, 0.25)',
    force_reroll: 'rgba(244, 152, 72, 0.24)',
    extra_skull: 'rgba(166, 224, 152, 0.22)',
    even_pliers: 'rgba(255, 110, 48, 0.26)',
    gap_compass: 'rgba(56, 226, 188, 0.22)',
    echo_die: 'rgba(190, 140, 255, 0.28)',
    bone_seal: 'rgba(199, 32, 35, 0.30)',
    ash_banish: 'rgba(217, 70, 47, 0.28)',
    wax_mold: 'rgba(242, 212, 162, 0.28)',
    alchemist_flame: 'rgba(245, 200, 101, 0.30)',
    bell_overdrive: 'rgba(255, 214, 108, 0.32)',
  };
  drawItemMedallionBase(ctx, size, accentMap[key] || 'rgba(212, 174, 102, 0.2)');

  ctx.save();
  switch (key) {
    case 'bone_seal': {
      ctx.translate(cx, cy + 8);
      ctx.rotate(0.36);
      const brass = ctx.createLinearGradient(-30, 0, 30, 0);
      brass.addColorStop(0, '#86502a');
      brass.addColorStop(0.38, '#ffe299');
      brass.addColorStop(0.72, '#af702d');
      brass.addColorStop(1, '#ffcf71');
      ctx.fillStyle = brass;
      ctx.strokeStyle = '#411d12';
      ctx.lineWidth = 3;
      const handle = new Path2D('M-31 7 L-31 -6 Q-7 -16 -9 -29 L-16 -45 Q-19 -62 0 -62 Q19 -62 16 -45 L9 -29 Q7 -16 31 -6 L31 7 Z');
      ctx.fill(handle);
      ctx.stroke(handle);
      ctx.strokeStyle = '#ffdb8d';
      ctx.lineCap = 'round';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-12, -29);
      ctx.lineTo(12, -29);
      ctx.stroke();
      const wax = new Path2D('M-38 10 Q-41 0 -27 -1 Q-18 -12 -6 -7 Q9 -13 21 -5 Q41 -5 39 14 Q45 29 30 34 Q25 49 11 43 Q-4 52 -16 44 Q-33 48 -36 30 Q-47 24 -38 10 Z');
      ctx.fillStyle = '#930d1b';
      ctx.fill(wax);
      ctx.strokeStyle = '#ec5140';
      ctx.lineWidth = 3;
      ctx.stroke(wax);
      ctx.beginPath();
      ctx.ellipse(0, 18, 28, 19, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#560f15';
      ctx.fill();
      ctx.strokeStyle = '#cb322e';
      ctx.stroke();
      ctx.fillStyle = '#ffe3a7';
      ctx.fill(new Path2D('M-13 15 C-23 12 -19 3 -12 9 C-7 5 -3 11 -7 15 L7 15 C3 11 7 5 12 9 C19 3 23 12 13 15 Q24 23 14 26 Q10 31 7 22 H-7 Q-10 31 -14 26 Q-24 23 -13 15 Z'));
      break;
    }
    case 'even_pliers': {
      // Ivory jaws clasp a red four, the shared midpoint of 2 and 6.
      ctx.translate(cx, cy);
      ctx.rotate(0.24);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        const arm = new Path2D('M-30 44 Q-29 20 0 1 L26 -18 Q34 -27 20 -41');
        for (const [ink, width] of [['#231209', 18], ['#b78540', 14], ['#ffe0a4', 8]]) {
          ctx.strokeStyle = ink;
          ctx.lineWidth = width;
          ctx.stroke(arm);
        }
        ctx.strokeStyle = '#bc4332';
        ctx.lineWidth = 10;
        ctx.stroke(new Path2D('M-30 44 Q-28 28 -18 20'));
        drawDiamond(ctx, -30, 44, 6, 6, '#ffd47c', '#44240e', 1.2);
        ctx.restore();
      }
      drawRoundedRectPath(ctx, -16, -50, 32, 32, 5);
      ctx.fillStyle = '#ffe7c3';
      ctx.fill();
      ctx.strokeStyle = '#9d6130';
      ctx.lineWidth = 2;
      ctx.stroke();
      for (const x of [-7, 7]) {
        for (const y of [-41, -27]) {
          ctx.beginPath();
          ctx.arc(x, y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#be2617';
          ctx.fill();
        }
      }
      drawDiamond(ctx, 0, 1, 13, 13, '#972617', '#ffd789', 3);
      drawDiamond(ctx, 0, 1, 5, 5, '#ffbb64', null);
      break;
    }
    case 'gap_compass': {
      // Six marks around the dial, with the needle pointing into the empty notch.
      ctx.translate(cx, cy + 4);
      ctx.strokeStyle = '#dcac58';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(0, -51, 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#092b28';
      ctx.beginPath();
      ctx.arc(0, 0, 45, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      for (let i = 0; i < 6; i++) {
        ctx.rotate(Math.PI / 3);
        if (i !== 0) drawDiamond(ctx, 0, -35, 4, 7, '#f3cd80', null);
      }
      ctx.rotate(Math.PI / 3);
      ctx.shadowBlur = 12;
      ctx.shadowColor = '#56ffd2';
      ctx.fillStyle = '#80ffdf';
      ctx.fill(new Path2D('M0 -41 L11 0 L-11 0 Z'));
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#e6d7b2';
      ctx.fill(new Path2D('M0 30 L11 0 L-11 0 Z'));
      drawDiamond(ctx, 0, 0, 9, 9, '#242219', '#ffcf77', 3);
      break;
    }
    case 'echo_die': {
      drawEtchedIsoDie(ctx, cx, cy, 33, {
        topVal: 1, leftVal: 3, rightVal: 2, tint: '#ebdcff',
        shadeLeft: '#be8cff', shadeRight: '#784bb7', glowColor: '#be8cff',
      });
      ctx.lineCap = 'round';
      for (const angle of [0, Math.PI]) {
        for (const radius of [40, 54]) {
          ctx.beginPath();
          ctx.arc(cx, cy, radius, angle - 0.58, angle + 0.58);
          ctx.strokeStyle = radius === 40 ? '#f4e3ff' : '#be8cff';
          ctx.lineWidth = radius === 40 ? 6 : 4;
          ctx.stroke();
        }
      }
      break;
    }
    case 'ash_banish': {
      // Burning black-wax candle sealing & incinerating a dark tarot corner
      ctx.translate(cx, cy + 8);
      ctx.save();
      ctx.rotate(-0.18);
      drawRoundedRectPath(ctx, -38, -32, 42, 58, 4);
      ctx.fillStyle = '#241816';
      ctx.fill();
      ctx.strokeStyle = '#9c7848';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.restore();
      // Obsidian wax cylinder
      drawRoundedRectPath(ctx, -2, -14, 34, 48, 5);
      ctx.fillStyle = '#1b161a';
      ctx.fill();
      ctx.strokeStyle = '#d9462f';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      // Dripping crimson wax & black flame
      ctx.shadowColor = '#ff5738';
      ctx.shadowBlur = 14;
      ctx.fillStyle = '#e0422b';
      ctx.fill(new Path2D('M15 -14 Q-2 -34 15 -58 Q32 -34 15 -14 Z'));
      ctx.fillStyle = '#ffd080';
      ctx.fill(new Path2D('M15 -18 Q7 -32 15 -44 Q23 -32 15 -18 Z'));
      ctx.shadowBlur = 0;
      drawFourPointStar(ctx, -24, -30, 12, 4, '#ff6844', '#ffe2a6');
      break;
    }
    case 'wax_mold': {
      // Twin ivory-gold ghost die emerging from a warm wax seal mold
      drawEtchedIsoDie(ctx, cx - 18, cy + 8, 30, {
        topVal: 4, leftVal: 2, rightVal: 5, tint: '#fff1d4',
        shadeLeft: '#c9a672', shadeRight: '#8a693f', glowColor: '#f2d4a2',
      });
      ctx.save();
      ctx.globalAlpha = 0.88;
      drawEtchedIsoDie(ctx, cx + 20, cy - 10, 30, {
        topVal: 4, leftVal: 2, rightVal: 5, tint: '#fff9ea',
        shadeLeft: '#f5d9a6', shadeRight: '#b8945e', glowColor: '#ffe7b3',
      });
      ctx.restore();
      drawFourPointStar(ctx, cx + 24, cy - 38, 13, 5, '#ffe7a6', '#ffffff');
      break;
    }
    case 'alchemist_flame': {
      // Crucible chalice turning crimson curse flame into golden starlight
      ctx.translate(cx, cy + 10);
      ctx.fillStyle = '#6f4c28';
      ctx.strokeStyle = '#f2cc7c';
      ctx.lineWidth = 3;
      const bowl = new Path2D('M-36 -6 H36 L24 26 H-24 Z');
      ctx.fill(bowl);
      ctx.stroke(bowl);
      ctx.fillRect(-20, 26, 40, 8);
      ctx.strokeRect(-20, 26, 40, 8);
      ctx.shadowColor = '#f5c865';
      ctx.shadowBlur = 16;
      ctx.fillStyle = '#d93d32';
      ctx.fill(new Path2D('M0 -6 Q-34 -24 -12 -54 Q0 -36 0 -64 Q12 -36 22 -48 Q34 -22 0 -6 Z'));
      ctx.fillStyle = '#ffe184';
      ctx.fill(new Path2D('M0 -10 Q-18 -26 0 -54 Q18 -26 0 -10 Z'));
      ctx.shadowBlur = 0;
      drawFourPointStar(ctx, 0, -48, 15, 6, '#96f7a8', '#fff7cc');
      break;
    }
    case 'bell_overdrive': {
      // Golden resonance bell with double concentric shockwaves
      ctx.translate(cx, cy + 4);
      ctx.shadowColor = '#ffd56a';
      ctx.shadowBlur = 14;
      const bellGrad = ctx.createLinearGradient(-28, -32, 28, 32);
      bellGrad.addColorStop(0, '#9c6c2c');
      bellGrad.addColorStop(0.5, '#ffe59c');
      bellGrad.addColorStop(1, '#a9742c');
      ctx.fillStyle = bellGrad;
      ctx.strokeStyle = '#3a220c';
      ctx.lineWidth = 2.8;
      const bell = new Path2D('M-34 26 Q-24 14 -24 -12 A24 24 0 0 1 24 -12 Q24 14 34 26 Z');
      ctx.fill(bell);
      ctx.stroke(bell);
      ctx.beginPath();
      ctx.arc(0, 32, 8, 0, Math.PI * 2);
      ctx.fillStyle = '#ffdf88';
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineCap = 'round';
      for (const dir of [-1, 1]) {
        for (const r of [36, 48]) {
          ctx.beginPath();
          ctx.arc(0, -4, r, dir > 0 ? -0.6 : Math.PI - 0.6, dir > 0 ? 0.6 : Math.PI + 0.6);
          ctx.strokeStyle = r === 36 ? '#fff2b6' : '#f2b84c';
          ctx.lineWidth = r === 36 ? 4.5 : 3;
          ctx.stroke();
        }
      }
      break;
    }
    case 'red_ink':
    case 'reverse_seal':
    case 'gilded_die':
    case 'frost_die': {
      const palette = {
        red_ink: ['#ff6451', '#ffe2c6', 4],
        reverse_seal: ['#bba2ff', '#e5dbff', 3],
        gilded_die: ['#ffb536', '#fff29c', 6],
        frost_die: ['#68dfff', '#cfffff', 1],
      };
      const [glowColor, tint, topVal] = palette[key];
      drawEtchedIsoDie(ctx, cx, cy, 39, { topVal, tint, glowColor, shadeLeft: glowColor, shadeRight: '#62524c' });
      for (const dir of [-1, 1]) {
        if (key === 'reverse_seal') {
          drawTarotArrow(ctx, cx + dir * 44, cy, 44, dir > 0, tint, glowColor);
        } else {
          drawFourPointStar(ctx, cx + dir * 34, cy - dir * 31, 14, 5, glowColor, tint);
        }
      }
      break;
    }
    case 'peep_mirror': {
      // Cracked ornate bronze hand-mirror with glowing peering pupil
      ctx.translate(cx, cy - 6);
      // Mirror handle
      ctx.fillStyle = '#b48b48';
      ctx.strokeStyle = '#181109';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-6, 36);
      ctx.lineTo(6, 36);
      ctx.lineTo(9, 64);
      ctx.lineTo(-9, 64);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Oval bronze frame & dark glass
      const glassGrad = ctx.createRadialGradient(-8, -10, 4, 0, 0, 40);
      glassGrad.addColorStop(0, '#3a4b52');
      glassGrad.addColorStop(0.6, '#151e22');
      glassGrad.addColorStop(1, '#0a0e10');
      ctx.fillStyle = glassGrad;
      ctx.strokeStyle = '#e5c27a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(0, 0, 32, 40, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Peering ghostly eye inside mirror
      ctx.fillStyle = '#ece8dc';
      ctx.beginPath();
      ctx.moveTo(-22, 0);
      ctx.quadraticCurveTo(0, -18, 22, 0);
      ctx.quadraticCurveTo(0, 18, -22, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0d1417';
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9ef4ff';
      ctx.beginPath();
      ctx.arc(2.5, -2.5, 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Jagged glass crack across mirror surface
      ctx.strokeStyle = 'rgba(230, 245, 250, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-22, -26);
      ctx.lineTo(-6, -8);
      ctx.lineTo(4, 10);
      ctx.lineTo(22, 22);
      ctx.moveTo(-6, -8);
      ctx.lineTo(18, -18);
      ctx.stroke();
      break;
    }

    case 'nudge_pip': {
      // Tilted bone die being gently nudged by a slender skeletal finger
      drawEtchedIsoDie(ctx, cx + 14, cy + 4, 28, {
        topVal: 4,
        leftVal: 3,
        rightVal: 5,
        glowColor: '#8bf08a',
        tilt: 0.22,
      });

      // Motion nudge arcs
      ctx.strokeStyle = '#98f296';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx + 14, cy + 4, 38, -Math.PI * 0.72, -Math.PI * 0.24);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + 42, cy - 22);
      ctx.lineTo(cx + 45, cy - 12);
      ctx.lineTo(cx + 35, cy - 14);
      ctx.stroke();

      // Slender skeletal finger reaching in from left
      ctx.save();
      ctx.translate(cx - 50, cy + 16);
      ctx.rotate(-0.22);
      const segs = [[0, 0, 22, 0, 6.2], [22, 0, 42, -2, 5.2], [42, -2, 58, -4, 4.2]];
      for (const [x0, y0, x1, y1, w] of segs) {
        ctx.fillStyle = '#e2d5b7';
        ctx.strokeStyle = '#18120c';
        ctx.lineWidth = 1.8;
        drawRoundedRectPath(ctx, x0, y0 - w * 0.5, x1 - x0, w, w * 0.5);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      break;
    }

    case 'loaded_six': {
      // Six-pip die receiving glistening droplets of molten lead
      drawEtchedIsoDie(ctx, cx, cy + 18, 30, {
        topVal: 6,
        leftVal: 6,
        rightVal: 6,
        tint: '#dbd0b4',
        glowColor: '#e6b85c',
        tilt: 0,
      });

      // Small iron ladle spout upper-left pouring glowing molten lead drops
      ctx.fillStyle = '#60646b';
      ctx.strokeStyle = '#141518';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 52, cy - 38);
      ctx.lineTo(cx - 12, cy - 30);
      ctx.lineTo(cx - 8, cy - 22);
      ctx.lineTo(cx - 48, cy - 24);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Glowing molten droplets falling onto die crown
      ctx.shadowColor = '#ffd06b';
      ctx.shadowBlur = 10;
      const drops = [[cx - 6, cy - 16, 4.2], [cx - 2, cy - 4, 5.2], [cx + 6, cy - 24, 3.0]];
      for (const [dx, dy, dr] of drops) {
        const g = ctx.createRadialGradient(dx - 1, dy - 1, 0.5, dx, dy, dr);
        g.addColorStop(0, '#fff2c2');
        g.addColorStop(0.5, '#c4c7ce');
        g.addColorStop(1, '#4f5259');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(dx, dy - dr * 1.4);
        ctx.quadraticCurveTo(dx + dr, dy, dx, dy + dr);
        ctx.quadraticCurveTo(dx - dr, dy, dx, dy - dr * 1.4);
        ctx.fill();
      }
      break;
    }

    case 'curse_pass': {
      // Blood-stained skeletal/gaunt hand pushing forward a crimson cursed tarot card
      ctx.save();
      ctx.translate(cx + 16, cy - 8);
      ctx.rotate(0.18);
      ctx.shadowColor = '#ff4336';
      ctx.shadowBlur = 14;
      ctx.fillStyle = '#24080a';
      ctx.strokeStyle = '#ff5444';
      ctx.lineWidth = 2.4;
      drawRoundedRectPath(ctx, -20, -32, 40, 60, 5);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      drawDiamond(ctx, 0, -2, 9, 14, '#d92820', '#f0c57e', 1.2);
      ctx.restore();

      // Blood-stained pushing hand from lower-left
      ctx.save();
      ctx.translate(cx - 20, cy + 20);
      ctx.rotate(-0.35);
      ctx.fillStyle = '#d6c5a4';
      ctx.strokeStyle = '#190f0a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-36, 12);
      ctx.lineTo(-8, -6);
      ctx.lineTo(18, -14);
      ctx.lineTo(24, -6);
      ctx.lineTo(4, 4);
      ctx.lineTo(22, 6);
      ctx.lineTo(20, 14);
      ctx.lineTo(-10, 18);
      ctx.lineTo(-36, 26);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Crimson blood stains on fingertips
      ctx.fillStyle = 'rgba(182, 24, 20, 0.85)';
      ctx.beginPath();
      ctx.arc(16, -9, 5, 0, Math.PI * 2);
      ctx.arc(16, 9, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'force_reroll': {
      // Dramatic overturning fractured skull with chaotic swirl shockwaves
      ctx.save();
      ctx.strokeStyle = '#f0a652';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      for (let i = 0; i < 2; i++) {
        const startA = i * Math.PI + 0.35;
        ctx.beginPath();
        ctx.arc(cx, cy, 48, startA, startA + 1.85);
        ctx.stroke();
        // Arrowhead on swirl
        const endA = startA + 1.85;
        const ex = cx + Math.cos(endA) * 48;
        const ey = cy + Math.sin(endA) * 48;
        drawDiamond(ctx, ex, ey, 4.5, 4.5, '#ffd485', null);
      }
      ctx.restore();

      ctx.save();
      ctx.translate(cx, cy + 2);
      ctx.rotate(-0.32);
      drawEngravedSkull(ctx, 0, 0, 0.56, {
        boneLight: '#ece0c4',
        boneMid: '#bea984',
        boneDark: '#6b573f',
        eyeGlow: '#ff7040',
        grin: true,
        cracked: true,
      });
      ctx.restore();
      break;
    }

    case 'extra_skull': {
      // Twin overlapping cracked skulls (offset silhouette)
      ctx.save();
      ctx.translate(cx - 18, cy - 8);
      ctx.rotate(-0.14);
      drawEngravedSkull(ctx, 0, 0, 0.48, {
        boneLight: '#cfc1a2',
        boneMid: '#9c8b6e',
        boneDark: '#594b38',
        eyeGlow: '#78e688',
        grin: true,
        cracked: true,
      });
      ctx.restore();

      ctx.save();
      ctx.translate(cx + 16, cy + 12);
      ctx.rotate(0.12);
      drawEngravedSkull(ctx, 0, 0, 0.54, {
        boneLight: '#eee2c6',
        boneMid: '#c4b18e',
        boneDark: '#6e5c42',
        eyeGlow: '#a6ff9e',
        grin: true,
        cracked: true,
      });
      ctx.restore();
      break;
    }

    default: {
      drawEtchedIsoDie(ctx, cx, cy, 30, {
        topVal: 4,
        leftVal: 5,
        rightVal: 6,
        glowColor: '#e6c278',
      });
      break;
    }
  }
  ctx.restore();

  const url = canvas.toDataURL('image/png');
  itemEmblemCache.set(key, url);
  return url;
}
