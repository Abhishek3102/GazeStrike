"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GazeTracker, type GazeSample } from "@/lib/gaze/tracker";
import { fitCalibration, type CalibrationModel, type CalibrationSample } from "@/lib/gaze/regression";
import { saveCalibration } from "@/lib/gaze/storage";
import { GazeAim } from "@/lib/gaze/runtime";
import { useStore } from "@/lib/store/useStore";
import { useHydrated } from "@/lib/store/useHydrated";

type Step = "intro" | "face" | "calibrating" | "quality" | "aimtest" | "done";
type CollectPhase = "countdown" | "collect" | "moving";

const POINTS = [
  { x: 0.1, y: 0.1 },
  { x: 0.5, y: 0.1 },
  { x: 0.9, y: 0.1 },
  { x: 0.1, y: 0.5 },
  { x: 0.5, y: 0.5 },
  { x: 0.9, y: 0.5 },
  { x: 0.1, y: 0.9 },
  { x: 0.5, y: 0.9 },
  { x: 0.9, y: 0.9 },
];

const SAMPLES_PER_POINT = 45;
const COUNTDOWN_MS = 900;

function sleep(ms: number) {
  return new Promise<void>((r) => window.setTimeout(r, ms));
}

function dotPos(i: number, elapsed: number, w: number, h: number) {
  if (i === 0) {
    const a = elapsed * 1.5;
    return { x: w * 0.5 + Math.cos(a) * w * 0.16, y: h * 0.5 + Math.sin(a) * w * 0.1 };
  }
  if (i === 1) {
    const k = (elapsed % 2.4) / 2.4;
    const tri = k < 0.5 ? k * 2 : 2 - k * 2;
    return { x: w * (0.24 + 0.52 * tri), y: h * 0.3 };
  }
  return { x: w * 0.5 + Math.sin(elapsed * 2.0) * w * 0.14, y: h * 0.68 + Math.cos(elapsed * 1.6) * h * 0.1 };
}

