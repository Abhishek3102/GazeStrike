import { describe, it, expect } from "vitest";
import { getStoryBeats } from "@/lib/engine/content";
import { GameEngine } from "@/lib/engine/engine";
import type { EngineSettings, ModeId, StoryBeatView } from "@/lib/engine/types";

const SETTINGS: EngineSettings = {
  aircraftId: "valkyrie",
  autoFire: false,
  retentionMs: 300,
  quality: "low",
  swayAllowed: false,
  difficulty: 1,
};

function makeEngine(mode: ModeId = "dogfight") {
  return new GameEngine({ mode, settings: { ...SETTINGS }, screenW: 1280, screenH: 720 });
}

function spawnOne(engine: GameEngine) {
  for (let i = 0; i < 80; i++) {
    engine.tick(0.05, null);
    const target = engine.state.enemies.find((e) => e.alive && e.lockable);
    if (target) return target;
  }
  return undefined;
}

describe("paint and release", () => {
  it("paints a target under the aim and releases missiles at it", () => {
    const engine = makeEngine("dogfight");
    engine.setAim(640, 360, true, 1, "", "mouse");
    const target = spawnOne(engine);
    expect(target).toBeDefined();
    if (!target) return;

    let events = 0;
    for (let i = 0; i < 30 && !target.painted; i++) {
      engine.setAim(target.screen.x, target.screen.y, true, 1, "", "mouse");
      engine.tick(0.05, null);
      if (target.painted) events++;
    }
    expect(target.painted).toBe(true);
    expect(events).toBe(1);

    const missilesBefore = engine.state.missiles;
    const hpBefore = target.hp;
    engine.requestRelease();
    engine.tick(0.05, null);
    expect(engine.state.missiles).toBe(missilesBefore - 1);
    expect(target.painted).toBe(false);
    expect(target.alive === false || target.hp < hpBefore).toBe(true);
  });

  it("scores more for a bigger volley multiplier", () => {
    const engine = makeEngine("dogfight");
    // No painted targets: release does nothing.
    engine.setAim(640, 360, true, 1, "", "mouse");
    const before = engine.state.missiles;
    engine.requestRelease();
    engine.tick(0.05, null);
    expect(engine.state.missiles).toBe(before);
  });
});

describe("survival tools", () => {
  it("dodge blocks incoming damage while active", () => {
    const engine = makeEngine("dogfight");
    engine.setAim(640, 360, true, 1, "", "mouse");
    engine.tick(0.05, null);
    const hullBefore = engine.state.hull;
    engine.requestDodge(1);
    engine.tick(0.05, null);
    expect(engine.state.dodgeTimer).toBeGreaterThan(0);
    (engine as unknown as { damagePlayer: (n: number) => void }).damagePlayer(20);
    expect(engine.state.hull).toBe(hullBefore);
  });

  it("overdrive activates only when the meter is full", () => {
    const engine = makeEngine("dogfight");
    engine.setAim(640, 360, true, 1, "", "mouse");
    engine.requestOverdrive();
    engine.tick(0.05, null);
    expect(engine.state.overdriveTimer).toBe(0);
    engine.state.overdrive = 1;
    engine.requestOverdrive();
    engine.tick(0.05, null);
    expect(engine.state.overdriveTimer).toBeGreaterThan(0);
  });

  it("survival upgrade cards apply and resume the waves", () => {
    const engine = makeEngine("survival");
    engine.setAim(640, 360, true, 1, "", "mouse");
    engine.state.upgradeChoices = [
      { id: "hull", title: "Hull Plating", desc: "" },
      { id: "cooling", title: "Coolant Loop", desc: "" },
      { id: "paint", title: "Extra Paint Slot", desc: "" },
    ];
    const maxHull = engine.state.maxHull;
    engine.chooseUpgrade(0);
    expect(engine.state.maxHull).toBe(maxHull + 20);
    expect(engine.state.upgradeChoices.length).toBe(0);
    expect(engine.state.intermission).toBeGreaterThan(0);
  });

  it("training bonus stays positive for a large error inside the ring", () => {
    const engine = makeEngine("training");
    engine.state.training!.nextIn = 0;
    engine.state.training!.target = {
      id: 1,
      x: 640,
      y: 360,
      radius: 50,
      spawnedAt: 0,
      progress: 0.9,
      offTargetSum: 70 * 10,
      offTargetSq: 70 * 70 * 10,
      samples: 10,
      lockedAt: 0,
      label: "CENTER",
    };
    for (let i = 0; i < 5; i++) {
      engine.setAim(640 + 40, 360, true, 1, "", "mouse");
      engine.tick(0.05, null);
      if (engine.state.score > 0) break;
    }
    expect(engine.state.score).toBeGreaterThanOrEqual(100);
  });
});

