/**
 * Kameraregie für den Video-Export: Übersicht, Anflug, Begleitung, Rückzug in die Übersicht.
 * Alle Zeiten sind Videosekunden, sofern nicht „Ms“ (Flugzeit) dransteht.
 */
import { DEG, angleBetween, clamp, lerp, lerpAngle, sampleAt, smooth, smoothstep } from './math.js';
import { positionAt, replay } from './replay.js';
import { camera } from './viewer.js';

const { Cartesian3 } = Cesium;

const INTRO = 4;
const APPROACH = 3.5;
const OUTRO = 3.5;
const MIN_FOLLOW = 8;

const LEAD_IN_MS = 12 * 1000; // so lange vor dem Abheben beginnt die Begleitung
const LEAD_OUT_MS = 8 * 1000;

const FAR_DISTANCE = 12000; // ab hier gilt die Ansicht als ganz weit weg
const MIN_GROUND_SPEED = 12; // m/s, damit die Kamera im Schwebeflug nicht zu nah herangeht

// Die Kamera steht im Süden und schaut nach Norden. Nur wenn der Hubschrauber bei naher Ansicht
// so lange auf sie zufliegt, wechselt sie in Vierteldrehungen hinter ihn.
const TURN_AFTER = 4;
const TOWARD_CAMERA = Math.cos(55 * DEG);
const SIDE_ANGLE = 0.35; // leicht seitlich versetzt wirkt räumlicher
const CAMERA_STEPS_PER_SECOND = 30;

/**
 * Ergebnis: { startMs, endMs, summary, shotAt(seconds) }
 * Ein Shot enthält phase ('transition' oder 'follow'), ms (Flugzeit), die Kamera (target, heading, pitch, range) und die
 * Deckkraft der Einblendungen (titleOpacity, instrumentsOpacity).
 */
export function planCamera({ leg, duration, width, height }) {
  const { flight, bounds } = replay;
  const isPortrait = height > width;
  const startMs = Math.max(flight.startMs, leg.startMs - LEAD_IN_MS);
  const endMs = Math.min(flight.endMs, leg.endMs + LEAD_OUT_MS);
  const followDuration = Math.max(MIN_FOLLOW, duration - INTRO - APPROACH - OUTRO);
  const timeLapse = Math.max(1, (endMs - startMs) / 1000 / followDuration);

  // Geglättet wird in Videozeit: Bei starkem Zeitraffer umfasst eine Videosekunde viele Schritte.
  const smoothOver = (values, seconds) => smooth(values, (seconds * timeLapse * 1000) / flight.stepMs);

  const nearest = isPortrait ? 95 : 72;
  const distances = planDistances({ nearest, isPortrait, aspect: width / height, timeLapse, smoothOver });
  const farness = (range) => {
    const farthest = Math.min(distances.farthest, FAR_DISTANCE);
    return clamp(Math.log(range / nearest) / Math.log(farthest / nearest), 0, 1);
  };
  const rangeAt = (ms) => Math.exp(sampleAt(distances.logRange, positionAt(ms)));
  const headingAt = planHeadings({ startMs, endMs, followDuration, smoothOver, farness, rangeAt });

  const lon = smoothOver(flight.lon, 0.5);
  const lat = smoothOver(flight.lat, 0.5);
  const altitude = smoothOver(replay.height, 0.8);

  const followPose = (ms) => {
    const position = positionAt(ms);
    const range = rangeAt(ms);
    return {
      target: Cartesian3.fromDegrees(
        sampleAt(lon, position),
        sampleAt(lat, position),
        sampleAt(altitude, position),
      ),
      heading: headingAt(ms) + SIDE_ANGLE,
      pitch: lerp(-0.27, -0.82, farness(range) ** 0.8), // weit weg eher von oben, wie eine Karte
      range,
    };
  };
  const overviewPose = (progress) => ({
    target: bounds.center,
    heading: headingAt(startMs) - 0.25 + 0.6 * progress,
    pitch: -0.68,
    range: bounds.radius * (isPortrait ? 3.6 : 2.5),
  });

  const approachStart = INTRO;
  const followStart = approachStart + APPROACH;
  const outroStart = followStart + followDuration;

  function shotAt(seconds) {
    if (seconds < approachStart) {
      const titleOpacity = Math.min(1, seconds / 0.6);
      return {
        phase: 'transition',
        ms: startMs,
        ...overviewPose(seconds / INTRO),
        titleOpacity,
        instrumentsOpacity: 0,
      };
    }
    if (seconds < followStart) {
      const progress = (seconds - approachStart) / APPROACH;
      const eased = smoothstep(progress);
      return {
        phase: 'transition',
        ms: startMs,
        // Erst den Hubschrauber anvisieren, dann herangehen
        ...blendPoses(overviewPose(1), followPose(startMs), eased, smoothstep(progress * 1.8)),
        titleOpacity: clamp(1 - eased / 0.4, 0, 1),
        instrumentsOpacity: clamp((eased - 0.4) / 0.6, 0, 1),
      };
    }
    if (seconds < outroStart) {
      const ms = lerp(startMs, endMs, (seconds - followStart) / followDuration);
      return { phase: 'follow', ms, ...followPose(ms), titleOpacity: 0, instrumentsOpacity: 1 };
    }
    const progress = (seconds - outroStart) / OUTRO;
    const eased = smoothstep(progress);
    return {
      phase: 'transition',
      ms: endMs,
      ...blendPoses(followPose(endMs), overviewPose(1), eased, smoothstep((progress - 0.45) / 0.55)),
      titleOpacity: clamp((eased - 0.5) / 0.5, 0, 1),
      instrumentsOpacity: clamp(1 - eased / 0.5, 0, 1),
    };
  }

  return { startMs, endMs, shotAt, summary: summarize({ startMs, endMs, timeLapse, rangeAt }) };
}

