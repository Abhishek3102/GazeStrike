// Extract gaze features from MediaPipe Face Landmarker landmarks (478 points).

export interface Landmark {
  x: number;
  y: number;
  z?: number;
}

export interface FaceFeatures {
  /** polynomial feature vector (15 values) */
  features: number[];
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  /** eye aspect ratio: openness of both eyes */
  ear: number;
  /** head turn proxy: nose offset from the eye midpoint, in eye-span units */
  yaw: number;
  /** distance between outer eye corners as a fraction of image width */
  faceSpan: number;
}

const VIDEO_ASPECT = 4 / 3; // webcam frames are requested as 640x480

const LEFT_OUTER = 33;
const LEFT_INNER = 133;
const LEFT_TOP = 159;
const LEFT_BOTTOM = 145;
const RIGHT_INNER = 362;
const RIGHT_OUTER = 263;
const RIGHT_TOP = 386;
const RIGHT_BOTTOM = 374;
const NOSE_TIP = 1;
const LEFT_IRIS = [468, 469, 470, 471, 472];
const RIGHT_IRIS = [473, 474, 475, 476, 477];

function avgIris(landmarks: Landmark[], ids: number[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const id of ids) {
    const p = landmarks[id];
    if (!p) return { x: 0, y: 0 };
    x += p.x;
    y += p.y;
  }
  return { x: x / ids.length, y: y / ids.length };
}

/**
 * Compute iris offsets relative to each eye box. Coordinates are in "eye width" units
 * so they do not depend on the camera resolution.
 * Sign convention: positive lx means the iris is toward image-right (subject's left).
 */
export function extractFaceFeatures(landmarks: Landmark[]): FaceFeatures | null {
  if (!landmarks || landmarks.length < 478) return null;
  const lo = landmarks[LEFT_OUTER];
  const li = landmarks[LEFT_INNER];
  const ro = landmarks[RIGHT_OUTER];
  const ri = landmarks[RIGHT_INNER];
  if (!lo || !li || !ro || !ri) return null;

  // Eye width in image-width units, corrected for the 4:3 frame aspect.
  const leftW = Math.abs(li.x - lo.x) * VIDEO_ASPECT;
  const rightW = Math.abs(ri.x - ro.x) * VIDEO_ASPECT;
  if (leftW < 0.02 || rightW < 0.02) return null;

  const lCenter = { x: (lo.x + li.x) / 2, y: (lo.y + li.y) / 2 };
  const rCenter = { x: (ro.x + ri.x) / 2, y: (ro.y + ri.y) / 2 };
  const lIris = avgIris(landmarks, LEFT_IRIS);
  const rIris = avgIris(landmarks, RIGHT_IRIS);

  // Use the average eye width for both eyes so one squinted eye does not skew the scale.
  const eyeW = (leftW + rightW) / 2;
  const lx = ((lIris.x - lCenter.x) * VIDEO_ASPECT) / eyeW;
  const ly = (lIris.y - lCenter.y) / eyeW;
  const rx = ((rIris.x - rCenter.x) * VIDEO_ASPECT) / eyeW;
  const ry = (rIris.y - rCenter.y) / eyeW;

  const lt = landmarks[LEFT_TOP];
  const lb = landmarks[LEFT_BOTTOM];
  const rt = landmarks[RIGHT_TOP];
  const rb = landmarks[RIGHT_BOTTOM];
  if (!lt || !lb || !rt || !rb) return null;
  const ear = ((Math.abs(lb.y - lt.y) / leftW + Math.abs(rb.y - rt.y) / rightW) / 2) * VIDEO_ASPECT;

  // Head yaw proxy: nose tip offset from eye midpoint in eye-span units.
  const spanX = Math.abs(ro.x - lo.x);
  const eyeMidX = (lo.x + ro.x) / 2;
  const nose = landmarks[NOSE_TIP];
  const yaw = nose ? ((nose.x - eyeMidX) * VIDEO_ASPECT) / Math.max(0.02, spanX * VIDEO_ASPECT) : 0;

  const features = [
    1,
    lx,
    ly,
    rx,
    ry,
    lx * lx,
    ly * ly,
    rx * rx,
    ry * ry,
    lx * ly,
    lx * rx,
    lx * ry,
    ly * rx,
    ly * ry,
    rx * ry,
  ];

  return { features, lx, ly, rx, ry, ear, yaw, faceSpan: spanX };
}

export interface QualityResult {
  confidence: number;
  reason: string;
  ok: boolean;
  blink: boolean;
}

/** Turn geometry into a 0..1 confidence and a short fix hint. */
export function evaluateQuality(f: FaceFeatures): QualityResult {
  if (f.faceSpan < 0.09) {
    return { confidence: 0.15, reason: "Move closer to the camera", ok: false, blink: false };
  }
  if (f.faceSpan > 0.62) {
    return { confidence: 0.2, reason: "Move back from the camera", ok: false, blink: false };
  }
  if (f.ear < 0.135) {
    return { confidence: 0.25, reason: "Eyes closed", ok: false, blink: true };
  }
  if (Math.abs(f.yaw) > 0.32) {
    return { confidence: 0.25, reason: "Head turned — face the screen", ok: false, blink: false };
  }
  if (Math.abs(f.lx) > 0.55 || Math.abs(f.rx) > 0.55 || Math.abs(f.ly) > 0.75 || Math.abs(f.ry) > 0.75) {
    return { confidence: 0.3, reason: "Eyes out of range — look at the screen", ok: false, blink: false };
  }
  let conf = 0.96;
  conf -= Math.abs(f.yaw) * 0.35;
  conf -= Math.max(0, 0.2 - f.faceSpan) * 0.8;
  conf -= Math.max(0, f.faceSpan - 0.45) * 0.6;
  conf = Math.max(0.5, Math.min(0.98, conf));
  return { confidence: conf, reason: "Tracking", ok: conf >= 0.5, blink: false };
}
