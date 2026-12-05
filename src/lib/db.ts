import type { Contact } from '../types/contact'
import { asText } from './text'

/**
 * IndexedDB service for contacts.
 *
 * This is the only module that talks to IndexedDB. Everything above it deals in
 * plain `Contact` objects, so swapping the storage engine later does not touch
 * the screens. The API is deliberately a little wider than the current UI needs
 * (`getContactsByIds`, `groupContactsByCompany`) so that VCF and Excel export
 * can be built on top without reshaping storage again.
 */

const DB_NAME = 'cardvault'
const DB_VERSION = 2

const CONTACT_STORE = 'contacts'

/**
 * Original card photos, keyed by the owning contact's id.
 *
 * A separate store rather than a field on the contact row, for three reasons:
 *
 * - Exports read whole contact records. An inline blob would make every VCF and
 *   Excel export drag megabytes of JPEG through memory it does not need, since
 *   neither format can carry an image anyway.
 * - Field edits write the contact row. Keeping the photo out of the row means an
 *   edit cannot accidentally overwrite or drop it.
 * - It gives deletion somewhere to cascade to, so a deleted contact cannot leave
 *   an orphaned photo occupying device storage forever.
 *
 * Keying by `contactId` also means one photo per contact, which is what the UI
 * offers: replacing is a write over the same key.
 */
const IMAGE_STORE = 'contactImages'

/** Bucket label for contacts that have no company, so an export never drops them. */
/**
 * Label shown for contacts that have no company.
 *
 * This is a display string, never an identity marker. An earlier version used
 * this same text as the catch-all bucket's key and detected it with `===`, so a
 * contact whose real company was literally "No company" was silently merged
 * into the catch-all: it lost its own worksheet and its own summary row. The
 * bucket is now identified by {@link ContactCompanyGroup.catchAll}, which cannot
 * collide with any company name.
 */
export const NO_COMPANY_LABEL = 'No company'

/** Which operation failed. Used for logging and for tailored recovery copy. */
export type StorageOperation =
  | 'open'
  | 'add'
  | 'list'
  | 'get'
  | 'update'
  | 'delete'
  | 'count'

/**
 * Storage failures the UI has to be able to explain.
 *
 * IndexedDB's own messages are cryptic ("An internal error occurred"), so every
 * failure carries a sentence a user can act on.
 */
export class StorageError extends Error {
  readonly operation: StorageOperation
  readonly userMessage: string

  constructor(operation: StorageOperation, userMessage: string, cause?: unknown) {
    super(`${operation}: ${userMessage}`, { cause })
    this.name = 'StorageError'
    this.operation = operation
    this.userMessage = userMessage
  }
}

export function isStorageError(value: unknown): value is StorageError {
  return value instanceof StorageError
}

/**
 * True when the browser exposes a usable IndexedDB.
 *
 * Some private browsing modes expose the API but reject writes, so callers must
 * still handle errors. This only catches "not supported at all".
 */
export function isIndexedDbAvailable(): boolean {
  return (
    typeof indexedDB !== 'undefined' &&
    indexedDB !== null &&
    typeof indexedDB.open === 'function'
  )
}

function storageFailure(
  operation: StorageOperation,
  userMessage: string,
  cause?: unknown,
): StorageError {
  return new StorageError(operation, userMessage, cause)
}

/**
 * Cached connection. Opening is expensive and IndexedDB is per-origin, so one
 * connection is shared for the life of the tab.
 */
let dbPromise: Promise<IDBDatabase> | null = null

/**
 * `onversionchange` fires when another tab upgrades the schema. The connection
 * must be closed there or the other tab's upgrade blocks forever.
 */
