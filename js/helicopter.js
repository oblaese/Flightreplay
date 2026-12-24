/** Das Hubschraubermodell: laden, in Fluglage bringen, Rotoren drehen. */
import { createDefaultModelUrl } from './default-model.js';
import { byId, showError, showMessage } from './dom.js';
import { DEG } from './math.js';
import { settings } from './settings.js';
import { deleteFile, loadFile, saveFile } from './storage.js';
import { clock, requestRender, scene } from './viewer.js';

const { Cartesian3, HeadingPitchRoll, Matrix3, Matrix4, Transforms } = Cesium;

const GLB_MAGIC = 0x46546c67; // „glTF“
export const DEFAULT_PIXEL_SIZE = 54; // so groß bleibt der Hubschrauber auch weit weg

const TAIL_ROTOR_NAME = /(tail|heck|anti).*rotor|rotor.*(tail|heck)|fenestron/i;
const MAIN_ROTOR_NAME = /(main|haupt).*rotor|rotor.*(main|haupt)|^rotor$|blades?$/i;
const TAIL_ROTOR_SPEED = 7; // Umdrehungen pro Sekunde, für das Auge gewählt
// Von oben gesehen dreht der Cabri im Uhrzeigersinn, der R44 dagegen.
const MAIN_ROTOR_SPEED = { r44: 1.7, g2: -1.7 };

// Eigene Modelle je Platz: { blob, url, name, yaw, scale, rotMain, rotTail, nodeNames, isAnimated }
const customModels = {};
let defaultModelUrl = null;

let model = null; // Cesium-Objekt des gerade gezeigten Modells
let modelUrl = null;
let spinningRotors = [];

export const isCustomSlot = () => settings.model !== 'std';
export const customModel = () => customModels[settings.model];
export const getModel = () => model;

/** Zeigt das in den Einstellungen gewählte Modell, ersatzweise das Standardmodell. */
export async function applyModel() {
  const custom = customModel();
  const url = custom?.url ?? (defaultModelUrl ??= createDefaultModelUrl());
  if (url === modelUrl) {
    if (model) model.scale = custom?.scale ?? 1;
    findRotors();
    return requestRender();
  }

  if (model) scene.primitives.remove(model);
  model = null;
  modelUrl = url;
  spinningRotors = [];
  try {
    const loaded = await Cesium.Model.fromGltfAsync({
      url,
      scale: custom?.scale ?? 1,
      minimumPixelSize: DEFAULT_PIXEL_SIZE,
      maximumScale: 250,
      cull: false,
      // Sonst würde Cesium den Hubschrauber zusammen mit dem Gelände in die Höhe ziehen.
      enableVerticalExaggeration: false,
      show: false,
    });
    if (url !== modelUrl) return loaded.destroy();

    model = scene.primitives.add(loaded);
    loaded.readyEvent.addEventListener(() => {
      loaded.activeAnimations.addAll({ loop: Cesium.ModelAnimationLoop.REPEAT });
      findRotors();
      requestRender();
    });
    requestRender();
  } catch (error) {
    showError('Modell konnte nicht geladen werden', error);
  }
}

// Wiederverwendete Zwischenspeicher, damit nicht in jedem Bild neue Objekte entstehen
const attitude = new HeadingPitchRoll();
const rotation = new Matrix3();
const rotationMatrix = new Matrix4();
const modelMatrix = new Matrix4();

export function updateHelicopter(pose, isVisible) {
  if (!model) return;
  model.show = isVisible;
  // Das Cesium-Modell schaut ohne Drehung nach Osten, Kurs 0 ist Norden.
  attitude.heading = pose.heading - 90 * DEG + (customModel()?.yaw ?? 0) * DEG;
  attitude.pitch = pose.pitch;
  attitude.roll = pose.roll;
  Matrix3.fromHeadingPitchRoll(attitude, rotation);
  Matrix4.fromRotationTranslation(rotation, Cartesian3.ZERO, rotationMatrix);
  Transforms.eastNorthUpToFixedFrame(pose.location, undefined, modelMatrix);
  model.modelMatrix = Matrix4.multiply(modelMatrix, rotationMatrix, modelMatrix);

  if (clock.shouldAnimate) spinRotors();
}

/** Rechnet einen Punkt im Modell (Meter; x links, y oben, z vorne) in die Welt um. */
export function modelPointToWorld({ x, y, z }) {
  const scale = model.scale;
  const point = new Cartesian3(z * scale, x * scale, y * scale);
  return Matrix4.multiplyByPoint(model.modelMatrix, point, point);
}

// --- Rotoren ---

/** Teile, die gedreht werden: vom Nutzer gewählt oder am Namen erkannt. '' = keines. */
export function rotorNames({ nodeNames, rotMain, rotTail }) {
  const isTail = (name) => TAIL_ROTOR_NAME.test(name);
  const isMain = (name) => MAIN_ROTOR_NAME.test(name) && !isTail(name);
  return {
    main: rotMain ?? nodeNames.find(isMain) ?? '',
    tail: rotTail ?? nodeNames.find(isTail) ?? '',
  };
}

