import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import gsap from 'gsap';
import { GRID_SIZE, HoverCellInfo, OverlayMode, TileType } from './types';

export type FabSlot = 'bed' | 'commode';

export interface PovCallout {
  active: boolean;
  progress: number;
  title: string;
  detail: string;
  badge: string;
  tone: 'safe' | 'warn' | 'info';
}

export interface SceneCallbacks {
  onCellClick: (x: number, y: number) => void;
  onCellPaint?: (x: number, y: number) => void;
  onCellHover: (info: HoverCellInfo | null) => void;
  onPovUpdate?: (callout: PovCallout | null) => void;
  onPovEnd?: () => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

const HALF = GRID_SIZE / 2;
const MAX_INSTANCES = GRID_SIZE * GRID_SIZE;
const MAX_POINT_LIGHTS = 6;

export class SafeStepScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;

  private ambientLight: THREE.AmbientLight;
  private dirLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private nightLights: THREE.PointLight[] = [];

  private gridGroup: THREE.Group;
  private mapGridHelper: THREE.GridHelper;
  private raycastPlane: THREE.Mesh;
  private cursorRing: THREE.Mesh;

  // Instanced meshes for 60 FPS rendering
  private floorBedroomMesh: THREE.InstancedMesh;
  private floorWetMesh: THREE.InstancedMesh;
  private wallMesh: THREE.InstancedMesh;
  private wallRimMesh: THREE.InstancedMesh;
  private grabWallMesh: THREE.InstancedMesh;
  private grabBarRailMesh: THREE.InstancedMesh;
  private rugMesh: THREE.InstancedMesh;
  private thresholdMesh: THREE.InstancedMesh;
  private antiSkidMesh: THREE.InstancedMesh;
  private rampMesh: THREE.InstancedMesh;
  private nightLightBulbMesh: THREE.InstancedMesh;
  private nightLightConeMesh: THREE.InstancedMesh;
  private bedMesh: THREE.InstancedMesh;
  private commodeMesh: THREE.InstancedMesh;
  private windowMesh: THREE.InstancedMesh;
  private curtainMesh: THREE.InstancedMesh;
  private overlayMesh: THREE.InstancedMesh;

  private pathMesh: THREE.Mesh | null = null;
  private pathMaterial: THREE.MeshStandardMaterial;

  // Interactive Particle Systems & Acoustic Wave Field
  private particleSprite: THREE.CanvasTexture;
  private reconstructParticles: THREE.Points;
  private hazardParticles: THREE.Points;
  private luxParticles: THREE.Points;
  private pathParticles: THREE.Points;
  private wavePoints: THREE.Points;
  private waveShaderMesh: THREE.Mesh;
  private waveShaderMat: THREE.ShaderMaterial;
  private pathCurve: THREE.CatmullRomCurve3 | null = null;
  private soundSources: Array<{ wx: number; wz: number; db: number }> = [];
  private povTimeline: gsap.core.Timeline | null = null;
  private isPovActive = false;
  private lastPovSample: { gx: number; gy: number; t: number } | null = null;

  // Lightweight Fab / Unreal Engine .GLB Custom Component Slots
  private gltfLoader = new GLTFLoader();
  private customModelsGroup = new THREE.Group();
  private luxuryFixturesGroup = new THREE.Group();
  private fabTemplates: Partial<Record<FabSlot, THREE.Group>> = {};
  private fabPlaced: Partial<Record<FabSlot, THREE.Group>> = {};

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(-99, -99);
  private lastHovered: { x: number; y: number } | null = null;
  private lastPaintedKey = '';
  private isPointerDown = false;
  private pointerDownPos = { x: 0, y: 0 };

  private latestTiles: Uint8Array = new Uint8Array(MAX_INSTANCES);
  private latestRisk: Float32Array = new Float32Array(MAX_INSTANCES);
  private latestLux: Float32Array = new Float32Array(MAX_INSTANCES);
  private latestDb: Float32Array = new Float32Array(MAX_INSTANCES);
  private latestSafePath: Uint8Array = new Uint8Array(0);
  private latestAvgPathRisk = 80;

  private overlayMode: OverlayMode = 'risk';
  private overlayVisible = true;
  private mapMode = false;
  private isNightMode = true;
  private nightMix = 1;
  private targetNightMix = 1;
  private animId = 0;
  private isDisposed = false;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private clock = new THREE.Clock();
  private callbacks: SceneCallbacks;
  private cleanupListeners: Array<() => void> = [];

  private readonly nightBg = new THREE.Color('#090d16');
  private readonly dayBg = new THREE.Color('#f1f5f9');
  private readonly tmpColor = new THREE.Color();
  private readonly dummy = new THREE.Object3D();

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = this.nightBg.clone();
    this.scene.fog = new THREE.FogExp2('#090d16', 0.012);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(28, width / height, 0.1, 220);
    this.camera.position.set(28, 30, 28);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI / 2.15;
    this.controls.minDistance = 16;
    this.controls.maxDistance = 64;
    this.controls.target.set(0, 0.5, 0);

    // Post-processing
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.42,
      0.55,
      0.82
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Lighting
    this.ambientLight = new THREE.AmbientLight('#94a3b8', 0.22);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight('#cbd5e1', '#1e293b', 0.24);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight('#e2e8f0', 0.45);
    this.dirLight.position.set(14, 26, 16);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.near = 2;
    this.dirLight.shadow.camera.far = 70;
    const d = 16;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.0005;
    this.scene.add(this.dirLight);

    for (let i = 0; i < MAX_POINT_LIGHTS; i++) {
      const pl = new THREE.PointLight('#fbbf24', 0, 12, 1.5);
      pl.position.set(0, -10, 0);
      this.scene.add(pl);
      this.nightLights.push(pl);
    }

    // Architectural base slab
    const slabGeo = new THREE.BoxGeometry(GRID_SIZE + 1.2, 0.5, GRID_SIZE + 1.2);
    const slabMat = new THREE.MeshStandardMaterial({
      color: '#0f172a',
      roughness: 0.85,
      metalness: 0.1,
    });
    const slab = new THREE.Mesh(slabGeo, slabMat);
    slab.position.set(0, -0.35, 0);
    slab.receiveShadow = true;
    this.scene.add(slab);

    const bgGrid = new THREE.GridHelper(38, 38, '#1e293b', '#131b26');
    bgGrid.position.y = -0.09;
    this.scene.add(bgGrid);

    // Floor grid for spatial reference
    const gridHelper = new THREE.GridHelper(
      GRID_SIZE,
      GRID_SIZE,
      '#223045',
      '#111827'
    );
    gridHelper.position.y = 0.01;
    this.scene.add(gridHelper);

    this.gridGroup = new THREE.Group();
    this.scene.add(this.gridGroup);

    // Crisp 24x24 architectural blueprint grid visible in Map Room mode
    this.mapGridHelper = new THREE.GridHelper(GRID_SIZE, GRID_SIZE, '#38bdf8', '#1e3a5f');
    this.mapGridHelper.position.y = 0.08;
    this.mapGridHelper.visible = false;
    this.scene.add(this.mapGridHelper);

    this.raycastPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(GRID_SIZE, GRID_SIZE),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.raycastPlane.rotation.x = -Math.PI / 2;
    this.raycastPlane.position.y = 0.02;
    this.scene.add(this.raycastPlane);

