/**
 * Runs `work` inside one IndexedDB transaction and resolves once the transaction has committed.
 *
 * `work` issues its requests and may return a function that produces the result. That function
 * runs after the commit, because request results are only safe to rely on once the transaction
 * is complete.
 */
export const runTransaction = <T = void>(
  db: IDBDatabase,
  stores: string | string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => (() => T) | void
): Promise<T> => {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const getResult = work(tx);

    tx.oncomplete = () => resolve(getResult ? getResult() : (undefined as T));
    // a failed request bubbles up here before the transaction aborts, so prefer its error
    tx.onerror = (event) => reject((event.target as IDBRequest | null)?.error ?? tx.error);
    tx.onabort = () => reject(tx.error);
  });
};

/**
 * Walks every record of a store (or index) with a cursor and keeps the ones that match.
 * Returns a getter for the matches, meant to be returned from a `runTransaction` callback.
 */
export const collectWhere = <T>(
  source: IDBObjectStore | IDBIndex,
  matches: (value: T) => boolean = () => true
): (() => T[]) => {
  const found: T[] = [];
  const request = source.openCursor();

  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;

    const value = cursor.value as T;
    if (matches(value)) found.push(value);
    cursor.continue();
  };

  return () => found;
};
