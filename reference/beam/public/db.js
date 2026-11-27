// Recordings live in IndexedDB, on the user's own device. Nothing is uploaded.
const DB_NAME = 'beam';
const STORE = 'recordings';

let dbPromise;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    let result;
    if (req) req.onsuccess = () => (result = req.result);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  });
}

export const saveRecording = (rec) => run('readwrite', (s) => s.put(rec));
export const getRecording = (id) => run('readonly', (s) => s.get(id));
export const deleteRecording = (id) => run('readwrite', (s) => s.delete(id));
export const listRecordings = async () =>
  (await run('readonly', (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);

export async function updateRecording(id, patch) {
  const rec = await getRecording(id);
  if (!rec) return null;
  Object.assign(rec, patch);
  await saveRecording(rec);
  return rec;
}
