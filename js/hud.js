/** Anzeigen über der Karte: Flugstreifen, Instrumente, Uhrzeit und Zeitleiste. */
import { airspacesAt } from './airspace.js';
import { byId, setText } from './dom.js';
import * as format from './format.js';
import { currentPosition, replay } from './replay.js';
import { clock } from './viewer.js';

const elements = Object.fromEntries(
  ['altitude', 'agl', 'speed', 'climb', 'heading'].map((name) => [name, byId(`value-${name}`)]),
);
const timeline = byId('timeline');
const airspaceNow = byId('airspace-now');
let shownIndex = -1;

/** Messwerte als fertige Texte. Auch der Video-Export blendet sie ein. */
export function readInstruments(index) {
  const { flight, height, ground } = replay;
  const isAirborne = flight.airborne[index] > 0.5;
  return {
    altitude: isAirborne ? format.formatFeet(flight.altitude[index]) : 'Boden',
    agl: isAirborne && height ? format.formatFeet(height[index] - ground[index]) : '0',
    speed: format.formatKnots(flight.speed[index]),
    climb: format.formatClimb(isAirborne ? flight.climb[index] : 0),
    heading: format.formatHeading(flight.heading[index]),
  };
}

/** Läuft in jedem Bild, arbeitet aber nur, wenn der Flug einen Zeitschritt weiter ist. */
export function updateHud() {
  if (!replay.flight) return;
  const index = Math.round(currentPosition());
  if (index === shownIndex) return;
  shownIndex = index;

  const instruments = readInstruments(index);
  for (const [name, element] of Object.entries(elements)) setText(element, instruments[name]);

  const ms = replay.flight.time[index];
  setText(byId('time-local'), format.formatLocalTime(ms));
  setText(byId('time-utc'), `${format.formatUtcTime(ms)} UTC`);
  timeline.value = index;

  const airspaces = airspacesAt(index);
  setText(airspaceNow, airspaces);
  airspaceNow.hidden = !airspaces;
}

/** Erzwingt eine neue Anzeige, etwa wenn sich Höhen oder Lufträume geändert haben. */
export function refreshHud() {
  shownIndex = -1;
  updateHud();
}

export function updatePlayButton() {
  document.body.classList.toggle('playing', clock.shouldAnimate);
  byId('play').setAttribute('aria-label', clock.shouldAnimate ? 'Pause' : 'Abspielen');
}

const minutesOf = (leg) => (leg.endMs - leg.startMs) / 60000;
export const airborneMinutes = () =>
  Math.round(replay.flight.legs.reduce((sum, leg) => sum + minutesOf(leg), 0));

export function showFlightInfo() {
  const { flight, name } = replay;
  const { legs } = flight;
  byId('flight-title').textContent = name;
  byId('flight-subtitle').textContent = [
    format.formatDate(flight.startMs),
    `${legs.length} ${legs.length === 1 ? 'Flug' : 'Flüge'}`,
    `${airborneMinutes()} min in der Luft`,
  ].join(' · ');

  const options = legs.map((leg, i) => {
    const times = `${format.formatUtcMinutes(leg.startMs)}–${format.formatUtcMinutes(leg.endMs)}`;
    return new Option(`Flug ${i + 1}: ${times} (${Math.round(minutesOf(leg))} min)`, i);
  });
  byId('flight-select').replaceChildren(...options);
  byId('flight-select').hidden = legs.length < 2;

  timeline.max = flight.count - 1;
  timeline.style.backgroundImage = highlightLegs(flight);
  refreshHud();
}

/** Markiert die Zeiten in der Luft auf der Zeitleiste. */
function highlightLegs({ legs, startMs, endMs }) {
  const percent = (ms) => `${((ms - startMs) / (endMs - startMs)) * 100}%`;
  const color = 'rgba(90, 209, 255, 0.55)';
  const stops = legs.flatMap((leg) => {
    const from = percent(leg.startMs);
    const to = percent(leg.endMs);
    return [`transparent ${from}`, `${color} ${from}`, `${color} ${to}`, `transparent ${to}`];
  });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
