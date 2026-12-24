/** Einstieg: lädt Flüge, verbindet die Module und startet die Anwendung. */
import { loadAirspaces } from './airspace.js';
import {
  enableLookingAround,
  isHelicopterVisible,
  setCameraMode,
  updateCamera,
  zoomChaseCamera,
} from './camera.js';
import { byId, describeError, showError, showMessage } from './dom.js';
import { buildFlight } from './flight-data.js';
import { formatDate } from './format.js';
import { applyModel, restoreCustomModels, showModelOptions, updateHelicopter } from './helicopter.js';
import { refreshHud, showFlightInfo, updateHud, updatePlayButton } from './hud.js';
import { parseKml } from './kml.js';
import { setupLayout } from './layout.js';
import {
  currentPosition,
  onGeometryChange,
  poseAt,
  replay,
  seek,
  seekToLeg,
  setFlight,
  togglePlayback,
} from './replay.js';
import { setupSettingsPanel } from './settings-panel.js';
import { loadFile, saveFile } from './storage.js';
import { applyPhotorealistic, calibrateHeights, loadTerrain } from './terrain.js';
import { setupVideoExport } from './video-export.js';
import { camera, clock, requestRender, scene, setSunlight } from './viewer.js';

const LAST_FLIGHT_KEY = 'lastkml';

// --- Flug laden ---

async function openFile(file) {
  if (!file) return;
  if (/\.kmz$/i.test(file.name)) {
    return showLoadError('KMZ (gezippt) wird nicht unterstützt. Bitte als KML exportieren oder entpacken.');
  }
  const text = await file.text();
  const isOpen = await openFlight(text, file.name.replace(/\.[^.]+$/, ''));
  if (isOpen) rememberFlight(text);
}

async function openFlight(kml, fallbackName) {
  try {
    const { name, tracks } = parseKml(kml);
    setFlight(buildFlight(tracks), name || fallbackName);
  } catch (error) {
    console.error(error);
    showLoadError(describeError(error));
    return false;
  }

  showMessage('');
  setSunlight(replay.flight.lon[0], replay.flight.lat[0]);
  showFlightInfo();
  byId('landing').hidden = true;
  document.body.classList.remove('no-flight');

  // Erst wenn die Höhen feststehen, weiß die Kamera, wohin sie fliegen soll.
  const { flight } = replay;
  await calibrateHeights();
  if (flight === replay.flight) setCameraMode('overview');
  return true;
}

function showLoadError(text) {
  const isLanding = document.body.classList.contains('no-flight');
  if (!isLanding) return showMessage(text, { isError: true });
  byId('landing-error').textContent = text;
  byId('landing-error').hidden = false;
}

function rememberFlight(text) {
  saveFile(LAST_FLIGHT_KEY, { text, label: replay.name, t: replay.flight.startMs }).catch((error) =>
    console.warn('Flug konnte nicht gemerkt werden.', error),
  );
}

async function offerLastFlight() {
  const last = await loadFile(LAST_FLIGHT_KEY);
  if (!last?.text) return;
  const button = byId('reopen-last');
  button.hidden = false;
  button.textContent = `Zuletzt geöffnet: ${last.label} · ${formatDate(last.t)}`;
  button.addEventListener('click', () => openFlight(last.text, last.label));
}

// --- Bedienung ---

function setupFileInputs() {
  for (const id of ['landing-file', 'toolbar-file']) {
    byId(id).addEventListener('change', (event) => {
      openFile(event.target.files[0]);
      event.target.value = '';
    });
  }

  const setDragging = (isDragging) => document.body.classList.toggle('dragging', isDragging);
  document.addEventListener('dragover', (event) => {
    event.preventDefault();
    setDragging(true);
  });
  document.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) setDragging(false);
  });
  document.addEventListener('drop', (event) => {
    event.preventDefault();
    setDragging(false);
    openFile(event.dataTransfer.files[0]);
  });
}

function setupPlaybackControls() {
  byId('play').addEventListener('click', () => {
    togglePlayback();
    updatePlayButton();
  });
  byId('timeline').addEventListener('input', (event) => seek(Number(event.target.value)));
  byId('flight-select').addEventListener('change', (event) => seekToLeg(Number(event.target.value)));

  const speedButtons = document.querySelectorAll('[data-speed]');
  speedButtons.forEach((button) => {
    button.addEventListener('click', () => {
      clock.multiplier = Number(button.dataset.speed);
      speedButtons.forEach((other) => other.classList.toggle('active', other === button));
    });
  });

  document.querySelectorAll('[data-camera]').forEach((button) => {
    button.addEventListener('click', () => setCameraMode(button.dataset.camera));
  });
  byId('zoom-in').addEventListener('click', () => zoomChaseCamera(0.75));
  byId('zoom-out').addEventListener('click', () => zoomChaseCamera(1.33));
}

function setupFrameUpdates() {
  clock.onTick.addEventListener(() => {
    if (clock.shouldAnimate && Cesium.JulianDate.greaterThanOrEquals(clock.currentTime, clock.stopTime)) {
      clock.shouldAnimate = false;
    }
    updatePlayButton();
    updateHud();
  });
  scene.preRender.addEventListener(() => {
    if (!replay.height) return;
    const pose = poseAt(currentPosition());
    updateHelicopter(pose, isHelicopterVisible());
    updateCamera(pose);
  });
  onGeometryChange(refreshHud);
}

function reportUncaughtErrors() {
  window.addEventListener('error', (event) => event.error && showError('Fehler', event.error));
  window.addEventListener('unhandledrejection', (event) => showError('Fehler', event.reason));
}

// --- Start ---

async function start() {
  reportUncaughtErrors();
  setupLayout();
  setupFileInputs();
  setupPlaybackControls();
  setupSettingsPanel();
  setupVideoExport();
  setupFrameUpdates();
  enableLookingAround();

  camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(9.6, 47.2, 1400000),
    orientation: { heading: 0, pitch: -1.15, roll: 0 },
  });
  byId('loading').remove();
  requestRender();

  offerLastFlight();
  loadTerrain();
  applyPhotorealistic();
  loadAirspaces().then(refreshHud);
  await restoreCustomModels();
  showModelOptions();
  applyModel();
}

start();
