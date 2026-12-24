/** Liest Lufträume aus openAIP-GeoJSON. Kennt weder Cesium noch die Oberfläche. */
const METERS_PER_FOOT = 0.3048;

// Zahlencodes aus der openAIP-Dokumentation
const TYPE = {
  OTHER: 0,
  RESTRICTED: 1,
  DANGER: 2,
  PROHIBITED: 3,
  CTR: 4,
  TMZ: 5,
  RMZ: 6,
  TMA: 7,
  TRA: 8,
  TSA: 9,
  FIR: 10,
  UIR: 11,
  ATZ: 13,
  AIRWAY: 15,
  ACC: 27,
  FIS: 33,
  UTA: 35,
  MCTR: 36,
};
const TYPE_LABELS = [
  ...['Sonstige', 'ED-R', 'ED-D', 'ED-P', 'CTR', 'TMZ', 'RMZ', 'TMA', 'TRA', 'TSA', 'FIR', 'UIR', 'ADIZ'],
  ...['ATZ', 'MATZ', 'Airway', 'MTR', 'Alert', 'Warning', 'Protected', 'HTZ', 'Gliding', 'TRP', 'TIZ', 'TIA'],
  ...[
    'MTA',
    'CTA',
    'ACC',
    'Sport',
    'Low Overflight',
    'MRT',
    'TFR',
    'VFR-Sektor',
    'FIS',
    'LTA',
    'UTA',
    'MCTR',
  ],
];
const TYPE_BY_NAME = { ...TYPE, R: TYPE.RESTRICTED, D: TYPE.DANGER, P: TYPE.PROHIBITED };

const CLASS_LETTERS = 'ABCDEFG';
const CLASS_C = 2;
const CLASS_D = 3;
const CLASS_E = 4;
const UNCLASSIFIED = 8;

const COLORS_BY_TYPE = {
  [TYPE.RESTRICTED]: '#ff3b3b',
  [TYPE.PROHIBITED]: '#ff3b3b',
  [TYPE.DANGER]: '#ff9f1a',
  [TYPE.CTR]: '#ff4d6d',
  [TYPE.MCTR]: '#ff4d6d',
  [TYPE.TMZ]: '#b388ff',
  [TYPE.RMZ]: '#3ddc84',
  [TYPE.TRA]: '#ffcc00',
  [TYPE.TSA]: '#ffcc00',
};
const COLORS_BY_CLASS = { [CLASS_C]: '#4d8dff', [CLASS_D]: '#2f6bff', [CLASS_E]: '#8fb3ff' };

// Großräumige Strukturen, die für einen VFR-Flug nur das Bild zudecken würden
const IGNORED_TYPES = [TYPE.FIR, TYPE.UIR, TYPE.AIRWAY, TYPE.ACC, TYPE.FIS, TYPE.UTA];
const HIGHEST_RELEVANT_FLOOR = 3000; // Meter

/**
 * Ergebnis: [{ name, type, icaoClass, lower, upper, ring, bounds }]
 * Grenzen haben die Form { meters, reference: 'GND' | 'AGL' | 'MSL' | 'FL', text }.
 */
export function parseAirspaces(text) {
  const json = JSON.parse(text);
  const features = json.features ?? json.items ?? json;
  if (!Array.isArray(features)) throw new Error('Unbekanntes Format, erwartet wird GeoJSON.');

  const airspaces = features.flatMap(readFeature);
  if (!airspaces.length) {
    throw new Error('Keine Luftraum-Polygone gefunden. Erwartet wird GeoJSON (z. B. openAIP-Export).');
  }
  return airspaces;
}

function readFeature(feature) {
  const { geometry } = feature;
  const properties = feature.properties ?? feature;
  const polygons = { Polygon: [geometry?.coordinates], MultiPolygon: geometry?.coordinates }[geometry?.type];

  return (polygons ?? [])
    .map((polygon) => polygon[0])
    .filter((ring) => ring?.length >= 4)
    .map((ring) => ({
      name: String(properties.name || 'ohne Name'),
      type: readType(properties.type),
      icaoClass: readClass(properties.icaoClass),
      lower: readLimit(properties.lowerLimit),
      upper: readLimit(properties.upperLimit),
      ring: ring.map(([lon, lat]) => [lon, lat]),
      bounds: boundsOf(ring),
    }));
}

