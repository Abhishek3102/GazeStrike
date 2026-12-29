// Shared engine types. Phaser systems and the Three.js view both import from here.

export type ModeId = "dogfight" | "survival" | "boss" | "training" | "campaign" | "rush" | "daily";
export type EnemyType =
  | "scout"
  | "fighter"
  | "heavy"
  | "interceptor"
  | "jammer"
  | "weakpoint"
  | "boss"
  | "stalker"
  | "splitter"
  | "shield"
  | "convoy";
export type LockState = "TRACKING" | "ACQUIRING" | "LOCKED" | "LOST";
export type EnvId = "dawn" | "night" | "storm" | "desert" | "orbital";
export type AimSource = "gaze" | "mouse";
export type GamePhase = "playing" | "paused" | "over";
export type Outcome = "victory" | "defeat" | "ended";
export type Quality = "low" | "high";
export type Smoothing = "low" | "medium" | "high";
export type CameraView = "chase" | "cockpit";

export interface FlightData {
  /** ship offset, -1..1 (left/right and down/up) */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** visual bank (radians) */
  roll: number;
  /** smoothed boost, 0..1 */
  boost: number;
  /** barrel roll animation angle (radians) */
  rollAnim: number;
  rollDir: number;
  view: CameraView;
}

export interface WingmanData {
  kind: "jinx" | "nightjar";
  name: string;
  alive: boolean;
  x: number;
  y: number;
  z: number;
  hit: number;
}

export interface StoryScan {
  id: number;
  name: string;
  /** screen position copied from the convoy ship each frame */
  x: number;
  y: number;
  radius: number;
  progress: number;
  done: boolean;
  visible: boolean;
}

export interface StoryBreaker {
  id: number;
  label: string;
  x: number;
  y: number;
  radius: number;
  progress: number;
  done: boolean;
}

export interface StoryChoiceView {
  prompt: string;
  options: { id: string; label: string; desc: string }[];
}

export interface StoryBeatView {
  beatId: string;
  index: number;
  total: number;
  chapter: string;
  title: string;
  subtitle: string;
  objective: string;
  progress: number;
  target: number;
  timer: number;
  scans: StoryScan[];
  breakers: StoryBreaker[];
  choice: StoryChoiceView | null;
  chosen: string | null;
  /** seconds since this beat started (drives the cinematic title banner) */
  bannerAge: number;
  quiet: boolean;
}

