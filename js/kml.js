/**
 * Liest die gx:Track-Abschnitte einer KML-Datei.
 * Ergebnis: { name, tracks: [{ onGround, points: [{ time, lon, lat, altitude }] }] }
 */
export function parseKml(text) {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) {
    throw new Error('Datei ist kein gültiges KML/XML.');
  }

  const trackElements = findAll(xml, 'Track');
  if (!trackElements.length) {
    throw new Error(
      findAll(xml, 'LineString').length
        ? 'Diese KML enthält nur eine Linie ohne Zeitstempel (LineString). Für das Replay wird ein gx:Track mit <when>-Zeiten gebraucht.'
        : 'Keine Track-Daten (gx:Track) in der Datei gefunden.',
    );
  }
  return { name: findName(trackElements), tracks: trackElements.map(readTrack) };
}

// Der Namespace-Präfix (gx:) unterscheidet sich je nach Exporteur, daher der Platzhalter.
const findAll = (parent, localName) => Array.from(parent.getElementsByTagNameNS('*', localName));

function readTrack(track) {
  const times = findAll(track, 'when').map((element) => Date.parse(element.textContent.trim()));
  const coordinates = findAll(track, 'coord').map((element) =>
    element.textContent
      .trim()
      .split(/[\s,]+/)
      .map(Number),
  );

  const points = [];
  for (let i = 0; i < Math.min(times.length, coordinates.length); i++) {
    const [lon, lat, altitude] = coordinates[i];
    points.push({ time: times[i], lon, lat, altitude: altitude || 0 });
  }

  // Rollabschnitte exportiert der ADS-B-Viewer ohne altitudeMode und mit Höhe 0.
  const altitudeMode = findAll(track, 'altitudeMode')[0]?.textContent.trim();
  const hasAltitude = altitudeMode === 'absolute' || altitudeMode === 'relativeToGround';
  return { onGround: !hasAltitude || points.every((point) => !point.altitude), points };
}

function findName(trackElements) {
  for (const track of trackElements) {
    const placemark = track.closest('Placemark');
    const name = Array.from(placemark?.children ?? []).find((child) => child.localName === 'name');
    if (name?.textContent.trim()) return name.textContent.trim();
  }
  return '';
}