function watchForVersionChange(db: IDBDatabase): void {
  db.onversionchange = () => {
    db.close()
    dbPromise = null
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise !== null) return dbPromise

  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(
        storageFailure(
          'open',
          'This browser cannot store contacts on the device, so nothing will be saved.',
        ),
      )
      return
    }

    let request: IDBOpenDBRequest

    try {
      request = indexedDB.open(DB_NAME, DB_VERSION)
    } catch (cause) {
      reject(
        storageFailure(
          'open',
          'This browser is blocking device storage, so contacts cannot be saved.',
          cause,
        ),
      )
      return
    }

    request.onupgradeneeded = () => {
      const db = request.result

      /*
       * Both stores are created idempotently rather than being keyed off
       * `oldVersion`, because an upgrade runs for every version step and a
       * partially upgraded database from an interrupted earlier attempt must
       * still end up complete. `contains` is the check that matters, not the
       * version number.
       *
       * The contacts store is created here without touching any existing rows:
       * an upgrade that only adds a store cannot lose contact data, so existing
       * installs upgrade in place with their contacts intact.
       */
      if (!db.objectStoreNames.contains(CONTACT_STORE)) {
        const store = db.createObjectStore(CONTACT_STORE, { keyPath: 'id' })

        // Ordering and grouping indexes. Search runs in memory because
        // IndexedDB cannot do substring matching on a useful index.
        store.createIndex('createdAt', 'createdAt', { unique: false })
        store.createIndex('updatedAt', 'updatedAt', { unique: false })
        store.createIndex('company', 'fields.company', { unique: false })
      }

      if (!db.objectStoreNames.contains(IMAGE_STORE)) {
        db.createObjectStore(IMAGE_STORE, { keyPath: 'contactId' })
      }
    }

    request.onsuccess = () => {
      watchForVersionChange(request.result)
      resolve(request.result)
    }

    request.onerror = () => {
      reject(
        storageFailure(
          'open',
          'The contact database could not be opened. Check that this browser is not blocking site data.',
          request.error,
        ),
      )
    }

    // Another tab is holding an older connection open.
    request.onblocked = () => {
      reject(
        storageFailure(
          'open',
          'Another CardVault tab is open with an older version. Close it and reload this page.',
          request.error,
        ),
      )
    }
  })

  /*
   * Any failure clears the cache. Without this the rejected promise would be
   * reused for the rest of the tab's life and the dashboard's "Try again" button
   * could never recover, even once storage started working.
   */
  dbPromise = pending.catch((error: unknown) => {
    dbPromise = null
    throw error
  })

  return dbPromise
}

/**
 * Runs one request in a transaction and resolves once the transaction commits.
 *
 * The result is read in `oncomplete` rather than on the request's own success
 * event: for writes that is the only point where the value is guaranteed final.
 */
async function runTransaction<T>(
  operation: StorageOperation,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
  storeName: string = CONTACT_STORE,
): Promise<T> {
  const db = await openDatabase()

  return new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction
    let request: IDBRequest<T>

    try {
      tx = db.transaction(storeName, mode)
      request = work(tx.objectStore(storeName))
    } catch (cause) {
      reject(
        storageFailure(
          operation,
          'The contact database rejected the request. The device may be out of space.',
          cause,
        ),
      )
      return
    }

    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () =>
      reject(
        storageFailure(
          operation,
          'That change could not be saved and was rolled back.',
          tx.error,
        ),
      )
    tx.onerror = () =>
      reject(
        storageFailure(
          operation,
          'The contact database could not complete the request.',
          tx.error,
        ),
      )
  })
}

/**
 * Guards against rows written by an older build, a manual edit or a partial
 * migration. `fields` is the only part the UI cannot work without, so a row
 * without it is ignored rather than crashing a screen.
 */
function isUsableContact(value: unknown): value is Contact {
  if (typeof value !== 'object' || value === null) return false

  const candidate = value as Partial<Contact>

  return (
    typeof candidate.id === 'string' &&
    candidate.id !== '' &&
    typeof candidate.fields === 'object' &&
    candidate.fields !== null
  )
}

function newestFirst(contacts: Contact[]): Contact[] {
  return [...contacts].sort((a, b) => {
    const byDate = (b.createdAt ?? '').localeCompare(a.createdAt ?? '')

    return byDate !== 0 ? byDate : b.id.localeCompare(a.id)
  })
}

/** Shape of a stored photo row. */
interface ContactImageRecord {
  contactId: string
  blob: Blob
  /** ISO 8601, for diagnostics and for the detail screen's "saved on" copy. */
  storedAt: string
}

/** Reads a stored photo row, ignoring anything that is not a usable blob. */
function usableImage(value: unknown): ContactImageRecord | null {
  if (typeof value !== 'object' || value === null) return null

  const candidate = value as Partial<ContactImageRecord>

  if (typeof candidate.contactId !== 'string') return null
  if (typeof Blob === 'undefined' || !(candidate.blob instanceof Blob)) return null

  return {
    contactId: candidate.contactId,
    blob: candidate.blob,
    storedAt: typeof candidate.storedAt === 'string' ? candidate.storedAt : '',
  }
}

