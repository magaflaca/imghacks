const DATABASE = 'imghacks';
const VERSION = 2;
const STORES = { images: 'id', drafts: 'key' };

const OPEN_TIMEOUT_MS = 8000;

let opening;

// Una pestana vieja abierta puede bloquear la base: se cierra al pedir version nueva y,
// si aun asi no abre, se falla con tiempo en vez de dejar el guardado colgado.
function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    const timer = setTimeout(() => reject(new Error('la base local no responde; cierra otras pestanas de imghacks')), OPEN_TIMEOUT_MS);
    request.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name, { keyPath });
      }
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        opening = null;
      };
      resolve(database);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
  }).catch((error) => {
    opening = null;
    throw error;
  });
  return opening;
}

navigator.storage?.persist?.().catch(() => {});

async function download(url, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error(`la imagen respondio ${response.status}`);
      return await response.blob();
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

async function run(name, mode, action) {
  const database = await open();
  return new Promise((resolve, reject) => {
    const request = action(database.transaction(name, mode).objectStore(name));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Biblioteca del navegador: las imagenes viven en este dispositivo aunque el servidor las borre.
export const library = {
  all: () => run('images', 'readonly', (store) => store.getAll()).then((items) => items.sort((a, b) => a.createdAt - b.createdAt)),
  remove: (id) => run('images', 'readwrite', (store) => store.delete(id)),
  clear: () => run('images', 'readwrite', (store) => store.clear()),
  async save({ id, url, prompt, aspect }) {
    const blob = await download(url);
    await run('images', 'readwrite', (store) => store.put({ id, blob, prompt, aspect, createdAt: Date.now() }));
  },
};

// Borradores pesados (las imagenes de referencia) que no caben en localStorage.
export const drafts = {
  get: (key) => run('drafts', 'readonly', (store) => store.get(key)).then((entry) => entry?.value),
  set: (key, value) => run('drafts', 'readwrite', (store) => store.put({ key, value })),
};
