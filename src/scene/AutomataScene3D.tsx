import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import {
  STATE_METADATA,
  STATES,
  TRANSITION_EDGES,
  type StateId,
  type SymbolChar,
} from '../automata/dfaEngine';

export interface ActiveTransitionVisual {
  from: StateId;
  to: StateId;
  symbol: SymbolChar;
  edgeId: string;
  triggerId: number;
}

export interface AutomataScene3DProps {
  activeState: StateId | null;
  activeTransition: ActiveTransitionVisual | null;
  tapeString: string;
  tapeIndex: number; // -1 none, 0..n-1 active symbol, n on ε
  consumedCount: number;
  cameraFocus: 'overview' | StateId | 'transition' | 'tape';
  verdict: { accepted: boolean; finalState: StateId } | null;
}

export interface AutomataScene3DHandle {
  getCanvas: () => HTMLCanvasElement | null;
}

// Pre-allocated scratch vectors (zero per-frame GC allocation)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _lookTarget = new THREE.Vector3(0.05, 0.3, 0);
const _up = new THREE.Vector3(0, 1, 0);
const _colorA = new THREE.Color();
const _colorB = new THREE.Color();

// Balanced spatial coordinates calibrated specifically for the Left 68% Stage
// Horizontal extent: START collar (-6.25) to q2->q2 label (+6.35) -> centered cleanly around x = 0.05
// Vertical extent: q_dead loop (-2.45) to Top 3D Input Tape (+4.35) -> generous margin above subtitles & below title
const NODE_POSITIONS: Record<StateId, THREE.Vector3> = {
  q0: new THREE.Vector3(-4.05, 0.25, 0),
  q1: new THREE.Vector3(0, 1.25, 0),
  q2: new THREE.Vector3(4.05, 0.25, 0),
  q_dead: new THREE.Vector3(0, -1.25, 0),
};

const PALETTE = {
  bg: 0x05070d,
  gold: 0xd9b872,
  goldBright: 0xf6de9f,
  cyan: 0x38e8ff,
  cyanDeep: 0x0e6b82,
  emerald: 0x3ee6a8,
  crimson: 0xf0526b,
  obsidianCore: 0x0c111e,
  tubeIdle: 0x263248,
};

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * Computes the exact minimum camera Z distance so the full graph + top 3D tape
 * always fit comfortably inside the Left 68% Stage with wide margins on every aspect ratio.
 */
function computeFittedCameraZ(fovDeg: number, aspect: number): number {
  const halfTan = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
  const safeAspect = Math.max(aspect, 0.72);
  // Required half-width: ~7.65 world units (graph spans [-6.25, +6.35], leaving ~1.35 margin each side)
  const zForWidth = 7.65 / (halfTan * safeAspect);
  // Required half-height: ~6.65 world units (tape top ~4.95, subtitle band starts below ~-3.6)
  const zForHeight = 6.65 / halfTan;
  return Math.max(zForWidth, zForHeight);
}

function createFloorGridTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#060912';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(130, 165, 210, 0.05)';
  ctx.lineWidth = 1;
  const subStep = size / 32;
  for (let i = 0; i <= 32; i++) {
    const p = i * subStep;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(217, 184, 114, 0.12)';
  ctx.lineWidth = 1.5;
  const majorStep = size / 8;
  for (let i = 0; i <= 8; i++) {
    const p = i * majorStep;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(56, 232, 255, 0.22)';
  for (let ix = 0; ix <= 8; ix++) {
    for (let iy = 0; iy <= 8; iy++) {
      ctx.fillRect(ix * majorStep - 1.5, iy * majorStep - 1.5, 3, 3);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(6, 6);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 120);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.26)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftParticleTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.35, 'rgba(255, 245, 218, 0.55)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function createNodeBadgeTexture(
  label: string,
  role: string,
  accentHex: string,
  active: boolean
): THREE.CanvasTexture {
  const w = 512;
  const h = 192;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  if (active) {
    ctx.save();
    ctx.shadowColor = accentHex;
    ctx.shadowBlur = 26;
    drawRoundedRect(ctx, 28, 24, w - 56, h - 48, 26);
    ctx.fillStyle = 'rgba(12, 18, 34, 0.92)';
    ctx.fill();
    ctx.restore();
  }

  drawRoundedRect(ctx, 28, 24, w - 56, h - 48, 26);
  const bgGrad = ctx.createLinearGradient(0, 24, 0, h - 24);
  bgGrad.addColorStop(0, active ? 'rgba(18, 27, 48, 0.96)' : 'rgba(9, 13, 24, 0.92)');
  bgGrad.addColorStop(1, active ? 'rgba(10, 16, 30, 0.96)' : 'rgba(6, 9, 18, 0.9)');
  ctx.fillStyle = bgGrad;
  ctx.fill();

  ctx.lineWidth = active ? 3.5 : 2;
  ctx.strokeStyle = active ? accentHex : 'rgba(217, 184, 114, 0.36)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = active ? '#FFFFFF' : '#F4EFE4';
  ctx.font = '600 56px "JetBrains Mono", monospace';
  ctx.fillText(label, w / 2, 78);

  ctx.fillStyle = active ? accentHex : 'rgba(217, 184, 114, 0.85)';
  ctx.font = '600 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(role, w / 2, 134);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createEdgeLabelTexture(text: string, active: boolean): THREE.CanvasTexture {
  const w = text.length > 2 ? 256 : 168;
  const h = 112;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  if (active) {
    ctx.save();
    ctx.shadowColor = '#38E8FF';
    ctx.shadowBlur = 22;
    drawRoundedRect(ctx, 18, 18, w - 36, h - 36, 38);
    ctx.fillStyle = 'rgba(14, 34, 52, 0.96)';
    ctx.fill();
    ctx.restore();
  }

  drawRoundedRect(ctx, 18, 18, w - 36, h - 36, 38);
  ctx.fillStyle = active ? 'rgba(13, 29, 46, 0.96)' : 'rgba(9, 13, 24, 0.9)';
  ctx.fill();

  ctx.lineWidth = active ? 3.2 : 1.8;
  ctx.strokeStyle = active ? '#38E8FF' : 'rgba(217, 184, 114, 0.45)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = active ? '#FFFFFF' : '#EFE7D6';
  ctx.font = '600 44px "JetBrains Mono", monospace';
  ctx.fillText(text, w / 2, h / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createStartTagTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#E8CB8B';
  ctx.font = '600 32px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('START', w / 2, h / 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTapeTileFaceTexture(
  symbol: string,
  indexLabel: string,
  state: 'idle' | 'active' | 'consumed' | 'end'
): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bg =
    state === 'active'
      ? '#11253A'
      : state === 'consumed'
        ? '#080C15'
        : state === 'end'
          ? '#101420'
          : '#0D1322';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle =
    state === 'active'
      ? '#38E8FF'
      : state === 'consumed'
        ? 'rgba(130, 145, 170, 0.22)'
        : state === 'end'
          ? 'rgba(217, 184, 114, 0.55)'
          : 'rgba(217, 184, 114, 0.35)';
  ctx.lineWidth = state === 'active' ? 10 : 5;
  drawRoundedRect(ctx, 14, 14, w - 28, h - 28, 26);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle =
    state === 'active'
      ? '#FFFFFF'
      : state === 'consumed'
        ? 'rgba(160, 174, 198, 0.38)'
        : state === 'end'
          ? '#E8CB8B'
          : '#F2ECE0';

  ctx.font =
    state === 'end'
      ? '600 76px "JetBrains Mono", monospace'
      : '600 108px "JetBrains Mono", monospace';
  ctx.fillText(symbol, w / 2, state === 'end' ? 112 : 122);

  ctx.fillStyle =
    state === 'active'
      ? '#38E8FF'
      : state === 'consumed'
        ? 'rgba(130, 145, 170, 0.32)'
        : 'rgba(217, 184, 114, 0.68)';
  ctx.font = '600 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(indexLabel, w / 2, 206);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildTransitionCurve(edgeId: string): {
  curve: THREE.CatmullRomCurve3;
  labelPos: THREE.Vector3;
} {
  const p0 = NODE_POSITIONS.q0;
  const p1 = NODE_POSITIONS.q1;
  const p2 = NODE_POSITIONS.q2;
  const pd = NODE_POSITIONS.q_dead;

  switch (edgeId) {
    case 'q0->q1:a': {
      const start = new THREE.Vector3(p0.x + 0.7, p0.y + 0.44, 0.04);
      const mid = new THREE.Vector3(-2.15, 1.42, 0.14);
      const end = new THREE.Vector3(p1.x - 0.82, p1.y + 0.08, 0.04);
      return {
        curve: new THREE.CatmullRomCurve3([start, mid, end]),
        labelPos: new THREE.Vector3(-2.25, 1.78, 0.2),
      };
    }
    case 'q0->q_dead:b': {
      const start = new THREE.Vector3(p0.x + 0.62, p0.y - 0.54, 0.04);
      const mid = new THREE.Vector3(-2.25, -0.92, 0.14);
      const end = new THREE.Vector3(pd.x - 0.84, pd.y - 0.04, 0.04);
      return {
        curve: new THREE.CatmullRomCurve3([start, mid, end]),
        labelPos: new THREE.Vector3(-2.42, -1.28, 0.2),
      };
    }
    case 'q1->q1:a': {
      // Sculpted crown arch above q1 & its badge, staying well below the Top Tape Strip
      const start = new THREE.Vector3(p1.x - 0.6, p1.y + 0.6, -0.14);
      const c1 = new THREE.Vector3(p1.x - 1.12, p1.y + 1.44, -0.22);
      const top = new THREE.Vector3(p1.x, p1.y + 1.78, -0.26);
      const c2 = new THREE.Vector3(p1.x + 1.12, p1.y + 1.44, -0.22);
      const end = new THREE.Vector3(p1.x + 0.6, p1.y + 0.6, -0.14);
      return {
        curve: new THREE.CatmullRomCurve3([start, c1, top, c2, end]),
        labelPos: new THREE.Vector3(p1.x, p1.y + 1.98, -0.12),
      };
    }
    case 'q1->q2:b': {
      const start = new THREE.Vector3(p1.x + 0.82, p1.y + 0.12, 0.06);
      const mid = new THREE.Vector3(2.22, 1.54, 0.2);
      const end = new THREE.Vector3(p2.x - 0.9, p2.y + 0.54, 0.06);
      return {
        curve: new THREE.CatmullRomCurve3([start, mid, end]),
        labelPos: new THREE.Vector3(2.28, 1.9, 0.24),
      };
    }
    case 'q2->q1:a': {
      // Cleanly separated lower opposing return curve
      const start = new THREE.Vector3(p2.x - 0.98, p2.y - 0.24, -0.06);
      const mid = new THREE.Vector3(1.8, -0.02, -0.18);
      const end = new THREE.Vector3(p1.x + 0.64, p1.y - 0.54, -0.06);
      return {
        curve: new THREE.CatmullRomCurve3([start, mid, end]),
        labelPos: new THREE.Vector3(1.78, -0.38, -0.12),
      };
    }
    case 'q2->q2:b': {
      // Compact sculpted right loop arch keeping generous margin inside the Left 68% Stage
      const start = new THREE.Vector3(p2.x + 0.9, p2.y + 0.46, 0.04);
      const c1 = new THREE.Vector3(p2.x + 1.72, p2.y + 0.66, 0.14);
      const apex = new THREE.Vector3(p2.x + 1.94, p2.y, 0.18);
      const c2 = new THREE.Vector3(p2.x + 1.72, p2.y - 0.66, 0.14);
      const end = new THREE.Vector3(p2.x + 0.9, p2.y - 0.46, 0.04);
      return {
        curve: new THREE.CatmullRomCurve3([start, c1, apex, c2, end]),
        labelPos: new THREE.Vector3(p2.x + 2.32, p2.y, 0.22),
      };
    }
    case 'q_dead->q_dead:ab':
    default: {
      // Compact lower-front loop arch well above the Bottom 16% Subtitle Zone
      const start = new THREE.Vector3(pd.x - 0.56, pd.y - 0.62, 0.08);
      const c1 = new THREE.Vector3(pd.x - 0.92, pd.y - 0.98, 0.54);
      const apex = new THREE.Vector3(pd.x, pd.y - 1.08, 0.88);
      const c2 = new THREE.Vector3(pd.x + 0.92, pd.y - 0.98, 0.54);
      const end = new THREE.Vector3(pd.x + 0.56, pd.y - 0.62, 0.08);
      return {
        curve: new THREE.CatmullRomCurve3([start, c1, apex, c2, end]),
        labelPos: new THREE.Vector3(pd.x, pd.y - 1.1, 1.28),
      };
    }
  }
}

function createBeveledTileGeometry(width: number, height: number, depth: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const r = 0.08;
  const hw = width / 2;
  const hh = height / 2;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.025,
    bevelThickness: 0.025,
  });
  geo.center();
  return geo;
}

