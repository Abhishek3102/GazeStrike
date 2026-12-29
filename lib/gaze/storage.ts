import type { CalibrationModel } from "./regression";

const KEY = "pilotsight-calibration-v1";

export function loadCalibration(): CalibrationModel | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const model = JSON.parse(raw) as CalibrationModel;
    if (!model || model.version !== 1 || !Array.isArray(model.wx) || model.wx.length !== 15) return null;
    return model;
  } catch {
    return null;
  }
}

export function saveCalibration(model: CalibrationModel): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(model));
  } catch {
    // storage full or blocked: calibration stays in memory for this session
  }
}

export function clearCalibration(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
