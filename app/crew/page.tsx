"use client";

import Link from "next/link";
import { CHARACTERS } from "@/lib/engine/content";
import { useHydrated } from "@/lib/store/useHydrated";
import { useStore } from "@/lib/store/useStore";

function crewLine(id: string, progress: { missions: Record<string, { completed?: boolean }>; flags: Record<string, boolean>; xp: number }): string {
  const m1Done = !!progress.missions.m1?.completed;
  const jinxDead = !!progress.flags["jinx-dead"];
  const jinxSaved = !!progress.flags["jinx-saved"];
  switch (id) {
    case "kestrel":
      if (jinxDead) return "I saved the ferry. I keep hearing Jinx on the radio anyway. Nightjar flies like a mirror of me.";
      if (jinxSaved) return "I saved Jinx. The ferry is gone. I keep seeing the water where it was.";
      return "The Sight is live. Nine lights, and the jet obeys. I can hear the Choir when the radio is quiet.";
    case "anchor":
      if (m1Done) return "You did what I could not, Kestrel. The first Sight pilot is still out there. I will tell you when you are ready.";
      return "Glass Harbour is burning. Launch, scan the convoy, and do not let Jinx fly alone.";
    case "jinx":
      if (jinxDead) return "— radio silent —";
      if (jinxSaved) return "You came back for me. I owe you a wing and a drink. Ask me about the first Sight pilot.";
      return "I'm on your wing, rookie. Try to keep up. If it gets loud, hit E and paint the sky yellow.";
    case "moth":
      if (jinxDead) return "My family is safe in Glass Harbour. Jinx isn't. Come to the hangar and I'll make your jet faster.";
      return "My family lives in the floating city. Every upgrade I bolt on is for them.";
    case "nightjar":
      if (m1Done) return "You fly like he did. Anchor buried the truth. Come find me in orbit.";
      return "Unknown signal. It follows Kestrel's flight pattern exactly.";
    default:
      return "";
  }
}

export default function CrewPage() {
  const hydrated = useHydrated();
  const progress = useStore((s) => s.progress);
  const missions = hydrated ? progress.missions : {};
  const flags = hydrated ? progress.flags ?? {} : {};
  const xp = hydrated ? progress.xp : 0;
  const credits = hydrated ? progress.credits : 0;
  const jinxDead = !!flags["jinx-dead"];
  const doneCount = Object.values(missions).filter((m) => m?.completed).length;

  return (
    <main className="container" style={{ padding: "40px 24px 80px" }}>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Aboard the carrier</div>
      <h1 style={{ marginBottom: 10 }}>The crew room</h1>
      <p className="lead" style={{ marginBottom: 28 }}>
        Talk to the people who fly with you. What they say changes with how you flew, and who you saved.
      </p>

      <div className="grid grid-2" style={{ gap: 16 }}>
        {CHARACTERS.map((c) => {
          const quiet = c.id === "jinx" && jinxDead;
          return (
            <article className="panel crew-card" key={c.id} style={{ borderColor: quiet ? "rgba(255,59,92,0.45)" : undefined }}>
              <img
                src={c.portrait}
                alt={c.name}
                className="portrait portrait-lg"
                style={{ borderColor: quiet ? "#FF3B5C" : c.color, filter: quiet ? "grayscale(1) brightness(0.6)" : undefined }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="mono" style={{ fontSize: 10, letterSpacing: "0.16em", color: c.color }}>{c.role.toUpperCase()}</div>
                <h3 style={{ color: "var(--text)", margin: "4px 0 6px" }}>{c.name}</h3>
                <p className="muted" style={{ fontSize: 14, marginBottom: 8 }}>{c.bio}</p>
                <p className="mono" style={{ fontSize: 12, color: quiet ? "var(--red)" : "var(--yellow)", margin: 0 }}>
                  {hydrated ? crewLine(c.id, { missions, flags, xp }) : "…"}
                </p>
              </div>
            </article>
          );
        })}
      </div>

      <section id="memorial" style={{ marginTop: 44 }}>
        <div className="eyebrow" style={{ marginBottom: 8 }}>Memorial wall</div>
        <h2 style={{ marginBottom: 12 }}>Names we carry</h2>
        <div className="panel memorial">
          {jinxDead ? (
            <div className="row" style={{ alignItems: "center", gap: 18 }}>
              <img src="/assets/portraits/jinx.jpg" alt="Jinx" className="portrait portrait-lg" style={{ filter: "grayscale(1) brightness(0.65)", borderColor: "var(--red)" }} />
              <div>
                <div className="mono" style={{ fontSize: 11, letterSpacing: "0.18em", color: "var(--red)" }}>KILLED IN ACTION · GLASS HARBOUR</div>
                <div style={{ fontFamily: "var(--font-display)", fontSize: 30, letterSpacing: "0.08em" }}>JINX</div>
                <p className="mono" style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>
                  Wingman. Flew beside Kestrel. His radio stays silent now.
                </p>
              </div>
            </div>
          ) : (
            <p className="mono" style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>
              {hydrated && flags["jinx-saved"]
                ? "Jinx's name is not here. You came back for him. Others were lost in his place."
                : "No names yet. Fly Glass Harbour. The sky decides who goes on this wall."}
            </p>
          )}
        </div>
      </section>

      <section style={{ marginTop: 44 }}>
        <div className="eyebrow" style={{ marginBottom: 8 }}>Pilot record</div>
        <div className="grid grid-4" style={{ gap: 12 }}>
          <div className="panel-flat stat-card">
            <div className="k mono muted" style={{ fontSize: 10 }}>XP</div>
            <b className="mono">{xp.toLocaleString()}</b>
          </div>
          <div className="panel-flat stat-card">
            <div className="k mono muted" style={{ fontSize: 10 }}>CREDITS</div>
            <b className="mono">{credits}</b>
          </div>
          <div className="panel-flat stat-card">
            <div className="k mono muted" style={{ fontSize: 10 }}>MISSIONS CLEARED</div>
            <b className="mono">{doneCount} / 6</b>
          </div>
          <div className="panel-flat stat-card">
            <div className="k mono muted" style={{ fontSize: 10 }}>CREW LOST</div>
            <b className="mono" style={{ color: jinxDead ? "var(--red)" : "var(--green)" }}>{jinxDead ? 1 : 0}</b>
          </div>
        </div>
        <div className="overlay-actions" style={{ marginTop: 18 }}>
          <Link href="/play?mode=campaign&mission=m1" className="btn btn-primary btn-sm">Fly Glass Harbour</Link>
          <Link href="/hangar" className="btn btn-ghost btn-sm">Hangar</Link>
          <Link href="/missions" className="btn btn-ghost btn-sm">Simulator &amp; Campaign</Link>
        </div>
      </section>
    </main>
  );
}
