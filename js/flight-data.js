/**
 * Macht aus den lückenhaften ADS-B-Punkten einen gleichmäßig abgetasteten Flug.
 * Dieses Modul kennt weder Cesium noch den Browser und lässt sich in Node testen.
 *
 * Ein Flug enthält zu jedem Zeitschritt: time, lon, lat, x, y (Meter vom Startpunkt),
 * altitude (m MSL), airborne (0–1), speed (m/s), climb (m/s), heading, pitch, roll (Radiant).
 */
import { DEG, angleBetween, clamp, lerp, smooth } from './math.js';

const EARTH_RADIUS = 6371008.8;
const GRAVITY = 9.81;

const MIN_STEP_MS = 500;
const MAX_STEPS = 20000;
const LEG_BREAK_MS = 10 * 60 * 1000; // längere Empfangspausen trennen zwei Flüge
const CURVE_LIMIT_MS = 30 * 1000; // längere Lücken werden gerade statt geschwungen überbrückt

export function buildFlight(tracks) {
  const points = mergeTracks(tracks);
  if (points.length < 2) throw new Error('Zu wenige Punkte mit Zeitstempel.');

  const legs = findLegs(points);
  if (!legs.length) throw new Error('Keine Punkte in der Luft gefunden.');

  smoothAltitudes(points);
  const flight = resample(points);
  flight.points = points;
  flight.legs = legs;
  addSpeedAndHeading(flight);
  addClimbRate(flight);
  addAttitude(flight);
  return flight;
}

function mergeTracks(tracks) {
  const points = tracks
    .flatMap((track) => track.points.map((point) => ({ ...point, onGround: track.onGround, leg: -1 })))
    .filter((point) => [point.time, point.lon, point.lat].every(Number.isFinite))
    .sort((a, b) => a.time - b.time);

  // Bei doppelten Zeitstempeln gewinnt der letzte Punkt.
  return points.filter((point, i) => i === points.length - 1 || points[i + 1].time - point.time >= 1);
}

/** Zusammenhängende Abschnitte in der Luft. `first` und `last` sind Indizes in `points`. */
function findLegs(points) {
  const legs = [];
  let leg = null;
  points.forEach((point, i) => {
    const longGap = i > 0 && point.time - points[i - 1].time > LEG_BREAK_MS;
    if (point.onGround || longGap) leg = null;
    if (point.onGround) return;
    if (!leg) {
      leg = { first: i, startMs: point.time };
      legs.push(leg);
    }
    leg.last = i;
    leg.endMs = point.time;
    point.leg = legs.length - 1;
  });
  return legs;
}

/** ADS-B liefert die Höhe in 25-ft-Stufen. Ein Gauß-Filter (σ = 4 s) macht daraus eine Kurve. */
function smoothAltitudes(points) {
  const sigma = 4000;
  const reach = 3 * sigma;

  points.forEach((point, center) => {
    if (point.onGround) return;
    let sum = 0;
    let weights = 0;
    const include = (i) => {
      const other = points[i];
      if (!other || other.leg !== point.leg || Math.abs(other.time - point.time) >= reach) return false;
      const weight = Math.exp(-(((other.time - point.time) / sigma) ** 2) / 2);
      sum += weight * other.altitude;
      weights += weight;
      return true;
    };
    for (let i = center; include(i); i--);
    for (let i = center + 1; include(i); i++);
    point.smoothAltitude = sum / weights;
  });
}

