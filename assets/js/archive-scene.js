/**
 * EveryDayGame — Three.js Spatial 3D Frosted-Glass Archive Engine
 * Architectural filing cabinet / hanging-dossier corridor with spring physics,
 * velocity-driven traveling wave undulation, staggered index tabs, and pull-out focus.
 */

import * as THREE from "../vendor/three.module.min.js";
import { formatDateMonth, resolveGameAsset } from "./utils.js";

const SLAB_W = 3.36;
const SLAB_H = 2.16;
const SLAB_D = 0.058;

const TAB_W = 0.78;
const TAB_H = 0.22;
const TAB_D = 0.044;

const BASE_SPACING = 1.08;
const FACE_CANVAS_W = 1024;
const FACE_CANVAS_H = 656;
const TAB_CANVAS_W = 256;
const TAB_CANVAS_H = 76;

const THEMES = {
  dark: {
    bg: 0x13110f,
    fog: 0x13110f,
    fogDensity: 0.055,
    ground: 0x151311,
    railPrimary: 0x746557,
    railPrimaryOpacity: 0.34,
    railSecondary: 0x4b423a,
    railSecondaryOpacity: 0.2,
    tickColor: 0x5c5147,
    tickOpacity: 0.24,
    ambientColor: 0xebe2d7,
    ambientIntensity: 0.78,
    keyColor: 0xfff3e4,
    keyIntensity: 1.55,
    rimColor: 0xb89b7e,
    rimIntensity: 1.25,
    fillColor: 0x998b7c,
    fillIntensity: 0.62,
    dustColor: 0xcab8a4,
    dustOpacity: 0.36,
    slabColor: 0x24201c,
    tabColor: 0x2c2722,
    edgeIdle: 0x6f655c,
    edgeFocus: 0xf1ece4,
    edgeHover: 0xc2ae98,
    faceEmissiveIntensity: 0.62,
    tabEmissiveIntensity: 0.58,
    shadowTint: "rgba(184, 163, 141, 0.065)",
    shadowEdge: "rgba(184, 163, 141, 0.015)",
    canvas: {
      bgTop: "rgba(44, 39, 34, 0.80)",
      bgBottom: "rgba(21, 19, 17, 0.88)",
      sheenStart: "rgba(255, 248, 238, 0.14)",
      sheenMid: "rgba(214, 192, 168, 0.045)",
      sheenEnd: "rgba(255, 248, 238, 0.0)",
      frame: "rgba(241, 236, 228, 0.16)",
      frameStrong: "rgba(241, 236, 228, 0.32)",
      divider: "rgba(241, 236, 228, 0.12)",
      textPrimary: "#F1ECE4",
      textSecondary: "#ABA296",
      textMuted: "#746C63",
      accent: "#B8A38D",
      accentDim: "#8F7B68",
      ghost: "rgba(241, 236, 228, 0.055)",
      pillBg: "rgba(241, 236, 228, 0.06)",
      pillBorder: "rgba(241, 236, 228, 0.18)",
      coverPlaceholderBg: "#1D1A17",
      tabBg: "#2B2621",
      tabTopLine: "rgba(255, 248, 238, 0.22)",
      tabText: "#EAE2D7",
    },
  },
  light: {
    bg: 0xe5e0d7,
    fog: 0xe5e0d7,
    fogDensity: 0.05,
    ground: 0xded8ce,
    railPrimary: 0x7e7062,
    railPrimaryOpacity: 0.34,
    railSecondary: 0xa4988b,
    railSecondaryOpacity: 0.24,
    tickColor: 0x8f8275,
    tickOpacity: 0.24,
    ambientColor: 0xfffdf9,
    ambientIntensity: 1.08,
    keyColor: 0xfff8ee,
    keyIntensity: 1.32,
    rimColor: 0xa99784,
    rimIntensity: 0.85,
    fillColor: 0xdfd6cb,
    fillIntensity: 0.65,
    dustColor: 0x776859,
    dustOpacity: 0.24,
    slabColor: 0xf4efe8,
    tabColor: 0xebe4da,
    edgeIdle: 0x9b9084,
    edgeFocus: 0x1e1b18,
    edgeHover: 0x6b5c4e,
    faceEmissiveIntensity: 0.46,
    tabEmissiveIntensity: 0.44,
    shadowTint: "rgba(78, 68, 59, 0.075)",
    shadowEdge: "rgba(78, 68, 59, 0.01)",
    canvas: {
      bgTop: "rgba(252, 249, 244, 0.84)",
      bgBottom: "rgba(232, 225, 215, 0.90)",
      sheenStart: "rgba(255, 255, 255, 0.78)",
      sheenMid: "rgba(255, 253, 248, 0.24)",
      sheenEnd: "rgba(255, 255, 255, 0.0)",
      frame: "rgba(32, 28, 24, 0.14)",
      frameStrong: "rgba(32, 28, 24, 0.28)",
      divider: "rgba(32, 28, 24, 0.11)",
      textPrimary: "#1A1816",
      textSecondary: "#5A524A",
      textMuted: "#877E74",
      accent: "#7A6A5B",
      accentDim: "#4E443B",
      ghost: "rgba(32, 28, 24, 0.052)",
      pillBg: "rgba(32, 28, 24, 0.045)",
      pillBorder: "rgba(32, 28, 24, 0.16)",
      coverPlaceholderBg: "#E6DFD5",
      tabBg: "#EFE9E0",
      tabTopLine: "rgba(255, 255, 255, 0.85)",
      tabText: "#231F1B",
    },
  },
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawTrackedText(ctx, text, x, y, tracking = 0, align = "left") {
  const str = String(text ?? "");
  if (!tracking) {
    ctx.textAlign = align;
    ctx.fillText(str, x, y);
    return;
  }
  const chars = Array.from(str);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalWidth =
    widths.reduce((acc, w) => acc + w, 0) + tracking * Math.max(0, chars.length - 1);

  let cursorX = x;
  if (align === "center") cursorX = x - totalWidth / 2;
  else if (align === "right") cursorX = x - totalWidth;

  const prevAlign = ctx.textAlign;
  ctx.textAlign = "left";
  for (let i = 0; i < chars.length; i += 1) {
    ctx.fillText(chars[i], cursorX, y);
    cursorX += widths[i] + tracking;
  }
  ctx.textAlign = prevAlign;
}

function truncateText(ctx, text, maxWidth) {
  const str = String(text ?? "");
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = str;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function createSoftDiscTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.35, "rgba(255, 255, 255, 0.5)");
  grad.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createFloorGlowTexture(themeName) {
  const palette = THEMES[themeName] || THEMES.dark;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(128, 128, 6, 128, 128, 126);
  grad.addColorStop(0, palette.shadowTint);
  grad.addColorStop(0.55, palette.shadowEdge);
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export class ArchiveScene {
  constructor({
    canvas,
    items = [],
    theme = "dark",
    initialIndex = 0,
    onActiveChange,
    onSelectActive,
    onUnsupported,
  }) {
    this.canvas = canvas;
    this.items = items;
    this.themeName = theme === "light" ? "light" : "dark";
    this.onActiveChange = onActiveChange;
    this.onSelectActive = onSelectActive;
    this.onUnsupported = onUnsupported;

    this.maxIndex = Math.max(0, items.length - 1);
    const startIdx = clamp(initialIndex, 0, this.maxIndex);

    // Physics state
    this.activeIndex = startIdx;
    this.targetIndex = startIdx;
    this.targetPos = startIdx;
    this.currentPos = startIdx;
    this.velocity = 0;
    this.wavePhase = 0;
    this.waveEnergy = 0;
    this.extractBoost = 0;
    this.elapsedTime = 0;

    // Interaction state
    this.isPointerDown = false;
    this.isDragging = false;
    this.pointerDownX = 0;
    this.pointerDownY = 0;
    this.dragStartPos = startIdx;
    this.hoveredIndex = -1;
    this.mouseNdc = new THREE.Vector2(0, 0);
    this.smoothParallax = new THREE.Vector2(0, 0);
    this.wheelAccum = 0;
    this.wheelResetTimer = null;

    // Lifecycle
    this.supported = true;
    this.pausedByApp = false;
    this.rafId = null;
    this.lastFrameTime = 0;
    this.isMobile = window.innerWidth < 960;
    this.reducedMotion =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || false;

    // Theme color transition targets
    const initTheme = THEMES[this.themeName];
    this.bgTargetColor = new THREE.Color(initTheme.bg);
    this.fogTargetColor = new THREE.Color(initTheme.fog);

    // Three.js containers
    this.dossiers = [];
    this.pickableMeshes = [];
    this.raycaster = new THREE.Raycaster();
    this.tempColor = new THREE.Color();
    this.edgeIdleColor = new THREE.Color(initTheme.edgeIdle);
    this.edgeFocusColor = new THREE.Color(initTheme.edgeFocus);
    this.edgeHoverColor = new THREE.Color(initTheme.edgeHover);

    this.initWebGL();
  }

  initWebGL() {
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      this.supported = false;
      this.onUnsupported?.();
      return;
    }

    const palette = THEMES[this.themeName];
    this.maxAnisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(palette.bg);
    this.scene.fog = new THREE.FogExp2(palette.fog, palette.fogDensity);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 80);
    this.cameraBasePos = new THREE.Vector3();
    this.cameraLookAt = new THREE.Vector3();

    this.setupLights();
    this.setupEnvironment();
    this.setupSharedGeometries();
    this.buildDossiers();
    this.handleResize();
    this.bindEvents();
    this.startLoop();
  }

  setupLights() {
    const p = THEMES[this.themeName];

    this.ambientLight = new THREE.AmbientLight(p.ambientColor, p.ambientIntensity);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight(p.keyColor, p.keyIntensity);
    this.keyLight.position.set(5.5, 8.5, 7.5);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(p.rimColor, p.rimIntensity);
    this.rimLight.position.set(-6.5, 5.0, -9.0);
    this.scene.add(this.rimLight);

    this.fillLight = new THREE.PointLight(p.fillColor, p.fillIntensity, 16, 1.5);
    this.fillLight.position.set(1.6, 2.5, 4.4);
    this.scene.add(this.fillLight);
  }

  setupEnvironment() {
    const p = THEMES[this.themeName];

    // Studio floor plane
    const groundGeo = new THREE.PlaneGeometry(110, 110);
    this.groundMat = new THREE.MeshStandardMaterial({
      color: p.ground,
      roughness: 0.94,
      metalness: 0.04,
    });
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.position.set(0, -1.68, -14);
    this.scene.add(this.groundMesh);

    // Parallel architectural guide rails
    const primaryRailPositions = [
      -1.88, -1.64, 7.5, -1.88, -1.64, -46,
      1.88, -1.64, 7.5, 1.88, -1.64, -46,
    ];
    const primaryRailGeo = new THREE.BufferGeometry();
    primaryRailGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(primaryRailPositions, 3)
    );
    this.primaryRailMat = new THREE.LineBasicMaterial({
      color: p.railPrimary,
      transparent: true,
      opacity: p.railPrimaryOpacity,
    });
    this.scene.add(new THREE.LineSegments(primaryRailGeo, this.primaryRailMat));

    const secondaryRailPositions = [
      0, -1.65, 7.5, 0, -1.65, -46,
      -3.45, -1.65, 7.5, -3.45, -1.65, -46,
      3.45, -1.65, 7.5, 3.45, -1.65, -46,
    ];
    const secondaryRailGeo = new THREE.BufferGeometry();
    secondaryRailGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(secondaryRailPositions, 3)
    );
    this.secondaryRailMat = new THREE.LineBasicMaterial({
      color: p.railSecondary,
      transparent: true,
      opacity: p.railSecondaryOpacity,
    });
    this.scene.add(new THREE.LineSegments(secondaryRailGeo, this.secondaryRailMat));

    // Gliding transverse architectural cross-ticks along the rack floor
    const tickVerts = [];
    for (let i = -5; i <= 38; i += 1) {
      const z = -i * BASE_SPACING;
      // Outer left & right precision tick notches
      tickVerts.push(-2.06, -1.64, z, -1.72, -1.64, z);
      tickVerts.push(1.72, -1.64, z, 2.06, -1.64, z);
      // Faint full-width datum every 3rd slot
      if (i % 3 === 0) {
        tickVerts.push(-1.88, -1.65, z, 1.88, -1.65, z);
      }
    }
    const tickGeo = new THREE.BufferGeometry();
    tickGeo.setAttribute("position", new THREE.Float32BufferAttribute(tickVerts, 3));
    this.tickMat = new THREE.LineBasicMaterial({
      color: p.tickColor,
      transparent: true,
      opacity: p.tickOpacity,
    });
    this.floorTicks = new THREE.LineSegments(tickGeo, this.tickMat);
    this.scene.add(this.floorTicks);

    // Subtle grounding reflection / shadow plane beneath focused dossier
    this.floorGlowTex = createFloorGlowTexture(this.themeName);
    this.floorGlowMat = new THREE.MeshBasicMaterial({
      map: this.floorGlowTex,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.floorGlow = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 5.2), this.floorGlowMat);
    this.floorGlow.rotation.x = -Math.PI / 2;
    this.floorGlow.position.set(0, -1.65, -0.45);
    this.scene.add(this.floorGlow);

    // Sparse slow-drifting warm architectural dust motes
    const dustCount = 92;
    const dustPositions = new Float32Array(dustCount * 3);
    this.dustSeeds = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i += 1) {
      const x = (Math.random() - 0.5) * 14;
      const y = -1.1 + Math.random() * 5.8;
      const z = -22 + Math.random() * 27;
      dustPositions[i * 3] = x;
      dustPositions[i * 3 + 1] = y;
      dustPositions[i * 3 + 2] = z;

      this.dustSeeds[i * 3] = Math.random() * Math.PI * 2;
      this.dustSeeds[i * 3 + 1] = 0.2 + Math.random() * 0.5;
      this.dustSeeds[i * 3 + 2] = 0.04 + Math.random() * 0.09;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));

    this.dustTexture = createSoftDiscTexture();
    this.dustMat = new THREE.PointsMaterial({
      color: p.dustColor,
      map: this.dustTexture,
      size: 0.085,
      transparent: true,
      opacity: p.dustOpacity,
      depthWrite: false,
      blending: this.themeName === "dark" ? THREE.AdditiveBlending : THREE.NormalBlending,
      sizeAttenuation: true,
    });
    this.dustPoints = new THREE.Points(dustGeo, this.dustMat);
    this.scene.add(this.dustPoints);
  }

  setupSharedGeometries() {
    this.slabGeo = new THREE.BoxGeometry(SLAB_W, SLAB_H, SLAB_D);
    this.slabEdgeGeo = new THREE.EdgesGeometry(this.slabGeo);
    this.frontPlaneGeo = new THREE.PlaneGeometry(SLAB_W - 0.04, SLAB_H - 0.04);

    this.tabGeo = new THREE.BoxGeometry(TAB_W, TAB_H, TAB_D);
    this.tabEdgeGeo = new THREE.EdgesGeometry(this.tabGeo);
    this.tabPlaneGeo = new THREE.PlaneGeometry(TAB_W - 0.03, TAB_H - 0.03);
  }

  buildDossiers() {
    const p = THEMES[this.themeName];

    this.items.forEach((item, index) => {
      const group = new THREE.Group();
      group.userData.dossierIndex = index;

      // Translucent frosted acrylic slab body
      const slabMat = new THREE.MeshPhysicalMaterial({
        color: p.slabColor,
        roughness: 0.24,
        metalness: 0.06,
        clearcoat: 0.62,
        clearcoatRoughness: 0.22,
        transparent: true,
        opacity: 0.86,
      });
      const slabMesh = new THREE.Mesh(this.slabGeo, slabMat);
      slabMesh.userData.dossierIndex = index;
      group.add(slabMesh);

      // Crisp perimeter hairline glow border
      const edgeMat = new THREE.LineBasicMaterial({
        color: p.edgeIdle,
        transparent: true,
        opacity: 0.56,
      });
      const edgeLines = new THREE.LineSegments(this.slabEdgeGeo, edgeMat);
      edgeLines.scale.set(1.001, 1.001, 1.01);
      group.add(edgeLines);

      // High-DPI Procedural Front Face CanvasTexture
      const faceCanvas = document.createElement("canvas");
      faceCanvas.width = FACE_CANVAS_W;
      faceCanvas.height = FACE_CANVAS_H;
      const faceTexture = new THREE.CanvasTexture(faceCanvas);
      faceTexture.colorSpace = THREE.SRGBColorSpace;
      faceTexture.anisotropy = this.maxAnisotropy;

      const frontMat = new THREE.MeshStandardMaterial({
        map: faceTexture,
        emissiveMap: faceTexture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: p.faceEmissiveIntensity,
        roughness: 0.36,
        metalness: 0.04,
        transparent: true,
        opacity: 1,
      });
      const frontMesh = new THREE.Mesh(this.frontPlaneGeo, frontMat);
      frontMesh.position.z = SLAB_D / 2 + 0.002;
      frontMesh.userData.dossierIndex = index;
      group.add(frontMesh);

      // Staggered Top Index Tab (cycles across 4 clean horizontal tracks)
      const tabTrack = index % 4;
      const tabX = -SLAB_W / 2 + TAB_W / 2 + 0.12 + tabTrack * 0.78;
      const tabY = SLAB_H / 2 + TAB_H / 2 - 0.005;

      const tabMat = new THREE.MeshPhysicalMaterial({
        color: p.tabColor,
        roughness: 0.26,
        metalness: 0.06,
        clearcoat: 0.55,
        clearcoatRoughness: 0.22,
        transparent: true,
        opacity: 0.9,
      });
      const tabMesh = new THREE.Mesh(this.tabGeo, tabMat);
      tabMesh.position.set(tabX, tabY, -0.003);
      tabMesh.userData.dossierIndex = index;
      group.add(tabMesh);

      const tabEdgeMat = new THREE.LineBasicMaterial({
        color: p.edgeIdle,
        transparent: true,
        opacity: 0.58,
      });
      const tabEdgeLines = new THREE.LineSegments(this.tabEdgeGeo, tabEdgeMat);
      tabEdgeLines.position.copy(tabMesh.position);
      tabEdgeLines.scale.set(1.003, 1.003, 1.02);
      group.add(tabEdgeLines);

      const tabCanvas = document.createElement("canvas");
      tabCanvas.width = TAB_CANVAS_W;
      tabCanvas.height = TAB_CANVAS_H;
      const tabTexture = new THREE.CanvasTexture(tabCanvas);
      tabTexture.colorSpace = THREE.SRGBColorSpace;
      tabTexture.anisotropy = this.maxAnisotropy;

      const tabFaceMat = new THREE.MeshStandardMaterial({
        map: tabTexture,
        emissiveMap: tabTexture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: p.tabEmissiveIntensity,
        roughness: 0.36,
        metalness: 0.04,
        transparent: true,
        opacity: 1,
      });
      const tabFaceMesh = new THREE.Mesh(this.tabPlaneGeo, tabFaceMat);
      tabFaceMesh.position.set(tabX, tabY, TAB_D / 2 - 0.001);
      tabFaceMesh.userData.dossierIndex = index;
      group.add(tabFaceMesh);

      this.scene.add(group);
      this.pickableMeshes.push(slabMesh, frontMesh, tabMesh, tabFaceMesh);

      const dossier = {
        index,
        item,
        group,
        slabMat,
        edgeMat,
        frontMat,
        tabMat,
        tabEdgeMat,
        tabFaceMat,
        faceCanvas,
        faceTexture,
        tabCanvas,
        tabTexture,
        coverImage: null,
        hoverAmount: 0,
      };

      this.renderDossierFace(dossier);
      this.renderDossierTab(dossier);

      // Async load cover image for real published games
      if (item.kind === "game" && item.game?.cover) {
        const imgUrl = resolveGameAsset(item.game.slug, item.game.cover);
        const img = new Image();
        if (/^https?:\/\//i.test(imgUrl)) {
          img.crossOrigin = "anonymous";
        }
        img.decoding = "async";
        img.onload = () => {
          dossier.coverImage = img;
          this.renderDossierFace(dossier);
        };
        img.src = imgUrl;
      }

      this.dossiers.push(dossier);
    });
  }

  renderDossierTab(dossier) {
    const c = THEMES[this.themeName].canvas;
    const ctx = dossier.tabCanvas.getContext("2d");
    const w = TAB_CANVAS_W;
    const h = TAB_CANVAS_H;

    ctx.clearRect(0, 0, w, h);

    // Subtle frosted fill
    ctx.fillStyle = c.tabBg;
    ctx.fillRect(0, 0, w, h);

    // Top specular line
    ctx.fillStyle = c.tabTopLine;
    ctx.fillRect(0, 0, w, 2);

    // Small architectural indicator dot for published game
    const isGame = dossier.item.kind === "game";
    if (isGame) {
      ctx.fillStyle = c.accent;
      ctx.beginPath();
      ctx.arc(36, h / 2 + 1, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp monospace tab index label
    ctx.fillStyle = c.tabText;
    ctx.font = `500 28px "JetBrains Mono", "SFMono-Regular", Consolas, monospace`;
    ctx.textBaseline = "middle";
    drawTrackedText(
      ctx,
      dossier.item.tabCode,
      isGame ? w / 2 + 10 : w / 2,
      h / 2 + 2,
      4.5,
      "center"
    );

    dossier.tabTexture.needsUpdate = true;
  }

  renderDossierFace(dossier) {
    const c = THEMES[this.themeName].canvas;
    const ctx = dossier.faceCanvas.getContext("2d");
    const w = FACE_CANVAS_W;
    const h = FACE_CANVAS_H;

    ctx.clearRect(0, 0, w, h);

    // 1. Frosted acrylic diagonal gradient base
    const baseGrad = ctx.createLinearGradient(0, 0, w * 0.85, h);
    baseGrad.addColorStop(0, c.bgTop);
    baseGrad.addColorStop(1, c.bgBottom);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. Frosted glass diagonal specular sheen & subtle refraction band
    const sheenGrad = ctx.createLinearGradient(0, 0, w * 0.65, h * 0.72);
    sheenGrad.addColorStop(0, c.sheenStart);
    sheenGrad.addColorStop(0.42, c.sheenMid || c.sheenEnd);
    sheenGrad.addColorStop(1, c.sheenEnd);
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(0, 0, w, h);

    // Delicate diagonal glass highlight streak
    ctx.save();
    const streakGrad = ctx.createLinearGradient(w * 0.12, 0, w * 0.56, h * 0.82);
    streakGrad.addColorStop(0, "rgba(255, 250, 244, 0)");
    streakGrad.addColorStop(0.46, c.sheenMid || c.sheenStart);
    streakGrad.addColorStop(0.52, c.sheenStart);
    streakGrad.addColorStop(0.58, c.sheenMid || c.sheenStart);
    streakGrad.addColorStop(1, "rgba(255, 250, 244, 0)");
    ctx.fillStyle = streakGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // 3. Outer precision 1px framing & corner registration marks
    const pad = 28;
    ctx.strokeStyle = c.frame;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

    // Corner L-brackets
    const tick = 14;
    ctx.strokeStyle = c.frameStrong;
    ctx.lineWidth = 2;
    const corners = [
      [pad, pad, 1, 1],
      [w - pad, pad, -1, 1],
      [pad, h - pad, 1, -1],
      [w - pad, h - pad, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * tick, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * tick);
      ctx.stroke();
    }

    if (dossier.item.kind === "game") {
      this.drawPublishedGameFace(ctx, dossier, c, w, h, pad);
    } else {
      this.drawOpenSlotFace(ctx, dossier, c, w, h, pad);
    }

    dossier.faceTexture.needsUpdate = true;
  }

  drawOpenSlotFace(ctx, dossier, c, w, h, pad) {
    const { item } = dossier;
    const innerLeft = pad + 32;
    const innerRight = w - pad - 32;

    // Monumental faint architectural ghost number watermark
    ctx.save();
    ctx.fillStyle = c.ghost;
    ctx.font = `300 240px "JetBrains Mono", "SFMono-Regular", Consolas, monospace`;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "right";
    ctx.fillText(item.tabCode, innerRight + 10, 338);
    ctx.restore();

    // Header bar
    ctx.fillStyle = c.accent;
    ctx.font = `500 21px "JetBrains Mono", "SFMono-Regular", Consolas, monospace`;
    ctx.textBaseline = "middle";
    drawTrackedText(ctx, `ARCHIVE // ${item.displayCode}`, innerLeft, pad + 42, 3.2, "left");

    // Status pill on top-right
    const pillLabel = item.isFirstOpen ? "FIRST SLOT" : "OPEN SLOT";
    const pillW = 148;
    const pillH = 34;
    const pillX = innerRight - pillW;
    const pillY = pad + 42 - pillH / 2;
    roundRectPath(ctx, pillX, pillY, pillW, pillH, 17);
    ctx.fillStyle = c.pillBg;
    ctx.fill();
    ctx.strokeStyle = c.pillBorder;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = c.textSecondary;
    ctx.font = `500 15px "JetBrains Mono", "SFMono-Regular", Consolas, monospace`;
    drawTrackedText(ctx, pillLabel, pillX + pillW / 2, pad + 43, 2.2, "center");

    // Header divider hairline
    ctx.strokeStyle = c.divider;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(innerLeft, pad + 78);
    ctx.lineTo(innerRight, pad + 78);
    ctx.stroke();

    // Architectural Geometric Wireframe Mark (Left Column)
    const cx = 236;
    const cy = 332;
    ctx.save();
    ctx.strokeStyle = c.frameStrong;
    ctx.lineWidth = 1.3;

    // Outer precision circle
    ctx.beginPath();
    ctx.arc(cx, cy, 108, 0, Math.PI * 2);
    ctx.stroke();

    // Middle dashed architectural ring
    ctx.save();
    ctx.setLineDash([4, 7]);
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, 74, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Subtle per-slot architectural geometry motif
    const variant = item.slotNumber % 4;
    ctx.strokeStyle = c.frame;
    ctx.lineWidth = 1.2;
    if (variant === 1) {
      ctx.strokeRect(cx - 52, cy - 52, 104, 104);
    } else if (variant === 2) {
      ctx.beginPath();
      ctx.moveTo(cx, cy - 64);
      ctx.lineTo(cx + 64, cy);
      ctx.lineTo(cx, cy + 64);
      ctx.lineTo(cx - 64, cy);
      ctx.closePath();
      ctx.stroke();
    } else if (variant === 3) {
      ctx.beginPath();
      ctx.arc(cx, cy, 42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeRect(cx - 72, cy - 30, 144, 60);
    } else {
      ctx.beginPath();
      ctx.arc(cx - 24, cy, 46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + 24, cy, 46, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Crosshair axes
    ctx.strokeStyle = c.divider;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx - 134, cy);
    ctx.lineTo(cx + 134, cy);
    ctx.moveTo(cx, cy - 134);
    ctx.lineTo(cx, cy + 134);
    ctx.stroke();

    // Center registration dot
    ctx.fillStyle = c.accent;
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Editorial Typography Block (Right Column)
    const textX = 424;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    ctx.fillStyle = c.textMuted;
    ctx.font = `500 16px "JetBrains Mono", "SFMono-Regular", Consolas, monospace`;
    drawTrackedText(ctx, "STATUS · AWAITING IDEA", textX, 248, 2.5, "left");

    ctx.fillStyle = c.textPrimary;
    ctx.font = `500 56px "Inter", "PingFang SC", "Microsoft YaHei UI", sans-serif`;
    ctx.fillText(item.isFirstOpen ? "虚位以待" : "待录入档案", textX, 326);

    // Subtle sepia bar
    ctx.fillStyle = c.accent;
    ctx.fillRect(textX, 354, 58, 2.5);

    ctx.fillStyle = c.textSecondary;
    ctx.font = `400 22px "Inter", "PingFang SC", "Microsoft YaHei UI", sans-serif`;
    ctx.fillText(
      item.isFirstOpen
        ? "一号展位 · 等待第一个网友脑洞落地"
        : `编号 ${item.displayCode} · 开放认领中的脑洞档案`,
      textX,
      406
    );

    ctx.fillStyle = c.textMuted;
    ctx.font = `400 19px "Inter", "PingFang SC", "Microsoft YaHei UI", sans-serif`;
    ctx.fillText("收集网友脑洞 · MIT 公益开源实现", textX, 444);

    // Footer divider & architectural stamp
    const footLineY = h - pad - 68;
    ctx.strokeStyle = c.divider;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(innerLeft, footLineY);
    ctx.lineTo(innerRight, footLineY);
    ctx.stroke();

    ctx.fillStyle = c.textMuted;
    ctx.font = `500 15px "JetBrains Mono", "SFMono-Regular", Consolas, monospace`;
    ctx.textBaseline = "middle";
    drawTrackedText(ctx, "EVERYDAYGAME ARCHIVE", innerLeft, footLineY + 34, 2.8, "left");
    drawTrackedText(ctx, "MIT LICENSE · STATIC HTML", innerRight, footLineY + 34, 2.2, "right");
  }

  drawPublishedGameFace(ctx, dossier, c, w, h, pad) {
    const { item, coverImage } = dossier;
    const game = item.game;
    const innerLeft = pad + 28;
    const innerRight = w - pad - 28;

    // Header strip
    ctx.fillStyle = c.accent;
    ctx.font = `500 20px "JetBrains Mono", "SFMono-Regular", Consolas, monospace`;
    ctx.textBaseline = "middle";
    drawTrackedText(ctx, `FILE // ${item.displayCode}`, innerLeft, pad + 38, 3.0, "left");

    const sourceMeta = [
      game.inspiration?.platform || "",
      formatDateMonth(game.createdAt),
    ]
      .filter(Boolean)
      .join(" · ");
    if (sourceMeta) {
      ctx.fillStyle = c.textMuted;
      ctx.font = `500 17px "JetBrains Mono", "PingFang SC", sans-serif`;
      ctx.textAlign = "right";
      ctx.fillText(sourceMeta, innerRight, pad + 39);
    }

    // Cover viewport frame
    const imgX = innerLeft;
    const imgY = pad + 72;
    const imgW = innerRight - innerLeft;
    const imgH = 426;

    ctx.save();
    roundRectPath(ctx, imgX, imgY, imgW, imgH, 8);
    ctx.clip();

    if (coverImage && coverImage.naturalWidth > 0) {
      // Object-fit: cover math
      const srcW = coverImage.naturalWidth;
      const srcH = coverImage.naturalHeight;
      const scale = Math.max(imgW / srcW, imgH / srcH);
      const drawW = srcW * scale;
      const drawH = srcH * scale;
      const drawX = imgX + (imgW - drawW) / 2;
      const drawY = imgY + (imgH - drawH) / 2;
      ctx.drawImage(coverImage, drawX, drawY, drawW, drawH);

      // Subtle architectural bottom vignette
      const vig = ctx.createLinearGradient(0, imgY + imgH - 110, 0, imgY + imgH);
      vig.addColorStop(0, "rgba(15, 13, 12, 0)");
      vig.addColorStop(1, "rgba(15, 13, 12, 0.36)");
      ctx.fillStyle = vig;
      ctx.fillRect(imgX, imgY, imgW, imgH);
    } else {
      // Crisp architectural typographic placeholder while image loads
      ctx.fillStyle = c.coverPlaceholderBg;
      ctx.fillRect(imgX, imgY, imgW, imgH);

      ctx.strokeStyle = c.divider;
      ctx.lineWidth = 1;
      for (let gx = imgX + 64; gx < imgX + imgW; gx += 64) {
        ctx.beginPath();
        ctx.moveTo(gx, imgY);
        ctx.lineTo(gx, imgY + imgH);
        ctx.stroke();
      }
      ctx.fillStyle = c.ghost;
      ctx.font = `400 140px "JetBrains Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(item.tabCode, imgX + imgW / 2, imgY + imgH / 2);
    }
    ctx.restore();

    // Crisp 1px cover frame border
    roundRectPath(ctx, imgX, imgY, imgW, imgH, 8);
    ctx.strokeStyle = c.frame;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Bottom title band inside dossier
    const titleY = imgY + imgH + 54;
    ctx.fillStyle = c.textPrimary;
    ctx.font = `500 32px "Inter", "PingFang SC", "Microsoft YaHei UI", sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const clippedTitle = truncateText(ctx, game.title, imgW - 180);
    ctx.fillText(clippedTitle, innerLeft, titleY);

    // Quiet PLAY indicator on right
    ctx.fillStyle = c.accent;
    ctx.font = `500 18px "JetBrains Mono", "SFMono-Regular", Consolas, monospace`;
    drawTrackedText(ctx, "PLAY →", innerRight, titleY + 1, 2.2, "right");
  }

  setTheme(themeName) {
    const next = themeName === "light" ? "light" : "dark";
    if (next === this.themeName) return;
    this.themeName = next;
    if (!this.supported) return;

    const p = THEMES[next];
    this.bgTargetColor.setHex(p.bg);
    this.fogTargetColor.setHex(p.fog);
    this.scene.fog.density = p.fogDensity;

    this.edgeIdleColor.setHex(p.edgeIdle);
    this.edgeFocusColor.setHex(p.edgeFocus);
    this.edgeHoverColor.setHex(p.edgeHover);

    this.ambientLight.color.setHex(p.ambientColor);
    this.ambientLight.intensity = p.ambientIntensity;
    this.keyLight.color.setHex(p.keyColor);
    this.keyLight.intensity = p.keyIntensity;
    this.rimLight.color.setHex(p.rimColor);
    this.rimLight.intensity = p.rimIntensity;
    this.fillLight.color.setHex(p.fillColor);
    this.fillLight.intensity = p.fillIntensity;

    this.groundMat.color.setHex(p.ground);
    this.primaryRailMat.color.setHex(p.railPrimary);
    this.primaryRailMat.opacity = p.railPrimaryOpacity;
    this.secondaryRailMat.color.setHex(p.railSecondary);
    this.secondaryRailMat.opacity = p.railSecondaryOpacity;
    this.tickMat.color.setHex(p.tickColor);
    this.tickMat.opacity = p.tickOpacity;

    this.dustMat.color.setHex(p.dustColor);
    this.dustMat.opacity = p.dustOpacity;
    this.dustMat.blending =
      next === "dark" ? THREE.AdditiveBlending : THREE.NormalBlending;
    this.dustMat.needsUpdate = true;

    // Refresh floor shadow/glow canvas
    this.floorGlowTex?.dispose();
    this.floorGlowTex = createFloorGlowTexture(next);
    this.floorGlowMat.map = this.floorGlowTex;
    this.floorGlowMat.needsUpdate = true;

    // Redraw all dossier slabs & tabs cleanly
    for (const d of this.dossiers) {
      d.slabMat.color.setHex(p.slabColor);
      d.tabMat.color.setHex(p.tabColor);
      d.frontMat.emissiveIntensity = p.faceEmissiveIntensity;
      d.tabFaceMat.emissiveIntensity = p.tabEmissiveIntensity;
      this.renderDossierFace(d);
      this.renderDossierTab(d);
    }
  }

  goTo(index, { immediate = false } = {}) {
    const requested = Math.round(index);
    const clamped = clamp(requested, 0, this.maxIndex);
    const delta = clamped - this.targetIndex;
    this.targetIndex = clamped;
    this.targetPos = clamped;

    if (immediate) {
      this.currentPos = clamped;
      this.velocity = 0;
    } else if (delta !== 0) {
      // Subtle impulse gives immediate tactile wave launch
      this.velocity += Math.sign(delta) * Math.min(2.2, Math.abs(delta) * 0.75);
    } else if (requested !== clamped) {
      // Gentle tactile end-stop wave nudge at cabinet boundaries
      this.velocity += Math.sign(requested - clamped) * 0.55;
    }

    this.notifyActiveIfChanged(clamped);
  }

  /**
   * Dramatic extraction transition when selecting a dossier from Flat Grid Mode:
   * sweeps the 3D archive corridor into the chosen slot with a traveling wave
   * and prominently lifts that single dossier out of the stack.
   */
  extractTo(index) {
    const clamped = clamp(Math.round(index), 0, this.maxIndex);
    const rawDelta = clamped - this.currentPos;

    if (Math.abs(rawDelta) < 0.75) {
      // Create a short tactile runway so even re-selecting the current slot waves cleanly
      const runwayDir = clamped > 0 ? -1 : 1;
      this.currentPos = clamp(clamped + runwayDir * 1.15, -0.2, this.maxIndex + 0.2);
    } else if (Math.abs(rawDelta) > 3.4) {
      // Cap long jumps so the wave feels vivid and snappy rather than slow
      this.currentPos = clamped - Math.sign(rawDelta) * 3.4;
    }

    this.targetIndex = clamped;
    this.targetPos = clamped;
    const travelDir = Math.sign(clamped - this.currentPos) || 1;
    this.velocity = travelDir * 2.4;
    this.waveEnergy = Math.max(this.waveEnergy, 0.72);
    this.extractBoost = 1.0;

    this.notifyActiveIfChanged(clamped);
  }

  /**
   * Gentle tactile pulse when tapping the currently extracted open dossier.
   */
  nudgeActive() {
    this.extractBoost = Math.max(this.extractBoost, 0.52);
    this.waveEnergy = Math.max(this.waveEnergy, 0.32);
  }

  step(delta) {
    this.goTo(this.targetIndex + delta);
  }

  notifyActiveIfChanged(nextIndex) {
    const clamped = clamp(Math.round(nextIndex), 0, this.maxIndex);
    if (clamped !== this.activeIndex) {
      this.activeIndex = clamped;
      this.onActiveChange?.(clamped, this.items[clamped]);
    }
  }

  pause() {
    this.pausedByApp = true;
    this.stopLoop();
  }

  resume() {
    this.pausedByApp = false;
    if (!document.hidden && this.supported) {
      this.startLoop();
    }
  }

  startLoop() {
    if (this.rafId !== null || !this.supported || this.pausedByApp) return;
    this.lastFrameTime = performance.now();
    const tick = (now) => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;
      this.update(dt);
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  update(dt) {
    this.elapsedTime += dt;

    // 1. Smooth background / fog theme transition
    this.scene.background.lerp(this.bgTargetColor, Math.min(1, dt * 6.5));
    this.scene.fog.color.lerp(this.fogTargetColor, Math.min(1, dt * 6.5));

    // 2. Critically-damped spring interpolation
    const stiffness = this.isDragging ? 145 : 74;
    const damping = this.isDragging ? 22.5 : 16.0;
    const displacement = this.targetPos - this.currentPos;
    const accel = displacement * stiffness - this.velocity * damping;
    this.velocity += accel * dt;
    this.currentPos += this.velocity * dt;

    // Snap micro jitter at rest
    if (!this.isDragging && Math.abs(displacement) < 0.0004 && Math.abs(this.velocity) < 0.0004) {
      this.currentPos = this.targetPos;
      this.velocity = 0;
    }

    // Keep HUD synced seamlessly while dragging
    if (this.isDragging) {
      this.notifyActiveIfChanged(Math.round(this.currentPos));
    }

    // 3. Velocity-driven traveling wave energy & phase
    const speed = Math.abs(this.velocity);
    const motionFactor = this.reducedMotion ? 0.25 : 1.0;
    const targetEnergy = clamp(speed * 0.28, 0, 1.0) * motionFactor;
    const energyRate = targetEnergy > this.waveEnergy ? 11.5 : 3.4;
    this.waveEnergy += (targetEnergy - this.waveEnergy) * Math.min(1, dt * energyRate);
    this.wavePhase += dt * (1.15 + speed * 4.2) * motionFactor;
    this.extractBoost *= Math.exp(-dt * 2.9);
    if (this.extractBoost < 0.002) this.extractBoost = 0;

    // 4. Glide floor architectural ticks in sync with archive travel
    const frac = ((this.currentPos % 1) + 1) % 1;
    this.floorTicks.position.z = frac * BASE_SPACING;

    // 5. Update every 3D dossier slab in the archive corridor
    const dynamicSpacing = BASE_SPACING + this.waveEnergy * 0.14;
    const baseYaw = this.isMobile ? 0.02 : -0.055;
    const focusYawBoost = this.isMobile ? 0.04 : -0.11;

    for (let i = 0; i < this.dossiers.length; i += 1) {
      const d = this.dossiers[i];
      const dist = i - this.currentPos;

      // Hide out-of-range dossiers for clean rendering & performance
      if (dist < -1.16 || dist > 14.5) {
        d.group.visible = false;
        continue;
      }
      d.group.visible = true;

      // Focus pull-out Gaussian curve
      const focus = Math.exp(-(dist * dist) * 2.55);

      // Smooth hover peek for non-active files
      const targetHover = this.hoveredIndex === i && dist > 0.3 ? 1 : 0;
      d.hoverAmount += (targetHover - d.hoverAmount) * Math.min(1, dt * 11);

      // Traveling vertical sine wave & pitch ripple
      const waveDecay = Math.exp(-Math.abs(dist) * 0.21);
      const ambientWave = this.reducedMotion ? 0 : 0.022;
      const waveAmp = ambientWave + this.waveEnergy * 0.29;
      const waveArg = dist * 0.92 - this.wavePhase;
      const travelY = Math.sin(waveArg) * waveAmp * waveDecay;
      const travelPitch = Math.cos(waveArg) * this.waveEnergy * 0.092 * waveDecay;
      const travelRoll = Math.sin(waveArg * 0.88) * this.waveEnergy * 0.018 * waveDecay;
      const travelX = Math.cos(waveArg * 0.72) * this.waveEnergy * 0.045 * waveDecay;

      // Past-file exit arc (when dist < 0)
      const pastT = dist < 0 ? Math.min(1.4, -dist) : 0;
      const pastDropY = pastT * pastT * 1.48;
      const pastTiltX = pastT * 0.56;

      // Position — active dossier pulls prominently upward & forward ("单独拎出来")
      const pullForward = focus * (0.84 + this.extractBoost * 0.34);
      const z =
        dist >= 0
          ? -dist * dynamicSpacing + pullForward
          : -dist * 2.15 + pullForward;

      // Gentle stair-step elevation for distant folders so staggered tabs march into view
      const depthStairY = Math.max(0, dist) * 0.05;
      const pullLift = focus * (0.98 + this.extractBoost * 0.28);
      const y =
        -0.2 +
        depthStairY +
        pullLift +
        d.hoverAmount * 0.2 +
        travelY -
        pastDropY;

      const x = focus * (this.isMobile ? 0 : 0.06) + travelX;

      d.group.position.set(x, y, z);

      // Rotation
      const rotX = -0.055 + focus * 0.052 + travelPitch + pastTiltX;
      const rotY = baseYaw + focus * focusYawBoost;
      const rotZ = travelRoll;
      d.group.rotation.set(rotX, rotY, rotZ);

      // Opacity fade for flipped-past & far-horizon dossiers
      const pastFade = dist < 0 ? 1 - smoothstep(0.14, 1.06, -dist) : 1;
      const farFade = dist > 9.5 ? 1 - smoothstep(9.5, 14.2, dist) : 1;
      const alpha = clamp(pastFade * farFade, 0, 1);

      const writeDepth = alpha > 0.76;
      d.slabMat.opacity = (0.64 + focus * 0.14) * alpha;
      d.slabMat.depthWrite = writeDepth;
      d.frontMat.opacity = (0.86 + focus * 0.1) * alpha;
      d.frontMat.depthWrite = writeDepth;
      d.tabMat.opacity = (0.76 + focus * 0.12) * alpha;
      d.tabMat.depthWrite = writeDepth;
      d.tabFaceMat.opacity = (0.9 + focus * 0.08) * alpha;
      d.tabFaceMat.depthWrite = writeDepth;

      // Perimeter edge highlight shifts cleanly on focus or hover
      const highlight = Math.max(focus, d.hoverAmount * 0.72);
      this.tempColor.copy(this.edgeIdleColor);
      if (d.hoverAmount > 0.02 && focus < 0.5) {
        this.tempColor.lerp(this.edgeHoverColor, d.hoverAmount);
      }
      this.tempColor.lerp(this.edgeFocusColor, focus);
      d.edgeMat.color.copy(this.tempColor);
      d.tabEdgeMat.color.copy(this.tempColor);
      d.edgeMat.opacity = (0.44 + highlight * 0.52) * alpha;
      d.tabEdgeMat.opacity = (0.48 + highlight * 0.48) * alpha;
    }

    // 6. Subtle floor reflection scale/breathing
    this.floorGlow.scale.setScalar(1 + this.waveEnergy * 0.06);
    this.floorGlowMat.opacity = 0.4 - this.waveEnergy * 0.08;

    // 7. Ambient dust drift
    if (!this.reducedMotion && this.dustPoints) {
      const posAttr = this.dustPoints.geometry.getAttribute("position");
      const arr = posAttr.array;
      const count = arr.length / 3;
      for (let i = 0; i < count; i += 1) {
        const seed = this.dustSeeds[i * 3];
        const amp = this.dustSeeds[i * 3 + 1];
        const spd = this.dustSeeds[i * 3 + 2];
        arr[i * 3 + 1] += Math.sin(this.elapsedTime * spd * 4 + seed) * 0.0007 * amp;
        arr[i * 3 + 2] += dt * (0.04 + this.velocity * 0.12);
        if (arr[i * 3 + 2] > 5) arr[i * 3 + 2] = -22;
        if (arr[i * 3 + 2] < -22) arr[i * 3 + 2] = 5;
      }
      posAttr.needsUpdate = true;
    }

    // 8. Smooth mouse parallax camera composition
    const parallaxScale = this.reducedMotion || this.isMobile ? 0 : 1;
    this.smoothParallax.x +=
      (this.mouseNdc.x * parallaxScale - this.smoothParallax.x) * Math.min(1, dt * 4.2);
    this.smoothParallax.y +=
      (this.mouseNdc.y * parallaxScale - this.smoothParallax.y) * Math.min(1, dt * 4.2);

    this.camera.position.set(
      this.cameraBasePos.x + this.smoothParallax.x * 0.42,
      this.cameraBasePos.y + this.smoothParallax.y * 0.24,
      this.cameraBasePos.z
    );
    this.camera.lookAt(
      this.cameraLookAt.x + this.smoothParallax.x * 0.12,
      this.cameraLookAt.y + this.smoothParallax.y * 0.08,
      this.cameraLookAt.z
    );
  }

  handleResize() {
    if (!this.supported) return;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const aspect = Math.max(0.4, width / Math.max(1, height));

    this.isMobile = width < 960;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);

    if (this.isMobile) {
      // Center rack in upper ~52% above the docked mobile frosted HUD
      const narrowPull = Math.max(0, (0.95 - aspect) * 4.4);
      this.cameraBasePos.set(1.3, 2.08, 7.65 + narrowPull);
      this.cameraLookAt.set(0.0, -0.54, -1.7);
    } else {
      // Angle softly from front-left so the popped-out active dossier hugs screen center (~10%-48%)
      // while the long receding corridor & staggered tabs sweep cleanly into the open upper-left depth
      const narrowPull = Math.max(0, (1.65 - aspect) * 2.5);
      this.cameraBasePos.set(-0.58, 2.24, 8.75 + narrowPull);
      this.cameraLookAt.set(2.68, 0.22, -1.75);
    }
  }

  pickDossierAt(clientX, clientY) {
    if (!this.supported) return -1;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return -1;

    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickableMeshes, false);
    for (const hit of hits) {
      const idx = hit.object?.userData?.dossierIndex;
      if (typeof idx === "number" && this.dossiers[idx]?.group.visible) {
        return idx;
      }
    }
    return -1;
  }

  bindEvents() {
    this._onResize = () => this.handleResize();
    window.addEventListener("resize", this._onResize, { passive: true });

    this._onVisibility = () => {
      if (document.hidden) {
        this.stopLoop();
      } else if (!this.pausedByApp) {
        this.startLoop();
      }
    };
    document.addEventListener("visibilitychange", this._onVisibility);

    this._onWheel = (e) => {
      if (this.pausedByApp) return;
      if (e.target instanceof Element) {
        if (e.target.closest("#view-stage, #view-grid, #lightbox")) {
          return;
        }
        // Let the right frosted HUD scroll natively when its content overflows
        const hudScroll = e.target.closest(".hud-scroll");
        if (hudScroll && hudScroll.scrollHeight > hudScroll.clientHeight + 2) {
          return;
        }
      }
      e.preventDefault();

      const scale = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 320 : 1;
      const raw =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY * scale : e.deltaX * scale;
      if (!raw) return;

      this.wheelAccum += raw;

      // Subtle tactile wave ripple on wheel start
      if (Math.abs(this.velocity) < 0.4) {
        this.velocity += Math.sign(raw) * 0.28;
      }

      const threshold = 58;
      if (Math.abs(this.wheelAccum) >= threshold) {
        const steps = clamp(Math.trunc(this.wheelAccum / threshold), -2, 2);
        this.wheelAccum -= steps * threshold;
        this.step(steps);
      }

      clearTimeout(this.wheelResetTimer);
      this.wheelResetTimer = setTimeout(() => {
        this.wheelAccum = 0;
      }, 170);
    };
    window.addEventListener("wheel", this._onWheel, { passive: false });

    this._onPointerDown = (e) => {
      if (this.pausedByApp || e.button > 0) return;
      this.isPointerDown = true;
      this.isDragging = false;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.dragStartPos = this.targetPos;
      this.canvas.setPointerCapture?.(e.pointerId);
    };
    this.canvas.addEventListener("pointerdown", this._onPointerDown);

    this._onPointerMove = (e) => {
      if (this.pausedByApp) return;

      // Update subtle parallax coordinates
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      this.mouseNdc.set((e.clientX / w) * 2 - 1, -(e.clientY / h) * 2 + 1);

      if (this.isPointerDown) {
        const dx = e.clientX - this.pointerDownX;
        const dy = e.clientY - this.pointerDownY;
        if (!this.isDragging && Math.hypot(dx, dy) > 8) {
          this.isDragging = true;
          this.hoveredIndex = -1;
          this.canvas.classList.add("is-dragging");
          this.canvas.classList.remove("is-pointer");
        }
        if (this.isDragging) {
          // Drag down/right pulls deeper dossiers forward smoothly
          const scrubDelta = (-dy - dx * 0.55) / 145;
          this.targetPos = clamp(
            this.dragStartPos + scrubDelta,
            -0.28,
            this.maxIndex + 0.28
          );
          return;
        }
      }

      // Hover peek detection on desktop pointer
      if (e.pointerType === "mouse") {
        const hitIdx = this.pickDossierAt(e.clientX, e.clientY);
        this.hoveredIndex = hitIdx;
        this.canvas.classList.toggle("is-pointer", hitIdx !== -1);
      }
    };
    window.addEventListener("pointermove", this._onPointerMove, { passive: true });

    this._onPointerUp = (e) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      this.canvas.classList.remove("is-dragging");

      if (this.isDragging) {
        this.isDragging = false;
        const projected = this.targetPos + clamp(this.velocity * 0.12, -0.65, 0.65);
        const snapped = clamp(Math.round(projected), 0, this.maxIndex);
        this.targetIndex = snapped;
        this.targetPos = snapped;
        this.notifyActiveIfChanged(snapped);
        return;
      }

      // Tap / Click raycast
      const hitIdx = this.pickDossierAt(e.clientX, e.clientY);
      if (hitIdx !== -1) {
        if (hitIdx === this.activeIndex) {
          this.onSelectActive?.(this.items[hitIdx], hitIdx);
        } else {
          this.goTo(hitIdx);
        }
      }
    };
    window.addEventListener("pointerup", this._onPointerUp);
    window.addEventListener("pointercancel", this._onPointerUp);
  }

  destroy() {
    this.stopLoop();
    clearTimeout(this.wheelResetTimer);
    window.removeEventListener("resize", this._onResize);
    document.removeEventListener("visibilitychange", this._onVisibility);
    window.removeEventListener("wheel", this._onWheel);
    this.canvas.removeEventListener("pointerdown", this._onPointerDown);
    window.removeEventListener("pointermove", this._onPointerMove);
    window.removeEventListener("pointerup", this._onPointerUp);
    window.removeEventListener("pointercancel", this._onPointerUp);
    this.renderer?.dispose();
  }
}
