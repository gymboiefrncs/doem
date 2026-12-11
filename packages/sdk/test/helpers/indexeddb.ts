import { openDatabase } from "../../src/idb";
import { DB_NAME } from "../../src/storage/schema";
import type { StoredBatch, StoredEvent } from "../../src/storage";

export const deleteDatabase = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });

/** Opens the SDK database from scratch, so a test never sees data from another one. */
export const openCleanDatabase = async (): Promise<IDBDatabase> => {
  await deleteDatabase();
  return openDatabase();
};

export const discardDatabase = async (db: IDBDatabase) => {
  db.close();
  await deleteDatabase();
};

const readAll = <T>(db: IDBDatabase, store: "events" | "batches") =>
  new Promise<T[]>((resolve, reject) => {
    const request = db.transaction(store, "readonly").objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error);
  });

/** Every event row in the database, whatever its state. Reads around the storage layer. */
export const storedEvents = (db: IDBDatabase) => readAll<StoredEvent>(db, "events");

/** Every batch row in the database, whatever its state. Reads around the storage layer. */
export const storedBatches = (db: IDBDatabase) => readAll<StoredBatch>(db, "batches");

/** Writes a record exactly as given, e.g. to simulate data saved by an older SDK version. */
export const putRaw = (db: IDBDatabase, store: "events" | "batches", record: unknown) =>
  new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
