/**
 * Native IndexedDB wrapper for the `bookmarks` object store (Section 4.1).
 * Works identically inside Background Service Worker and full-screen dashboard.html.
 */

const DB_NAME = 'bookmark_audit_studio_db';
const DB_VERSION = 1;
const STORE_BOOKMARKS = 'bookmarks';

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
        const store = db.createObjectStore(STORE_BOOKMARKS, { keyPath: 'id' });
        store.createIndex('check_result', 'check_result', { unique: false });
        store.createIndex('category', 'category', { unique: false });
        store.createIndex('folder_path', 'folder_path', { unique: false });
        store.createIndex('source', 'source', { unique: false });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

function txPromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export async function idbGetAllBookmarks() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BOOKMARKS, 'readonly');
    const store = tx.objectStore(STORE_BOOKMARKS);
    const req = store.getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => reject(req.error);
  });
}

export async function idbPutBookmark(record) {
  const db = await openDb();
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  tx.objectStore(STORE_BOOKMARKS).put(record);
  await txPromise(tx);
  return record;
}

export async function idbBulkPutBookmarks(records) {
  if (!records || records.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  const store = tx.objectStore(STORE_BOOKMARKS);
  for (const rec of records) {
    store.put(rec);
  }
  await txPromise(tx);
}

export async function idbReplaceAllBookmarks(records) {
  const db = await openDb();
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  const store = tx.objectStore(STORE_BOOKMARKS);
  store.clear();
  for (const rec of records || []) {
    store.put(rec);
  }
  await txPromise(tx);
}

export async function idbDeleteBookmarks(ids) {
  if (!ids || ids.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  const store = tx.objectStore(STORE_BOOKMARKS);
  for (const id of ids) {
    store.delete(id);
  }
  await txPromise(tx);
}

export async function idbClearBookmarks() {
  const db = await openDb();
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  tx.objectStore(STORE_BOOKMARKS).clear();
  await txPromise(tx);
}
