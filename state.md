# PilotSight — State

PilotSight is an eye-tracking aerial shooter that runs in the browser.
Stack: Next.js 16, React 19, TypeScript, Three.js (3D world), Phaser 3 (HUD and input), Zustand (local progress), Tailwind 4, Vitest.
The Python/Pygame version is kept in `legacy-python/`; the web game is in `app/`, `components/`, `lib/`.
Gaze runs fully in the browser: MediaPipe reads face and iris points, a 9-point degree-2 polynomial model maps them to screen pixels, and a One Euro filter smooths the result.
No video leaves the device. Progress and calibration are saved in localStorage (`pilotsight-v1`, `pilotsight-calibration-v1`).
One Phaser loop drives the game. Three.js draws the 3D world on the bottom canvas; Phaser draws a transparent HUD canvas above it.
Shared `GameState` lives in `lib/engine/`; `lib/game/` and `lib/three/` never import each other. A flat 2D view is the fallback when WebGL2 is missing.
Aim works with gaze (eye/head) or mouse. Dwell on targets to paint (up to 4), then press E / right click to release missiles (x1 / x2 / x4 / x8). Hold aim to fill a lock ring, then click / Space to fire the gun.
Fly with WASD, Shift to boost, V to swap chase view and cockpit view. R recenters gaze, A/D roll dodge, Q overdrive, F aircraft special.
Campaign mission 1 is **Glass Harbour**: one story mission in 9 beats (launch, formation, scan, ambush, city chase, choice, carrier boss, Nightjar, crash landing) with character portraits, radio voices and a choice that changes the crew room.
Seven modes: Dogfight, Survival (upgrade cards), Eye Rush, Daily Sortie, Boss Battle, Gaze Training, Campaign (Glass Harbour + 5 more missions).
Ranks, XP, credits, aircraft unlocks, reticle shop, daily challenges, campaign stars, story flags and local bests are saved in the browser. Dev: `npm run dev` on http://127.0.0.1:3000. Checks: `npm run typecheck`, `npx vitest run`, `npm run build` (21 tests pass).

---

## The world and the story

Setting: the seas rose and people live in floating cities. A machine swarm called **the Choir** has taken the sky. You are **Kestrel**, a new Sight pilot. The helmet fires your weapons through your eyes.

Characters (`CHARACTERS` in `lib/engine/content.ts`, portraits in `public/assets/portraits/`):
- **Kestrel** (you) — new Sight pilot; the Sight is slowly letting the Choir see through you.
- **Commander Anchor** — carrier commander; she abandoned the first Sight pilot.
- **Jinx** — wingman; flies beside you, never stops talking; can die if you fail him.
- **Moth** — young mechanic; her family lives in Glass Harbour.
- **Nightjar** — enemy ace who flies exactly like you; is he the first Sight pilot?

