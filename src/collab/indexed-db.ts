// The storage of a browser. Every document gets a database, in which a name has any number of parts: what is added at the end
// is another one, and need not be read to be added to.
import { joined, type Storage } from './storage.ts';

const PARTS = 'parts';

export async function indexedDbStorage(name: string): Promise<Storage> {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => void request.result.createObjectStore(PARTS, { autoIncrement: true }).createIndex('name', 'name');
  const database = await result(request);
  database.onversionchange = () => database.close(); // somebody wants to delete it

  // `strict`: it is on the disk when the promise is fulfilled.
  const change = (act: (parts: IDBObjectStore) => void): Promise<void> => new Promise((resolve, reject) => {
    const transaction = database.transaction(PARTS, 'readwrite', { durability: 'strict' });
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('It could not be stored'));
    act(transaction.objectStore(PARTS));
  });
  const clear = (parts: IDBObjectStore, name: string, then?: () => void): void => {
    const keys = parts.index('name').getAllKeys(name);
    keys.onsuccess = () => {
      for (const key of keys.result) parts.delete(key);
      then?.();
    };
  };
  return {
    async read(name) {
      const parts: { readonly bytes: Uint8Array }[] = await result(database.transaction(PARTS).objectStore(PARTS).index('name').getAll(name));
      return parts.length ? joined(parts.map(({ bytes }) => bytes)) : undefined;
    },
    write: (name, bytes) => change((parts) => clear(parts, name, () => void parts.add({ name, bytes }))),
    append: (name, bytes) => change((parts) => void parts.add({ name, bytes })),
    remove: (name) => change((parts) => clear(parts, name)),
    names: () => new Promise((resolve, reject) => {
      const names: string[] = [], request = database.transaction(PARTS).objectStore(PARTS).index('name').openKeyCursor(null, 'nextunique');
      request.onerror = () => reject(request.error ?? new Error('It could not be read'));
      request.onsuccess = () => {
        const { result: cursor } = request;
        if (!cursor) return resolve(names);
        names.push(String(cursor.key));
        cursor.continue();
      };
    }),
    // The lock is given back by the browser when the page is gone, however that happened.
    claim: (what) => new Promise((resolve, reject) => {
      navigator.locks.request(`${name}/${what}`, { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(undefined);
        return new Promise<void>((release) => resolve(() => release()));
      }).catch(reject);
    }),
  };
}

const result = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('It could not be read'));
});
