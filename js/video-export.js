/** Rechnet den Flug Bild für Bild in ein Video um (WebCodecs) und bietet es zum Speichern an. */
import { getCameraMode, setCameraMode } from './camera.js';
import { byId, describeError } from './dom.js';
import { DEFAULT_PIXEL_SIZE, getModel } from './helicopter.js';
import { toggleDrawer } from './layout.js';
import { positionAt, replay, toJulianDate } from './replay.js';
import { areTilesLoaded, isPhotorealistic } from './terrain.js';
import { planCamera } from './video-camera.js';
import { VideoOverlay } from './video-overlay.js';
import { applyQuality, camera, clock, scene, viewer } from './viewer.js';

const FPS = 30;
const BITS_PER_PIXEL = 0.14;
const KEYFRAME_INTERVAL = 2 * FPS;
const MAX_QUEUED_FRAMES = 3;

// Wie lange ein Bild höchstens auf fehlende Kartenkacheln wartet
const TILE_WAIT_MS = { first: 6000, transition: 400, follow: 200 };
const PHOTO_TILE_FACTOR = 2.5;

const MP4 = {
  library: 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.js',
  global: 'Mp4Muxer',
  extension: 'mp4',
};
const WEBM = {
  library: 'https://cdn.jsdelivr.net/npm/webm-muxer@5.1.4/build/webm-muxer.js',
  global: 'WebMMuxer',
  extension: 'webm',
};
// In Reihenfolge der Vorliebe: H.264 läuft überall, VP9 und VP8 sind der Ersatz.
const CODECS = [
  { container: MP4, codec: 'avc1.640033', track: 'avc' },
  { container: MP4, codec: 'avc1.4d0033', track: 'avc' },
  { container: MP4, codec: 'avc1.42e033', track: 'avc' },
  { container: WEBM, codec: 'vp09.00.40.08', track: 'V_VP9' },
  { container: WEBM, codec: 'vp8', track: 'V_VP8' },
];

let abortController = null; // gesetzt, solange ein Export läuft
let result = null; // { file, url }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function exportVideo() {
  const [width, height] = byId('export-format').value.split('x').map(Number);
  const duration = Number(byId('export-length').value);
  const leg = replay.flight.legs[Number(byId('flight-select').value)] ?? replay.flight.legs[0];

  abortController = new AbortController();
  showStep('progress');
  showExportMessage('');
  try {
    const encoder = await createEncoder(width, height);
    const plan = planCamera({ leg, duration, width, height });
    const blob = await renderInStudio({ width, height }, () =>
      renderFrames({ plan, duration, width, height, encoder, signal: abortController.signal }),
    );
    showResult(blob, encoder.extension, `${width}×${height} · ${duration} s · ${plan.summary}`);
  } catch (error) {
    showStep('form');
    if (error.name === 'AbortError') showExportMessage('Export abgebrochen.');
    else {
      console.error(error);
      showExportMessage(`Video-Export fehlgeschlagen: ${describeError(error)}`, true);
    }
  } finally {
    abortController = null;
  }
}

/** Stellt die Karte für die Dauer von `render` auf Videogröße um und danach alles zurück. */
async function renderInStudio({ width, height }, render) {
  const map = byId('map');
  const model = getModel();
  const cameraMode = getCameraMode();
  const time = clock.currentTime.clone();

  document.body.classList.add('exporting');
  setCameraMode('export');
  clock.shouldAnimate = false;
  viewer.useDefaultRenderLoop = false;
  scene.requestRenderMode = false;
  map.style.cssText = `inset: auto; left: 0; top: 0; width: ${width}px; height: ${height}px`;
  viewer.resolutionScale = 1 / (window.devicePixelRatio || 1);
  viewer.resize();
  if (model) model.minimumPixelSize = Math.round((70 * Math.min(width, height)) / 720);

  try {
    return await render();
  } finally {
    if (model) model.minimumPixelSize = DEFAULT_PIXEL_SIZE;
    map.style.cssText = '';
    scene.requestRenderMode = true;
    viewer.useDefaultRenderLoop = true;
    applyQuality();
    viewer.resize();
    clock.currentTime = time;
    document.body.classList.remove('exporting');
    setCameraMode(cameraMode);
  }
}

async function renderFrames({ plan, duration, width, height, encoder, signal }) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const overlay = new VideoOverlay(canvas.getContext('2d', { alpha: false }), {
    showInstruments: byId('export-instruments').checked,
  });
  const frameCount = Math.round(duration * FPS);
  const startedAt = performance.now();

  try {
    for (let frame = 0; frame < frameCount; frame++) {
      signal.throwIfAborted();
      const shot = plan.shotAt(frame / FPS);
      await renderMap(shot, TILE_WAIT_MS[frame === 0 ? 'first' : shot.phase]);
      overlay.draw(scene.canvas, {
        ...shot,
        index: Math.round(positionAt(shot.ms)),
        progress: (shot.ms - plan.startMs) / (plan.endMs - plan.startMs),
      });
      await encoder.addFrame(canvas, frame);

      if (frame % 3 === 0) {
        showProgress(frame + 1, frameCount, performance.now() - startedAt);
        await sleep(0); // lässt den Browser Fortschritt zeichnen und Klicks annehmen
      }
    }
    return await encoder.finish();
  } catch (error) {
    encoder.close();
    throw error;
  }
}

