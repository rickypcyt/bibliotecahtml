// Caché de miniaturas en IndexedDB.
// Cada entrada se guarda con la fecha y el tamaño del archivo: si cambia alguno, se regenera.

const DB = "biblioteca-html-miniaturas";
const STORE = "miniaturas";

type Entrada = { fecha: number; size: number; blob: Blob };

function abrir(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function leerMiniatura(
  path: string,
  fecha: number,
  size: number,
): Promise<Blob | null> {
  try {
    const db = await abrir();
    const e = await new Promise<Entrada | undefined>((res, rej) => {
      const r = db.transaction(STORE).objectStore(STORE).get(path);
      r.onsuccess = () => res(r.result as Entrada | undefined);
      r.onerror = () => rej(r.error);
    });
    return e && e.fecha === fecha && e.size === size ? e.blob : null;
  } catch {
    return null;
  }
}

export async function guardarMiniatura(
  path: string,
  fecha: number,
  size: number,
  blob: Blob,
): Promise<void> {
  try {
    const db = await abrir();
    await new Promise<void>((res, rej) => {
      const t = db.transaction(STORE, "readwrite");
      t.objectStore(STORE).put({ fecha, size, blob } satisfies Entrada, path);
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
  } catch {
    // sin caché la app sigue funcionando
  }
}

export async function borrarMiniaturas(): Promise<void> {
  try {
    const db = await abrir();
    db.transaction(STORE, "readwrite").objectStore(STORE).clear();
  } catch {}
}
