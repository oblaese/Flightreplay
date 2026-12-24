/** Speicher im Browser: kleine Werte in localStorage, Dateien in IndexedDB. */

// localStorage kann gesperrt sein (privater Modus). Dann gelten einfach die Standardwerte.
export function readValue(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeValue(key, value) {
  try {
    if (value === null || value === '') localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Ohne Speicher gilt die Einstellung nur bis zum Neuladen.
  }
}

const STORE = 'kv';
let database = null;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('flugreplay', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function runTransaction(mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export const loadFile = (key) => runTransaction('readonly', (store) => store.get(key)).catch(() => undefined);
export const saveFile = (key, value) => runTransaction('readwrite', (store) => store.put(value, key));
export const deleteFile = (key) => runTransaction('readwrite', (store) => store.delete(key)).catch(() => {});
