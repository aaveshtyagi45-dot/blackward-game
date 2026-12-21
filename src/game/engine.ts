import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createMaterialLibrary, MaterialLibrary } from './textures';
import { buildHospitalLevel, BuiltLevel, getWingName, isWallTile, MAP_SIZE, TILE_SIZE } from './level';
import { TheOrderly } from './entity';
import { HorrorAudio } from './audio';
import {
  GameMode,
  GamePhase,
  getLevelConfig,
  HeldItemId,
  HudSnapshot,
  Interactable,
  LevelStatsMap,
  MODE_CONFIGS,
  TaskItem,
  UPGRADE_META,
  UpgradeKey,
  UpgradeState,
} from './types';

const BEST_TIME_KEY = 'blackward_best_escape_s';
const COINS_KEY = 'blackward_coins';
const LEVEL_KEY = 'blackward_level';
const LEVELS_CLEARED_KEY = 'blackward_levels_completed';
const LEVEL_STATS_KEY = 'blackward_level_stats';
const UPGRADES_KEY = 'blackward_upgrades';

// Custom cinematic horror post-processing shader: film grain, dynamic vignette,
// chromatic aberration spike on terror, cold teal-slate shadows & heartbeat red edge
const HorrorFilmShader = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    panic: { value: 0 },
    grain: { value: 0.055 },
    flash: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float time;
    uniform float panic;
    uniform float grain;
    uniform float flash;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 center = vUv - 0.5;
      float dist = length(center);

      // Dynamic chromatic aberration spikes sharply during monster chase / jumpscare
      float aberr = (0.0012 + panic * 0.0085 + flash * 0.015) * dist * dist * 2.2;
      float r = texture2D(tDiffuse, vUv - center * aberr).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv + center * aberr).b;
      vec3 col = vec3(r, g, b);

      // Cold desaturated cinematic horror grade (keep warm flashlight highlights rich)
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(luma) * vec3(0.92, 0.99, 1.04), col, 0.78);

      // Atmospheric vignette without crushing entire frame to black
      float vig = smoothstep(1.08, 0.34, dist * (1.0 + panic * 0.25));
      col *= mix(0.45, 1.0, vig);

      // Heartbeat crimson edge panic pulse
      float pulse = 0.5 + 0.5 * sin(time * (4.0 + panic * 8.0));
      float edgeBlood = smoothstep(0.28, 0.88, dist) * panic * (0.28 + pulse * 0.25);
      col = mix(col, vec3(0.55, 0.03, 0.03), clamp(edgeBlood, 0.0, 0.65));

      // Subtle analog film grain
      float n = (rand(vUv * 420.0 + fract(time * 7.3)) - 0.5) * (grain * 0.6 + panic * 0.04);
      col += n;

      // Jumpscare harsh strobe wash
      col = mix(col, vec3(1.0, 0.92, 0.86), flash * 0.38);

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

// Pre-allocated scratch vectors for zero GC inside render loop
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _spotTargetPos = new THREE.Vector3();
const _camWorldPos = new THREE.Vector3();

export class HorrorGameEngine {
  private container: HTMLElement;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private isSoftwareGl: boolean;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private hemi: THREE.HemisphereLight;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private filmPass: ShaderPass | null = null;

  private mats: MaterialLibrary;
  private level: BuiltLevel;
  private entity: TheOrderly;
  private audio = new HorrorAudio();

  // Player handheld flashlight rig + realistic first-person hands & forearms
  private flashlightGroup = new THREE.Group();
  private leftHandGroup = new THREE.Group();
  private heldItemRoot = new THREE.Group();
  private heldMeshes: Partial<Record<HeldItemId, THREE.Object3D>> = {};
  private rightThumbGroup = new THREE.Group();
  private flashSpot: THREE.SpotLight;
  private flashTarget = new THREE.Object3D();
  private flashBounce: THREE.PointLight;
  private flashConeMat: THREE.MeshBasicMaterial;
  private handReachTimer = 0;
  private thumbPressTimer = 0;
  private strafeTilt = 0;
  private currentMoveR = 0;
  private fpGeometries: THREE.BufferGeometry[] = [];
  private fpMaterials: THREE.Material[] = [];

  // Game state
  private phase: GamePhase = 'title';
  private mode: GameMode = 'normal';
  private currentLevel = 1;
  private activeRunLevel = 1;
  private levelsCompleted = 0;
  private levelStats: LevelStatsMap = {};
  private coins = 0;
  private runCoins = 0;
  private coinsCollectedInLevel = 0;
  private totalCoinsInLevel = 10;
  private streakCount = 0;
  private streakTimer = 0;
  private speedBonus = 0;
  private upgrades: UpgradeState = { battery: 0, breath: 0, speed: 0, beam: 0 };
  private photoFound = false;
  private dossierFound = false;
  private keyFound = false;
  private keycardFound = false;
  private tapeFound = false;
  private npcTalked = false;
  private yaw = 0;
  private pitch = 0;
  private playerPos = new THREE.Vector3();
  private playerY = 0;
  private jumpVel = 0;
  private isGrounded = true;
  private landDip = 0;
  private eyeHeight = 1.68;
  private stamina = 100;
  private breath = 100;
  private holdingBreath = false;
  private pendingGaspAlert = false;
  private battery = 100;
  private flashlightOn = true;
  private heldItem: HeldItemId = 'flashlight';
  private lastActiveItem: HeldItemId = 'flashlight';
  private crouching = false;
  private isSprintingNow = false;
  private hiding = false;
  private hidingKind: 'locker' | 'bed' | null = null;
  private activeLocker: Interactable | null = null;
  private fusesCollected = 0;
  private totalFuses = 2;
  private fusesInstalled = 0;
  private panic = 0;
  private dangerAngle: number | null = null;
  private blackoutTimer = 0;
  private nextScareTimer = 24;
  private elapsedSeconds = 0;
  private bestTimeSeconds: number | null = null;
  private jumpscareTimer = 0;
  private jumpscareFlash = 0;
  private headBobPhase = 0;
  private stepAccum = 0;
  private toast: string | null = null;
  private toastTimer = 0;
  private pointerLocked = false;
  private draggingLook = false;
  private activeLookPointerId: number | null = null;
  private activeLookTouchId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lastTouchX = 0;
  private lastTouchY = 0;
  private lookLagX = 0;
  private lookLagY = 0;

  private joyForward = 0;
  private joyRight = 0;
  private joySprint = false;
  private keys: Record<string, boolean> = {};
  private frameId = 0;
  private disposed = false;
  private lastTime = 0;
  private totalTime = 0;
  private hudEmitAccum = 0;
  private lastEntityDist = 20;

  constructor(container: HTMLElement, onHudUpdate: (snapshot: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = true;

    this.loadProgress();
    this.bestTimeSeconds = this.loadBestTime(this.mode);

    // Create WebGLRenderer cleanly WITHOUT burning an extra probe context first
    let renderer: THREE.WebGLRenderer | null = null;
    const attempts: THREE.WebGLRendererParameters[] = [
      { antialias: true, alpha: false, powerPreference: 'default' },
      { antialias: false, alpha: false, failIfMajorPerformanceCaveat: false },
    ];
    let lastErr: unknown = null;
    for (const opts of attempts) {
      try {
        renderer = new THREE.WebGLRenderer(opts);
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!renderer) {
      throw lastErr instanceof Error ? lastErr : new Error('WebGL is not supported on this browser or device.');
    }
    this.renderer = renderer;

    // Detect software GL from the active renderer context itself
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param) || '');
      this.isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    } catch {
      this.isSoftwareGl = false;
    }

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.28;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    // Scene & horizon-matched moody fog (legible depth, never pitch-black blind)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1016);
    this.scene.fog = new THREE.FogExp2(0x0b1016, 0.044);

    // Studio RoomEnvironment reflection probe (guarded for older mobile GPUs)
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      (this.scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.42;
      pmrem.dispose();
    } catch {
      // Proceed cleanly with directional/hemisphere/point lighting
    }

    // Cool moonlit ambient hemisphere fill so dark corridors stay photographic & clearly visible
    this.hemi = new THREE.HemisphereLight(0x526b80, 0x222526, MODE_CONFIGS[this.mode].hemiIntensity);
    this.scene.add(this.hemi);

    // Camera
    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(68, aspect, 0.1, 60);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    // Materials & Level
    this.mats = createMaterialLibrary(this.renderer);
    this.level = buildHospitalLevel(this.mats, this.isSoftwareGl);
    this.scene.add(this.level.group);

    // Terrifying composite monster
    this.entity = new TheOrderly(this.mats, this.isSoftwareGl);
    this.entity.reset(this.level.entitySpawn.x, this.level.entitySpawn.z, this.level.waypoints[0]);
    this.scene.add(this.entity.group);

