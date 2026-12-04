/**
 * The soundtrack stays on the player's device: the site is public, so a copyrighted MP3 must not ship with it.
 * IndexedDB keeps the chosen file between visits.
 */
const DB = 'item-trainer'
const STORE = 'files'
const KEY = 'simulation-track'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

export async function loadTrack(): Promise<File | null> {
  try {
    const db = await open()
    return await new Promise((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).get(KEY)
      r.onsuccess = () => resolve(r.result instanceof File ? r.result : null)
      r.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

export async function saveTrack(file: File) {
  try {
    const db = await open()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(file, KEY)
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    // Storage blocked: the track still plays this session.
  }
}
