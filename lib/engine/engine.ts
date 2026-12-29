import {
  ENEMIES,
  MODE_SETUP,
  TAN_HALF_FOV,
  TRAINING_POSITIONS,
  getAircraft,
  getEnv,
  getMission,
  getStoryBeats,
} from "./content";
import { acquisitionRadius, createEnemy, updateEnemy } from "./ai";
import { initialLock, stepLock } from "./lock";
import { projectToScreen } from "./projection";
import { dateSeed, makeRng, randomSeed, type Rng } from "./rng";
import type {
  AimData,
  AircraftDef,
  BossData,
  Enemy,
  EnemyType,
  EngineSettings,
  EnvId,
  FlightInput,
  FxKind,
  GameEvent,
  GamePhase,
  GameState,
  LockTargetInfo,
  MissionDef,
  ModeId,
  Outcome,
  RenderView,
  RunMods,
  RunResult,
  StoryBeat,
  StoryBreaker,
  StoryScan,
  UpgradeChoice,
  Vec3,
  WingmanData,
} from "./types";

type ModeSetup = (typeof MODE_SETUP)[ModeId];

export interface EngineOptions {
  mode: ModeId;
  missionId?: string;
  env?: EnvId;
  settings: EngineSettings;
  screenW: number;
  screenH: number;
  onEvent?: (e: GameEvent) => void;
  onEnd?: (r: RunResult) => void;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function mean(arr: number[]) {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function cloneVec(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

const TRAINING_TOTAL = 12;
const TRAINING_HOLD = 0.55;
const PAINT_TIME = 0.3;
const PAINT_TIME_OVERDRIVE = 0.06;
const MISSILE_RELOAD = 4;
const MISSILE_DAMAGE = 2;
const OVERDRIVE_TIME = 6;
const OVERDRIVE_SLOW = 0.55;
const DODGE_TIME = 0.6;
const DODGE_COOLDOWN = 2.2;

const UPGRADE_POOL: UpgradeChoice[] = [
  { id: "cooling", title: "Coolant Loop", desc: "+35% weapon cooling." },
  { id: "hull", title: "Hull Plating", desc: "+20 max hull and repair 20." },
  { id: "shield", title: "Shield Capacitor", desc: "+15 max shield and refill shield." },
  { id: "paint", title: "Extra Paint Slot", desc: "Paint one more target per volley." },
  { id: "missiles", title: "Missile Rack", desc: "+1 missile and refill the rack." },
  { id: "aegis", title: "Aegis Field", desc: "+10 shield for every kill." },
  { id: "overclock", title: "Overclock", desc: "Shots add 20% less heat." },
  { id: "overdrive", title: "Overdrive Core", desc: "Overdrive meter fills 50% faster." },
  { id: "barrels", title: "Twin Barrels", desc: "+0.5 gun damage." },
  { id: "repair", title: "Field Repair", desc: "Repair 35 hull now." },
];

const MISSION_RADIO: Record<string, [string, string]> = {
  m2: ["Commander Anchor", "Relay craft is under attack. Clear those fighters."],
  m3: ["Jinx", "Storm is thick. Trust your brackets, not your eyes."],
  m4: ["Nightjar", "Nice flying, rookie. Now try to dodge a bomber."],
  m5: ["Jinx", "That noise is the jammer. Kill it fast."],
  m6: ["Commander Anchor", "Finale. Break the Leviathan. You have come a long way."],
};

export class GameEngine {
  state: GameState;
  private settings: EngineSettings;
  private mission: MissionDef | undefined;
  private setup: ModeSetup;
  private aircraft: AircraftDef;
  private onEvent: (e: GameEvent) => void;
  private onEnd: (r: RunResult) => void;
  private nextId = 1;
  private fireRequested = false;
  private releaseRequested = false;
  private dodgeRequest: number | null = null;
  private dodgeRequested = false;
  private overdriveRequested = false;
  private specialRequested = false;
  private pendingAim: AimData;
  private cleanLock = true;
  private finished = false;
  private stabilitySum = 0;
  private stabilitySq = 0;
  private stabilityN = 0;
  private stabilityCandidate: number | null = null;
  private nextPaintOrder = 0;
  private rng: Rng;
  private said = new Set<string>();
  private waveLineIdx = 0;
  private flightInput: FlightInput = { left: false, right: false, up: false, down: false, boost: false };
  private storyState: {
    beats: StoryBeat[];
    idx: number;
    beatTime: number;
    clock: number;
    kills: number;
    spawns: number;
    spawnTimer: number;
    spawnIdx: number;
    scans: Map<number, { progress: number; done: boolean; name: string }>;
    scanIds: number[];
    breakers: StoryBreaker[];
    chosen: string | null;
    done: boolean;
    lineIdx: number;
    extraLines: { at: number; speaker: string; text: string }[];
    wings: WingmanData | null;
    flags: string[];
  } | null = null;
  private dir = {
    spawnTimer: 1.0,
    spawnIdx: 0,
    spawnsLeft: 0,
    bossSpawned: false,
    endRequested: false,
    waveCleared: false,
  };

  constructor(opts: EngineOptions) {
    this.settings = opts.settings;
    const mode = opts.mode;
    const setup = MODE_SETUP[mode];
    const mission = mode === "campaign" ? getMission(opts.missionId ?? "m1") ?? getMission("m1") : undefined;
    const aircraft = getAircraft(opts.settings.aircraftId);
    const envId = opts.env ?? mission?.env ?? setup.env;
    const env = getEnv(envId);
    const w = opts.screenW;
    const h = opts.screenH;
    this.setup = setup;
    this.mission = mission;
    this.aircraft = aircraft;
    this.onEvent = opts.onEvent ?? (() => {});
    this.onEnd = opts.onEnd ?? (() => {});
    this.pendingAim = { x: w / 2, y: h / 2, valid: false, confidence: 0, reason: "No aim input", source: "mouse" };

    // Daily Sortie uses the UTC date as seed so every pilot gets the same run.
    this.rng = makeRng(mode === "daily" ? dateSeed(new Date()) : randomSeed());
    const storyBeats = mission?.story ? getStoryBeats(mission.id) : [];

    const timeLimit = mission?.timeLimit ?? setup.timeLimit;
    const targetKills = mission?.targetKills ?? setup.targetKills;
    const calibErr = opts.settings.calibErrorPx ?? 0;
    const radiusScale = calibErr > 120 ? 1.3 : calibErr > 60 ? 1.15 : 1;
    const mods: RunMods = { cooling: 0, damage: 0, heatMul: 1, shieldOnKill: 0, overdriveGain: 1 };

    this.state = {
      mode,
      missionId: mission?.id,
      missionName: mission?.name,
      env: env.id,
      phase: "playing",
      time: 0,
      timeLimit,
      timeLeft: timeLimit,
      intermission: 0,
      score: 0,
      xp: 0,
      credits: 0,
      combo: 0,
      comboTimer: 0,
      comboMax: 0,
      hull: aircraft.hull,
      maxHull: aircraft.hull,
      shield: aircraft.shield,
      maxShield: aircraft.shield,
      shieldDelay: 0,
      heat: 0,
      overheating: false,
      fireCooldown: 0,
      enemies: [],
      projectiles: [],
      fx: [],
      popups: [],
      aim: { ...this.pendingAim },
      lock: initialLock(),
      camera: { yaw: 0, pitch: 0, roll: 0, shake: 0, time: 0 },
      flight: { x: 0, y: 0, vx: 0, vy: 0, roll: 0, boost: 0, rollAnim: 0, rollDir: 1, view: "chase" },
      wingman: null,
      story: null,
      objective: mission?.objective ?? setup.objective,
      wave: mode === "survival" ? 1 : 0,
      radiusScale,
      paintSlots: 4,
      paintOrder: 0,
      missiles: 3,
      maxMissiles: 3,
      missileTimer: 0,
      overdrive: 0,
      overdriveTimer: 0,
      dodgeTimer: 0,
      dodgeCooldown: 0,
      dodgeDir: 1,
      specialCooldown: 0,
      specialMaxCooldown: aircraft.specialCd,
      specialName: aircraft.specialName,
      heavyArmed: false,
      upgradeChoices: [],
      upgradeWave: 0,
      radio: null,
      mods,
      kills: 0,
      targetKills,
      objectiveKills: 0,
      objectiveTotal: targetKills,
      allyHull: mission?.allyHull ?? 0,
      maxAllyHull: mission?.allyHull ?? 0,
      boss: null,
      jammerLevel: 0,
      hitFlash: 0,
      lowHullFlash: 0,
      lockFlash: 0,
      evadeFlash: 0,
      training:
        mode === "training"
          ? { target: null, index: 0, total: TRAINING_TOTAL, nextIn: 0.9, hitFlash: 0 }
          : null,
      stats: {
        shots: 0,
        hits: 0,
        lockAttempts: 0,
        locksCompleted: 0,
        lockBreaks: 0,
        reactionMs: [],
        lockMs: [],
        stabilityPx: [],
        gazeFrames: 0,
        gazeValidFrames: 0,
        kills: 0,
        killsByType: {},
        damageTaken: 0,
        comboMax: 0,
        training:
          mode === "training"
            ? {
                targets: TRAINING_TOTAL,
                completed: 0,
                missed: 0,
                reactionMs: [],
                offTargetPx: [],
                stabilityPx: [],
                avgOffTargetPx: 0,
                avgStabilityPx: 0,
              }
            : undefined,
      },
      result: null,
      viewMode: "2d",
      screenW: w,
      screenH: h,
      aspect: w / Math.max(1, h),
      aircraftName: aircraft.name,
      homePoint: { x: w / 2, y: h * 0.48 },
      rng: this.rng,
    };

    if (mode === "survival") {
      this.dir.spawnsLeft = 5 + this.state.wave * 2;
    }

    // Opening radio line.
    if (mission && !mission.story) {
      const line = MISSION_RADIO[mission.id];
      if (line) this.say(line[0], line[1]);
    } else if (mission?.story) {
      // story lines come from the beats
    } else if (mode === "dogfight") {
      this.say("Commander Anchor", "Dawn patrol is yours. Paint targets with your gaze, then hit E to release.");
    } else if (mode === "survival") {
      this.say("Commander Anchor", "Storm front ahead. Hold the line. Pick an upgrade after each wave.");
    } else if (mode === "rush") {
      this.say("Jinx", "Sixty seconds on the clock. Paint fast, release hard!");
    } else if (mode === "daily") {
      this.say("Commander Anchor", "Daily Sortie. Every pilot gets the same enemy pattern today.");
    } else if (mode === "boss") {
      this.say("Commander Anchor", "Leviathan in sight. Shoot the weak points when the shield drops.");
    } else if (mode === "training") {
      this.say("Commander Anchor", "Breathe. Look at the ring and hold steady.");
    }

    if (storyBeats.length > 0) {
      this.storyState = {
        beats: storyBeats,
        idx: 0,
        beatTime: 0,
        clock: 0,
        kills: 0,
        spawns: 0,
        spawnTimer: 0,
        spawnIdx: 0,
        scans: new Map(),
        scanIds: [],
        breakers: [],
        chosen: null,
        done: false,
        lineIdx: 0,
        extraLines: [],
        wings: null,
        flags: [],
      };
      this.enterStoryBeat(0);
    }
  }

  // ---------------------------------------------------------------- public API

  setAim(x: number, y: number, valid: boolean, confidence: number, reason: string, source: AimData["source"]): void {
    const w = this.state.screenW;
    const h = this.state.screenH;
    this.pendingAim = {
      x: clamp(x, 0, w),
      y: clamp(y, 0, h),
      valid,
      confidence: clamp(confidence, 0, 1),
      reason,
      source,
    };
  }

  requestFire(): void {
    this.fireRequested = true;
  }

  /** Release missiles at every painted target. */
  requestRelease(): void {
    this.releaseRequested = true;
  }

  requestDodge(dir = 1): void {
    this.dodgeRequested = true;
    this.dodgeRequest = dir >= 0 ? 1 : -1;
  }

  requestOverdrive(): void {
    this.overdriveRequested = true;
  }

  requestSpecial(): void {
    this.specialRequested = true;
  }

  /** WASD / Shift flight input, fed every frame by the play scene. */
  setFlightInput(input: Partial<FlightInput>): void {
    this.flightInput = { ...this.flightInput, ...input };
  }

  /** V key: swap between chase camera and cockpit view. */
  toggleView(): void {
    const s = this.state;
    s.flight.view = s.flight.view === "chase" ? "cockpit" : "chase";
    this.popup(s.screenW / 2, s.screenH * 0.78, s.flight.view === "cockpit" ? "COCKPIT VIEW" : "CHASE VIEW", "#22E6FF", 0.6);
  }

  /** Story choice: 0 or 1. Saves Jinx or the ferry in Glass Harbour. */
  chooseStoryChoice(index: number): void {
    const st = this.storyState;
    const s = this.state;
    if (!st || s.phase !== "playing") return;
    const beat = st.beats[st.idx];
    if (!beat?.choice || st.chosen) return;
    const opt = beat.choice.options[index];
    if (!opt) return;
    st.chosen = opt.id;
    s.objectiveKills = 1;
    if (opt.id === "ferry") {
      st.flags.push("jinx-dead");
    } else {
      st.flags.push("jinx-saved");
    }
    this.emit({ type: "choice" });
    const lines = beat.choiceLines?.[opt.id] ?? [];
    lines.forEach((l, i) => {
      st.extraLines.push({ at: st.clock + 0.4 + i * 2.6, speaker: l.speaker, text: l.text });
    });
    this.storyAdvance();
  }

  chooseUpgrade(index: number): void {
    const s = this.state;
    const choice = s.upgradeChoices[index];
    if (!choice) return;
    this.applyUpgrade(choice.id);
    s.upgradeChoices = [];
    this.popup(s.screenW / 2, s.screenH * 0.3, `${choice.title.toUpperCase()} ONLINE`, "#3DFFA2", 1.4);
    this.emit({ type: "upgrade" });
    if (s.mode === "survival") {
      s.intermission = 2.5;
      this.dir.spawnTimer = 0.6;
    }
  }

  pause(): void {
    if (this.state.phase === "playing") this.state.phase = "paused";
  }

  resume(): void {
    if (this.state.phase === "paused") this.state.phase = "playing";
  }

  requestEnd(): void {
    this.dir.endRequested = true;
  }

  resize(w: number, h: number): void {
    const s = this.state;
    s.screenW = w;
    s.screenH = h;
    s.aspect = w / Math.max(1, h);
    s.homePoint = { x: w / 2, y: h * 0.48 };
  }

  /** Frame step. Call from the Phaser scene loop only. */
  tick(dtRaw: number, view: RenderView | null): void {
    const s = this.state;
    const dt = clamp(dtRaw, 0, 0.05);

    if (s.phase === "over") {
      s.camera.time += dt;
      this.stepCamera(dt);
      this.ageEffects(dt);
      this.ageProjectiles(dt, false);
      this.draw(view, dt);
      return;
    }
    if (s.phase !== "playing") return;

    // 1. Input and clocks
    s.aim = { ...this.pendingAim };
    if (s.aim.source === "gaze") {
      s.stats.gazeFrames++;
      if (s.aim.valid) s.stats.gazeValidFrames++;
    }
    s.time += dt;
    s.camera.time += dt;
    if (s.timeLimit > 0) s.timeLeft = Math.max(0, s.timeLeft - dt);
    this.stepTimers(dt);
    this.stepFlight(dt);
    this.stepCamera(dt);

    // Overdrive slows the world, not the clock.
    const wdt = dt * (s.overdriveTimer > 0 ? OVERDRIVE_SLOW : 1);

    // 2. World: spawns, enemy movement, boss, training, enemy fire.
    //    Frozen while the survival upgrade cards are open.
    if (s.upgradeChoices.length === 0) {
      this.updateDirector(wdt);
      for (const e of s.enemies) {
        if (!e.alive) continue;
        const lookedAt =
          s.aim.valid && Math.hypot(e.screen.x - s.aim.x, e.screen.y - s.aim.y) <= acquisitionRadius(e, s.radiusScale) * 1.5;
        updateEnemy(
          e,
          s,
          {
            isCandidate: s.lock.candidateId === e.id,
            isLocked: s.lock.state === "LOCKED" && s.lock.candidateId === e.id,
            lookedAt,
          },
          wdt
        );
      }
      const jamTarget = s.enemies.some((e) => e.alive && e.type === "jammer") ? 1 : 0;
      s.jammerLevel += (jamTarget - s.jammerLevel) * Math.min(1, wdt * 2.2);
      this.updateBoss(wdt);
      this.updateTraining(dt);
      this.fireEnemyWeapons(wdt);
      this.ageEffects(dt);
      this.ageProjectiles(wdt, true);
    }

    // 3. View: fills enemy.screen (3D projection) or falls back to flat projection
    this.draw(view, dt);

    // 4. Gaze lock, paint, special inputs, weapons and score
    this.updateLock(dt);
    this.updatePaint(dt);

    if (this.overdriveRequested) {
      this.overdriveRequested = false;
      this.activateOverdrive();
    }
    if (this.dodgeRequested) {
      this.dodgeRequested = false;
      this.doDodge(this.dodgeRequest ?? 1);
    }
    if (this.specialRequested) {
      this.specialRequested = false;
      this.doSpecial();
    }
    if (this.releaseRequested) {
      this.releaseRequested = false;
      this.tryRelease();
    }

    // Auto-fire is only for gaze aim and only on a completed lock.
    if (this.settings.autoFire && s.aim.source === "gaze" && s.lock.state === "LOCKED") {
      this.fireRequested = true;
    }
    if (this.fireRequested) {
      this.fireRequested = false;
      this.tryFire();
    }

    // 5. End conditions
    this.checkEnd();
  }

  // ------------------------------------------------------------------ internals

  private draw(view: RenderView | null, dt: number): void {
    const s = this.state;
    if (view) {
      s.viewMode = view.mode;
      view.render(s, dt);
    } else {
      s.viewMode = "2d";
      for (const e of s.enemies) {
        e.screen = projectToScreen(e.pos, s.aspect, s.screenW, s.screenH, ENEMIES[e.type].worldRadius);
      }
    }
  }

  private emit(e: GameEvent): void {
    this.onEvent(e);
  }

  private say(speaker: string, text: string, life = 3.4, once?: string): void {
    if (once) {
      if (this.said.has(once)) return;
      this.said.add(once);
    }
    this.state.radio = { speaker, text, age: 0, life };
    this.emit({ type: "radio", speaker, text });
  }

  private stepTimers(dt: number): void {
    const s = this.state;
    s.comboTimer = Math.max(0, s.comboTimer - dt);
    if (s.comboTimer <= 0) s.combo = 0;
    s.fireCooldown = Math.max(0, s.fireCooldown - dt);
    s.heat = Math.max(0, s.heat - (this.aircraft.cooling + s.mods.cooling) * dt);
    if (s.overheating && s.heat <= 0.3) s.overheating = false;
    if (s.shieldDelay > 0) s.shieldDelay -= dt;
    else s.shield = Math.min(s.maxShield, s.shield + 3 * dt);
    s.hitFlash = Math.max(0, s.hitFlash - dt * 1.6);
    s.lockFlash = Math.max(0, s.lockFlash - dt * 1.8);
    s.evadeFlash = Math.max(0, s.evadeFlash - dt * 1.8);
    s.lowHullFlash = s.hull / s.maxHull < 0.3 ? 0.5 + 0.5 * Math.sin(s.time * 6) : 0;
    if (s.training) s.training.hitFlash = Math.max(0, s.training.hitFlash - dt * 2.5);

    // Overdrive, dodge, special, missiles
    s.overdriveTimer = Math.max(0, s.overdriveTimer - dt);
    s.dodgeTimer = Math.max(0, s.dodgeTimer - dt);
    s.dodgeCooldown = Math.max(0, s.dodgeCooldown - dt);
    s.specialCooldown = Math.max(0, s.specialCooldown - dt);
    if (s.missiles < s.maxMissiles) {
      s.missileTimer += dt;
      if (s.missileTimer >= MISSILE_RELOAD) {
        s.missiles++;
        s.missileTimer = 0;
      }
    } else {
      s.missileTimer = 0;
    }
  }

  private stepFlight(dt: number): void {
    const s = this.state;
    const fl = s.flight;
    const i = this.flightInput;
    const ax = (i.right ? 1 : 0) - (i.left ? 1 : 0);
    const ay = (i.up ? 1 : 0) - (i.down ? 1 : 0);
    const speed = 1.5;
    fl.vx += (ax * speed - fl.vx) * Math.min(1, dt * 7);
    fl.vy += (ay * speed - fl.vy) * Math.min(1, dt * 7);
    fl.x = clamp(fl.x + fl.vx * dt, -1, 1);
    fl.y = clamp(fl.y + fl.vy * dt, -1, 1);
    // Gentle auto-centering when there is no stick input (Star Fox style path).
    if (ax === 0) fl.x += (0 - fl.x) * Math.min(1, dt * 0.9);
    if (ay === 0) fl.y += (0 - fl.y) * Math.min(1, dt * 0.9);
    if ((ax > 0 && fl.x >= 1) || (ax < 0 && fl.x <= -1)) fl.vx = 0;
    if ((ay > 0 && fl.y >= 1) || (ay < 0 && fl.y <= -1)) fl.vy = 0;
    fl.boost += ((i.boost ? 1 : 0) - fl.boost) * Math.min(1, dt * 4);
    const rollTarget = fl.vx * 0.5;
    fl.roll += (rollTarget - fl.roll) * Math.min(1, dt * 5);
    if (s.dodgeTimer > 0) {
      fl.rollDir = s.dodgeDir;
      fl.rollAnim += fl.rollDir * dt * (Math.PI * 2 / DODGE_TIME);
    } else {
      fl.rollAnim = 0;
    }
  }

  private stepCamera(dt: number): void {
    const s = this.state;
    const c = s.camera;
    const fl = s.flight;
    let ty = fl.vx * 0.11;
    let tp = -fl.vy * 0.08;
    if (this.settings.swayAllowed && s.aim.valid && s.phase !== "over") {
      const nx = (s.aim.x - s.screenW / 2) / Math.max(1, s.screenW);
      const ny = (s.aim.y - s.screenH / 2) / Math.max(1, s.screenH);
      ty += clamp(nx * 0.22 * this.aircraft.handling, -0.09, 0.09);
      tp += clamp(-ny * 0.16 * this.aircraft.handling, -0.07, 0.07);
    }
    const k = Math.min(1, dt * 3.2);
    c.yaw += (ty - c.yaw) * k;
    c.pitch += (tp - c.pitch) * k;
    let rollTarget = -c.yaw * 0.9 + fl.roll * 0.22 + (this.settings.swayAllowed ? Math.sin(c.time * 0.5) * 0.006 : 0);
    if (s.dodgeTimer > 0) rollTarget += s.dodgeDir * 0.7;
    c.roll += (rollTarget - c.roll) * Math.min(1, dt * 6);
    c.shake = Math.max(0, c.shake - dt * 1.8);
  }

  private nextIdValue(): number {
    return this.nextId++;
  }

  private aliveTravelEnemies(): number {
    return this.state.enemies.filter((e) => e.alive && e.type !== "weakpoint" && e.type !== "boss").length;
  }

  private spawn(type: EnemyType, speedMul = 1): Enemy {
    const s = this.state;
    const e = createEnemy(s, type, this.nextIdValue(), { speedMul });
    s.enemies.push(e);
    return e;
  }

  // ------------------------------------------------------------------- story

  private enterStoryBeat(index: number): void {
    const st = this.storyState;
    const s = this.state;
    if (!st) return;
    if (index >= st.beats.length) {
      st.done = true;
      s.story = null;
      this.say("Commander Anchor", "Kestrel, you are alive. Glass Harbour owes you everything.", 3.2);
      return;
    }
    st.idx = index;
    st.beatTime = 0;
    st.kills = 0;
    st.spawns = 0;
    st.spawnTimer = 0.7;
    st.spawnIdx = 0;
    st.scans = new Map();
    st.scanIds = [];
    st.breakers = [];
    st.chosen = null;
    st.lineIdx = 0;
    const beat = st.beats[index];
    s.objective = beat.objective;
    s.targetKills = 0;
    s.objectiveKills = 0;
    s.objectiveTotal = beat.kills ?? beat.scans ?? beat.breakers ?? (beat.choice ? 1 : 0);
    // Each beat is its own scene: clear the sky before it starts.
    s.enemies = [];
    s.projectiles = [];
    if (beat.scans) {
      const n = beat.scans;
      for (let k = 0; k < n; k++) {
        const e = createEnemy(s, "convoy", this.nextIdValue(), {
          baseX: (k - (n - 1) / 2) * 46 + (this.rng() - 0.5) * 10,
          baseY: -34 - (this.rng() - 0.5) * 3,
          z: -100 - k * 8,
        });
        s.enemies.push(e);
        st.scanIds.push(e.id);
        st.scans.set(e.id, { progress: 0, done: false, name: `SHIP ${k + 1}` });
      }
    }
    if (beat.breakers) {
      const layout = [
        { x: 0.27, y: 0.3, label: "PRIMARY BUS" },
        { x: 0.68, y: 0.38, label: "COOLANT PUMP" },
        { x: 0.44, y: 0.7, label: "STARBOARD GYRO" },
      ];
      for (let k = 0; k < beat.breakers; k++) {
        const l = layout[k % layout.length];
        st.breakers.push({
          id: this.nextIdValue(),
          label: l.label,
          x: l.x * s.screenW,
          y: l.y * s.screenH,
          radius: 50,
          progress: 0,
          done: false,
        });
      }
    }
    if (beat.boss) {
      this.startBoss();
      s.objective = beat.objective;
      s.objectiveTotal = 1;
      s.objectiveKills = 0;
    }
    this.refreshStoryView();
    this.emit({ type: "story", beatId: beat.id, title: beat.title });
  }

  private storyAdvance(): void {
    const st = this.storyState;
    if (!st) return;
    this.enterStoryBeat(st.idx + 1);
    this.refreshStoryView();
  }

  private updateWingman(beat: StoryBeat, dt: number): void {
    const s = this.state;
    const st = this.storyState;
    if (!st) return;
    const want = beat.wingman ?? "none";
    if (want === "none" || (want === "jinx" && st.flags.includes("jinx-dead"))) {
      s.wingman = null;
      return;
    }
    const t = s.camera.time;
    let tx: number;
    let ty: number;
    const tz = want === "nightjar" ? -27 : -24;
    if (want === "nightjar") {
      tx = 15 + Math.sin(t * 0.7) * 2;
      ty = 2.4 + Math.sin(t * 0.9) * 0.8;
    } else {
      tx = -15 + Math.sin(t * 0.62) * 3.2;
      ty = 0.8 + Math.sin(t * 0.83) * 1.4;
    }
    if (!st.wings || st.wings.kind !== want || !st.wings.alive) {
      st.wings = { kind: want, name: want === "nightjar" ? "NIGHTJAR" : "JINX", alive: true, x: tx, y: ty, z: tz, hit: 0 };
    }
    const w = st.wings;
    const k = Math.min(1, dt * 2.2);
    w.x += (tx - w.x) * k;
    w.y += (ty - w.y) * k;
    w.z = tz;
    w.hit = Math.max(0, w.hit - dt);
    s.wingman = w;
  }

  private updateStory(dt: number): void {
    const st = this.storyState;
    const s = this.state;
    if (!st || st.done) return;
    const beat = st.beats[st.idx];
    if (!beat) return;
    st.clock += dt;
    st.beatTime += dt;

    while (st.extraLines.length > 0 && st.clock >= st.extraLines[0].at) {
      const l = st.extraLines.shift()!;
      this.say(l.speaker, l.text, 3.4);
    }
    if (beat.lines) {
      while (st.lineIdx < beat.lines.length && st.beatTime >= beat.lines[st.lineIdx].at) {
        const l = beat.lines[st.lineIdx++];
        this.say(l.speaker, l.text, 3.8);
      }
    }

    this.updateWingman(beat, dt);

    // Spawn the combat enemies for this beat.
    if (beat.spawnTypes && beat.spawnTypes.length > 0) {
      const maxAlive = beat.maxAlive ?? 4;
      const allowed = beat.spawnCount ?? 999;
      st.spawnTimer -= dt;
      const alive = this.aliveTravelEnemies();
      if (st.spawns < allowed && alive < maxAlive && st.spawnTimer <= 0 && s.enemies.length < 16) {
        const type = beat.spawnTypes[st.spawnIdx % beat.spawnTypes.length];
        st.spawnIdx++;
        this.spawn(type, 1);
        st.spawns++;
        st.spawnTimer = (beat.spawnInterval ?? 1.4) * (0.85 + this.rng() * 0.3);
      }
    }

    // Scan beat: hold aim on each convoy ship.
    if (beat.scans) {
      let done = 0;
      for (const id of st.scanIds) {
        const sc = st.scans.get(id);
        if (!sc) continue;
        const e = s.enemies.find((x) => x.id === id && x.alive);
        if (e && !sc.done) {
          const rr = acquisitionRadius(e, s.radiusScale) * 1.3;
          const d = Math.hypot(e.screen.x - s.aim.x, e.screen.y - s.aim.y);
          if (s.aim.valid && d <= rr) {
            sc.progress = Math.min(1, sc.progress + dt / 1.1);
            if (sc.progress >= 1) {
              sc.done = true;
              s.lockFlash = 1;
              this.popup(e.screen.x, e.screen.y - 34, `${sc.name} SCANNED`, "#3DFFA2", 1.0);
              this.emit({ type: "lock" });
              if (st.scanIds.every((sid) => st.scans.get(sid)?.done)) {
                this.say("Jinx", "Third hull is screaming. That's our drone!", 3.0);
              }
            }
          } else {
            sc.progress = Math.max(0, sc.progress - dt * 0.8);
          }
        }
        if (sc.done) done++;
      }
      s.objectiveKills = done;
      if (done >= beat.scans) {
        this.storyAdvance();
        return;
      }
    }

    // Crash beat: cockpit is on fire, hold aim on each breaker to reset it.
    if (beat.breakers) {
      s.hull = Math.max(8, Math.min(s.hull, s.maxHull * 0.24));
      let done = 0;
      for (const b of st.breakers) {
        if (!b.done) {
          const d = Math.hypot(s.aim.x - b.x, s.aim.y - b.y);
          if (s.aim.valid && d <= b.radius) {
            b.progress = Math.min(1, b.progress + dt / 0.9);
            if (b.progress >= 1) {
              b.done = true;
              s.lockFlash = 1;
              this.popup(b.x, b.y - 44, `${b.label} RESET`, "#3DFFA2", 1.0);
              this.emit({ type: "lock" });
            }
          } else {
            b.progress = Math.max(0, b.progress - dt * 0.6);
          }
        }
        if (b.done) done++;
      }
      s.objectiveKills = done;
      if (done >= st.breakers.length) {
        this.storyAdvance();
        return;
      }
    }

    if (beat.kills) {
      s.objectiveKills = Math.min(st.kills, beat.kills);
      if (st.kills >= beat.kills) {
        this.storyAdvance();
        return;
      }
    }

    if (beat.boss) {
      if (s.boss) {
        s.objectiveTotal = s.boss.maxHp;
        s.objectiveKills = s.boss.maxHp - s.boss.hp;
        const bossEnemy = s.enemies.find((e) => e.id === s.boss!.id);
        if (s.boss.hp <= 0 && (!bossEnemy || !bossEnemy.alive)) {
          this.storyAdvance();
          return;
        }
      }
      this.refreshStoryView();
      return;
    }

    if (beat.choice) {
      this.refreshStoryView();
      return;
    }

    if (beat.seconds && st.beatTime >= beat.seconds) {
      this.storyAdvance();
      return;
    }

    this.refreshStoryView();
  }

  private refreshStoryView(): void {
    const st = this.storyState;
    const s = this.state;
    if (!st || st.done) {
      s.story = null;
      return;
    }
    const beat = st.beats[st.idx];
    if (!beat) {
      s.story = null;
      return;
    }
    const scans: StoryScan[] = st.scanIds.map((id) => {
      const sc = st.scans.get(id);
      const e = s.enemies.find((x) => x.id === id && x.alive);
      return {
        id,
        name: sc?.name ?? "SHIP",
        x: e?.screen.x ?? 0,
        y: e?.screen.y ?? 0,
        radius: e ? acquisitionRadius(e, s.radiusScale) : 30,
        progress: sc?.progress ?? 0,
        done: !!sc?.done,
        visible: !!e && e.screen.visible,
      };
    });
    let progress = 0;
    let target = 0;
    if (beat.kills) {
      progress = Math.min(st.kills, beat.kills);
      target = beat.kills;
    } else if (beat.scans) {
      progress = scans.filter((x) => x.done).length;
      target = beat.scans;
    } else if (beat.breakers) {
      progress = st.breakers.filter((b) => b.done).length;
      target = beat.breakers;
    } else if (beat.choice) {
      progress = st.chosen ? 1 : 0;
      target = 1;
    } else if (beat.boss && s.boss) {
      progress = s.boss.maxHp - s.boss.hp;
      target = s.boss.maxHp;
    }
    s.story = {
      beatId: beat.id,
      index: st.idx,
      total: st.beats.length,
      chapter: "GLASS HARBOUR",
      title: beat.title,
      subtitle: beat.subtitle,
      objective: s.objective,
      progress,
      target,
      timer: beat.seconds ? Math.max(0, beat.seconds - st.beatTime) : 0,
      scans,
      breakers: st.breakers.map((b) => ({ ...b })),
      choice: beat.choice && !st.chosen ? beat.choice : null,
      chosen: st.chosen,
      bannerAge: st.beatTime,
      quiet: !!beat.quiet,
    };
  }

  private updateDirector(dt: number): void {
    const s = this.state;
    const d = this.dir;

    if (s.mode === "training") return;

    if (this.storyState) {
      this.updateStory(dt);
      return;
    }

    if (s.mode === "boss" || (s.mode === "campaign" && this.mission?.boss)) {
      if (!d.bossSpawned) {
        d.bossSpawned = true;
        this.startBoss();
      }
      return;
    }

    if (s.mode === "survival") {
      if (s.upgradeChoices.length > 0) return;
      if (s.intermission > 0) {
        s.intermission -= dt;
        if (s.intermission <= 0) {
          s.wave++;
          d.spawnsLeft = 5 + s.wave * 2;
          d.spawnTimer = 0.6;
          this.popup(s.screenW / 2, s.screenH * 0.28, `WAVE ${s.wave}`, "#FFD166", 1.4);
          this.emit({ type: "wave", wave: s.wave });
        }
        return;
      }
      const alive = this.aliveTravelEnemies();
      const maxAlive = Math.min(2 + s.wave, 6);
      d.spawnTimer -= dt;
      if (d.spawnsLeft > 0) {
        if (alive < maxAlive && d.spawnTimer <= 0) {
          this.spawn(this.survivalType(s.wave), 1 + 0.06 * (s.wave - 1));
          d.spawnsLeft--;
          d.spawnTimer = Math.max(0.7, 1.7 - s.wave * 0.08) * (0.85 + this.rng() * 0.3);
        }
      } else if (alive === 0) {
        const bonus = s.wave * 60;
        s.score += bonus;
        s.hull = Math.min(s.maxHull, s.hull + 12);
        s.upgradeWave = s.wave;
        s.upgradeChoices = this.rollUpgrades();
        this.popup(s.screenW / 2, s.screenH * 0.3, `WAVE CLEAR  +${bonus}`, "#3DFFA2", 1.5);
        const lines = [
          ["Jinx", "Wave clear! Pick an upgrade, hotshot."],
          ["Jinx", "Not bad. Grab a card and keep going."],
          ["Commander Anchor", "Wave down. Choose one upgrade, pilot."],
        ];
        const line = lines[this.waveLineIdx++ % lines.length];
        this.say(line[0], line[1], 2.6);
      }
      return;
    }

    // Dogfight, Rush, Daily and campaign
    const maxAlive = this.mission?.maxAlive ?? this.setup.maxAlive;
    const interval = this.mission?.spawnInterval ?? this.setup.spawnInterval;
    const types = this.mission?.spawnTypes ?? this.setup.spawnTypes;
    const alive = this.aliveTravelEnemies();
    d.spawnTimer -= dt;
    if (alive < maxAlive && d.spawnTimer <= 0) {
      const type = types[d.spawnIdx % types.length];
      d.spawnIdx++;
      this.spawn(type, 1);
      d.spawnTimer = interval * (0.85 + this.rng() * 0.3);
    }
    // Avoid stale enemies piling up if a player ignores one.
    if (s.enemies.length > 14) {
      s.enemies = s.enemies.filter((e) => e.alive);
    }
  }

  private survivalType(wave: number): EnemyType {
    const w = Math.min(wave, 9);
    if (w <= 1) return "scout";
    if (w === 2) return this.rng() < 0.45 ? "fighter" : "scout";
    if (w === 3) {
      const r = this.rng();
      return r < 0.35 ? "fighter" : r < 0.6 ? "interceptor" : r < 0.8 ? "splitter" : "scout";
    }
    if (w === 4) {
      const r = this.rng();
      return r < 0.2 ? "heavy" : r < 0.4 ? "shield" : r < 0.62 ? "stalker" : r < 0.82 ? "fighter" : "interceptor";
    }
    const r = this.rng();
    return r < 0.18
      ? "heavy"
      : r < 0.34
        ? "jammer"
        : r < 0.5
          ? "stalker"
          : r < 0.64
            ? "splitter"
            : r < 0.78
              ? "shield"
              : r < 0.9
                ? "interceptor"
                : "fighter";
  }

  // ------------------------------------------------------------------ upgrades

  private rollUpgrades(): UpgradeChoice[] {
    const s = this.state;
    const pool = UPGRADE_POOL.filter((u) => {
      if (u.id === "paint" && s.paintSlots >= 5) return false;
      return true;
    });
    const picks: UpgradeChoice[] = [];
    const used = new Set<number>();
    while (picks.length < 3 && used.size < pool.length) {
      const i = Math.floor(this.rng() * pool.length);
      if (used.has(i)) continue;
      used.add(i);
      picks.push(pool[i]);
    }
    return picks;
  }

  private applyUpgrade(id: string): void {
    const s = this.state;
    switch (id) {
      case "cooling":
        s.mods.cooling += 0.12;
        break;
      case "hull":
        s.maxHull += 20;
        s.hull = Math.min(s.maxHull, s.hull + 20);
        break;
      case "shield":
        s.maxShield += 15;
        s.shield = s.maxShield;
        break;
      case "paint":
        s.paintSlots = Math.min(5, s.paintSlots + 1);
        break;
      case "missiles":
        s.maxMissiles += 1;
        s.missiles = s.maxMissiles;
        break;
      case "aegis":
        s.mods.shieldOnKill += 10;
        break;
      case "overclock":
        s.mods.heatMul *= 0.8;
        break;
      case "overdrive":
        s.mods.overdriveGain += 0.5;
        break;
      case "barrels":
        s.mods.damage += 0.5;
        break;
      case "repair":
        s.hull = Math.min(s.maxHull, s.hull + 35);
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------- boss

  private startBoss(): void {
    const s = this.state;
    const bossEnemy = createEnemy(s, "boss", this.nextIdValue());
    s.enemies.push(bossEnemy);
    const boss: BossData = {
      id: bossEnemy.id,
      name: this.storyState ? "CHOIR CARRIER" : "LEVIATHAN",
      phase: "shield",
      phaseIndex: 0,
      timer: 4.5,
      maxHp: ENEMIES.boss.hp,
      hp: ENEMIES.boss.hp,
      weakPointIds: [],
    };
    s.boss = boss;
    s.targetKills = 1;
    s.objectiveTotal = 1;
    s.objectiveKills = 0;
    s.objective = "Destroy the Leviathan";
    this.popup(s.screenW / 2, s.screenH * 0.3, "LEVIATHAN INBOUND", "#FF3B5C", 1.8);
    this.emit({ type: "warning", text: "LEVIATHAN INBOUND" });
    this.say("Commander Anchor", "Leviathan inbound. Watch for the shield to drop.", 2.8, "boss-inbound");
  }

  private spawnWeakPoints(boss: BossData): void {
    const s = this.state;
    s.enemies = s.enemies.filter((e) => !(e.parentId === boss.id && e.type === "weakpoint"));
    const base = boss.phaseIndex * 1.15 + this.rng() * 0.4;
    const radius = 16 + boss.phaseIndex * 2;
    boss.weakPointIds = [];
    for (let i = 0; i < 3; i++) {
      const w = createEnemy(s, "weakpoint", this.nextIdValue(), {
        parentId: boss.id,
        orbitAngle: base + (i * Math.PI * 2) / 3,
        orbitRadius: radius,
        orbitSpeed: (boss.phaseIndex >= 2 ? 0.8 : 0.45) * (boss.phaseIndex % 2 === 0 ? 1 : -1),
        lockable: false,
      });
      s.enemies.push(w);
      boss.weakPointIds.push(w.id);
    }
  }

  private updateBoss(dt: number): void {
    const s = this.state;
    const boss = s.boss;
    if (!boss) return;
    const bossEnemy = s.enemies.find((e) => e.id === boss.id);
    if (!bossEnemy || !bossEnemy.alive) return;

    boss.timer -= dt;
    const weakAlive = s.enemies.filter((e) => e.parentId === boss.id && e.alive && e.type === "weakpoint");

    if (boss.phase === "shield") {
      for (const w of weakAlive) w.lockable = false;
      if (boss.timer <= 0) {
        this.spawnWeakPoints(boss);
        boss.phase = boss.phaseIndex >= 2 ? "rage" : "exposed";
        boss.timer = 15 - boss.phaseIndex * 1.5;
        s.lockFlash = 0.6;
        this.popup(s.screenW / 2, s.screenH * 0.32, "SHIELD DOWN — LOCK THE WEAK POINTS", "#22E6FF", 1.8);
        this.emit({ type: "warning", text: "SHIELD DOWN" });
        this.say("Commander Anchor", "Shield down! Paint the weak points and release everything!", 2.6);
      }
      return;
    }

    for (const w of weakAlive) w.lockable = true;

    if (weakAlive.length === 0) {
      if (boss.hp <= 0) {
        this.destroyBoss(bossEnemy, boss);
        return;
      }
      boss.phaseIndex++;
      boss.phase = "shield";
      boss.timer = 4.5;
      s.enemies = s.enemies.filter((e) => e.parentId !== boss.id);
      this.popup(s.screenW / 2, s.screenH * 0.32, "SHIELD RISING", "#FFD166", 1.4);
      this.emit({ type: "warning", text: "SHIELD RISING" });
      if (boss.phaseIndex >= 3) {
        // Phase 4: rage adds drones while the shield cycles.
        for (const off of [-18, 18]) {
          const drone = createEnemy(s, "scout", this.nextIdValue(), { baseX: off, baseY: 6, z: -120, speedMul: 1.2 });
          s.enemies.push(drone);
        }
      }
      return;
    }

    if (boss.timer <= 0) {
      for (const w of weakAlive) w.alive = false;
      s.enemies = s.enemies.filter((e) => e.parentId !== boss.id);
      boss.phase = "shield";
      boss.timer = 4.2;
      this.popup(s.screenW / 2, s.screenH * 0.32, "SHIELD RESTORED", "#FFD166", 1.4);
      this.emit({ type: "warning", text: "SHIELD RESTORED" });
    }
  }

  private destroyBoss(bossEnemy: Enemy, boss: BossData): void {
    const s = this.state;
    const def = ENEMIES.boss;
    bossEnemy.alive = false;
    s.kills++;
    s.stats.kills++;
    s.stats.killsByType.boss = (s.stats.killsByType.boss ?? 0) + 1;
    s.objectiveKills = 1;
    s.score += def.score;
    s.xp += def.xp;
    s.credits += def.credits;
    s.enemies = s.enemies.filter((e) => e.parentId !== boss.id);
    this.fx("explosion", bossEnemy.pos, "#FF8A3D", 5, 1.6);
    this.fx("explosion", { x: bossEnemy.pos.x + 6, y: bossEnemy.pos.y + 3, z: bossEnemy.pos.z + 2 }, "#22E6FF", 4, 1.3);
    this.popup(s.screenW / 2, s.screenH * 0.36, "LEVIATHAN DESTROYED  +" + def.score, "#22E6FF", 2.2);
    this.emit({ type: "explosion", enemyType: "boss", big: true });
  }

  // --------------------------------------------------------------- training

  private updateTraining(dt: number): void {
    const s = this.state;
    const t = s.training;
    if (!t) return;

    if (!t.target) {
      if (t.index >= t.total) return;
      t.nextIn -= dt;
      if (t.nextIn <= 0) {
        const idx = t.index;
        let px: number;
        let py: number;
        let label: string;
        if (idx < TRAINING_POSITIONS.length) {
          const p = TRAINING_POSITIONS[idx];
          px = p.x;
          py = p.y;
          label = p.label;
        } else {
          px = 0.22 + this.rng() * 0.56;
          py = 0.24 + this.rng() * 0.52;
          label = "RANDOM";
        }
        t.target = {
          id: idx + 1,
          x: px * s.screenW,
          y: py * s.screenH,
          radius: clamp(Math.min(s.screenW, s.screenH) * 0.055, 34, 64),
          spawnedAt: s.time,
          progress: 0,
          offTargetSum: 0,
          offTargetSq: 0,
          samples: 0,
          lockedAt: null,
          label,
        };
      }
      return;
    }

    const tg = t.target;
    if (!s.aim.valid) {
      tg.progress = Math.max(0, tg.progress - dt * 0.7);
      return;
    }
    const d = Math.hypot(s.aim.x - tg.x, s.aim.y - tg.y);
    tg.samples++;
    tg.offTargetSum += d;
    tg.offTargetSq += d * d;
    if (d <= tg.radius) {
      if (tg.lockedAt === null) tg.lockedAt = s.time;
      tg.progress = Math.min(1, tg.progress + dt / TRAINING_HOLD);
    } else {
      tg.progress = Math.max(0, tg.progress - dt * 0.7);
    }

    if (tg.progress >= 1) {
      const ts = s.stats.training;
      const avg = tg.samples > 0 ? tg.offTargetSum / tg.samples : 0;
      const variance = tg.samples > 1 ? Math.max(0, tg.offTargetSq / tg.samples - avg * avg) : 0;
      const jitter = Math.sqrt(variance);
      if (ts) {
        ts.completed++;
        ts.reactionMs.push((s.time - tg.spawnedAt) * 1000);
        ts.offTargetPx.push(avg);
        ts.stabilityPx.push(jitter);
      }
      s.stats.reactionMs.push((s.time - tg.spawnedAt) * 1000);
      s.stats.lockMs.push((s.time - tg.spawnedAt) * 1000);
      s.stats.locksCompleted++;
      s.stats.lockAttempts++;
      // Bonus scales with the ring size, so weaker calibrations still earn a fair score.
      const bonus = Math.max(0, Math.round(300 * (1 - avg / (tg.radius * 1.6))));
      const gain = 100 + bonus;
      s.score += gain;
      s.xp += 15;
      s.credits += 2;
      s.combo++;
      s.comboMax = Math.max(s.comboMax, s.combo);
      s.comboTimer = 3.5;
      this.popup(tg.x, tg.y - tg.radius - 18, `LOCKED  +${gain}`, "#22E6FF", 1.0);
      t.hitFlash = 1;
      t.target = null;
      t.index++;
      t.nextIn = 0.55;
      s.lockFlash = 1;
      this.emit({ type: "lock" });
    }
  }

  // ----------------------------------------------------------- enemy weapons

  private fireEnemyWeapons(dt: number): void {
    const s = this.state;
    for (const e of s.enemies) {
      if (!e.alive) continue;
      const def = ENEMIES[e.type];
      if (def.fireInterval <= 0 || def.damage <= 0) continue;
      if (e.type === "weakpoint") continue;
      if (e.age < 1.5 || e.pos.z < -138) continue;
      e.fireTimer -= dt;
      if (e.fireTimer > 0) continue;
      const rage = s.boss && s.boss.phase === "rage" ? 0.6 : 1;
      e.fireTimer = def.fireInterval * (0.8 + this.rng() * 0.5) * rage;
      const toAlly = s.maxAllyHull > 0 && this.rng() < 0.55;
      const miss = !toAlly && this.rng() < 0.4;
      const life = e.type === "heavy" ? 1.05 : 0.85;
      s.projectiles.push({
        id: this.nextIdValue(),
        from: cloneVec(e.pos),
        to: miss
          ? { x: (this.rng() * 2 - 1) * s.screenW * 0.55, y: (this.rng() * 2 - 1) * s.screenH * 0.55, z: 0 }
          : toAlly
            ? { x: s.screenW * 0.2, y: s.screenH * 0.8, z: 0 }
            : { x: 0, y: -6, z: 2 },
        age: 0,
        life,
        player: false,
        damage: miss ? 0 : def.damage,
        toAlly,
      });
      if (e.type === "heavy" || e.type === "jammer" || e.type === "shield") {
        s.evadeFlash = Math.max(s.evadeFlash, 0.35);
      }
    }
  }

  private ageProjectiles(dt: number, applyDamage: boolean): void {
    const s = this.state;
    for (const p of s.projectiles) p.age += dt;
    const done = s.projectiles.filter((p) => p.age >= p.life);
    s.projectiles = s.projectiles.filter((p) => p.age < p.life);
    if (!applyDamage) return;
    for (const p of done) {
      if (p.player) continue;
      if (p.damage <= 0) {
        // Missed enemy shot: no damage.
      } else if (p.toAlly && s.maxAllyHull > 0) {
        s.allyHull = Math.max(0, s.allyHull - p.damage * 0.7);
        this.popup(s.screenW * 0.24, s.screenH * 0.84, `ALLY -${Math.round(p.damage * 0.7)}`, "#FF8A3D", 0.8);
      } else {
        this.damagePlayer(p.damage);
      }
    }
  }

  private damagePlayer(amount: number): void {
    const s = this.state;
    if (s.dodgeTimer > 0) {
      s.evadeFlash = Math.max(s.evadeFlash, 0.8);
      this.popup(s.aim.x + 20, s.aim.y - 26, "EVADED", "#22E6FF", 0.6);
      return;
    }
    let left = amount;
    if (s.shield > 0) {
      const absorbed = Math.min(s.shield, left);
      s.shield -= absorbed;
      left -= absorbed;
    }
    if (left > 0) s.hull = Math.max(0, s.hull - left);
    s.shieldDelay = 4;
    s.stats.damageTaken += amount;
    s.hitFlash = 1;
    s.camera.shake = Math.min(1, s.camera.shake + 0.6);
    this.popup(s.screenW * 0.5, s.screenH * 0.62, `HULL HIT -${amount}`, "#FF3B5C", 0.8);
    this.emit({ type: "hullHit" });
    if (s.hull > 0 && s.hull / s.maxHull < 0.3) {
      this.say("Jinx", "Hull critical! Roll with A or D to dodge!", 2.4, "low-hull");
    }
  }

  // ------------------------------------------------------------- lock + fire

  private updateLock(dt: number): void {
    const s = this.state;
    const targets: LockTargetInfo[] = [];
    for (const e of s.enemies) {
      if (!e.alive || !e.lockable) continue;
      targets.push({
        id: e.id,
        x: e.screen.x,
        y: e.screen.y,
        radius: acquisitionRadius(e, s.radiusScale),
        lockTime: ENEMIES[e.type].lockTime,
        alive: e.alive,
        lockable: e.lockable,
      });
    }
    const next = stepLock(s.lock, s.aim.valid, s.aim.x, s.aim.y, targets, dt, this.settings.retentionMs, 400);

    if (next.started) {
      s.stats.lockAttempts++;
      this.cleanLock = true;
      this.stabilitySum = 0;
      this.stabilitySq = 0;
      this.stabilityN = 0;
      this.stabilityCandidate = next.candidateId;
      const e = s.enemies.find((x) => x.id === next.candidateId);
      if (e) {
        if (e.engagedAt === null) {
          e.engagedAt = s.time;
          s.stats.reactionMs.push((s.time - e.spawnTime) * 1000);
        }
        e.candidateAt = s.time;
      }
    }

    if (next.candidateId !== null && next.state === "ACQUIRING" && s.aim.valid) {
      const e = s.enemies.find((x) => x.id === next.candidateId && x.alive);
      if (e) {
        if (this.stabilityCandidate !== next.candidateId) {
          this.stabilityCandidate = next.candidateId;
          this.stabilitySum = 0;
          this.stabilitySq = 0;
          this.stabilityN = 0;
        }
        const d = Math.hypot(s.aim.x - e.screen.x, s.aim.y - e.screen.y);
        this.stabilitySum += d * d;
        this.stabilitySq += d * d * d * d;
        this.stabilityN++;
      }
    }

    if (next.justLocked) {
      s.stats.locksCompleted++;
      const e = s.enemies.find((x) => x.id === next.candidateId);
      if (e && e.candidateAt !== null) {
        const dur = s.time - e.candidateAt;
        s.stats.lockMs.push(dur * 1000);
        const def = ENEMIES[e.type];
        this.cleanLock = dur - def.lockTime < def.lockTime * 0.5;
      }
      if (this.stabilityN > 0) {
        s.stats.stabilityPx.push(Math.sqrt(this.stabilitySum / this.stabilityN));
      }
      if (this.cleanLock) {
        s.overdrive = Math.min(1, s.overdrive + 0.14 * s.mods.overdriveGain);
      }
      s.lockFlash = 1;
      this.emit({ type: "lock" });
    }

    if (next.justLost) {
      s.stats.lockBreaks++;
      this.emit({ type: "lockLost" });
    }

    s.lock = next;
  }

  /** Dwell aim on targets to paint them. Painted targets are hit by a missile release (E / right click). */
  private updatePaint(dt: number): void {
    const s = this.state;
    if (s.mode === "training") return;
    let paintedCount = 0;
    for (const e of s.enemies) if (e.alive && e.painted) paintedCount++;
    const paintTime = s.overdriveTimer > 0 ? PAINT_TIME_OVERDRIVE : PAINT_TIME;
    for (const e of s.enemies) {
      if (!e.alive || e.painted) continue;
      if (!e.lockable) {
        e.paint = Math.max(0, e.paint - dt * 1.5);
        continue;
      }
      const rr = acquisitionRadius(e, s.radiusScale);
      const d = Math.hypot(e.screen.x - s.aim.x, e.screen.y - s.aim.y);
      if (s.aim.valid && d <= rr && paintedCount < s.paintSlots) {
        e.paint = Math.min(1, e.paint + dt / paintTime);
        if (e.paint >= 1) {
          e.painted = true;
          e.paintOrder = this.nextPaintOrder++;
          paintedCount++;
          this.popup(e.screen.x, e.screen.y - rr - 12, "PAINTED", "#FFD166", 0.6);
          this.emit({ type: "paint", count: paintedCount });
        }
      } else {
        e.paint = Math.max(0, e.paint - dt * 1.2);
      }
    }
  }

  /** Nearest live target under the aim point. Firing hits it directly, no lock needed. */
  private targetAtAim(): Enemy | undefined {
    const s = this.state;
    if (!s.aim.valid) return undefined;
    let best: Enemy | undefined;
    let bestD = Infinity;
    for (const e of s.enemies) {
      if (!e.alive || !e.lockable) continue;
      const d = Math.hypot(e.screen.x - s.aim.x, e.screen.y - s.aim.y);
      const hitRadius = Math.max(34, e.screen.radius * 2.0 + 22) * s.radiusScale;
      if (d <= hitRadius && d < bestD) {
        best = e;
        bestD = d;
      }
    }
    return best;
  }

  private shieldedAmount(target: Enemy, dmg: number): number {
    const s = this.state;
    const shielded = s.enemies.some((o) => o.alive && o.type === "shield" && o.id !== target.id);
    return shielded ? Math.max(1, dmg * 0.5) : dmg;
  }

  private hitTarget(target: Enemy, dmg: number): void {
    target.hitFlash = 1;
    target.hp -= dmg;
    if (target.hp <= 0) this.killEnemy(target);
  }

  private tryFire(): void {
    const s = this.state;
    if (s.phase !== "playing") return;
    if (s.fireCooldown > 0 || s.overheating) return;

    const ac = this.aircraft;
    s.stats.shots++;
    s.heat = Math.min(1, s.heat + ac.heatPerShot * s.mods.heatMul);
    if (s.heat >= 1) s.overheating = true;
    s.fireCooldown = 0.16;
    this.emit({ type: "fire", player: true });

    const lockedTarget =
      s.lock.state === "LOCKED" ? s.enemies.find((e) => e.id === s.lock.candidateId && e.alive && e.lockable) : undefined;
    const target = this.targetAtAim() ?? (s.aim.source === "gaze" ? lockedTarget : undefined);

    if (!target) {
      s.combo = 0;
      if (s.aim.valid) {
        // Shot goes out in the aim direction and misses.
        const nx = (s.aim.x / Math.max(1, s.screenW)) * 2 - 1;
        const ny = 1 - (s.aim.y / Math.max(1, s.screenH)) * 2;
        const dist = 70;
        s.projectiles.push({
          id: this.nextIdValue(),
          from: { x: 0, y: -4.5, z: -5 },
          to: { x: nx * dist * TAN_HALF_FOV * s.aspect, y: ny * dist * TAN_HALF_FOV, z: -dist },
          age: 0,
          life: 0.12,
          player: true,
          damage: 0,
          toAlly: false,
        });
        this.popup(s.aim.x + 18, s.aim.y - 12, "MISS", "#8CA3C4", 0.5);
      }
      return;
    }

    const def = ENEMIES[target.type];
    s.stats.hits++;
    s.combo++;
    s.comboMax = Math.max(s.comboMax, s.combo);
    s.comboTimer = 3.5;
    const mult = 1 + Math.min(s.combo - 1, 10) * 0.1;
    const gain = Math.round(def.score * (this.cleanLock ? 1.25 : 1) * mult);
    s.score += gain;
    s.xp += def.xp;
    s.credits += def.credits;

    s.projectiles.push({
      id: this.nextIdValue(),
      from: { x: 0, y: -4.5, z: -5 },
      to: cloneVec(target.pos),
      age: 0,
      life: 0.1,
      player: true,
      damage: ac.damage + s.mods.damage,
      toAlly: false,
    });
    if (s.lock.state === "LOCKED" && s.lock.candidateId === target.id) s.lock.pulse = 1;
    this.fx("hit", target.pos, "#22E6FF", 1, 0.35);
    this.popup(target.screen.x, target.screen.y - Math.max(24, target.screen.radius) - 8, `+${gain}`, "#3DFFA2", 0.9);
    this.emit({ type: "hit", enemyType: target.type });

    this.hitTarget(target, this.shieldedAmount(target, ac.damage + s.mods.damage));
  }

  /** Missile volley at all painted targets. More targets = bigger score multiplier (x1, x2, x4, x8). */
  private tryRelease(): void {
    const s = this.state;
    if (s.phase !== "playing") return;
    if (s.mode === "training") return;
    const painted = s.enemies.filter((e) => e.alive && e.painted).sort((a, b) => a.paintOrder - b.paintOrder);
    if (painted.length === 0) {
      this.popup(s.aim.x, s.aim.y - 28, "NO PAINTED TARGETS", "#8CA3C4", 0.6);
      return;
    }
    if (s.missiles <= 0) {
      this.popup(s.aim.x, s.aim.y - 28, "MISSILES RELOADING", "#FF8A3D", 0.6);
      return;
    }
    const count = painted.length;
    const volley = count >= 4 ? 8 : count >= 3 ? 4 : count >= 2 ? 2 : 1;
    const heavy = s.heavyArmed ? 2 : 1;
    s.heavyArmed = false;
    s.missiles--;
    s.stats.shots += count;
    this.emit({ type: "release", count });
    this.popup(s.aim.x, s.aim.y - 34, `RELEASE x${volley}${heavy > 1 ? " · HEAVY" : ""}`, "#FFD166", 0.8);

    for (const target of painted) {
      if (!target.alive) continue;
      const def = ENEMIES[target.type];
      const dmg = this.shieldedAmount(target, MISSILE_DAMAGE * this.aircraft.damage * (1 + s.mods.damage * 0.5) * heavy);
      s.stats.hits++;
      s.combo++;
      s.comboMax = Math.max(s.comboMax, s.combo);
      s.comboTimer = 3.5;
      const mult = 1 + Math.min(s.combo - 1, 10) * 0.1;
      const gain = Math.round(def.score * 0.6 * volley * mult);
      s.score += gain;
      s.xp += def.xp;
      s.credits += def.credits;
      s.projectiles.push({
        id: this.nextIdValue(),
        from: { x: 0, y: -4.5, z: -5 },
        to: cloneVec(target.pos),
        age: 0,
        life: 0.24,
        player: true,
        damage: dmg,
        toAlly: false,
      });
      this.fx("hit", target.pos, "#FFD166", 1.2, 0.4);
      this.popup(target.screen.x, target.screen.y - Math.max(24, target.screen.radius) - 8, `+${gain}`, "#3DFFA2", 0.9);
      this.emit({ type: "hit", enemyType: target.type });
      target.painted = false;
      target.paint = 0;
      this.hitTarget(target, dmg);
    }
    // Clear paint on any target that did not get hit (already dead or gone).
    for (const e of s.enemies) {
      if (e.painted) {
        e.painted = false;
        e.paint = 0;
      }
    }
    s.lockFlash = 1;
  }

  private activateOverdrive(): void {
    const s = this.state;
    if (s.phase !== "playing" || s.overdriveTimer > 0 || s.overdrive < 1) return;
    s.overdrive = 0;
    s.overdriveTimer = OVERDRIVE_TIME;
    s.lockFlash = 1;
    this.popup(s.screenW / 2, s.screenH * 0.3, "OVERDRIVE — SLOW TIME · INSTANT PAINT", "#B58CFF", 1.4);
    this.emit({ type: "overdrive" });
  }

  private doDodge(dir: number): void {
    const s = this.state;
    if (s.phase !== "playing" || s.dodgeCooldown > 0 || s.dodgeTimer > 0) return;
    s.dodgeTimer = DODGE_TIME;
    s.dodgeCooldown = DODGE_COOLDOWN;
    s.dodgeDir = dir;
    this.popup(s.screenW / 2, s.screenH * 0.6, "BARREL ROLL", "#22E6FF", 0.5);
    this.emit({ type: "dodge" });
  }

  private doSpecial(): void {
    const s = this.state;
    if (s.phase !== "playing" || s.specialCooldown > 0) return;
    const ac = this.aircraft;
    switch (ac.id) {
      case "valkyrie":
        s.hull = Math.min(s.maxHull, s.hull + 25);
        this.popup(s.screenW / 2, s.screenH * 0.4, "REPAIR BURST  +25 HULL", "#3DFFA2", 1.1);
        break;
      case "thunderbolt":
        s.heavyArmed = true;
        this.popup(s.screenW / 2, s.screenH * 0.4, "HEAVY MISSILE ARMED", "#FF8A3D", 1.1);
        break;
      case "ghost":
        s.dodgeTimer = Math.max(s.dodgeTimer, 4);
        this.popup(s.screenW / 2, s.screenH * 0.4, "PHASE CLOAK — 4 SECONDS", "#3DFFA2", 1.1);
        break;
      case "solaris": {
        const locked =
          s.lock.candidateId !== null ? s.enemies.find((e) => e.id === s.lock.candidateId && e.alive) : undefined;
        const target = locked ?? this.targetAtAim();
        if (!target) {
          this.popup(s.aim.x, s.aim.y - 28, "NO TARGET", "#8CA3C4", 0.6);
          return;
        }
        this.popup(target.screen.x, target.screen.y - 20, "SOLAR BEAM", "#FFD166", 1.0);
        this.fx("explosion", target.pos, "#FFD166", 1.2, 0.4);
        if (s.lock.candidateId === target.id) s.lock.pulse = 1;
        this.hitTarget(target, this.shieldedAmount(target, 3 * ac.damage + s.mods.damage));
        break;
      }
      default:
        break;
    }
    s.specialCooldown = ac.specialCd;
    this.emit({ type: "special" });
  }

  private killEnemy(e: Enemy): void {
    const s = this.state;
    if (!e.alive) return;
    e.alive = false;
    e.painted = false;
    e.paint = 0;
    const def = ENEMIES[e.type];
    s.kills++;
    s.stats.kills++;
    s.stats.killsByType[e.type] = (s.stats.killsByType[e.type] ?? 0) + 1;
    if (this.storyState) {
      const st = this.storyState;
      const beat = st.beats[st.idx];
      if (beat?.kills && e.type !== "convoy" && e.type !== "weakpoint") st.kills++;
    }

    if (e.type === "weakpoint") {
      if (s.boss) s.boss.hp = Math.max(0, s.boss.hp - 1);
    } else if (e.type !== "boss") {
      const counts =
        s.mode !== "campaign" || !this.mission?.killTypes || this.mission.killTypes.includes(e.type);
      if (counts && s.objectiveKills < Math.max(1, s.objectiveTotal)) s.objectiveKills++;
    }

    const big = e.type === "heavy" || e.type === "weakpoint" || e.type === "boss" || e.type === "splitter";
    this.fx("explosion", e.pos, def.color, big ? 2.2 : 1, big ? 0.8 : 0.55);
    if (big) this.popup(e.screen.x, e.screen.y + 28, `${def.label} DOWN`, "#22E6FF", 1.1);
    this.emit({ type: "explosion", enemyType: e.type, big });

    if (s.mods.shieldOnKill > 0 && s.maxShield > 0 && e.type !== "boss") {
      s.shield = Math.min(s.maxShield, s.shield + s.mods.shieldOnKill);
    }

    // Splitter breaks into three small scouts.
    if (e.type === "splitter") {
      this.popup(e.screen.x, e.screen.y - 20, "SPLIT!", "#FFB86B", 0.9);
      for (const off of [-14, 0, 14]) {
        const child = createEnemy(s, "scout", this.nextIdValue(), {
          baseX: e.pos.x + off,
          baseY: e.pos.y + (off === 0 ? 3 : 0),
          z: Math.min(-40, e.pos.z),
          speedMul: 1.2,
        });
        s.enemies.push(child);
      }
    }
  }

  // ------------------------------------------------------------------ helpers

  private popup(x: number, y: number, text: string, color: string, life = 0.9): void {
    this.state.popups.push({ id: this.nextIdValue(), x, y, text, color, age: 0, life });
    if (this.state.popups.length > 28) this.state.popups.splice(0, this.state.popups.length - 28);
  }

  private fx(kind: FxKind, pos: Vec3, color: string, size = 1, life = 0.5): void {
    this.state.fx.push({ id: this.nextIdValue(), kind, pos: cloneVec(pos), color, age: 0, life, size });
    if (this.state.fx.length > 40) this.state.fx.splice(0, this.state.fx.length - 40);
  }

  private ageEffects(dt: number): void {
    const s = this.state;
    for (const f of s.fx) f.age += dt;
    s.fx = s.fx.filter((f) => f.age < f.life);
    for (const p of s.popups) p.age += dt;
    s.popups = s.popups.filter((p) => p.age < p.life);
    if (s.radio) {
      s.radio.age += dt;
      if (s.radio.age >= s.radio.life) s.radio = null;
    }
  }

  // ---------------------------------------------------------------- end game

  private checkEnd(): void {
    const s = this.state;
    if (this.finished || s.phase !== "playing") return;

    if (s.mode === "training") {
      if (s.training && s.training.index >= s.training.total && !s.training.target) {
        this.finish("victory", "Drill complete");
      }
      return;
    }

    if (this.storyState) {
      if (this.storyState.done) {
        this.finish("victory", "Glass Harbour secured");
        return;
      }
      if (s.hull <= 0) {
        this.finish("defeat", "Aircraft destroyed");
        return;
      }
      if (s.timeLimit > 0 && s.timeLeft <= 0) {
        this.finish("defeat", "Time expired");
      }
      return;
    }

    if (s.hull <= 0) {
      this.finish("defeat", "Aircraft destroyed");
      return;
    }

    const isBossMode = s.mode === "boss" || (s.mode === "campaign" && !!this.mission?.boss);
    if (isBossMode) {
      const bossEnemy = s.boss ? s.enemies.find((e) => e.id === s.boss!.id) : undefined;
      if (!bossEnemy || !bossEnemy.alive) {
        this.finish("victory", "Leviathan destroyed");
      } else if (s.timeLimit > 0 && s.timeLeft <= 0) {
        this.finish("defeat", "Time expired");
      }
      return;
    }

    if (s.mode === "survival") {
      if (this.dir.endRequested) {
        this.finish("ended", "Sortie ended");
      }
      return;
    }

    if (s.mode === "campaign" && s.maxAllyHull > 0 && s.allyHull <= 0) {
      this.finish("defeat", "Ally craft lost");
      return;
    }

    if ((s.mode === "rush" || s.mode === "daily") && s.timeLimit > 0 && s.timeLeft <= 0) {
      this.finish("ended", s.mode === "rush" ? "Time up" : "Daily Sortie complete");
      return;
    }

    if (s.targetKills > 0 && s.objectiveKills >= s.targetKills) {
      this.finish("victory", s.mode === "campaign" ? "Mission complete" : "Sector cleared");
      return;
    }

    if (this.dir.endRequested) {
      this.finish("ended", "Sortie ended");
      return;
    }

    if (s.timeLimit > 0 && s.timeLeft <= 0) {
      this.finish("defeat", "Time expired");
    }
  }

  private buildCoach(r: Omit<RunResult, "coach" | "id" | "date" | "training"> & { training?: RunResult["training"] }): string {
    const notes: string[] = [];
    if (r.mode === "training") {
      const avgOff = r.training?.avgOffTargetPx ?? 0;
      const avgStab = r.training?.avgStabilityPx ?? 0;
      if (avgOff > 45) notes.push("Your aim sat far from the target. Try a short recalibration, then keep your head still.");
      else if (avgStab > 32) notes.push("You reached the targets, but your gaze jittered. Use the High smoothing setting and steady your breathing.");
      else notes.push("Clean, steady gaze. Keep this rhythm for ranked play.");
      if (r.avgReactionMs > 1400) notes.push("Reaction time was slow. Scan the screen center and let your eyes jump to the next ring.");
      return notes.join(" ");
    }
    if (r.shots === 0) {
      notes.push("You did not fire. Wait for TARGET LOCKED, then press Space or click.");
    } else if (r.accuracy < 50) {
      notes.push("Many shots went out before the lock ring was full. Fire only when the ring turns cyan.");
    }
    if (r.lockAttempts >= 3 && r.lockSuccess < 55) {
      notes.push("Locks broke often. Hold your gaze inside the brackets until the ring closes.");
    }
    if (r.trackingUptime < 80 && r.lockAttempts > 0) {
      notes.push("Tracking dropped during play. Check the light and keep your face in frame.");
    }
    if (r.avgReactionMs > 2200 && r.avgReactionMs > 0) {
      notes.push("Targets waited long for your gaze. Start your scan from the center of the screen.");
    }
    if (r.outcome !== "victory") {
      notes.push("Short warm-up in Gaze Training helps before the next run.");
    }
    if (notes.length === 0) notes.push("Strong sortie. Your lock timing and accuracy were both solid.");
    return notes.slice(0, 2).join(" ");
  }

  private finish(outcome: Outcome, reason: string): void {
    const s = this.state;
    if (this.finished) return;
    this.finished = true;
    const st = s.stats;
    const accuracy = st.shots > 0 ? (st.hits / st.shots) * 100 : 0;
    const lockSuccess = st.lockAttempts > 0 ? (st.locksCompleted / st.lockAttempts) * 100 : 0;
    const avgReactionMs = mean(st.reactionMs);
    const avgLockMs = mean(st.lockMs);
    const gazeStabilityPx = mean(st.stabilityPx);
    const trackingUptime = st.gazeFrames > 0 ? (st.gazeValidFrames / st.gazeFrames) * 100 : 100;

    let training;
    if (st.training) {
      const t = st.training;
      training = {
        targets: t.targets,
        completed: t.completed,
        missed: Math.max(0, t.targets - t.completed),
        avgReactionMs: mean(t.reactionMs),
        avgOffTargetPx: mean(t.offTargetPx),
        avgStabilityPx: mean(t.stabilityPx),
        reactionMs: t.reactionMs,
      };
    }

    let stars = 0;
    if (s.mode === "campaign" && outcome === "victory" && this.mission) {
      stars = 1;
      if (s.time <= this.mission.parTime) stars++;
      if (accuracy >= 50) stars++;
    }

    let xp = s.xp + (outcome === "victory" ? 100 : outcome === "ended" ? 30 : 25);
    let credits = s.credits + (outcome === "victory" ? 30 : outcome === "ended" ? 10 : 8);
    if (s.mode === "survival") {
      xp += Math.max(0, s.wave - 1) * 40;
      credits += Math.max(0, s.wave - 1) * 10;
    }

    const victory = outcome === "victory";
    const title =
      outcome === "ended"
        ? s.mode === "rush"
          ? "TIME UP"
          : "SORTIE COMPLETE"
        : victory
          ? s.mode === "training"
            ? "DRILL COMPLETE"
            : s.mode === "boss" || this.mission?.boss
              ? "LEVIATHAN DESTROYED"
              : s.mode === "campaign"
                ? this.mission?.story
                  ? "GLASS HARBOUR SECURED"
                  : "MISSION COMPLETE"
                : "SECTOR CLEARED"
          : "SORTIE FAILED";

    let flags: string[] | undefined;
    let debrief: string[] | undefined;
    if (this.storyState) {
      flags = [...this.storyState.flags];
      const jinxDead = flags.includes("jinx-dead");
      debrief = [
        jinxDead
          ? "You saved the ferry. Jinx's name goes on the memorial wall."
          : "You saved Jinx. The ferry and the people on it were lost.",
        "Nightjar flies like the first Sight pilot. Anchor knows more than she says.",
      ];
    }

    const base: Omit<RunResult, "coach" | "id" | "date"> = {
      mode: s.mode,
      missionId: this.mission?.id,
      missionName: this.mission?.name,
      env: s.env,
      outcome,
      title,
      reason,
      score: s.score,
      xp,
      credits,
      accuracy,
      shots: st.shots,
      hits: st.hits,
      lockAttempts: st.lockAttempts,
      locksCompleted: st.locksCompleted,
      lockSuccess,
      avgReactionMs,
      avgLockMs,
      gazeStabilityPx,
      trackingUptime,
      hullRemaining: Math.round(s.hull),
      hullMax: s.maxHull,
      time: s.time,
      wave: s.wave,
      kills: s.kills,
      stars,
      comboMax: s.comboMax,
      aircraft: this.aircraft.name,
      training,
      flags,
      debrief,
    };

    const result: RunResult = {
      ...base,
      coach: this.buildCoach(base),
      id: `r-${Date.now().toString(36)}-${this.rng().toString(36).slice(2, 7)}`,
      date: new Date().toISOString(),
    };
    s.result = result;
    s.phase = "over";
    this.onEnd(result);
  }

  getPhase(): GamePhase {
    return this.state.phase;
  }
}
