import { useEffect, useRef, useState } from 'react';
import {
  Eye,
  Flame,
  Gauge,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Volume2,
  VolumeX,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import { GameEngine } from './game/engine';
import { GameConfig, GameMode, HeroStats, TimeOfDay, WindLevel } from './game/types';

const TIME_OPTIONS: { id: TimeOfDay; label: string }[] = [
  { id: 'day', label: 'Día' },
  { id: 'sunset', label: 'Atardecer' },
  { id: 'night', label: 'Noche' },
];

const WIND_CYCLE: WindLevel[] = ['calm', 'breeze', 'gale'];
const WIND_LABELS: Record<WindLevel, string> = {
  calm: 'Calma',
  breeze: 'Brisa',
  gale: 'Vendaval',
};

const JOY_RADIUS = 40;

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const joyPadRef = useRef<HTMLDivElement | null>(null);
  const joyPointerId = useRef<number | null>(null);
  const firePadRef = useRef<HTMLDivElement | null>(null);
  const firePointerId = useRef<number | null>(null);

  const [mode, setMode] = useState<GameMode>('TITLE_MENU');
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [forceTouchUI, setForceTouchUI] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Visual knob offsets for dual virtual sticks
  const [joyKnob, setJoyKnob] = useState({ x: 0, y: 0, active: false });
  const [fireKnob, setFireKnob] = useState({ x: 0, y: 0, active: false });
  const [boostHeld, setBoostHeld] = useState(false);

  const [config, setConfig] = useState<GameConfig>({
    timeOfDay: 'sunset',
    windLevel: 'breeze',
    slowMo: false,
    muted: false,
    showSkeleton: false,
  });
  const [stats, setStats] = useState<HeroStats>({
    speed: 0,
    altitude: 120,
    firing: false,
    boosting: false,
    destroyedProps: 0,
    totalProps: 0,
  });

  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse)');
    const check = () => setIsTouchDevice(mq.matches || window.innerWidth < 768);
    check();
    mq.addEventListener('change', check);
    window.addEventListener('resize', check);
    return () => {
      mq.removeEventListener('change', check);
      window.removeEventListener('resize', check);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new GameEngine(canvas, config, (s) => setStats(s));
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    engineRef.current?.setConfig(config);
  }, [config]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (mode === 'TITLE_MENU' && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        setMode('PLAYING');
      } else if (mode === 'PLAYING' && e.code === 'KeyR') {
        engineRef.current?.resetSandbox();
      } else if (mode === 'PLAYING' && e.code === 'KeyH') {
        setConfig((c) => ({ ...c, showSkeleton: !c.showSkeleton }));
      } else if (mode === 'PLAYING' && e.code === 'KeyT') {
        setConfig((c) => ({ ...c, slowMo: !c.slowMo }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  const cycleWind = () => {
    setConfig((c) => {
      const next = WIND_CYCLE[(WIND_CYCLE.indexOf(c.windLevel) + 1) % WIND_CYCLE.length];
      return { ...c, windLevel: next };
    });
  };

  const showTouchControls = mode === 'PLAYING' && (isTouchDevice || forceTouchUI);

  // Virtual analog joystick handlers (multi-touch safe via pointerId)
  const updateJoystick = (clientX: number, clientY: number) => {
    const el = joyPadRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > JOY_RADIUS) {
      dx = (dx / dist) * JOY_RADIUS;
      dy = (dy / dist) * JOY_RADIUS;
    }
    setJoyKnob({ x: dx, y: dy, active: true });
    engineRef.current?.setTouchInput({
      moveX: dx / JOY_RADIUS,
      moveY: dy / JOY_RADIUS,
    });
  };

  const onJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    joyPointerId.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture error
    }
    updateJoystick(e.clientX, e.clientY);
  };

  const onJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== joyPointerId.current) return;
    e.stopPropagation();
    updateJoystick(e.clientX, e.clientY);
  };

  const onJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== joyPointerId.current) return;
    e.stopPropagation();
    joyPointerId.current = null;
    setJoyKnob({ x: 0, y: 0, active: false });
    engineRef.current?.setTouchInput({ moveX: 0, moveY: 0 });
  };

  const onBoostDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setBoostHeld(true);
    engineRef.current?.setTouchInput({ boosting: true });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const onBoostUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setBoostHeld(false);
    engineRef.current?.setTouchInput({ boosting: false });
  };

  const updateFirePad = (clientX: number, clientY: number) => {
    const el = firePadRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const maxR = 30;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    setFireKnob({ x: dx, y: dy, active: true });
    engineRef.current?.setTouchInput({
      firingButton: true,
      aimX: dx / maxR,
      aimY: dy / maxR,
    });
  };

  const onFireDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    firePointerId.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    updateFirePad(e.clientX, e.clientY);
  };

  const onFireMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== firePointerId.current) return;
    e.stopPropagation();
    updateFirePad(e.clientX, e.clientY);
  };

  const onFireUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== firePointerId.current) return;
    e.stopPropagation();
    firePointerId.current = null;
    setFireKnob({ x: 0, y: 0, active: false });
    engineRef.current?.setTouchInput({ firingButton: false, aimX: 0, aimY: 0 });
  };

  return (
    <div className="relative w-screen h-[100dvh] overflow-hidden bg-[#0e101c] select-none">
      {/* Full-viewport crisp pixel-art canvas */}
      <canvas
        ref={canvasRef}
        className={`pixel-canvas block w-full h-full ${
          mode === 'PLAYING' && !isTouchDevice ? 'cursor-none' : 'cursor-default'
        }`}
      />

      {/* Minimal title overlay floating cleanly over open sky */}
      {mode === 'TITLE_MENU' && (
        <div className="pointer-events-none fixed inset-0 flex flex-col items-center justify-between safe-top safe-bottom safe-x py-10">
          <div className="flex flex-col items-center text-center mt-4 sm:mt-8">
            <h1
              className="font-display text-6xl sm:text-7xl font-bold tracking-tight text-[#fffaf0] leading-none"
              style={{ textShadow: '0 4px 20px rgba(18, 14, 32, 0.55)' }}
            >
              Solarion
            </h1>
            <p
              className="mt-3 text-sm sm:text-base text-[#f5ece0]/95 max-w-md px-2"
              style={{ textShadow: '0 2px 10px rgba(18, 14, 32, 0.72)' }}
            >
              Vuelo libre, visión láser, explosiones y capa con física realista en pixel art.
            </p>
          </div>

          <div className="pointer-events-auto flex flex-col items-center gap-4 mb-4">
            <button
              type="button"
              onClick={() => setMode('PLAYING')}
              className="min-h-[48px] px-10 py-3 bg-[#d92638] hover:bg-[#eb3648] active:scale-[0.97] text-[#fffaf0] text-base font-semibold rounded-xl transition-all shadow-[0_6px_24px_rgba(16,12,28,0.48)] cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffd97d]"
            >
              Jugar
            </button>
            <div
              className="text-xs text-[#f5ece0]/90 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-center"
              style={{ textShadow: '0 1px 6px rgba(12, 10, 24, 0.85)' }}
            >
              {isTouchDevice ? (
                <>
                  <span>Joystick volar</span>
                  <span aria-hidden="true">·</span>
                  <span>Arrastra Rayo para apuntar</span>
                  <span aria-hidden="true">·</span>
                  <span>Turbo sónico</span>
                </>
              ) : (
                <>
                  <span>WASD volar</span>
                  <span aria-hidden="true">·</span>
                  <span>Shift turbo</span>
                  <span aria-hidden="true">·</span>
                  <span>Clic o F rayo láser</span>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Active Sandbox HUD */}
      {mode === 'PLAYING' && (
        <>
          {/* Subtle top scrim */}
          <div className="pointer-events-none fixed inset-x-0 top-0 h-16 bg-gradient-to-b from-[#0b0d1a]/60 to-transparent" />

          {/* Compact top bar (stays slim on phones, zero overlap or clipping) */}
          <header className="pointer-events-none fixed inset-x-0 top-0 safe-top safe-x flex items-start justify-between gap-2 z-20">
            <div className="flex flex-col min-w-0">
              <div className="flex items-baseline gap-3 min-w-0">
                <span
                  className="font-display text-2xl font-bold tracking-tight text-[#fffaf0] whitespace-nowrap shrink-0 leading-none"
                  style={{ textShadow: '0 2px 8px rgba(10, 8, 22, 0.7)' }}
                >
                  Solarion
                </span>
                <span
                  className="hidden xl:inline text-xs text-[#f4ede2]/80 whitespace-nowrap"
                  style={{ textShadow: '0 1px 6px rgba(10, 8, 22, 0.85)' }}
                >
                  WASD volar · Shift turbo · Clic / F rayo
                </span>
              </div>
              {showTouchControls && (
                <div
                  className="mt-1 flex items-center gap-1.5 text-[10px] leading-none text-[#f5ece0]/95 font-mono-tech tabular-nums whitespace-nowrap"
                  style={{ textShadow: '0 1px 6px rgba(10, 8, 22, 0.95)' }}
                >
                  <span>{stats.speed} km/h</span>
                  <span aria-hidden="true" className="opacity-50">·</span>
                  <span>Alt {stats.altitude} m</span>
                  <span aria-hidden="true" className="opacity-50">·</span>
                  <span>
                    {stats.destroyedProps}/{stats.totalProps}
                  </span>
                </div>
              )}
            </div>

            {/* Desktop inline controls */}
            <div className="pointer-events-auto hidden md:flex items-center gap-1.5">
              <div
                className="flex items-center p-0.5 rounded-lg bg-[#121526]/72 backdrop-blur-sm border border-white/10"
                role="group"
                aria-label="Hora del día"
              >
                {TIME_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, timeOfDay: opt.id }))}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#ffd97d] ${
                      config.timeOfDay === opt.id
                        ? 'bg-[#f5ece0] text-[#141628]'
                        : 'text-[#e8e2d8]/80 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={cycleWind}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#121526]/72 hover:bg-[#1a1f36]/85 backdrop-blur-sm border border-white/10 text-xs font-medium text-[#f5ece0] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#ffd97d]"
                title="Cambiar viento"
              >
                <Wind className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{WIND_LABELS[config.windLevel]}</span>
              </button>

              <button
                type="button"
                onClick={() => setConfig((c) => ({ ...c, slowMo: !c.slowMo }))}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg backdrop-blur-sm border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#ffd97d] ${
                  config.slowMo
                    ? 'bg-[#f5b82e] text-[#18141e] border-[#f5b82e]'
                    : 'bg-[#121526]/72 hover:bg-[#1a1f36]/85 text-[#f5ece0] border-white/10'
                }`}
                title="Cámara lenta (T)"
              >
                <Gauge className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Lento</span>
              </button>

              <button
                type="button"
                onClick={() => setConfig((c) => ({ ...c, showSkeleton: !c.showSkeleton }))}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg backdrop-blur-sm border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#ffd97d] ${
                  config.showSkeleton
                    ? 'bg-[#6cf5ce] text-[#0d1c1e] border-[#6cf5ce]'
                    : 'bg-[#121526]/72 hover:bg-[#1a1f36]/85 text-[#f5ece0] border-white/10'
                }`}
                title="Mostrar esqueleto y malla de capa (H)"
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Huesos</span>
              </button>

              <button
                type="button"
                onClick={() => setForceTouchUI((v) => !v)}
                className={`p-1.5 rounded-lg backdrop-blur-sm border transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#ffd97d] ${
                  forceTouchUI
                    ? 'bg-[#f5ece0] text-[#141628] border-[#f5ece0]'
                    : 'bg-[#121526]/72 hover:bg-[#1a1f36]/85 text-[#f5ece0] border-white/10'
                }`}
                aria-label="Controles táctiles"
                title="Mostrar/ocultar controles táctiles"
              >
                <Smartphone className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setConfig((c) => ({ ...c, muted: !c.muted }))}
                className="p-1.5 rounded-lg bg-[#121526]/72 hover:bg-[#1a1f36]/85 backdrop-blur-sm border border-white/10 text-[#f5ece0] transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#ffd97d]"
                aria-label={config.muted ? 'Activar sonido' : 'Silenciar'}
                title={config.muted ? 'Activar sonido' : 'Silenciar'}
              >
                {config.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => engineRef.current?.resetSandbox()}
                className="p-1.5 rounded-lg bg-[#121526]/72 hover:bg-[#1a1f36]/85 backdrop-blur-sm border border-white/10 text-[#f5ece0] transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#ffd97d]"
                aria-label="Restaurar ciudad"
                title="Restaurar ciudad (R)"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            {/* Compact mobile controls (touch-sized >= 44px targets) */}
            <div className="pointer-events-auto flex md:hidden items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfig((c) => ({ ...c, muted: !c.muted }))}
                className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl bg-[#121526]/72 backdrop-blur-sm border border-white/15 text-[#f5ece0] active:scale-95"
                aria-label={config.muted ? 'Activar sonido' : 'Silenciar'}
              >
                {config.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.resetSandbox()}
                className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl bg-[#121526]/72 backdrop-blur-sm border border-white/15 text-[#f5ece0] active:scale-95"
                aria-label="Restaurar ciudad"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className="min-h-[42px] px-3 flex items-center gap-1.5 rounded-xl bg-[#121526]/78 backdrop-blur-sm border border-white/15 text-xs font-medium text-[#f5ece0] active:scale-95"
                aria-expanded={drawerOpen}
              >
                {drawerOpen ? <X className="w-4 h-4" /> : <SlidersHorizontal className="w-4 h-4" />}
                <span>Ajustes</span>
              </button>
            </div>
          </header>

          {/* Compact mobile settings popover */}
          {drawerOpen && (
            <div
              className="fixed right-3 top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)] z-30 w-64 rounded-2xl bg-[#121526]/92 backdrop-blur-md border border-white/15 p-3.5 shadow-2xl flex flex-col gap-3 md:hidden"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-[#e8e2d8]/70">Hora del día</span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/30">
                  {TIME_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setConfig((c) => ({ ...c, timeOfDay: opt.id }))}
                      className={`min-h-[38px] text-xs font-medium rounded-lg transition-colors ${
                        config.timeOfDay === opt.id
                          ? 'bg-[#f5ece0] text-[#141628]'
                          : 'text-[#e8e2d8]/80'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={cycleWind}
                  className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl bg-white/8 border border-white/10 text-[11px] font-medium text-[#f5ece0] active:scale-95"
                >
                  <Wind className="w-4 h-4" />
                  <span>{WIND_LABELS[config.windLevel]}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, slowMo: !c.slowMo }))}
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl border text-[11px] font-medium active:scale-95 ${
                    config.slowMo
                      ? 'bg-[#f5b82e] text-[#18141e] border-[#f5b82e]'
                      : 'bg-white/8 text-[#f5ece0] border-white/10'
                  }`}
                >
                  <Gauge className="w-4 h-4" />
                  <span>Lento</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, showSkeleton: !c.showSkeleton }))}
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl border text-[11px] font-medium active:scale-95 ${
                    config.showSkeleton
                      ? 'bg-[#6cf5ce] text-[#0d1c1e] border-[#6cf5ce]'
                      : 'bg-white/8 text-[#f5ece0] border-white/10'
                  }`}
                >
                  <Eye className="w-4 h-4" />
                  <span>Huesos</span>
                </button>
              </div>
            </div>
          )}

          {/* Desktop subtle unboxed tabular readouts */}
          {!showTouchControls && (
            <div
              className="pointer-events-none fixed left-4 bottom-4 z-10 flex items-center gap-2.5 text-xs text-[#f5ece0]/90 font-mono-tech tabular-nums"
              style={{ textShadow: '0 1px 6px rgba(10, 8, 22, 0.9)' }}
            >
              <span>{stats.speed} km/h</span>
              <span aria-hidden="true" className="opacity-50">·</span>
              <span>Alt {stats.altitude} m</span>
              <span aria-hidden="true" className="opacity-50">·</span>
              <span>
                {stats.destroyedProps}/{stats.totalProps} objetos
              </span>
            </div>
          )}

          {/* Mobile / Touch Dual-Thumb Controls */}
          {showTouchControls && (
            <div className="pointer-events-none fixed inset-x-0 bottom-0 safe-bottom safe-x pb-4 z-20 flex items-end justify-between">
              {/* Left thumb: Floating analog flight joystick */}
              <div
                ref={joyPadRef}
                onPointerDown={onJoyDown}
                onPointerMove={onJoyMove}
                onPointerUp={onJoyUp}
                onPointerCancel={onJoyUp}
                className="pointer-events-auto relative w-28 h-28 rounded-full bg-[#121526]/42 backdrop-blur-[2px] border border-white/25 flex items-center justify-center touch-none shadow-lg"
                aria-label="Joystick de vuelo"
              >
                <div className="w-12 h-12 rounded-full border border-white/15 pointer-events-none" />
                <div
                  className={`absolute w-11 h-11 rounded-full transition-colors pointer-events-none border ${
                    joyKnob.active
                      ? 'bg-[#f5ece0]/90 border-white shadow-[0_0_16px_rgba(255,244,200,0.45)]'
                      : 'bg-[#f5ece0]/55 border-white/50'
                  }`}
                  style={{
                    transform: `translate3d(${joyKnob.x}px, ${joyKnob.y}px, 0)`,
                  }}
                />
              </div>

              {/* Right thumb: Tactile Turbo & Heat-Vision Laser buttons */}
              <div className="pointer-events-auto flex items-end gap-3">
                <button
                  type="button"
                  onPointerDown={onBoostDown}
                  onPointerUp={onBoostUp}
                  onPointerCancel={onBoostUp}
                  className={`w-16 h-16 rounded-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold border transition-transform touch-none shadow-lg ${
                    boostHeld
                      ? 'bg-[#38bdf8] text-[#082130] border-[#bae6fd] scale-95 shadow-[0_0_20px_rgba(56,189,248,0.55)]'
                      : 'bg-[#121526]/58 backdrop-blur-[2px] text-[#e0f2fe] border-white/25'
                  }`}
                  aria-label="Turbo"
                >
                  <Zap className="w-5 h-5" />
                  <span>Turbo</span>
                </button>

                {/* Manual 360° aimable Rayo dual-stick pad (zero auto-aim) */}
                <div
                  ref={firePadRef}
                  onPointerDown={onFireDown}
                  onPointerMove={onFireMove}
                  onPointerUp={onFireUp}
                  onPointerCancel={onFireUp}
                  className={`relative w-24 h-24 rounded-full flex items-center justify-center border transition-colors touch-none shadow-lg ${
                    fireKnob.active
                      ? 'bg-[#b91c1c]/55 border-[#fecaca]/80 shadow-[0_0_24px_rgba(239,68,68,0.5)]'
                      : 'bg-[#d92638]/42 backdrop-blur-[2px] border-[#fca5a5]/45'
                  }`}
                  aria-label="Apuntar y disparar rayo láser"
                >
                  <div className="w-11 h-11 rounded-full border border-white/15 pointer-events-none" />
                  <div
                    className={`absolute w-12 h-12 rounded-full flex flex-col items-center justify-center pointer-events-none border transition-colors ${
                      fireKnob.active
                        ? 'bg-[#ef4444] text-white border-[#fee2e2] shadow-[0_0_16px_rgba(255,140,80,0.75)]'
                        : 'bg-[#d92638]/85 text-[#fffaf0] border-[#fca5a5]/60'
                    }`}
                    style={{
                      transform: `translate3d(${fireKnob.x}px, ${fireKnob.y}px, 0)`,
                    }}
                  >
                    <Flame className="w-5 h-5" />
                    <span className="text-[9px] font-semibold leading-none mt-0.5">Rayo</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
