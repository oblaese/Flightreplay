/** Der geladene Flug, seine Lage im Raum und die aktuelle Stelle im Replay. */
import { computeHeights } from './flight-data.js';
import { clamp, sampleAt } from './math.js';
import { settings } from './settings.js';
import { clock, requestRender } from './viewer.js';

const { BoundingSphere, Cartesian3, JulianDate } = Cesium;

export const replay = {
  name: '',
  flight: null,
  // Erst gesetzt, wenn die Höhen feststehen:
  height: null, // Darstellungshöhe des Hubschraubers je Zeitschritt
  ground: null, // Darstellungshöhe des Bodens darunter
  path: null, // dieselben Punkte als Cartesian3
  groundPath: null,
  bounds: null,
};

/** Höhenbezug. `terrain` ist null, solange kein Gelände geladen ist. */
export const elevation = { terrain: null, geoid: 47, geoidSource: '', offset: 0 };

const geometryListeners = [];
export const onGeometryChange = (listener) => geometryListeners.push(listener);

export function setFlight(flight, name) {
  Object.assign(replay, { flight, name, height: null, ground: null, path: null, groundPath: null });
  elevation.terrain = null;
  clock.shouldAnimate = false;
  clock.startTime = toJulianDate(flight.startMs);
  clock.stopTime = toJulianDate(flight.endMs);
  seekToLeg(0);
}

/** Rechnet Höhen und Raumpunkte neu, etwa nach einer Änderung am Gelände. */
export function updateGeometry() {
  const { flight } = replay;
  if (!flight) return;

  const { height, ground } = computeHeights(flight, {
    ...elevation,
    exaggeration: elevation.terrain ? settings.exaggeration : 1,
  });
  const toPath = (heights, lift) =>
    Array.from(heights, (value, i) => Cartesian3.fromDegrees(flight.lon[i], flight.lat[i], value + lift));

  replay.height = height;
  replay.ground = ground;
  replay.path = toPath(height, 0);
  replay.groundPath = toPath(ground, 0.3); // knapp über dem Boden, sonst flimmert die Linie
  replay.bounds = BoundingSphere.fromPoints(replay.path);
  geometryListeners.forEach((listener) => listener());
  requestRender();
}

export const toJulianDate = (ms) => JulianDate.fromDate(new Date(ms));

/** Aktuelle Stelle als gebrochener Index in die Arrays des Flugs. */
export function currentPosition() {
  const elapsedMs = JulianDate.secondsDifference(clock.currentTime, clock.startTime) * 1000;
  return clamp(elapsedMs / replay.flight.stepMs, 0, replay.flight.count - 1);
}

export function positionAt(ms) {
  const { startMs, stepMs, count } = replay.flight;
  return clamp((ms - startMs) / stepMs, 0, count - 1);
}

export function seek(index) {
  clock.currentTime = toJulianDate(replay.flight.startMs + index * replay.flight.stepMs);
  requestRender();
}

/** Springt kurz vor das Abheben. */
export function seekToLeg(legIndex) {
  seek(positionAt(replay.flight.legs[legIndex].startMs - 20 * 1000));
}

export function togglePlayback() {
  const isAtEnd = JulianDate.greaterThanOrEquals(clock.currentTime, clock.stopTime);
  if (!clock.shouldAnimate && isAtEnd) clock.currentTime = clock.startTime.clone();
  clock.shouldAnimate = !clock.shouldAnimate;
  requestRender();
}

/** Lage des Hubschraubers an einer Stelle. Wird pro Bild einmal berechnet und dann geteilt. */
export function poseAt(position) {
  const { flight, height } = replay;
  return {
    location: Cartesian3.fromDegrees(
      sampleAt(flight.lon, position),
      sampleAt(flight.lat, position),
      sampleAt(height, position),
    ),
    heading: sampleAt(flight.heading, position),
    pitch: sampleAt(flight.pitch, position),
    roll: sampleAt(flight.roll, position),
  };
}