interface NodeVisual {
  id: StateId;
  group: THREE.Group;
  coreMat: THREE.MeshPhysicalMaterial;
  bezelMat: THREE.MeshPhysicalMaterial;
  seamMat: THREE.MeshStandardMaterial;
  innerGyro: THREE.Mesh;
  acceptOuterRing?: THREE.Mesh;
  shockwave: THREE.Mesh;
  shockwaveMat: THREE.MeshBasicMaterial;
  shockwaveProgress: number;
  badgeSprite: THREE.Sprite;
  badgeIdleTex: THREE.CanvasTexture;
  badgeActiveTex: THREE.CanvasTexture;
  baseY: number;
  phaseOffset: number;
}

interface EdgeVisual {
  id: string;
  curve: THREE.CatmullRomCurve3;
  tubeMat: THREE.MeshPhysicalMaterial;
  arrowMat: THREE.MeshStandardMaterial;
  labelSprite: THREE.Sprite;
  labelIdleTex: THREE.CanvasTexture;
  labelActiveTex: THREE.CanvasTexture;
  glowStrength: number;
}

interface TapeTileVisual {
  group: THREE.Group;
  faceMat: THREE.MeshBasicMaterial;
  bodyMat: THREE.MeshPhysicalMaterial;
  symbol: string;
  isEndCap: boolean;
  index: number;
  baseX: number;
  lastState: 'idle' | 'active' | 'consumed' | 'end';
}

