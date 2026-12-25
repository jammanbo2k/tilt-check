// 최소 IndexedDB 래퍼 (Dexie 대체)
/** 시험판(…/beta/)은 같은 주소의 정식판 기록을 건드리지 않게 저장 공간을 따로 쓴다 */
export const IS_BETA = typeof location !== 'undefined' && /\/beta\//.test(location.pathname);
const DB_NAME = IS_BETA ? 'tilt-check-beta' : 'tilt-check';
const DB_VERSION = 1;

export type StoreName =
  | 'hulls' | 'blocks' | 'pieces' | 'devices' | 'calibrations'
  | 'measurements' | 'attachments' | 'outbox' | 'kv';

let dbp: Promise<IDBDatabase> | null = null;

export function openDB(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const mk = (name: StoreName, indexes: [string, string | string[], boolean?][] = []) => {
        const s = db.createObjectStore(name, { keyPath: name === 'kv' ? 'key' : 'id' });
        for (const [iname, path, unique] of indexes) s.createIndex(iname, path, { unique: !!unique });
      };
      mk('hulls', [['hullNo', 'hullNo', true]]);
      mk('blocks', [['hullId', 'hullId'], ['hullBlock', ['hullId', 'blockNo'], true]]);
      mk('pieces', [['blockId', 'blockId'], ['refPieceId', 'refPieceId'], ['blockPiece', ['blockId', 'pieceNo'], true], ['role', 'role']]);
      mk('devices');
      mk('calibrations', [['deviceId', 'deviceId']]);
      mk('measurements', [['pieceId', 'pieceId'], ['createdAt', 'createdAt'], ['syncState', 'syncState']]);
      mk('attachments', [['measurementId', 'measurementId']]);
      mk('outbox', [['createdAt', 'createdAt']]);
      mk('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

export async function put<T>(store: StoreName, value: T): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value as any);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
}

export async function get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).get(key)) as Promise<T | undefined>;
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).getAll()) as Promise<T[]>;
}

export async function byIndex<T>(store: StoreName, index: string, value: IDBValidKey): Promise<T[]> {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).index(index).getAll(value)) as Promise<T[]>;
}

export async function oneByIndex<T>(store: StoreName, index: string, value: IDBValidKey): Promise<T | undefined> {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).index(index).get(value)) as Promise<T | undefined>;
}

export async function del(store: StoreName, key: IDBValidKey): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function clearAll(): Promise<void> {
  const db = await openDB();
  const names = Array.from(db.objectStoreNames) as StoreName[];
  const tx = db.transaction(names, 'readwrite');
  for (const n of names) tx.objectStore(n).clear();
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export const uuid = (): string =>
  (crypto as any).randomUUID
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15) >> 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
