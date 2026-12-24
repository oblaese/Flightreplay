/** Zeichnet Lufträume rund um den Flug und meldet, in welchem man sich gerade befindet. */
import * as data from './airspace-data.js';
import { byId, describeError, showMessage } from './dom.js';
import { elevation, onGeometryChange, replay } from './replay.js';
import { settings } from './settings.js';
import { deleteFile, loadFile, saveFile } from './storage.js';
import { requestRender, viewer } from './viewer.js';

const { Cartesian3, Color } = Cesium;

const STORAGE_KEY = 'airspaces';
const MARGIN_DEGREES = 0.35; // Umkreis um den Flug, etwa 25–40 km
const MAX_LISTED = 60;
const BELOW_GROUND = 400; // Bodennahe Lufträume beginnen unter dem Gelände, damit kein Spalt bleibt

let airspaces = [];
let source = null; // 'own' = eigene Datei, 'site' = von der Seite mitgeliefert
let nearby = [];
let entities = [];

export async function loadAirspaces() {
  const stored = await loadFile(STORAGE_KEY);
  if (stored) {
    try {
      return useAirspaces(stored, 'own');
    } catch (error) {
      console.warn('Gespeicherte Lufträume sind nicht lesbar.', error);
    }
  }
  await loadSiteAirspaces();
}

async function loadSiteAirspaces() {
  try {
    const response = await fetch(window.REPLAY_CONFIG?.airspaceUrl || 'airspace.geojson', {
      cache: 'no-cache',
    });
    if (response.ok && source !== 'own') useAirspaces(await response.text(), 'site');
  } catch (error) {
    console.warn('Mitgelieferte Lufträume sind nicht lesbar.', error);
  }
}

export async function importAirspaces(file) {
  try {
    const text = await file.text();
    useAirspaces(text, 'own');
    showMessage(`${airspaces.length} Lufträume geladen.`, { hideAfterMs: 3500 });
    await saveFile(STORAGE_KEY, text);
  } catch (error) {
    showMessage(`Luftraumdatei: ${describeError(error)}`, { isError: true });
  }
}

export async function removeOwnAirspaces() {
  airspaces = [];
  source = null;
  drawAirspaces();
  await deleteFile(STORAGE_KEY);
  await loadSiteAirspaces();
}

function useAirspaces(geoJson, newSource) {
  airspaces = data.parseAirspaces(geoJson);
  source = newSource;
  drawAirspaces();
}

export function drawAirspaces() {
  const { flight } = replay;
  nearby = [];
  if (flight && airspaces.length) {
    const flightBounds = data.boundsOf(Array.from(flight.lon, (lon, i) => [lon, flight.lat[i]]));
    nearby = airspaces.filter(
      (airspace) =>
        data.boundsOverlap(airspace.bounds, flightBounds, MARGIN_DEGREES) &&
        data.isRelevant(airspace, settings.minorAirspaces),
    );
  }

  viewer.entities.suspendEvents();
  entities.forEach((entity) => viewer.entities.remove(entity));
  entities = settings.airspaces && replay.height ? nearby.flatMap(addAirspace) : [];
  viewer.entities.resumeEvents();
  requestRender();
  showAirspaceList();
}

function addAirspace(airspace) {
  const { ring, lower, upper } = airspace;
  const color = Color.fromCssColorString(data.airspaceColor(airspace));
  const bottom = displayHeight(lower);
  const top = Math.max(displayHeight(upper), bottom + 50);

  const volume = viewer.entities.add({
    polygon: {
      hierarchy: Cartesian3.fromDegreesArray(ring.flat()),
      height: bottom,
      extrudedHeight: top,
      material: color.withAlpha(0.09),
      outline: true,
      outlineColor: color.withAlpha(0.75),
    },
  });
  const upperEdge = viewer.entities.add({
    polyline: {
      positions: Cartesian3.fromDegreesArrayHeights(ring.flatMap(([lon, lat]) => [lon, lat, top])),
      width: 2,
      material: color.withAlpha(0.9),
    },
  });
  return [volume, upperEdge];
}

/** Rechnet eine Luftraumgrenze in die Höhe um, in der sie auf der Karte erscheint. */
function displayHeight({ meters, reference }) {
  if (!elevation.terrain) {
    if (reference === 'GND') return -BELOW_GROUND / 2;
    return reference === 'AGL' ? meters : meters - airfieldAltitude();
  }
  const ground = medianGround();
  const raisedGround = ground * settings.exaggeration;
  if (reference === 'GND') return raisedGround - BELOW_GROUND;
  if (reference === 'AGL') return raisedGround + meters;
  return meters + elevation.geoid + (raisedGround - ground);
}

function medianGround() {
  const sorted = Float64Array.from(elevation.terrain).sort();
  return sorted[Math.floor(sorted.length / 2)];
}

function airfieldAltitude() {
  const { legs, points } = replay.flight;
  return Math.min(...legs.map((leg) => points[leg.first].smoothAltitude - 1));
}

export function airspacesAt(index) {
  const { flight } = replay;
  if (!nearby.length || flight.airborne[index] < 0.5) return '';
  const ground = groundAltitude();
  return nearby
    .filter((airspace) =>
      data.contains(airspace, flight.lon[index], flight.lat[index], flight.altitude[index], ground),
    )
    .map((airspace) => `${data.airspaceLabel(airspace)} ${airspace.name}`)
    .join(' · ');
}

// Ändert sich nur mit der Geometrie, wird aber in jedem Bild gebraucht.
let cachedGroundAltitude = null;
function groundAltitude() {
  cachedGroundAltitude ??= elevation.terrain ? medianGround() - elevation.geoid : airfieldAltitude();
  return cachedGroundAltitude;
}

function showAirspaceList() {
  const origin = source === 'own' ? 'aus deiner Datei' : 'von der Seite mitgeliefert';
  byId('airspace-status').textContent = airspaces.length
    ? `${airspaces.length} Lufträume ${origin}, ${nearby.length} im Bereich dieses Flugs.`
    : 'Keine Luftraumdaten geladen.';
  byId('airspace-remove').hidden = source !== 'own';

  const items = nearby.slice(0, MAX_LISTED).map((airspace) => {
    const item = document.createElement('li');
    const swatch = document.createElement('i');
    const name = document.createElement('b');
    const limits = document.createElement('span');
    swatch.style.background = data.airspaceColor(airspace);
    name.textContent = `${data.airspaceLabel(airspace)} ${airspace.name}`;
    limits.textContent = `${airspace.lower.text} – ${airspace.upper.text}`;
    item.append(swatch, name, limits);
    return item;
  });
  byId('airspace-list').replaceChildren(...items);
}

onGeometryChange(() => {
  cachedGroundAltitude = null;
  drawAirspaces();
});
