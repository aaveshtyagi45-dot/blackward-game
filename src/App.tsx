/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Component, ErrorInfo, ReactNode, useEffect, useRef, useState } from 'react';
import {
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ChevronUp,
  Coins,
  Flashlight,
  Gamepad2,
  Hand,
  Navigation,
  Pause,
  Play,
  RotateCcw,
  ShoppingBag,
  Trophy,
  Volume2,
  VolumeX,
  Wind,
  X,
} from 'lucide-react';
import { HorrorGameEngine } from './game/engine';
import {
  GameMode,
  getLevelConfig,
  HudSnapshot,
  MODE_CONFIGS,
  UPGRADE_META,
  UpgradeKey,
} from './game/types';

const MODE_ORDER: GameMode[] = ['normal', 'nightmare', 'blackout', 'explore'];

class GameErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || 'Unexpected error while loading the game.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('BLACKWARD error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center bg-[#090b0d] p-8 text-center text-[#e8e4dc]">
          <h2 className="font-display text-3xl font-bold tracking-[0.16em] text-[#e04038]">
            BLACKWARD
          </h2>
          <p className="mt-4 max-w-md text-sm text-[#bab5ab]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 flex items-center gap-2 bg-[#b82924] px-6 py-3 text-sm font-semibold text-white hover:bg-[#cf342e]"
          >
            <RotateCcw className="h-4 w-4" />
            Reload Game
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function formatTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

interface JoystickProps {
  onMove: (forward: number, right: number, sprinting: boolean) => void;
  disabled?: boolean;
}

/**
 * Single round 360° Walk+Run joystick with DUAL native Touch + Pointer tracking
 * AND direct holdable FWD / BACK / LEFT / RIGHT pads so movement NEVER locks forward!
 */
function VirtualJoystick({ onMove, disabled = false }: JoystickProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const touchIdRef = useRef<number | null>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  const [knob, setKnob] = useState<{
    x: number;
    y: number;
    run: boolean;
    active: boolean;
    dirLabel: string;
  }>({
    x: 0,
    y: 0,
    run: false,
    active: false,
    dirLabel: 'WALK',
  });

  const maxRadius = 46;
  const runThreshold = 0.68;

  const computeDirLabel = (dx: number, dy: number, norm: number, run: boolean): string => {
    if (norm < 0.14) return 'WALK';
    const prefix = run ? 'RUN ' : '';
    if (Math.abs(dy) >= Math.abs(dx)) {
      return dy < 0 ? `${prefix}FWD` : `${prefix}BACK`;
    }
    return dx < 0 ? `${prefix}LEFT` : `${prefix}RIGHT`;
  };

  const applyVector = (fwd: number, right: number, run: boolean) => {
    const dx = right * maxRadius;
    const dy = -fwd * maxRadius;
    const norm = Math.min(1, Math.hypot(fwd, right));
    const dirLabel = computeDirLabel(dx, dy, norm, run);
    setKnob({ x: dx, y: dy, run, active: norm >= 0.1, dirLabel });
    if (norm < 0.1) {
      onMoveRef.current(0, 0, false);
    } else {
      onMoveRef.current(fwd, right, run);
    }
  };

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const rawX = clientX - cx;
    const rawY = clientY - cy;
    const dist = Math.hypot(rawX, rawY);
    const clampedDist = Math.min(maxRadius, dist);
    const angle = Math.atan2(rawY, rawX);
    const dx = Math.cos(angle) * clampedDist;
    const dy = Math.sin(angle) * clampedDist;
    const norm = clampedDist / maxRadius;
    const run = norm >= runThreshold;
    const dirLabel = computeDirLabel(dx, dy, norm, run);

    setKnob({ x: dx, y: dy, run, active: norm >= 0.1, dirLabel });
    if (norm < 0.1) {
      onMoveRef.current(0, 0, false);
    } else {
      onMoveRef.current(-dy / maxRadius, dx / maxRadius, run);
    }
  };

  const resetStick = () => {
    pointerIdRef.current = null;
    touchIdRef.current = null;
    setKnob({ x: 0, y: 0, run: false, active: false, dirLabel: 'WALK' });
    onMoveRef.current(0, 0, false);
  };

  useEffect(() => {
    const el = baseRef.current;
    if (!el) return;

    // Native touch listeners with passive:false guarantee multi-touch mobile accuracy
    const onTouchStart = (e: TouchEvent) => {
      if (disabled) return;
      if (touchIdRef.current !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      touchIdRef.current = t.identifier;
      updateFromClient(t.clientX, t.clientY);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (touchIdRef.current === null) return;
      for (let i = 0; i < e.touches.length; i++) {
        const t = e.touches[i];
        if (t.identifier === touchIdRef.current) {
          e.preventDefault();
          e.stopPropagation();
          updateFromClient(t.clientX, t.clientY);
          return;
        }
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (touchIdRef.current === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === touchIdRef.current) {
          e.preventDefault();
          e.stopPropagation();
          resetStick();
          return;
        }
      }
    };

    const handleWinPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return; // handled by native touch listeners above
      if (pointerIdRef.current === null || e.pointerId !== pointerIdRef.current) return;
      updateFromClient(e.clientX, e.clientY);
    };
    const handleWinPointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (pointerIdRef.current === null || e.pointerId !== pointerIdRef.current) return;
      resetStick();
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: false });
    window.addEventListener('touchcancel', onTouchEnd, { passive: false });
    window.addEventListener('pointermove', handleWinPointerMove, { passive: true });
    window.addEventListener('pointerup', handleWinPointerUp);
    window.addEventListener('pointercancel', handleWinPointerUp);
    window.addEventListener('blur', resetStick);
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('pointermove', handleWinPointerMove);
      window.removeEventListener('pointerup', handleWinPointerUp);
      window.removeEventListener('pointercancel', handleWinPointerUp);
      window.removeEventListener('blur', resetStick);
      onMoveRef.current(0, 0, false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  useEffect(() => {
    if (disabled) resetStick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const holdDir = (fwd: number, right: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (disabled) return;
      e.stopPropagation();
      e.preventDefault();
      applyVector(fwd, right, false);
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.stopPropagation();
      resetStick();
    },
    onPointerCancel: () => resetStick(),
    onPointerLeave: () => {
      if (pointerIdRef.current === null && touchIdRef.current === null) resetStick();
    },
  });

  return (
    <div className="pointer-events-auto mb-1 ml-1 flex flex-col items-center gap-1.5 select-none touch-none">
      <div
        ref={baseRef}
        role="application"
        aria-label="Move and run joystick"
        onPointerDown={(e) => {
          if (disabled || e.pointerType === 'touch') return;
          e.stopPropagation();
          e.preventDefault();
          pointerIdRef.current = e.pointerId;
          updateFromClient(e.clientX, e.clientY);
        }}
        className={`relative flex h-36 w-36 items-center justify-center rounded-full border-2 touch-none transition-colors ${
          knob.run
            ? 'border-[#e04038] bg-[#2a0a09]/70'
            : knob.active
            ? 'border-white/55 bg-black/65'
            : 'border-white/30 bg-black/52'
        } ${disabled ? 'opacity-35' : ''}`}
      >
        {/* Inner walk threshold ring */}
        <div
          aria-hidden="true"
          className={`pointer-events-none h-[64%] w-[64%] rounded-full border border-dashed ${
            knob.run ? 'border-[#ff7b6b]/55' : 'border-white/20'
          }`}
        />

        {/* Directly pressable & holdable 4-way pads integrated into the single round stick */}
        <button
          type="button"
          aria-label="Move Forward"
          {...holdDir(1, 0)}
          className="absolute top-0.5 flex h-8 w-12 items-center justify-center text-[11px] font-bold text-white/75 active:text-[#ffbe6b] touch-none"
        >
          ▲
        </button>
        <button
          type="button"
          aria-label="Move Back"
          {...holdDir(-1, 0)}
          className="absolute bottom-0.5 flex h-8 w-12 items-center justify-center text-[11px] font-bold text-white/75 active:text-[#ffbe6b] touch-none"
        >
          ▼
        </button>
        <button
          type="button"
          aria-label="Move Left"
          {...holdDir(0, -1)}
          className="absolute left-0.5 flex h-12 w-8 items-center justify-center text-[11px] font-bold text-white/75 active:text-[#ffbe6b] touch-none"
        >
          ◀
        </button>
        <button
          type="button"
          aria-label="Move Right"
          {...holdDir(0, 1)}
          className="absolute right-0.5 flex h-12 w-8 items-center justify-center text-[11px] font-bold text-white/75 active:text-[#ffbe6b] touch-none"
        >
          ▶
        </button>

        {/* Thumb knob */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute flex h-12 w-12 items-center justify-center rounded-full border transition-colors ${
            knob.run
              ? 'border-[#ffb1a6] bg-[#c9342c]/90'
              : knob.active
              ? 'border-white/85 bg-[#e8e4dc]/42'
              : 'border-white/50 bg-white/22'
          }`}
          style={{
            transform: `translate(${knob.x}px, ${knob.y}px)`,
          }}
        >
          <span className="h-2 w-2 rounded-full bg-white/85" />
        </div>
      </div>
      <span
        className={`text-[10px] font-semibold tracking-[0.14em] ${
          knob.run ? 'text-[#ff897a]' : knob.active ? 'text-[#ffbe6b]' : 'text-[#a6a29a]'
        }`}
      >
        {knob.active ? knob.dirLabel : 'Move: Drag or Tap ▲▼◀▶'}
      </span>
    </div>
  );
}

const DEFAULT_LV1 = getLevelConfig(1);

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  mode: 'normal',
  level: 1,
  levelTitle: DEFAULT_LV1.title,
  goalHeadline: DEFAULT_LV1.goalHeadline,
  missionBrief: DEFAULT_LV1.missionBrief,
  levelsCompleted: 0,
  levelStats: {},
  mainTasksDone: 0,
  mainTasksTotal: 5,
  coins: 0,
  runCoins: 0,
  coinsCollectedInLevel: 0,
  totalCoinsInLevel: 10,
  upgrades: { battery: 0, breath: 0, speed: 0, beam: 0 },
  tasks: [],
  fusesCollected: 0,
  totalFuses: DEFAULT_LV1.fusesRequired,
  fusesInstalled: 0,
  battery: 100,
  flashlightOn: true,
  heldItem: 'flashlight',
  ownedItems: ['flashlight'],
  stamina: 100,
  breath: 100,
  holdingBreath: false,
  crouching: false,
  sprinting: false,
  airborne: false,
  hiding: false,
  hidingKind: null,
  npcTalked: false,
  panic: 0,
  entityDistance: 20,
  entityState: 'PATROL',
  dangerAngle: null,
  currentWing: 'South Lobby',
  compassLabel: null,
  compassAngle: null,
  compassDist: null,
  streakCount: 0,
  speedBonus: 0,
  elapsedSeconds: 0,
  bestTimeSeconds: null,
  pointerLocked: false,
  prompt: null,
  objective: 'Find: Patient File, 2 fuses',
  toast: null,
  muted: false,
  jumpscareFlash: 0,
  blackoutFlash: false,
};

function BlackwardGame() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<HorrorGameEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [glError, setGlError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [shopOpen, setShopOpen] = useState(false);
  const [tasksExpanded, setTasksExpanded] = useState(true);
  const [showTouchPad, setShowTouchPad] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 1024;
  });

  const holdKey = (code: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      e.preventDefault();
      engineRef.current?.setVirtualKey(code, true);
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.stopPropagation();
      engineRef.current?.setVirtualKey(code, false);
    },
    onPointerLeave: () => engineRef.current?.setVirtualKey(code, false),
    onPointerCancel: () => engineRef.current?.setVirtualKey(code, false),
  });

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    setGlError(null);

    try {
      const engine = new HorrorGameEngine(el, (snap) => {
        setHud(snap);
      });
      engineRef.current = engine;
    } catch (err) {
      setGlError(err instanceof Error ? err.message : 'Unable to start 3D WebGL renderer.');
    }

    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [attempt]);

  const handleBuyUpgrade = (key: UpgradeKey) => {
    engineRef.current?.buyUpgrade(key);
  };

  const panicOpacity = Math.min(0.85, Math.max(0, hud.panic * 0.72));
  const activeMode = MODE_CONFIGS[hud.mode];
  const dangerStrength =
    hud.dangerAngle !== null ? Math.min(0.85, Math.max(0, (hud.panic - 0.14) * 1.1)) : 0;
  const dangerSin = hud.dangerAngle !== null ? Math.sin(hud.dangerAngle) : 0;
  const dangerCos = hud.dangerAngle !== null ? Math.cos(hud.dangerAngle) : 0;

  // Level progress summary shown right in the top corner (Level 1, 2, 3 & current if higher)
  const trackedLevels = hud.level > 3 ? [1, 2, 3, hud.level] : [1, 2, 3];
  const getLevelBadge = (lvNum: number) => {
    const cfg = getLevelConfig(lvNum);
    const defaultTotal =
      (cfg.requirePhoto ? 1 : 0) +
      (cfg.requireDossier ? 1 : 0) +
      (cfg.requireKey ? 1 : 0) +
      (cfg.requireKeycard ? 1 : 0) +
      (cfg.requireTape ? 1 : 0) +
      cfg.fusesRequired +
      1;
    const saved = hud.levelStats[lvNum];
    const total = saved?.total || defaultTotal;
    const isCurrent = hud.phase === 'playing' && hud.level === lvNum;
    const done = saved?.cleared
      ? total
      : Math.max(saved?.done ?? 0, isCurrent ? hud.mainTasksDone : 0);
    return { lvNum, done, total, cleared: Boolean(saved?.cleared) };
  };

  return (
    <div
      className="relative h-screen w-screen overflow-hidden text-[#e8e4dc]"
      style={{
        background:
          'radial-gradient(ellipse at 50% 42%, #1a2229 0%, #090c10 55%, #040506 100%)',
      }}
    >
      {/* Dedicated empty WebGL canvas mount — sibling to all React HUD overlays */}
      <div
        ref={mountRef}
        className={`absolute inset-0 h-full w-full ${hud.phase === 'jumpscare' ? 'animate-horror-shake' : ''}`}
      />

      {glError && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-[#090b0d]/95 p-8 text-center">
          <h2 className="font-display text-2xl tracking-wider text-[#e04038]">3D View Unavailable</h2>
          <p className="mt-3 max-w-md text-sm text-[#bab5ab]">{glError}</p>
          <p className="mt-2 max-w-md text-xs text-[#8f8a82]">
            Please enable Hardware Acceleration / WebGL in your browser or try Chrome on desktop.
          </p>
          <button
            type="button"
            onClick={() => setAttempt((a) => a + 1)}
            className="mt-6 flex items-center gap-2 bg-[#b82924] px-6 py-3 text-sm font-semibold text-white hover:bg-[#cf342e]"
          >
            <RotateCcw className="h-4 w-4" />
            Retry
          </button>
        </div>
      )}

      {/* Software-friendly panic / heartbeat crimson vignette overlay (no backdrop-blur) */}
      {hud.phase === 'playing' && panicOpacity > 0.05 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            opacity: panicOpacity,
            background:
              'radial-gradient(circle at center, transparent 42%, rgba(92, 6, 8, 0.72) 100%)',
          }}
        />
      )}

      {/* Directional danger edge cues pointing toward The Orderly when close */}
      {hud.phase === 'playing' && dangerStrength > 0.05 && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10">
          {dangerSin > 0.2 && (
            <div
              className="absolute inset-y-0 right-0 w-24"
              style={{
                opacity: dangerStrength * dangerSin,
                background: 'linear-gradient(270deg, rgba(190, 26, 22, 0.58) 0%, transparent 100%)',
              }}
            />
          )}
          {dangerSin < -0.2 && (
            <div
              className="absolute inset-y-0 left-0 w-24"
              style={{
                opacity: dangerStrength * -dangerSin,
                background: 'linear-gradient(90deg, rgba(190, 26, 22, 0.58) 0%, transparent 100%)',
              }}
            />
          )}
          {dangerCos > 0.3 && (
            <div
              className="absolute inset-x-0 top-0 h-20"
              style={{
                opacity: dangerStrength * dangerCos * 0.75,
                background: 'linear-gradient(180deg, rgba(205, 56, 28, 0.45) 0%, transparent 100%)',
              }}
            />
          )}
          {dangerCos < -0.25 && (
            <div
              className="absolute inset-x-0 bottom-0 h-20"
              style={{
                opacity: dangerStrength * -dangerCos * 0.9,
                background: 'linear-gradient(0deg, rgba(180, 18, 18, 0.56) 0%, transparent 100%)',
              }}
            />
          )}
        </div>
      )}

      {/* Hiding overlays — metal locker vent slats OR under-bed frame mask */}
      {hud.phase === 'playing' && hud.hiding && (
        <div
          aria-hidden="true"
          className={`${hud.hidingKind === 'bed' ? 'under-bed-mask' : 'locker-slats'} pointer-events-none absolute inset-0 z-10`}
        />
      )}

      {/* Subtle darkening pulse during sudden power-surge blackout */}
      {hud.phase === 'playing' && hud.blackoutFlash && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-black/28"
        />
      )}

      {/* ================= TITLE SCREEN ================= */}
      {hud.phase === 'title' && (
        <div
          className="absolute inset-0 z-20 flex flex-col justify-between p-6 md:p-12"
          style={{
            background:
              'linear-gradient(180deg, rgba(4,5,6,0.52) 0%, rgba(4,5,6,0.08) 44%, rgba(4,5,6,0.78) 100%)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2.5 text-xs tracking-[0.2em] text-[#c7c2b8]">
                <span>Wing 13 · Level {hud.level}</span>
                <span aria-hidden="true" className="text-[#6f6b64]">·</span>
                <span className="inline-flex items-center gap-1.5 tracking-[0.14em] text-[#b4afa5]">
                  <Trophy className="h-3.5 w-3.5 text-[#d9a84a]" />
                  Cleared {hud.levelsCompleted}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {trackedLevels.map((lvNum) => {
                  const b = getLevelBadge(lvNum);
                  return (
                    <button
                      key={lvNum}
                      type="button"
                      onClick={() => engineRef.current?.startGame(lvNum)}
                      title={`Start Level ${lvNum}`}
                      className={`font-mono-num border px-2 py-0.5 transition-colors cursor-pointer ${
                        b.cleared
                          ? 'border-[#6bc29f]/55 bg-[#123022]/80 text-[#9ce5bf] hover:border-[#9ce5bf]'
                          : lvNum === hud.level
                          ? 'border-[#ffbe6b]/55 bg-black/60 text-[#ffbe6b] hover:border-[#ffd77a]'
                          : 'border-white/15 bg-black/45 text-[#9c978e] hover:border-white/45 hover:text-white'
                      }`}
                    >
                      L{b.lvNum}: {b.done}/{b.total}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShopOpen(true)}
                className="flex h-10 items-center gap-2 border border-[#d9a84a]/45 bg-black/55 px-3.5 text-xs font-medium text-[#ffd77a] transition-colors hover:border-[#ffd77a] hover:bg-black/80 cursor-pointer"
              >
                <Coins className="h-4 w-4" />
                <span className="font-mono-num">{hud.coins}</span>
                <ShoppingBag className="ml-1 h-3.5 w-3.5" />
                <span className="hidden sm:inline">Shop</span>
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                className="flex h-10 w-10 items-center justify-center border border-white/15 bg-black/50 text-[#e8e4dc] transition-colors hover:border-white/40 hover:bg-black/75 cursor-pointer"
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
              >
                {hud.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="max-w-xl">
            <h1 className="font-display text-[clamp(2.8rem,7vw,5.4rem)] font-bold leading-none tracking-[0.14em] text-[#f2efe8]">
              BLACKWARD
            </h1>
            <p className="mt-3 max-w-lg text-sm leading-relaxed text-[#d7d3cb]">
              <span className="font-semibold text-[#ffbe6b]">Level {hud.level} — {hud.levelTitle}:</span>{' '}
              {hud.missionBrief}
            </p>

            {/* Live atmosphere / difficulty mode selector */}
            <div className="mt-5">
              <div className="inline-flex flex-wrap border border-white/15 bg-black/55">
                {MODE_ORDER.map((modeKey) => {
                  const m = MODE_CONFIGS[modeKey];
                  const selected = hud.mode === modeKey;
                  return (
                    <button
                      key={modeKey}
                      type="button"
                      onClick={() => engineRef.current?.setMode(modeKey)}
                      className={`px-4 py-2 text-xs font-medium tracking-[0.12em] transition-colors cursor-pointer whitespace-nowrap border-r border-white/10 last:border-r-0 ${
                        selected ? 'text-white' : 'text-[#a6a29a] hover:text-[#e8e4dc] hover:bg-white/5'
                      }`}
                      style={selected ? { backgroundColor: m.accentHex } : undefined}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-xs text-[#c7c2b8]">{activeMode.tagline}</p>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => engineRef.current?.startGame()}
                className="flex items-center gap-3 px-9 py-4 text-sm font-semibold tracking-[0.16em] text-[#f7f4ef] transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer"
                style={{ backgroundColor: activeMode.accentHex }}
              >
                <Play className="h-4 w-4 fill-current" />
                Play Level {hud.level}
              </button>
              <button
                type="button"
                onClick={() => setShopOpen(true)}
                className="flex items-center gap-2 border border-white/25 bg-black/55 px-5 py-4 text-xs font-semibold tracking-[0.14em] text-[#ffd77a] transition-colors hover:border-[#ffd77a]/70 cursor-pointer"
              >
                <ShoppingBag className="h-4 w-4" />
                Gear Shop
              </button>
              {(hud.level > 1 || hud.levelsCompleted > 0 || hud.coins > 0) && (
                <button
                  type="button"
                  onClick={() => engineRef.current?.resetAllProgress()}
                  className="flex items-center gap-2 border border-white/20 bg-black/50 px-4 py-4 text-xs font-medium tracking-[0.1em] text-[#bab5ab] transition-colors hover:border-white/45 hover:text-white cursor-pointer"
                  title="Restart everything from Level 1"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Start L1 Fresh
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#9c978e]">
            <span>360° Stick / WASD</span>
            <span aria-hidden="true">·</span>
            <span>Space / Jump Sign</span>
            <span aria-hidden="true">·</span>
            <span>Drag Look</span>
            <span aria-hidden="true">·</span>
            <span>E Hide / Talk / Take</span>
            <span aria-hidden="true">·</span>
            <span>F Flashlight</span>
          </div>
        </div>
      )}

      {/* ================= ACTIVE GAMEPLAY HUD ================= */}
      {hud.phase === 'playing' && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-4 pb-5 touch-none sm:p-6">
          {/* Top bar */}
          <div className="flex items-start justify-between gap-3">
            {/* Left: Top-corner Level 1/2/3 Progress + Goal + Task Checklist */}
            <div className="pointer-events-auto w-[248px] border border-white/18 bg-black/68 p-2.5 sm:w-[278px]">
              {/* Per-level tasks completed strip right in the top corner */}
              <div className="flex items-center gap-1.5 border-b border-white/10 pb-1.5">
                {trackedLevels.map((lvNum) => {
                  const b = getLevelBadge(lvNum);
                  return (
                    <span
                      key={lvNum}
                      className={`font-mono-num flex-1 border py-0.5 text-center text-[10px] ${
                        b.cleared
                          ? 'border-[#6bc29f]/55 bg-[#123022]/85 text-[#9ce5bf]'
                          : lvNum === hud.level
                          ? 'border-[#ffbe6b]/65 bg-[#291b09]/75 text-[#ffd285]'
                          : 'border-white/12 bg-black/45 text-[#8f8a82]'
                      }`}
                    >
                      L{b.lvNum} {b.done}/{b.total}
                    </span>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setTasksExpanded((v) => !v)}
                className="mt-1.5 flex w-full items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold tracking-[0.16em] text-[#ffbe6b]">
                      L{hud.level} · {hud.mainTasksDone}/{hud.mainTasksTotal} Done
                    </span>
                    <span className="text-[10px] text-[#6f6b64]" aria-hidden="true">·</span>
                    <span className="truncate text-[10px] text-[#b4afa5]">{hud.currentWing}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] font-medium text-[#e8e4dc]">
                    {hud.blackoutFlash ? 'Power surge — torch only!' : `Goal: ${hud.goalHeadline}`}
                  </p>
                </div>
                {tasksExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[#a6a29a]" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#a6a29a]" />
                )}
              </button>

              {tasksExpanded && (
                <ul className="mt-2 space-y-1.5 border-t border-white/10 pt-2">
                  {hud.tasks.map((task) => (
                    <li
                      key={task.id}
                      className={`flex items-center justify-between gap-2 text-[11px] ${
                        task.done
                          ? 'text-[#6bc29f] line-through'
                          : task.optional
                          ? 'text-[#a6a29a]'
                          : 'text-[#f2efe8]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center border ${
                            task.done
                              ? 'border-[#6bc29f] bg-[#1f4d36] text-[#d8f8ea]'
                              : 'border-white/30 bg-black/40'
                          }`}
                        >
                          {task.done && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <span className="truncate">{task.label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 text-[10px]">
                        {task.hint && !task.done && (
                          <span className="hidden text-[#8f8a82] sm:inline">{task.hint}</span>
                        )}
                        <span className="font-mono-num text-[#c7c2b8]">
                          {task.current}/{task.target}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Center: Live Objective Compass & Threat Alert */}
            {hud.compassLabel && hud.compassAngle !== null && (
              <div
                className={`hidden md:flex items-center gap-2 border px-3 py-1.5 text-xs ${
                  hud.entityDistance < 7.5
                    ? 'border-[#e04038]/80 bg-[#2b0908]/80 text-[#ff9f96]'
                    : hud.compassLabel === 'ESCAPE EXIT'
                    ? 'border-[#6bc29f]/70 bg-[#123022]/80 text-[#9ce5bf]'
                    : 'border-white/18 bg-black/65 text-[#f2efe8]'
                }`}
              >
                <Navigation
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ transform: `rotate(${(hud.compassAngle * 180) / Math.PI}deg)` }}
                />
                <span className="font-medium tracking-wide whitespace-nowrap">
                  {hud.entityDistance < 7.5 ? 'RUN! IT IS CLOSE' : hud.compassLabel}
                </span>
                <span className="font-mono-num text-[11px] text-[#c7c2b8]">
                  {hud.compassDist}m
                </span>
              </div>
            )}

            {/* Right: Coins + Streak + Timer + Utility icons */}
            <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2">
              <div className="flex h-10 items-center gap-1.5 border border-[#d9a84a]/35 bg-black/60 px-2.5 text-xs text-[#ffd77a]">
                <Coins className="h-3.5 w-3.5" />
                <span className="font-mono-num">{hud.coins}</span>
                {hud.streakCount > 1 && (
                  <span className="ml-0.5 text-[10px] font-bold text-[#ffbe6b]">
                    x{hud.streakCount}
                  </span>
                )}
              </div>
              <span className="font-mono-num hidden px-1 text-xs text-[#a6a29a] sm:inline">
                {formatTime(hud.elapsedSeconds)}
              </span>
              <button
                type="button"
                onClick={() => setShowTouchPad((v) => !v)}
                className={`flex h-10 w-10 items-center justify-center border bg-black/55 text-[#e8e4dc] transition-colors hover:border-white/40 cursor-pointer ${
                  showTouchPad ? 'border-[#c9382e]/80 text-[#ffbe6b]' : 'border-white/15'
                }`}
                aria-label="Toggle on-screen controls"
                title="Toggle on-screen controls"
              >
                <Gamepad2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                className="flex h-10 w-10 items-center justify-center border border-white/15 bg-black/55 text-[#e8e4dc] transition-colors hover:border-white/40 cursor-pointer"
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
              >
                {hud.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.togglePause()}
                className="flex h-10 w-10 items-center justify-center border border-white/15 bg-black/55 text-[#e8e4dc] transition-colors hover:border-white/40 cursor-pointer"
                aria-label="Pause game"
              >
                <Pause className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Center reticle & contextual interact prompt */}
          <div className="flex flex-col items-center justify-center gap-2">
            {hud.compassLabel && hud.compassAngle !== null && (
              <div
                className={`flex md:hidden items-center gap-1.5 border px-2.5 py-1 text-[11px] ${
                  hud.entityDistance < 7.5
                    ? 'border-[#e04038]/80 bg-[#2b0908]/80 text-[#ff9f96]'
                    : hud.compassLabel === 'ESCAPE EXIT'
                    ? 'border-[#6bc29f]/70 bg-[#123022]/80 text-[#9ce5bf]'
                    : 'border-white/18 bg-black/62 text-[#f2efe8]'
                }`}
              >
                <Navigation
                  className="h-3 w-3 shrink-0"
                  style={{ transform: `rotate(${(hud.compassAngle * 180) / Math.PI}deg)` }}
                />
                <span className="font-medium whitespace-nowrap">
                  {hud.entityDistance < 7.5 ? 'RUN!' : hud.compassLabel}
                </span>
                <span className="font-mono-num text-[10px] text-[#c7c2b8]">
                  {hud.compassDist}m
                </span>
              </div>
            )}
            {hud.toast && (
              <div className="mb-8 max-w-md px-3 text-center text-sm tracking-wide text-[#f2efe8] drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]">
                {hud.toast}
              </div>
            )}

            {!hud.hiding && (
              <div
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full transition-transform duration-150 ${
                  hud.prompt ? 'scale-150 bg-[#ffaa4c]' : 'bg-white/45'
                }`}
              />
            )}

            {hud.hiding && (
              <div className="flex flex-col items-center gap-1.5">
                <div className="flex items-center gap-2 text-[11px] tracking-[0.16em] text-[#d7d3cb]">
                  <Wind className={`h-3.5 w-3.5 ${hud.holdingBreath ? 'text-[#84d1b4]' : 'text-[#a6a29a]'}`} />
                  <span>
                    {hud.holdingBreath
                      ? 'Holding breath...'
                      : hud.hidingKind === 'bed'
                      ? 'Hidden under bed · Hold Space'
                      : 'Hidden in locker · Hold Space'}
                  </span>
                </div>
                <div className="h-1.5 w-44 bg-white/15">
                  <div
                    className={`h-full transition-all duration-100 ${
                      hud.breath < 28 ? 'bg-[#d93a32]' : hud.holdingBreath ? 'bg-[#6bc29f]' : 'bg-[#d7d3cb]'
                    }`}
                    style={{ width: `${hud.breath}%` }}
                  />
                </div>
              </div>
            )}

            {hud.prompt && (
              <button
                type="button"
                onClick={() => engineRef.current?.triggerInteract()}
                className="pointer-events-auto mt-2 flex items-center gap-2.5 border border-white/25 bg-black/75 px-4 py-2 text-xs tracking-wide text-[#f2efe8] transition-colors hover:border-white/50 cursor-pointer"
              >
                <span className="font-mono-num border border-white/30 px-1.5 py-0.5 text-[11px] text-[#ffbe6b]">
                  {hud.prompt.keyHint}
                </span>
                <span className="whitespace-nowrap">{hud.prompt.label}</span>
              </button>
            )}
          </div>

          {/* Bottom area: SINGLE round walk+run joystick on left + action buttons on right */}
          <div className="flex flex-col gap-3">
            {showTouchPad && (
              <div className="flex items-end justify-between gap-4">
                <VirtualJoystick
                  disabled={hud.hiding}
                  onMove={(fwd, right, sprint) => {
                    engineRef.current?.setMoveInput(fwd, right, sprint);
                  }}
                />

                {/* Action cluster: Hand Hold/Put Away, Swap Item, Light, Use, Crouch, Jump */}
                <div className="pointer-events-auto flex flex-col items-end gap-2 select-none touch-none">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        engineRef.current?.toggleHoldPutAway();
                      }}
                      className={`flex h-11 items-center gap-1.5 border px-3 text-xs font-medium touch-none cursor-pointer ${
                        hud.heldItem === 'empty'
                          ? 'border-white/25 bg-black/58 text-[#bab5ab]'
                          : 'border-[#6bc29f]/70 bg-[#153628]/82 text-[#b8f0d4]'
                      }`}
                    >
                      <Hand className="h-4 w-4" />
                      {hud.heldItem === 'empty' ? 'Hold' : 'Put Away'}
                    </button>
                    {hud.ownedItems.length > 1 && (
                      <button
                        type="button"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          engineRef.current?.cycleHeldItem();
                        }}
                        className="flex h-11 items-center border border-[#ffbe6b]/60 bg-black/68 px-3 text-xs font-medium text-[#ffd77a] touch-none cursor-pointer"
                      >
                        {hud.heldItem === 'photo'
                          ? 'Photo'
                          : hud.heldItem === 'dossier'
                          ? 'File'
                          : hud.heldItem === 'key'
                          ? 'Key'
                          : hud.heldItem === 'keycard'
                          ? 'Card'
                          : hud.heldItem === 'tape'
                          ? 'Tape'
                          : 'Swap'}
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        engineRef.current?.toggleFlashlight();
                      }}
                      className={`flex h-12 items-center gap-1.5 border px-4 text-xs font-medium touch-none cursor-pointer ${
                        hud.flashlightOn
                          ? 'border-[#e6cf98]/60 bg-black/65 text-[#f2d08f]'
                          : 'border-white/20 bg-black/55 text-[#9c978e]'
                      }`}
                    >
                      <Flashlight className="h-4 w-4" />
                      Light
                    </button>
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        engineRef.current?.triggerInteract();
                      }}
                      className={`flex h-12 items-center border px-5 text-xs font-semibold touch-none cursor-pointer ${
                        hud.prompt
                          ? 'border-[#ffaa4c] bg-[#b82924]/88 text-white'
                          : 'border-white/20 bg-black/55 text-[#a6a29a]'
                      }`}
                    >
                      Use
                    </button>
                  </div>
                  <div className="flex gap-2">
                    {hud.hiding ? (
                      <button
                        type="button"
                        {...holdKey('Space')}
                        className={`flex h-12 items-center gap-1.5 border px-5 text-xs font-semibold touch-none cursor-pointer ${
                          hud.holdingBreath
                            ? 'border-[#6bc29f] bg-[#1f4d36] text-[#e8f8f1]'
                            : 'border-[#ffbe6b]/70 bg-black/65 text-[#ffbe6b]'
                        }`}
                      >
                        <Wind className="h-4 w-4" />
                        Hold Breath
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          {...holdKey('KeyC')}
                          className={`flex h-12 items-center border px-4 text-xs touch-none cursor-pointer ${
                            hud.crouching
                              ? 'border-white/60 bg-white/20 text-white'
                              : 'border-white/20 bg-black/55 text-[#e8e4dc]'
                          }`}
                        >
                          Crouch
                        </button>
                        <button
                          type="button"
                          aria-label="Jump"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            engineRef.current?.triggerJump();
                          }}
                          className={`flex h-14 w-16 flex-col items-center justify-center rounded-full border-2 text-[10px] font-semibold tracking-wider touch-none cursor-pointer transition-colors ${
                            hud.airborne
                              ? 'border-[#ffbe6b] bg-[#ffbe6b]/30 text-white'
                              : 'border-white/45 bg-black/65 text-[#f2efe8] hover:border-[#ffbe6b] hover:bg-black/85 active:scale-95'
                          }`}
                        >
                          <ArrowUpFromLine className="h-5 w-5" />
                          <span>JUMP</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-end justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-3">
                  <Flashlight
                    className={`h-3.5 w-3.5 ${hud.flashlightOn ? 'text-[#f2d08f]' : 'text-[#6c6862]'}`}
                  />
                  <div className="h-1 w-28 bg-white/15 sm:w-32">
                    <div
                      className={`h-full transition-all duration-150 ${
                        hud.battery < 22 ? 'bg-[#d93a32]' : 'bg-[#e6cf98]'
                      }`}
                      style={{ width: `${hud.battery}%` }}
                    />
                  </div>
                  <span className="font-mono-num w-9 text-[11px] text-[#a6a29a]">
                    {hud.battery}%
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <span className="w-3.5 text-center text-[10px] font-semibold text-[#9c978e]">
                    S
                  </span>
                  <div className="h-1 w-28 bg-white/15 sm:w-32">
                    <div
                      className={`h-full transition-all duration-100 ${
                        hud.sprinting ? 'bg-[#e04038]' : 'bg-[#b8c4bc]'
                      }`}
                      style={{ width: `${hud.stamina}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-[#9c978e]">
                    {hud.sprinting ? 'Run' : hud.crouching ? 'Crouch' : hud.hiding ? 'Hidden' : ''}
                  </span>
                </div>
              </div>

              <span className="hidden text-xs text-[#9c978e] sm:inline">
                Cleared: {hud.levelsCompleted} · Drag to look
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ================= PAUSE OVERLAY ================= */}
      {hud.phase === 'paused' && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/82 p-8 text-center">
          <h2 className="font-display text-4xl font-bold tracking-[0.2em] text-[#f2efe8]">
            Paused
          </h2>
          <p className="mt-3 text-sm text-[#a6a29a]">
            Level {hud.level} · {activeMode.label} · {hud.coins} Coins · Cleared {hud.levelsCompleted}
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => engineRef.current?.resumeGame()}
              className="flex items-center gap-2 bg-[#b82924] px-7 py-3 text-sm font-semibold tracking-wider text-white transition-colors hover:bg-[#cf342e] cursor-pointer"
            >
              <Play className="h-4 w-4 fill-current" />
              Resume
            </button>
            <button
              type="button"
              onClick={() => setShopOpen(true)}
              className="flex items-center gap-2 border border-[#d9a84a]/50 bg-black/55 px-5 py-3 text-sm text-[#ffd77a] transition-colors hover:border-[#ffd77a] cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4" />
              Shop
            </button>
            <button
              type="button"
              onClick={() => engineRef.current?.replayLevel()}
              className="flex items-center gap-2 border border-white/25 bg-black/50 px-6 py-3 text-sm text-[#e8e4dc] transition-colors hover:border-white/50 cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              Restart Level
            </button>
            <button
              type="button"
              onClick={() => engineRef.current?.returnToTitle()}
              className="flex items-center gap-2 border border-white/20 bg-black/40 px-5 py-3 text-sm text-[#bab5ab] transition-colors hover:border-white/45 hover:text-white cursor-pointer"
            >
              Title / Modes
            </button>
          </div>
        </div>
      )}

      {/* ================= GAME OVER OVERLAY ================= */}
      {hud.phase === 'gameover' && (
        <div
          className="absolute inset-0 z-30 flex flex-col items-center justify-center p-8 text-center"
          style={{
            background:
              'radial-gradient(circle at center, rgba(64, 8, 8, 0.72) 0%, rgba(4, 4, 5, 0.96) 72%)',
          }}
        >
          <h2 className="font-display text-[clamp(2.4rem,6vw,4.4rem)] font-bold tracking-[0.18em] text-[#e04038]">
            You Were Found
          </h2>
          <p className="mt-3 max-w-md text-sm text-[#b4afa5]">
            Level {hud.level} · {activeMode.label} · Caught in {hud.currentWing} after{' '}
            {formatTime(hud.elapsedSeconds)}. Kept <span className="text-[#ffd77a]">{hud.runCoins} coins</span> earned.
            Total cleared: {hud.levelsCompleted}.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => engineRef.current?.replayLevel()}
              className="flex items-center gap-2.5 bg-[#b82924] px-8 py-3.5 text-sm font-semibold tracking-[0.14em] text-[#f7f4ef] transition-colors hover:bg-[#cf342e] cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              Retry Level {hud.level}
            </button>
            <button
              type="button"
              onClick={() => setShopOpen(true)}
              className="flex items-center gap-2 border border-[#d9a84a]/50 bg-black/55 px-6 py-3.5 text-sm text-[#ffd77a] transition-colors hover:border-[#ffd77a] cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4" />
              Shop ({hud.coins})
            </button>
            <button
              type="button"
              onClick={() => engineRef.current?.returnToTitle()}
              className="flex items-center gap-2 border border-white/25 bg-black/50 px-6 py-3.5 text-sm text-[#e8e4dc] transition-colors hover:border-white/50 cursor-pointer"
            >
              Change Mode
            </button>
          </div>
        </div>
      )}

      {/* ================= ESCAPED / LEVEL CLEARED OVERLAY ================= */}
      {hud.phase === 'escaped' && (
        <div
          className="absolute inset-0 z-30 flex flex-col items-center justify-center p-8 text-center"
          style={{
            background:
              'radial-gradient(circle at center, rgba(22, 48, 36, 0.78) 0%, rgba(4, 6, 6, 0.96) 72%)',
          }}
        >
          <span className="text-xs font-semibold tracking-[0.26em] text-[#7ed9ab]">
            LEVELS CLEARED: {hud.levelsCompleted}
          </span>
          <h2 className="font-display mt-2 text-[clamp(2.4rem,6vw,4.4rem)] font-bold tracking-[0.18em] text-[#d8f3df]">
            Level {hud.level} Cleared
          </h2>
          <p className="mt-3 max-w-md text-sm text-[#b8c4bc]">
            {activeMode.label} · Escaped in{' '}
            <span className="font-mono-num text-[#e8e4dc]">{formatTime(hud.elapsedSeconds)}</span> ·
            Earned <span className="font-mono-num text-[#ffd77a]">+{hud.runCoins} coins</span>
            {hud.speedBonus > 0 && (
              <span className="text-[#7ed9ab]"> (+{hud.speedBonus} Speed Bonus)</span>
            )}{' '}
            (Bank: <span className="font-mono-num text-[#ffd77a]">{hud.coins}</span>).
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => engineRef.current?.startGame()}
              className="flex items-center gap-2.5 border border-[#6bc29f]/60 bg-[#1f4d36] px-8 py-3.5 text-sm font-semibold tracking-[0.14em] text-[#f2f7f3] transition-colors hover:bg-[#276144] cursor-pointer"
            >
              <Play className="h-4 w-4 fill-current" />
              Next Level
            </button>
            <button
              type="button"
              onClick={() => setShopOpen(true)}
              className="flex items-center gap-2 border border-[#d9a84a]/50 bg-black/55 px-6 py-3.5 text-sm text-[#ffd77a] transition-colors hover:border-[#ffd77a] cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4" />
              Shop ({hud.coins})
            </button>
            <button
              type="button"
              onClick={() => engineRef.current?.replayLevel()}
              className="flex items-center gap-2 border border-white/25 bg-black/50 px-5 py-3.5 text-sm text-[#e8e4dc] transition-colors hover:border-white/50 cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              Replay
            </button>
            <button
              type="button"
              onClick={() => engineRef.current?.returnToTitle()}
              className="flex items-center gap-2 border border-white/20 bg-black/45 px-5 py-3.5 text-sm text-[#bab5ab] transition-colors hover:border-white/50 hover:text-white cursor-pointer"
            >
              Change Mode
            </button>
          </div>
        </div>
      )}

      {/* ================= COINS & UPGRADE SHOP MODAL ================= */}
      {shopOpen && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/86 p-4">
          <div className="w-full max-w-md border border-white/20 bg-[#0e1114] p-6">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="font-display text-xl font-bold tracking-[0.14em] text-[#f2efe8]">
                  Survival Shop
                </h3>
                <p className="mt-0.5 text-xs text-[#9c978e]">
                  Spend coins earned in Wing 13 to upgrade your gear
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShopOpen(false)}
                className="flex h-9 w-9 items-center justify-center border border-white/15 text-[#c7c2b8] hover:border-white/40 hover:text-white cursor-pointer"
                aria-label="Close shop"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between text-xs">
              <span className="text-[#a6a29a]">Your Balance</span>
              <span className="font-mono-num inline-flex items-center gap-1.5 font-semibold text-[#ffd77a]">
                <Coins className="h-4 w-4" />
                {hud.coins} Coins
              </span>
            </div>

            <div className="mt-4 space-y-2.5">
              {UPGRADE_META.map((item) => {
                const lv = hud.upgrades[item.key];
                const isMax = lv >= 3;
                const cost = isMax ? 0 : item.costs[lv];
                const canAfford = !isMax && hud.coins >= cost;
                return (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-3 border border-white/12 bg-black/45 p-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-[#f2efe8]">{item.label}</span>
                        <span className="font-mono-num text-[10px] text-[#a6a29a]">
                          Lv {lv}/3
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#9c978e]">{item.description}</p>
                    </div>
                    <button
                      type="button"
                      disabled={!canAfford}
                      onClick={() => handleBuyUpgrade(item.key)}
                      className={`shrink-0 border px-3 py-2 text-xs font-semibold whitespace-nowrap ${
                        isMax
                          ? 'border-[#6bc29f]/40 text-[#6bc29f]'
                          : canAfford
                          ? 'border-[#d9a84a] bg-[#d9a84a] text-black hover:bg-[#e6b95c] cursor-pointer'
                          : 'border-white/15 text-[#7a766e] opacity-70'
                      }`}
                    >
                      {isMax ? 'MAX' : `${cost} Coins`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <GameErrorBoundary>
      <BlackwardGame />
    </GameErrorBoundary>
  );
}