    const ringGeo = new THREE.RingGeometry(0.38, 0.48, 4);
    ringGeo.rotateZ(Math.PI / 4);
    ringGeo.rotateX(-Math.PI / 2);
    this.cursorRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      })
    );
    this.cursorRing.visible = false;
    this.cursorRing.position.y = 0.12;
    this.scene.add(this.cursorRing);

    const tileGeo = this.createRoundedBoxGeo(0.97, 0.12, 0.97, 0.04, 0.015, 3);
    this.floorBedroomMesh = this.createInstanced(
      tileGeo,
      new THREE.MeshStandardMaterial({ color: '#6b5344', roughness: 0.62, metalness: 0.04 }),
      true
    );
    this.floorWetMesh = this.createInstanced(
      tileGeo,
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.16, metalness: 0.22 }),
      true
    );

    const wallGeo = new THREE.BoxGeometry(0.99, 2.6, 0.99);
    this.wallMesh = this.createInstanced(
      wallGeo,
      new THREE.MeshStandardMaterial({ color: '#3b4252', roughness: 0.88, metalness: 0.03 }),
      true,
      true
    );
    this.wallRimMesh = this.createInstanced(
      this.createRoundedBoxGeo(1.01, 0.06, 1.01, 0.02, 0.012, 2),
      new THREE.MeshStandardMaterial({
        color: '#64748b',
        roughness: 0.65,
        metalness: 0.08,
      }),
      false
    );
    this.grabWallMesh = this.createInstanced(
      wallGeo,
      new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.78, metalness: 0.08 }),
      true,
      true
    );
    this.grabBarRailMesh = this.createInstanced(
      new THREE.CapsuleGeometry(0.048, 0.72, 6, 14),
      new THREE.MeshStandardMaterial({
        color: '#f1f5f9',
        roughness: 0.18,
        metalness: 0.92,
      }),
      false
    );

    this.rugMesh = this.createInstanced(
      this.createRoundedBoxGeo(0.92, 0.065, 0.92, 0.12, 0.02, 4),
      new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.96, metalness: 0 }),
      true
    );

    this.thresholdMesh = this.createInstanced(
      this.createRoundedBoxGeo(0.96, 0.28, 0.96, 0.06, 0.03, 3),
      new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.58, metalness: 0.05 }),
      true,
      true
    );

    this.antiSkidMesh = this.createInstanced(
      this.createRoundedBoxGeo(0.92, 0.07, 0.92, 0.12, 0.02, 4),
      new THREE.MeshStandardMaterial({
        color: '#059669',
        roughness: 0.9,
        metalness: 0.04,
      }),
      true
    );

    this.rampMesh = this.createInstanced(
      this.createRoundedBoxGeo(0.94, 0.13, 0.94, 0.08, 0.045, 4),
      new THREE.MeshStandardMaterial({
        color: '#0284c7',
        roughness: 0.45,
        metalness: 0.12,
      }),
      true
    );

    this.nightLightBulbMesh = this.createInstanced(
      new THREE.SphereGeometry(0.16, 18, 18),
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: '#fbbf24',
        emissiveIntensity: 2.0,
        roughness: 0.2,
      }),
      false
    );

    this.nightLightConeMesh = this.createInstanced(
      new THREE.CircleGeometry(3.2, 28),
      new THREE.MeshBasicMaterial({
        color: '#fbbf24',
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      }),
      false
    );

    // Dynamic Bed & Commode blocks so custom-painted layouts render accurately
    this.bedMesh = this.createInstanced(
      this.createRoundedBoxGeo(0.96, 0.72, 0.96, 0.1, 0.03, 3),
      new THREE.MeshStandardMaterial({ color: '#3b82f6', roughness: 0.85, metalness: 0.05 }),
      true,
      true
    );

    this.commodeMesh = this.createInstanced(
      new THREE.CylinderGeometry(0.38, 0.34, 0.82, 18),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.18, metalness: 0.06 }),
      true,
      true
    );

    // StreetWindow (translucent glass pane with subtle sky reflection)
    this.windowMesh = this.createInstanced(
      this.createRoundedBoxGeo(0.94, 1.9, 0.34, 0.04, 0.02, 2),
      new THREE.MeshPhysicalMaterial({
        color: '#bae6fd',
        emissive: '#0ea5e9',
        emissiveIntensity: 0.22,
        transparent: true,
        opacity: 0.52,
        roughness: 0.08,
        metalness: 0.1,
      }),
      false
    );

    // AcousticCurtain (smooth pleated indigo acoustic drape)
    this.curtainMesh = this.createInstanced(
      this.createPleatedCurtainGeo(0.92, 2.2, 0.42),
      new THREE.MeshStandardMaterial({
        color: '#4f46e5',
        roughness: 0.9,
        metalness: 0.02,
      }),
      true,
      true
    );

    // Unified per-instance colored overlay mesh (Risk | Acoustic dB | Night Lux)
    this.overlayMesh = this.createInstanced(
      new THREE.PlaneGeometry(0.92, 0.92),
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
      }),
      false
    );

    this.pathMaterial = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      emissive: '#ef4444',
      emissiveIntensity: 1.4,
      roughness: 0.25,
      metalness: 0.1,
    });

    this.particleSprite = this.createGlowSprite();

    // 1. Hazard ember particles (rising over high-risk cells)
    const maxHazardPts = 220;
    const hazGeo = new THREE.BufferGeometry();
    hazGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxHazardPts * 3), 3));
    hazGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(maxHazardPts * 3), 3));
    hazGeo.setDrawRange(0, 0);
    this.hazardParticles = new THREE.Points(
      hazGeo,
      new THREE.PointsMaterial({
        size: 0.48,
        map: this.particleSprite,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.scene.add(this.hazardParticles);

    // 2. Warm lux photon particles around night lights
    const maxLuxPts = 140;
    const luxGeo = new THREE.BufferGeometry();
    luxGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxLuxPts * 3), 3));
    luxGeo.setDrawRange(0, 0);
    this.luxParticles = new THREE.Points(
      luxGeo,
      new THREE.PointsMaterial({
        color: '#fde68a',
        size: 0.42,
        map: this.particleSprite,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.scene.add(this.luxParticles);

    // 3. Flowing guide particles along bed-to-bath safest path
    const pathPtCount = 48;
    const pathPGeo = new THREE.BufferGeometry();
    pathPGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pathPtCount * 3), 3));
    this.pathParticles = new THREE.Points(
      pathPGeo,
      new THREE.PointsMaterial({
        color: '#34d399',
        size: 0.45,
        map: this.particleSprite,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.scene.add(this.pathParticles);

    // 4. 3D Acoustic Decibel Wave Field (48 x 48 = 2304 wave nodes)
    const waveGrid = 48;
    const waveCount = waveGrid * waveGrid;
    const wavePos = new Float32Array(waveCount * 3);
    const waveCol = new Float32Array(waveCount * 3);
    for (let j = 0; j < waveGrid; j++) {
      for (let i = 0; i < waveGrid; i++) {
        const k = j * waveGrid + i;
        wavePos[k * 3] = (i / (waveGrid - 1) - 0.5) * (GRID_SIZE - 0.8);
        wavePos[k * 3 + 1] = 0.22;
        wavePos[k * 3 + 2] = (j / (waveGrid - 1) - 0.5) * (GRID_SIZE - 0.8);
        waveCol[k * 3] = 0.06;
        waveCol[k * 3 + 1] = 0.72;
        waveCol[k * 3 + 2] = 0.5;
      }
    }
    const waveGeo = new THREE.BufferGeometry();
    waveGeo.setAttribute('position', new THREE.BufferAttribute(wavePos, 3));
    waveGeo.setAttribute('color', new THREE.BufferAttribute(waveCol, 3));
    this.wavePoints = new THREE.Points(
      waveGeo,
      new THREE.PointsMaterial({
        size: 0.34,
        map: this.particleSprite,
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.wavePoints.visible = false;
    this.scene.add(this.wavePoints);

    // Smooth GLSL Concentric Acoustic Wave Ring Plane (Mockup 2)
    this.waveShaderMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uDensity: { value: 2.6 },
        uStreetPos: { value: new THREE.Vector2(-11.5, -2.5) },
        uBathPos: { value: new THREE.Vector2(8.0, -6.5) },
        uHasStreet: { value: 1.0 },
      },
      vertexShader: `
        varying vec2 vWorldXZ;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldXZ = wp.xz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uDensity;
        uniform vec2 uStreetPos;
        uniform vec2 uBathPos;
        uniform float uHasStreet;
        varying vec2 vWorldXZ;

        void main() {
          vec3 col = vec3(0.0);
          float alpha = 0.0;

          if (uHasStreet > 0.5) {
            float d1 = length(vWorldXZ - uStreetPos);
            float w1 = pow(0.5 + 0.5 * sin(d1 * uDensity - uTime * 3.0), 6.0);
            float fall1 = exp(-d1 * 0.09);
            vec3 c1 = mix(vec3(0.88, 0.11, 0.28), vec3(0.96, 0.62, 0.04), clamp(d1 / 8.0, 0.0, 1.0));
            c1 = mix(c1, vec3(0.06, 0.72, 0.55), clamp((d1 - 7.0) / 8.0, 0.0, 1.0));
            col += c1 * w1 * fall1 * 0.85;
            alpha += w1 * fall1 * 0.78;
          }

          float d2 = length(vWorldXZ - uBathPos);
          float w2 = pow(0.5 + 0.5 * sin(d2 * (uDensity * 1.15) - uTime * 2.6), 6.0);
          float fall2 = exp(-d2 * 0.13);
          vec3 c2 = mix(vec3(0.96, 0.62, 0.04), vec3(0.06, 0.72, 0.55), clamp(d2 / 6.5, 0.0, 1.0));
          col += c2 * w2 * fall2 * 0.75;
          alpha += w2 * fall2 * 0.68;

          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
        }
      `,
    });
    this.waveShaderMesh = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), this.waveShaderMat);
    this.waveShaderMesh.rotation.x = -Math.PI / 2;
    this.waveShaderMesh.position.y = 0.28;
    this.waveShaderMesh.visible = false;
    this.scene.add(this.waveShaderMesh);

    // 5. Full Real-World Micro-Particle Room Reconstruction (up to 20,000 tiny particles)
    const maxReconPts = 20000;
    const reconGeo = new THREE.BufferGeometry();
    reconGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxReconPts * 3), 3));
    reconGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(maxReconPts * 3), 3));
    reconGeo.setDrawRange(0, 0);
    this.reconstructParticles = new THREE.Points(
      reconGeo,
      new THREE.PointsMaterial({
        size: 0.145,
        map: this.particleSprite,
        vertexColors: true,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      })
    );
    this.hazardParticles.visible = false;
    this.luxParticles.visible = false;
    this.pathParticles.visible = false;
    this.reconstructParticles.visible = false;
    this.scene.add(this.reconstructParticles);
    this.scene.add(this.customModelsGroup);
    this.scene.add(this.luxuryFixturesGroup);
    this.buildArchitecturalFixtures();
    this.initDefaultSculptedFurniture();

    this.bindEvents();
    this.animate();
  }

  private createGlowSprite(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.75)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  private createInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    receiveShadow: boolean,
    castShadow = false
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, MAX_INSTANCES);
    mesh.count = 0;
    mesh.receiveShadow = receiveShadow;
    mesh.castShadow = castShadow;
    this.gridGroup.add(mesh);
    return mesh;
  }

  private cellToWorld(gx: number, gy: number): [number, number] {
    return [gx - HALF + 0.5, gy - HALF + 0.5];
  }

  public playIntroCamera(): void {
    if (this.reducedMotion) {
      this.camera.position.set(24, 24, 24);
      this.controls.target.set(0, 0.5, 0);
      this.controls.update();
      return;
    }
    gsap.to(this.camera.position, {
      x: 24,
      y: 24,
      z: 24,
      duration: 1.5,
      ease: 'power3.out',
    });
  }

  public setCameraPreset(preset: 'iso' | 'top' | 'front'): void {
    const pos =
      preset === 'top'
        ? { x: 0, y: 46, z: 0.01 }
        : preset === 'front'
          ? { x: 0, y: 16, z: 36 }
          : { x: 24, y: 24, z: 24 };
    if (this.reducedMotion) {
      this.camera.position.set(pos.x, pos.y, pos.z);
      this.controls.target.set(0, 0.5, 0);
      this.controls.update();
      return;
    }
    gsap.to(this.camera.position, { ...pos, duration: 0.85, ease: 'power3.inOut' });
    gsap.to(this.controls.target, { x: 0, y: 0.5, z: 0, duration: 0.85, ease: 'power3.inOut' });
  }

  public setZoomDistance(distance: number): void {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.camera.position.copy(this.controls.target).addScaledVector(dir, distance);
    this.controls.update();
  }

  private createRoundedBoxGeo(
    w: number,
    h: number,
    d: number,
    r = 0.08,
    bevel = 0.025,
    curveSegments = 4
  ): THREE.BufferGeometry {
    const innerW = Math.max(0.05, w - bevel * 2);
    const innerD = Math.max(0.05, d - bevel * 2);
    const innerH = Math.max(0.02, h - bevel * 2);
    const rad = Math.min(r, innerW * 0.45, innerD * 0.45);
    const hw = innerW / 2;
    const hd = innerD / 2;

    const shape = new THREE.Shape();
    shape.moveTo(-hw + rad, -hd);
    shape.lineTo(hw - rad, -hd);
    shape.quadraticCurveTo(hw, -hd, hw, -hd + rad);
    shape.lineTo(hw, hd - rad);
    shape.quadraticCurveTo(hw, hd, hw - rad, hd);
    shape.lineTo(-hw + rad, hd);
    shape.quadraticCurveTo(-hw, hd, -hw, hd - rad);
    shape.lineTo(-hw, -hd + rad);
    shape.quadraticCurveTo(-hw, -hd, -hw + rad, -hd);

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: innerH,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: Math.max(2, curveSegments - 1),
      curveSegments,
    });
    geo.rotateX(-Math.PI / 2);
    geo.center();
    return geo;
  }

  private createPleatedCurtainGeo(w: number, h: number, d: number): THREE.BufferGeometry {
    const shape = new THREE.Shape();
    const hw = w / 2;
    const pleats = 4;
    const amp = d * 0.28;
    const baseD = d * 0.35;

    shape.moveTo(-hw, -baseD * 0.5);
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const x = -hw + t * w;
      const y = baseD * 0.5 + Math.sin(t * Math.PI * 2 * pleats) * amp;
      if (i === 0) shape.lineTo(x, y);
      else shape.lineTo(x, y);
    }
    for (let i = 24; i >= 0; i--) {
      const t = i / 24;
      const x = -hw + t * w;
      const y = -baseD * 0.5 + Math.sin(t * Math.PI * 2 * pleats) * amp;
      shape.lineTo(x, y);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: h,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 2,
      curveSegments: 4,
    });
    geo.rotateX(-Math.PI / 2);
    geo.center();
    return geo;
  }

  private initDefaultSculptedFurniture(): void {
    // Sculpted realistic Bed (rounded walnut frame, legs, cushioned headboard, plush mattress, folded duvet, soft pillows)
    const bed = new THREE.Group();
    const walnut = new THREE.MeshStandardMaterial({ color: '#4a3222', roughness: 0.55, metalness: 0.05 });
    const headboardFabric = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.88 });
    const mattressMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.82 });
    const duvetMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.9 });
    const cuffMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.85 });
    const pillowMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.78 });

    // 4 cylindrical walnut legs
    const legGeo = new THREE.CylinderGeometry(0.11, 0.08, 0.22, 14);
    for (const [lx, lz] of [[-2.45, -2.85], [2.45, -2.85], [-2.45, 2.85], [2.45, 2.85]]) {
      const leg = new THREE.Mesh(legGeo, walnut);
      leg.position.set(lx, 0.11, lz);
      leg.castShadow = true;
      bed.add(leg);
    }

    const frame = new THREE.Mesh(this.createRoundedBoxGeo(5.6, 0.3, 6.4, 0.22, 0.04, 5), walnut);
    frame.position.set(0, 0.32, 0);
    frame.castShadow = true;
    frame.receiveShadow = true;

    const headboard = new THREE.Mesh(this.createRoundedBoxGeo(5.6, 1.38, 0.34, 0.16, 0.04, 4), walnut);
    headboard.position.set(0, 0.82, -3.02);
    headboard.castShadow = true;

    const cushionPad = new THREE.Mesh(this.createRoundedBoxGeo(5.1, 0.95, 0.14, 0.14, 0.04, 4), headboardFabric);
    cushionPad.position.set(0, 0.92, -2.82);
    cushionPad.castShadow = true;

    const mattress = new THREE.Mesh(this.createRoundedBoxGeo(5.15, 0.34, 5.85, 0.24, 0.06, 5), mattressMat);
    mattress.position.set(0, 0.56, 0.08);
    mattress.castShadow = true;
    mattress.receiveShadow = true;

    const duvet = new THREE.Mesh(this.createRoundedBoxGeo(5.26, 0.2, 4.15, 0.26, 0.06, 5), duvetMat);
    duvet.position.set(0, 0.74, 0.96);
    duvet.castShadow = true;

    const duvetCuff = new THREE.Mesh(this.createRoundedBoxGeo(5.22, 0.12, 0.55, 0.16, 0.04, 4), cuffMat);
    duvetCuff.position.set(0, 0.8, -0.92);
    duvetCuff.castShadow = true;

    for (const px of [-1.25, 1.25]) {
      const pillow = new THREE.Mesh(this.createRoundedBoxGeo(1.92, 0.22, 1.08, 0.28, 0.07, 5), pillowMat);
      pillow.position.set(px, 0.79, -2.12);
      pillow.rotation.x = 0.08;
      pillow.castShadow = true;
      bed.add(pillow);
    }
    bed.add(frame, headboard, cushionPad, mattress, duvet, duvetCuff);
    this.fabTemplates.bed = bed;

    // Sculpted realistic Porcelain Commode
    const com = new THREE.Group();
    const porcelain = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.16, metalness: 0.05 });
    const chrome = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.15, metalness: 0.9 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.36, 0.54, 24), porcelain);
    base.position.set(0, 0.27, 0.18);
    base.castShadow = true;
    const seat = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.095, 14, 28), porcelain);
    seat.rotation.x = Math.PI / 2;
    seat.position.set(0, 0.57, 0.18);
    const tank = new THREE.Mesh(this.createRoundedBoxGeo(0.98, 0.92, 0.42, 0.14, 0.04, 4), porcelain);
    tank.position.set(0, 0.64, -0.42);
    tank.castShadow = true;
    const flushBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 14), chrome);
    flushBtn.position.set(0, 1.11, -0.42);
    com.add(base, seat, tank, flushBtn);
    this.fabTemplates.commode = com;
  }

  private buildArchitecturalFixtures(): void {
    // Glass shower enclosure + chrome showerhead (repositioned dynamically in syncFabModels)
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#bae6fd',
      transparent: true,
      opacity: 0.22,
      roughness: 0.08,
      metalness: 0.1,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.18,
      metalness: 0.9,
    });
    const showerPane1 = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.2, 3.0), glassMat);
    showerPane1.position.set(-1.4, 1.15, 0);
    const showerPane2 = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.2, 0.06), glassMat);
    showerPane2.position.set(0, 1.15, -1.5);
    const showerHead = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.06, 16), chromeMat);
    showerHead.position.set(0.5, 2.2, 0.5);
    this.luxuryFixturesGroup.add(showerPane1, showerPane2, showerHead);
  }

  public setTopDownView(enabled: boolean): void {
    const targetPos = enabled ? { x: 0, y: 46, z: 0.01 } : { x: 24, y: 24, z: 24 };
    const targetLook = enabled ? { x: 0, y: 0, z: 0 } : { x: 0, y: 0.5, z: 0 };

    if (this.reducedMotion) {
      this.camera.position.set(targetPos.x, targetPos.y, targetPos.z);
      this.controls.target.set(targetLook.x, targetLook.y, targetLook.z);
      this.controls.update();
      return;
    }

    gsap.to(this.camera.position, {
      ...targetPos,
      duration: 0.9,
      ease: 'power3.inOut',
    });
    gsap.to(this.controls.target, {
      ...targetLook,
      duration: 0.9,
      ease: 'power3.inOut',
    });
  }

  public setMapMode(enabled: boolean): void {
    this.mapMode = enabled;
    this.controls.enableRotate = !enabled;
    this.mapGridHelper.visible = enabled;
    this.waveShaderMesh.visible =
      this.overlayVisible && (enabled || this.overlayMode === 'acoustic');
    this.wavePoints.visible = false;
    this.setTopDownView(enabled);
  }

  public setWaveDensity(density: number): void {
    this.waveShaderMat.uniforms.uDensity.value = density;
  }

  public isPovRunning(): boolean {
    return this.isPovActive;
  }

  public refreshPovCallout(): void {
    if (!this.isPovActive || !this.lastPovSample) return;
    const { gx, gy, t } = this.lastPovSample;
    this.callbacks.onPovUpdate?.(this.evaluatePovCallout(gx, gy, t));
  }

  public walkSafePath(): boolean {
    if (this.isPovActive) {
      this.stopPovWalkthrough();
      return true;
    }
    if (this.latestSafePath.length < 4) return false;

    const points: THREE.Vector3[] = [];
    for (let i = 0; i < this.latestSafePath.length; i += 2) {
      const gx = this.latestSafePath[i];
      const gy = this.latestSafePath[i + 1];
      const [wx, wz] = this.cellToWorld(gx, gy);
      points.push(new THREE.Vector3(wx, 1.55, wz));
    }

    const povCurve = new THREE.CatmullRomCurve3(points);
    this.isPovActive = true;
    this.controls.enabled = false;

    const firstPt = povCurve.getPointAt(0);
    const firstLook = povCurve.getPointAt(Math.min(1, 0.14));
    const state = { t: 0 };
    this.povTimeline?.kill();
    this.povTimeline = gsap.timeline();

    // Smoothly transition from 28° isometric FOV to 62° human eye-level POV
    this.povTimeline
      .to(this.camera, {
        fov: 62,
        duration: 0.7,
        ease: 'power2.inOut',
        onUpdate: () => this.camera.updateProjectionMatrix(),
      })
      .to(
        this.camera.position,
        {
          x: firstPt.x,
          y: firstPt.y,
          z: firstPt.z,
          duration: 0.7,
          ease: 'power2.inOut',
          onUpdate: () => this.camera.lookAt(firstLook.x, 1.32, firstLook.z),
        },
        '<'
      )
      .to(state, {
        t: 1,
        duration: Math.max(8.5, points.length * 0.6),
        ease: 'none',
        repeat: -1,
        repeatDelay: 0.85,
        onUpdate: () => {
          const pos = povCurve.getPointAt(state.t);
          const lookT = state.t + 0.14;
          let lookPt: THREE.Vector3;
          if (lookT <= 1) {
            lookPt = povCurve.getPointAt(lookT);
          } else {
            const tangent = povCurve.getTangentAt(Math.min(0.99, state.t)).normalize();
            lookPt = pos.clone().addScaledVector(tangent, 1.5);
          }
          const bob = this.reducedMotion ? 0 : Math.sin(state.t * Math.PI * 10) * 0.035;

          this.camera.position.set(pos.x, pos.y + bob, pos.z);
          this.controls.target.set(lookPt.x, 1.32, lookPt.z);
          this.camera.lookAt(lookPt.x, 1.32, lookPt.z);

          const gx = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(pos.x + HALF)));
          const gy = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(pos.z + HALF)));
          this.lastPovSample = { gx, gy, t: state.t };
          this.callbacks.onPovUpdate?.(this.evaluatePovCallout(gx, gy, state.t));
        },
      });
    return true;
  }

  public stopPovWalkthrough(): void {
    this.povTimeline?.kill();
    this.povTimeline = null;
    if (!this.isPovActive) return;
    this.isPovActive = false;
    this.lastPovSample = null;
    this.controls.enabled = true;
    this.callbacks.onPovUpdate?.(null);
    this.callbacks.onPovEnd?.();
    gsap.to(this.camera, {
      fov: 28,
      duration: 0.75,
      ease: 'power3.inOut',
      onUpdate: () => this.camera.updateProjectionMatrix(),
    });
    this.setTopDownView(this.mapMode);
  }

  private evaluatePovCallout(gx: number, gy: number, progress: number): PovCallout {
    let foundFix: { tile: number; risk: number; lux: number; db: number } | null = null;
    let foundHazard: { tile: number; risk: number; lux: number; db: number } | null = null;

    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx < 0 || ny < 0 || nx >= GRID_SIZE || ny >= GRID_SIZE) continue;
        const idx = ny * GRID_SIZE + nx;
        const t = this.latestTiles[idx];
        const r = this.latestRisk[idx] ?? 0;
        const l = this.latestLux[idx] ?? 4;
        const d = this.latestDb[idx] ?? 30;

        if (
          t === TileType.BeveledRamp ||
          t === TileType.GrabBarWall ||
          t === TileType.AntiSkidMat ||
          t === TileType.MotionNightLight ||
          t === TileType.AcousticCurtain
        ) {
          foundFix = { tile: t, risk: r, lux: l, db: d };
        } else if (
          t === TileType.DoorThreshold ||
          t === TileType.LooseRug ||
          t === TileType.WetBathroomTile
        ) {
          foundHazard = { tile: t, risk: r, lux: l, db: d };
        }
      }
    }

    if (foundFix) {
      switch (foundFix.tile) {
        case TileType.BeveledRamp:
          return {
            active: true,
            progress,
            title: 'Beveled Threshold Ramp (₹450)',
            detail: 'Eliminates the raised chaukhat step—feet & walkers glide across smoothly.',
            badge: `Risk ${Math.round(foundFix.risk)}%`,
            tone: 'safe',
          };
        case TileType.GrabBarWall:
          return {
            active: true,
            progress,
            title: 'SS Wall Grab Bar (₹800)',
            detail: 'Provides steady hand support and cuts nearby slip/fall risk by 55%.',
            badge: '55% Risk Cut',
            tone: 'safe',
          };
        case TileType.AntiSkidMat:
          return {
            active: true,
            progress,
            title: 'Anti-Skid Rubber Mat (₹350)',
            detail: 'High-traction grip over wet vitrified tiles & loose doormat zones.',
            badge: `Risk ${Math.round(foundFix.risk)}%`,
            tone: 'safe',
          };
        case TileType.MotionNightLight:
          return {
            active: true,
            progress,
            title: 'Motion LED Night Light (₹250)',
            detail: `Warm 2:00 AM beam boosts floor visibility to ${Math.round(foundFix.lux)} lx.`,
            badge: `${Math.round(foundFix.lux)} lx`,
            tone: 'safe',
          };
        case TileType.AcousticCurtain:
          return {
            active: true,
            progress,
            title: 'Acoustic Curtain / Seal (₹600)',
            detail: 'Absorbs -11 dB of street traffic noise for deeper, steadier rest.',
            badge: '-11 dB',
            tone: 'safe',
          };
      }
    }

    if (foundHazard) {
      return {
        active: true,
        progress,
        title:
          foundHazard.tile === TileType.DoorThreshold
            ? 'Unfixed Chaukhat Step!'
            : foundHazard.tile === TileType.LooseRug
              ? 'Loose Doormat Trip Hazard'
              : 'Slippery Wet Vitrified Tile',
        detail: `High fall risk (${Math.round(foundHazard.risk)}%) at ${Math.round(foundHazard.lux)} lx. Install a fix here.`,
        badge: `Risk ${Math.round(foundHazard.risk)}%`,
        tone: 'warn',
      };
    }

    const idx = gy * GRID_SIZE + gx;
    return {
      active: true,
      progress,
      title: '2:00 AM Bed-to-Bath Walkthrough',
      detail: `Walking safest route • Light: ${Math.round(this.latestLux[idx] ?? 4)} lx • Sound: ${Math.round(this.latestDb[idx] ?? 30)} dB`,
      badge: `${Math.round(progress * 100)}%`,
      tone: 'info',
    };
  }

  public setNightMode(enabled: boolean): void {
    this.isNightMode = enabled;
    this.targetNightMix = enabled ? 1 : 0;
  }

  public setOverlayMode(mode: OverlayMode, visible: boolean): void {
    this.overlayMode = mode;
    this.overlayVisible = visible;
    this.overlayMesh.visible = visible && mode !== 'acoustic';
    this.wavePoints.visible = false;
    this.waveShaderMesh.visible = visible && (mode === 'acoustic' || this.mapMode);
    this.updateFromWasm(
      this.latestTiles,
      this.latestRisk,
      this.latestLux,
      this.latestDb,
      this.latestSafePath,
      this.latestAvgPathRisk
    );
  }

  public setShowHeatmap(show: boolean): void {
    this.overlayVisible = show;
    this.overlayMesh.visible = show && this.overlayMode !== 'acoustic';
    this.wavePoints.visible = false;
    this.waveShaderMesh.visible = show && (this.overlayMode === 'acoustic' || this.mapMode);
  }

  public updateFromWasm(
    tiles: Uint8Array,
    risk: Float32Array,
    lux: Float32Array,
    db: Float32Array,
    safePath: Uint8Array,
    avgPathRisk: number
  ): void {
    this.latestTiles = tiles;
    this.latestRisk = risk;
    this.latestLux = lux;
    this.latestDb = db;
    this.latestSafePath = safePath;
    this.latestAvgPathRisk = avgPathRisk;

    let cBedFloor = 0,
      cWet = 0,
      cWall = 0,
      cWallRim = 0,
      cGrabWall = 0,
      cRug = 0,
      cThresh = 0,
      cMat = 0,
      cRamp = 0,
      cLight = 0,
      cBed = 0,
      cCommode = 0,
      cWindow = 0,
      cCurtain = 0,
      cOverlay = 0;

    let lightPoolIdx = 0;
    for (const pl of this.nightLights) {
      pl.intensity = 0;
    }

    this.soundSources = [];
    const hazPosAttr = this.hazardParticles.geometry.getAttribute('position') as THREE.BufferAttribute;
    const hazColAttr = this.hazardParticles.geometry.getAttribute('color') as THREE.BufferAttribute;
    const luxPosAttr = this.luxParticles.geometry.getAttribute('position') as THREE.BufferAttribute;
    let hazCount = 0;
    let luxCount = 0;

    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const idx = y * GRID_SIZE + x;
        const tile = tiles[idx];
        const [wx, wz] = this.cellToWorld(x, y);

        switch (tile) {
          case TileType.BedroomFloor:
            this.setMatrix(this.floorBedroomMesh, cBedFloor++, wx, 0, wz);
            break;
          case TileType.Bed:
            this.setMatrix(this.floorBedroomMesh, cBedFloor++, wx, 0, wz);
            this.setMatrix(this.bedMesh, cBed++, wx, 0.42, wz);
            break;
          case TileType.WetBathroomTile:
            this.setMatrix(this.floorWetMesh, cWet++, wx, 0, wz);
            break;
          case TileType.Commode:
            this.setMatrix(this.floorWetMesh, cWet++, wx, 0, wz);
            this.setMatrix(this.commodeMesh, cCommode++, wx, 0.46, wz);
            this.soundSources.push({ wx, wz, db: 68 });
            break;
          case TileType.Wall:
            this.setMatrix(this.wallMesh, cWall++, wx, 1.3, wz);
            this.setMatrix(this.wallRimMesh, cWallRim++, wx, 2.61, wz);
            break;
          case TileType.StreetWindow:
            this.setMatrix(this.windowMesh, cWindow++, wx, 1.1, wz);
            this.soundSources.push({ wx, wz, db: 80 });
            break;
          case TileType.AcousticCurtain:
            this.setMatrix(this.floorBedroomMesh, cBedFloor++, wx, 0, wz);
            this.setMatrix(this.curtainMesh, cCurtain++, wx, 1.1, wz);
            break;
          case TileType.GrabBarWall:
            this.setMatrix(this.grabWallMesh, cGrabWall, wx, 1.3, wz);
            this.setMatrix(this.wallRimMesh, cWallRim++, wx, 2.61, wz);
            this.dummy.position.set(wx, 1.25, wz + 0.54);
            this.dummy.rotation.set(0, 0, Math.PI / 2);
            this.dummy.scale.set(1, 1, 1);
            this.dummy.updateMatrix();
            this.grabBarRailMesh.setMatrixAt(cGrabWall, this.dummy.matrix);
            cGrabWall++;
            break;
          case TileType.LooseRug:
            this.setMatrix(this.floorBedroomMesh, cBedFloor++, wx, 0, wz);
            this.setMatrix(this.rugMesh, cRug++, wx, 0.08, wz);
            break;
          case TileType.DoorThreshold:
            this.setMatrix(this.floorBedroomMesh, cBedFloor++, wx, 0, wz);
            this.setMatrix(this.thresholdMesh, cThresh++, wx, 0.24, wz);
            break;
          case TileType.AntiSkidMat:
            this.setMatrix(this.floorWetMesh, cWet++, wx, 0, wz);
            this.setMatrix(this.antiSkidMesh, cMat++, wx, 0.09, wz);
            break;
          case TileType.BeveledRamp:
            this.setMatrix(this.floorBedroomMesh, cBedFloor++, wx, 0, wz);
            this.setMatrix(this.rampMesh, cRamp++, wx, 0.1, wz);
            break;
          case TileType.MotionNightLight:
            this.setMatrix(this.floorBedroomMesh, cBedFloor++, wx, 0, wz);
            this.setMatrix(this.nightLightBulbMesh, cLight, wx, 0.35, wz);
            this.dummy.position.set(wx, 0.08, wz);
            this.dummy.rotation.set(-Math.PI / 2, 0, 0);
            this.dummy.scale.set(1, 1, 1);
            this.dummy.updateMatrix();
            this.nightLightConeMesh.setMatrixAt(cLight, this.dummy.matrix);
            cLight++;

            if (lightPoolIdx < MAX_POINT_LIGHTS) {
              const pl = this.nightLights[lightPoolIdx++];
              pl.position.set(wx, 1.2, wz);
              pl.intensity = this.isNightMode ? 4.2 : 0.8;
            }
            for (let p = 0; p < 12 && luxCount < 140; p++) {
              const ang = (p / 12) * Math.PI * 2;
              const rad = 0.25 + (p % 3) * 0.45;
              luxPosAttr.setXYZ(luxCount, wx + Math.cos(ang) * rad, 0.35 + (p % 4) * 0.25, wz + Math.sin(ang) * rad);
              luxCount++;
            }
            break;
        }

        if (risk[idx] > 55 && tile !== TileType.Wall && tile !== TileType.GrabBarWall && hazCount < 220) {
          hazPosAttr.setXYZ(hazCount, wx + ((x % 3) - 1) * 0.2, 0.25 + ((y % 3) * 0.15), wz + ((y % 3) - 1) * 0.2);
          hazColAttr.setXYZ(hazCount, 0.94, risk[idx] > 75 ? 0.22 : 0.55, 0.22);
          hazCount++;
        }

        // Overlay rendering (Risk | Acoustic dB | Night Lux)
        const isWallLike =
          tile === TileType.Wall ||
          tile === TileType.GrabBarWall ||
          tile === TileType.StreetWindow;

        if (!isWallLike && this.overlayVisible) {
          if (this.overlayMode === 'risk') {
            if (risk[idx] > 55) {
              this.dummy.position.set(wx, 0.14, wz);
              this.dummy.rotation.set(-Math.PI / 2, 0, 0);
              this.dummy.scale.set(1, 1, 1);
              this.dummy.updateMatrix();
              this.overlayMesh.setMatrixAt(cOverlay, this.dummy.matrix);
              this.tmpColor.set('#ef4444');
              this.overlayMesh.setColorAt(cOverlay, this.tmpColor);
              cOverlay++;
            }
          } else if (this.overlayMode === 'acoustic') {
            const valDb = db[idx] ?? 30;
            this.dummy.position.set(wx, 0.14, wz);
            this.dummy.rotation.set(-Math.PI / 2, 0, 0);
            this.dummy.scale.set(1, 1, 1);
            this.dummy.updateMatrix();
            this.overlayMesh.setMatrixAt(cOverlay, this.dummy.matrix);
            if (valDb < 42) {
              this.tmpColor.set('#10b981');
            } else if (valDb <= 60) {
              this.tmpColor.set('#f59e0b');
            } else {
              this.tmpColor.set('#e11d48');
            }
            this.overlayMesh.setColorAt(cOverlay, this.tmpColor);
            cOverlay++;
          } else {
            const valLux = lux[idx] ?? 4;
            this.dummy.position.set(wx, 0.14, wz);
            this.dummy.rotation.set(-Math.PI / 2, 0, 0);
            this.dummy.scale.set(1, 1, 1);
            this.dummy.updateMatrix();
            this.overlayMesh.setMatrixAt(cOverlay, this.dummy.matrix);
            if (valLux < 20) {
              this.tmpColor.set('#1e1b4b');
            } else if (valLux < 80) {
              this.tmpColor.set('#f59e0b');
            } else {
              this.tmpColor.set('#38bdf8');
            }
            this.overlayMesh.setColorAt(cOverlay, this.tmpColor);
            cOverlay++;
          }
        }
      }
    }

    const meshes: [THREE.InstancedMesh, number][] = [
      [this.floorBedroomMesh, cBedFloor],
      [this.floorWetMesh, cWet],
      [this.wallMesh, cWall],
      [this.wallRimMesh, cWallRim],
      [this.grabWallMesh, cGrabWall],
      [this.grabBarRailMesh, cGrabWall],
      [this.rugMesh, cRug],
      [this.thresholdMesh, cThresh],
      [this.antiSkidMesh, cMat],
      [this.rampMesh, cRamp],
      [this.nightLightBulbMesh, cLight],
      [this.nightLightConeMesh, cLight],
      [this.bedMesh, cBed],
      [this.commodeMesh, cCommode],
      [this.windowMesh, cWindow],
      [this.curtainMesh, cCurtain],
      [this.overlayMesh, cOverlay],
    ];

    for (const [m, count] of meshes) {
      m.count = count;
      m.instanceMatrix.needsUpdate = true;
    }
    if (this.overlayMesh.instanceColor) {
      this.overlayMesh.instanceColor.needsUpdate = true;
    }

    hazPosAttr.needsUpdate = true;
    hazColAttr.needsUpdate = true;
    this.hazardParticles.geometry.setDrawRange(0, hazCount);

    luxPosAttr.needsUpdate = true;
    this.luxParticles.geometry.setDrawRange(0, luxCount);

    // Update Acoustic Wave Field colors from db_grid
    const wavePos = this.wavePoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const waveCol = this.wavePoints.geometry.getAttribute('color') as THREE.BufferAttribute;
    for (let k = 0; k < wavePos.count; k++) {
      const wx = wavePos.getX(k);
      const wz = wavePos.getZ(k);
      const gx = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(wx + HALF)));
      const gy = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(wz + HALF)));
      const valDb = db[gy * GRID_SIZE + gx] ?? 30;
      if (valDb < 42) {
        waveCol.setXYZ(k, 0.06, 0.72, 0.5);
      } else if (valDb <= 60) {
        waveCol.setXYZ(k, 0.96, 0.62, 0.04);
      } else {
        waveCol.setXYZ(k, 0.88, 0.11, 0.28);
      }
    }
    waveCol.needsUpdate = true;

    this.rebuildRoomParticles(tiles);
    this.syncFabModels(tiles);
    this.syncWaveUniforms(tiles);
    this.updatePathRibbon(safePath, avgPathRisk);
  }

  private syncWaveUniforms(tiles: Uint8Array): void {
    let sx = 0, sz = 0, sCount = 0;
    let bx = 0, bz = 0, bCount = 0;
    for (let gy = 0; gy < GRID_SIZE; gy++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const t = tiles[gy * GRID_SIZE + gx];
        const [wx, wz] = this.cellToWorld(gx, gy);
        if (t === TileType.StreetWindow) {
          sx += wx;
          sz += wz;
          sCount++;
        } else if (t === TileType.Commode) {
          bx += wx;
          bz += wz;
          bCount++;
        }
      }
    }
    this.waveShaderMat.uniforms.uHasStreet.value = sCount > 0 ? 1.0 : 0.0;
    if (sCount > 0) {
      this.waveShaderMat.uniforms.uStreetPos.value.set(sx / sCount, sz / sCount);
    }
    if (bCount > 0) {
      this.waveShaderMat.uniforms.uBathPos.value.set(bx / bCount, bz / bCount);
    }
  }

  public async loadFabGlb(slot: FabSlot, file: File): Promise<void> {
    const buffer = await file.arrayBuffer();
    const gltf = await this.gltfLoader.parseAsync(buffer, '');
    const root = gltf.scene;

    // Normalize scale & ground pivot to fit SafeStep 3D grid
    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const targetFootprint = slot === 'bed' ? 5.4 : 1.7;
    const maxDim = Math.max(size.x, size.z, 0.01);
    const scale = targetFootprint / maxDim;
    root.scale.setScalar(scale);

    root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    const wrapper = new THREE.Group();
    wrapper.add(root);

    wrapper.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    this.disposeObject3D(this.fabTemplates[slot]);
    this.fabTemplates[slot] = wrapper;
    this.syncFabModels(this.latestTiles);
  }

  public clearFabGlb(slot: FabSlot): void {
    this.disposeObject3D(this.fabTemplates[slot]);
    delete this.fabTemplates[slot];
    this.syncFabModels(this.latestTiles);
  }

  private syncFabModels(tiles: Uint8Array): void {
    const slots: Array<{ slot: FabSlot; tileType: TileType }> = [
      { slot: 'bed', tileType: TileType.Bed },
      { slot: 'commode', tileType: TileType.Commode },
    ];

    for (const { slot, tileType } of slots) {
      const existing = this.fabPlaced[slot];
      if (existing) {
        this.customModelsGroup.remove(existing);
        delete this.fabPlaced[slot];
      }

      const template = this.fabTemplates[slot];
      if (!template) continue;

      const visited = new Uint8Array(GRID_SIZE * GRID_SIZE);
      let bestCluster: Array<[number, number]> = [];
      for (let gy = 0; gy < GRID_SIZE; gy++) {
        for (let gx = 0; gx < GRID_SIZE; gx++) {
          const startIdx = gy * GRID_SIZE + gx;
          if (tiles[startIdx] !== tileType || visited[startIdx]) continue;
          const cluster: Array<[number, number]> = [];
          const queue: Array<[number, number]> = [[gx, gy]];
          visited[startIdx] = 1;
          while (queue.length > 0) {
            const [cx, cy] = queue.pop()!;
            cluster.push([cx, cy]);
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx < 0 || ny < 0 || nx >= GRID_SIZE || ny >= GRID_SIZE) continue;
              const nIdx = ny * GRID_SIZE + nx;
              if (!visited[nIdx] && tiles[nIdx] === tileType) {
                visited[nIdx] = 1;
                queue.push([nx, ny]);
              }
            }
          }
          if (cluster.length > bestCluster.length) {
            bestCluster = cluster;
          }
        }
      }

      let minGx = GRID_SIZE,
        maxGx = -1,
        minGy = GRID_SIZE,
        maxGy = -1;
      for (const [gx, gy] of bestCluster) {
        if (gx < minGx) minGx = gx;
        if (gx > maxGx) maxGx = gx;
        if (gy < minGy) minGy = gy;
        if (gy > maxGy) maxGy = gy;
      }

      if (maxGx >= minGx && maxGy >= minGy) {
        const [wx0, wz0] = this.cellToWorld(minGx, minGy);
        const [wx1, wz1] = this.cellToWorld(maxGx, maxGy);
        const cx = (wx0 + wx1) / 2;
        const cz = (wz0 + wz1) / 2;
        const spanW = maxGx - minGx + 1;
        const spanD = maxGy - minGy + 1;

        const instance = template.clone(true);
        instance.position.set(cx, 0.08, cz);
        if (slot === 'bed') {
          // Fit sculpted bedframe exactly inside the mapped Bed cells
          instance.scale.set(spanW / 5.6, 1, spanD / 6.4);
        } else {
          const comScale = Math.min(spanW, spanD) / 1.8;
          instance.scale.setScalar(Math.max(0.65, comScale));
        }
        this.customModelsGroup.add(instance);
        this.fabPlaced[slot] = instance;
      }
    }

    // Hide placeholder instanced blocks when a Fab .GLB is active for that slot
    this.bedMesh.visible = !this.fabPlaced.bed;
    this.commodeMesh.visible = !this.fabPlaced.commode;

    // Position shower enclosure dynamically in the lower-wet washroom corner
    let maxWetY = -1;
    let wetSumX = 0;
    let wetCount = 0;
    for (let gy = 0; gy < GRID_SIZE; gy++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        if (tiles[gy * GRID_SIZE + gx] === TileType.WetBathroomTile) {
          if (gy > maxWetY) {
            maxWetY = gy;
            wetSumX = gx;
            wetCount = 1;
          } else if (gy === maxWetY) {
            wetSumX += gx;
            wetCount++;
          }
        }
      }
    }
    if (wetCount >= 2 && maxWetY >= 12) {
      const [sx, sz] = this.cellToWorld(wetSumX / wetCount, maxWetY - 1.5);
      this.luxuryFixturesGroup.position.set(sx, 0, sz);
      this.luxuryFixturesGroup.visible = true;
    } else {
      this.luxuryFixturesGroup.visible = false;
    }
  }

  private disposeObject3D(obj?: THREE.Object3D): void {
    if (!obj) return;
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry?.dispose();
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (!m) continue;
          for (const val of Object.values(m)) {
            if (val instanceof THREE.Texture) val.dispose();
          }
          m.dispose();
        }
      }
    });
  }

  private rebuildRoomParticles(tiles: Uint8Array): void {
    const pos = this.reconstructParticles.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.reconstructParticles.geometry.getAttribute('color') as THREE.BufferAttribute;
    const maxPts = pos.count;
    let count = 0;

    const pushPt = (x: number, y: number, z: number, r: number, g: number, b: number) => {
      if (count >= maxPts) return;
      pos.setXYZ(count, x, y, z);
      col.setXYZ(count, r, g, b);
      count++;
    };

    for (let gy = 0; gy < GRID_SIZE && count < maxPts; gy++) {
      for (let gx = 0; gx < GRID_SIZE && count < maxPts; gx++) {
        const tile = tiles[gy * GRID_SIZE + gx];
        const [wx, wz] = this.cellToWorld(gx, gy);

        // Deterministic micro-jitter per cell
        const hash = ((gx * 73856093) ^ (gy * 19349663)) >>> 0;
        const jx = ((hash % 100) / 100 - 0.5) * 0.08;
        const jz = (((hash >> 8) % 100) / 100 - 0.5) * 0.08;

        if (tile === TileType.Wall || tile === TileType.GrabBarWall) {
          // Dark architectural wall particles with warm golden-amber edge shimmer
          for (let h = 0; h < 6; h++) {
            const py = 0.2 + h * 0.44;
            const isRim = h === 0 || h === 5;
            for (let s = 0; s < 4; s++) {
              const ox = ((s % 2) - 0.5) * 0.72 + jx;
              const oz = (Math.floor(s / 2) - 0.5) * 0.72 + jz;
              if (isRim) {
                pushPt(wx + ox, py, wz + oz, 0.98, 0.72, 0.28);
              } else {
                const shade = 0.32 + (h / 6) * 0.25;
                pushPt(wx + ox, py, wz + oz, 0.45 * shade, 0.52 * shade, 0.62 * shade);
              }
            }
          }
          if (tile === TileType.GrabBarWall) {
            for (let s = -3; s <= 3; s++) {
              pushPt(wx + s * 0.12, 1.25, wz + 0.54, 0.98, 0.82, 0.35);
            }
          }
          continue;
        }

        if (tile === TileType.StreetWindow || tile === TileType.AcousticCurtain) {
          const isCurtain = tile === TileType.AcousticCurtain;
          for (let h = 0; h < 5; h++) {
            const py = 0.3 + h * 0.42;
            for (let s = 0; s < 3; s++) {
              const ox = (s - 1) * 0.28;
              if (isCurtain) {
                pushPt(wx + ox, py, wz + Math.sin(s * 2) * 0.1, 0.42, 0.45, 0.96);
              } else {
                pushPt(wx + ox, py, wz, 0.55, 0.86, 0.99);
              }
            }
          }
          continue;
        }

        // Base floor 3x3 micro-particles
        const isWet =
          tile === TileType.WetBathroomTile ||
          tile === TileType.Commode ||
          tile === TileType.AntiSkidMat;
        for (let sy = -1; sy <= 1; sy++) {
          for (let sx = -1; sx <= 1; sx++) {
            const px = wx + sx * 0.28 + jx;
            const pz = wz + sy * 0.28 + jz;
            if (isWet) {
              pushPt(px, 0.08, pz, 0.42, 0.78, 0.95);
            } else {
              pushPt(px, 0.08, pz, 0.82, 0.74, 0.64);
            }
          }
        }

        // Real-world furniture & intervention particles
        if (tile === TileType.Bed) {
          // Teak frame + white mattress + blue blanket layers
          for (let sy = -1; sy <= 1; sy++) {
            for (let sx = -1; sx <= 1; sx++) {
              const px = wx + sx * 0.28;
              const pz = wz + sy * 0.28;
              pushPt(px, 0.34, pz, 0.38, 0.24, 0.14);
              pushPt(px, 0.62, pz, 0.95, 0.97, 0.99);
              pushPt(px, 0.82, pz, 0.26, 0.52, 0.96);
            }
          }
        } else if (tile === TileType.Commode) {
          for (let a = 0; a < 10; a++) {
            const ang = (a / 10) * Math.PI * 2;
            pushPt(wx + Math.cos(ang) * 0.3, 0.48, wz + Math.sin(ang) * 0.3, 0.98, 0.99, 1.0);
            pushPt(wx + Math.cos(ang) * 0.22, 0.82, wz + Math.sin(ang) * 0.22, 0.92, 0.95, 0.98);
          }
        } else if (tile === TileType.DoorThreshold) {
          for (let sx = -1; sx <= 1; sx++) {
            for (let sy = -1; sy <= 1; sy++) {
              pushPt(wx + sx * 0.28, 0.44, wz + sy * 0.28, 0.65, 0.32, 0.1);
            }
          }
        } else if (tile === TileType.AntiSkidMat) {
          for (let sx = -1; sx <= 1; sx++) {
            for (let sy = -1; sy <= 1; sy++) {
              pushPt(wx + sx * 0.26, 0.16, wz + sy * 0.26, 0.08, 0.78, 0.54);
            }
          }
        } else if (tile === TileType.BeveledRamp) {
          for (let sx = -1; sx <= 1; sx++) {
            for (let sy = -1; sy <= 1; sy++) {
              pushPt(wx + sx * 0.26, 0.2, wz + sy * 0.26, 0.22, 0.74, 0.97);
            }
          }
        } else if (tile === TileType.LooseRug) {
          for (let sx = -1; sx <= 1; sx++) {
            for (let sy = -1; sy <= 1; sy++) {
              pushPt(wx + sx * 0.26, 0.15, wz + sy * 0.26, 0.85, 0.32, 0.12);
            }
          }
        }
      }
    }

    pos.needsUpdate = true;
    col.needsUpdate = true;
    this.reconstructParticles.geometry.setDrawRange(0, count);
  }

  private setMatrix(
    mesh: THREE.InstancedMesh,
    index: number,
    x: number,
    y: number,
    z: number
  ): void {
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.set(1, 1, 1);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(index, this.dummy.matrix);
  }

  private updatePathRibbon(safePath: Uint8Array, avgPathRisk: number): void {
    if (this.pathMesh) {
      this.scene.remove(this.pathMesh);
      this.pathMesh.geometry.dispose();
      this.pathMesh = null;
    }

    if (safePath.length < 4) return;

    const points: THREE.Vector3[] = [];
    for (let i = 0; i < safePath.length; i += 2) {
      const gx = safePath[i];
      const gy = safePath[i + 1];
      const [wx, wz] = this.cellToWorld(gx, gy);
      points.push(new THREE.Vector3(wx, 0.22, wz));
    }

    const curve = new THREE.CatmullRomCurve3(points);
    this.pathCurve = curve;
    const tubeGeo = new THREE.TubeGeometry(curve, Math.max(24, points.length * 3), 0.11, 8, false);

    const colorHex =
      avgPathRisk < 22 ? '#10b981' : avgPathRisk < 45 ? '#f59e0b' : '#ef4444';
    this.pathMaterial.color.set(colorHex);
    this.pathMaterial.emissive.set(colorHex);
    (this.pathParticles.material as THREE.PointsMaterial).color.set(colorHex);

    this.pathMesh = new THREE.Mesh(tubeGeo, this.pathMaterial);
    this.scene.add(this.pathMesh);
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    const updatePointer = (e: PointerEvent) => {
      const rect = dom.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const raycastGrid = (e: PointerEvent): { x: number; y: number } | null => {
      updatePointer(e);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObject(this.raycastPlane);
      if (hits.length > 0) {
        const pt = hits[0].point;
        const gx = Math.floor(pt.x + HALF);
        const gy = Math.floor(pt.z + HALF);
        if (gx >= 0 && gx < GRID_SIZE && gy >= 0 && gy < GRID_SIZE) {
          return { x: gx, y: gy };
        }
      }
      return null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const hit = raycastGrid(e);
      if (hit) {
        const [wx, wz] = this.cellToWorld(hit.x, hit.y);
        this.cursorRing.position.set(wx, 0.14, wz);
        this.cursorRing.visible = true;
        this.lastHovered = hit;
        const idx = hit.y * GRID_SIZE + hit.x;
        this.callbacks.onCellHover({
          x: hit.x,
          y: hit.y,
          tile: this.latestTiles[idx],
          lux: this.latestLux[idx],
          risk: this.latestRisk[idx],
          db: this.latestDb[idx],
          screenX: e.clientX,
          screenY: e.clientY,
        });

        // Continuous click-and-drag painting in Map My Room mode
        if (this.mapMode && this.isPointerDown) {
          const key = `${hit.x},${hit.y}`;
          if (key !== this.lastPaintedKey) {
            this.lastPaintedKey = key;
            this.callbacks.onCellPaint?.(hit.x, hit.y);
          }
        }
        return;
      }
      this.cursorRing.visible = false;
      this.lastHovered = null;
      this.callbacks.onCellHover(null);
    };

    const onPointerLeave = () => {
      this.cursorRing.visible = false;
      this.lastHovered = null;
      this.isPointerDown = false;
      this.lastPaintedKey = '';
      this.callbacks.onCellHover(null);
    };

    const onPointerDown = (e: PointerEvent) => {
      this.isPointerDown = true;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      if (this.mapMode) {
        const hit = raycastGrid(e);
        if (hit) {
          this.lastPaintedKey = `${hit.x},${hit.y}`;
          this.callbacks.onCellPaint?.(hit.x, hit.y);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      this.lastPaintedKey = '';
      if (!this.mapMode) {
        const dist = Math.hypot(
          e.clientX - this.pointerDownPos.x,
          e.clientY - this.pointerDownPos.y
        );
        if (dist < 6 && this.lastHovered) {
          this.callbacks.onCellClick(this.lastHovered.x, this.lastHovered.y);
        }
      }
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(this.animId);
      this.callbacks.onContextLost?.();
    };

    const onContextRestored = () => {
      this.callbacks.onContextRestored?.();
      if (!this.isDisposed) {
        this.animate();
      }
    };

    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerleave', onPointerLeave);
    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('webglcontextlost', onContextLost);
    dom.addEventListener('webglcontextrestored', onContextRestored);
    window.addEventListener('resize', this.handleResize);

    this.cleanupListeners.push(
      () => dom.removeEventListener('pointermove', onPointerMove),
      () => dom.removeEventListener('pointerleave', onPointerLeave),
      () => dom.removeEventListener('pointerdown', onPointerDown),
      () => dom.removeEventListener('pointerup', onPointerUp),
      () => dom.removeEventListener('webglcontextlost', onContextLost),
      () => dom.removeEventListener('webglcontextrestored', onContextRestored),
      () => window.removeEventListener('resize', this.handleResize)
    );
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  };

  private animate = (): void => {
    if (this.isDisposed) return;
    this.animId = requestAnimationFrame(this.animate);
    const t = this.clock.getElapsedTime();

    const mixStep = this.reducedMotion ? 1 : 0.08;
    this.nightMix += (this.targetNightMix - this.nightMix) * mixStep;
    this.tmpColor.copy(this.dayBg).lerp(this.nightBg, this.nightMix);
    this.scene.background = this.tmpColor;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.tmpColor);
      this.scene.fog.density = 0.004 + 0.009 * this.nightMix;
    }

    this.ambientLight.intensity = THREE.MathUtils.lerp(0.85, 0.2, this.nightMix);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.65, 0.2, this.nightMix);
    this.dirLight.intensity = THREE.MathUtils.lerp(1.35, 0.38, this.nightMix);
    this.bloomPass.strength = THREE.MathUtils.lerp(0.18, 0.45, this.nightMix);

    if (this.waveShaderMesh.visible) {
      this.waveShaderMat.uniforms.uTime.value = this.reducedMotion ? 0 : t;
    }

    if (this.overlayVisible) {
      const mat = this.overlayMesh.material as THREE.MeshBasicMaterial;
      if (this.overlayMode === 'risk') {
        mat.opacity = this.reducedMotion ? 0.38 : 0.28 + Math.sin(t * 3.2) * 0.12;
      } else {
        mat.opacity = 0.44;
      }
    }

    if (!this.reducedMotion) {
      // Animate rising hazard ember particles
      const hazRange = this.hazardParticles.geometry.drawRange.count;
      if (hazRange > 0) {
        const hazPos = this.hazardParticles.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < hazRange; i++) {
          const y = 0.2 + ((t * 0.55 + i * 0.17) % 1.0) * 0.85;
          hazPos.setY(i, y);
        }
        hazPos.needsUpdate = true;
      }

      // Animate warm lux fireflies
      const luxRange = this.luxParticles.geometry.drawRange.count;
      if (luxRange > 0) {
        const luxPos = this.luxParticles.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < luxRange; i++) {
          const baseY = 0.4 + (i % 4) * 0.25;
          luxPos.setY(i, baseY + Math.sin(t * 2.2 + i) * 0.12);
        }
        luxPos.needsUpdate = true;
      }

      // Animate streaming guide particles along safest path
      if (this.pathCurve) {
        const pPos = this.pathParticles.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pPos.count; i++) {
          const u = ((t * 0.18 + i / pPos.count) % 1 + 1) % 1;
          const pt = this.pathCurve.getPointAt(u);
          pPos.setXYZ(i, pt.x, pt.y + 0.16, pt.z);
        }
        pPos.needsUpdate = true;
      }

      // Animate 3D Acoustic Decibel Wave Pattern
      if (this.wavePoints.visible) {
        const wPos = this.wavePoints.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let k = 0; k < wPos.count; k++) {
          const wx = wPos.getX(k);
          const wz = wPos.getZ(k);
          const gx = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(wx + HALF)));
          const gy = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(wz + HALF)));
          const dbVal = this.latestDb[gy * GRID_SIZE + gx] ?? 30;
          const amp = Math.max(0.02, (dbVal - 28) / 52) * 0.52;

          let minDist = 18;
          for (let s = 0; s < this.soundSources.length; s++) {
            const src = this.soundSources[s];
            const d = Math.hypot(wx - src.wx, wz - src.wz);
            if (d < minDist) minDist = d;
          }
          const wave = Math.sin(minDist * 1.9 - t * 5.2) * amp;
          wPos.setY(k, 0.34 + wave);
        }
        wPos.needsUpdate = true;
      }
    }

    if (!this.isPovActive) {
      this.controls.update();
    }
    this.composer.render();
  };

  public disposeScene(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.povTimeline?.kill();
    cancelAnimationFrame(this.animId);

    for (const unbind of this.cleanupListeners) {
      unbind();
    }
    this.cleanupListeners = [];

    if (this.pathMesh) {
      this.scene.remove(this.pathMesh);
      this.pathMesh.geometry.dispose();
      this.pathMesh = null;
    }
    this.pathMaterial.dispose();
    this.particleSprite.dispose();
    this.disposeObject3D(this.fabTemplates.bed);
    this.disposeObject3D(this.fabTemplates.commode);

    this.scene.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.InstancedMesh ||
        obj instanceof THREE.Points
      ) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat) continue;
          for (const value of Object.values(mat)) {
            if (value instanceof THREE.Texture) {
              value.dispose();
            }
          }
          mat.dispose();
        }
      }
    });

    this.controls.dispose();
    this.bloomPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  public dispose(): void {
    this.disposeScene();
  }
}