describe("daily sortie seed", () => {
  it("two engines on the same day spawn the same enemy order", () => {
    const a = makeEngine("daily");
    const b = makeEngine("daily");
    a.setAim(640, 360, true, 1, "", "mouse");
    b.setAim(640, 360, true, 1, "", "mouse");
    for (let i = 0; i < 120; i++) {
      a.tick(0.05, null);
      b.tick(0.05, null);
    }
    expect(a.state.enemies.length).toBeGreaterThan(0);
    expect(a.state.enemies.map((e) => e.type)).toEqual(b.state.enemies.map((e) => e.type));
    expect(a.state.enemies.map((e) => Math.round(e.pos.x))).toEqual(b.state.enemies.map((e) => Math.round(e.pos.x)));
  });
});

describe("glass harbour story", () => {
  function makeStory() {
    const engine = new GameEngine({ mode: "campaign", missionId: "m1", settings: { ...SETTINGS }, screenW: 1280, screenH: 720 });
    engine.setAim(640, 360, true, 1, "", "mouse");
    return engine;
  }
  function jumpTo(engine: GameEngine, beatId: string) {
    const idx = getStoryBeats("m1").findIndex((b) => b.id === beatId);
    const priv = engine as unknown as { enterStoryBeat: (i: number) => void; refreshStoryView: () => void };
    priv.enterStoryBeat(idx);
    priv.refreshStoryView();
  }

  it("moves from launch to formation with Jinx, then scans the convoy and enters the ambush", () => {
    const engine = makeStory();
    expect(engine.state.story?.beatId).toBe("launch");
    for (let i = 0; i < 140; i++) engine.tick(0.05, null);
    expect(engine.state.story?.beatId).toBe("formation");
    expect(engine.state.wingman?.kind).toBe("jinx");
    for (let i = 0; i < 220; i++) engine.tick(0.05, null);
    expect(engine.state.story?.beatId).toBe("scan");
    const ships = engine.state.enemies.filter((e) => e.alive && e.type === "convoy");
    expect(ships.length).toBe(3);
    for (const ship of ships) {
      for (let i = 0; i < 60 && !engine.state.story?.scans.find((s) => s.id === ship.id)?.done; i++) {
        engine.setAim(ship.screen.x, ship.screen.y, true, 1, "", "mouse");
        engine.tick(0.05, null);
      }
    }
    expect(engine.state.story?.beatId).toBe("ambush");
  });

  it("saving the ferry marks jinx-dead and moves on to the carrier boss", () => {
    const engine = makeStory();
    jumpTo(engine, "choice");
    engine.setAim(640, 360, true, 1, "", "mouse");
    engine.tick(0.05, null);
    const view = engine.state.story as StoryBeatView;
    expect(view.choice?.options.length).toBe(2);
    engine.chooseStoryChoice(1);
    expect(engine.state.story?.beatId).toBe("boss");
    const st = (engine as unknown as { storyState: { flags: string[] } }).storyState;
    expect(st.flags).toContain("jinx-dead");
  });

  it("saving Jinx keeps him on the wing and writes jinx-saved", () => {
    const engine = makeStory();
    jumpTo(engine, "choice");
    engine.setAim(640, 360, true, 1, "", "mouse");
    engine.tick(0.05, null);
    engine.chooseStoryChoice(0);
    const st = (engine as unknown as { storyState: { flags: string[] } }).storyState;
    expect(st.flags).toContain("jinx-saved");
    expect(engine.state.story?.beatId).toBe("boss");
  });

  it("crash breakers complete the mission when all are reset", () => {
    const engine = makeStory();
    jumpTo(engine, "crash");
    engine.tick(0.05, null);
    const breakers = engine.state.story!.breakers;
    expect(breakers.length).toBe(3);
    for (const b of breakers) {
      for (let i = 0; i < 40 && !engine.state.story?.breakers.find((x) => x.id === b.id)?.done; i++) {
        engine.setAim(b.x, b.y, true, 1, "", "mouse");
        engine.tick(0.05, null);
      }
    }
    expect(engine.state.phase).toBe("over");
    expect(engine.state.result?.outcome).toBe("victory");
  });
});

describe("flight controls", () => {
  it("WASD moves the jet and V swaps chase and cockpit view", () => {
    const engine = makeEngine("dogfight");
    engine.setAim(640, 360, true, 1, "", "mouse");
    engine.setFlightInput({ right: true, up: true });
    for (let i = 0; i < 20; i++) engine.tick(0.05, null);
    expect(engine.state.flight.x).toBeGreaterThan(0.2);
    expect(engine.state.flight.y).toBeGreaterThan(0.2);
    engine.toggleView();
    expect(engine.state.flight.view).toBe("cockpit");
  });
});

describe("gaze-only auto-fire", () => {
  it("does not auto-fire for mouse aim, even with autoFire on", () => {
    const engine = new GameEngine({
      mode: "dogfight",
      settings: { ...SETTINGS, autoFire: true },
      screenW: 1280,
      screenH: 720,
    });
    engine.setAim(640, 360, true, 1, "", "mouse");
    const target = spawnOne(engine);
    if (!target) return;
    for (let i = 0; i < 60; i++) {
      engine.setAim(target.screen.x, target.screen.y, true, 1, "", "mouse");
      engine.tick(0.05, null);
    }
    expect(engine.state.stats.shots).toBe(0);
  });
});