/** One beat of a story mission (data lives in content.ts). */
export interface StoryBeat {
  id: string;
  title: string;
  subtitle: string;
  objective: string;
  /** timed beat: advance after this many seconds */
  seconds?: number;
  /** combat beat: advance after this many kills in the beat */
  kills?: number;
  spawnTypes?: EnemyType[];
  spawnInterval?: number;
  maxAlive?: number;
  /** stop spawning after this many spawns in the beat */
  spawnCount?: number;
  scans?: number;
  boss?: boolean;
  choice?: StoryChoiceView;
  breakers?: number;
  wingman?: "jinx" | "nightjar" | "none";
  quiet?: boolean;
  /** radio lines, relative to beat start */
  lines?: { at: number; speaker: string; text: string }[];
  /** extra radio lines after a choice (option id key) */
  choiceLines?: Record<string, { speaker: string; text: string }[]>;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface EnemyDef {
  type: EnemyType;
  label: string;
  hp: number;
  lockTime: number;
  speed: number;
  score: number;
  xp: number;
  credits: number;
  worldRadius: number;
  damage: number;
  fireInterval: number;
  color: string;
}

export interface ScreenPos {
  x: number;
  y: number;
  visible: boolean;
  radius: number;
  dist: number;
}

export interface Enemy {
  id: number;
  type: EnemyType;
  label: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  lockable: boolean;
  pos: Vec3;
  /** screen projection, written by the view each frame */
  screen: ScreenPos;
  spawnTime: number;
  engagedAt: number | null;
  candidateAt: number | null;
  age: number;
  // movement
  baseX: number;
  baseY: number;
  ampX: number;
  ampY: number;
  freq: number;
  phase: number;
  speedMul: number;
  dodge: number;
  dodgeDir: number;
  dodgeOffsetX: number;
  dodgeCooldown: number;
  // combat
  fireTimer: number;
  hitFlash: number;
  // paint & release
  paint: number;
  painted: boolean;
  paintOrder: number;
  // boss / weak point links
  parentId: number | null;
  orbitAngle: number;
  orbitRadius: number;
  orbitSpeed: number;
}

export interface Projectile {
  id: number;
  from: Vec3;
  to: Vec3;
  age: number;
  life: number;
  player: boolean;
  damage: number;
  toAlly: boolean;
}

export type FxKind = "explosion" | "hit" | "muzzle";

export interface Fx {
  id: number;
  kind: FxKind;
  pos: Vec3;
  color: string;
  age: number;
  life: number;
  size: number;
}

export interface Popup {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  life: number;
}

export interface LockTargetInfo {
  id: number;
  x: number;
  y: number;
  radius: number;
  lockTime: number;
  alive: boolean;
  lockable: boolean;
}

export interface LockData {
  state: LockState;
  candidateId: number | null;
  progress: number;
  grace: number;
  retention: number;
  justLocked: boolean;
  justLost: boolean;
  started: boolean;
  pulse: number;
}

export interface AimData {
  x: number;
  y: number;
  valid: boolean;
  confidence: number;
  reason: string;
  source: AimSource;
}

export interface CameraData {
  yaw: number;
  pitch: number;
  roll: number;
  shake: number;
  time: number;
}

export interface BossData {
  id: number;
  name: string;
  phase: "shield" | "exposed" | "rage";
  phaseIndex: number;
  timer: number;
  maxHp: number;
  hp: number;
  weakPointIds: number[];
}

export interface TrainingTarget {
  id: number;
  x: number;
  y: number;
  radius: number;
  spawnedAt: number;
  progress: number;
  offTargetSum: number;
  offTargetSq: number;
  samples: number;
  lockedAt: number | null;
  label: string;
}

export interface TrainingState {
  target: TrainingTarget | null;
  index: number;
  total: number;
  nextIn: number;
  hitFlash: number;
}

export interface TrainingStats {
  targets: number;
  completed: number;
  missed: number;
  reactionMs: number[];
  offTargetPx: number[];
  stabilityPx: number[];
  avgOffTargetPx: number;
  avgStabilityPx: number;
}

export interface RunStats {
  shots: number;
  hits: number;
  lockAttempts: number;
  locksCompleted: number;
  lockBreaks: number;
  reactionMs: number[];
  lockMs: number[];
  stabilityPx: number[];
  gazeFrames: number;
  gazeValidFrames: number;
  kills: number;
  killsByType: Record<string, number>;
  damageTaken: number;
  comboMax: number;
  training?: TrainingStats;
}

export interface TrainingResult {
  targets: number;
  completed: number;
  missed: number;
  avgReactionMs: number;
  avgOffTargetPx: number;
  avgStabilityPx: number;
  reactionMs: number[];
}

export interface RunResult {
  id: string;
  mode: ModeId;
  missionId?: string;
  missionName?: string;
  env: EnvId;
  outcome: Outcome;
  title: string;
  reason: string;
  score: number;
  xp: number;
  credits: number;
  accuracy: number;
  shots: number;
  hits: number;
  lockAttempts: number;
  locksCompleted: number;
  lockSuccess: number;
  avgReactionMs: number;
  avgLockMs: number;
  gazeStabilityPx: number;
  trackingUptime: number;
  hullRemaining: number;
  hullMax: number;
  time: number;
  wave: number;
  kills: number;
  stars: number;
  comboMax: number;
  aircraft: string;
  date: string;
  coach: string;
  training?: TrainingResult;
  /** story flags written to the pilot record (for example "jinx-dead") */
  flags?: string[];
  /** short debrief lines for the result card */
  debrief?: string[];
}

export interface MissionDef {
  id: string;
  index: number;
  name: string;
  brief: string;
  objective: string;
  threat: string;
  env: EnvId;
  timeLimit?: number;
  targetKills?: number;
  allyHull?: number;
  boss?: boolean;
  spawnTypes: EnemyType[];
  spawnInterval: number;
  maxAlive: number;
  parTime: number;
  /** If set, only kills of these types count toward the objective. */
  killTypes?: EnemyType[];
  /** Story mission: phases come from STORY_BEATS[mission.id]. */
  story?: boolean;
}

export interface UpgradeChoice {
  id: string;
  title: string;
  desc: string;
}

export interface RadioLine {
  speaker: string;
  text: string;
  age: number;
  life: number;
}

export interface RunMods {
  cooling: number;
  damage: number;
  heatMul: number;
  shieldOnKill: number;
  overdriveGain: number;
}

export interface ReticleDef {
  id: string;
  name: string;
  price: number;
}

export interface AircraftDef {
  id: string;
  name: string;
  tagline: string;
  specialName: string;
  specialCd: number;
  specialDesc: string;
  hull: number;
  shield: number;
  handling: number;
  damage: number;
  heatPerShot: number;
  cooling: number;
  retentionMs: number;
  unlockXp: number;
  color: string;
}

export interface EnvDef {
  id: EnvId;
  name: string;
  description: string;
  skyTop: string;
  skyBottom: string;
  fog: string;
  fogDensity: number;
  sun: string;
  sunIntensity: number;
  ambient: number;
  terrain: string;
  terrainLine: string;
  cloud: string;
  cloudCount: number;
  stars: boolean;
  rain: boolean;
  planet: boolean;
}

export interface ModeDef {
  id: ModeId;
  name: string;
  tagline: string;
  description: string;
  env: EnvId;
  objective: string;
}

export type GameEvent =
  | { type: "fire"; player: boolean }
  | { type: "hit"; enemyType: EnemyType }
  | { type: "explosion"; enemyType: EnemyType; big: boolean }
  | { type: "lock" }
  | { type: "lockLost" }
  | { type: "acquire"; progress: number }
  | { type: "hullHit" }
  | { type: "wave"; wave: number }
  | { type: "paint"; count: number }
  | { type: "release"; count: number }
  | { type: "overdrive" }
  | { type: "dodge" }
  | { type: "special" }
  | { type: "radio"; speaker?: string; text?: string }
  | { type: "story"; beatId: string; title: string }
  | { type: "choice" }
  | { type: "upgrade" }
  | { type: "warning"; text: string }
  | { type: "ui" };

export interface FlightInput {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  boost: boolean;
}

export interface EngineSettings {
  aircraftId: string;
  autoFire: boolean;
  retentionMs: number;
  quality: Quality;
  swayAllowed: boolean;
  difficulty: number;
  /** mean calibration error in pixels; widens lock radius for weaker calibrations */
  calibErrorPx?: number;
}

export interface GameState {
  mode: ModeId;
  missionId?: string;
  missionName?: string;
  env: EnvId;
  phase: GamePhase;
  time: number;
  timeLimit: number;
  timeLeft: number;
  intermission: number;
  score: number;
  xp: number;
  credits: number;
  combo: number;
  comboTimer: number;
  comboMax: number;
  hull: number;
  maxHull: number;
  shield: number;
  maxShield: number;
  shieldDelay: number;
  heat: number;
  overheating: boolean;
  fireCooldown: number;
  enemies: Enemy[];
  projectiles: Projectile[];
  fx: Fx[];
  popups: Popup[];
  aim: AimData;
  lock: LockData;
  camera: CameraData;
  flight: FlightData;
  wingman: WingmanData | null;
  story: StoryBeatView | null;
  objective: string;
  wave: number;
  radiusScale: number;
  paintSlots: number;
  paintOrder: number;
  missiles: number;
  maxMissiles: number;
  missileTimer: number;
  overdrive: number;
  overdriveTimer: number;
  dodgeTimer: number;
  dodgeCooldown: number;
  dodgeDir: number;
  specialCooldown: number;
  specialMaxCooldown: number;
  specialName: string;
  heavyArmed: boolean;
  upgradeChoices: UpgradeChoice[];
  upgradeWave: number;
  radio: RadioLine | null;
  mods: RunMods;
  kills: number;
  targetKills: number;
  objectiveKills: number;
  objectiveTotal: number;
  allyHull: number;
  maxAllyHull: number;
  boss: BossData | null;
  jammerLevel: number;
  hitFlash: number;
  lowHullFlash: number;
  lockFlash: number;
  evadeFlash: number;
  training: TrainingState | null;
  stats: RunStats;
  result: RunResult | null;
  viewMode: "3d" | "2d";
  screenW: number;
  screenH: number;
  aspect: number;
  aircraftName: string;
  homePoint: { x: number; y: number };
  /** seeded random source for this run (Daily Sortie uses the date seed) */
  rng: () => number;
}

/** The view contract. Three.js (3D) and NullView (2D fallback) implement it. */
export interface RenderView {
  readonly mode: "3d" | "2d";
  render(state: GameState, dt: number): void;
  resize(w: number, h: number): void;
  dispose(): void;
}
