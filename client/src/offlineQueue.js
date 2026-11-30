// IndexedDB FIFO offline queue for audio clips and typed segments.
// Falls back to an in-memory queue when IndexedDB is unavailable (e.g. Node unit tests).

const DB_NAME = "dv_offline";
const STORE = "queue";

function openDb(idb = typeof indexedDB !== "undefined" ? indexedDB : null) {
  if (!idb) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function createOfflineQueue(idb) {
  const mem = [];
  let seq = 1;

  async function enqueue(item) {
    const db = await openDb(idb);
    const entry = { ...item, queued_at: Date.now() };
    if (!db) {
      const rec = { id: seq++, ...entry };
      mem.push(rec);
      return rec.id;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const req = tx.objectStore(STORE).add(entry);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function list() {
    const db = await openDb(idb);
    if (!db) return [...mem];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function remove(id) {
    const db = await openDb(idb);
    if (!db) {
      const idx = mem.findIndex((x) => x.id === id);
      if (idx >= 0) mem.splice(idx, 1);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const req = tx.objectStore(STORE).delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  async function flush(senderFn) {
    const items = await list();
    let sent = 0;
    for (const item of items) {
      await senderFn(item);
      await remove(item.id);
      sent++;
    }
    return sent;
  }

  return { enqueue, list, remove, flush };
}

export const offlineQueue = createOfflineQueue();