export const AutomataScene3D = forwardRef<AutomataScene3DHandle, AutomataScene3DProps>(
  function AutomataScene3D(props, ref) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const propsRef = useRef<AutomataScene3DProps>(props);
    propsRef.current = props;

    useImperativeHandle(ref, () => ({
      getCanvas: () => canvasRef.current,
    }));

  const lastTriggerIdRef = useRef<number>(-1);
  const cometStateRef = useRef<{
    active: boolean;
    edgeId: string | null;
    targetState: StateId | null;
    progress: number;
    shockFired: boolean;
  }>({
    active: false,
    edgeId: null,
    targetState: null,
    progress: 0,
    shockFired: false,
  });

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || Math.round(window.innerWidth * 0.68);
    const height = container.clientHeight || window.innerHeight;
    const FOV = 40;

    // 1. Scene & Atmospheric Exponential Fog
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PALETTE.bg);
    scene.fog = new THREE.FogExp2(PALETTE.bg, 0.02);

    // 2. Camera strictly fitted to Left 68% Stage dimensions
    const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 140);
    let fittedZ = computeFittedCameraZ(FOV, width / height);
    camera.position.set(0.05, 1.45, fittedZ);
    camera.lookAt(_lookTarget);

    // 3. Renderer (preserveDrawingBuffer for crisp 60fps MP4 frame capture)
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    canvasRef.current = renderer.domElement;

    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    // 4. Studio Reflection Environment (RoomEnvironment on every device)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    // 5. Three-Point Studio Lighting + Overhead Softbox
    const hemiLight = new THREE.HemisphereLight(0x7cc8e8, 0x090d19, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xf6da9c, 2.2);
    keyLight.position.set(6.5, 11.0, 8.0);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 32;
      keyLight.shadow.camera.left = -9;
      keyLight.shadow.camera.right = 9;
      keyLight.shadow.camera.top = 7;
      keyLight.shadow.camera.bottom = -7;
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38e8ff, 1.55);
    rimLight.position.set(-8.5, 5.5, -7.5);
    scene.add(rimLight);

    const fillWarm = new THREE.DirectionalLight(0xd9b872, 0.55);
    fillWarm.position.set(4, -2, 8);
    scene.add(fillWarm);

    if (!isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      const softbox = new THREE.RectAreaLight(0xfff1d6, 2.5, 12, 3.2);
      softbox.position.set(0, 7.8, 2.5);
      softbox.lookAt(0, 0, 0);
      scene.add(softbox);
    }

    // 6. Dark Brushed-Glass Precision Floor (cleanly below q_dead & bottom loop)
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const floorGridTex = createFloorGridTexture(maxAniso);
    const floorGeo = new THREE.PlaneGeometry(54, 42);
    const floorMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b101d,
      map: floorGridTex,
      metalness: 0.72,
      roughness: 0.24,
      clearcoat: 0.92,
      clearcoatRoughness: 0.14,
      envMapIntensity: 0.9,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -3.15;
    floor.receiveShadow = !isSoftwareGl;
    scene.add(floor);

    const floorRingGeo = new THREE.RingGeometry(5.2, 5.26, 96);
    const floorRingMat = new THREE.MeshBasicMaterial({
      color: PALETTE.gold,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const floorRing = new THREE.Mesh(floorRingGeo, floorRingMat);
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.set(0, -3.13, 0);
    scene.add(floorRing);

    const contactTex = createContactShadowTexture();

    // 7. Ambient Slow-Drifting Micro-Particles
    const particleCount = 170;
    const particlePositions = new Float32Array(particleCount * 3);
    const particleColors = new Float32Array(particleCount * 3);
    const goldCol = new THREE.Color(PALETTE.goldBright);
    const cyanCol = new THREE.Color(PALETTE.cyan);

    for (let i = 0; i < particleCount; i++) {
      particlePositions[i * 3] = (Math.random() - 0.5) * 24;
      particlePositions[i * 3 + 1] = (Math.random() - 0.35) * 14;
      particlePositions[i * 3 + 2] = (Math.random() - 0.6) * 16 - 2.0;

      const c = Math.random() > 0.45 ? goldCol : cyanCol;
      particleColors[i * 3] = c.r;
      particleColors[i * 3 + 1] = c.g;
      particleColors[i * 3 + 2] = c.b;
    }

    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
    particleGeo.setAttribute('color', new THREE.BufferAttribute(particleColors, 3));
    const particleTex = createSoftParticleTexture();
    const particleMat = new THREE.PointsMaterial({
      size: 0.13,
      map: particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const particleField = new THREE.Points(particleGeo, particleMat);
    scene.add(particleField);

    // 8. Build 4 Composite Multi-Part 3D State Nodes
    const nodeVisuals = new Map<StateId, NodeVisual>();
    const coreSphereGeo = new THREE.SphereGeometry(0.64, 44, 34);
    const outerBezelGeo = new THREE.TorusGeometry(0.82, 0.055, 22, 64);
    const innerGyroGeo = new THREE.TorusGeometry(0.73, 0.02, 14, 56);
    const seamRingGeo = new THREE.TorusGeometry(0.655, 0.015, 12, 48);
    const shockGeo = new THREE.RingGeometry(0.74, 0.94, 56);
    const acceptOuterGeo = new THREE.TorusGeometry(1.01, 0.044, 22, 72);
    const studGeo = new THREE.OctahedronGeometry(0.052, 0);
    const contactGeo = new THREE.PlaneGeometry(2.6, 2.6);

    STATES.forEach((stateId, idx) => {
      const meta = STATE_METADATA[stateId];
      const pos = NODE_POSITIONS[stateId];
      const group = new THREE.Group();
      group.position.copy(pos);

      const accentHex = meta.isAccepting
        ? '#3EE6A8'
        : meta.isDead
          ? '#F0526B'
          : '#38E8FF';
      const activeAccent = new THREE.Color(accentHex);

      const bezelBaseColor = meta.isAccepting
        ? PALETTE.goldBright
        : meta.isDead
          ? 0x7b3544
          : PALETTE.gold;

      const coreMat = new THREE.MeshPhysicalMaterial({
        color: PALETTE.obsidianCore,
        metalness: 0.88,
        roughness: 0.16,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        emissive: activeAccent.clone(),
        emissiveIntensity: 0.08,
      });
      const coreMesh = new THREE.Mesh(coreSphereGeo, coreMat);
      coreMesh.castShadow = !isSoftwareGl;
      group.add(coreMesh);

      const bezelMat = new THREE.MeshPhysicalMaterial({
        color: bezelBaseColor,
        metalness: 0.94,
        roughness: 0.2,
        clearcoat: 0.6,
        emissive: activeAccent.clone(),
        emissiveIntensity: 0.05,
      });
      const bezelMesh = new THREE.Mesh(outerBezelGeo, bezelMat);
      bezelMesh.castShadow = !isSoftwareGl;
      group.add(bezelMesh);

      const gyroMat = new THREE.MeshStandardMaterial({
        color: 0x3b4863,
        metalness: 0.85,
        roughness: 0.35,
      });
      const innerGyro = new THREE.Mesh(innerGyroGeo, gyroMat);
      innerGyro.rotation.x = Math.PI * 0.22;
      innerGyro.rotation.y = Math.PI * 0.15;
      group.add(innerGyro);

      const seamMat = new THREE.MeshStandardMaterial({
        color: activeAccent.clone(),
        emissive: activeAccent.clone(),
        emissiveIntensity: 0.45,
        metalness: 0.4,
        roughness: 0.25,
      });
      const seamMesh = new THREE.Mesh(seamRingGeo, seamMat);
      seamMesh.rotation.x = Math.PI / 2;
      group.add(seamMesh);

      let acceptOuterRing: THREE.Mesh | undefined;
      if (meta.isAccepting) {
        const acceptMat = new THREE.MeshPhysicalMaterial({
          color: 0x8be8c2,
          metalness: 0.92,
          roughness: 0.16,
          emissive: new THREE.Color(PALETTE.emerald),
          emissiveIntensity: 0.35,
        });
        acceptOuterRing = new THREE.Mesh(acceptOuterGeo, acceptMat);
        group.add(acceptOuterRing);

        const studMat = new THREE.MeshPhysicalMaterial({
          color: PALETTE.goldBright,
          metalness: 0.96,
          roughness: 0.14,
        });
        for (let k = 0; k < 4; k++) {
          const angle = (k * Math.PI) / 2;
          const stud = new THREE.Mesh(studGeo, studMat);
          stud.position.set(Math.cos(angle) * 0.915, Math.sin(angle) * 0.915, 0);
          group.add(stud);
        }
      }

      const shockwaveMat = new THREE.MeshBasicMaterial({
        color: activeAccent.clone(),
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const shockwave = new THREE.Mesh(shockGeo, shockwaveMat);
      shockwave.position.z = 0.05;
      group.add(shockwave);

      const badgeIdleTex = createNodeBadgeTexture(meta.label, meta.role, accentHex, false);
      const badgeActiveTex = createNodeBadgeTexture(meta.label, meta.role, accentHex, true);
      const badgeMat = new THREE.SpriteMaterial({
        map: badgeIdleTex,
        transparent: true,
        depthTest: false,
      });
      const badgeSprite = new THREE.Sprite(badgeMat);
      const badgeHeightOffset = meta.isAccepting ? 1.5 : 1.28;
      badgeSprite.position.set(0, badgeHeightOffset, 0.25);
      badgeSprite.scale.set(1.74, 0.65, 1);
      badgeSprite.renderOrder = 20;
      group.add(badgeSprite);

      scene.add(group);

      const shadowMat = new THREE.MeshBasicMaterial({
        map: contactTex,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      });
      const shadowDisk = new THREE.Mesh(contactGeo, shadowMat);
      shadowDisk.rotation.x = -Math.PI / 2;
      shadowDisk.position.set(pos.x, -3.13, pos.z);
      scene.add(shadowDisk);

      nodeVisuals.set(stateId, {
        id: stateId,
        group,
        coreMat,
        bezelMat,
        seamMat,
        innerGyro,
        acceptOuterRing,
        shockwave,
        shockwaveMat,
        shockwaveProgress: 1.0,
        badgeSprite,
        badgeIdleTex,
        badgeActiveTex,
        baseY: pos.y,
        phaseOffset: idx * 1.45,
      });
    });

    // 9. Sculpted 3D Incoming Start Arrow pointing into q0
    const startArrowGroup = new THREE.Group();
    const goldMetalMat = new THREE.MeshPhysicalMaterial({
      color: PALETTE.goldBright,
      metalness: 0.94,
      roughness: 0.18,
      emissive: new THREE.Color(PALETTE.gold),
      emissiveIntensity: 0.18,
    });
    const shaftGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.15, 20);
    const shaftMesh = new THREE.Mesh(shaftGeo, goldMetalMat);
    shaftMesh.rotation.z = -Math.PI / 2;
    shaftMesh.position.set(-5.72, 0.25, 0);
    startArrowGroup.add(shaftMesh);

    const collarGeo = new THREE.TorusGeometry(0.085, 0.022, 12, 32);
    const collarMesh = new THREE.Mesh(collarGeo, goldMetalMat);
    collarMesh.rotation.y = Math.PI / 2;
    collarMesh.position.set(-6.28, 0.25, 0);
    startArrowGroup.add(collarMesh);

    const startTipGeo = new THREE.ConeGeometry(0.135, 0.34, 24);
    const startTipMesh = new THREE.Mesh(startTipGeo, goldMetalMat);
    startTipMesh.rotation.z = -Math.PI / 2;
    startTipMesh.position.set(-5.02, 0.25, 0);
    startArrowGroup.add(startTipMesh);

    const startTagTex = createStartTagTexture();
    const startTagSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: startTagTex, transparent: true, depthTest: false })
    );
    startTagSprite.position.set(-5.72, 0.64, 0.1);
    startTagSprite.scale.set(1.0, 0.37, 1);
    startTagSprite.renderOrder = 15;
    startArrowGroup.add(startTagSprite);
    scene.add(startArrowGroup);

    // 10. 3D Curved Transition Tubes, Arrowheads & Frosted Labels
    const edgeVisuals = new Map<string, EdgeVisual>();
    const arrowConeGeo = new THREE.ConeGeometry(0.11, 0.32, 20);

    TRANSITION_EDGES.forEach((edge) => {
      const { curve, labelPos } = buildTransitionCurve(edge.id);
      const tubeGeo = new THREE.TubeGeometry(curve, 64, 0.04, 14, false);
      const tubeMat = new THREE.MeshPhysicalMaterial({
        color: PALETTE.tubeIdle,
        metalness: 0.78,
        roughness: 0.25,
        clearcoat: 0.8,
        emissive: new THREE.Color(PALETTE.cyanDeep),
        emissiveIntensity: 0.22,
      });
      const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
      scene.add(tubeMesh);

      const arrowT = edge.isSelfLoop ? 0.96 : 0.965;
      const tipPoint = curve.getPointAt(arrowT);
      const tangent = curve.getTangentAt(arrowT).normalize();
      const arrowMat = new THREE.MeshStandardMaterial({
        color: PALETTE.gold,
        metalness: 0.88,
        roughness: 0.22,
        emissive: new THREE.Color(PALETTE.gold),
        emissiveIntensity: 0.16,
      });
      const arrowMesh = new THREE.Mesh(arrowConeGeo, arrowMat);
      arrowMesh.position.copy(tipPoint);
      arrowMesh.quaternion.setFromUnitVectors(_up, tangent);
      scene.add(arrowMesh);

      const labelIdleTex = createEdgeLabelTexture(edge.label, false);
      const labelActiveTex = createEdgeLabelTexture(edge.label, true);
      const labelMat = new THREE.SpriteMaterial({
        map: labelIdleTex,
        transparent: true,
        depthTest: false,
      });
      const labelSprite = new THREE.Sprite(labelMat);
      labelSprite.position.copy(labelPos);
      const aspect = edge.label.length > 2 ? 256 / 112 : 168 / 112;
      labelSprite.scale.set(0.45 * aspect, 0.45, 1);
      labelSprite.renderOrder = 22;
      scene.add(labelSprite);

      edgeVisuals.set(edge.id, {
        id: edge.id,
        curve,
        tubeMat,
        arrowMat,
        labelSprite,
        labelIdleTex,
        labelActiveTex,
        glowStrength: 0,
      });
    });

    // 11. Energy Orb + Trailing Light Comet System
    const cometGroup = new THREE.Group();
    cometGroup.visible = false;
    const orbGeo = new THREE.SphereGeometry(0.14, 22, 22);
    const orbMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const orbMesh = new THREE.Mesh(orbGeo, orbMat);
    cometGroup.add(orbMesh);

    const orbHaloMat = new THREE.SpriteMaterial({
      map: particleTex,
      color: PALETTE.cyan,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const orbHalo = new THREE.Sprite(orbHaloMat);
    orbHalo.scale.set(0.86, 0.86, 1);
    cometGroup.add(orbHalo);

    const cometLight = new THREE.PointLight(PALETTE.cyan, 3.2, 6.5, 1.8);
    cometGroup.add(cometLight);
    scene.add(cometGroup);

    const trailCount = 10;
    const trailMeshes: THREE.Mesh[] = [];
    const trailGeo = new THREE.SphereGeometry(0.105, 14, 14);
    for (let i = 0; i < trailCount; i++) {
      const frac = 1 - (i + 1) / (trailCount + 1);
      const tMat = new THREE.MeshBasicMaterial({
        color: i < 4 ? PALETTE.cyan : PALETTE.goldBright,
        transparent: true,
        opacity: frac * 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const tMesh = new THREE.Mesh(trailGeo, tMat);
      tMesh.scale.setScalar(0.32 + frac * 0.65);
      tMesh.visible = false;
      scene.add(tMesh);
      trailMeshes.push(tMesh);
    }

    // 12. 3D Floating Input Tape — positioned cleanly inside the Top Tape Strip with generous top margin
    const tapeGroup = new THREE.Group();
    tapeGroup.position.set(0, 4.35, 0.2);
    scene.add(tapeGroup);

    const tileGeo = createBeveledTileGeometry(0.92, 0.92, 0.11);
    const tileFaceGeo = new THREE.PlaneGeometry(0.8, 0.8);
    let tapeTiles: TapeTileVisual[] = [];
    let builtTapeString = '__UNINITIALIZED__';

    const scannerGroup = new THREE.Group();
    scannerGroup.visible = false;
    const scannerMat = new THREE.MeshStandardMaterial({
      color: PALETTE.cyan,
      emissive: new THREE.Color(PALETTE.cyan),
      emissiveIntensity: 1.5,
      metalness: 0.6,
      roughness: 0.2,
    });
    const scannerBarH = new THREE.BoxGeometry(0.35, 0.048, 0.048);
    const scannerBarV = new THREE.BoxGeometry(0.048, 0.35, 0.048);
    const corners: Array<[number, number]> = [
      [-0.55, 0.55],
      [0.55, 0.55],
      [-0.55, -0.55],
      [0.55, -0.55],
    ];
    corners.forEach(([cx, cy]) => {
      const hBar = new THREE.Mesh(scannerBarH, scannerMat);
      hBar.position.set(cx + (cx < 0 ? 0.15 : -0.15), cy, 0.18);
      scannerGroup.add(hBar);

      const vBar = new THREE.Mesh(scannerBarV, scannerMat);
      vBar.position.set(cx, cy + (cy < 0 ? 0.15 : -0.15), 0.18);
      scannerGroup.add(vBar);
    });

    const scanBeamMat = new THREE.MeshBasicMaterial({
      color: PALETTE.cyan,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const scanBeam = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.08), scanBeamMat);
    scanBeam.position.set(0, 0, 0.19);
    scannerGroup.add(scanBeam);
    tapeGroup.add(scannerGroup);

    function rebuildTape(str: string) {
      tapeTiles.forEach((tile) => {
        tile.faceMat.map?.dispose();
        tile.faceMat.dispose();
        tile.bodyMat.dispose();
        tapeGroup.remove(tile.group);
      });
      tapeTiles = [];
      builtTapeString = str;

      if (!str) {
        scannerGroup.visible = false;
        return;
      }

      const chars = str.split('');
      const totalSlots = chars.length + 1; // +1 for ε (END) cap tile
      const spacing = 1.18;
      const startX = -((totalSlots - 1) * spacing) / 2;

      for (let i = 0; i < totalSlots; i++) {
        const isEndCap = i === chars.length;
        const symbol = isEndCap ? 'ε' : chars[i];
        const idxLabel = isEndCap ? 'END' : `#${i + 1}`;
        const initialState = isEndCap ? 'end' : 'idle';

        const tileG = new THREE.Group();
        const baseX = startX + i * spacing;
        tileG.position.set(baseX, 0, 0);

        const bodyMat = new THREE.MeshPhysicalMaterial({
          color: isEndCap ? 0x151a2a : 0x101728,
          metalness: 0.7,
          roughness: 0.18,
          clearcoat: 1.0,
          clearcoatRoughness: 0.08,
          transparent: true,
          opacity: 0.94,
          emissive: new THREE.Color(PALETTE.cyanDeep),
          emissiveIntensity: 0.08,
        });
        const bodyMesh = new THREE.Mesh(tileGeo, bodyMat);
        tileG.add(bodyMesh);

        const faceTex = createTapeTileFaceTexture(symbol, idxLabel, initialState);
        const faceMat = new THREE.MeshBasicMaterial({
          map: faceTex,
          transparent: false,
        });
        const faceMesh = new THREE.Mesh(tileFaceGeo, faceMat);
        faceMesh.position.z = 0.086;
        tileG.add(faceMesh);

        tapeGroup.add(tileG);
        tapeTiles.push({
          group: tileG,
          faceMat,
          bodyMat,
          symbol,
          isEndCap,
          index: i,
          baseX,
          lastState: initialState,
        });
      }

      scannerGroup.visible = true;
      scannerGroup.position.set(startX, 0, 0);
    }

    // 13. Responsive Resize Observer strictly bound to Left 68% Stage container
    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || Math.round(window.innerWidth * 0.68);
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      fittedZ = computeFittedCameraZ(FOV, camera.aspect);
      renderer.setSize(w, h);
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // 14. Continuous Animation Loop with Software-WebGL afterDraw Pacing
    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    function updateScene(dt: number, elapsed: number) {
      const current = propsRef.current;

      if (current.tapeString !== builtTapeString) {
        rebuildTape(current.tapeString);
      }

      // Detect new transition trigger to launch energy comet
      if (
        current.activeTransition &&
        current.activeTransition.triggerId !== lastTriggerIdRef.current
      ) {
        lastTriggerIdRef.current = current.activeTransition.triggerId;
        cometStateRef.current = {
          active: true,
          edgeId: current.activeTransition.edgeId,
          targetState: current.activeTransition.to,
          progress: 0,
          shockFired: false,
        };
      } else if (!current.activeTransition) {
        cometStateRef.current.active = false;
      }

      const comet = cometStateRef.current;
      if (comet.active && comet.edgeId) {
        const edgeVis = edgeVisuals.get(comet.edgeId);
        if (edgeVis) {
          comet.progress = Math.min(1, comet.progress + dt * 1.15);
          const tRaw = comet.progress;
          const easedT =
            tRaw < 0.5
              ? 4 * tRaw * tRaw * tRaw
              : 1 - Math.pow(-2 * tRaw + 2, 3) / 2;

          const isDeadTarget = comet.targetState === 'q_dead';
          const isAcceptTarget = comet.targetState === 'q2';
          const cometHex = isDeadTarget
            ? PALETTE.crimson
            : isAcceptTarget
              ? PALETTE.emerald
              : PALETTE.cyan;

          orbHaloMat.color.setHex(cometHex);
          cometLight.color.setHex(cometHex);

          edgeVis.curve.getPointAt(easedT, _v1);
          cometGroup.position.copy(_v1);
          cometGroup.visible = tRaw < 0.995;

          for (let i = 0; i < trailCount; i++) {
            const trailT = easedT - (i + 1) * 0.026;
            if (trailT > 0.01 && tRaw < 0.995) {
              edgeVis.curve.getPointAt(trailT, _v2);
              trailMeshes[i].position.copy(_v2);
              trailMeshes[i].visible = true;
            } else {
              trailMeshes[i].visible = false;
            }
          }

          if (tRaw >= 0.92 && !comet.shockFired && comet.targetState) {
            comet.shockFired = true;
            const targetNode = nodeVisuals.get(comet.targetState);
            if (targetNode) {
              targetNode.shockwaveProgress = 0;
            }
          }
        }
      } else {
        cometGroup.visible = false;
        for (let i = 0; i < trailCount; i++) {
          trailMeshes[i].visible = false;
        }
      }

      // Update State Nodes
      nodeVisuals.forEach((node) => {
        const isActive = current.activeState === node.id;
        const isVerdictNode = current.verdict?.finalState === node.id;

        const breathY = Math.sin(elapsed * 1.45 + node.phaseOffset) * 0.05;
        node.group.position.y = THREE.MathUtils.damp(
          node.group.position.y,
          node.baseY + breathY + (isActive ? 0.07 : 0),
          6,
          dt
        );

        node.innerGyro.rotation.z += dt * (isActive ? 0.9 : 0.25);
        node.innerGyro.rotation.x =
          Math.PI * 0.22 + Math.sin(elapsed * 0.8 + node.phaseOffset) * 0.14;

        if (node.acceptOuterRing) {
          node.acceptOuterRing.rotation.z -= dt * (isActive ? 0.45 : 0.12);
        }

        const targetCoreEmissive = isVerdictNode ? 0.65 : isActive ? 0.46 : 0.06;
        const targetBezelEmissive = isVerdictNode ? 0.52 : isActive ? 0.34 : 0.04;
        const targetSeamEmissive = isVerdictNode ? 2.4 : isActive ? 1.85 : 0.32;

        node.coreMat.emissiveIntensity = THREE.MathUtils.damp(
          node.coreMat.emissiveIntensity,
          targetCoreEmissive,
          7,
          dt
        );
        node.bezelMat.emissiveIntensity = THREE.MathUtils.damp(
          node.bezelMat.emissiveIntensity,
          targetBezelEmissive,
          7,
          dt
        );
        node.seamMat.emissiveIntensity = THREE.MathUtils.damp(
          node.seamMat.emissiveIntensity,
          targetSeamEmissive,
          7,
          dt
        );

        const desiredBadgeTex = isActive ? node.badgeActiveTex : node.badgeIdleTex;
        if (node.badgeSprite.material.map !== desiredBadgeTex) {
          node.badgeSprite.material.map = desiredBadgeTex;
          node.badgeSprite.material.needsUpdate = true;
        }

        if (node.shockwaveProgress < 1.0) {
          node.shockwaveProgress = Math.min(1.0, node.shockwaveProgress + dt * 1.45);
          const p = node.shockwaveProgress;
          node.shockwave.scale.setScalar(1.0 + p * 1.42);
          node.shockwaveMat.opacity = (1 - p) * (1 - p) * 0.85;
        } else {
          node.shockwaveMat.opacity = 0;
        }
      });

      // Update Curved Transition Tubes & Labels
      const activeEdgeId = current.activeTransition?.edgeId ?? null;
      edgeVisuals.forEach((edge) => {
        const isActiveEdge = edge.id === activeEdgeId;
        edge.glowStrength = THREE.MathUtils.damp(
          edge.glowStrength,
          isActiveEdge ? 1 : 0,
          7,
          dt
        );

        _colorA.setHex(PALETTE.tubeIdle);
        _colorB.setHex(
          edge.id.includes('q_dead')
            ? PALETTE.crimson
            : edge.id.includes('q2') && !edge.id.startsWith('q2->q1')
              ? PALETTE.emerald
              : PALETTE.cyan
        );
        edge.tubeMat.color.copy(_colorA).lerp(_colorB, edge.glowStrength * 0.85);
        edge.tubeMat.emissive.copy(_colorB);
        edge.tubeMat.emissiveIntensity = 0.14 + edge.glowStrength * 1.55;

        edge.arrowMat.emissive.copy(_colorB);
        edge.arrowMat.emissiveIntensity = 0.14 + edge.glowStrength * 1.4;

        const desiredLabelTex = isActiveEdge ? edge.labelActiveTex : edge.labelIdleTex;
        if (edge.labelSprite.material.map !== desiredLabelTex) {
          edge.labelSprite.material.map = desiredLabelTex;
          edge.labelSprite.material.needsUpdate = true;
        }
      });

      // Update Top 3D Input Tape & Glowing Laser Scanner Frame
      if (tapeTiles.length > 0) {
        let scannerTargetX = tapeTiles[0].baseX;
        const scannerVisible = current.tapeIndex >= 0;

        tapeTiles.forEach((tile) => {
          const isActiveTile = tile.index === current.tapeIndex;
          const isConsumed =
            !tile.isEndCap && tile.index < current.consumedCount && !isActiveTile;

          const desiredState: 'idle' | 'active' | 'consumed' | 'end' = isActiveTile
            ? 'active'
            : isConsumed
              ? 'consumed'
              : tile.isEndCap
                ? 'end'
                : 'idle';

          if (tile.lastState !== desiredState) {
            tile.lastState = desiredState;
            const idxLabel = tile.isEndCap ? 'END' : `#${tile.index + 1}`;
            const oldMap = tile.faceMat.map;
            tile.faceMat.map = createTapeTileFaceTexture(
              tile.symbol,
              idxLabel,
              desiredState
            );
            tile.faceMat.needsUpdate = true;
            oldMap?.dispose();
          }

          const targetY = isActiveTile ? 0.16 : 0;
          const targetZ = isActiveTile ? 0.2 : isConsumed ? -0.08 : 0;
          const targetEmissive = isActiveTile ? 0.75 : isConsumed ? 0.01 : 0.08;

          tile.group.position.y = THREE.MathUtils.damp(tile.group.position.y, targetY, 8, dt);
          tile.group.position.z = THREE.MathUtils.damp(tile.group.position.z, targetZ, 8, dt);
          tile.bodyMat.emissiveIntensity = THREE.MathUtils.damp(
            tile.bodyMat.emissiveIntensity,
            targetEmissive,
            8,
            dt
          );
          tile.bodyMat.opacity = THREE.MathUtils.damp(
            tile.bodyMat.opacity,
            isConsumed ? 0.45 : 0.94,
            8,
            dt
          );

          if (isActiveTile) {
            scannerTargetX = tile.baseX;
          }
        });

        scannerGroup.visible = scannerVisible;
        if (scannerVisible) {
          scannerGroup.position.x = THREE.MathUtils.damp(
            scannerGroup.position.x,
            scannerTargetX,
            9,
            dt
          );
          scannerGroup.position.y = THREE.MathUtils.damp(scannerGroup.position.y, 0.16, 9, dt);
          scannerGroup.position.z = THREE.MathUtils.damp(scannerGroup.position.z, 0.2, 9, dt);
          scanBeam.position.y = Math.sin(elapsed * 4.2) * 0.37;
        }
      }

      // Gentle ambient particle drift
      particleField.rotation.y = elapsed * 0.016;
      particleField.position.y = Math.sin(elapsed * 0.32) * 0.16;

      // Silky, restrained cinema camera choreography (strictly keeps every node & tape inside safe margins)
      const driftX = Math.sin(elapsed * 0.26) * 0.24;
      const driftY = Math.cos(elapsed * 0.2) * 0.12;

      // Default perfectly centered full-stage framing
      _v1.set(0.05 + driftX, 1.35 + driftY, fittedZ);
      _v2.set(0.05, 0.35, 0);

      const focus = current.cameraFocus;
      if (focus === 'q0' || focus === 'q1' || focus === 'q2' || focus === 'q_dead') {
        const p = NODE_POSITIONS[focus];
        _v1.set(p.x * 0.14 + driftX * 0.5, p.y * 0.12 + 1.25 + driftY * 0.5, fittedZ * 0.95);
        _v2.set(p.x * 0.1 + 0.05, p.y * 0.1 + 0.35, 0);
      } else if (focus === 'transition' && current.activeTransition) {
        const pFrom = NODE_POSITIONS[current.activeTransition.from];
        const pTo = NODE_POSITIONS[current.activeTransition.to];
        _v3.copy(pFrom).add(pTo).multiplyScalar(0.5);
        _v1.set(_v3.x * 0.14 + driftX * 0.45, _v3.y * 0.12 + 1.3 + driftY * 0.45, fittedZ * 0.96);
        _v2.set(_v3.x * 0.1 + 0.05, _v3.y * 0.1 + 0.35, 0);
      } else if (focus === 'tape') {
        _v1.set(0.05 + driftX * 0.4, 1.7 + driftY * 0.35, fittedZ * 0.98);
        _v2.set(0.05, 0.65, 0);
      }

      camera.position.x = THREE.MathUtils.damp(camera.position.x, _v1.x, 2.0, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, _v1.y, 2.0, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, _v1.z, 2.0, dt);

      _lookTarget.x = THREE.MathUtils.damp(_lookTarget.x, _v2.x, 2.2, dt);
      _lookTarget.y = THREE.MathUtils.damp(_lookTarget.y, _v2.y, 2.2, dt);
      _lookTarget.z = THREE.MathUtils.damp(_lookTarget.z, _v2.z, 2.2, dt);

      camera.lookAt(_lookTarget);
    }

    function tick() {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.08);
      const elapsed = clock.getElapsedTime();
      updateScene(dt, elapsed);
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);

      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else {
            m.material?.dispose();
          }
        }
      });
      nodeVisuals.forEach((n) => {
        n.badgeIdleTex.dispose();
        n.badgeActiveTex.dispose();
      });
      edgeVisuals.forEach((e) => {
        e.labelIdleTex.dispose();
        e.labelActiveTex.dispose();
      });
      floorGridTex.dispose();
      contactTex.dispose();
      particleTex.dispose();
      startTagTex.dispose();
      envTexture.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      canvasRef.current = null;
    };
  }, []);

  return (
    <div
      ref={mountRef}
      className="absolute inset-0 w-full h-full select-none"
      aria-label="3D Deterministic Finite Automaton Presentation Stage"
    />
  );
});
