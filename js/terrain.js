/** 3D-Gelände und fotorealistische Karte, beides über Cesium ion. */
import { byId, describeError, showMessage } from './dom.js';
import { estimateGeoid } from './flight-data.js';
import { formatFactor } from './format.js';
import { elevation, replay, updateGeometry } from './replay.js';
import { saveSetting, settings } from './settings.js';
import { readValue, writeValue } from './storage.js';
import { requestRender, scene } from './viewer.js';

const WORLD_TERRAIN_ASSET = 1;
const FALLBACK_TERRAIN_LEVEL = 12;
const MEGABYTE = 1024 * 1024;

const siteToken = (window.REPLAY_CONFIG?.ionToken ?? '').trim();
let ownToken = readValue('ionToken') ?? '';
let terrainProvider = null;
let photoTiles = null;
let isLoading = false;

export const getOwnToken = () => ownToken;
export const isPhotorealistic = () => photoTiles !== null;
const activeToken = () => ownToken || siteToken;

export function setOwnToken(token) {
  ownToken = token.trim();
  writeValue('ionToken', ownToken);
  return loadTerrain();
}

export async function loadTerrain() {
  terrainProvider = null;
  if (!activeToken()) {
    scene.terrainProvider = new Cesium.EllipsoidTerrainProvider();
    return calibrateHeights();
  }

  Cesium.Ion.defaultAccessToken = activeToken();
  isLoading = true;
  setTerrainStatus('Gelände wird geladen …');
  try {
    // Ohne die Normalen kann Cesium Hänge nicht schattieren, und Hügel wirken flach.
    terrainProvider = await Cesium.CesiumTerrainProvider.fromIonAssetId(WORLD_TERRAIN_ASSET, {
      requestVertexNormals: true,
    });
    scene.terrainProvider = terrainProvider;
    isLoading = false;
    await calibrateHeights();
  } catch (error) {
    isLoading = false;
    await calibrateHeights();
    const address = location.origin + location.pathname;
    setTerrainStatus(
      `Gelände konnte nicht geladen werden (${describeError(error)}). Diese Adresse: ${address}`,
    );
    showMessage('Das 3D-Gelände konnte nicht geladen werden, die Karte bleibt flach.', { isError: true });
  }
}

/** Fragt die Bodenhöhe unter dem Flug ab und gleicht den Track daran ab. */
export async function calibrateHeights() {
  const { flight } = replay;
  const provider = terrainProvider;
  let terrain = null;

  if (flight && provider) {
    setTerrainStatus('Gelände wird abgetastet …');
    byId('terrain-badge').textContent = 'Gelände lädt …';
    terrain = await sampleGround(provider, flight.points);
    // Inzwischen kann ein anderer Flug oder ein anderer Token geladen worden sein.
    if (flight !== replay.flight || provider !== terrainProvider) return;
  }

  elevation.terrain = terrain;
  if (terrain) {
    const { geoid, source } = estimateGeoid(flight, terrain);
    elevation.geoid = geoid;
    elevation.geoidSource = source;
  }
  updateGeometry();
  showTerrainStatus();
}

async function sampleGround(provider, points) {
  const positions = points.map(({ lon, lat }) => Cesium.Cartographic.fromDegrees(lon, lat));
  try {
    await Cesium.sampleTerrainMostDetailed(provider, positions);
  } catch {
    try {
      await Cesium.sampleTerrain(provider, FALLBACK_TERRAIN_LEVEL, positions);
    } catch (error) {
      console.warn('Geländehöhen nicht abrufbar, Track wird flach dargestellt.', error);
      return null;
    }
  }
  return positions.map((position) => position.height || 0);
}

const GOOGLE_REQUIREMENT =
  'Voraussetzung: „Google Photorealistic 3D Tiles“ ist in deinem Cesium-ion-Konto unter „My Assets“ hinzugefügt.';

