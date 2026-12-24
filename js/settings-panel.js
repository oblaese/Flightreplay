/** Verbindet die Bedienelemente im Einstellungs-Panel mit dem Rest der Anwendung. */
import { drawAirspaces, importAirspaces, removeOwnAirspaces } from './airspace.js';
import { getHeadOffset, resetHeadPosition, setHeadOffset } from './camera.js';
import { byId } from './dom.js';
import { formatFactor, withSign } from './format.js';
import * as helicopter from './helicopter.js';
import { refreshHud } from './hud.js';
import { toggleDrawer } from './layout.js';
import { elevation, updateGeometry } from './replay.js';
import { saveSetting, settings } from './settings.js';
import { applyPhotorealistic, getOwnToken, setOwnToken, showTerrainStatus } from './terrain.js';
import { drawTrack } from './track.js';
import { applyQuality, applyRelief, requestRender } from './viewer.js';

export function setupSettingsPanel() {
  byId('open-settings').addEventListener('click', () => {
    byId('token-input').value = getOwnToken();
    toggleDrawer('settings');
  });
  byId('close-settings').addEventListener('click', () => toggleDrawer('settings', false));

  setupMapTab();
  setupViewTab();
  setupModelTab();
  setupAirspaceTab();
}

// --- Helfer: Bedienelement <-> gespeicherte Einstellung ---

function bindSwitch(id, setting, onChange) {
  const input = byId(id);
  input.checked = settings[setting];
  input.addEventListener('change', () => {
    saveSetting(setting, input.checked);
    onChange();
  });
}

function bindSelect(id, setting, onChange) {
  const select = byId(id);
  select.value = settings[setting];
  select.addEventListener('change', () => {
    saveSetting(setting, select.value);
    onChange();
  });
}

/** Regler mit Wertanzeige. Teure Neuberechnungen laufen erst beim Loslassen (onChange). */
function bindSlider(id, { value, format, onInput = () => {}, onChange = () => {} }) {
  const slider = byId(id);
  const label = byId(`${id}-value`);
  const showValue = () => (label.textContent = format(Number(slider.value)));
  slider.value = value;
  showValue();
  slider.addEventListener('input', () => {
    showValue();
    onInput(Number(slider.value));
  });
  slider.addEventListener('change', () => onChange(Number(slider.value)));
}

function bindFile(id, onFile) {
  byId(id).addEventListener('change', async (event) => {
    const [file] = event.target.files;
    if (file) await onFile(file);
    event.target.value = '';
  });
}

// --- Reiter ---

function setupMapTab() {
  const tokenInput = byId('token-input');
  byId('token-save').addEventListener('click', () => setOwnToken(tokenInput.value));
  byId('token-clear').addEventListener('click', () => {
    tokenInput.value = '';
    setOwnToken('');
  });

  bindSwitch('opt-google3d', 'google3d', applyPhotorealistic);
  bindSwitch('opt-contours', 'contours', applyRelief);
  bindSlider('exaggeration', {
    value: settings.exaggeration,
    format: formatFactor,
    onChange: (factor) => {
      saveSetting('exaggeration', factor);
      applyRelief();
      updateGeometry();
      showTerrainStatus();
    },
  });
  bindSlider('height-offset', {
    value: elevation.offset,
    format: (meters) => `${withSign(meters)} m`,
    onChange: (meters) => {
      elevation.offset = meters;
      updateGeometry();
      showTerrainStatus();
    },
  });
}

function setupViewTab() {
  bindSelect('trail-window', 'trailWindow', drawTrack);
  bindSwitch('opt-curtain', 'curtain', drawTrack);
  bindSwitch('opt-plumb-line', 'plumbLine', drawTrack);
  bindSwitch('opt-labels', 'labels', drawTrack);
  bindSelect('quality', 'quality', applyQuality);

  bindSwitch('opt-cockpit-roll', 'cockpitRoll', requestRender);
  bindSwitch('opt-cockpit-interior', 'cockpitInterior', () => {
    showHeadPosition();
    requestRender();
  });
  for (const axis of ['x', 'y', 'z']) {
    bindSlider(`head-${axis}`, {
      value: getHeadOffset(axis),
      format: formatCentimeters,
      onInput: (centimeters) => setHeadOffset(axis, centimeters),
    });
  }
  byId('head-reset').addEventListener('click', () => {
    resetHeadPosition();
    showHeadPosition();
  });
  showHeadPosition();
}

const formatCentimeters = (centimeters) => `${withSign(centimeters)} cm`;

function showHeadPosition() {
  byId('head-position').hidden = !helicopter.isCustomSlot() || !settings.cockpitInterior;
  for (const axis of ['x', 'y', 'z']) {
    const offset = getHeadOffset(axis);
    byId(`head-${axis}`).value = offset;
    byId(`head-${axis}-value`).textContent = formatCentimeters(offset);
  }
}

function setupModelTab() {
  bindSelect('model-select', 'model', () => {
    helicopter.applyModel();
    helicopter.showModelOptions();
    showHeadPosition();
  });
  bindFile('model-file', async (file) => {
    await helicopter.importModel(file);
    helicopter.showModelOptions();
  });
  byId('model-remove').addEventListener('click', () => {
    helicopter.removeCustomModel();
    helicopter.showModelOptions();
  });

  const bindModelProperty = (id, property, read) => {
    byId(id).addEventListener('change', (event) => {
      helicopter.changeCustomModel({ [property]: read(event.target.value) });
      helicopter.showModelOptions();
    });
  };
  bindModelProperty('model-yaw', 'yaw', Number);
  bindModelProperty('model-scale', 'scale', (value) => Math.max(0.01, Number(value) || 1));
  bindModelProperty('main-rotor', 'rotMain', String);
  bindModelProperty('tail-rotor', 'rotTail', String);
}

function setupAirspaceTab() {
  const redraw = () => {
    drawAirspaces();
    refreshHud();
  };
  bindSwitch('opt-airspaces', 'airspaces', redraw);
  bindSwitch('opt-minor-airspaces', 'minorAirspaces', redraw);
  bindFile('airspace-file', async (file) => {
    await importAirspaces(file);
    refreshHud();
  });
  byId('airspace-remove').addEventListener('click', async () => {
    await removeOwnAirspaces();
    refreshHud();
  });
}
