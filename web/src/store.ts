/**
 * What the sections showed last, kept in this browser so that opening Teachess shows it at once
 * while it is worked out again. Without IndexedDB (some private windows) nothing is kept.
 */
export interface Kept {
  value: unknown;
  build: string; // another version of the page may expect other fields
  day: string; // of the player: the exercises are those of one day
}

const NAME = "teachess-sections";
const STORE = "sections";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB"));
  });
}

let opened: Promise<IDBDatabase> | null = null;

async function change(work: (store: IDBObjectStore) => void): Promise<void> {
  try {
    const db = await (opened ??= open());
    const transaction = db.transaction(STORE, "readwrite");
    work(transaction.objectStore(STORE));
  } catch {
    // Only the next opening will be slower.
  }
}

export const keep = (key: string, kept: Kept) => change((store) => store.put(kept, key));
export const forget = (key: string) => change((store) => store.delete(key));
export const forgetAll = () => change((store) => store.clear());

export async function readKept(): Promise<[key: string, kept: Kept][]> {
  try {
    const db = await (opened ??= open());
    return await new Promise((resolve, reject) => {
      const store = db.transaction(STORE).objectStore(STORE);
      const keys = store.getAllKeys();
      const values = store.getAll();
      values.onsuccess = () => resolve(keys.result.map((key, i) => [String(key), values.result[i] as Kept]));
      values.onerror = () => reject(values.error ?? new Error("IndexedDB"));
    });
  } catch {
    return [];
  }
}
