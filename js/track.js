/** Zeichnet Flugspur, Höhenvorhang, Lotlinie und Start-/Landemarken. */
import { formatUtcMinutes } from './format.js';
import { currentPosition, elevation, onGeometryChange, positionAt, replay } from './replay.js';
import { settings } from './settings.js';
import { requestRender, viewer } from './viewer.js';

const { ArcType, CallbackPositionProperty, CallbackProperty, Cartesian2, Cartesian3, Color } = Cesium;

const TRACK_COLOR = Color.fromCssColorString('#5ad1ff');
const HELICOPTER_COLOR = Color.fromCssColorString('#ffb020');
const LABEL_BACKGROUND = Color.fromCssColorString('#0d1418').withAlpha(0.8);

const FULL_TRACK_SPACING_MS = 2000;
const TRAIL_SPACING_MS = 1000;
const GLOW_SECONDS = 150;

let entities = [];

/** Unsichtbarer Punkt am Hubschrauber, dem die Kamera im Modus „Folgen“ nachfliegt. */
export let trackedPoint = null;

const add = (options) => {
  const entity = viewer.entities.add(options);
  entities.push(entity);
  return entity;
};

export function drawTrack() {
  if (!replay.path) return;
  const wasTracked = trackedPoint !== null && viewer.trackedEntity === trackedPoint;

  viewer.entities.suspendEvents();
  entities.forEach((entity) => viewer.entities.remove(entity));
  entities = [];

  const trail = parseTrailWindow(settings.trailWindow);
  if (trail) drawTrailWindow(trail);
  else drawFullTrack();
  if (settings.plumbLine) drawPlumbLine();
  if (settings.labels) replay.flight.legs.forEach(drawLegLabels);
  drawGlow(trail);
  trackedPoint = addTrackedPoint();
  viewer.entities.resumeEvents();

  if (wasTracked) viewer.trackedEntity = trackedPoint;
  requestRender();
}

/** '0' = ganze Spur (null), '60' = 60 s davor und danach, 't60' = nur die letzten 60 s. */
function parseTrailWindow(value) {
  const seconds = Number(value.replace('t', ''));
  if (!seconds) return null;
  return { behind: seconds, ahead: value.startsWith('t') ? 0 : seconds };
}

function drawFullTrack() {
  for (const { isAirborne, indices } of splitByGroundContact()) {
    const positions = indices.map((i) => replay.path[i]);
    if (!isAirborne) {
      add({
        polyline: {
          positions,
          width: 2.5,
          clampToGround: elevation.terrain !== null,
          material: dashed(0.85, 10),
        },
      });
      continue;
    }
    add({ polyline: { positions, width: 2.5, material: TRACK_COLOR, arcType: ArcType.NONE } });
    if (settings.curtain) {
      add({
        wall: {
          positions,
          maximumHeights: indices.map((i) => replay.height[i]),
          minimumHeights: indices.map((i) => replay.ground[i]),
          material: TRACK_COLOR.withAlpha(0.14),
        },
      });
    }
  }
}

/** Zerlegt den Flug in Abschnitte am Boden und in der Luft, die lückenlos aneinander anschließen. */
function splitByGroundContact() {
  const { count, airborne, stepMs } = replay.flight;
  const step = Math.max(1, Math.round(FULL_TRACK_SPACING_MS / stepMs));
  const sections = [];
  let section = null;

  const visit = (i) => {
    const isAirborne = airborne[i] > 0.5;
    if (section?.isAirborne !== isAirborne) {
      section?.indices.push(i);
      section = { isAirborne, indices: [] };
      sections.push(section);
    }
    section.indices.push(i);
  };
  for (let i = 0; i < count - 1; i += step) visit(i);
  visit(count - 1);
  return sections.filter(({ indices }) => indices.length > 1);
}

function drawTrailWindow({ behind, ahead }) {
  add({
    polyline: {
      positions: movingSection(replay.path, behind, ahead),
      width: 3,
      material: TRACK_COLOR,
      arcType: ArcType.NONE,
    },
  });
  if (settings.curtain) {
    add({
      polyline: {
        positions: movingSection(replay.groundPath, behind, ahead),
        width: 2,
        material: dashed(0.7, 12),
        arcType: ArcType.NONE,
      },
    });
  }
}

function drawGlow(trail) {
  add({
    polyline: {
      positions: movingSection(replay.path, Math.min(GLOW_SECONDS, trail?.behind ?? GLOW_SECONDS), 0),
      width: 6,
      material: new Cesium.PolylineGlowMaterialProperty({ glowPower: 0.22, color: HELICOPTER_COLOR }),
      arcType: ArcType.NONE,
    },
  });
}

/** Ausschnitt der Spur rund um die aktuelle Stelle, der beim Abspielen mitwandert. */
function movingSection(path, secondsBehind, secondsAhead) {
  const { stepMs, count } = replay.flight;
  const stepsBehind = (secondsBehind * 1000) / stepMs;
  const stepsAhead = (secondsAhead * 1000) / stepMs;
  const spacing = Math.max(1, Math.round(TRAIL_SPACING_MS / stepMs));

  return new CallbackProperty(() => {
    const now = currentPosition();
    const first = Math.max(0, Math.floor(now - stepsBehind));
    const last = Math.min(count - 1, now + stepsAhead);
    const section = [];
    for (let i = first; i < last; i += spacing) section.push(path[i]);
    section.push(pointOn(path, last));
    return section;
  }, false);
}

function pointOn(path, position) {
  const index = Math.floor(position);
  const next = path[Math.min(path.length - 1, index + 1)];
  return Cartesian3.lerp(path[index], next, position - index, new Cartesian3());
}

function drawPlumbLine() {
  const { airborne } = replay.flight;
  add({
    polyline: {
      positions: new CallbackProperty(() => {
        const now = currentPosition();
        if (airborne[Math.round(now)] <= 0.5) return [];
        return [pointOn(replay.path, now), pointOn(replay.groundPath, now)];
      }, false),
      width: 1.5,
      material: Color.WHITE.withAlpha(0.8),
      arcType: ArcType.NONE,
    },
  });
}

function drawLegLabels(leg) {
  addMarker('Start', leg.startMs);
  addMarker('Landung', leg.endMs);
}

function addMarker(text, ms) {
  add({
    position: replay.path[Math.round(positionAt(ms))],
    point: {
      pixelSize: 9,
      color: HELICOPTER_COLOR,
      outlineColor: Color.BLACK,
      outlineWidth: 1.5,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
    label: {
      text: `${text} ${formatUtcMinutes(ms)}`,
      font: '600 13px Barlow, sans-serif',
      showBackground: true,
      backgroundColor: LABEL_BACKGROUND,
      pixelOffset: new Cartesian2(0, -22),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 60000),
    },
  });
}

function addTrackedPoint() {
  return add({
    position: new CallbackPositionProperty(() => pointOn(replay.path, currentPosition()), false),
    // Cesium folgt nur Objekten mit sichtbarem Körper, deshalb ein fast durchsichtiger Punkt.
    point: { pixelSize: 1, color: Color.WHITE.withAlpha(0.01) },
    viewFrom: new Cartesian3(-160, -160, 80),
  });
}

function dashed(alpha, dashLength) {
  return new Cesium.PolylineDashMaterialProperty({ color: Color.WHITE.withAlpha(alpha), dashLength });
}

onGeometryChange(drawTrack);