    // --- FIRST-PERSON REALISTIC HANDS & FOREARMS + TACTICAL FLASHLIGHT ---
    const trackFpGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.fpGeometries.push(g);
      return g;
    };
    const trackFpMat = <T extends THREE.Material>(m: T): T => {
      this.fpMaterials.push(m);
      return m;
    };

    const skinMat = trackFpMat(
      new THREE.MeshStandardMaterial({
        color: '#c99b7a',
        emissive: '#1e140e',
        emissiveIntensity: 0.45,
        roughness: 0.64,
        metalness: 0.02,
      })
    );
    const sleeveMat = trackFpMat(
      new THREE.MeshStandardMaterial({
        color: '#2c3338',
        emissive: '#0c0f12',
        emissiveIntensity: 0.35,
        roughness: 0.88,
        metalness: 0.04,
      })
    );
    const cuffMat = trackFpMat(
      new THREE.MeshStandardMaterial({
        color: '#434b50',
        roughness: 0.82,
      })
    );
    const watchStrapMat = trackFpMat(
      new THREE.MeshStandardMaterial({ color: '#151719', roughness: 0.65 })
    );
    const watchDialMat = trackFpMat(
      new THREE.MeshStandardMaterial({
        color: '#9fd8b5',
        emissive: '#3fa36d',
        emissiveIntensity: 0.9,
        roughness: 0.2,
      })
    );

    // Tactical Flashlight Barrel
    const body = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.028, 0.024, 0.22, 12).rotateX(Math.PI / 2)),
      this.mats.darkSteel
    );
    const grip = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.0295, 0.0265, 0.09, 12).rotateX(Math.PI / 2)),
      cuffMat
    );
    grip.position.z = 0.015;
    const bezel = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.042, 0.029, 0.055, 14).rotateX(Math.PI / 2)),
      this.mats.chrome
    );
    bezel.position.z = -0.12;
    const lens = new THREE.Mesh(
      trackFpGeo(new THREE.CircleGeometry(0.036, 14)),
      trackFpMat(new THREE.MeshBasicMaterial({ color: 0xfff3d4 }))
    );
    lens.position.z = -0.148;
    lens.rotation.y = Math.PI;
    this.flashlightGroup.add(body, grip, bezel, lens);

    // Right Hand wrapping physically around the flashlight grip
    const rPalm = new THREE.Mesh(trackFpGeo(new THREE.BoxGeometry(0.088, 0.072, 0.11)), skinMat);
    rPalm.position.set(0.032, -0.024, 0.025);
    rPalm.rotation.z = -0.22;
    this.flashlightGroup.add(rPalm);

    // 4 curled fingers wrapping under and around the left side of the barrel
    const fingerGeo = trackFpGeo(new THREE.CylinderGeometry(0.0115, 0.01, 0.068, 8));
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(fingerGeo, skinMat);
      f.position.set(-0.022, -0.026 + (i === 0 ? 0.008 : 0), -0.018 + i * 0.024);
      f.rotation.z = 0.48;
      f.rotation.x = 0.1;
      const tip = new THREE.Mesh(trackFpGeo(new THREE.SphereGeometry(0.011, 8, 8)), skinMat);
      tip.position.set(-0.036, 0.002, -0.018 + i * 0.024);
      this.flashlightGroup.add(f, tip);
    }

    // Articulated thumb resting near the flashlight power switch
    this.rightThumbGroup.position.set(0.015, 0.032, 0.036);
    const thumbSeg = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.012, 0.013, 0.056, 8).rotateX(Math.PI / 2)),
      skinMat
    );
    thumbSeg.position.set(-0.01, 0.005, -0.015);
    thumbSeg.rotation.y = 0.35;
    this.rightThumbGroup.add(thumbSeg);
    this.flashlightGroup.add(this.rightThumbGroup);

    // Right wrist + forearm + rolled sleeve cuff extending toward bottom-right edge
    const rWrist = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.038, 0.044, 0.16, 10).rotateX(Math.PI / 2)),
      skinMat
    );
    rWrist.position.set(0.06, -0.052, 0.145);
    rWrist.rotation.set(0.28, -0.26, 0);
    const rCuff = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.056, 0.058, 0.055, 10).rotateX(Math.PI / 2)),
      cuffMat
    );
    rCuff.position.set(0.09, -0.088, 0.245);
    rCuff.rotation.set(0.28, -0.26, 0);
    const rSleeve = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.058, 0.072, 0.38, 10).rotateX(Math.PI / 2)),
      sleeveMat
    );
    rSleeve.position.set(0.14, -0.148, 0.425);
    rSleeve.rotation.set(0.28, -0.26, 0);
    this.flashlightGroup.add(rWrist, rCuff, rSleeve);

    // Subtle volumetric light haze cone extending forward
    const coneGeo = trackFpGeo(new THREE.ConeGeometry(1.15, 5.2, 16, 1, true));
    coneGeo.translate(0, -2.6, 0);
    coneGeo.rotateX(Math.PI / 2);
    this.flashConeMat = trackFpMat(
      new THREE.MeshBasicMaterial({
        map: this.mats.coneTex,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    const coneMesh = new THREE.Mesh(coneGeo, this.flashConeMat);
    coneMesh.position.z = -0.15;
    this.flashlightGroup.add(coneMesh);

    this.flashlightGroup.position.set(0.25, -0.22, -0.44);
    this.camera.add(this.flashlightGroup);

    // --- LEFT HAND & FOREARM (with survival wristwatch!) ---
    const lPalm = new THREE.Mesh(trackFpGeo(new THREE.BoxGeometry(0.086, 0.032, 0.105)), skinMat);
    lPalm.position.set(0, 0, -0.02);
    lPalm.rotation.set(0.15, 0.1, -0.35);
    this.leftHandGroup.add(lPalm);

    // 4 softly curved left-hand fingers
    for (let i = 0; i < 4; i++) {
      const lx = -0.031 + i * 0.021;
      const len = i === 1 || i === 2 ? 0.068 : i === 0 ? 0.056 : 0.048;
      const f = new THREE.Mesh(trackFpGeo(new THREE.CylinderGeometry(0.009, 0.011, len, 8)), skinMat);
      f.rotation.x = Math.PI / 2 + 0.34;
      f.position.set(lx, -0.008, -0.082 - len * 0.32);
      this.leftHandGroup.add(f);
    }
    const lThumb = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.01, 0.012, 0.058, 8).rotateX(Math.PI / 2)),
      skinMat
    );
    lThumb.position.set(0.052, 0.006, -0.028);
    lThumb.rotation.y = -0.58;
    this.leftHandGroup.add(lThumb);

    // Left wrist, wristwatch + faint glowing dial, cuff & forearm sleeve
    const lWrist = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.036, 0.042, 0.16, 10).rotateX(Math.PI / 2)),
      skinMat
    );
    lWrist.position.set(-0.028, -0.025, 0.095);
    lWrist.rotation.set(0.22, 0.22, 0);

    const watchBand = new THREE.Mesh(
      trackFpGeo(new THREE.TorusGeometry(0.038, 0.008, 6, 14)),
      watchStrapMat
    );
    watchBand.position.set(-0.018, -0.012, 0.062);
    watchBand.rotation.y = 0.22;

    const watchFace = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.017, 0.017, 0.009, 12)),
      watchDialMat
    );
    watchFace.position.set(-0.016, 0.024, 0.062);
    watchFace.rotation.z = -0.25;

    const lCuff = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.054, 0.056, 0.055, 10).rotateX(Math.PI / 2)),
      cuffMat
    );
    lCuff.position.set(-0.056, -0.06, 0.205);
    lCuff.rotation.set(0.22, 0.22, 0);

    const lSleeve = new THREE.Mesh(
      trackFpGeo(new THREE.CylinderGeometry(0.056, 0.072, 0.38, 10).rotateX(Math.PI / 2)),
      sleeveMat
    );
    lSleeve.position.set(-0.105, -0.118, 0.39);
    lSleeve.rotation.set(0.22, 0.22, 0);

    this.leftHandGroup.add(lWrist, watchBand, watchFace, lCuff, lSleeve);

    // --- 3D HELD ITEM SHOWCASE (attached above left palm so player visibly holds items or puts them away!) ---
    this.heldItemRoot.position.set(0.015, 0.06, -0.1);
    this.heldItemRoot.rotation.set(0.18, 0.32, -0.06);

    const makeHeldPhoto = () => {
      const g = new THREE.Group();
      const frame = new THREE.Mesh(
        trackFpGeo(new THREE.BoxGeometry(0.12, 0.145, 0.008)),
        trackFpMat(new THREE.MeshStandardMaterial({ color: '#f2ece1', emissive: '#ffd2a1', emissiveIntensity: 0.45 }))
      );
      const pic = new THREE.Mesh(
        trackFpGeo(new THREE.BoxGeometry(0.095, 0.095, 0.01)),
        trackFpMat(new THREE.MeshStandardMaterial({ color: '#2b3942', emissive: '#4d6572', emissiveIntensity: 0.35 }))
      );
      pic.position.y = 0.012;
      const heart = new THREE.Mesh(
        trackFpGeo(new THREE.BoxGeometry(0.022, 0.022, 0.012)),
        trackFpMat(new THREE.MeshStandardMaterial({ color: '#d93832', emissive: '#b5221c', emissiveIntensity: 1.0 }))
      );
      heart.position.set(0.025, -0.044, 0);
      heart.rotation.z = Math.PI / 4;
      g.add(frame, pic, heart);
      return g;
    };
    const makeHeldDossier = () => {
      const g = new THREE.Group();
      const folder = new THREE.Mesh(
        trackFpGeo(new THREE.BoxGeometry(0.14, 0.18, 0.018)),
        trackFpMat(new THREE.MeshStandardMaterial({ color: '#dfd5be', emissive: '#6e5e44', emissiveIntensity: 0.35 }))
      );
      const stamp = new THREE.Mesh(
        trackFpGeo(new THREE.BoxGeometry(0.055, 0.025, 0.022)),
        trackFpMat(new THREE.MeshStandardMaterial({ color: '#c42722', emissive: '#8f1814', emissiveIntensity: 0.7 }))
      );
      stamp.position.set(0.02, 0.02, 0);
      stamp.rotation.z = -0.25;
      g.add(folder, stamp);
      return g;
    };
    const makeHeldKey = () => {
      const g = new THREE.Group();
      const brass = trackFpMat(
        new THREE.MeshStandardMaterial({ color: '#f2c15c', emissive: '#a87018', emissiveIntensity: 0.5, metalness: 0.85, roughness: 0.25 })
      );
      const bow = new THREE.Mesh(trackFpGeo(new THREE.TorusGeometry(0.036, 0.008, 6, 14)), brass);
      bow.position.y = -0.05;
      const shaft = new THREE.Mesh(trackFpGeo(new THREE.CylinderGeometry(0.007, 0.007, 0.11, 8)), brass);
      shaft.position.y = 0.03;
      const tooth = new THREE.Mesh(trackFpGeo(new THREE.BoxGeometry(0.024, 0.03, 0.008)), brass);
      tooth.position.set(0.014, 0.068, 0);
      g.add(bow, shaft, tooth);
      g.rotation.z = -0.25;
      return g;
    };
    const makeHeldCard = () => {
      const g = new THREE.Group();
      const card = new THREE.Mesh(
        trackFpGeo(new THREE.BoxGeometry(0.11, 0.072, 0.008)),
        trackFpMat(new THREE.MeshStandardMaterial({ color: '#6ec4e8', emissive: '#1f88b8', emissiveIntensity: 0.9, metalness: 0.5, roughness: 0.25 }))
      );
      const stripe = new THREE.Mesh(
        trackFpGeo(new THREE.BoxGeometry(0.105, 0.016, 0.01)),
        trackFpMat(new THREE.MeshStandardMaterial({ color: '#0c1f2b' }))
      );
      stripe.position.y = 0.018;
      g.add(card, stripe);
      return g;
    };
    const makeHeldTape = () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        trackFpGeo(new THREE.BoxGeometry(0.12, 0.076, 0.026)),
        trackFpMat(new THREE.MeshStandardMaterial({ color: '#2d3338', emissive: '#1b5059', emissiveIntensity: 0.55, metalness: 0.45 }))
      );
      const led = new THREE.Mesh(
        trackFpGeo(new THREE.SphereGeometry(0.009, 8, 8)),
        trackFpMat(new THREE.MeshStandardMaterial({ color: '#ff4238', emissive: '#ff2b20', emissiveIntensity: 1.8 }))
      );
      led.position.set(0.04, 0.024, 0.014);
      g.add(body, led);
      return g;
    };

    const heldEntries: Array<[HeldItemId, THREE.Object3D]> = [
      ['photo', makeHeldPhoto()],
      ['dossier', makeHeldDossier()],
      ['key', makeHeldKey()],
      ['keycard', makeHeldCard()],
      ['tape', makeHeldTape()],
    ];
    for (const [id, obj] of heldEntries) {
      obj.visible = false;
      this.heldMeshes[id] = obj;
      this.heldItemRoot.add(obj);
    }
    this.leftHandGroup.add(this.heldItemRoot);

    this.leftHandGroup.position.set(-0.31, -0.34, -0.44);
    this.camera.add(this.leftHandGroup);

    // Shadow-casting main tactical LED SpotLight calibrated for Three.js r187 physical decay
    this.flashSpot = new THREE.SpotLight(0xfff1d2, 95, 34, Math.PI * 0.24, 0.68, 1.25);
    this.flashSpot.castShadow = !this.isSoftwareGl;
    if (!this.isSoftwareGl) {
      this.flashSpot.shadow.mapSize.set(1024, 1024);
      this.flashSpot.shadow.bias = -0.0005;
      this.flashSpot.shadow.normalBias = 0.025;
      this.flashSpot.shadow.camera.near = 0.3;
      this.flashSpot.shadow.camera.far = 30;
    }
    this.scene.add(this.flashSpot);
    this.scene.add(this.flashTarget);
    this.flashSpot.target = this.flashTarget;

    // Soft bounce fill near player so nearby walls reflect warm ambient scatter
    this.flashBounce = new THREE.PointLight(0xe0d4bc, 6.2, 10.5, 1.6);
    this.scene.add(this.flashBounce);

    // Position player at dramatic corridor start
    this.resetWorldState('title');

    // Post-processing (GPU only; safely falls back to direct render on restricted GPUs)
    if (!this.isSoftwareGl) {
      try {
        this.composer = new EffectComposer(this.renderer);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        const bloom = new UnrealBloomPass(
          new THREE.Vector2(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight),
          0.28,
          0.46,
          0.88
        );
        this.composer.addPass(bloom);
        this.filmPass = new ShaderPass(HorrorFilmShader);
        this.composer.addPass(this.filmPass);
        this.composer.addPass(new OutputPass());
        this.renderer.compile(this.scene, this.camera);
      } catch {
        this.composer = null;
        this.filmPass = null;
      }
    }

    this.bindEvents();
    this.emitHud();
    this.lastTime = performance.now();
    this.scheduleNextFrame();
  }

  private getBestTimeKey(mode: GameMode): string {
    return `${BEST_TIME_KEY}_${mode}`;
  }

  private loadBestTime(mode: GameMode): number | null {
    try {
      const raw = localStorage.getItem(this.getBestTimeKey(mode));
      if (raw) return Number(raw) || null;
      if (mode === 'normal') {
        const legacy = localStorage.getItem(BEST_TIME_KEY);
        if (legacy) return Number(legacy) || null;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  }

  private scheduleNextScare(): void {
    const cfg = MODE_CONFIGS[this.mode];
    const span = Math.max(1, cfg.scareIntervalMax - cfg.scareIntervalMin);
    this.nextScareTimer = cfg.scareIntervalMin + Math.random() * span;
  }

  private applyModeAtmosphere(): void {
    const cfg = MODE_CONFIGS[this.mode];
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(cfg.fogColor);
    } else {
      this.scene.background = new THREE.Color(cfg.fogColor);
    }
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(cfg.fogColor);
      this.scene.fog.density = cfg.fogDensity;
    } else {
      this.scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);
    }
    this.hemi.intensity = cfg.hemiIntensity;
    this.bestTimeSeconds = this.loadBestTime(this.mode);
    this.scheduleNextScare();
  }

  private loadProgress(): void {
    try {
      const c = Number(localStorage.getItem(COINS_KEY));
      if (Number.isFinite(c) && c >= 0) this.coins = Math.floor(c);
      const lv = Number(localStorage.getItem(LEVEL_KEY));
      if (Number.isFinite(lv) && lv >= 1) this.currentLevel = Math.floor(lv);
      const cleared = Number(localStorage.getItem(LEVELS_CLEARED_KEY));
      if (Number.isFinite(cleared) && cleared >= 0) this.levelsCompleted = Math.floor(cleared);
      const upRaw = localStorage.getItem(UPGRADES_KEY);
      if (upRaw) {
        const parsed = JSON.parse(upRaw) as Partial<UpgradeState>;
        this.upgrades = {
          battery: Math.min(3, Math.max(0, Number(parsed.battery) || 0)),
          breath: Math.min(3, Math.max(0, Number(parsed.breath) || 0)),
          speed: Math.min(3, Math.max(0, Number(parsed.speed) || 0)),
          beam: Math.min(3, Math.max(0, Number(parsed.beam) || 0)),
        };
      }
      const statsRaw = localStorage.getItem(LEVEL_STATS_KEY);
      if (statsRaw) {
        const parsed = JSON.parse(statsRaw) as LevelStatsMap;
        if (parsed && typeof parsed === 'object') {
          this.levelStats = parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
    this.activeRunLevel = this.currentLevel;
  }

  private saveProgress(): void {
    try {
      localStorage.setItem(COINS_KEY, String(this.coins));
      localStorage.setItem(LEVEL_KEY, String(this.currentLevel));
      localStorage.setItem(LEVELS_CLEARED_KEY, String(this.levelsCompleted));
      localStorage.setItem(LEVEL_STATS_KEY, JSON.stringify(this.levelStats));
      localStorage.setItem(UPGRADES_KEY, JSON.stringify(this.upgrades));
    } catch {
      // ignore storage errors
    }
  }

  private getMainTaskCounts(): { done: number; total: number } {
    const lvCfg = getLevelConfig(this.activeRunLevel);
    let total = 0;
    let done = 0;
    if (lvCfg.requirePhoto) {
      total += 1;
      if (this.photoFound) done += 1;
    }
    if (lvCfg.requireDossier) {
      total += 1;
      if (this.dossierFound) done += 1;
    }
    if (lvCfg.requireKey) {
      total += 1;
      if (this.keyFound) done += 1;
    }
    if (lvCfg.requireKeycard) {
      total += 1;
      if (this.keycardFound) done += 1;
    }
    if (lvCfg.requireTape) {
      total += 1;
      if (this.tapeFound) done += 1;
    }
    // Count fuses clearly (1 task slot per required fuse feels super rewarding!)
    total += lvCfg.fusesRequired;
    done += Math.min(this.fusesCollected, lvCfg.fusesRequired);
    // Final Exit Escape counts as 1 task
    total += 1;
    if (this.phase === 'escaped') done += 1;
    return { done, total };
  }

  private recordLevelProgress(cleared = false): void {
    const { done, total } = this.getMainTaskCounts();
    const prev = this.levelStats[this.activeRunLevel];
    const nextDone = cleared ? total : Math.max(prev?.done ?? 0, done);
    const nextCleared = cleared || Boolean(prev?.cleared);
    if (!prev || nextDone !== prev.done || total !== prev.total || nextCleared !== prev.cleared) {
      this.levelStats = {
        ...this.levelStats,
        [this.activeRunLevel]: { done: nextDone, total, cleared: nextCleared },
      };
      this.saveProgress();
    }
  }

  private applyBeamUpgrade(): void {
    this.flashSpot.angle = Math.PI * (0.24 + this.upgrades.beam * 0.032);
    this.flashSpot.distance = 34 + this.upgrades.beam * 5;
  }

  public buyUpgrade(key: UpgradeKey): boolean {
    const meta = UPGRADE_META.find((u) => u.key === key);
    if (!meta) return false;
    const currentLv = this.upgrades[key];
    if (currentLv >= 3) return false;
    const cost = meta.costs[currentLv];
    if (this.coins < cost) return false;

    this.audio.init();
    this.coins -= cost;
    this.upgrades = { ...this.upgrades, [key]: currentLv + 1 };
    this.applyBeamUpgrade();
    this.saveProgress();
    this.audio.playPurchase();
    this.emitHud();
    return true;
  }

  public setMode(mode: GameMode): void {
    this.mode = mode;
    this.blackoutTimer = 0;
    this.applyModeAtmosphere();
    this.emitHud();
  }

  private getMissingTaskSummary(): string | null {
    const lvCfg = getLevelConfig(this.activeRunLevel);
    const missing: string[] = [];
    if (lvCfg.requirePhoto && !this.photoFound) missing.push("Maya's Photo");
    if (lvCfg.requireDossier && !this.dossierFound) missing.push("Maya's File");
    if (lvCfg.requireKey && !this.keyFound) missing.push('House Key');
    if (lvCfg.requireKeycard && !this.keycardFound) missing.push('Keycard');
    if (lvCfg.requireTape && !this.tapeFound) missing.push('Evidence Tape');
    const remFuses = lvCfg.fusesRequired - this.fusesCollected;
    if (remFuses > 0) missing.push(`${remFuses} fuse${remFuses === 1 ? '' : 's'}`);
    return missing.length > 0 ? missing.join(', ') : null;
  }

  private buildTasks(): TaskItem[] {
    const lvCfg = getLevelConfig(this.activeRunLevel);
    const tasks: TaskItem[] = [];
    if (lvCfg.requirePhoto) {
      tasks.push({
        id: 'photo',
        label: "Maya's Photo",
        hint: 'South Lobby',
        current: this.photoFound ? 1 : 0,
        target: 1,
        done: this.photoFound,
      });
    }
    if (lvCfg.requireDossier) {
      tasks.push({
        id: 'dossier',
        label: "Maya's Patient File",
        hint: 'SW Records',
        current: this.dossierFound ? 1 : 0,
        target: 1,
        done: this.dossierFound,
      });
    }
    if (lvCfg.requireKey) {
      tasks.push({
        id: 'key',
        label: 'Brass House Key',
        hint: 'West Ward',
        current: this.keyFound ? 1 : 0,
        target: 1,
        done: this.keyFound,
      });
    }
    if (lvCfg.requireKeycard) {
      tasks.push({
        id: 'keycard',
        label: 'Morgue Keycard',
        hint: 'East Archive',
        current: this.keycardFound ? 1 : 0,
        target: 1,
        done: this.keycardFound,
      });
    }
    if (lvCfg.requireTape) {
      tasks.push({
        id: 'tape',
        label: 'Evidence Tape',
        hint: 'Surgery',
        current: this.tapeFound ? 1 : 0,
        target: 1,
        done: this.tapeFound,
      });
    }
    tasks.push({
      id: 'fuses',
      label: 'Fuse Cells',
      hint: 'Corner Rooms',
      current: Math.min(this.fusesCollected, lvCfg.fusesRequired),
      target: lvCfg.fusesRequired,
      done: this.fusesCollected >= lvCfg.fusesRequired,
    });
    const allMainDone = this.getMissingTaskSummary() === null;
    tasks.push({
      id: 'exit',
      label: this.level.exitRig.unlocked ? 'Run Out Exit' : 'Unlock South Exit',
      hint: 'South Lobby',
      current: this.phase === 'escaped' ? 1 : 0,
      target: 1,
      done: this.phase === 'escaped',
      optional: !allMainDone,
    });
    tasks.push({
      id: 'npc',
      label: 'Talk to Nurse Elena',
      hint: 'SE Utility',
      current: this.npcTalked ? 1 : 0,
      target: 1,
      done: this.npcTalked,
      optional: true,
    });
    tasks.push({
      id: 'coins',
      label: 'Gold Coins',
      hint: 'Bonus',
      current: this.coinsCollectedInLevel,
      target: this.totalCoinsInLevel,
      done: this.coinsCollectedInLevel >= this.totalCoinsInLevel,
      optional: true,
    });
    return tasks;
  }

  private resetWorldState(targetPhase: GamePhase, levelOverride?: number): void {
    if (levelOverride !== undefined) {
      this.activeRunLevel = Math.max(1, Math.floor(levelOverride));
    } else if (targetPhase === 'playing' || targetPhase === 'title') {
      this.activeRunLevel = this.currentLevel;
    }
    const lvCfg = getLevelConfig(this.activeRunLevel);
    this.totalFuses = lvCfg.fusesRequired;

    this.phase = targetPhase;
    this.playerPos.set(this.level.playerSpawn.x, 0, this.level.playerSpawn.z);
    this.playerY = 0;
    this.jumpVel = 0;
    this.isGrounded = true;
    this.landDip = 0;
    this.yaw = this.level.playerSpawn.yaw;
    this.pitch = 0.02;
    this.eyeHeight = 1.68;
    this.stamina = 100;
    this.breath = 100;
    this.holdingBreath = false;
    this.pendingGaspAlert = false;
    this.battery = 100;
    this.flashlightOn = true;
    this.heldItem = 'flashlight';
    this.lastActiveItem = 'flashlight';
    this.crouching = false;
    this.isSprintingNow = false;
    this.strafeTilt = 0;
    this.currentMoveR = 0;
    this.keys = {};
    this.joyForward = 0;
    this.joyRight = 0;
    this.joySprint = false;
    this.draggingLook = false;
    this.activeLookPointerId = null;
    this.activeLookTouchId = null;
    this.hiding = false;
    this.hidingKind = null;
    this.activeLocker = null;
    this.fusesCollected = 0;
    this.fusesInstalled = 0;
    this.photoFound = false;
    this.dossierFound = false;
    this.keyFound = false;
    this.keycardFound = false;
    this.tapeFound = false;
    this.npcTalked = false;
    this.runCoins = 0;
    this.coinsCollectedInLevel = 0;
    this.streakCount = 0;
    this.streakTimer = 0;
    this.speedBonus = 0;
    this.panic = 0;
    this.dangerAngle = null;
    this.blackoutTimer = 0;
    this.elapsedSeconds = 0;
    this.jumpscareTimer = 0;
    this.jumpscareFlash = 0;
    this.handReachTimer = 0;
    this.thumbPressTimer = 0;
    this.toast = null;
    this.toastTimer = 0;
    this.applyModeAtmosphere();
    this.applyBeamUpgrade();

    // Activate & reset pickups according to current level configuration
    let fusePlaced = 0;
    let coinCount = 0;
    for (const item of this.level.interactables) {
      item.used = false;
      let active = true;
      if (item.type === 'fuse') {
        active = fusePlaced < lvCfg.fusesRequired;
        fusePlaced += 1;
      } else if (item.type === 'photo') {
        active = lvCfg.requirePhoto;
      } else if (item.type === 'dossier') {
        active = lvCfg.requireDossier;
      } else if (item.type === 'key') {
        active = lvCfg.requireKey;
      } else if (item.type === 'keycard') {
        active = lvCfg.requireKeycard;
      } else if (item.type === 'tape') {
        active = lvCfg.requireTape;
      } else if (item.type === 'coin') {
        coinCount += 1;
        active = true;
      } else if (item.type === 'npc') {
        active = true;
        item.label = 'Talk to Nurse Elena';
      }
      item.activeInLevel = active;

      if (
        item.type === 'fuse' ||
        item.type === 'battery' ||
        item.type === 'photo' ||
        item.type === 'dossier' ||
        item.type === 'key' ||
        item.type === 'keycard' ||
        item.type === 'tape' ||
        item.type === 'medkit' ||
        item.type === 'coin'
      ) {
        if (item.mesh) item.mesh.visible = active;
      }
      if (item.type === 'exit') {
        item.label = 'Exit Door (Locked)';
      }
    }
    this.totalCoinsInLevel = coinCount;

    this.level.exitRig.unlocked = false;
    this.level.exitRig.openProgress = 0;
    this.level.exitRig.leftDoor.rotation.y = 0;
    this.level.exitRig.rightDoor.rotation.y = 0;
    this.level.exitRig.statusLight.color.setHex(0xcc2420);
    for (const sm of this.level.exitRig.socketMats) {
      sm.color.set('#3a0e0e');
      sm.emissive.set('#aa1a14');
      sm.emissiveIntensity = 0.9;
    }

    // Place entity eerily down the corridor spine
    this.entity.reset(this.level.entitySpawn.x, this.level.entitySpawn.z, this.level.waypoints[0]);
    this.updateCameraTransform(0, true);
    this.emitHud();
  }

  public startGame(levelOverride?: number): void {
    this.audio.init();
    this.resetWorldState('playing', levelOverride);
    const lvCfg = getLevelConfig(this.activeRunLevel);
    this.showToast(
      this.mode === 'explore'
        ? `Ghost Tour · Level ${lvCfg.level}: ${lvCfg.title}`
        : `Level ${lvCfg.level}: ${lvCfg.title} — ${lvCfg.missionBrief}`,
      4.0
    );
    this.requestPointerLockSafe();
  }

  public replayLevel(): void {
    this.startGame(this.activeRunLevel);
  }

  public resumeGame(): void {
    if (this.phase === 'paused') {
      this.audio.init();
      this.phase = 'playing';
      this.requestPointerLockSafe();
      this.emitHud();
    }
  }

  public togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.resumeGame();
    }
  }

  public resetAllProgress(): void {
    this.currentLevel = 1;
    this.activeRunLevel = 1;
    this.levelsCompleted = 0;
    this.levelStats = {};
    this.coins = 0;
    this.upgrades = { battery: 0, breath: 0, speed: 0, beam: 0 };
    this.saveProgress();
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.resetWorldState('title', 1);
  }

  public triggerJump(): void {
    if (this.phase !== 'playing' || this.hiding || !this.isGrounded) return;
    if (this.stamina < 8) return;
    this.audio.init();
    this.isGrounded = false;
    this.crouching = false;
    this.jumpVel = 7.2;
    this.stamina = Math.max(0, this.stamina - 10);
    this.audio.playJump();
    this.entity.notifyNoise(this.playerPos.x, this.playerPos.z);
    this.emitHud();
  }

  public returnToTitle(): void {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.resetWorldState('title');
  }

  public toggleMute(): void {
    this.audio.init();
    this.audio.setMuted(!this.audio.isMuted());
    this.emitHud();
  }

  public toggleFlashlight(): void {
    if (this.phase !== 'playing' || this.hiding) return;
    if (this.heldItem === 'empty') {
      this.heldItem = 'flashlight';
      this.lastActiveItem = 'flashlight';
      this.flashlightOn = this.battery > 1;
      this.audio.playFlashlightClick(this.flashlightOn);
      this.emitHud();
      return;
    }
    if (!this.flashlightOn && this.battery <= 1) {
      this.showToast('Flashlight battery depleted');
      return;
    }
    this.flashlightOn = !this.flashlightOn;
    this.thumbPressTimer = 0.16;
    this.audio.playFlashlightClick(this.flashlightOn);
    this.emitHud();
  }

  public getOwnedItems(): HeldItemId[] {
    const owned: HeldItemId[] = ['flashlight'];
    if (this.photoFound) owned.push('photo');
    if (this.dossierFound) owned.push('dossier');
    if (this.keyFound) owned.push('key');
    if (this.keycardFound) owned.push('keycard');
    if (this.tapeFound) owned.push('tape');
    return owned;
  }

  private getHeldItemLabel(id: HeldItemId): string {
    switch (id) {
      case 'empty': return 'Empty Hands';
      case 'flashlight': return 'Flashlight';
      case 'photo': return "Maya's Photo";
      case 'dossier': return 'Patient File';
      case 'key': return 'Brass Key';
      case 'keycard': return 'Keycard';
      case 'tape': return 'Evidence Tape';
    }
  }

  /** Touch/key toggle to TAKE item/flashlight IN HAND or PUT IT AWAY from hand */
  public toggleHoldPutAway(): void {
    if (this.phase !== 'playing' || this.hiding) return;
    this.audio.init();
    if (this.heldItem === 'empty') {
      const owned = this.getOwnedItems();
      this.heldItem = owned.includes(this.lastActiveItem) ? this.lastActiveItem : 'flashlight';
      if (this.heldItem === 'flashlight' && this.battery > 1) {
        this.flashlightOn = true;
      }
      this.handReachTimer = 0.25;
      this.audio.playFlashlightClick(true);
      this.showToast(`Holding: ${this.getHeldItemLabel(this.heldItem)}`, 1.8);
    } else {
      this.lastActiveItem = this.heldItem;
      this.heldItem = 'empty';
      this.flashlightOn = false;
      this.audio.playFlashlightClick(false);
      this.showToast('Hands free — item put away', 1.8);
    }
    this.emitHud();
  }

  /** Cycle which collected item is physically held in your hand */
  public cycleHeldItem(): void {
    if (this.phase !== 'playing' || this.hiding) return;
    this.audio.init();
    const owned = this.getOwnedItems();
    const idx = owned.indexOf(this.heldItem);
    const next = owned[(idx + 1) % owned.length];
    this.heldItem = next;
    this.lastActiveItem = next;
    this.handReachTimer = 0.28;
    if (next === 'flashlight' && this.battery > 1) {
      this.flashlightOn = true;
    }
    this.audio.playFlashlightClick(true);
    this.showToast(`In hand: ${this.getHeldItemLabel(next)}`, 1.8);
    this.emitHud();
  }

  public triggerInteract(): void {
    if (this.phase !== 'playing') return;
    this.interact();
  }

  public setVirtualKey(code: string, active: boolean): void {
    if (active) this.audio.init();
    this.keys[code] = active;
  }

  /** Instant crisp camera turn helper for right-hand look controls */
  public applyLookDelta(dx: number, dy: number, isTouch = true): void {
    if (this.phase !== 'playing') return;
    const sens = isTouch ? 0.0092 : 0.0046;
    this.yaw -= dx * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens, -1.15, 1.15);
    this.lookLagX = THREE.MathUtils.clamp(dx * 0.07, -1, 1);
    this.lookLagY = THREE.MathUtils.clamp(-dy * 0.07, -1, 1);
  }

  public turnBy(deltaYaw: number): void {
    if (this.phase !== 'playing') return;
    this.audio.init();
    this.yaw += deltaYaw;
    this.lookLagX = THREE.MathUtils.clamp(-deltaYaw * 0.6, -1, 1);
  }

  public quickTurn180(): void {
    if (this.phase !== 'playing' || this.hiding) return;
    this.audio.init();
    this.yaw += Math.PI;
    this.lookLagX = 0.85;
  }

  public setMoveInput(forward: number, right: number, sprinting: boolean): void {
    if (forward !== 0 || right !== 0) this.audio.init();
    this.joyForward = Math.max(-1, Math.min(1, forward));
    this.joyRight = Math.max(-1, Math.min(1, right));
    this.joySprint = sprinting;
  }

  public requestPointerLockSafe(): void {
    try {
      const el = this.renderer.domElement;
      if (el && el.requestPointerLock && !document.pointerLockElement) {
        const res = el.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
    } catch {
      // graceful fallback to drag-look / arrow keys inside sandboxed iframes
    }
  }

  private showToast(msg: string, duration = 3.2): void {
    this.toast = msg;
    this.toastTimer = duration;
  }

  private getClosestInteractable(): Interactable | null {
    if (this.hiding && this.activeLocker) {
      return this.activeLocker;
    }
    let best: Interactable | null = null;
    let bestScore = Infinity;

    for (const item of this.level.interactables) {
      if (item.activeInLevel === false) continue;
      if (item.used && item.type !== 'exit' && item.type !== 'locker' && item.type !== 'bed') continue;
      const dx = item.position.x - this.playerPos.x;
      const dz = item.position.z - this.playerPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > item.radius) continue;

      if (item.type === 'exit') {
        const missing = this.getMissingTaskSummary();
        if (missing) {
          item.label = `Exit Locked (Need: ${missing})`;
        } else if (!this.level.exitRig.unlocked) {
          item.label = 'Restore Power & Open Exit';
        } else {
          item.label = 'Escape Wing 13';
        }
      }

      if (dist < bestScore) {
        bestScore = dist;
        best = item;
      }
    }
    return best;
  }

  private collectCoin(item: Interactable): void {
    if (item.used || item.activeInLevel === false) return;
    item.used = true;
    if (item.mesh) item.mesh.visible = false;
    if (this.streakTimer > 0) {
      this.streakCount = Math.min(3, this.streakCount + 1);
    } else {
      this.streakCount = 1;
    }
    this.streakTimer = 10.0;
    const reward = 5 * this.streakCount;
    this.coins += reward;
    this.runCoins += reward;
    this.coinsCollectedInLevel += 1;
    this.saveProgress();
    this.audio.playCoin();
    const label =
      this.streakCount > 1
        ? `STREAK x${this.streakCount}! +${reward} Coins (${this.coinsCollectedInLevel}/${this.totalCoinsInLevel})`
        : `+${reward} Coins (${this.coinsCollectedInLevel}/${this.totalCoinsInLevel})`;
    this.showToast(label, 1.9);
  }

  private getNearestObjectiveCompass(): {
    label: string | null;
    angle: number | null;
    dist: number | null;
  } {
    if (this.phase !== 'playing') {
      return { label: null, angle: null, dist: null };
    }
    const missing = this.getMissingTaskSummary();
    let bestItem: Interactable | null = null;
    let bestDist = Infinity;

    if (!missing) {
      bestItem = this.level.interactables.find((i) => i.type === 'exit') ?? null;
      if (bestItem) {
        bestDist = Math.hypot(
          bestItem.position.x - this.playerPos.x,
          bestItem.position.z - this.playerPos.z
        );
      }
    } else {
      for (const item of this.level.interactables) {
        if (item.activeInLevel === false || item.used) continue;
        if (
          item.type === 'photo' ||
          item.type === 'dossier' ||
          item.type === 'key' ||
          item.type === 'keycard' ||
          item.type === 'tape' ||
          item.type === 'fuse'
        ) {
          const d = Math.hypot(
            item.position.x - this.playerPos.x,
            item.position.z - this.playerPos.z
          );
          if (d < bestDist) {
            bestDist = d;
            bestItem = item;
          }
        }
      }
    }

    if (!bestItem) return { label: null, angle: null, dist: null };

    const dx = bestItem.position.x - this.playerPos.x;
    const dz = bestItem.position.z - this.playerPos.z;
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const dotFwd = dx * fwdX + dz * fwdZ;
    const dotRight = dx * rightX + dz * rightZ;
    const relAngle = Math.atan2(dotRight, dotFwd); // 0 ahead, +PI/2 right, -PI/2 left

    const nameMap: Partial<Record<Interactable['type'], string>> = {
      photo: "Maya's Photo",
      dossier: 'Patient File',
      key: 'Brass Key',
      keycard: 'Keycard',
      tape: 'Evidence Tape',
      fuse: 'Fuse Cell',
      exit: this.level.exitRig.unlocked ? 'ESCAPE EXIT' : 'South Exit',
    };
    return {
      label: nameMap[bestItem.type] ?? bestItem.label,
      angle: relAngle,
      dist: Math.round(bestDist),
    };
  }

  private interact(): void {
    const target = this.getClosestInteractable();
    if (!target) return;

    if (target.type === 'coin' && !target.used) {
      this.handReachTimer = 0.28;
      this.collectCoin(target);
      this.emitHud();
      return;
    }

    if (target.type === 'photo' && !target.used) {
      this.handReachTimer = 0.36;
      target.used = true;
      if (target.mesh) target.mesh.visible = false;
      this.photoFound = true;
      this.heldItem = 'photo';
      this.lastActiveItem = 'photo';
      this.coins += 10;
      this.runCoins += 10;
      this.recordLevelProgress(false);
      this.saveProgress();
      this.audio.playArtifactPickup();
      const missing = this.getMissingTaskSummary();
      this.showToast(
        missing
          ? "Maya's Photo found (+10 coins)! Written on back: 'Check SW Records'"
          : 'All tasks done! Return to the South Exit!',
        3.8
      );
      this.emitHud();
      return;
    }

    if (target.type === 'medkit' && !target.used) {
      this.handReachTimer = 0.32;
      target.used = true;
      if (target.mesh) target.mesh.visible = false;
      this.stamina = 100;
      this.battery = Math.min(100, this.battery + 45);
      this.panic = Math.max(0, this.panic - 0.35);
      this.coins += 5;
      this.runCoins += 5;
      this.saveProgress();
      this.audio.playPickup('battery');
      this.showToast('First-Aid used! Stamina full, +45% battery, +5 coins', 3.2);
      this.emitHud();
      return;
    }

    if (target.type === 'npc') {
      this.handReachTimer = 0.28;
      if (!this.npcTalked) {
        this.npcTalked = true;
        target.used = true;
        this.stamina = 100;
        this.battery = Math.min(100, this.battery + 35);
        this.coins += 15;
        this.runCoins += 15;
        this.saveProgress();
        this.audio.playArtifactPickup();
        this.showToast(
          'Nurse Elena: "Maya is alive! Grab the key in West Ward & fuses from corners!" (+15 coins)',
          4.8
        );
      }
      this.emitHud();
      return;
    }

    if (target.type === 'dossier' && !target.used) {
      this.handReachTimer = 0.36;
      target.used = true;
      if (target.mesh) target.mesh.visible = false;
      this.dossierFound = true;
      this.heldItem = 'dossier';
      this.lastActiveItem = 'dossier';
      this.coins += 10;
      this.runCoins += 10;
      this.recordLevelProgress(false);
      this.saveProgress();
      this.audio.playArtifactPickup();
      this.entity.notifyNoise(target.position.x, target.position.z);
      const missing = this.getMissingTaskSummary();
      this.showToast(
        missing
          ? "Maya's File found (+10 coins)! She was moved to Wing 13..."
          : 'All tasks done! Return to the South Exit!',
        3.6
      );
      this.emitHud();
      return;
    }

    if (target.type === 'key' && !target.used) {
      this.handReachTimer = 0.36;
      target.used = true;
      if (target.mesh) target.mesh.visible = false;
      this.keyFound = true;
      this.heldItem = 'key';
      this.lastActiveItem = 'key';
      this.coins += 10;
      this.runCoins += 10;
      this.recordLevelProgress(false);
      this.saveProgress();
      this.audio.playArtifactPickup();
      this.entity.notifyNoise(target.position.x, target.position.z);
      const missing = this.getMissingTaskSummary();
      this.showToast(
        missing
          ? 'Brass House Key found (+10 coins)!'
          : 'All tasks done! Return to the South Exit!',
        3.4
      );
      this.emitHud();
      return;
    }

    if (target.type === 'keycard' && !target.used) {
      this.handReachTimer = 0.36;
      target.used = true;
      if (target.mesh) target.mesh.visible = false;
      this.keycardFound = true;
      this.heldItem = 'keycard';
      this.lastActiveItem = 'keycard';
      this.coins += 10;
      this.runCoins += 10;
      this.recordLevelProgress(false);
      this.saveProgress();
      this.audio.playArtifactPickup();
      this.entity.notifyNoise(target.position.x, target.position.z);
      const missing = this.getMissingTaskSummary();
      this.showToast(
        missing
          ? 'Morgue Keycard found (+10 coins)!'
          : 'All tasks done! Return to the South Exit!',
        3.4
      );
      this.emitHud();
      return;
    }

    if (target.type === 'tape' && !target.used) {
      this.handReachTimer = 0.36;
      target.used = true;
      if (target.mesh) target.mesh.visible = false;
      this.tapeFound = true;
      this.heldItem = 'tape';
      this.lastActiveItem = 'tape';
      this.coins += 10;
      this.runCoins += 10;
      this.recordLevelProgress(false);
      this.saveProgress();
      this.audio.playArtifactPickup();
      this.entity.notifyNoise(target.position.x, target.position.z);
      const missing = this.getMissingTaskSummary();
      this.showToast(
        missing
          ? 'Evidence Tape found (+10 coins)! You have the proof.'
          : 'All tasks done! Return to the South Exit!',
        3.4
      );
      this.emitHud();
      return;
    }

    if (target.type === 'fuse' && !target.used) {
      this.handReachTimer = 0.34;
      target.used = true;
      if (target.mesh) target.mesh.visible = false;
      this.fusesCollected += 1;
      this.coins += 5;
      this.runCoins += 5;
      this.recordLevelProgress(false);
      this.saveProgress();
      this.audio.playPickup('fuse');
      this.entity.notifyNoise(target.position.x, target.position.z);
      const missing = this.getMissingTaskSummary();
      if (!missing) {
        this.showToast('All tasks complete! Return to the South Exit!');
      } else {
        this.showToast(`Fuse ${this.fusesCollected}/${this.totalFuses} (+5 coins)`);
      }
      this.emitHud();
      return;
    }

    if (target.type === 'battery' && !target.used) {
      target.used = true;
      if (target.mesh) target.mesh.visible = false;
      this.battery = Math.min(100, this.battery + 65);
      this.audio.playPickup('battery');
      this.showToast('Battery replaced');
      this.emitHud();
      return;
    }

    if (target.type === 'locker' || target.type === 'bed') {
      if (!this.hiding && target.insidePos && target.facingYaw !== undefined) {
        this.hiding = true;
        this.hidingKind = target.type;
        this.activeLocker = target;
        this.flashlightOn = false;
        this.breath = 100;
        this.holdingBreath = false;
        this.pendingGaspAlert = false;
        this.playerPos.set(target.insidePos.x, 0, target.insidePos.z);
        this.yaw = target.facingYaw + Math.PI;
        this.pitch = target.type === 'bed' ? 0.06 : 0;
        if (target.type === 'bed') {
          this.audio.playBedSlide();
        } else {
          this.audio.playLockerDoor(true);
        }
        const veryClose = this.lastEntityDist < 6.5 || this.entity.state === 'CHASE';
        this.showToast(
          veryClose
            ? "It's right outside — hold Space to hold breath!"
            : target.type === 'bed'
            ? 'Under the bed. Hold Space to silence breathing'
            : 'Inside locker. Hold Space to silence breathing',
          3.4
        );
      } else if (this.hiding && target.exitPos) {
        const wasBed = this.hidingKind === 'bed';
        this.hiding = false;
        this.hidingKind = null;
        this.holdingBreath = false;
        this.breath = 100;
        this.playerPos.set(target.exitPos.x, 0, target.exitPos.z);
        this.activeLocker = null;
        if (wasBed) {
          this.audio.playBedSlide();
        } else {
          this.audio.playLockerDoor(false);
        }
      }
      this.emitHud();
      return;
    }

    if (target.type === 'exit') {
      const missing = this.getMissingTaskSummary();
      if (missing) {
        this.showToast(`Still need: ${missing}`);
        this.audio.playFlashlightClick(false);
        return;
      }
      if (!this.level.exitRig.unlocked) {
        this.fusesInstalled = this.totalFuses;
        this.level.exitRig.unlocked = true;
        this.level.exitRig.statusLight.color.setHex(0x4ade80);
        for (const sm of this.level.exitRig.socketMats) {
          sm.color.set('#b8f7cb');
          sm.emissive.set('#22c55e');
          sm.emissiveIntensity = 2.0;
        }
        this.audio.playExitUnlock();
        this.showToast('Exit unlocked! Press E to escape!');
      } else {
        const lvCfg = getLevelConfig(this.activeRunLevel);
        this.phase = 'escaped';
        if (document.pointerLockElement) document.exitPointerLock?.();
        const bonus = this.elapsedSeconds < 75 ? 20 : this.elapsedSeconds < 120 ? 10 : 0;
        this.speedBonus = bonus;
        this.levelsCompleted += 1;
        this.coins += lvCfg.rewardCoins + bonus;
        this.runCoins += lvCfg.rewardCoins + bonus;
        this.recordLevelProgress(true);
        this.currentLevel = Math.max(this.currentLevel, this.activeRunLevel + 1);
        this.saveProgress();
        if (this.bestTimeSeconds === null || this.elapsedSeconds < this.bestTimeSeconds) {
          this.bestTimeSeconds = this.elapsedSeconds;
          try {
            localStorage.setItem(this.getBestTimeKey(this.mode), String(Math.round(this.elapsedSeconds)));
          } catch {
            // ignore
          }
        }
        this.audio.playExitUnlock();
      }
      this.emitHud();
    }
  }

  private canPlayerMoveTo(x: number, z: number): boolean {
    const r = 0.42;
    for (const [ox, oz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
      const col = Math.round((x + ox) / TILE_SIZE + (MAP_SIZE - 1) / 2);
      const row = Math.round((z + oz) / TILE_SIZE + (MAP_SIZE - 1) / 2);
      if (isWallTile(col, row)) return false;
    }
    return true;
  }

  private updateCameraTransform(dt: number, snap = false): void {
    const targetEye = this.hiding
      ? this.hidingKind === 'bed'
        ? 0.42
        : 1.54
      : this.crouching
      ? 1.06
      : 1.68;
    if (snap) {
      this.eyeHeight = targetEye;
    } else {
      this.eyeHeight = THREE.MathUtils.damp(this.eyeHeight, targetEye, 10, dt);
    }

    // Clamp peek yaw while hiding so player can glance left/right without clipping walls
    if (this.hiding && this.activeLocker?.facingYaw !== undefined) {
      const centerYaw = this.activeLocker.facingYaw + Math.PI;
      let delta = this.yaw - centerYaw;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const limit = this.hidingKind === 'bed' ? 0.62 : 0.48;
      this.yaw = centerYaw + THREE.MathUtils.clamp(delta, -limit, limit);
      this.pitch = THREE.MathUtils.clamp(this.pitch, -0.32, 0.36);
    }

    const bobY =
      this.hiding || !this.isGrounded ? 0 : Math.sin(this.headBobPhase) * (this.crouching ? 0.025 : 0.055);
    const bobX =
      this.hiding || !this.isGrounded ? 0 : Math.cos(this.headBobPhase * 0.5) * 0.02;
    const breathAmp = this.holdingBreath ? 0.002 : 0.012 + this.panic * 0.022;
    const breathY = Math.sin(this.totalTime * (1.8 + this.panic * 4.5)) * breathAmp;

    const targetTilt = this.hiding ? 0 : -this.currentMoveR * 0.032;
    this.strafeTilt = THREE.MathUtils.damp(this.strafeTilt, targetTilt, 10, dt);

    this.camera.position.set(
      this.playerPos.x + bobX,
      this.eyeHeight + this.playerY - this.landDip + bobY + breathY,
      this.playerPos.z
    );
    this.camera.rotation.set(
      this.pitch,
      this.yaw,
      this.strafeTilt + Math.sin(this.totalTime * 11) * this.panic * 0.015,
      'YXZ'
    );

    // Slight smooth sway & procedural animation on both first-person hands & forearms
    this.lookLagX = THREE.MathUtils.damp(this.lookLagX, 0, 9, dt);
    this.lookLagY = THREE.MathUtils.damp(this.lookLagY, 0, 9, dt);
    this.handReachTimer = Math.max(0, this.handReachTimer - dt);
    this.thumbPressTimer = Math.max(0, this.thumbPressTimer - dt);

    const showHands = this.phase === 'playing';
    const isPutAway = this.heldItem === 'empty';
    const holdingProp = this.heldItem !== 'empty' && this.heldItem !== 'flashlight';
    this.flashlightGroup.visible = showHands && !this.hiding && !isPutAway;
    this.leftHandGroup.visible = showHands && (!isPutAway || this.hiding);

    // Show ONLY the selected held 3D item in the left hand
    for (const key of Object.keys(this.heldMeshes) as HeldItemId[]) {
      const m = this.heldMeshes[key];
      if (m) m.visible = !this.hiding && key === this.heldItem;
    }

    const sprintPump = this.isSprintingNow && !this.hiding ? 1 : 0;
    const hideBrace = this.hiding ? 1 : 0;
    const reachAmt = this.handReachTimer > 0 ? Math.sin((this.handReachTimer / 0.36) * Math.PI) : 0;
    const tremble = Math.sin(this.totalTime * 29) * this.panic * (this.holdingBreath ? 0.002 : 0.007);

    // Right hand holding tactical flashlight
    this.flashlightGroup.position.set(
      0.25 + this.lookLagX * 0.055 + bobX * 0.85 + tremble,
      -0.22 + this.lookLagY * 0.055 + bobY * 0.72 + Math.sin(this.headBobPhase * 2) * sprintPump * 0.022,
      -0.44 - sprintPump * 0.03
    );
    this.flashlightGroup.rotation.set(
      sprintPump * -0.14 + this.lookLagY * 0.08,
      0.08 + this.lookLagX * 0.08,
      Math.cos(this.headBobPhase) * sprintPump * 0.05
    );
    // Subtle thumb dip when toggling flashlight switch
    this.rightThumbGroup.rotation.x = this.thumbPressTimer > 0 ? -0.35 : 0;

    // Left hand & wristwatch (lifts cleanly toward center when holding Photo/Key/File/Keycard/Tape!)
    const swing = this.hiding ? 0 : -Math.sin(this.headBobPhase) * (sprintPump ? 0.065 : 0.028);
    const propLift = holdingProp ? 1 : 0;
    this.leftHandGroup.position.set(
      -0.31 + this.lookLagX * 0.045 + bobX * -0.75 + hideBrace * 0.1 + propLift * 0.12 + reachAmt * 0.14 + tremble,
      -0.34 + this.lookLagY * 0.045 + bobY * -0.55 + hideBrace * 0.16 + propLift * 0.16 + sprintPump * 0.055 + reachAmt * 0.14 + Math.abs(swing) * 0.35,
      -0.44 - sprintPump * 0.06 - reachAmt * 0.22 + propLift * 0.04 + swing * 0.9
    );
    this.leftHandGroup.rotation.set(
      0.08 + reachAmt * -0.45 + hideBrace * 0.32 + propLift * -0.12 + sprintPump * 0.22,
      -0.14 + hideBrace * 0.25 + propLift * 0.22 + reachAmt * -0.22,
      -0.08 + hideBrace * -0.28 + Math.cos(this.headBobPhase) * sprintPump * 0.08
    );
  }

  private updateLightsAndFlashlight(dt: number): void {
    const cfg = MODE_CONFIGS[this.mode];
    const outageScale = this.blackoutTimer > 0 ? 0.04 : 1.0;
    const modeFixtureScale = cfg.fixtureScale * outageScale;
    this.hemi.intensity = cfg.hemiIntensity * (this.blackoutTimer > 0 ? 0.25 : 1.0);

    // Flickering fluorescent fixtures
    let nearestHum = 0;
    for (const fx of this.level.lights) {
      const dist = Math.hypot(fx.position.x - this.playerPos.x, fx.position.z - this.playerPos.z);
      if (dist < 10 && modeFixtureScale > 0.1) {
        nearestHum = Math.max(nearestHum, 1 - dist / 10);
      }

      let mult = 1;
      const t = this.totalTime + fx.flickerPhase;
      const monsterNear =
        Math.hypot(fx.position.x - this.entity.position.x, fx.position.z - this.entity.position.z) < 6.5;

      if (fx.flickerMode === 'buzz') {
        mult = Math.sin(t * 28) * Math.sin(t * 7.3) > 0.88 ? 0.15 : 1.0;
      } else if (fx.flickerMode === 'dying') {
        const s = Math.sin(t * 17) + Math.sin(t * 4.1);
        mult = s > 0.35 ? 1.0 : s > -0.2 ? 0.35 : 0.08;
      } else if (fx.flickerMode === 'emergency') {
        mult = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.8));
      }

      // Entity disrupts nearby electronics when stalking!
      if (monsterNear && this.phase === 'playing') {
        mult *= Math.sin(this.totalTime * 41) > 0.1 ? 0.08 : 0.72;
      }

      const finalMult = mult * modeFixtureScale;
      if (fx.light) {
        fx.light.intensity = fx.baseIntensity * finalMult;
      }
      fx.tubeMat.emissiveIntensity = (fx.flickerMode === 'emergency' ? 1.8 : 1.45) * finalMult;
    }

    // Drain & flicker flashlight battery according to active mode & upgrade
    const batDrainScale = Math.max(0.32, 1 - this.upgrades.battery * 0.22);
    if (this.phase === 'playing' && this.flashlightOn && cfg.batteryDrainRate > 0) {
      this.battery = Math.max(0, this.battery - dt * cfg.batteryDrainRate * batDrainScale);
      if (this.battery <= 0) {
        this.flashlightOn = false;
        this.audio.playFlashlightClick(false);
        this.showToast('Battery dead! Find a green battery cell');
      }
    }

    const lowBatFlicker =
      this.flashlightOn && this.battery < 20
        ? Math.sin(this.totalTime * 34) > 0.55
          ? 0.28
          : 1.0
        : 1.0;
    const panicFlicker =
      this.panic > 0.72 && Math.sin(this.totalTime * 47) > 0.7 ? 0.18 : 1.0;

    const beamBoost = 1 + this.upgrades.beam * 0.22;
    const beamStrength = this.flashlightOn ? lowBatFlicker * panicFlicker : 0;
    this.flashSpot.intensity = 95 * beamBoost * beamStrength;
    this.flashBounce.intensity = 6.2 * beamBoost * beamStrength;
    this.flashConeMat.opacity = 0.16 * beamStrength;

    this.camera.getWorldPosition(_camWorldPos);
    this.camera.getWorldDirection(_forward);
    this.flashSpot.position.copy(_camWorldPos);
    _spotTargetPos.copy(_camWorldPos).addScaledVector(_forward, 6);
    this.flashTarget.position.copy(_spotTargetPos);
    this.flashBounce.position.copy(_camWorldPos).addScaledVector(_forward, 0.55);

    this.audio.updateAtmosphere(dt, this.panic, nearestHum, this.phase === 'playing');
  }

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.totalTime += dt;

    this.level.updateDust(this.totalTime, dt);

    // Animate glowing pickups, Nurse Elena NPC & spinning gold coins
    for (const item of this.level.interactables) {
      if (item.activeInLevel === false || !item.mesh) continue;
      if (item.type === 'npc') {
        const { torsoPivot, armPivot, headPivot } = item.mesh.userData as {
          torsoPivot?: THREE.Group;
          armPivot?: THREE.Group;
          headPivot?: THREE.Group;
        };
        if (torsoPivot) {
          torsoPivot.rotation.x = Math.sin(this.totalTime * 1.9) * 0.035;
        }
        if (armPivot) {
          armPivot.rotation.z = -0.18 + Math.sin(this.totalTime * 3.1) * 0.24;
          armPivot.rotation.x = Math.sin(this.totalTime * 1.8) * 0.1;
        }
        if (headPivot) {
          headPivot.rotation.y = Math.sin(this.totalTime * 0.9) * 0.22;
        }
        continue;
      }
      if (item.used) continue;
      if (
        item.type === 'fuse' ||
        item.type === 'battery' ||
        item.type === 'photo' ||
        item.type === 'dossier' ||
        item.type === 'key' ||
        item.type === 'keycard' ||
        item.type === 'tape'
      ) {
        item.mesh.rotation.y = this.totalTime * 1.4;
      } else if (item.type === 'medkit') {
        item.mesh.rotation.y = this.totalTime * 0.9;
        item.mesh.position.y = 0.34 + Math.sin(this.totalTime * 2.4) * 0.04;
      } else if (item.type === 'coin') {
        item.mesh.rotation.y = this.totalTime * 2.8;
        item.mesh.position.y = 0.92 + Math.sin(this.totalTime * 3.1 + item.position.x) * 0.08;
      }
    }

    // Smoothly swing open unlocked exit doors
    if (this.level.exitRig.unlocked && this.level.exitRig.openProgress < 1) {
      this.level.exitRig.openProgress = Math.min(1, this.level.exitRig.openProgress + dt * 1.1);
      const a = this.level.exitRig.openProgress * 1.35;
      this.level.exitRig.leftDoor.rotation.y = a;
      this.level.exitRig.rightDoor.rotation.y = -a;
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast = null;
    }
    if (this.streakTimer > 0 && this.phase === 'playing') {
      this.streakTimer -= dt;
      if (this.streakTimer <= 0) this.streakCount = 0;
    }

    if (this.phase === 'title') {
      // Live eerie breathing camera down the wet flickering hospital spine with Orderly clearly framed
      this.camera.position.set(
        Math.sin(this.totalTime * 0.28) * 0.35,
        1.55 + Math.sin(this.totalTime * 0.8) * 0.05,
        this.level.playerSpawn.z - 2.6
      );
      this.camera.rotation.set(0.01 + Math.sin(this.totalTime * 0.35) * 0.012, Math.sin(this.totalTime * 0.2) * 0.07, 0, 'YXZ');
      // Animate The Orderly slowly pacing across the eerie corridor so it feels alive
      this.entity.group.position.set(
        Math.sin(this.totalTime * 0.65) * 1.15,
        Math.abs(Math.sin(this.totalTime * 2.4)) * 0.04,
        -2.8 + Math.cos(this.totalTime * 0.35) * 1.4
      );
      this.entity.group.rotation.y = Math.sin(this.totalTime * 0.65) * 0.35;
      this.panic = 0.08;
      this.updateLightsAndFlashlight(dt);
    } else if (this.phase === 'playing') {
      const cfg = MODE_CONFIGS[this.mode];
      this.elapsedSeconds += dt;

      // Random power-surge blackout scare event (skip in permanent Blackout mode)
      if (this.mode !== 'blackout' && !this.level.exitRig.unlocked) {
        if (this.blackoutTimer > 0) {
          this.blackoutTimer = Math.max(0, this.blackoutTimer - dt);
          if (this.blackoutTimer <= 0) {
            this.showToast('Emergency power flickered back on', 2.0);
          }
        } else {
          this.nextScareTimer -= dt;
          if (this.nextScareTimer <= 0) {
            this.blackoutTimer = 2.8 + Math.random() * 1.9;
            this.audio.playPowerOutage();
            this.showToast('Power surge! Lights out...', 2.8);
            this.scheduleNextScare();
          }
        }
      }

      // Optional keyboard look fallback (ArrowLeft/ArrowRight)
      const turnSpeed = 2.0;
      if (this.keys['ArrowLeft']) this.yaw += turnSpeed * dt;
      if (this.keys['ArrowRight']) this.yaw -= turnSpeed * dt;

      const lvCfg = getLevelConfig(this.activeRunLevel);

      // Hold Breath mechanic while hiding in a locker or under a bed
      const breathDrainScale = Math.max(0.38, 1 - this.upgrades.breath * 0.2);
      let gaspAlertThisFrame = this.pendingGaspAlert;
      this.pendingGaspAlert = false;
      if (this.hiding) {
        const prevHolding = this.holdingBreath;
        const wantHold = Boolean(this.keys['Space']);
        if (wantHold && this.breath > 0.5) {
          this.holdingBreath = true;
          this.breath = Math.max(0, this.breath - dt * 22 * breathDrainScale);
          if (this.breath <= 0) {
            this.holdingBreath = false;
            this.audio.playGasp(true);
            gaspAlertThisFrame = true;
            this.showToast('You gasped for air!', 2.2);
          }
        } else {
          this.holdingBreath = false;
          if (prevHolding && this.breath < 78) {
            const loud = this.breath < 32;
            this.audio.playGasp(loud);
            if (this.breath < 40) gaspAlertThisFrame = true;
          }
          this.breath = Math.min(100, this.breath + dt * 22);
        }
      } else {
        this.holdingBreath = false;
        this.breath = Math.min(100, this.breath + dt * 28);
      }

      // Player movement (combined keyboard WASD/Shift + round analog joystick)
      this.crouching = Boolean(this.keys['KeyC']);
      let moveF = 0;
      let moveR = 0;
      let joyMag = 0;
      if (!this.hiding) {
        if (this.keys['KeyW'] || this.keys['ArrowUp']) moveF += 1;
        if (this.keys['KeyS'] || this.keys['ArrowDown']) moveF -= 1;
        if (this.keys['KeyD']) moveR += 1;
        if (this.keys['KeyA']) moveR -= 1;
        if (this.joyForward !== 0 || this.joyRight !== 0) {
          moveF += this.joyForward;
          moveR += this.joyRight;
          joyMag = Math.min(1, Math.hypot(this.joyForward, this.joyRight));
        }
      }

      const rawMag = Math.hypot(moveF, moveR);
      const moving = rawMag > 0.08;
      const kbSprint = Boolean(this.keys['ShiftLeft'] || this.keys['ShiftRight']);
      const wantSprint = kbSprint || this.joySprint;
      const sprinting = moving && wantSprint && !this.crouching && this.stamina > 2;
      this.isSprintingNow = sprinting;

      const speedUpgrade = 1 + this.upgrades.speed * 0.1;
      const staminaDrainScale = Math.max(0.45, 1 - this.upgrades.speed * 0.16);

      if (sprinting) {
        this.stamina = Math.max(0, this.stamina - dt * 24 * staminaDrainScale);
      } else {
        this.stamina = Math.min(100, this.stamina + dt * (moving ? 9 : 18));
      }

      if (moving) {
        moveF /= rawMag;
        moveR /= rawMag;
        this.currentMoveR = moveR;
        const analogScale = joyMag > 0 && !kbSprint ? Math.max(0.55, Math.min(1, joyMag)) : 1;
        const airBoost = !this.isGrounded && sprinting ? 1.16 : 1.0;
        const baseSpeed = (sprinting ? 5.25 : this.crouching ? 1.85 : 3.25 * analogScale) * airBoost;
        const speed = baseSpeed * speedUpgrade;
        _forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
        _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

        const vx = (_forward.x * moveF + _right.x * moveR) * speed * dt;
        const vz = (_forward.z * moveF + _right.z * moveR) * speed * dt;
        if (this.canPlayerMoveTo(this.playerPos.x + vx, this.playerPos.z)) this.playerPos.x += vx;
        if (this.canPlayerMoveTo(this.playerPos.x, this.playerPos.z + vz)) this.playerPos.z += vz;
      } else {
        this.currentMoveR = 0;
      }
      if (moving && this.isGrounded) {
        const analogScale = joyMag > 0 && !kbSprint ? Math.max(0.55, Math.min(1, joyMag)) : 1;
        const bobFreq = sprinting ? 12.2 : this.crouching ? 5.4 : 8.2 * Math.max(0.7, analogScale);
        this.headBobPhase += dt * bobFreq;
        this.stepAccum += dt * bobFreq;
        if (this.stepAccum >= Math.PI) {
          this.stepAccum -= Math.PI;
          this.audio.playPlayerStep(sprinting, this.crouching);
          if (sprinting) {
            this.entity.notifyNoise(this.playerPos.x, this.playerPos.z);
          }
        }
      }

      // Jump gravity & landing physics
      if (!this.isGrounded) {
        this.jumpVel -= 21.0 * dt;
        this.playerY += this.jumpVel * dt;
        if (this.playerY <= 0) {
          this.playerY = 0;
          this.jumpVel = 0;
          this.isGrounded = true;
          this.landDip = 0.16;
          this.audio.playLand();
          this.entity.notifyNoise(this.playerPos.x, this.playerPos.z);
        }
      }
      this.landDip = THREE.MathUtils.damp(this.landDip, 0, 12, dt);

      // Auto-collect spinning gold coins when walking close
      if (!this.hiding) {
        for (const item of this.level.interactables) {
          if (item.type === 'coin' && item.activeInLevel !== false && !item.used) {
            const dist = Math.hypot(item.position.x - this.playerPos.x, item.position.z - this.playerPos.z);
            if (dist < 1.55) {
              this.handReachTimer = 0.24;
              this.collectCoin(item);
            }
          }
        }
      }

      this.updateCameraTransform(dt);

      // Update AI monster with active mode + level scaling & gasp detection
      this.camera.getWorldDirection(_forward);
      const res = this.entity.update(
        dt,
        this.totalTime,
        this.level,
        this.playerPos.x,
        this.playerPos.z,
        _forward.x,
        _forward.z,
        this.hiding,
        this.flashlightOn,
        this.crouching,
        this.fusesCollected,
        cfg.entitySpeedScale * lvCfg.speedBonus,
        cfg.entityVisionScale * lvCfg.visionBonus,
        cfg.canKill,
        gaspAlertThisFrame
      );
      this.lastEntityDist = res.distance;
      this.dangerAngle = res.dangerAngle;
      const hiddenBonusPanic = this.hiding && !this.holdingBreath && res.distance < 6.0 ? 0.22 : 0;
      this.panic = THREE.MathUtils.damp(this.panic, Math.min(1, res.panic + hiddenBonusPanic), 4.5, dt);

      if (res.stepTriggered) {
        this.audio.playEntityStep(res.distance, res.pan);
      }
      if (res.spottedJustNow) {
        this.audio.playSpottedSting();
        if (!cfg.canKill) {
          this.showToast('It noticed you — keep moving or hide!', 2.4);
        }
      }

      if (res.caught) {
        this.phase = 'jumpscare';
        this.jumpscareTimer = 1.45;
        this.jumpscareFlash = 1.0;
        this.flashlightOn = true;
        if (document.pointerLockElement) document.exitPointerLock?.();
        this.audio.playJumpscare();
        this.emitHud();
      }

      this.updateLightsAndFlashlight(dt);
    } else if (this.phase === 'jumpscare') {
      this.jumpscareTimer -= dt;
      this.jumpscareFlash = Math.max(0, Math.sin(this.totalTime * 54) * 0.5 + 0.5);
      this.panic = 1.0;
      this.camera.getWorldDirection(_forward);
      this.camera.position.set(
        this.playerPos.x + (Math.random() - 0.5) * 0.14,
        1.64 + (Math.random() - 0.5) * 0.14,
        this.playerPos.z + (Math.random() - 0.5) * 0.14
      );
      this.entity.poseForJumpscare(this.camera.position, _forward, this.totalTime);
      this.flashSpot.intensity = 42;
      this.flashSpot.position.copy(this.camera.position);
      _spotTargetPos.copy(this.camera.position).addScaledVector(_forward, 2);
      this.flashTarget.position.copy(_spotTargetPos);

      if (this.jumpscareTimer <= 0) {
        this.phase = 'gameover';
        this.jumpscareFlash = 0;
        this.emitHud();
      }
    }

    // Update film shader uniforms
    if (this.filmPass) {
      this.filmPass.uniforms.time.value = this.totalTime;
      this.filmPass.uniforms.panic.value = this.panic;
      this.filmPass.uniforms.flash.value = this.phase === 'jumpscare' ? this.jumpscareFlash : 0;
    }

    try {
      if (this.composer && !this.isSoftwareGl) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    } catch {
      // Automatically drop EffectComposer if a GPU shader fails at runtime
      this.composer = null;
      this.filmPass = null;
      try {
        this.renderer.render(this.scene, this.camera);
      } catch {
        // skip this frame cleanly
      }
    }

    // Throttle React HUD emissions to ~12 Hz to keep frame times crisp
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.08) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }

    this.scheduleNextFrame();
  };

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      try {
        const gl = this.renderer.getContext() as WebGL2RenderingContext;
        const sync = gl && typeof gl.fenceSync === 'function' ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
        if (gl && typeof gl.flush === 'function') gl.flush();
        if (!sync) {
          this.frameId = window.setTimeout(this.tick, 80);
          return;
        }
        const poll = () => {
          if (this.disposed) {
            try { gl.deleteSync(sync); } catch { /* ignore */ }
            return;
          }
          const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            this.frameId = window.setTimeout(poll, 5);
          } else {
            try { gl.deleteSync(sync); } catch { /* ignore */ }
            this.frameId = window.setTimeout(this.tick, 80);
          }
        };
        this.frameId = window.setTimeout(poll, 5);
      } catch {
        this.frameId = window.setTimeout(this.tick, 80);
      }
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private emitHud(): void {
    const lvCfg = getLevelConfig(this.activeRunLevel);
    const closest = this.phase === 'playing' ? this.getClosestInteractable() : null;
    const missing = this.getMissingTaskSummary();
    const { done: mainTasksDone, total: mainTasksTotal } = this.getMainTaskCounts();
    const compass = this.getNearestObjectiveCompass();
    const objective = missing
      ? `Find: ${missing}`
      : this.level.exitRig.unlocked
      ? 'Exit unlocked — run out the south double doors!'
      : 'All items found — unlock the South Exit!';

    this.onHudUpdate({
      phase: this.phase,
      mode: this.mode,
      level: this.activeRunLevel,
      levelTitle: lvCfg.title,
      goalHeadline: lvCfg.goalHeadline,
      missionBrief: lvCfg.missionBrief,
      levelsCompleted: this.levelsCompleted,
      levelStats: this.levelStats,
      mainTasksDone,
      mainTasksTotal,
      coins: this.coins,
      runCoins: this.runCoins,
      coinsCollectedInLevel: this.coinsCollectedInLevel,
      totalCoinsInLevel: this.totalCoinsInLevel,
      upgrades: this.upgrades,
      tasks: this.buildTasks(),
      fusesCollected: this.fusesCollected,
      totalFuses: this.totalFuses,
      fusesInstalled: this.fusesInstalled,
      battery: Math.round(this.battery),
      flashlightOn: this.flashlightOn,
      heldItem: this.heldItem,
      ownedItems: this.getOwnedItems(),
      stamina: Math.round(this.stamina),
      breath: Math.round(this.breath),
      holdingBreath: this.holdingBreath,
      crouching: this.crouching,
      sprinting: this.isSprintingNow,
      airborne: !this.isGrounded,
      hiding: this.hiding,
      hidingKind: this.hidingKind,
      npcTalked: this.npcTalked,
      panic: this.panic,
      entityDistance: this.lastEntityDist,
      entityState: this.entity.state,
      dangerAngle: this.dangerAngle,
      currentWing: getWingName(this.playerPos.x, this.playerPos.z),
      compassLabel: compass.label,
      compassAngle: compass.angle,
      compassDist: compass.dist,
      streakCount: this.streakCount,
      speedBonus: this.speedBonus,
      elapsedSeconds: this.elapsedSeconds,
      bestTimeSeconds: this.bestTimeSeconds,
      pointerLocked: this.pointerLocked,
      prompt: closest
        ? {
            label: this.hiding
              ? this.hidingKind === 'bed'
                ? 'Crawl out'
                : 'Leave locker'
              : closest.label,
            keyHint: 'E',
          }
        : null,
      objective,
      toast: this.toast,
      muted: this.audio.isMuted(),
      jumpscareFlash: this.jumpscareFlash,
      blackoutFlash: this.blackoutTimer > 0,
    });
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    this.keys[e.code] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.repeat) return;

    if (e.code === 'KeyF') this.toggleFlashlight();
    if (e.code === 'KeyH') this.toggleHoldPutAway();
    if (e.code === 'KeyE') this.interact();
    if (e.code === 'Space' && this.phase === 'playing' && !this.hiding) {
      this.triggerJump();
    }
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (this.phase === 'playing' || this.phase === 'paused') {
        this.togglePause();
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys[e.code] = false;
  };

  private onWindowBlur = (): void => {
    this.keys = {};
    this.joyForward = 0;
    this.joyRight = 0;
    this.joySprint = false;
    this.draggingLook = false;
    this.activeLookPointerId = null;
    this.activeLookTouchId = null;
  };

  private onTouchLookStart = (e: TouchEvent): void => {
    if (this.phase !== 'playing') return;
    if (e.target !== this.renderer.domElement) return;
    if (this.activeLookTouchId !== null) return;
    // Prefer the touch on the right half when multiple touches exist, or any canvas touch
    let chosen: Touch | null = null;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (!chosen || t.clientX >= window.innerWidth * 0.35) {
        chosen = t;
      }
    }
    if (!chosen) return;
    e.preventDefault();
    this.audio.init();
    this.activeLookTouchId = chosen.identifier;
    this.lastTouchX = chosen.clientX;
    this.lastTouchY = chosen.clientY;
  };

  private onTouchLookMove = (e: TouchEvent): void => {
    if (this.phase !== 'playing' || this.activeLookTouchId === null) return;
    for (let i = 0; i < e.touches.length; i++) {
      const t = e.touches[i];
      if (t.identifier === this.activeLookTouchId) {
        e.preventDefault();
        const dx = t.clientX - this.lastTouchX;
        const dy = t.clientY - this.lastTouchY;
        this.lastTouchX = t.clientX;
        this.lastTouchY = t.clientY;
        this.applyLookDelta(dx, dy, true);
        return;
      }
    }
  };

  private onTouchLookEnd = (e: TouchEvent): void => {
    if (this.activeLookTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === this.activeLookTouchId) {
        this.activeLookTouchId = null;
        return;
      }
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.phase !== 'playing') return;
    if (e.pointerType === 'touch') return; // handled by native multi-touch look listeners
    if (this.pointerLocked) {
      const sens = 0.0024;
      this.yaw -= e.movementX * sens;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * sens, -1.15, 1.15);
      this.lookLagX = THREE.MathUtils.clamp(e.movementX * 0.04, -1, 1);
      this.lookLagY = THREE.MathUtils.clamp(-e.movementY * 0.04, -1, 1);
    } else if (this.draggingLook && (this.activeLookPointerId === null || e.pointerId === this.activeLookPointerId)) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.applyLookDelta(dx, dy, false);
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'playing') return;
    if (e.pointerType === 'touch') return; // handled by native multi-touch look listeners
    if (e.target !== this.renderer.domElement) return;
    this.audio.init();
    this.draggingLook = true;
    this.activeLookPointerId = e.pointerId;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    if (e.pointerType === 'mouse') {
      this.requestPointerLockSafe();
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (this.activeLookPointerId === null || e.pointerId === this.activeLookPointerId) {
      this.draggingLook = false;
      this.activeLookPointerId = null;
    }
  };

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.emitHud();
  };

  private onResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
    }
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onWindowBlur);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('resize', this.onResize);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('touchstart', this.onTouchLookStart, { passive: false });
    window.addEventListener('touchmove', this.onTouchLookMove, { passive: false });
    window.addEventListener('touchend', this.onTouchLookEnd);
    window.addEventListener('touchcancel', this.onTouchLookEnd);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onWindowBlur);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('touchstart', this.onTouchLookStart);
    window.removeEventListener('touchmove', this.onTouchLookMove);
    window.removeEventListener('touchend', this.onTouchLookEnd);
    window.removeEventListener('touchcancel', this.onTouchLookEnd);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);

    this.fpGeometries.forEach((g) => g.dispose());
    this.fpMaterials.forEach((m) => m.dispose());
    this.audio.dispose();
    this.entity.dispose();
    this.level.dispose();
    this.mats.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }
}