/**
 * Inserts a new contact, and optionally its original photo, in one transaction.
 *
 * Uses `add` rather than `put`, so a repeated save can never quietly overwrite
 * an existing row. Callers also guard against double submits; if one slips
 * through it surfaces here instead of silently duplicating a person.
 *
 * The photo is written in the *same* transaction on purpose. Writing the contact
 * first and the photo afterwards would leave a window where a quota error
 * produces a saved contact that silently has no photo, and the user has no way
 * to tell. One transaction means the pair either both land or neither does, so
 * there is no partial state to report -- the save simply fails and says so.
 */
export async function addContact(
  contact: Contact,
  image?: Blob | null,
): Promise<Contact> {
  const db = await openDatabase()

  await new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction

    try {
      tx = db.transaction(
        image === undefined || image === null
          ? [CONTACT_STORE]
          : [CONTACT_STORE, IMAGE_STORE],
        'readwrite',
      )
    } catch (cause) {
      reject(
        storageFailure(
          'add',
          'The contact could not be saved. The device may be out of space.',
          cause,
        ),
      )
      return
    }

    const store = tx.objectStore(CONTACT_STORE)

    store.add(contact)

    if (image !== undefined && image !== null) {
      tx.objectStore(IMAGE_STORE).add({
        contactId: contact.id,
        blob: image,
        storedAt: new Date().toISOString(),
      } satisfies ContactImageRecord)
    }

    tx.oncomplete = () => resolve()
    tx.onabort = () =>
      reject(
        storageFailure(
          'add',
          image === undefined || image === null
            ? 'The contact could not be saved and was rolled back.'
            : 'The contact and its photo were not saved, so neither was stored. The device may be out of space.',
          tx.error,
        ),
      )
    tx.onerror = () =>
      reject(
        storageFailure(
          'add',
          image === undefined || image === null
            ? 'The contact could not be saved.'
            : 'The contact and its photo could not be saved. The device may be out of space.',
          tx.error,
        ),
      )
  })

  return contact
}

/**
 * The original card photo for a contact, or null when there is not one.
 *
 * Reads the image store explicitly. The default store for `runTransaction` is the
 * contacts store, and querying that one instead would return no row at all, which
 * is indistinguishable from a contact that genuinely has no photo.
 */
export async function getContactImage(contactId: string): Promise<Blob | null> {
  const record = await runTransaction<unknown>(
    'get',
    'readonly',
    (store) => store.get(contactId),
    IMAGE_STORE,
  )

  return usableImage(record)?.blob ?? null
}

/**
 * Replaces a contact's photo, or removes it when `blob` is null.
 *
 * Separate from `updateContact` on purpose: editing a text field must never touch
 * the photo, and removing a photo must never require touching the contact row.
 */
export async function setContactImage(
  contactId: string,
  blob: Blob | null,
): Promise<void> {
  const db = await openDatabase()

  return new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction

    try {
      tx = db.transaction(IMAGE_STORE, 'readwrite')
    } catch (cause) {
      reject(
        storageFailure(
          'update',
          blob === null
            ? 'The photo could not be removed. The device may be out of space.'
            : 'The photo could not be saved. The device may be out of space.',
          cause,
        ),
      )
      return
    }

    const store = tx.objectStore(IMAGE_STORE)

    if (blob === null) {
      store.delete(contactId)
    } else {
      // `put` replaces, which is what "replace the photo" means.
      store.put({
        contactId,
        blob,
        storedAt: new Date().toISOString(),
      } satisfies ContactImageRecord)
    }

    tx.oncomplete = () => resolve()
    tx.onabort = () =>
      reject(
        storageFailure(
          'update',
          blob === null
            ? 'The photo could not be removed and was rolled back.'
            : 'The photo could not be saved and was rolled back.',
          tx.error,
        ),
      )
    tx.onerror = () =>
      reject(
        storageFailure(
          'update',
          blob === null
            ? 'The photo could not be removed.'
            : 'The photo could not be saved.',
          tx.error,
        ),
      )
  })
}

