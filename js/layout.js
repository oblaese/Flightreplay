/** Ein- und Ausklappen der Bedienelemente, Seitenpanels, Reiter und Tastenkürzel. */
import { byId } from './dom.js';
import { readValue, writeValue } from './storage.js';

const { body } = document;

// Klasse am <body> -> Schlüssel in localStorage
const COLLAPSIBLE = {
  'controls-mini': 'ui-dock-mini',
  'strip-mini': 'ui-head-mini',
  'instruments-mini': 'ui-hud-mini',
};

function toggleCollapsed(className) {
  const isCollapsed = body.classList.toggle(className);
  writeValue(COLLAPSIBLE[className], isCollapsed ? '1' : '0');
}

function toggleInterface() {
  const isHidden = body.classList.toggle('ui-hidden');
  byId('toggle-interface').setAttribute(
    'aria-label',
    `Bedienelemente ${isHidden ? 'einblenden' : 'ausblenden'}`,
  );
}

/** Es ist immer höchstens ein Panel offen. */
export function toggleDrawer(id, isOpen = byId(id).hidden) {
  document.querySelectorAll('.drawer').forEach((drawer) => {
    drawer.hidden = drawer.id !== id || !isOpen;
  });
}

function showTab(name) {
  document.querySelectorAll('[data-tab]').forEach((tab) => {
    tab.setAttribute('aria-selected', String(tab.dataset.tab === name));
  });
  document.querySelectorAll('[data-pane]').forEach((pane) => {
    pane.hidden = pane.dataset.pane !== name;
  });
  writeValue('tab', name);
}

function handleKey(event) {
  const isTyping = event.target.matches('input:not([type="range"]), select, textarea, video');
  if (isTyping || body.classList.contains('no-flight') || body.classList.contains('exporting')) return;

  if (event.key === ' ') {
    event.preventDefault();
    byId('play').click();
  } else if (event.key.toLowerCase() === 'h' && !event.ctrlKey && !event.metaKey) {
    toggleInterface();
  }
}

export function setupLayout() {
  for (const [className, key] of Object.entries(COLLAPSIBLE)) {
    body.classList.toggle(className, readValue(key) === '1');
  }
  byId('toggle-controls').addEventListener('click', () => toggleCollapsed('controls-mini'));
  byId('instruments').addEventListener('click', () => toggleCollapsed('instruments-mini'));
  byId('flight-strip').addEventListener('click', (event) => {
    if (!event.target.closest('select')) toggleCollapsed('strip-mini');
  });
  byId('toggle-interface').addEventListener('click', toggleInterface);
  byId('mini-play').addEventListener('click', () => byId('play').click());

  document.querySelectorAll('[data-tab]').forEach((tab) => {
    tab.addEventListener('click', () => showTab(tab.dataset.tab));
  });
  const lastTab = readValue('tab');
  if (document.querySelector(`[data-tab="${lastTab}"]`)) showTab(lastTab);

  document.addEventListener('keydown', handleKey);
}
