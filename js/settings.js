/** Einstellungen, die zwischen zwei Besuchen erhalten bleiben. */
import { readValue, writeValue } from './storage.js';

// Die Schlüssel in localStorage stammen aus früheren Versionen und bleiben, damit niemand
// seine Einstellungen verliert.
const DEFINITIONS = {
  quality: { key: 'res', fallback: 'auto' }, // auto | sharp | fast
  exaggeration: { key: 'exag', fallback: 1.5 },
  contours: { key: 'contour', fallback: false },
  google3d: { key: 'g3d', fallback: false },
  trailWindow: { key: 'win', fallback: '0' }, // '0' = ganze Spur, '60' = ±60 s, 't60' = letzte 60 s
  curtain: { key: 'wall', fallback: true },
  plumbLine: { key: 'plumb', fallback: true },
  labels: { key: 'labels', fallback: true },
  model: { key: 'slot', fallback: 'std' }, // std | r44 | g2
  cockpitInterior: { key: 'povin', fallback: true },
  cockpitRoll: { key: 'povroll', fallback: true },
  airspaces: { key: 'showAsp', fallback: true },
  minorAirspaces: { key: 'showE', fallback: false },
};

export const settings = {};
for (const [name, { key, fallback }] of Object.entries(DEFINITIONS)) {
  settings[name] = parse(readValue(key), fallback);
}

function parse(stored, fallback) {
  if (stored === null) return fallback;
  if (typeof fallback === 'boolean') return stored === '1';
  if (typeof fallback === 'number') return Number(stored) || fallback;
  return stored;
}

export function saveSetting(name, value) {
  settings[name] = value;
  writeValue(DEFINITIONS[name].key, typeof value === 'boolean' ? String(Number(value)) : String(value));
}
