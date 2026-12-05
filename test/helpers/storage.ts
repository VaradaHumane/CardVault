/**
 * Storage helpers for browser tests.
 *
 * These drive the app's real IndexedDB module rather than a stand-in, because the
 * behaviour under test *is* the storage layer: the schema version, the migration,
 * the cascade delete and the transaction boundaries. A fake store would pass
 * while the shipped code broke.
 *
 * The module-level connection cache in `db.ts` has to be closed before the
 * database can be deleted, otherwise the upgrade is blocked by this tab and the
 * request hangs. `closeDatabase` exists for exactly that.
 */

import { closeDatabase } from '../../src/lib/db'

/** Must match `DB_NAME` in `src/lib/db.ts`. */
const DB_NAME = 'cardvault'

/**
 * Drops the app's cached connection.
 *
 * Re-exported so tests that need to simulate a fresh app launch can reach it
 * without also importing the module under test.
 */
export { closeDatabase }

/**
 * Deletes the whole database and waits for the request to settle.
 *
 * Used between suites so one suite's contacts can never satisfy another's
 * assertions.
 */
export async function resetDatabase(): Promise<void> {
  /*
   * Awaited, not fired and forgotten. Deleting while the app's connection is
   * still open leaves the request blocked, and the test would hang on the next
   * open rather than failing with anything useful.
   */
  await closeDatabase()

  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME)

    request.onsuccess = () => resolve()
    request.onerror = () =>
      reject(request.error ?? new Error('could not delete the test database'))
    request.onblocked = () =>
      reject(new Error('the test database is still open in another connection'))
  })
}

/**
 * Writes a version 1 database by hand, exactly as the original release did.
 *
 * Used to exercise the upgrade for real. Going through the app's own writer
 * would create the new store itself, so the only way to test the migration is to
 * build the old shape directly and then let the app open it.
 */
export function writeLegacyV1Database(contacts: unknown[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)

    request.onupgradeneeded = () => {
      const db = request.result

      if (db.objectStoreNames.contains('contacts')) return

      // The three indexes version 1 created, and no image store.
      const store = db.createObjectStore('contacts', { keyPath: 'id' })

      store.createIndex('createdAt', 'createdAt', { unique: false })
      store.createIndex('updatedAt', 'updatedAt', { unique: false })
      store.createIndex('company', 'fields.company', { unique: false })
    }

    request.onerror = () => reject(request.error)

    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('contacts', 'readwrite')

      for (const contact of contacts) tx.objectStore('contacts').add(contact)

      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
  })
}

/** The schema version currently on disk, opening without requesting a version. */
export function databaseVersion(): Promise<number> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME)

    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const version = db.version

      db.close()
      resolve(version)
    }
  })
}

/**
 * Reports whether a contact's image row exists, without importing app internals.
 *
 * Read straight from the object store so a test fails if the row is absent even
 * when the accessor in `db.ts` is itself broken.
 */
export function rawImageRowExists(contactId: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME)

    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result

      if (!db.objectStoreNames.contains('contactImages')) {
        db.close()
        resolve(false)
        return
      }

      const tx = db.transaction('contactImages', 'readonly')
      const read = tx.objectStore('contactImages').get(contactId)

      read.onsuccess = () => {
        const row: unknown = read.result

        db.close()
        resolve(row !== undefined)
      }
      read.onerror = () => {
        db.close()
        reject(read.error)
      }
    }
  })
}

/** Object store names present at the current schema version. */
export function objectStoreNames(): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME)

    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const names = [...db.objectStoreNames]

      db.close()
      resolve(names)
    }
  })
}