/** Schaltet zwischen Luftbild und Google 3D um. Die Höhe über Grund kommt immer vom Gelände. */
export async function applyPhotorealistic() {
  if (photoTiles) scene.primitives.remove(photoTiles);
  photoTiles = null;
  showGlobe(true);
  const status = byId('google3d-status');
  if (!settings.google3d) {
    status.textContent = GOOGLE_REQUIREMENT;
    return showTerrainStatus();
  }

  status.textContent = 'Google 3D wird geladen …';
  try {
    if (!activeToken()) throw new Error('Cesium-ion-Token fehlt');
    Cesium.Ion.defaultAccessToken = activeToken();
    const tiles = await Cesium.createGooglePhotorealistic3DTileset(
      { onlyUsingWithGoogleGeocoder: true },
      photoTileOptions(),
    );
    if (!settings.google3d) return tiles.destroy();

    photoTiles = scene.primitives.add(tiles);
    showGlobe(false);
    status.textContent = 'Google 3D ist aktiv. Die Höhe über Grund wird weiter am Gelände gemessen.';
    showTerrainStatus();
  } catch (error) {
    saveSetting('google3d', false);
    byId('opt-google3d').checked = false;
    status.textContent = 'Google 3D konnte nicht geladen werden.';
    showMessage(`Google 3D konnte nicht geladen werden (${describeError(error)}). ` + GOOGLE_REQUIREMENT, {
      isError: true,
    });
  }
}

function photoTileOptions() {
  const isWeakDevice = settings.quality === 'fast' || window.innerWidth < 900;
  return {
    maximumScreenSpaceError: isWeakDevice ? 24 : 16,
    cacheBytes: (isWeakDevice ? 256 : 768) * MEGABYTE,
    maximumCacheOverflowBytes: (isWeakDevice ? 128 : 384) * MEGABYTE,
  };
}

function showGlobe(isVisible) {
  scene.globe.show = isVisible;
  document.body.classList.toggle('google3d', !isVisible);
  requestRender();
}

/** Sind alle sichtbaren Kacheln da? Darauf wartet der Video-Export. */
export const areTilesLoaded = () => (photoTiles ? photoTiles.tilesLoaded : scene.globe.tilesLoaded);

const setTerrainStatus = (text) => (byId('terrain-status').textContent = text);

export function showTerrainStatus() {
  const hasTerrain = elevation.terrain !== null;
  const correction = elevation.offset ? `, Korrektur ${elevation.offset} m` : '';
  if (hasTerrain) {
    setTerrainStatus(
      `Gelände ist an. Höhe = ADS-B (MSL) + Geoid ${elevation.geoid.toFixed(1)} m (${elevation.geoidSource})${correction}.`,
    );
  } else if (terrainProvider) {
    setTerrainStatus('Gelände ist geladen.');
  } else {
    setTerrainStatus('Ohne Gelände wird die Höhe relativ zu Start- und Landeplatz dargestellt.');
  }

  byId('label-agl').textContent = hasTerrain ? 'AGL' : 'über Platz';
  byId('token-info').hidden = !siteToken;
  byId('token-info').textContent = ownToken
    ? 'Dein eigener Token hat Vorrang vor dem Token der Seite.'
    : 'Diese Seite bringt bereits einen Token mit, du musst nichts eintragen.';

  const badge = byId('terrain-badge');
  badge.classList.toggle('active', hasTerrain);
  if (hasTerrain || photoTiles) {
    const relief = settings.exaggeration > 1 ? ` · ${formatFactor(settings.exaggeration)} überhöht` : '';
    badge.textContent = (photoTiles ? 'Google 3D an' : '3D-Gelände an') + relief;
  } else if (isLoading) {
    badge.textContent = 'Gelände lädt …';
  } else {
    badge.textContent = activeToken()
      ? 'Gelände nicht verfügbar'
      : 'Gelände aus · Token in den Einstellungen';
  }
}
