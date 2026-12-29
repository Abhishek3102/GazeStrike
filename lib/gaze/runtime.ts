"use client";

import { OneEuroFilter, smoothingParams } from "./oneEuro";
import { predict, type CalibrationModel } from "./regression";
import { GazeTracker, type GazeSample } from "./tracker";
import type { Smoothing } from "@/lib/engine/types";

export interface AimReading {
  x: number;
  y: number;
  valid: boolean;
  confidence: number;
  reason: string;
  /** true when the aim comes from a live gaze model */
  gaze: boolean;
  fps: number;
}

/**
 * Turns a saved calibration model + live camera samples into a stable screen point.
 * One Euro filter on X and Y, outlier rejection and confidence gating.
 */
export class GazeAim {
  readonly tracker = new GazeTracker();
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;
  private model: CalibrationModel;
  private reading: AimReading = {
    x: 0,
    y: 0,
    valid: false,
    confidence: 0,
    reason: "Starting camera",
    gaze: true,
    fps: 0,
  };
  private lastAccepted: { x: number; y: number; t: number } | null = null;
  private offsetX = 0;
  private offsetY = 0;

  constructor(model: CalibrationModel, smoothing: Smoothing) {
    this.model = model;
    const p = smoothingParams(smoothing);
    this.fx = new OneEuroFilter(p.minCutoff, p.beta);
    this.fy = new OneEuroFilter(p.minCutoff, p.beta);
    this.tracker.setListener(this.onSample);
  }

  async start(video: HTMLVideoElement): Promise<void> {
    await this.tracker.start(video);
  }

  stop(): void {
    this.tracker.stop();
    this.tracker.setListener(null);
  }

  getAim(): AimReading {
    return this.reading;
  }

  getConfidence(): number {
    return this.reading.confidence;
  }

  /**
   * Quick recenter (R): move the current gaze point to the screen center.
   * The shift is limited to 15% of the screen so it cannot run away.
   */
  recenter(): boolean {
    if (typeof window === "undefined" || !this.reading.valid) return false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const limX = vw * 0.15;
    const limY = vh * 0.15;
    this.offsetX = Math.max(-limX, Math.min(limX, this.offsetX + vw / 2 - this.reading.x));
    this.offsetY = Math.max(-limY, Math.min(limY, this.offsetY + vh / 2 - this.reading.y));
    return true;
  }

  private onSample = (sample: GazeSample): void => {
    const vw = typeof window !== "undefined" ? window.innerWidth : this.model.screenW;
    const vh = typeof window !== "undefined" ? window.innerHeight : this.model.screenH;

    if (!sample.ok || !sample.features || sample.blink) {
      this.reading = {
        ...this.reading,
        valid: false,
        confidence: sample.confidence,
        reason: sample.reason,
        fps: sample.fps,
      };
      return;
    }

    const t = sample.timestamp / 1000;
    const rawX = predict(this.model.wx, sample.features);
    const rawY = predict(this.model.wy, sample.features);

    // Outlier rejection: drop huge single-frame jumps.
    const diag = Math.hypot(vw, vh);
    if (this.lastAccepted) {
      const jump = Math.hypot(rawX - this.lastAccepted.x, rawY - this.lastAccepted.y);
      if (jump > diag * 0.35 && t - this.lastAccepted.t < 0.5) {
        this.reading = {
          ...this.reading,
          valid: false,
          confidence: sample.confidence * 0.6,
          reason: "Gaze jump — hold steady",
          fps: sample.fps,
        };
        return;
      }
    }
    this.lastAccepted = { x: rawX, y: rawY, t };

    const sx = rawX * (vw / this.model.screenW);
    const sy = rawY * (vh / this.model.screenH);
    const x = this.fx.filter(sx, t) - this.offsetX;
    const y = this.fy.filter(sy, t) - this.offsetY;
    this.reading = {
      x: Math.max(0, Math.min(vw, x)),
      y: Math.max(0, Math.min(vh, y)),
      valid: true,
      confidence: sample.confidence,
      reason: "Tracking",
      gaze: true,
      fps: sample.fps,
    };
  };
}