/** Legt eine Hermite-Kurve durch die Punkte und tastet sie in festen Zeitschritten ab. */
function resample(points) {
  const origin = points[0];
  const metersPerLat = EARTH_RADIUS * DEG;
  const metersPerLon = metersPerLat * Math.cos(origin.lat * DEG);
  const xs = points.map((point) => (point.lon - origin.lon) * metersPerLon);
  const ys = points.map((point) => (point.lat - origin.lat) * metersPerLat);
  const velocityX = tangents(points, xs);
  const velocityY = tangents(points, ys);

  const startMs = origin.time;
  const duration = points.at(-1).time - startMs;
  const stepMs = Math.max(MIN_STEP_MS, duration / MAX_STEPS);
  const count = Math.floor(duration / stepMs) + 1;

  const flight = { count, stepMs, startMs, endMs: startMs + (count - 1) * stepMs };
  for (const key of ['time', 'x', 'y', 'lon', 'lat', 'altitude', 'airborne']) {
    flight[key] = new Float64Array(count);
  }
  // Position jedes Zeitschritts zwischen den Originalpunkten, für die spätere Höhenberechnung
  flight.pointIndex = new Int32Array(count);
  flight.pointFraction = new Float64Array(count);

  let k = 0;
  for (let i = 0; i < count; i++) {
    const time = startMs + i * stepMs;
    while (k < points.length - 2 && points[k + 1].time <= time) k++;
    const a = points[k];
    const b = points[k + 1];
    const gap = b.time - a.time || 1;
    const u = clamp((time - a.time) / gap, 0, 1);

    const interpolate = (values, velocity) =>
      gap > CURVE_LIMIT_MS
        ? lerp(values[k], values[k + 1], u)
        : hermite(values[k], velocity[k] * gap, values[k + 1], velocity[k + 1] * gap, u);
    const x = interpolate(xs, velocityX);
    const y = interpolate(ys, velocityY);

    flight.time[i] = time;
    flight.x[i] = x;
    flight.y[i] = y;
    flight.lon[i] = origin.lon + x / metersPerLon;
    flight.lat[i] = origin.lat + y / metersPerLat;
    flight.airborne[i] = lerp(a.onGround ? 0 : 1, b.onGround ? 0 : 1, u);
    flight.altitude[i] = lerp(
      a.smoothAltitude ?? b.smoothAltitude ?? NaN,
      b.smoothAltitude ?? a.smoothAltitude ?? NaN,
      u,
    );
    flight.pointIndex[i] = k;
    flight.pointFraction[i] = u;
  }
  return flight;
}

function tangents(points, values) {
  return values.map((_, i) => {
    const before = Math.max(0, i - 1);
    const after = Math.min(values.length - 1, i + 1);
    return (values[after] - values[before]) / (points[after].time - points[before].time || 1);
  });
}

function hermite(p0, m0, p1, m1, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * p1 + (t3 - t2) * m1;
}

/** Änderung pro Sekunde, gemessen über `reach` Schritte nach beiden Seiten. */
function rateOfChange(flight, values, i, reach) {
  const before = Math.max(0, i - reach);
  const after = Math.min(flight.count - 1, i + reach);
  const seconds = ((after - before) * flight.stepMs) / 1000 || 1;
  return (values[after] - values[before]) / seconds;
}

const stepsFor = (flight, ms) => Math.max(1, Math.round(ms / flight.stepMs));

function addSpeedAndHeading(flight) {
  const { count } = flight;
  const reach = stepsFor(flight, 1000);
  const course = new Float64Array(count);
  flight.speed = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const east = rateOfChange(flight, flight.x, i, reach);
    const north = rateOfChange(flight, flight.y, i, reach);
    flight.speed[i] = Math.hypot(east, north);
    course[i] = Math.atan2(east, north);
  }
  flight.heading = headingFromCourse(flight, course);
}

/**
 * ADS-B kennt nur den Kurs über Grund. Im Schwebeflug ist der reines Rauschen, deshalb zählt
 * er dort kaum, und die letzte brauchbare Richtung bleibt stehen. Das Ergebnis läuft ohne
 * Sprung über Nord hinweg und kann dadurch kleiner als 0° oder größer als 360° werden.
 */
function headingFromCourse(flight, course) {
  const { count, speed } = flight;

  // Laufende Summen, damit das gleitende Mittel nicht jedes Fenster neu addieren muss
  const sumSin = new Float64Array(count + 1);
  const sumCos = new Float64Array(count + 1);
  const sumWeight = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) {
    const weight = clamp((speed[i] - 1) / 6, 0, 1) ** 2;
    sumSin[i + 1] = sumSin[i] + weight * Math.sin(course[i]);
    sumCos[i + 1] = sumCos[i] + weight * Math.cos(course[i]);
    sumWeight[i + 1] = sumWeight[i] + weight;
  }

  const reach = stepsFor(flight, 3000);
  const heading = new Float64Array(count);
  let current = course[speed.findIndex((value) => value > 3)] ?? 0;
  for (let i = 0; i < count; i++) {
    const from = Math.max(0, i - reach);
    const to = Math.min(count, i + reach + 1);
    const reliable = sumWeight[to] - sumWeight[from] > 0.15 * (to - from);
    if (reliable) {
      const mean = Math.atan2(sumSin[to] - sumSin[from], sumCos[to] - sumCos[from]);
      current += angleBetween(current, mean);
    }
    heading[i] = current;
  }
  return smooth(heading, 900 / flight.stepMs);
}

