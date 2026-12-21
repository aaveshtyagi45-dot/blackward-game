export type GamePhase =
  | 'title'
  | 'playing'
  | 'paused'
  | 'jumpscare'
  | 'gameover'
  | 'escaped';

export type GameMode = 'normal' | 'nightmare' | 'blackout' | 'explore';

export interface ModeConfig {
  id: GameMode;
  label: string;
  tagline: string;
  fogColor: number;
  fogDensity: number;
  hemiIntensity: number;
  fixtureScale: number;
  batteryDrainRate: number;
  entitySpeedScale: number;
  entityVisionScale: number;
  canKill: boolean;
  scareIntervalMin: number;
  scareIntervalMax: number;
  accentHex: string;
}

export const MODE_CONFIGS: Record<GameMode, ModeConfig> = {
  normal: {
    id: 'normal',
    label: 'Normal',
    tagline: 'Balanced survival horror with flickering ward lights.',
    fogColor: 0x0b1016,
    fogDensity: 0.044,
    hemiIntensity: 0.92,
    fixtureScale: 1.0,
    batteryDrainRate: 0.55,
    entitySpeedScale: 1.0,
    entityVisionScale: 1.0,
    canKill: true,
    scareIntervalMin: 22,
    scareIntervalMax: 42,
    accentHex: '#b82924',
  },
  nightmare: {
    id: 'nightmare',
    label: 'Nightmare',
    tagline: 'Blood fog, relentless speed, dying battery, brutal scares.',
    fogColor: 0x160708,
    fogDensity: 0.058,
    hemiIntensity: 0.62,
    fixtureScale: 0.65,
    batteryDrainRate: 0.95,
    entitySpeedScale: 1.24,
    entityVisionScale: 1.25,
    canKill: true,
    scareIntervalMin: 12,
    scareIntervalMax: 24,
    accentHex: '#e02820',
  },
  blackout: {
    id: 'blackout',
    label: 'Blackout',
    tagline: 'All corridor lights are dead. Only your flashlight remains.',
    fogColor: 0x040608,
    fogDensity: 0.052,
    hemiIntensity: 0.28,
    fixtureScale: 0.0,
    batteryDrainRate: 0.42,
    entitySpeedScale: 1.08,
    entityVisionScale: 1.05,
    canKill: true,
    scareIntervalMin: 15,
    scareIntervalMax: 28,
    accentHex: '#d98a2b',
  },
  explore: {
    id: 'explore',
    label: 'Ghost Tour',
    tagline: 'Chilling sights & jumpscares without dying — explore freely.',
    fogColor: 0x0c1418,
    fogDensity: 0.036,
    hemiIntensity: 1.15,
    fixtureScale: 1.15,
    batteryDrainRate: 0.0,
    entitySpeedScale: 0.78,
    entityVisionScale: 0.7,
    canKill: false,
    scareIntervalMin: 18,
    scareIntervalMax: 34,
    accentHex: '#3f8a6e',
  },
};

export interface InteractPrompt {
  label: string;
  keyHint: string;
}

export interface TaskItem {
  id: string;
  label: string;
  hint?: string;
  current: number;
  target: number;
  done: boolean;
  optional?: boolean;
}

export interface LevelProgressRecord {
  done: number;
  total: number;
  cleared: boolean;
}

export type LevelStatsMap = Record<number, LevelProgressRecord>;

export type UpgradeKey = 'battery' | 'breath' | 'speed' | 'beam';

export interface UpgradeState {
  battery: number; // 0..3
  breath: number; // 0..3
  speed: number; // 0..3
  beam: number; // 0..3
}

export interface UpgradeMeta {
  key: UpgradeKey;
  label: string;
  description: string;
  costs: [number, number, number];
}

export const UPGRADE_META: UpgradeMeta[] = [
  {
    key: 'battery',
    label: 'Long Battery',
    description: 'Flashlight drains much slower.',
    costs: [30, 55, 90],
  },
  {
    key: 'breath',
    label: 'Steady Lungs',
    description: 'Hold breath longer while hiding.',
    costs: [30, 55, 90],
  },
  {
    key: 'speed',
    label: 'Fast Sneakers',
    description: 'Faster walk, sprint & stamina.',
    costs: [35, 65, 100],
  },
  {
    key: 'beam',
    label: 'Bright LED Beam',
    description: 'Wider, stronger torch light.',
    costs: [40, 70, 110],
  },
];

export interface LevelConfig {
  level: number;
  title: string;
  goalHeadline: string;
  missionBrief: string;
  fusesRequired: number;
  requirePhoto: boolean;
  requireDossier: boolean;
  requireKey: boolean;
  requireKeycard: boolean;
  requireTape: boolean;
  speedBonus: number;
  visionBonus: number;
  rewardCoins: number;
}