function findRotors() {
  spinningRotors.forEach(({ node, restMatrix }) => (node.matrix = restMatrix));
  spinningRotors = [];
  const custom = customModel();
  if (!model?.ready || !custom) return;

  const { main, tail } = rotorNames(custom);
  addRotor(main, Matrix3.fromRotationY, MAIN_ROTOR_SPEED[settings.model]);
  addRotor(tail, Matrix3.fromRotationX, TAIL_ROTOR_SPEED);
}

function addRotor(name, rotationAroundAxis, turnsPerSecond) {
  const node = name && model.getNode(name);
  if (!node) return;
  const restMatrix = Matrix4.clone(node.originalMatrix);
  spinningRotors.push({ node, restMatrix, rotationAroundAxis, turnsPerSecond });
}

function spinRotors() {
  const seconds = performance.now() / 1000;
  for (const { node, restMatrix, rotationAroundAxis, turnsPerSecond } of spinningRotors) {
    const angle = 2 * Math.PI * ((turnsPerSecond * seconds) % 1);
    const spin = Matrix4.fromRotationTranslation(rotationAroundAxis(angle), Cartesian3.ZERO);
    node.matrix = Matrix4.multiply(restMatrix, spin, spin);
  }
}

// --- Eigene Modelle ---

const storageKey = (slot) => `model-${slot}`;

export async function restoreCustomModels() {
  for (const slot of Object.keys(MAIN_ROTOR_SPEED)) {
    const stored = await loadFile(storageKey(slot));
    if (!stored?.blob) continue;
    try {
      customModels[slot] = await prepareModel(stored);
    } catch (error) {
      console.warn(`Gespeichertes Modell „${slot}“ ist nicht lesbar.`, error);
    }
  }
}

async function prepareModel(stored) {
  return {
    yaw: 0,
    scale: 1,
    ...stored,
    url: URL.createObjectURL(stored.blob),
    ...(await inspectGlb(stored.blob)),
  };
}

/** Liest nur den JSON-Kopf der GLB-Datei. Geometrie und Texturen bleiben ungelesen. */
async function inspectGlb(blob) {
  const header = new DataView(await blob.slice(0, 20).arrayBuffer());
  if (header.byteLength < 20 || header.getUint32(0, true) !== GLB_MAGIC) {
    throw new Error('Das ist keine gültige GLB-Datei.');
  }
  const jsonLength = header.getUint32(12, true);
  const { nodes = [], animations = [] } = JSON.parse(await blob.slice(20, 20 + jsonLength).text());
  return {
    nodeNames: nodes.map((node) => node.name).filter(Boolean),
    isAnimated: animations.length > 0,
  };
}

export async function importModel(file) {
  const slot = settings.model;
  const previous = customModels[slot];
  try {
    const { yaw = 0, scale = 1 } = previous ?? {};
    customModels[slot] = await prepareModel({ blob: file, name: file.name, yaw, scale });
  } catch (error) {
    return showError('Modell konnte nicht geladen werden', error);
  }
  if (previous) URL.revokeObjectURL(previous.url);
  applyModel();
  await saveModel(slot);
}

export async function changeCustomModel(changes) {
  Object.assign(customModel(), changes);
  applyModel();
  await saveModel(settings.model);
}

async function saveModel(slot) {
  const { blob, name, yaw, scale, rotMain, rotTail } = customModels[slot];
  try {
    await saveFile(storageKey(slot), { blob, name, yaw, scale, rotMain, rotTail });
  } catch (error) {
    console.warn(error);
    showMessage('Das Modell passt nicht in den Browser-Speicher und ist nach dem Neuladen weg.', {
      isError: true,
    });
  }
}

export async function removeCustomModel() {
  const slot = settings.model;
  const removed = customModels[slot];
  delete customModels[slot];
  applyModel();
  if (removed) URL.revokeObjectURL(removed.url);
  await deleteFile(storageKey(slot));
}

export function showModelOptions() {
  const custom = customModel();
  byId('model-select').value = settings.model;
  byId('model-options').hidden = !isCustomSlot();
  byId('model-status').textContent = custom
    ? `Eigenes Modell geladen (${custom.name}).`
    : 'Noch kein Modell geladen. Bis dahin wird das Standardmodell gezeigt.';
  byId('model-yaw').value = String(custom?.yaw ?? 0);
  byId('model-scale').value = custom?.scale ?? 1;
  byId('model-adjustments').hidden = !custom;
  if (!custom) return;

  const { main, tail } = rotorNames(custom);
  fillRotorSelect(byId('main-rotor'), custom.nodeNames, main);
  fillRotorSelect(byId('tail-rotor'), custom.nodeNames, tail);
  byId('rotor-info').textContent = rotorInfo(custom, main, tail);
}

function fillRotorSelect(select, nodeNames, selected) {
  select.replaceChildren(new Option('keiner', ''), ...nodeNames.map((name) => new Option(name, name)));
  select.value = selected;
}

function rotorInfo({ isAnimated }, main, tail) {
  if (isAnimated) return 'Das Modell bringt eine eigene Animation mit.';
  if (!main && !tail) return 'Keine Rotoren erkannt. Wähle sie oben aus, falls sie anders heißen.';
  return 'Die gewählten Teile drehen sich beim Abspielen.';
}
