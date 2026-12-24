export const DEG = Math.PI / 180;
const TURN = 2 * Math.PI;

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const lerp = (from, to, amount) => from + (to - from) * amount;

/** Weicher Übergang von 0 nach 1 mit sanftem Anfang und Ende. */
export function smoothstep(x) {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

/** Kleinster Drehwinkel von `from` nach `to`, zwischen -180° und +180° (in Radiant). */
export function angleBetween(from, to) {
  const difference = to - from;
  return difference - TURN * Math.round(difference / TURN);
}

export const lerpAngle = (from, to, amount) => from + angleBetween(from, to) * amount;

/** Wert eines gleichmäßig abgetasteten Arrays an einer gebrochenen Position. */
export function sampleAt(values, position) {
  const index = Math.floor(position);
  const next = Math.min(values.length - 1, index + 1);
  return lerp(values[index], values[next], position - index);
}

/**
 * Tiefpass, der einmal vorwärts und einmal rückwärts läuft. Dadurch wird geglättet,
 * ohne dass die Kurve zeitlich nachhinkt. `strength` ist die Zeitkonstante in Schritten.
 */
export function smooth(values, strength) {
  const result = Float64Array.from(values);
  if (strength <= 1) return result;
  const weight = 1 / strength;
  for (let i = 1; i < result.length; i++) {
    result[i] = lerp(result[i - 1], result[i], weight);
  }
  for (let i = result.length - 2; i >= 0; i--) {
    result[i] = lerp(result[i + 1], result[i], weight);
  }
  return result;
}