/** Every stored contact, newest first. */
export async function getAllContacts(): Promise<Contact[]> {
  const records = await runTransaction<unknown[]>('list', 'readonly', (store) =>
    store.getAll(),
  )

  return newestFirst(records.filter(isUsableContact))
}

/** One contact, or null when the id is unknown. */
export async function getContactById(id: string): Promise<Contact | null> {
  const record = await runTransaction<unknown>('get', 'readonly', (store) =>
    store.get(id),
  )

  return isUsableContact(record) ? record : null
}

/**
 * Saves edited fields and stamps `updatedAt`.
 *
 * The id, `createdAt`, `ocr` and `sourceImage` are taken from the *stored* row
 * rather than trusted from the caller: OCR text and image metadata are the
 * record of what the card said and must survive an edit untouched. If the id no
 * longer exists the transaction aborts, so a stale edit screen cannot
 * resurrect a deleted contact.
 *
 * The transaction covers only the contacts store. The photo is a separate row
 * keyed by the same id, so an edit has no way to reach it -- editing a name can
 * never drop or overwrite the saved card image.
 */
export async function updateContact(contact: Contact): Promise<Contact> {
  const now = new Date().toISOString()
  const db = await openDatabase()

  return new Promise<Contact>((resolve, reject) => {
    let tx: IDBTransaction

    try {
      tx = db.transaction(CONTACT_STORE, 'readwrite')
    } catch (cause) {
      reject(
        storageFailure(
          'update',
          'The change could not be saved. The device may be out of space.',
          cause,
        ),
      )
      return
    }

    const store = tx.objectStore(CONTACT_STORE)
    const read = store.get(contact.id)

    let merged: Contact | null = null

    read.onsuccess = () => {
      const existing = read.result

      if (!isUsableContact(existing)) {
        // Aborting stops a stale edit screen from resurrecting a deleted contact.
        tx.abort()
        return
      }

      merged = {
        ...existing,
        fields: contact.fields,
        favorite: contact.favorite ?? existing.favorite ?? false,
        tags: contact.tags ?? existing.tags ?? [],
        updatedAt: now,
      }
      store.put(merged)
    }

    tx.oncomplete = () => {
      if (merged === null) {
        reject(storageFailure('update', 'The change could not be saved.'))
        return
      }

      resolve(merged)
    }

    tx.onabort = () =>
      reject(
        storageFailure(
          'update',
          'This contact no longer exists, so the change was not saved.',
          tx.error,
        ),
      )

    tx.onerror = () =>
      reject(
        storageFailure(
          'update',
          'The change could not be saved.',
          tx.error,
        ),
      )
  })
}

/**
 * Removes a contact and its photo. Resolves to false when the id was already gone.
 *
 * Both stores are in one transaction so a contact can never be left behind
 * without its photo. An orphaned photo is not visible anywhere in the UI but
 * would still occupy device storage for as long as the install lives, and
 * storage is the scarce resource on the phones this app targets.
 *
 * `delete` on a missing key is not an error in IndexedDB, so deleting a contact
 * twice, or deleting a photo that was never there, both succeed quietly.
 */
export async function deleteContact(id: string): Promise<boolean> {
  const db = await openDatabase()

  return new Promise<boolean>((resolve, reject) => {
    let tx: IDBTransaction

    try {
      tx = db.transaction([CONTACT_STORE, IMAGE_STORE], 'readwrite')
    } catch (cause) {
      reject(
        storageFailure(
          'delete',
          'The contact could not be deleted. The device may be out of space.',
          cause,
        ),
      )
      return
    }

    const store = tx.objectStore(CONTACT_STORE)
    const read = store.get(id)
    let existed = false

    read.onsuccess = () => {
      existed = isUsableContact(read.result)
      store.delete(id)

      tx.objectStore(IMAGE_STORE).delete(id)
    }

    tx.oncomplete = () => resolve(existed)
    tx.onabort = () =>
      reject(
        storageFailure('delete', 'The deletion was rolled back.', tx.error),
      )
    tx.onerror = () =>
      reject(
        storageFailure(
          'delete',
          'The contact could not be deleted.',
          tx.error,
        ),
      )
  })
}

/**
 * Contacts for an explicit id list, in the order the ids were given.
 *
 * Entry point for "export selected". Unknown ids are skipped rather than
 * throwing, so a selection made before a delete cannot fail an export.
 */
