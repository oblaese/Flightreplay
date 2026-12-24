export const byId = (id) => document.getElementById(id);

/** Schreibt nur bei einer Änderung, damit der Browser nicht unnötig neu layoutet. */
export function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

/** Meldung unter der Kopfzeile. Ein leerer Text blendet sie aus. */
export function showMessage(text, { isError = false, hideAfterMs = 0 } = {}) {
  const element = byId('message');
  element.textContent = text;
  element.hidden = !text;
  element.classList.toggle('error', isError);
  clearTimeout(showMessage.timer);
  if (hideAfterMs) showMessage.timer = setTimeout(() => showMessage(''), hideAfterMs);
}

export function showError(prefix, error) {
  console.error(prefix, error);
  showMessage(`${prefix}: ${describeError(error)}`, { isError: true });
}

/** Cesium wirft neben Error auch eigene Anfrage-Objekte und Bild-Ereignisse. */
export function describeError(error) {
  if (error?.message) return error.message;
  if (typeof error === 'string') return error;
  if (error?.statusCode === 401) return 'Status 401 – Token ungültig';
  if (error?.statusCode === 403) {
    return 'Status 403 – Token für diese Webadresse nicht freigegeben, „Allowed URLs“ in Cesium ion prüfen';
  }
  if (error?.statusCode) return `Status ${error.statusCode}`;
  if (error?.target?.src) return `${error.target.src} nicht erreichbar`;
  return 'keine Verbindung';
}