export default function CalibrationPage() {
  const router = useRouter();
  const hydrated = useHydrated();
  const [returnTo, setReturnTo] = useState("/play");
  const [step, setStep] = useState<Step>("intro");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sample, setSample] = useState<GazeSample | null>(null);
  const [hidePreview, setHidePreview] = useState(false);

  const [pointIndex, setPointIndex] = useState(0);
  const [phase, setPhase] = useState<CollectPhase>("countdown");
  const [collected, setCollected] = useState(0);
  const [model, setModel] = useState<CalibrationModel | null>(null);

  const [aimDot, setAimDot] = useState<{ x: number; y: number } | null>(null);
  const [aimPos, setAimPos] = useState<{ x: number; y: number; valid: boolean } | null>(null);
  const [aimTest, setAimTest] = useState<{ index: number; errors: number[]; done: boolean }>({ index: 0, errors: [], done: false });

  const videoRef = useRef<HTMLVideoElement>(null);
  const trackerRef = useRef<GazeTracker | null>(null);
  const aimRef = useRef<GazeAim | null>(null);
  const latestRef = useRef<GazeSample | null>(null);
  const calibRunRef = useRef(0);

  const points = useMemo(() => POINTS, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("return");
    if (q && q.startsWith("/play")) setReturnTo(q);
  }, []);

  // Stop all camera use when leaving the page.
  useEffect(() => {
    return () => {
      calibRunRef.current++;
      trackerRef.current?.stop();
      aimRef.current?.stop();
      trackerRef.current = null;
    };
  }, []);

  const samplesRef = useRef<CalibrationSample[]>([]);

  useEffect(() => {
    if (step === "face") {
      setHidePreview(false);
    }
  }, [step]);

  // ----------------------------------------------------------- camera start
  // Start the camera when the face-check step is active.
  useEffect(() => {
    if (step !== "face" || !starting) return;
    const tracker = trackerRef.current ?? new GazeTracker();
    trackerRef.current = tracker;
    tracker.setListener((s) => {
      latestRef.current = s;
      setSample(s);
    });
    let cancelled = false;
    (async () => {
      try {
        if (!videoRef.current) throw new Error("Video element is missing.");
        if (!tracker.isRunning) await tracker.start(videoRef.current);
        if (cancelled) return;
        setStarting(false);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        let hint = msg;
        if (/permission|denied|notallowed/i.test(msg)) hint = "Camera permission was denied. Allow the camera in your browser, then try again.";
        else if (/notfound|devicesnotfound|no camera/i.test(msg)) hint = "No camera was found. You can still play with mouse aim.";
        else if (/notreadable|track/i.test(msg)) hint = "The camera is busy in another app. Close that app, then try again.";
        setError(hint);
        setStep("intro");
        setStarting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [step, starting]);

  const startCamera = useCallback(async () => {
    setError(null);
    setStarting(true);
    setStep("face");
  }, []);

  const useMouseAim = useCallback(() => {
    useStore.getState().setSetting("aimSource", "mouse");
    router.push(returnTo);
  }, [router, returnTo]);

  // -------------------------------------------------------- 9-point sampling
  const startCalibration = useCallback(() => {
    samplesRef.current = [];
    calibRunRef.current++;
    const runId = calibRunRef.current;
    setError(null);
    setCollected(0);
    setPointIndex(0);
    setPhase("countdown");
    setStep("calibrating");

    const w = window.innerWidth;
    const h = window.innerHeight;

    (async () => {
      for (let i = 0; i < points.length; i++) {
        if (runId !== calibRunRef.current) return;
        const sx = points[i].x * w;
        const sy = points[i].y * h;
        setPointIndex(i);
        setCollected(0);
        setPhase("countdown");
        await sleep(COUNTDOWN_MS);
        if (runId !== calibRunRef.current) return;

        setPhase("collect");
        let got = 0;
        let waitStart = performance.now();
        while (got < SAMPLES_PER_POINT) {
          await sleep(32);
          if (runId !== calibRunRef.current) return;
          const s = latestRef.current;
          if (s && s.ok && s.features && !s.blink) {
            samplesRef.current.push({ features: s.features, sx, sy, point: i });
            got++;
            setCollected(got);
            waitStart = performance.now();
          } else if (performance.now() - waitStart > 6000) {
            setError("Tracking was lost for too long. Fix your position and light, then start again.");
            setStep("face");
            return;
          }
        }
        setPhase("moving");
        await sleep(320);
      }
      if (runId !== calibRunRef.current) return;

      const positions = points.map((p) => ({ x: p.x * w, y: p.y * h }));
      const fitted = fitCalibration(samplesRef.current, w, h, positions);
      saveCalibration(fitted);
      setModel(fitted);
      setStep("quality");
    })();
  }, [points]);

  const retryCalibration = useCallback(() => {
    setModel(null);
    startCalibration();
  }, [startCalibration]);

  // ---------------------------------------------------------------- aim test
  useEffect(() => {
    if (step !== "aimtest" || !model) return;
    let cancelled = false;
    setAimTest({ index: 0, errors: [], done: false });
    setAimDot(dotPos(0, 0, window.innerWidth, window.innerHeight));
    setAimPos(null);

    trackerRef.current?.stop();
    const gaze = new GazeAim(model, useStore.getState().settings.smoothing);
    aimRef.current = gaze;
    if (videoRef.current) {
      gaze.start(videoRef.current).catch((err) => {
        console.warn("Aim test camera failed", err);
      });
    }

    let idx = 0;
    let start = performance.now();
    let sum = 0;
    let count = 0;
    const errors: number[] = [];

    const timer = window.setInterval(() => {
      if (cancelled) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const el = (performance.now() - start) / 1000;
      const d = dotPos(idx, el, w, h);
      setAimDot(d);
      const a = gaze.getAim();
      setAimPos({ x: a.x, y: a.y, valid: a.valid });
      if (a.valid) {
        sum += Math.hypot(a.x - d.x, a.y - d.y);
        count++;
      }
      if (el >= 4) {
        errors.push(count > 0 ? sum / count : 0);
        idx++;
        sum = 0;
        count = 0;
        start = performance.now();
        if (idx >= 3) {
          window.clearInterval(timer);
          gaze.stop();
          aimRef.current = null;
          setAimTest({ index: 3, errors: [...errors], done: true });
        } else {
          setAimTest({ index: idx, errors: [...errors], done: false });
        }
      }
    }, 33);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [step, model]);

  const finishCalibration = useCallback(() => {
    useStore.getState().setSetting("aimSource", "gaze");
    trackerRef.current?.stop();
    aimRef.current?.stop();
    setStep("done");
  }, []);

  const skipAimTest = useCallback(() => {
    trackerRef.current?.stop();
    aimRef.current?.stop();
    aimRef.current = null;
    finishCalibration();
  }, [finishCalibration]);

  const savedAimSource = useStore((s) => s.settings.aimSource);
  const w = typeof window !== "undefined" ? window.innerWidth : 1280;
  const h = typeof window !== "undefined" ? window.innerHeight : 720;

  const gradeColor = (g: string) => (g === "Good" ? "var(--green)" : g === "Fair" ? "var(--yellow)" : "var(--red)");

  return (
    <div className="calib" data-step={step}>
      {/* calibration overlay: points and collected dot */}
      {step === "calibrating" && (
        <>
          {points.map((p, i) => (
            <div
              key={i}
              className={`calib-point ${i < pointIndex ? "done" : ""}`}
              style={{ left: `${p.x * 100}vw`, top: `${p.y * 100}vh`, opacity: i === pointIndex || i > pointIndex ? 1 : 0.45 }}
            >
              {i === pointIndex && phase === "collect" && (
                <svg width="70" height="70" viewBox="0 0 70 70" style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)" }}>
                  <circle cx="35" cy="35" r="30" fill="none" stroke="rgba(34,230,255,0.2)" strokeWidth="4" />
                  <circle
                    cx="35"
                    cy="35"
                    r="30"
                    fill="none"
                    stroke="#FFD166"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={`${(collected / SAMPLES_PER_POINT) * 188.5} 188.5`}
                    transform="rotate(-90 35 35)"
                  />
                </svg>
              )}
            </div>
          ))}
          {phase === "collect" && sample?.ok && (
            <div className="calib-dot" style={{ left: `${points[pointIndex].x * 100}vw`, top: `${points[pointIndex].y * 100}vh`, transform: "translate(6px, 26px)" }} />
          )}
          <div
            style={{
              position: "fixed",
              top: 16,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 72,
              textAlign: "center",
              background: "rgba(6,11,24,0.8)",
              border: "1px solid var(--line)",
              borderRadius: 10,
              padding: "8px 18px",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              letterSpacing: "0.1em",
            }}
          >
            POINT {pointIndex + 1} / 9 ·{" "}
            {phase === "countdown" ? "GET READY — LOOK AT THE RING" : phase === "collect" ? `HOLD YOUR GAZE · ${collected} / ${SAMPLES_PER_POINT}` : "NEXT POINT"}
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
              Keep your head still. Move only your eyes.
            </div>
          </div>
        </>
      )}

      {/* aim test overlay: target dot + gaze dot */}
      {step === "aimtest" && aimDot && !aimTest.done && (
        <>
          <div className="calib-point" style={{ left: aimDot.x, top: aimDot.y, borderColor: "var(--yellow)", pointerEvents: "none" }} />
          {aimPos && (
            <div
              className="calib-aim-dot"
              style={{ left: aimPos.x, top: aimPos.y, borderColor: aimPos.valid ? "var(--green)" : "var(--red)", opacity: aimPos.valid ? 1 : 0.45 }}
            />
          )}
          <div
            style={{
              position: "fixed",
              top: 16,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 72,
              textAlign: "center",
              background: "rgba(6,11,24,0.85)",
              border: "1px solid var(--line)",
              borderRadius: 10,
              padding: "8px 18px",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              letterSpacing: "0.1em",
            }}
          >
            AIM TEST {aimTest.index + 1} / 3 · KEEP THE GREEN RING ON THE YELLOW DOT
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
              The green ring shows where your gaze lands.
            </div>
            <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={skipAimTest}>
              Skip Aim Test
            </button>
          </div>
        </>
      )}

      <div className={`calib-wrap ${step === "calibrating" || (step === "aimtest" && !aimTest.done) ? "away" : ""}`}>
        {step === "intro" && (
          <div className="panel" style={{ maxWidth: 720, margin: "6vh auto 0" }}>
            <div className="eyebrow">Gaze calibration</div>
            <h1 style={{ fontSize: "clamp(28px, 4.4vw, 44px)", marginBottom: 12 }}>Teach PilotSight where you look.</h1>
            <p className="muted" style={{ marginBottom: 14 }}>
              You look at 9 points on the screen for about 25 seconds. PilotSight fits a polynomial model from your iris position
              to screen pixels. The model is saved in this browser only.
            </p>
            <ul className="muted" style={{ paddingLeft: 18, marginBottom: 16 }}>
              <li>Sit about 60 cm from the screen. Keep your head still.</li>
              <li>Use even light on your face. Avoid a bright window behind you.</li>
              <li>Video is processed on this device. No frames leave your browser.</li>
            </ul>

            {!hydrated ? (
              <p className="mono muted">Loading…</p>
            ) : (
              <>
                {error && (
                  <div className="panel-flat" style={{ borderColor: "rgba(255,59,92,0.5)", color: "#ffb5c2", marginBottom: 14 }}>
                    {error}
                  </div>
                )}
                <div className="overlay-actions" style={{ marginTop: 6 }}>
                  <button className="btn btn-primary" onClick={() => void startCamera()} disabled={starting}>
                    {starting ? "Starting camera…" : "Enable Camera & Start"}
                  </button>
                  <button className="btn btn-ghost" onClick={useMouseAim}>
                    Skip — Use Mouse Aim
                  </button>
                  <Link href={returnTo} className="btn btn-ghost">
                    Back
                  </Link>
                </div>
                <p className="mono muted" style={{ fontSize: 11, marginTop: 16 }}>
                  Saved model: none · Current aim source: {savedAimSource === "gaze" ? "eye tracking" : "mouse"}
                </p>
              </>
            )}
          </div>
        )}

        {step === "face" && (
          <div className="stack" style={{ maxWidth: 820, margin: "4vh auto 0" }}>
            <div className="row-between">
              <div>
                <div className="eyebrow" style={{ marginBottom: 6 }}>
                  Step 1 of 3 · Face check
                </div>
                <h2>Face check</h2>
              </div>
              <Link href={returnTo} className="btn btn-ghost btn-sm">
                Exit
              </Link>
            </div>
            <div className="panel">
              <div className="row wrap" style={{ alignItems: "flex-start", gap: 22 }}>
                <div className={`cam-frame ${hidePreview ? "hidden-preview" : ""} ${step !== "face" ? "cam-off" : ""}`}>
                  <video ref={videoRef} playsInline muted />
                  <div className={`cam-hud ${sample?.ok ? "ok" : sample && sample.face ? "warn" : "bad"}`} />
                  <div className="cam-caption">CAMERA LIVE · PROCESSED ON DEVICE</div>
                </div>
                <div className="stack" style={{ flex: 1, minWidth: 240, gap: 12 }}>
                  <div className="row-between">
                    <span className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
                      CONFIDENCE
                    </span>
                    <span className="mono" style={{ fontSize: 13, color: sample?.ok ? "var(--green)" : "var(--yellow)" }}>
                      {sample ? `${Math.round(sample.confidence * 100)}%` : "—"}
                    </span>
                  </div>
                  <div className="meter green">
                    <i style={{ width: `${Math.round((sample?.confidence ?? 0) * 100)}%` }} />
                  </div>
                  <div className="mono" style={{ fontSize: 13, color: sample?.ok ? "var(--green)" : "var(--yellow)" }}>
                    {sample?.ok ? "Tracking OK — you can start" : sample?.reason ?? "Waiting for camera frames…"}
                  </div>
                  <div className="mono muted" style={{ fontSize: 11 }}>
                    {sample ? `${sample.fps.toFixed(1)} updates/sec` : ""}
                  </div>
                  <label className="row mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                    <input type="checkbox" checked={hidePreview} onChange={(e) => setHidePreview(e.target.checked)} />
                    Hide preview (privacy)
                  </label>
                  <p className="muted" style={{ fontSize: 14 }}>
                    Sit about 60 cm from the screen. Keep your whole face in frame. Look at the screen, not the camera.
                  </p>
                </div>
              </div>
              <div className="overlay-actions">
                <button className="btn btn-primary" onClick={startCalibration} disabled={!sample?.ok}>
                  Start 9-Point Calibration
                </button>
                <button className="btn btn-ghost" onClick={useMouseAim}>
                  Skip — Use Mouse Aim
                </button>
              </div>
              {error && (
                <p className="mono" style={{ color: "var(--red)", marginTop: 12 }}>
                  {error}
                </p>
              )}
            </div>
          </div>
        )}

        {step === "quality" && model && (
          <div className="stack" style={{ maxWidth: 860, margin: "3vh auto 0" }}>
            <div>
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                Step 2 of 3 · Quality report
              </div>
              <h2>Calibration quality</h2>
            </div>
            <div className="panel">
              <div className="row-between" style={{ alignItems: "flex-start" }}>
                <div>
                  <div className="mono muted" style={{ fontSize: 11, letterSpacing: "0.16em" }}>
                    GRADE
                  </div>
                  <div style={{ fontFamily: "var(--font-display)", fontSize: 54, color: gradeColor(model.quality.grade), lineHeight: 1.05 }}>
                    {model.quality.grade}
                  </div>
                </div>
                <div className="mono" style={{ textAlign: "right", fontSize: 13, lineHeight: 1.9 }}>
                  <div>
                    MEAN ERROR <b>{Math.round(model.quality.meanError)} px</b>
                  </div>
                  <div>
                    MAX POINT ERROR <b>{Math.round(model.quality.maxError)} px</b>
                  </div>
                  <div className="muted">
                    Good &lt; {Math.round(model.quality.goodLimit)} px · Fair ≤ {Math.round(model.quality.fairLimit)} px
                  </div>
                </div>
              </div>
              <p className="muted" style={{ marginTop: 10, fontSize: 15 }}>
                Error is measured with leave-one-point-out checks, on this {model.screenW}×{model.screenH} screen. A lower number
                means your gaze lands closer to the target.
              </p>

              <div className="row wrap" style={{ alignItems: "flex-start", gap: 26, marginTop: 18 }}>
                <div className="heat-grid">
                  {points.map((p, i) => {
                    const pe = model.quality.points.find((x) => x.index === i);
                    const err = pe?.error ?? 0;
                    const bg =
                      err < model.quality.goodLimit
                        ? "rgba(61,255,162,0.22)"
                        : err <= model.quality.fairLimit
                          ? "rgba(255,209,102,0.22)"
                          : "rgba(255,59,92,0.26)";
                    const fg = err < model.quality.goodLimit ? "var(--green)" : err <= model.quality.fairLimit ? "var(--yellow)" : "var(--red)";
                    return (
                      <div className="heat-cell" key={i} style={{ background: bg, color: fg }}>
                        <strong>P{i + 1}</strong>
                        <span>{Math.round(err)} px</span>
                      </div>
                    );
                  })}
                </div>
                <div className="stack" style={{ flex: 1, minWidth: 240, gap: 8 }}>
                  <div className="kv">
                    <span>Samples used</span>
                    <b>{samplesRef.current.length}</b>
                  </div>
                  <div className="kv">
                    <span>Points</span>
                    <b>9 (10 / 50 / 90%)</b>
                  </div>
                  <div className="kv">
                    <span>Model</span>
                    <b>Degree-2 polynomial + ridge</b>
                  </div>
                  <div className="kv">
                    <span>Saved</span>
                    <b>This browser · this screen size</b>
                  </div>
                  {model.quality.grade === "Poor" && (
                    <p className="mono" style={{ fontSize: 12, color: "var(--red)", marginTop: 6 }}>
                      Poor calibration makes locks harder. Retry with more light and a steadier head, or keep going to try it.
                    </p>
                  )}
                  {model.quality.grade === "Fair" && (
                    <p className="mono" style={{ fontSize: 12, color: "var(--yellow)", marginTop: 6 }}>
                      Fair calibration works, but a retry with better light usually locks faster.
                    </p>
                  )}
                </div>
              </div>

              <div className="overlay-actions">
                <button className="btn btn-primary" onClick={() => setStep("aimtest")}>
                  Continue to Aim Test
                </button>
                <button className="btn btn-ghost" onClick={retryCalibration}>
                  Retry Calibration
                </button>
                <button className="btn btn-ghost" onClick={useMouseAim}>
                  Use Mouse Aim Instead
                </button>
              </div>
            </div>
          </div>
        )}

        {step === "aimtest" && (
          <div className="panel" style={{ maxWidth: 720, margin: "8vh auto 0" }}>
            <div className="eyebrow">Step 3 of 3 · Aim test</div>
            <h2 style={{ marginBottom: 12 }}>{aimTest.done ? "Aim test complete" : "Aim test"}</h2>
            {aimTest.done ? (
              <>
                <p className="muted" style={{ marginBottom: 12 }}>
                  Your calibrated gaze followed three moving dots. Average error per dot:
                </p>
                <div className="grid grid-3" style={{ gap: 12 }}>
                  {aimTest.errors.map((e, i) => (
                    <div className="panel-flat" key={i}>
                      <div className="mono muted" style={{ fontSize: 10 }}>
                        DOT {i + 1}
                      </div>
                      <div style={{ fontFamily: "var(--font-display)", fontSize: 28, color: e < 80 * (w / 1920) ? "var(--green)" : e < 160 * (w / 1920) ? "var(--yellow)" : "var(--red)" }}>
                        {Math.round(e)} px
                      </div>
                    </div>
                  ))}
                </div>
                <p className="muted" style={{ marginTop: 14 }}>
                  Gaze aim is ready. You can now lock targets with your eyes. Audio cues and the HUD text show every lock state.
                </p>
                <div className="overlay-actions">
                  <button className="btn btn-primary" onClick={finishCalibration}>
                    Finish & Use Gaze Aim
                  </button>
                  <button className="btn btn-ghost" onClick={useMouseAim}>
                    Use Mouse Aim Instead
                  </button>
                </div>
              </>
            ) : (
              <p className="muted">Follow the yellow dot with your eyes.</p>
            )}
          </div>
        )}

        {step === "done" && (
          <div className="panel" style={{ maxWidth: 640, margin: "10vh auto 0", textAlign: "center" }}>
            <div className="eyebrow">Calibration saved</div>
            <h2 style={{ marginBottom: 10 }}>Ready to fly with your eyes.</h2>
            <p className="muted" style={{ marginBottom: 16 }}>
              Your model is saved on this device. Aim source is now set to <b style={{ color: "var(--cyan)" }}>eye tracking</b>. The
              lock needs a steady gaze: keep the reticle inside the yellow brackets until the ring closes.
            </p>
            <div className="overlay-actions" style={{ justifyContent: "center" }}>
              <button className="btn btn-primary" onClick={() => router.push(returnTo)}>
                Continue
              </button>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setStep("intro");
                }}
              >
                Recalibrate
              </button>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  useStore.getState().setSetting("aimSource", "mouse");
                  router.push(returnTo);
                }}
              >
                Use Mouse Aim
              </button>
              <Link href="/" className="btn btn-ghost">
                Home
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
