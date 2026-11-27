const notePrefix = 'mind-mapper:note:';
const databaseName = 'mind-mapper-notes';
let databasePromise;

export function noteStorageKey(mapId, nodeId) {
  return `${notePrefix}${JSON.stringify([mapId, nodeId])}`;
}

function noteIds(key) {
  return JSON.parse(key.slice(notePrefix.length));
}

function openDatabase() {
  databasePromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('notes');
      database.createObjectStore('titles', { keyPath: 'key' }).createIndex('mapId', 'mapId');
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('The note database is in use by another tab.'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => {
        database.close();
        databasePromise = undefined;
      };
      resolve(database);
    };
  }).catch((error) => {
    databasePromise = undefined;
    throw error;
  });
  return databasePromise;
}

async function transact(stores, mode, work) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(stores, mode);
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error('The note transaction was aborted.'));
    try {
      work(transaction, (value) => { result = value; });
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

function read(store, lookup) {
  return transact(store, 'readonly', (transaction, result) => {
    const request = lookup(transaction.objectStore(store));
    request.onsuccess = () => result(request.result);
  });
}

export function readNoteTitle(key) {
  return read('titles', (titles) => titles.get(key));
}

export function readNoteTitles(mapId) {
  return read('titles', (titles) => titles.index('mapId').getAll(mapId));
}

export function readLegacyNote(key) {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export function legacyNoteKeys(mapId) {
  try {
    const prefix = `${notePrefix}[${JSON.stringify(mapId)},`;
    return Object.keys(localStorage).flatMap((key) => {
      if (!key.startsWith(prefix)) return [];
      try {
        const [, nodeId] = noteIds(key);
        return typeof nodeId === 'string' ? [{ key, nodeId }] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

function removeUnchangedLegacyNote(key, original) {
  if (original === undefined) return;
  try {
    if (localStorage.getItem(key) === original) localStorage.removeItem(key);
  } catch {
    // A committed IndexedDB note takes precedence over the legacy copy.
  }
}

function putNote(transaction, key, value, title) {
  const [mapId, nodeId] = noteIds(key);
  transaction.objectStore('notes').put(value, key);
  transaction.objectStore('titles').put({ key, mapId, nodeId, title });
}

export async function readStoredNote(key, titleFromValue) {
  let stored;
  const legacy = readLegacyNote(key);
  try {
    stored = await read('notes', (notes) => notes.get(key));
  } catch {
    // A failed read does not establish absence. Keep edits in memory for this opening.
    return { value: legacy ?? '', writable: false };
  }
  if (stored !== undefined || legacy === undefined) return { value: stored ?? '', writable: true };

  const title = titleFromValue(legacy);
  try {
    const value = await transact(['notes', 'titles'], 'readwrite', (transaction, result) => {
      const request = transaction.objectStore('notes').get(key);
      request.onsuccess = () => {
        const latest = request.result;
        if (latest === undefined) putNote(transaction, key, legacy, title);
        result(latest ?? legacy);
      };
    });
    removeUnchangedLegacyNote(key, legacy);
    return { value, writable: true };
  } catch {
    // The legacy value is retained after an unsuccessful migration.
    return { value: legacy, writable: true };
  }
}

export async function writeStoredNote(key, value, title) {
  const legacy = readLegacyNote(key);
  await transact(['notes', 'titles'], 'readwrite', (transaction) => putNote(transaction, key, value, title));
  removeUnchangedLegacyNote(key, legacy);
}
