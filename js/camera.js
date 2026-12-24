/** Kameramodi: overview (Übersicht), follow (Folgen), chase (Hinterher), cockpit. */
import { byId } from './dom.js';
import { getModel, customModel, modelPointToWorld } from './helicopter.js';
import { DEG, clamp } from './math.js';
import { replay } from './replay.js';
import { settings } from './settings.js';
import { readValue, writeValue } from './storage.js';
import { trackedPoint } from './track.js';
import { camera, requestRender, scene, viewer } from './viewer.js';

const { Cartesian3, HeadingPitchRange, Matrix4, Transforms } = Cesium;

const DEFAULT_LENS = { fov: camera.frustum.fov, near: camera.frustum.near };
const COCKPIT_FOV = 1.25; // Radiant, etwas weiter als normal
const CHASE_PITCH = -0.32;
const CHASE_DISTANCE = { min: 30, max: 1500 };

// Augen des Piloten auf dem rechten Sitz, in Modellkoordinaten (x links, y oben, z vorne)
const PILOT_EYES = {
  g2: { x: -0.31, y: 0.93, z: 0.02 },
  r44: { x: -0.32, y: 1.05, z: 0.5 },
};
// Ohne Innenraum schwebt die Kamera vor dem Mast, damit nichts im Bild ist.
const FREE_VIEW = { forward: 0.9, up: 1.3 };

let mode = 'overview';
let chaseDistance = 95;
let lookAround = { heading: 0, pitch: 0 };
let headPosition = null;

export const getCameraMode = () => mode;

export function setCameraMode(newMode) {
  mode = newMode;
  const isCockpit = mode === 'cockpit';
  lookAround = { heading: 0, pitch: 0 };
  camera.frustum.fov = isCockpit ? COCKPIT_FOV : DEFAULT_LENS.fov;
  camera.frustum.near = DEFAULT_LENS.near;

  viewer.trackedEntity = undefined;
  camera.lookAtTransform(Matrix4.IDENTITY);
  // In diesen beiden Modi führt das Replay die Kamera, nicht die Maus.
  scene.screenSpaceCameraController.enableInputs = mode === 'overview' || mode === 'follow';

  if (mode === 'follow') viewer.trackedEntity = trackedPoint;
  if (mode === 'overview') flyToOverview();

  document.querySelectorAll('[data-camera]').forEach((button) => {
    button.classList.toggle('active', button.dataset.camera === mode);
  });
  byId('chase-zoom').hidden = mode !== 'chase';
  requestRender();
}

function flyToOverview() {
  if (!replay.bounds) return;
  camera.flyToBoundingSphere(replay.bounds, {
    duration: 1.2,
    offset: new HeadingPitchRange(0, -0.75, replay.bounds.radius * 4),
  });
}

export function zoomChaseCamera(factor) {
  chaseDistance = clamp(chaseDistance * factor, CHASE_DISTANCE.min, CHASE_DISTANCE.max);
  requestRender();
}

export const isHelicopterVisible = () => mode !== 'cockpit' || sitsInModel();

/** Führt die Kamera nach. Muss nach updateHelicopter() laufen, weil das Cockpit am Modell hängt. */
export function updateCamera(pose) {
  if (mode === 'chase') {
    camera.lookAt(pose.location, new HeadingPitchRange(pose.heading, CHASE_PITCH, chaseDistance));
  } else if (mode === 'cockpit') {
    updateCockpit(pose);
  }
}

// --- Cockpit ---

const sitsInModel = () => settings.cockpitInterior && Boolean(customModel()) && getModel() !== null;

function updateCockpit(pose) {
  const isInside = sitsInModel();
  // Im Modell sind Teile nur Zentimeter vom Auge entfernt.
  camera.frustum.near = isInside ? 0.03 : 0.3;

  const view = isInside
    ? { destination: modelPointToWorld(getHeadPosition()), pitch: pose.pitch - 0.24, roll: pose.roll }
    : { destination: freeViewpoint(pose), pitch: pose.pitch * 0.8 - 0.14, roll: pose.roll * 0.85 };
  camera.setView({
    destination: view.destination,
    orientation: {
      heading: pose.heading + lookAround.heading,
      pitch: view.pitch + lookAround.pitch,
      roll: settings.cockpitRoll ? view.roll : 0,
    },
  });
}

function freeViewpoint({ location, heading }) {
  const { forward, up } = FREE_VIEW;
  const offset = new Cartesian3(Math.sin(heading) * forward, Math.cos(heading) * forward, up);
  return Matrix4.multiplyByPoint(Transforms.eastNorthUpToFixedFrame(location), offset, offset);
}

const headPositionKey = () => `eye-${settings.model}`;
const defaultHeadPosition = () => PILOT_EYES[settings.model] ?? PILOT_EYES.r44;

function getHeadPosition() {
  if (headPosition?.model !== settings.model) {
    const stored = JSON.parse(readValue(headPositionKey()) ?? 'null');
    headPosition = { ...(stored ?? defaultHeadPosition()), model: settings.model };
  }
  return headPosition;
}

/** Abweichung vom normalen Sitzplatz in Zentimetern, für die Regler. */
export function getHeadOffset(axis) {
  return Math.round((getHeadPosition()[axis] - defaultHeadPosition()[axis]) * 100);
}

export function setHeadOffset(axis, centimeters) {
  const position = getHeadPosition();
  position[axis] = defaultHeadPosition()[axis] + centimeters / 100;
  const { x, y, z } = position;
  writeValue(headPositionKey(), JSON.stringify({ x, y, z }));
  requestRender();
}

export function resetHeadPosition() {
  writeValue(headPositionKey(), null);
  headPosition = null;
  requestRender();
}

/** Im Cockpit mit Maus oder Finger umsehen, ein Doppelklick schaut wieder nach vorne. */
export function enableLookingAround() {
  const { canvas } = scene;
  let drag = null;

  canvas.addEventListener('pointerdown', (event) => {
    if (mode === 'cockpit') drag = { x: event.clientX, y: event.clientY, ...lookAround };
  });
  window.addEventListener('pointermove', (event) => {
    if (!drag || mode !== 'cockpit') return;
    const radiansPerPixel = 1.6 / Math.max(300, canvas.clientWidth);
    lookAround = {
      heading: clamp(drag.heading - (event.clientX - drag.x) * radiansPerPixel * 1.4, -150 * DEG, 150 * DEG),
      pitch: clamp(drag.pitch + (event.clientY - drag.y) * radiansPerPixel, -63 * DEG, 34 * DEG),
    };
    requestRender();
  });
  const stopDragging = () => (drag = null);
  window.addEventListener('pointerup', stopDragging);
  window.addEventListener('pointercancel', stopDragging);
  canvas.addEventListener('dblclick', () => {
    lookAround = { heading: 0, pitch: 0 };
    requestRender();
  });
}
