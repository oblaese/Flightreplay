/** Schrift und Instrumente, die der Video-Export auf jedes Bild zeichnet. */
import * as format from './format.js';
import { airborneMinutes, readInstruments } from './hud.js';
import { elevation, replay } from './replay.js';
import { isPhotorealistic } from './terrain.js';

const FONT = "'Barlow', system-ui, sans-serif";
const COLOR = {
  panel: 'rgba(13, 20, 24, 0.78)',
  text: '#fff',
  soft: '#d6e2e8',
  dim: '#9fb0b8',
  accent: '#ffb020',
};

/** Alle Maße gelten für 1080 Pixel an der kurzen Bildseite und werden passend skaliert. */
export class VideoOverlay {
  #context;
  #width;
  #height;
  #showInstruments;
  #credits = isPhotorealistic() ? googleCredits() : null;

  constructor(context, { showInstruments }) {
    const { width, height } = context.canvas;
    const scale = Math.min(width, height) / 1080;
    context.scale(scale, scale);
    this.#context = context;
    this.#width = width / scale;
    this.#height = height / scale;
    this.#showInstruments = showInstruments;
  }

  draw(mapCanvas, { index, progress, titleOpacity, instrumentsOpacity }) {
    this.#context.drawImage(mapCanvas, 0, 0, this.#width, this.#height);
    if (titleOpacity > 0) this.#withOpacity(titleOpacity, () => this.#drawTitle());
    if (this.#showInstruments && instrumentsOpacity > 0) {
      this.#withOpacity(instrumentsOpacity, () => {
        this.#drawInstruments(index);
        this.#drawClock(index);
        this.#drawProgress(progress);
      });
    }
    this.#withOpacity(0.9, () => this.#drawCredits());
  }

  #withOpacity(opacity, drawContent) {
    this.#context.save();
    this.#context.globalAlpha = opacity;
    drawContent();
    this.#context.restore();
  }

  #text(text, x, y, { size, weight = 500, color = COLOR.text, align = 'left' }) {
    this.#context.font = `${weight} ${size}px ${FONT}`;
    this.#context.fillStyle = color;
    this.#context.textAlign = align;
    this.#context.fillText(text, x, y);
  }

  #panel(x, y, width, height) {
    this.#context.fillStyle = COLOR.panel;
    this.#context.beginPath();
    this.#context.roundRect(x, y, width, height, 18);
    this.#context.fill();
  }

  #drawTitle() {
    const bottom = this.#height;
    const top = bottom * 0.55;
    const shade = this.#context.createLinearGradient(0, top, 0, bottom);
    shade.addColorStop(0, 'rgba(13, 20, 24, 0)');
    shade.addColorStop(1, 'rgba(13, 20, 24, 0.75)');
    this.#context.fillStyle = shade;
    this.#context.fillRect(0, top, this.#width, bottom - top);

    const { legs, startMs } = replay.flight;
    const times = `${format.formatUtcMinutes(legs[0].startMs)}–${format.formatUtcMinutes(legs.at(-1).endMs)} UTC`;
    const details = [format.formatDate(startMs), times, `${airborneMinutes()} min in der Luft`];
    this.#context.fillStyle = COLOR.accent;
    this.#context.fillRect(70, bottom - 255, 90, 8);
    this.#text(replay.name, 70, bottom - 150, { size: 84, weight: 700 });
    this.#text(details.join('  ·  '), 70, bottom - 90, { size: 40, color: COLOR.soft });
  }

  #drawInstruments(index) {
    const { altitude, agl, speed, climb, heading } = readInstruments(index);
    const cells = [
      [altitude === 'Boden' ? 'GND' : altitude, 'ALT ft'],
      [agl, elevation.terrain ? 'AGL ft' : 'über Platz ft'],
      [speed, 'GS kt'],
      [climb, 'VS fpm'],
      [heading, 'HDG'],
    ];
    const cellWidth = 150;
    const top = this.#height - 152;
    this.#panel(40, top, cellWidth * cells.length + 20, 112);
    cells.forEach(([value, label], i) => {
      const x = 62 + i * cellWidth;
      this.#text(value, x, top + 58, { size: 46, weight: 600 });
      this.#text(label, x, top + 92, { size: 22, color: COLOR.dim });
    });
  }

  #drawClock(index) {
    const ms = replay.flight.time[index];
    this.#panel(40, 40, 440, 108);
    this.#text(replay.name, 64, 92, { size: 40, weight: 700 });
    this.#text(`${format.formatDate(ms)}  ${format.formatLocalTime(ms)}`, 64, 130, {
      size: 26,
      color: COLOR.soft,
    });
  }

  #drawProgress(progress) {
    this.#context.fillStyle = 'rgba(255, 255, 255, 0.25)';
    this.#context.fillRect(0, this.#height - 8, this.#width, 8);
    this.#context.fillStyle = COLOR.accent;
    this.#context.fillRect(0, this.#height - 8, this.#width * progress, 8);
  }

  #drawCredits() {
    const right = this.#width - 24;
    const baseline = this.#height - 22;
    if (!this.#credits) {
      const text = 'Luftbild: Esri, Maxar · Gelände: Cesium · Daten: ADS-B';
      return this.#text(text, right, baseline, { size: 18, align: 'right' });
    }

    const { logo, sources } = this.#credits;
    this.#text(`Kartendaten: ${sources} · Daten: ADS-B`, right, baseline, { size: 18, align: 'right' });
    if (logo?.complete && logo.naturalWidth) {
      const height = 26;
      const width = (height * logo.naturalWidth) / logo.naturalHeight;
      this.#context.drawImage(logo, 24, this.#height - 24 - height, width, height);
    } else {
      this.#text('Google', 24, baseline, { size: 24, weight: 700 });
    }
  }
}

/** Google verlangt Logo und Datenquellen in jedem Bild. Beides steht in der Cesium-Fußzeile. */
function googleCredits() {
  const footer = document.querySelector('.cesium-widget-credits');
  const providers = Array.from(footer.querySelectorAll('span'), (element) => element.textContent.trim());
  const relevant = providers.filter((text) => text && !/Esri|Cesium|Google|Data attribution/i.test(text));
  const sources = ['Google', ...new Set(relevant)].slice(0, 4).join(', ');

  const shownLogo = Array.from(footer.querySelectorAll('img')).find((image) =>
    /google/i.test(image.src + image.alt),
  );
  if (!shownLogo) return { logo: null, sources };
  // Ohne CORS-Freigabe würde das Logo die Zeichenfläche für den Export sperren.
  const logo = new Image();
  logo.crossOrigin = 'anonymous';
  logo.src = shownLogo.src;
  return { logo, sources };
}
