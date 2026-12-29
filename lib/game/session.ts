import type { GameEngine } from "@/lib/engine/engine";
import type { RenderView } from "@/lib/engine/types";

export interface SceneSession {
  engine: GameEngine;
  view: RenderView | null;
  colorblind: boolean;
  autoFire: boolean;
  /** reticle skin id from the Quartermaster shop */
  reticle: string;
  onPause: () => void;
  onRecenter: () => void;
}

let current: SceneSession | null = null;

export function setSession(session: SceneSession | null): void {
  current = session;
}

export function getSession(): SceneSession | null {
  return current;
}
