const DB_NAME = "marq_offline_marks_db";
const STORE_NAME = "published_snapshots";
const DB_VERSION = 1;

export interface OfflineMarksSnapshot {
  userId: string;
  syncedAt: string;
  payload: unknown;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "userId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineMarks(userId: string, payload: unknown): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      // Clear any previous user's snapshot on shared devices before storing current user's snapshot
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      store.put({ userId, syncedAt: new Date().toISOString(), payload });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Graceful no-op in private browsing modes where IndexedDB is restricted
  }
}

export async function loadOfflineMarks(userId: string): Promise<OfflineMarksSnapshot | null> {
  try {
    const db = await openDb();
    const record = await new Promise<OfflineMarksSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(userId);
      req.onsuccess = () => resolve((req.result as OfflineMarksSnapshot) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return record && record.userId === userId ? record : null;
  } catch {
    return null;
  }
}

export async function clearAllOfflineMarks(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Safe no-op
  }
}