function readType(value) {
  return typeof value === 'string'
    ? (TYPE_BY_NAME[value.toUpperCase()] ?? TYPE.OTHER)
    : (value ?? TYPE.OTHER);
}

function readClass(value) {
  return typeof value === 'string' ? CLASS_LETTERS.indexOf(value.toUpperCase()) : (value ?? UNCLASSIFIED);
}

function readLimit(limit) {
  if (!limit) return { meters: 0, reference: 'GND', text: 'GND' };
  const value = Number(limit.value) || 0;
  const unit = String(limit.unit ?? 1).toUpperCase(); // 0 = Meter, 1 = Fuß, 6 = Flugfläche
  const datum = String(limit.referenceDatum ?? 1).toUpperCase(); // 0 = Grund, 1 = MSL, 2 = Standarddruck

  if (['6', 'FL'].includes(unit) || ['2', 'STD', 'FL'].includes(datum)) {
    const text = `FL ${String(value).padStart(3, '0')}`;
    return { meters: value * 100 * METERS_PER_FOOT, reference: 'FL', text };
  }

  const isMetric = unit === '0' || unit.startsWith('M');
  const meters = isMetric ? value : value * METERS_PER_FOOT;
  const feet = Math.round(meters / METERS_PER_FOOT);
  if (['0', 'GND', 'AGL', 'SFC'].includes(datum)) {
    return value === 0
      ? { meters: 0, reference: 'GND', text: 'GND' }
      : { meters, reference: 'AGL', text: `${feet} ft GND` };
  }
  return { meters, reference: 'MSL', text: `${feet} ft MSL` };
}

/** Umschließendes Rechteck einer Liste von [lon, lat]. */
export function boundsOf(coordinates) {
  const bounds = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const [lon, lat] of coordinates) {
    bounds.west = Math.min(bounds.west, lon);
    bounds.east = Math.max(bounds.east, lon);
    bounds.south = Math.min(bounds.south, lat);
    bounds.north = Math.max(bounds.north, lat);
  }
  return bounds;
}

export function boundsOverlap(a, b, margin) {
  return (
    a.west <= b.east + margin &&
    a.east >= b.west - margin &&
    a.south <= b.north + margin &&
    a.north >= b.south - margin
  );
}

export function isRelevant(airspace, includeMinor) {
  const { type, icaoClass, lower } = airspace;
  if (IGNORED_TYPES.includes(type)) return false;
  if (lower.meters > HIGHEST_RELEVANT_FLOOR) return false;
  return includeMinor || type !== TYPE.OTHER || icaoClass < CLASS_E;
}

export function airspaceLabel({ type, icaoClass }) {
  return [TYPE_LABELS[type] ?? 'Luftraum', CLASS_LETTERS[icaoClass]].filter(Boolean).join(' ');
}

export function airspaceColor({ type, icaoClass }) {
  return COLORS_BY_TYPE[type] ?? COLORS_BY_CLASS[icaoClass] ?? '#c0c8d0';
}

export function contains({ ring, bounds, lower, upper }, lon, lat, altitude, groundAltitude) {
  if (lon < bounds.west || lon > bounds.east || lat < bounds.south || lat > bounds.north) return false;
  const tolerance = 1;
  if (altitude < limitAltitude(lower, groundAltitude) - tolerance) return false;
  if (altitude > limitAltitude(upper, groundAltitude) + tolerance) return false;
  return isInsideRing(ring, lon, lat);
}

function limitAltitude({ meters, reference }, groundAltitude) {
  return reference === 'GND' || reference === 'AGL' ? groundAltitude + meters : meters;
}

/** Strahltest: Ein Punkt liegt innen, wenn ein Strahl nach Osten den Rand ungerade oft schneidet. */
function isInsideRing(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [lonA, latA] = ring[i];
    const [lonB, latB] = ring[j];
    const crossesLatitude = latA > lat !== latB > lat;
    if (crossesLatitude && lon < ((lonB - lonA) * (lat - latA)) / (latB - latA) + lonA) inside = !inside;
  }
  return inside;
}
