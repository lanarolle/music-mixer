(() => {
  "use strict";

  const databaseName = "mixroom-local-library";
  const databaseVersion = 1;
  let databasePromise;

  const openDatabase = () => {
    if (!window.indexedDB) return Promise.reject(new Error("This browser does not support local storage for your music library."));
    if (!databasePromise) {
      databasePromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName, databaseVersion);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains("tracks")) database.createObjectStore("tracks", { keyPath: "id" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Could not open the local music library."));
        request.onblocked = () => reject(new Error("The local music library is busy in another tab. Close other Mixroom tabs and retry."));
      }).catch((error) => {
        databasePromise = null;
        throw error;
      });
    }
    return databasePromise;
  };

  const transact = async (storeName, mode, action) => {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      let request;
      try {
        request = action(transaction.objectStore(storeName));
      } catch (error) {
        reject(error);
        return;
      }
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = () => reject(transaction.error || request?.error || new Error("Could not update the local music library."));
      transaction.onabort = () => reject(transaction.error || new Error("The local music library update was cancelled."));
    });
  };

  window.MixroomStorage = {
    getTracks: () => transact("tracks", "readonly", (store) => store.getAll()),
    saveTrack: (track) => transact("tracks", "readwrite", (store) => store.put(track)),
    removeTrack: (id) => transact("tracks", "readwrite", (store) => store.delete(id)),
    clearTracks: () => transact("tracks", "readwrite", (store) => store.clear())
  };
})();