export function getLevelConfig(level: number): LevelConfig {
  const lv = Math.max(1, Math.floor(level));
  if (lv === 1) {
    return {
      level: 1,
      title: 'The Break-In',
      goalHeadline: "Find Maya's Photo, File & House Key",
      missionBrief:
        "You broke into Wing 13 looking for your sister Maya — recover her photo, patient file, the brass key & 2 fuses. Nurse Elena is trapped nearby.",
      fusesRequired: 2,
      requirePhoto: true,
      requireDossier: true,
      requireKey: true,
      requireKeycard: false,
      requireTape: false,
      speedBonus: 1.0,
      visionBonus: 1.0,
      rewardCoins: 25,
    };
  }
  if (lv === 2) {
    return {
      level: 2,
      title: 'Sealed Archive',
      goalHeadline: 'Unlock Morgue & Gather Proof',
      missionBrief:
        "Find Maya's file, the brass key, morgue keycard & 3 fuses before The Orderly traps you.",
      fusesRequired: 3,
      requirePhoto: true,
      requireDossier: true,
      requireKey: true,
      requireKeycard: true,
      requireTape: false,
      speedBonus: 1.08,
      visionBonus: 1.08,
      rewardCoins: 35,
    };
  }
  if (lv === 3) {
    return {
      level: 3,
      title: 'The Truth Tape',
      goalHeadline: 'Steal Every Piece of Evidence',
      missionBrief:
        "Collect Maya's photo, file, brass key, keycard, evidence tape & all 4 fuses to expose Wing 13.",
      fusesRequired: 4,
      requirePhoto: true,
      requireDossier: true,
      requireKey: true,
      requireKeycard: true,
      requireTape: true,
      speedBonus: 1.15,
      visionBonus: 1.15,
      rewardCoins: 45,
    };
  }
  return {
    level: lv,
    title: 'Deep Lockdown',
    goalHeadline: `Escape Level ${lv} With All Proof`,
    missionBrief: `Level ${lv} lockdown — recover all evidence & 4 fuses while The Orderly hunts harder.`,
    fusesRequired: 4,
    requirePhoto: true,
    requireDossier: true,
    requireKey: true,
    requireKeycard: true,
    requireTape: true,
    speedBonus: Math.min(1.5, 1.15 + (lv - 3) * 0.06),
    visionBonus: Math.min(1.4, 1.15 + (lv - 3) * 0.05),
    rewardCoins: 45 + (lv - 3) * 10,
  };
}

export type HeldItemId = 'empty' | 'flashlight' | 'photo' | 'dossier' | 'key' | 'keycard' | 'tape';

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  level: number;
  levelTitle: string;
  goalHeadline: string;
  missionBrief: string;
  levelsCompleted: number;
  levelStats: LevelStatsMap;
  mainTasksDone: number;
  mainTasksTotal: number;
  coins: number;
  runCoins: number;
  coinsCollectedInLevel: number;
  totalCoinsInLevel: number;
  upgrades: UpgradeState;
  tasks: TaskItem[];
  fusesCollected: number;
  totalFuses: number;
  fusesInstalled: number;
  battery: number; // 0..100
  flashlightOn: boolean;
  heldItem: HeldItemId;
  ownedItems: HeldItemId[];
  stamina: number; // 0..100
  breath: number; // 0..100
  holdingBreath: boolean;
  crouching: boolean;
  sprinting: boolean;
  airborne: boolean;
  hiding: boolean;
  hidingKind: 'locker' | 'bed' | null;
  npcTalked: boolean;
  panic: number; // 0..1
  entityDistance: number;
  entityState: string;
  dangerAngle: number | null; // radians relative to camera forward (0 = ahead, PI/2 = right, -PI/2 = left)
  currentWing: string;
  compassLabel: string | null;
  compassAngle: number | null; // radians relative to camera forward
  compassDist: number | null;
  streakCount: number;
  speedBonus: number;
  elapsedSeconds: number;
  bestTimeSeconds: number | null;
  pointerLocked: boolean;
  prompt: InteractPrompt | null;
  objective: string;
  toast: string | null;
  muted: boolean;
  jumpscareFlash: number; // 0..1
  blackoutFlash: boolean;
}

export interface RectCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  id?: string;
}

export interface Interactable {
  id: string;
  type:
    | 'fuse'
    | 'battery'
    | 'locker'
    | 'bed'
    | 'exit'
    | 'dossier'
    | 'key'
    | 'keycard'
    | 'tape'
    | 'photo'
    | 'medkit'
    | 'npc'
    | 'coin';
  position: { x: number; y: number; z: number };
  radius: number;
  label: string;
  used: boolean;
  activeInLevel?: boolean;
  mesh?: import('three').Object3D;
  // For lockers & under-bed hiding spots
  insidePos?: { x: number; z: number };
  exitPos?: { x: number; z: number };
  facingYaw?: number;
}

export interface LightFixture {
  light: import('three').PointLight | null;
  tubeMat: import('three').MeshStandardMaterial;
  baseIntensity: number;
  flickerPhase: number;
  flickerMode: 'steady' | 'buzz' | 'dying' | 'emergency';
  position: { x: number; y: number; z: number };
}
