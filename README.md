# Flug-Replay 3D

Spielt Flüge aus ADS-B-KML-Dateien auf einer 3D-Karte ab und exportiert sie als Video.
Reines HTML, CSS und JavaScript, ohne Build-Schritt: Dateien ändern, hochladen, fertig.

Die Seite muss über eine Webadresse laufen (z. B. GitHub Pages). Lokal geht es mit
`python3 -m http.server` im Projektordner und `http://localhost:8000`.

## Eigene Dateien im Repository

| Datei              | Inhalt                                         |
| ------------------ | ---------------------------------------------- |
| `config.js`        | Cesium-ion-Token und Adresse der Luftraumdatei |
| `airspace.geojson` | Lufträume von openAIP                          |

## Aufbau

| Bereich      | Dateien in `js/`                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| Start        | `main.js` lädt Flüge und verbindet alles                                                                     |
| Flugdaten    | `kml.js` (einlesen), `flight-data.js` (glätten, Fluglage, Höhen), `replay.js` (aktueller Flug und Zeitpunkt) |
| Karte        | `viewer.js` (Cesium), `terrain.js` (Gelände, Google 3D), `track.js` (Flugspur)                               |
| Lufträume    | `airspace-data.js` (auswerten), `airspace.js` (zeichnen)                                                     |
| Hubschrauber | `helicopter.js` (Modell, Rotoren), `default-model.js` (Standardmodell), `camera.js`                          |
| Video        | `video-camera.js` (Kameraregie), `video-overlay.js` (Einblendungen), `video-export.js` (Encoder)             |
| Oberfläche   | `hud.js`, `layout.js`, `settings-panel.js`                                                                   |
| Hilfsmittel  | `settings.js`, `storage.js`, `dom.js`, `format.js`, `math.js`                                                |

## Ablauf

1. `parseKml` liest die Punkte, `buildFlight` macht daraus einen Flug mit festem Zeitraster.
2. `calibrateHeights` holt die Geländehöhen, `computeHeights` berechnet die Höhe jedes Punkts.
3. Vor jedem Bild liefert `poseAt` die Lage des Hubschraubers. Modell und Kamera nutzen dieselbe Pose.

Cesium zeichnet nur, wenn sich etwas ändert (`requestRenderMode`). Wer etwas auf der Karte
ändert, ruft danach `requestRender()` auf.
