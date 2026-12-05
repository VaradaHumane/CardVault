import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  addContact as addContactToDb,
  deleteContact as deleteContactFromDb,
  getAllContacts,
  getContactCount,
  getContactImage as getContactImageFromDb,
  getContactImageIds,
  getContactsByIds,
  groupContactsByCompany,
  importContacts as importContactsIntoDb,
  isIndexedDbAvailable,
  isStorageError,
  setContactImage as setContactImageInDb,
  updateContact as updateContactInDb,
} from '../lib/db'
import type { ContactCompanyGroup } from '../lib/db'
import type { Contact } from '../types/contact'

export type ContactsStatus = 'loading' | 'ready' | 'error'

/**
 * Result of a write. Screens handle storage problems by showing the message, so
 * failures travel as values instead of exceptions.
 */
export type StorageResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string }

export interface UseContactsResult {
  contacts: Contact[]
  status: ContactsStatus
  /** Message to show when the vault could not be read at all. */
  error: string | null
  /** False when the browser cannot use IndexedDB at all. */
  storageAvailable: boolean
  /** Length of the loaded list. */
  count: number
  /** Count reported by `getContactCount`, i.e. straight from storage. */
  storedCount: number
  /** Ids of contacts that currently have a stored card photo. */
  photoContactIds: ReadonlySet<string>
  getContact: (id: string | null) => Contact | null
  /**
   * Saves a contact, with its original photo when one is supplied.
   *
   * The photo is optional so a contact can be saved without one. When a photo is
   * supplied it is written in the same transaction as the contact, so a failure
   * cannot leave a contact that claims to have an image it does not have.
   */
  addContact: (
    contact: Contact,
    image?: Blob | null,
  ) => Promise<StorageResult<Contact>>
  updateContact: (contact: Contact) => Promise<StorageResult<Contact>>
  toggleFavorite: (id: string) => Promise<StorageResult<Contact>>
  deleteContact: (id: string) => Promise<StorageResult<boolean>>
  importContacts: (
    contacts: Contact[],
  ) => Promise<StorageResult<{ added: number; skipped: number }>>
  /**
   * The contact's original photo, or null when there is not one.
   *
   * Rejects on a storage failure so the caller can distinguish "this contact has
   * no photo" from "the photo could not be read". Those need different messages:
   * one is normal, the other is a fault worth showing.
   */
  getContactImage: (id: string) => Promise<Blob | null>
  /** Replaces a contact's photo, or removes it when `blob` is null. */
  setContactImage: (id: string, blob: Blob | null) => Promise<StorageResult<null>>
  /** Re-reads the whole vault. Used for retry and for storage errors. */
  reload: () => Promise<void>
  /** Id-ordered contacts for a future "export selected". */
  getSelectedContacts: (ids: string[]) => Promise<Contact[]>
  /** Company buckets for a future "export grouped by company". */
  getGroupedByCompany: () => Promise<ContactCompanyGroup[]>
}

function describe(error: unknown): string {
  if (isStorageError(error)) return error.userMessage

  if (error instanceof Error && error.message !== '') return error.message

  return 'The contact database could not be reached.'
}

function newestFirst(contacts: Contact[]): Contact[] {
  return [...contacts].sort((a, b) => {
    const byDate = (b.createdAt ?? '').localeCompare(a.createdAt ?? '')

    return byDate !== 0 ? byDate : b.id.localeCompare(a.id)
  })
}

/**
 * Single owner of the contact list.
 *
 * Every screen reads from here, so IndexedDB is written in exactly one place and
 * the dashboard can never drift from what is stored. The list is loaded once on
 * startup and patched in place after each write, which is what keeps a save
 * from feeling like a reload.
 */
