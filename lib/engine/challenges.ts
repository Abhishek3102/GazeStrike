import type { RunResult } from "./types";

export interface ChallengeDef {
  id: string;
  title: string;
  metric: "kills" | "locks" | "runs" | "score";
  target: number;
  reward: number;
}

const POOL: ChallengeDef[] = [
  { id: "kills15", title: "Destroy 15 enemies today", metric: "kills", target: 15, reward: 150 },
  { id: "locks10", title: "Complete 10 locks today", metric: "locks", target: 10, reward: 120 },
  { id: "runs3", title: "Fly 3 sorties today", metric: "runs", target: 3, reward: 150 },
  { id: "score2500", title: "Score 2,500 points today", metric: "score", target: 2500, reward: 200 },
  { id: "kills30", title: "Destroy 30 enemies today", metric: "kills", target: 30, reward: 250 },
  { id: "locks25", title: "Complete 25 locks today", metric: "locks", target: 25, reward: 220 },
  { id: "score5000", title: "Score 5,000 points today", metric: "score", target: 5000, reward: 300 },
  { id: "kills8", title: "Destroy 8 enemies today", metric: "kills", target: 8, reward: 100 },
];

/** Local date as YYYY-MM-DD. */
export function dateKey(d: Date): string {
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Three challenges per local day. Same set for everyone on that day. */
export function dailyChallenges(d: Date = new Date()): ChallengeDef[] {
  const day = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  const start = (day * 3) % POOL.length;
  const out: ChallengeDef[] = [];
  for (let i = 0; i < 3; i++) out.push(POOL[(start + i) % POOL.length]);
  return out;
}

export function challengeProgress(def: ChallengeDef, runs: RunResult[], key: string): number {
  const todays = runs.filter((r) => dateKey(new Date(r.date)) === key);
  switch (def.metric) {
    case "kills":
      return todays.reduce((a, r) => a + r.kills, 0);
    case "locks":
      return todays.reduce((a, r) => a + r.locksCompleted, 0);
    case "runs":
      return todays.length;
    case "score":
      return todays.reduce((a, r) => a + r.score, 0);
  }
}
