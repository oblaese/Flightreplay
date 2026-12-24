/** Legt den Cesium-Viewer an und alles, was für die ganze Karte gilt. */
import { byId, showError, showMessage } from './dom.js';
import { DEG } from './math.js';
import { settings } from './settings.js';

const { Cartesian3, Color, Matrix4, Transforms } = Cesium;

const IMAGERY_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const CONTOUR_SPACING = 50; // Meter
const MAX_RENDER_RESTARTS = 20;

// Obergrenze der gerenderten Pixel. 4K in voller Auflösung überfordert viele Grafikkarten.
const PIXEL_BUDGET = { fast: 1.2e6, auto: 4.2e6, sharp: 9.5e6 };

const imagery = new Cesium.UrlTemplateImageryProvider({
  url: IMAGERY_URL,
  maximumLevel: 19,
  credit: 'Luftbild: Esri, Maxar, Earthstar Geographics',
});

export const viewer = new Cesium.Viewer('map', {
  baseLayer: new Cesium.ImageryLayer(imagery),
  // Nur zeichnen, wenn sich etwas ändert. In der Pause bleibt die Grafikkarte dadurch im Leerlauf.
  requestRenderMode: true,
  maximumRenderTimeChange: 0,
  showRenderLoopErrors: false,
  skyBox: false,
  animation: false,
  timeline: false,
  homeButton: false,
  sceneModePicker: false,
  navigationHelpButton: false,
  fullscreenButton: false,
  infoBox: false,
  selectionIndicator: false,
  geocoder: false,
  baseLayerPicker: false,
});
export const { scene, clock } = viewer;
export const { camera } = scene;
export const requestRender = () => scene.requestRender();

clock.clockRange = Cesium.ClockRange.CLAMPED;
viewer.useBrowserRecommendedResolution = false;
scene.backgroundColor = Color.fromCssColorString('#0d1418');
scene.globe.depthTestAgainstTerrain = true;
scene.globe.maximumScreenSpaceError = 2.5;
// Hangschattierung mit festem Licht statt nach Tageszeit
scene.globe.enableLighting = true;
scene.globe.dynamicAtmosphereLighting = false;

export function applyQuality() {
  const isFast = settings.quality === 'fast';
  scene.msaaSamples = isFast ? 1 : 4;
  scene.postProcessStages.fxaa.enabled = isFast;

  const ratio = window.devicePixelRatio || 1;
  const width = window.innerWidth * ratio;
  const height = window.innerHeight * ratio;
  const budget = PIXEL_BUDGET[settings.quality] ?? PIXEL_BUDGET.auto;
  const scale = Math.min(1, Math.sqrt(budget / (width * height)));
  viewer.resolutionScale = scale;
  requestRender();

  byId('quality-info').textContent =
    `Bildschirm ${Math.round(width)}×${Math.round(height)} Pixel, ` +
    `gerendert werden ${Math.round(width * scale)}×${Math.round(height * scale)}.`;
}

/** Überhöht das Gelände. Die Höhenlinien wandern mit, damit sie weiter alle 50 m liegen. */
export function applyRelief() {
  scene.verticalExaggeration = settings.exaggeration;
  scene.globe.material = settings.contours
    ? Cesium.Material.fromType('ElevationContour', {
        color: Color.WHITE.withAlpha(0.55),
        spacing: CONTOUR_SPACING * settings.exaggeration,
        width: 1.5,
      })
    : undefined;
  requestRender();
}

/** Licht von Nordwesten, wie auf gedruckten Reliefkarten. */
export function setSunlight(lon, lat) {
  const azimuth = 315 * DEG;
  const elevation = 32 * DEG;
  const fromSun = new Cartesian3(
    -Math.cos(elevation) * Math.sin(azimuth),
    -Math.cos(elevation) * Math.cos(azimuth),
    -Math.sin(elevation),
  );
  const localFrame = Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lon, lat));
  const direction = Matrix4.multiplyByPointAsVector(localFrame, fromSun, new Cartesian3());
  scene.light = new Cesium.DirectionalLight({ direction, intensity: 2.2 });
}

function watchForProblems() {
  let restarts = 0;
  scene.renderError.addEventListener((_, error) => {
    showError('Renderfehler', error);
    // Cesium hält nach einem Fehler an. Oft war es nur eine fehlgeschlagene Kachel.
    if (restarts++ < MAX_RENDER_RESTARTS) setTimeout(() => (viewer.useDefaultRenderLoop = true), 400);
  });
  scene.canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    showMessage(
      'Die Grafikkarte hat die 3D-Ansicht abgebrochen. Stell die Bildqualität auf „Leistung“ und lade die Seite neu.',
      { isError: true },
    );
  });
}

watchForProblems();
applyQuality();
applyRelief();
window.addEventListener('resize', applyQuality);
