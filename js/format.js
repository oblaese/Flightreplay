/** Einheiten und Texte. Die Formatter werden einmal angelegt, weil das Erzeugen teuer ist. */
const FEET_PER_METER = 3.28084;
const KNOTS_PER_MPS = 1.94384;
const FPM_PER_MPS = 196.85;

const TIME = { hour: '2-digit', minute: '2-digit', second: '2-digit' };
const localTime = new Intl.DateTimeFormat('de-DE', { ...TIME, timeZone: 'Europe/Berlin' });
const utcTime = new Intl.DateTimeFormat('de-DE', { ...TIME, timeZone: 'UTC' });
const utcMinutes = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const localDate = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Europe/Berlin',
});

export const formatLocalTime = (ms) => localTime.format(ms);
export const formatUtcTime = (ms) => utcTime.format(ms);
export const formatUtcMinutes = (ms) => utcMinutes.format(ms);
export const formatDate = (ms) => localDate.format(ms);

export const formatFeet = (meters) => (Number.isFinite(meters) ? (meters * FEET_PER_METER).toFixed(0) : '–');
export const formatKnots = (metersPerSecond) => (metersPerSecond * KNOTS_PER_MPS).toFixed(0);

export function formatClimb(metersPerSecond) {
  const rounded = Math.round((metersPerSecond * FPM_PER_MPS) / 10) * 10 || 0;
  return withSign(rounded);
}

/** Kurs dreistellig von 001 bis 360, wie in der Luftfahrt üblich. */
export function formatHeading(radians) {
  const degrees = Math.round((radians * 180) / Math.PI);
  return String(((degrees % 360) + 360) % 360 || 360).padStart(3, '0');
}

export const withSign = (number) => (number > 0 ? `+${number}` : String(number));
export const formatFactor = (number) => `${number.toFixed(1).replace('.', ',')}×`;
