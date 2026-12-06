import { BATCHES_STORE, DB_NAME, DB_VERSION, EVENTS_STORE } from "./storage/schema";

export const openDatabase = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const upgradeTx = request.transaction;

      if (event.oldVersion < 1) {
        db.createObjectStore(EVENTS_STORE, { keyPath: ["websiteId", "eventId"] });
        db.createObjectStore(BATCHES_STORE, { keyPath: "batchId" });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };

    request.onerror = () => {
      reject(request.error);
    };
  });
};