function addClimbRate(flight) {
  const reach = stepsFor(flight, 3000);
  flight.climb = Float64Array.from({ length: flight.count }, (_, i) => {
    const rate = rateOfChange(flight, flight.altitude, i, reach);
    return Number.isFinite(rate) ? rate : 0;
  });
}

/** Schätzt Quer- und Längsneigung aus Kurvenrate, Beschleunigung und Geschwindigkeit. */
function addAttitude(flight) {
  const reach = 2 * stepsFor(flight, 1000);
  const roll = new Float64Array(flight.count);
  const pitch = new Float64Array(flight.count);
  for (let i = 0; i < flight.count; i++) {
    const speed = flight.speed[i];
    const turnRate = rateOfChange(flight, flight.heading, i, reach);
    const acceleration = rateOfChange(flight, flight.speed, i, reach);

    const bank = clamp(Math.atan((speed * turnRate) / GRAVITY), -40 * DEG, 40 * DEG);
    roll[i] = bank * flight.airborne[i] * clamp((speed - 5) / 10, 0, 1);

    const noseDown = Math.atan(acceleration / GRAVITY) * 1.2 + 0.06 * DEG * speed;
    pitch[i] = clamp(-noseDown, -12 * DEG, 14 * DEG) * flight.airborne[i];
  }
  flight.roll = smooth(roll, 700 / flight.stepMs);
  flight.pitch = smooth(pitch, 1200 / flight.stepMs);
}

/**
 * Darstellungshöhe von Hubschrauber und Boden je Zeitschritt.
 *
 * Mit Gelände: `terrain` enthält die Bodenhöhe je Originalpunkt, `geoid` den Abstand zwischen
 * Meeresspiegel und Ellipsoid. Ohne Gelände (`terrain` = null) zählt die Höhe über einer Linie
 * vom Start- zum Landeplatz.
 */
export function computeHeights(flight, { terrain, geoid, offset, exaggeration }) {
  const { points, legs } = flight;

  const groundAt = points.map((_, i) => (terrain ? terrain[i] * exaggeration : 0));
  const heightAt = points.map((point, i) => {
    if (point.onGround) return groundAt[i];
    if (terrain) {
      // Nur der Boden wird überhöht, der Abstand des Hubschraubers dazu bleibt echt.
      const raisedBy = groundAt[i] - terrain[i];
      return Math.max(point.smoothAltitude + geoid + offset + raisedBy, groundAt[i] + 0.5);
    }
    const { first, last, startMs, endMs } = legs[point.leg];
    const progress = endMs > startMs ? (point.time - startMs) / (endMs - startMs) : 0;
    const airfield = lerp(points[first].smoothAltitude, points[last].smoothAltitude, progress) - 1;
    return Math.max(0, point.smoothAltitude - airfield + offset);
  });

  const height = new Float64Array(flight.count);
  const ground = new Float64Array(flight.count);
  for (let i = 0; i < flight.count; i++) {
    const k = flight.pointIndex[i];
    const u = flight.pointFraction[i];
    ground[i] = lerp(groundAt[k], groundAt[k + 1], u);
    height[i] = Math.max(ground[i], lerp(heightAt[k], heightAt[k + 1], u));
  }
  return { height, ground };
}

/** Schätzt die Geoidhöhe so, dass der Hubschrauber nirgends unter dem Gelände fliegt. */
export function estimateGeoid(flight, terrain) {
  const typicalForGermany = 47;
  let lowest = -Infinity;
  flight.points.forEach((point, i) => {
    if (!point.onGround) lowest = Math.max(lowest, terrain[i] - point.smoothAltitude + 1);
  });
  if (lowest >= 25 && lowest <= 75) return { geoid: lowest, source: 'aus Gelände kalibriert' };
  return { geoid: Math.max(lowest, typicalForGermany), source: 'Standardwert' };
}