async function renderMap({ ms, target, heading, pitch, range }, maxWait) {
  clock.currentTime = toJulianDate(ms);
  camera.lookAt(target, new Cesium.HeadingPitchRange(heading, pitch, range));
  viewer.render();

  const deadline = performance.now() + maxWait * (isPhotorealistic() ? PHOTO_TILE_FACTOR : 1);
  while (!areTilesLoaded() && performance.now() < deadline) {
    await sleep(12);
    viewer.render();
  }
}

// --- Encoder ---

async function createEncoder(width, height) {
  if (!window.VideoEncoder) {
    throw new Error(
      'Dieser Browser kann keine Videos erzeugen. Bitte aktuellen Chrome, Edge oder Safari ab Version 17 nutzen.',
    );
  }
  const { container, track, config } = await findCodec(width, height);
  await loadLibrary(container);
  const { Muxer, ArrayBufferTarget } = window[container.global];
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: track, width, height, frameRate: FPS },
    firstTimestampBehavior: 'offset',
    ...(container === MP4 && { fastStart: 'in-memory' }),
  });

  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => muxer.addVideoChunk(chunk, metadata),
    error: (error) => (failure = error),
  });
  encoder.configure(config);

  return {
    extension: container.extension,
    async addFrame(canvas, index) {
      if (failure) throw failure;
      const frameDuration = 1e6 / FPS; // Mikrosekunden
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(index * frameDuration),
        duration: Math.round(frameDuration),
      });
      encoder.encode(frame, { keyFrame: index % KEYFRAME_INTERVAL === 0 });
      frame.close();
      while (encoder.encodeQueueSize > MAX_QUEUED_FRAMES && !failure) await sleep(4);
    },
    async finish() {
      await encoder.flush();
      encoder.close();
      muxer.finalize();
      return new Blob([target.buffer], { type: `video/${container.extension}` });
    },
    close() {
      if (encoder.state !== 'closed') encoder.close();
    },
  };
}

async function findCodec(width, height) {
  for (const { container, codec, track } of CODECS) {
    const config = {
      codec,
      width,
      height,
      framerate: FPS,
      bitrate: Math.round(width * height * FPS * BITS_PER_PIXEL),
      ...(track === 'avc' && { avc: { format: 'avc' } }),
    };
    const support = await VideoEncoder.isConfigSupported(config).catch(() => null);
    if (support?.supported) return { container, track, config };
  }
  throw new Error('Kein passender Video-Encoder in diesem Browser gefunden.');
}

/** Die Muxer werden erst beim ersten Export gebraucht und deshalb nachgeladen. */
function loadLibrary({ library, global }) {
  if (window[global]) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = library;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`${library} konnte nicht geladen werden.`));
    document.head.append(script);
  });
}

// --- Oberfläche ---

function showStep(step) {
  for (const name of ['form', 'progress', 'result']) byId(`export-${name}`).hidden = name !== step;
}

function showExportMessage(text, isError = false) {
  const element = byId('export-message');
  element.textContent = text;
  element.hidden = !text;
  element.classList.toggle('error', isError);
}

function showProgress(done, total, elapsedMs) {
  const secondsLeft = ((elapsedMs / done) * (total - done)) / 1000;
  const remaining = secondsLeft > 90 ? `${Math.round(secondsLeft / 60)} min` : `${Math.round(secondsLeft)} s`;
  byId('export-bar').style.width = `${(100 * done) / total}%`;
  byId('export-progress-text').textContent = `Bild ${done} von ${total} · noch ca. ${remaining}`;
}

function showResult(blob, extension, details) {
  if (result) URL.revokeObjectURL(result.url);
  const date = new Date(replay.flight.startMs).toISOString().slice(0, 10);
  const name = replay.name
    .replace(/[^\w\-. ]+/g, '')
    .trim()
    .replace(/\s+/g, '-');
  const file = new File([blob], `Replay-${name}-${date}.${extension}`, { type: blob.type });
  result = { file, url: URL.createObjectURL(file) };

  byId('export-video').src = result.url;
  byId('export-download').href = result.url;
  byId('export-download').download = file.name;
  byId('export-share').hidden = !navigator.canShare?.({ files: [file] });
  byId('export-info').textContent = `${file.name} · ${(file.size / 1e6).toFixed(1)} MB · ${details}`;
  showStep('result');
}

export function setupVideoExport() {
  const isExporting = () => abortController !== null;
  if (window.innerWidth < 900) byId('export-format').value = '1280x720';

  byId('open-export').addEventListener('click', () => {
    if (!isExporting()) showExportMessage('');
    toggleDrawer('export', true);
  });
  byId('close-export').addEventListener('click', () => {
    if (!isExporting()) toggleDrawer('export', false);
  });
  byId('export-start').addEventListener('click', () => {
    if (!isExporting() && replay.height) exportVideo();
  });
  byId('export-cancel').addEventListener('click', () => abortController?.abort());
  byId('export-again').addEventListener('click', () => showStep('form'));
  byId('export-share').addEventListener('click', () => {
    navigator
      .share({ files: [result.file], title: `Flug-Replay ${replay.name}` })
      .catch((error) => console.info('Teilen abgebrochen.', error));
  });
}