/**
 * Hält die Kamera so weit weg, dass pro Videosekunde nur ein fester Teil der Bildbreite
 * vorbeizieht. Schneller Flug oder starker Zeitraffer ergibt also mehr Abstand.
 */
function planDistances({ nearest, isPortrait, aspect, timeLapse, smoothOver }) {
  const { fov } = camera.frustum;
  const horizontalFov = aspect >= 1 ? 2 * Math.atan(Math.tan(fov / 2) * aspect) : fov;
  const viewWidthPerMeter = 2 * Math.tan(horizontalFov / 2);
  const flowPerSecond = isPortrait ? 0.22 : 0.28;
  const farthest = Math.max(nearest * 2, replay.bounds.radius * 1.5);

  // Logarithmisch, damit sich 100 m → 200 m so anfühlt wie 1 km → 2 km
  const logRange = smoothOver(replay.flight.speed, 4).map((speed) => {
    const groundPerSecond = Math.max(speed, MIN_GROUND_SPEED) * timeLapse;
    return Math.log(clamp(groundPerSecond / (flowPerSecond * viewWidthPerMeter), nearest, farthest));
  });
  return { farthest, logRange: smoothOver(logRange, 2.5) };
}

function planHeadings({ startMs, endMs, followDuration, smoothOver, farness, rangeAt }) {
  const { flight } = replay;
  // In Kreisen hebt sich die gemittelte Bewegung auf. Übrig bleibt die Richtung, in die es
  // insgesamt geht, und nur auf die reagiert die Kamera.
  const velocity = (values) =>
    values.map((_, i) => {
      const before = Math.max(0, i - 1);
      const after = Math.min(values.length - 1, i + 1);
      return ((values[after] - values[before]) * 1000) / ((after - before) * flight.stepMs);
    });
  const east = smoothOver(velocity(flight.x), 5);
  const north = smoothOver(velocity(flight.y), 5);
  const speed = smoothOver(flight.speed, 5);

  const steps = Math.round(followDuration * CAMERA_STEPS_PER_SECOND);
  const holdSteps = TURN_AFTER * CAMERA_STEPS_PER_SECOND;
  const headings = new Float64Array(steps + 1);
  let side = 0; // Blickrichtung ohne Seitenversatz, 0 = nach Norden
  let turned = 0; // dieselbe Richtung, aber ohne Sprung bei ±180°
  let stepsToward = 0;
  let stepsSouthFree = 0;

  for (let step = 0; step <= steps; step++) {
    const ms = lerp(startMs, endMs, step / steps);
    const position = positionAt(ms);
    const driftEast = sampleAt(east, position);
    const driftNorth = sampleAt(north, position);
    const course = Math.atan2(driftEast, driftNorth);
    const straightness = Math.hypot(driftEast, driftNorth) / Math.max(1, sampleAt(speed, position));
    const canTurn = straightness > 0.55 && farness(rangeAt(ms)) < 0.7;
    const fliesToward = (heading) => canTurn && -Math.cos(course - heading) > TOWARD_CAMERA;

    stepsToward = fliesToward(side) ? stepsToward + 1 : 0;
    stepsSouthFree = side !== 0 && !fliesToward(0) ? stepsSouthFree + 1 : 0;
    if (stepsToward >= holdSteps || stepsSouthFree >= holdSteps) {
      side = stepsToward >= holdSteps ? Math.round(course / (90 * DEG)) * 90 * DEG : 0;
      turned += angleBetween(turned, side); // immer den kurzen Weg herum
      stepsToward = 0;
      stepsSouthFree = 0;
    }
    headings[step] = turned;
  }

  const smoothed = smooth(headings, 2.5 * CAMERA_STEPS_PER_SECOND);
  return (ms) => sampleAt(smoothed, clamp((ms - startMs) / (endMs - startMs), 0, 1) * steps);
}

function blendPoses(from, to, amount, targetAmount) {
  return {
    target: Cartesian3.lerp(from.target, to.target, targetAmount, new Cartesian3()),
    heading: lerpAngle(from.heading, to.heading, amount),
    pitch: lerp(from.pitch, to.pitch, amount),
    range: Math.exp(lerp(Math.log(from.range), Math.log(to.range), amount)),
  };
}

function summarize({ startMs, endMs, timeLapse, rangeAt }) {
  const samples = Array.from({ length: 200 }, (_, i) => rangeAt(lerp(startMs, endMs, i / 199)));
  const closest = Math.round(Math.min(...samples));
  const farthest = Math.round(Math.max(...samples));
  return `Zeitraffer ${Math.round(timeLapse)}×, Kameraabstand ${closest}–${farthest} m`;
}