export function useContacts(): UseContactsResult {
  const [contacts, setContacts] = useState<Contact[]>([])
  const [status, setStatus] = useState<ContactsStatus>('loading')
  const [error, setError] = useState<string | null>(null)
  const [storageAvailable, setStorageAvailable] = useState(true)
  const [storedCount, setStoredCount] = useState(0)
  const [photoContactIds, setPhotoContactIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )

  /**
   * Bumped by every write. A load that started before a write must not replace
   * the freshly patched list with the stale rows it read.
   */
  const writeVersionRef = useRef(0)

  /** Guards against a second write for the same contact while one is in flight. */
  const pendingRef = useRef<Set<string>>(new Set())

  const refreshStoredCount = useCallback(async () => {
    try {
      setStoredCount(await getContactCount())
    } catch {
      // The list itself is the source of truth for the UI; a failed count read
      // should not blank the screen.
    }
  }, [])

  const refreshPhotoIds = useCallback(async () => {
    try {
      setPhotoContactIds(new Set(await getContactImageIds()))
    } catch {
      // Non-fatal: the list renders fine without photo badges.
    }
  }, [])

  const load = useCallback(async () => {
    const writeVersionAtStart = writeVersionRef.current

    try {
      const stored = await getAllContacts()

      // A save or delete landed while this read was in flight: that state is
      // newer, so it wins.
      if (writeVersionRef.current !== writeVersionAtStart) return

      setContacts(stored)
      setStatus('ready')
      setError(null)
      setStorageAvailable(true)
      void refreshStoredCount()
      void refreshPhotoIds()
    } catch (cause) {
      if (writeVersionRef.current !== writeVersionAtStart) return

      setStorageAvailable(isIndexedDbAvailable())
      setStatus('error')
      setError(describe(cause))
    }
  }, [refreshPhotoIds, refreshStoredCount])



  /**
   * Runs one write at a time per contact id.
   *
   * The review form can be submitted twice before React re-renders, and iOS
   * double-taps are a real thing. Without this a single contact could be stored
   * twice; the second call returns the in-flight result instead.
   */
  const runExclusive = useCallback(
    async <T,>(id: string, write: () => Promise<T>): Promise<StorageResult<T>> => {
      if (pendingRef.current.has(id)) {
        return {
          ok: false,
          error: 'That contact is already being saved. Please wait a moment.',
        }
      }

      pendingRef.current.add(id)

      try {
        return { ok: true, value: await write() }
      } catch (cause) {
        return { ok: false, error: describe(cause) }
      } finally {
        pendingRef.current.delete(id)
      }
    },
    [],
  )

  const addContact = useCallback(
    (contact: Contact, image?: Blob | null) =>
      runExclusive(contact.id, async () => {
        const saved = await addContactToDb(contact, image)

        writeVersionRef.current += 1

        setContacts((current) => {
          // Keyed insert: re-adding a known id replaces it instead of
          // duplicating the person in the list.
          const without = current.filter((item) => item.id !== saved.id)

          return newestFirst([saved, ...without])
        })

        if (image !== undefined && image !== null) {
          setPhotoContactIds((current) => {
            const next = new Set(current)
            next.add(saved.id)
            return next
          })
        }

        void refreshStoredCount()

        return saved
      }),
    [refreshStoredCount, runExclusive],
  )

  const updateContact = useCallback(
    (contact: Contact) =>
      runExclusive(contact.id, async () => {
        const saved = await updateContactInDb(contact)

        writeVersionRef.current += 1

        setContacts((current) =>
          current.map((item) => (item.id === saved.id ? saved : item)),
        )

        void refreshStoredCount()

        return saved
      }),
    [refreshStoredCount, runExclusive],
  )

  const deleteContact = useCallback(
    (id: string) =>
      runExclusive(id, async () => {
        const removed = await deleteContactFromDb(id)

        writeVersionRef.current += 1

        setContacts((current) => current.filter((item) => item.id !== id))
        setPhotoContactIds((current) => {
          if (!current.has(id)) return current
          const next = new Set(current)
          next.delete(id)
          return next
        })

        void refreshStoredCount()

        return removed
      }),
    [refreshStoredCount, runExclusive],
  )

  /*
   * Photo writes bypass `runExclusive`'s per-contact queue on purpose: replacing
   * a photo does not touch the contact row, so it cannot race a field edit, and
   * queuing it behind one would make the two controls feel coupled. Failures
   * still travel as values so the screen can report them honestly.
   */
  const setContactImage = useCallback(
    async (id: string, blob: Blob | null): Promise<StorageResult<null>> => {
      try {
        await setContactImageInDb(id, blob)
        setPhotoContactIds((current) => {
          const next = new Set(current)
          if (blob === null) next.delete(id)
          else next.add(id)
          return next
        })

        return { ok: true, value: null }
      } catch (cause) {
        return { ok: false, error: describe(cause) }
      }
    },
    [],
  )

  const getSelectedContacts = useCallback(
    (ids: string[]) => getContactsByIds(ids),
    [],
  )

  const getGroupedByCompany = useCallback(
    async () => groupContactsByCompany(await getAllContacts()),
    [],
  )

  // Initial load. `load` sets state only after the IndexedDB read resolves, so
  // this is a subscription-style effect rather than a render-time update.
  const hasLoadedRef = useRef(false)

  useEffect(() => {
    if (hasLoadedRef.current) return

    hasLoadedRef.current = true
    void load()
  }, [load])

  const byId = useMemo(
    () => new Map(contacts.map((contact) => [contact.id, contact])),
    [contacts],
  )

  const toggleFavorite = useCallback(
    (id: string) => {
      const existing = contacts.find((item) => item.id === id)
      if (!existing) {
        return Promise.resolve({
          ok: false,
          error: 'This contact no longer exists.',
        } satisfies StorageResult<Contact>)
      }

      return updateContact({
        ...existing,
        favorite: !(existing.favorite === true),
      })
    },
    [contacts, updateContact],
  )

  const importContacts = useCallback(
    async (
      records: Contact[],
    ): Promise<StorageResult<{ added: number; skipped: number }>> => {
      try {
        const result = await importContactsIntoDb(records)
        writeVersionRef.current += 1
        await load()
        return { ok: true, value: result }
      } catch (cause) {
        return { ok: false, error: describe(cause) }
      }
    },
    [load],
  )

  const getContact = useCallback(
    (id: string | null) => (id === null ? null : (byId.get(id) ?? null)),
    [byId],
  )

  return {
    contacts,
    status,
    error,
    storageAvailable,
    count: contacts.length,
    storedCount,
    photoContactIds,
    getContact,
    addContact,
    updateContact,
    toggleFavorite,
    deleteContact,
    importContacts,
    getContactImage: getContactImageFromDb,
    setContactImage,
    reload: load,
    getSelectedContacts,
    getGroupedByCompany,
  }
}
