"use client";

import * as Phaser from "phaser";
import type { GameEngine } from "@/lib/engine/engine";
import type { RenderView } from "@/lib/engine/types";
import { getSession } from "../session";
import { drawFlatBackground } from "../systems/radar";
import { palette } from "../systems/palette";

/**
 * Phaser scene that owns the one and only game loop.
 * Each frame: engine.tick(dt, threeView) -> view draws the 3D world and projects targets
 * -> engine runs lock / weapons -> HudScene draws the HUD above it.
 * Nothing here imports Three.js. The view is passed through the scene session.
 */
export class PlayScene extends Phaser.Scene {
  private engine!: GameEngine;
  private view: RenderView | null = null;
  private bg!: Phaser.GameObjects.Graphics;
  private space: Phaser.Input.Keyboard.Key | null = null;
  private pKey: Phaser.Input.Keyboard.Key | null = null;
  private escKey: Phaser.Input.Keyboard.Key | null = null;
  private eKey: Phaser.Input.Keyboard.Key | null = null;
  private aKey: Phaser.Input.Keyboard.Key | null = null;
  private dKey: Phaser.Input.Keyboard.Key | null = null;
  private qKey: Phaser.Input.Keyboard.Key | null = null;
  private fKey: Phaser.Input.Keyboard.Key | null = null;
  private rKey: Phaser.Input.Keyboard.Key | null = null;
  private oneKey: Phaser.Input.Keyboard.Key | null = null;
  private twoKey: Phaser.Input.Keyboard.Key | null = null;
  private threeKey: Phaser.Input.Keyboard.Key | null = null;
  private wKey: Phaser.Input.Keyboard.Key | null = null;
  private sKey: Phaser.Input.Keyboard.Key | null = null;
  private shiftKey: Phaser.Input.Keyboard.Key | null = null;
  private vKey: Phaser.Input.Keyboard.Key | null = null;

  constructor() {
    super({ key: "Play" });
  }

  create(): void {
    const session = getSession();
    if (!session) return;
    this.engine = session.engine;
    this.view = session.view;
    const pal = palette(session.colorblind);

    this.bg = this.add.graphics().setDepth(0);
    this.cameras.main.setBackgroundColor("rgba(0,0,0,0)");

    const kb = this.input.keyboard;
    if (kb) {
      const K = Phaser.Input.Keyboard.KeyCodes;
      this.space = kb.addKey(K.SPACE);
      this.pKey = kb.addKey(K.P);
      this.escKey = kb.addKey(K.ESC);
      this.eKey = kb.addKey(K.E);
      this.aKey = kb.addKey(K.A);
      this.dKey = kb.addKey(K.D);
      this.qKey = kb.addKey(K.Q);
      this.fKey = kb.addKey(K.F);
      this.rKey = kb.addKey(K.R);
      this.oneKey = kb.addKey(K.ONE);
      this.twoKey = kb.addKey(K.TWO);
      this.threeKey = kb.addKey(K.THREE);
      this.wKey = kb.addKey(K.W);
      this.sKey = kb.addKey(K.S);
      this.shiftKey = kb.addKey(K.SHIFT);
      this.vKey = kb.addKey(K.V);
    }

    // Fire on click / tap. Right click releases missiles. Mouse aim is fed to the engine by the React bridge.
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (this.engine.state.phase !== "playing") return;
      if (pointer.rightButtonDown()) this.engine.requestRelease();
      else this.engine.requestFire();
    });

    this.scale.on("resize", this.onResize, this);
    this.events.once("shutdown", () => {
      this.scale.off("resize", this.onResize, this);
    });

    // HUD runs as a scene above this and reads the same shared state.
    this.scene.launch("Hud");

    // Make sure the flat fallback clears on first frame.
    drawFlatBackground(this.bg, this.engine.state, this.scale.width, this.scale.height, pal);
  }

  private onResize = (size: Phaser.Structs.Size): void => {
    this.engine.resize(size.width, size.height);
    this.view?.resize(size.width, size.height);
  };

  private justDown(key: Phaser.Input.Keyboard.Key | null): boolean {
    return !!key && Phaser.Input.Keyboard.JustDown(key);
  }

  update(_time: number, delta: number): void {
    const engine = this.engine;
    if (!engine) return;
    const s = engine.state;
    const session = getSession();

    if (s.phase === "playing") {
      // Flight stick: WASD moves the jet, Shift boosts, V swaps the camera.
      const choiceOpen = !!s.story?.choice;
      engine.setFlightInput({
        left: !choiceOpen && !!this.aKey?.isDown,
        right: !choiceOpen && !!this.dKey?.isDown,
        up: !choiceOpen && !!this.wKey?.isDown,
        down: !choiceOpen && !!this.sKey?.isDown,
        boost: !choiceOpen && !!this.shiftKey?.isDown,
      });

      // Upgrade cards (survival): keys 1 / 2 / 3 pick a card. Story choice: 1 / 2.
      if (s.upgradeChoices.length > 0) {
        if (this.justDown(this.oneKey)) engine.chooseUpgrade(0);
        else if (this.justDown(this.twoKey)) engine.chooseUpgrade(1);
        else if (this.justDown(this.threeKey)) engine.chooseUpgrade(2);
      } else if (choiceOpen) {
        if (this.justDown(this.oneKey)) engine.chooseStoryChoice(0);
        else if (this.justDown(this.twoKey)) engine.chooseStoryChoice(1);
      } else {
        if (this.space?.isDown) engine.requestFire();
        if (this.input.activePointer.isDown && !this.input.activePointer.rightButtonDown()) engine.requestFire();
        if (this.justDown(this.eKey)) engine.requestRelease();
        if (this.justDown(this.aKey)) engine.requestDodge(-1);
        if (this.justDown(this.dKey)) engine.requestDodge(1);
        if (this.justDown(this.vKey)) engine.toggleView();
        if (this.justDown(this.qKey)) engine.requestOverdrive();
        if (this.justDown(this.fKey)) engine.requestSpecial();
        if (this.justDown(this.rKey)) session?.onRecenter();
      }
      if (this.justDown(this.pKey) || this.justDown(this.escKey)) {
        session?.onPause();
      }
    }

    // One tick: systems -> view (3D) -> lock/weapons.
    engine.tick(delta / 1000, this.view);

    if (s.viewMode === "2d") {
      const pal = palette(session?.colorblind ?? false);
      drawFlatBackground(this.bg, s, this.scale.width, this.scale.height, pal);
    } else if (this.bg.commandBuffer.length > 0) {
      this.bg.clear();
    }
  }
}
