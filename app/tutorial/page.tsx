"use client";

export default function TutorialPage() {
  return (
    <main className="container" style={{ padding: "40px 24px 80px", maxWidth: 760 }}>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Tutorial</div>
      <h1 style={{ marginBottom: 20 }}>How to play</h1>

      <div className="stack" style={{ gap: 14 }}>
        <div className="panel-flat">
          <div style={{ fontFamily: "var(--font-display)", fontSize: 18, marginBottom: 6 }}>0. The story</div>
          <p className="muted">The seas rose and people live in floating cities. A machine swarm called the Choir has taken the sky. You are Kestrel, a new Sight pilot. Campaign mission 1, Glass Harbour, is one story in many beats: launch, fly with Jinx, scan a civilian convoy, ambush, city chase, a choice, a carrier boss, Nightjar, and a crash landing. Read the crew room page to meet everyone.</p>
        </div>
        <div className="panel-flat">
          <div style={{ fontFamily: "var(--font-display)", fontSize: 18, marginBottom: 6 }}>1. Calibrate</div>
          <p className="muted">Look at 9 points on screen. PilotSight learns where your iris rests on this screen. It stays on your device. Press R during play to recenter if your aim drifts.</p>
        </div>
        <div className="panel-flat">
          <div style={{ fontFamily: "var(--font-display)", fontSize: 18, marginBottom: 6 }}>2. Aim and paint</div>
          <p className="muted">Move your eyes (or the mouse). Rest the yellow circle on a target for a moment to paint it yellow. You can paint up to 4 targets in one sweep.</p>
        </div>
        <div className="panel-flat">
          <div style={{ fontFamily: "var(--font-display)", fontSize: 18, marginBottom: 6 }}>3. Release</div>
          <p className="muted">Press E or right click to send missiles to all painted targets. More targets in one volley means a bigger multiplier: x1, x2, x4, x8.</p>
        </div>
        <div className="panel-flat">
          <div style={{ fontFamily: "var(--font-display)", fontSize: 18, marginBottom: 6 }}>4. Lock and fire</div>
          <p className="muted">Hold aim on a target until the ring closes cyan. Press Space or click to fire the gun. With gaze aim and Auto-fire on, the gun fires by itself only when the lock is complete.</p>
        </div>
        <div className="panel-flat">
          <div style={{ fontFamily: "var(--font-display)", fontSize: 18, marginBottom: 6 }}>5. Stay alive</div>
          <p className="muted">Press A or D to barrel roll and evade incoming fire. Clean locks fill the Overdrive meter: press Q for 6 seconds of slow time and instant paint.</p>
        </div>
        <div className="panel-flat">
          <div style={{ fontFamily: "var(--font-display)", fontSize: 18, marginBottom: 6 }}>6. Special power</div>
          <p className="muted">Each aircraft has its own power on F: Valkyrie repairs hull, Thunderbolt doubles the next volley, Ghost phases out, Solaris fires a beam at the locked target.</p>
        </div>
        <div className="panel-flat">
          <div style={{ fontFamily: "var(--font-display)", fontSize: 18, marginBottom: 6 }}>7. Fly the jet</div>
          <p className="muted">The chase camera shows your jet. W / S climb and dive. A / D slide and barrel roll. Hold Shift to boost (wider view, faster world). Press V to swap between chase view and the cockpit. Your jet smokes when hull is low.</p>
        </div>
        <div className="panel-flat">
          <div style={{ fontFamily: "var(--font-display)", fontSize: 18, marginBottom: 6 }}>Controls</div>
          <p className="muted">WASD: fly. Shift: boost. V: chase / cockpit view. Space / click: gun. E / right click: release missiles. A / D: barrel roll dodge. Q: overdrive. F: aircraft special. R: recenter gaze. P or Esc: pause. In Survival, press 1 / 2 / 3 to pick an upgrade card. In Glass Harbour, press 1 / 2 at the choice.</p>
        </div>
      </div>
    </main>
  );
}