### Campaign mission 1 — Glass Harbour (`/play?mode=campaign&mission=m1`)
Story beats come from `STORY_BEATS.m1`. Each beat has its own objective, timed radio lines, spawns and completion rule. A cinematic title banner shows for ~3.5 s at each beat start.
1. **Launch** (6 s): catapult off the carrier. Anchor and Moth introduce the Sight. No enemies.
2. **Formation** (10 s): Jinx flies beside you in 3D; teaches WASD, Shift boost, V view.
3. **Scan** (3 ships): three civilian convoy ships float low on the water; hold your aim on each hull ~1.1 s to scan it. One carries the bomb drone.
4. **Ambush** (8 kills): scouts, fighters and splitters attack. Paint and release.
5. **City Chase** (6 kills): interceptors and fighters between the floating city towers.
6. **The Choice**: Jinx is hit and a ferry is sinking; you can reach only one. Keys 1 / 2 or the overlay buttons. **Save Jinx** → flag `jinx-saved`; **Save the ferry** → flag `jinx-dead` (Jinx's radio goes silent and his name goes on the memorial wall on `/crew`).
7. **Harbour Carrier** (boss): the Choir carrier (boss with shield / exposed / rage phases); break its weak points.
8. **Nightjar** (9 s, quiet): everything dims; Nightjar's black jet slides in beside you and turns your Sight off.
9. **Crash Landing**: hull drops low, cockpit on fire; hold your gaze on 3 breakers to reset them. All 3 → victory.
Result card shows a **debrief** from the choice. RunResult carries `flags` and `debrief`; the store keeps `progress.flags` (version 3).

### Campaign missions 2–6 (Operation First Light)
- **m2 Patrol Intercept** (Dawn, 110 s): destroy 7 fighters; protect an ally craft with 100 hull.
- **m3 Storm Run** (Storm, 80 s): destroy 6 enemies in low visibility.
- **m4 Bomber Hunt** (Desert, 130 s): destroy 3 heavy bombers.
- **m5 The Jammer** (Night, 110 s): destroy 2 jammers; interceptors break locks.
- **m6 Finale: Leviathan** (Orbital, 200 s): destroy the Leviathan boss.
Up to 3 stars per mission: win, time ≤ par time, accuracy ≥ 50%. Mission N+1 unlocks after a win on mission N.

---

## Game Modes — what to do in each

### Dogfight (`/play?mode=dogfight`)
Free combat in Dawn Patrol. 90 s; destroy 12 enemies. Mix: scout, fighter, interceptor, heavy, jammer, stalker, splitter, shield drone. Hull lost on enemy hit. End Sortie is in the pause menu.

### Survival (`/play?mode=survival`)
Endless waves in Storm Front. Each wave `5 + wave * 2` spawns; hull does not reset. Clearing a wave gives `wave * 60` score, +12 hull, and 3 upgrade cards (click or keys 1 / 2 / 3; the world freezes while choosing). Pool: Coolant Loop, Hull Plating, Shield Capacitor, Extra Paint Slot, Missile Rack, Aegis Field, Overclock, Overdrive Core, Twin Barrels, Field Repair.

### Eye Rush (`/play?mode=rush`)
60 s score attack in Desert Canyon with fast spawns. Enter retries on the result card.

### Daily Sortie (`/play?mode=daily`)
Seeded by the UTC date (YYYYMMDD) so all pilots get the same enemy types, positions, shots and drift. Same rules as Dogfight. Best score stored per day under `daily`.

### Boss Battle (`/play?mode=boss`)
Leviathan in Orbital Dusk. 180 s. Shield up (4.5 s) → weak points exposed → shield rising; shoot 3 orbiting weak points. Phase 3 is RAGE; phase 4 adds two escort scouts per cycle. Weak points timing out restores the shield.

### Gaze Training (`/play?mode=training`)
Calm drill, 12 targets (9 fixed spots + 3 random). Hold aim inside the ring 0.55 s. Score per target `100 + round(300 * (1 - avg/(radius*1.6)))`, floor 100. Results show reaction time, off-target error, stability and a coach note.

### Radio comms and voices
`say(speaker, text, life, once)` sets `state.radio` and emits `{type:"radio", speaker, text}`. Gameplay uses Commander Anchor, Jinx, Nightjar, Moth. The HUD draws the radio box in the top-right with the speaker's portrait. `PlayClient` speaks the line with the browser SpeechSynthesis API (different pitch per character) when sound is on.

---

## Enemies and environments

Enemies (`lib/engine/content.ts`):
| Enemy | HP | Lock time | Score | XP | Credits | Damage | Notes |
|---|---|---|---|---|---|---|---|
| Scout | 1 | 0.45 s | 100 | 20 | 5 | 4 | Fast dart, small. |
| Fighter | 2 | 0.7 s | 180 | 35 | 8 | 7 | Twin-engine swept-wing craft. |
| Interceptor | 2 | 0.65 s | 260 | 50 | 12 | 6 | Fast needle, breaks locks. |
| Heavy Bomber | 4 | 1.1 s | 420 | 80 | 20 | 12 | Wide 4-engine bomber, big. |
| Jammer | 3 | 1.0 s | 380 | 70 | 16 | 5 | Ring dish, adds HUD static. |
| Weak point | 2 | 0.85 s | 300 | 40 | 8 | 0 | Orbits boss; lockable only when exposed. |
| Leviathan / Choir carrier | 9 | — | 1500 | 300 | 100 | 10 | Huge carrier model; hit weak points. |
| Stalker | 2 | 0.8 s | 300 | 55 | 14 | 8 | Freezes while your aim rests on it. |
| Splitter | 2 | 0.75 s | 320 | 60 | 14 | 6 | Twin pod; breaks into 3 fast scouts. |
| Shield Drone | 2 | 0.6 s | 280 | 50 | 12 | 3 | Other enemies take half damage while it lives. |
| Convoy ship | 999 | — | 0 | 0 | 0 | 0 | Story only. Not lockable; scan with gaze on the hull. |

Environments (`ENVS`): Dawn Patrol, Night Watch, Storm Front (rain, dense fog, lightning), Desert Canyon (terrain canyon), Orbital Dusk (planet below). Dawn, Night and Storm have an animated ocean shader and a floating city. The 3D models are procedural (no external model files).

Aircraft (`AIRCRAFT`) unlocked by XP:
- Valkyrie MK-I — starter (hull 100, shield 30, damage 1x, retention 300 ms). **Repair Burst** [F, 20 s]: restore 25 hull.
- Thunderbolt — 1,500 XP (hull 115, damage 2x, more heat). **Heavy Missile** [F, 14 s]: next release deals double damage.
- Ghost — 3,000 XP (retention 480 ms). **Phase Cloak** [F, 18 s]: evade all fire 4 s.
- Solaris — 5,000 XP (cooler gun). **Solar Beam** [F, 12 s]: heavy damage to the locked target.

Reticle skins (`RETICLES`, bought with credits on `/hangar`): Classic Ring (free), Halo (120 CR), Diamond (150 CR), Vector Cross (180 CR).

Ranks: Cadet 0, Ensign 500, Wingman 1,500, Flight Lead 3,000, Squadron Leader 5,000, Ace 8,000, Apex 12,000 XP.

---

## Gameplay rules (engine)

- Aim circle: always yellow, always visible (`HudScene`). Lock radius grows with calibration error: > 60 px → ×1.15, > 120 px → ×1.3.
- Lock: TRACKING → ACQUIRING (ring fills while aim stays in the radius) → LOCKED → LOST (short retention grace).
- **Paint**: rest aim on a lockable target 0.3 s to paint it (0.06 s in Overdrive); up to 4 (5 with upgrade), in paint order. Paint decays off-target and resets on wrap.
- **Release** (E / right click): one missile per painted target, uses 1 missile, volley multiplier ×1 / ×2 / ×4 / ×8. Missile damage `2 × aircraft damage`; Heavy Missile doubles it. 3 missiles, reload 1 per 4 s.
- **Gun**: click / Space / held pointer fires. Hits the nearest lockable target under the aim circle; a locked target also counts for gaze aim. Shield Drones halve damage to other enemies. Cooldown 0.16 s; heat rises per shot; at 100% overheat until heat ≤ 30%.
- **Auto-fire**: gaze aim + Auto-fire on → fires by itself only when LOCKED. Mouse aim never auto-fires.
- **Flight** (`state.flight`, `FlightInput`): W/S climb/dive, A/D slide (also barrel roll dodge on press), Shift boosts (camera FOV 62 → 72, faster world). The path moves forward by itself and auto-centers when you release the stick. V toggles `view: "chase" | "cockpit"`. Enemies can still be locked with gaze or mouse.
- **Dodge** (A / D): barrel roll, 0.6 s, cooldown 2.2 s; evades all incoming damage. Also drives the jet roll animation.
- **Overdrive** (Q): clean locks fill the meter (+0.14). At 100% press Q for 6 s of slow time (world 55%) and instant paint.
- **Aircraft special** (F): see aircraft list.
- **Story beats**: `updateStory` runs the beat timeline (timed lines, spawns, scan dwell, breakers, boss check, choice wait). Each beat clears enemies and projectiles. Kill beats count kills in the beat.
- **Radio**: `state.radio = { speaker, text, age, life }`; HUD shows speaker portrait; PlayClient speaks it.
- Damage: shield absorbs first, then hull; shield recharges after 4 s without damage. Camera shake and red edge flash on hit.
- Pause: P / Esc / button / hidden tab. Cleanup on exit: Phaser game, Three.js view (no context loss), camera, audio, speech, session.

---

## UI and look

- Style: dark navy sci-fi HUD. Cyan `#22E6FF`, yellow `#FFD166` (reticle/highlights), green `#3DFFA2`, orange `#FF8A3D`, red `#FF3B5C`, purple `#B58CFF`. Fonts: Orbitron / Rajdhani / JetBrains Mono. Colorblind palette option exists.
- In-game layers: (1) bottom Three.js WebGL canvas — sky shader, animated ocean, desert mountains, floating city, clouds, stars, planet, rain, **player jet in chase view** (banking, engine flames, wing trails, damage smoke), **cockpit interior** model in cockpit view, wingman jet (Jinx orange / Nightjar black-purple), detailed enemy models, huge carrier boss, tracers, explosions, smoke and debris, **UnrealBloom on high quality**, tonemapping; (2) transparent Phaser canvas with HUD; (3) React overlays.
- HUD (`HudScene`):
  - Top left: score, combo.
  - Top center: objective with progress, sub-line (wave, boss HP, timer, story beat timer), lock state; boss/ally bars below.
  - Top right: aim chip; below it the **radio comms box with a 68 px speaker portrait**, name and wrapped text.
  - Bottom left: Hull / Shield / Heat bars.
  - Bottom center: status row (missiles, special, overdrive), story-aware prompt line, auto-fire / view / flight hint line.
  - Bottom right: radar and ALT/SPD.
  - On screen: reticle skins with heat arc and overdrive ring; lock brackets; paint markers; training ring; **story layer**: scan rings with progress, breaker panels with progress and sparks, cinematic beat title banner, dimmed HUD in quiet beats.
- Canvas-only overlays: no black canopy triangles (the cockpit is 3D now); subtle border vignette.

---

## Pages and what each one does

- `/` — Carrier home: animated hero, **"Aboard the carrier"** hub (Hangar, Crew room, Simulator, Memorial wall links), how-it-works, mode cards (Simulator & campaign), privacy, ranks, aircraft, local bests, campaign list, footer.
- `/play` — Preflight overlay (mode, brief, objective, environment, airframe, controls, **Suit up dialogue scene with portraits for story missions**, aim choice, Launch / Calibrate / Missions), then the game, upgrade-card overlay (Survival), **story choice overlay (1 / 2)**, pause overlay (with End Sortie for Dogfight / Survival / Rush / Daily), game-over overlay with debrief, stars, stats, next mission, Retry (Enter). `?mode=`, `&mission=`, `&env=`.
- `/crew` — **Crew room**: all 5 characters with portraits, bios and progress-dependent lines; **Memorial wall** (Jinx's name if `jinx-dead`, silent radio; otherwise a note); pilot record (XP, credits, missions cleared, crew lost) and links.
- `/calibration` — 9-point calibration flow, quality report, aim test; saves model; mean error sets lock radius.
- `/missions` — Standalone mode cards and the 6 campaign missions (Glass Harbour first) with stars and Play links.
- `/dashboard` — Rank, XP, credits, bests, daily challenges with Claim, Pilot Report, recent runs.
- `/hangar` — 4 aircraft with stats, specials, XP locks, equip; Quartermaster reticle shop.
- `/leaderboard` — Local bests per mode and campaign mission.
- `/settings` — Aim source, smoothing, quality, auto fire (gaze aim only, fires on a full lock), sound, volume, camera sway, reduced motion, colorblind palette, HUD scale, aircraft; reset settings/progress; recalibrate.
- `/results` — Full detail of the last run and coach note.
- `/tutorial` — Steps: story, calibrate, aim & paint, release, lock & fire, stay alive, special power, fly the jet, controls.
- `/login` — Guest-mode note local progress.

---

## Components and modules used

- `app/layout.tsx` — root layout, fonts, `Chrome` shell.
- `app/globals.css` — site, overlay, story/crew/carrier styles.
- `components/SiteNav.tsx` — nav (Dashboard, Missions, Hangar, Crew, Leaderboard, Calibrate, Settings), `EyeMark`.
- `components/Chrome.tsx` — page wrapper (hidden on /play, /calibration).
- `components/HeroScene.tsx` — landing 3D hero with 2D fallback.
- `components/PlayClient.tsx` — game host: engine, 3D/2D view, Phaser boot, gaze feed + recenter, mouse input, audio, event sounds, **SpeechSynthesis voices**, upgrade + story choice overlays, preflight suit-up scene, pause, game over with debrief, toast.
- `lib/engine/`:
  - `types.ts` — all types: `GameState`, `FlightData`, `FlightInput`, `WingmanData`, `StoryBeat`, `StoryBeatView`, `StoryScan`, `StoryBreaker`, `StoryChoiceView`, `RenderView`, `GameEvent`, etc.
  - `content.ts` — `CHARACTERS`, `ENEMIES` (11 incl. convoy), `AIRCRAFT`, `ENVS`, `MODES`, `CAMPAIGN` (m1 Glass Harbour), `STORY_BEATS` + `getStoryBeats`, `MODE_SETUP`, `RETICLES`, `RANKS`.
  - `engine.ts` — `GameEngine`: tick, aim, flight (`stepFlight`), paint, release, gun, overdrive, dodge, special, lock, boss, training, waves, upgrade draft, **story beats** (`enterStoryBeat`, `updateStory`, `storyAdvance`, `updateWingman`, `refreshStoryView`, `chooseStoryChoice`), radio, end conditions, results with debrief/flags.
  - `lock.ts` — lock state machine.
  - `ai.ts` — enemy creation, movement, dodge, stalker freeze, convoy hover, acquisition radius.
  - `rng.ts` — per-engine seeded RNG, UTC date seed.
  - `challenges.ts` — daily challenges.
  - `projection.ts` — 3D-to-screen projection.
  - `flatView.ts` — 2D fallback `FlatView`.
- `lib/three/ThreeView.ts` — WebGL2 renderer with composer bloom, jet/wingman/cockpit builders, enemy model builders, carrier boss, water shader, floating city, terrain, clouds, stars, planet, rain, damage smoke pool, fx, debris, adaptive FOV, `webglAvailable()` cache, clean `dispose()` (no context loss).
- `lib/three/heroScene.ts` — landing hero.
- `lib/game/`:
  - `scenes/PlayScene.ts` — game loop: WASD + Shift flight input, Space/pointer fire, right click/E release, A/D dodge, V view, Q overdrive, F special, R recenter, 1/2/3 upgrade / 1/2 story choice, P/Esc pause.
  - `scenes/HudScene.ts` — HUD, story layer, radio with portraits (preloads `/assets/portraits/*.jpg`).
  - `systems/palette.ts`, `systems/radar.ts`.
  - `audio.ts` — Web Audio manager (fire, hit, explosion, lock, hull hit, wave, warning, paint, release, overdrive, dodge, special, radio, music).
  - `session.ts` — React ↔ Phaser session.
- `lib/gaze/` — face, features, regression, oneEuro, tracker, runtime (`GazeAim` + `recenter`), storage.
- `lib/store/useStore.ts` — Zustand persist v3: settings, progress (`flags` added), saveRun (writes story flags), aircraft/reticle equip, reticle buy, claim challenge, reset, migrate.
- `lib/store/useHydrated.ts`.
- `tests/` — `lock.test.ts`, `regression.test.ts`, `engine.test.ts` (paint/release, dodge, overdrive, upgrade cards, training scoring, daily seed, gaze-only auto-fire, **Glass Harbour story flow, choice flags, crash breakers, flight controls**).
- `public/` — `assets/portraits/` (5 JPGs), MediaPipe wasm/models, fire sound. `scripts/`, `legacy-python/`.

---

## Architecture rules and constraints

- Three.js canvas on the bottom; Phaser canvas transparent above; one Phaser loop only.
- `lib/game/` and `lib/three/` do not import each other. Both read `lib/engine/types.ts`.
- Story data is pure content; story runtime lives in the engine; views only read `GameState`.
- 2D fallback when WebGL2 is missing (`FlatView`, notice in HUD). The 3D-only flight view still works through the same `state.flight`.
- No video upload; all webcam processing is in the browser. Speech uses the browser's built-in voice, no network.
- Local guest progress only; no backend or accounts.
- No external 3D model files; all 3D models are built in code. Portraits were generated locally and are stored in `public/assets/portraits/`.

## Known state / not yet verified

- `npm run typecheck`, `npm run build` and 21 Vitest tests pass after the last edits.
- Browser check done in the dev preview: `/play?mode=campaign&mission=m1` preflight shows the Suit-up scene with Moth, Jinx and Anchor portraits; Launch starts the game; the 3D world, HUD, Jinx radio box with portrait, reticle, beat objective and pause overlay load with no console errors.
- Not checked by hand: the full 9-beat playthrough, the choice overlay (1 / 2), scanning rings, breaker reset, carrier boss, wingman jet visuals, cockpit view (V), flight feel, bloom, audio voices, the `/crew` page in the browser, memorial wall after `jinx-dead`.
- Known small limit: HUD panels use fixed positions and overlap in very narrow (portrait) windows; it is designed for landscape desktop play.
- Not done from the suggestion list: fully scripted cutscenes with animated pilots (the visor-eye cut is a radio/banner moment, not a rendered face animation), character walking in the hangar, voiced recorded audio (browser TTS is used), choose-your-own loadout guns/engines on the 3D model, flying inside the carrier core, interior hangar 3D, sandbox physics, shareable result image, accounts and global leaderboard.