export async function getContactsByIds(ids: string[]): Promise<Contact[]> {
  if (ids.length === 0) return []

  const all = await getAllContacts()
  const byId = new Map(all.map((contact) => [contact.id, contact]))
  const seen = new Set<string>()
  const selected: Contact[] = []

  for (const id of ids) {
    if (seen.has(id)) continue

    const contact = byId.get(id)

    if (contact === undefined) continue

    seen.add(id)
    selected.push(contact)
  }

  return selected
}

/** Stored contact count, without hydrating every record into the UI. */
export async function getContactCount(): Promise<number> {
  return runTransaction('count', 'readonly', (store) => store.count())
}

/**
 * Contact ids that have a saved card photo, without reading any photo bytes.
 */
export async function getContactImageIds(): Promise<string[]> {
  const keys = await runTransaction<IDBValidKey[]>(
    'list',
    'readonly',
    (store) => store.getAllKeys(),
    IMAGE_STORE,
  )

  return keys.filter((key): key is string => typeof key === 'string')
}

/**
 * Bulk-imports contacts (e.g. from a vault backup or vCard file), skipping ids
 * that already exist so existing cards and photos are never overwritten.
 */
export async function importContacts(
  contacts: Contact[],
): Promise<{ added: number; skipped: number }> {
  if (contacts.length === 0) return { added: 0, skipped: 0 }

  const db = await openDatabase()

  return new Promise((resolve, reject) => {
    let tx: IDBTransaction

    try {
      tx = db.transaction(CONTACT_STORE, 'readwrite')
    } catch (cause) {
      reject(
        storageFailure(
          'add',
          'The contacts could not be imported. The device may be out of space.',
          cause,
        ),
      )
      return
    }

    const store = tx.objectStore(CONTACT_STORE)
    const keysReq = store.getAllKeys()
    let added = 0
    let skipped = 0

    keysReq.onsuccess = () => {
      const existingKeys = new Set(
        keysReq.result.filter((k): k is string => typeof k === 'string'),
      )

      for (const candidate of contacts) {
        if (!isUsableContact(candidate) || existingKeys.has(candidate.id)) {
          skipped += 1
          continue
        }

        existingKeys.add(candidate.id)
        store.add(candidate)
        added += 1
      }
    }

    tx.oncomplete = () => resolve({ added, skipped })
    tx.onabort = () =>
      reject(
        storageFailure('add', 'The import was rolled back.', tx.error),
      )
    tx.onerror = () =>
      reject(
        storageFailure('add', 'The contacts could not be imported.', tx.error),
      )
  })
}

export interface ContactCompanyGroup {
  /**
   * Trimmed company name, or `''` for contacts without one.
   *
   * An empty string is the key for the catch-all bucket because it is
   * unambiguous: unlike a label such as "No company", it can never also be a
   * real company name.
   */
  key: string
  /** True when this is the catch-all bucket of contacts with no company. */
  catchAll: boolean
  contacts: Contact[]
}

/**
 * Contacts grouped by company, for spreadsheet export and company filters.
 *
 * Pure and synchronous so it can also run over an already-loaded list. Contacts
 * without a company land in one labelled bucket instead of being dropped.
 */
export function groupContactsByCompany(
  contacts: Contact[],
): ContactCompanyGroup[] {
  const groups = new Map<string, Contact[]>()

  for (const contact of contacts) {
    // `asText` because a stored record can hold a non-string company.
    const key = asText(contact.fields?.company).trim()
    const existing = groups.get(key)

    if (existing === undefined) groups.set(key, [contact])
    else existing.push(contact)
  }

  return [...groups.entries()]
    .map(([key, groupContacts]) => ({
      key,
      catchAll: key === '',
      contacts: groupContacts,
    }))
    .sort((a, b) => {
      // The catch-all bucket always sorts last.
      if (a.catchAll) return 1
      if (b.catchAll) return -1

      return a.key.localeCompare(b.key)
    })
}

/**
 * Drops the cached connection.
 *
 * Only needed by tests and by a future "clear local data" action; normal use
 * keeps one connection for the life of the tab.
 */
export async function closeDatabase(): Promise<void> {
  const pending = dbPromise
  dbPromise = null

  if (pending === null) return

  try {
    const db = await pending
    db.close()
  } catch {
    // Nothing to close when the connection never opened.
  }
}
