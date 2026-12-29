"use client";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { AIRCRAFT, CAMPAIGN, RETICLES, rankForXp } from "@/lib/engine/content";
import type { AimSource, Quality, RunResult, Smoothing } from "@/lib/engine/types";

export interface Settings {
  aimSource: AimSource;
  smoothing: Smoothing;
  autoFire: boolean;
  quality: Quality;
  sound: boolean;
  volume: number;
  reducedMotion: boolean;
  cameraSway: boolean;
  aircraftId: string;
  colorblind: boolean;
  hudScale: number;
}

export const DEFAULT_SETTINGS: Settings = {
  aimSource: "mouse",
  smoothing: "medium",
  autoFire: false,
  quality: "high",
  sound: true,
  volume: 0.6,
  reducedMotion: false,
  cameraSway: true,
  aircraftId: "valkyrie",
  colorblind: false,
  hudScale: 1,
};

export interface MissionProgress {
  stars: number;
  best: number;
  completed: boolean;
}

export interface ProgressState {
  xp: number;
  credits: number;
  best: Record<string, number>;
  missions: Record<string, MissionProgress>;
  recent: RunResult[];
  lastResult: RunResult | null;
  ownedReticles: string[];
  reticle: string;
  claimed: Record<string, boolean>;
  /** story flags (for example "jinx-dead") for the crew room and memorial wall */
  flags: Record<string, boolean>;
}

const EMPTY_PROGRESS: ProgressState = {
  xp: 0,
  credits: 0,
  best: {},
  missions: {},
  recent: [],
  lastResult: null,
  ownedReticles: ["classic"],
  reticle: "classic",
  claimed: {},
  flags: {},
};

export interface SaveSummary {
  newBest: boolean;
  unlockedMission: string | null;
}

interface StoreState {
  settings: Settings;
  progress: ProgressState;
  hasHydrated: boolean;
  setHasHydrated: (v: boolean) => void;
  setSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  resetSettings: () => void;
  saveRun: (result: RunResult) => SaveSummary;
  equipAircraft: (id: string) => boolean;
  buyReticle: (id: string) => boolean;
  equipReticle: (id: string) => void;
  claimChallenge: (key: string, reward: number) => boolean;
  resetProgress: () => void;
}

export function isAircraftUnlocked(id: string, xp: number): boolean {
  const ac = AIRCRAFT.find((a) => a.id === id);
  if (!ac) return false;
  return xp >= ac.unlockXp;
}

export function bestKey(mode: string, missionId?: string): string {
  return mode === "campaign" && missionId ? `campaign:${missionId}` : mode;
}

export function isMissionUnlocked(index: number, missions: Record<string, MissionProgress>): boolean {
  if (index <= 0) return true;
  const prev = CAMPAIGN[index - 1];
  if (!prev) return true;
  return !!missions[prev.id]?.completed;
}

export const useStore = create<StoreState>()(
  persist(
    (set, get) => ({
      settings: { ...DEFAULT_SETTINGS },
      progress: { ...EMPTY_PROGRESS },
      hasHydrated: false,
      setHasHydrated: (v) => set({ hasHydrated: v }),
      setSetting: (key, value) => set((st) => ({ settings: { ...st.settings, [key]: value } })),
      resetSettings: () => set({ settings: { ...DEFAULT_SETTINGS } }),
      saveRun: (result) => {
        const st = get();
        const prev = st.progress;
        const key = bestKey(result.mode, result.missionId);
        const prevBest = prev.best[key] ?? 0;
        const newBest = result.score > prevBest;
        const best: Record<string, number> = { ...prev.best, [key]: Math.max(prevBest, result.score) };

        let missions = prev.missions;
        let unlockedMission: string | null = null;
        if (result.mode === "campaign" && result.missionId) {
          const old = missions[result.missionId] ?? { stars: 0, best: 0, completed: false };
          const wasDone = old.completed;
          missions = {
            ...missions,
            [result.missionId]: {
              stars: Math.max(old.stars, result.stars),
              best: Math.max(old.best, result.score),
              completed: wasDone || result.outcome === "victory",
            },
          };
          if (!wasDone && result.outcome === "victory") {
            const idx = CAMPAIGN.findIndex((m) => m.id === result.missionId);
            const next = CAMPAIGN[idx + 1];
            if (next) unlockedMission = next.id;
          }
        }

        const recent = [result, ...prev.recent].slice(0, 25);
        let flags = prev.flags ?? {};
        if (result.flags && result.flags.length > 0) {
          flags = { ...flags };
          for (const f of result.flags) flags[f] = true;
        }
        set({
          progress: {
            ...prev,
            xp: prev.xp + result.xp,
            credits: prev.credits + result.credits,
            best,
            missions,
            recent,
            lastResult: result,
            flags,
          },
        });
        return { newBest, unlockedMission };
      },
      equipAircraft: (id) => {
        const st = get();
        if (!isAircraftUnlocked(id, st.progress.xp)) return false;
        set({ settings: { ...st.settings, aircraftId: id } });
        return true;
      },
      buyReticle: (id) => {
        const st = get();
        const item = RETICLES.find((r) => r.id === id);
        if (!item) return false;
        const prev = st.progress;
        const owned = prev.ownedReticles ?? ["classic"];
        if (owned.includes(id)) return false;
        if (prev.credits < item.price) return false;
        set({ progress: { ...prev, credits: prev.credits - item.price, ownedReticles: [...owned, id] } });
        return true;
      },
      equipReticle: (id) => {
        const st = get();
        if (!(st.progress.ownedReticles ?? ["classic"]).includes(id)) return;
        set({ progress: { ...st.progress, reticle: id } });
      },
      claimChallenge: (key, reward) => {
        const st = get();
        const prev = st.progress;
        const claimed = prev.claimed ?? {};
        if (claimed[key]) return false;
        set({ progress: { ...prev, credits: prev.credits + reward, claimed: { ...claimed, [key]: true } } });
        return true;
      },
      resetProgress: () => set({ progress: { ...EMPTY_PROGRESS } }),
    }),
    {
      name: "pilotsight-v1",
      version: 3,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ settings: state.settings, progress: state.progress }),
      migrate: (persisted) => {
        const st = (persisted ?? {}) as { settings?: Settings; progress?: Partial<ProgressState> };
        const p = st.progress ?? {};
        return {
          ...st,
          progress: {
            ...EMPTY_PROGRESS,
            ...p,
            ownedReticles: p.ownedReticles ?? ["classic"],
            reticle: p.reticle ?? "classic",
            claimed: p.claimed ?? {},
            flags: p.flags ?? {},
          },
        } as never;
      },
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    }
  )
);

export function rankInfo(xp: number) {
  return rankForXp(xp);
}
