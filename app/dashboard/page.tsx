"use client";

import Link from "next/link";
import { useHydrated } from "@/lib/store/useHydrated";
import { useStore, rankInfo } from "@/lib/store/useStore";
import { MODES } from "@/lib/engine/content";
import { challengeProgress, dailyChallenges, dateKey } from "@/lib/engine/challenges";

export default function DashboardPage() {
  const hydrated = useHydrated();
  const progress = useStore((s) => s.progress);
  const claimChallenge = useStore((s) => s.claimChallenge);
  const xp = hydrated ? progress.xp : 0;
  const credits = hydrated ? progress.credits : 0;
  const rank = rankInfo(xp);
  const recent = hydrated ? progress.recent : [];
  const claimed = hydrated ? progress.claimed ?? {} : {};

  const today = new Date();
  const todayKey = dateKey(today);
  const challenges = dailyChallenges(today).map((def) => {
    const done = challengeProgress(def, recent, todayKey);
    const key = `${todayKey}:${def.id}`;
    return { def, done: Math.min(def.target, done), key, claimed: !!claimed[key] };
  });

  const trend = recent.slice(0, 8);
  const maxReaction = Math.max(1, ...trend.map((r) => r.avgReactionMs));

  return (
    <main className="container" style={{ padding: "40px 24px 80px" }}>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Dashboard</div>
      <h1 style={{ marginBottom: 24 }}>Pilot record</h1>

      <div className="grid grid-3" style={{ gap: 16, marginBottom: 32 }}>
        <div className="panel">
          <div className="mono muted" style={{ fontSize: 10, letterSpacing: "0.16em" }}>RANK</div>
          <div style={{ fontFamily: "var(--font-display)", fontSize: 34, color: "var(--cyan)" }}>{rank.name}</div>
          <div className="mono muted" style={{ fontSize: 11 }}>{xp} XP · {credits} credits</div>
        </div>
        <div className="panel">
          <div className="mono muted" style={{ fontSize: 10, letterSpacing: "0.16em" }}>RUNS</div>
          <div style={{ fontFamily: "var(--font-display)", fontSize: 34 }}>{recent.length}</div>
          <div className="mono muted" style={{ fontSize: 11 }}>recent runs stored</div>
        </div>
        <div className="panel">
          <div className="mono muted" style={{ fontSize: 10, letterSpacing: "0.16em" }}>BESTS</div>
          <div style={{ fontFamily: "var(--font-display)", fontSize: 34 }}>{Object.keys(progress.best).length}</div>
          <div className="mono muted" style={{ fontSize: 11 }}>modes / missions</div>
        </div>
      </div>

      <h2 style={{ marginBottom: 12 }}>Daily challenges</h2>
      <div className="grid grid-3" style={{ gap: 12, marginBottom: 32 }}>
        {challenges.map(({ def, done, key, claimed: isClaimed }) => {
          const complete = done >= def.target;
          return (
            <div className="panel-flat" key={def.id}>
              <div style={{ fontFamily: "var(--font-display)", fontSize: 17 }}>{def.title}</div>
              <div className="mono muted" style={{ fontSize: 11, margin: "6px 0 8px" }}>
                {done} / {def.target} · reward {def.reward} CR
              </div>
              <div style={{ height: 6, background: "rgba(234,244,255,0.1)", marginBottom: 10 }}>
                <div style={{ height: 6, width: `${Math.min(100, (done / def.target) * 100)}%`, background: complete ? "var(--green)" : "var(--cyan)" }} />
              </div>
              {isClaimed ? (
                <span className="mono" style={{ fontSize: 11, color: "var(--green)" }}>CLAIMED</span>
              ) : complete ? (
                <button className="btn btn-primary btn-sm" onClick={() => claimChallenge(key, def.reward)}>
                  Claim +{def.reward} CR
                </button>
              ) : (
                <span className="mono muted" style={{ fontSize: 11 }}>IN PROGRESS</span>
              )}
            </div>
          );
        })}
      </div>

      <h2 style={{ marginBottom: 12 }}>Pilot report</h2>
      <div className="panel" style={{ marginBottom: 32 }}>
        {trend.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Fly a few sorties to see your accuracy and reaction time trend.</p>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            <div className="mono muted" style={{ fontSize: 10, letterSpacing: "0.14em" }}>LAST {trend.length} RUNS · ACCURACY BAR · AVG REACTION</div>
            {trend.map((r) => (
              <div key={r.id} className="row-between" style={{ gap: 12, alignItems: "center" }}>
                <span className="mono" style={{ fontSize: 11, width: 150, flexShrink: 0 }}>
                  {r.mode === "campaign" ? `Campaign · ${r.missionId}` : r.mode}
                </span>
                <div style={{ flex: 1, height: 10, background: "rgba(234,244,255,0.08)" }}>
                  <div style={{ height: 10, width: `${Math.min(100, r.accuracy)}%`, background: "var(--cyan)" }} />
                </div>
                <span className="mono" style={{ fontSize: 11, width: 46, textAlign: "right" }}>{Math.round(r.accuracy)}%</span>
                <div style={{ width: 110, height: 10, background: "rgba(234,244,255,0.08)" }}>
                  <div style={{ height: 10, width: `${Math.min(100, (r.avgReactionMs / maxReaction) * 100)}%`, background: r.avgReactionMs > 0 && r.avgReactionMs < 1200 ? "var(--green)" : "var(--yellow)" }} />
                </div>
                <span className="mono muted" style={{ fontSize: 11, width: 62, textAlign: "right" }}>
                  {r.avgReactionMs > 0 ? `${Math.round(r.avgReactionMs)} ms` : "—"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <h2 style={{ marginBottom: 12 }}>Mode bests</h2>
      <div className="grid grid-2" style={{ gap: 12, marginBottom: 32 }}>
        {MODES.map((m) => (
          <div className="panel-flat" key={m.id}>
            <div className="row-between">
              <span style={{ fontFamily: "var(--font-display)", fontSize: 18 }}>{m.name}</span>
              <span className="mono" style={{ color: "var(--cyan)" }}>{progress.best[m.id] ?? 0}</span>
            </div>
            <div className="mono muted" style={{ fontSize: 11, marginTop: 4 }}>{m.tagline}</div>
          </div>
        ))}
      </div>

      <h2 style={{ marginBottom: 12 }}>Recent runs</h2>
      {recent.length === 0 ? (
        <div className="panel-flat">
          <p className="muted">No runs yet. <Link href="/play" className="mono" style={{ color: "var(--cyan)" }}>Play now</Link>.</p>
        </div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {recent.map((r) => (
            <div className="panel-flat" key={r.id}>
              <div className="row-between">
                <span className="mono" style={{ fontSize: 12 }}>{r.mode === "campaign" ? `Campaign · ${r.missionName}` : r.mode.toUpperCase()}</span>
                <span className="mono" style={{ color: "var(--cyan)" }}>{r.score}</span>
              </div>
              <div className="mono muted" style={{ fontSize: 10, marginTop: 4 }}>
                {r.outcome} · acc {Math.round(r.accuracy)}% · kills {r.kills} · {r.date}
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
