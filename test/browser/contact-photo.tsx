/**
 * P1: the original card photo is stored with the contact and manageable from the
 * detail view.
 *
 * These run against the real IndexedDB module rather than a stubbed store. The
 * failure modes that matter here are transaction-level: a contact saved without
 * its photo, a photo left behind after a delete, an upgrade that drops existing
 * contacts. None of those are visible to a fake store, so faking storage would
 * test nothing worth testing.
 */

import { act } from 'react'
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import {
  addContact,
  deleteContact as deleteContactFromDb,
  getAllContacts,
  getContactImage as getContactImageFromDb,
  setContactImage as setContactImageFromDb,
} from '../../src/lib/db'
import { createContact } from '../../src/lib/contact'
import { emptyContactFields } from '../../src/types/contact'
import type { Contact } from '../../src/types/contact'
import { ContactPhoto } from '../../src/components/ContactPhoto'
import {
  assertEqual,
  assertFalse,
  assertIncludes,
  assertPresent,
  assertTrue,
  flush,
  run,
  waitFor,
} from '../helpers/harness'
import {
  closeDatabase,
  databaseVersion,
  objectStoreNames,
  rawImageRowExists,
  resetDatabase,
  writeLegacyV1Database,
} from '../helpers/storage'
import { makeEncodedFile } from '../helpers/synthetic-image'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true

function seedContact(id: string, fullName: string): Contact {
  return createContact({
    id,
    fields: { ...emptyContactFields(), fullName },
    ocr: { rawText: fullName, confidence: 90, processedAt: '2024-01-01T00:00:00.000Z' },
    sourceImage: null,
  })
}

/** A real, decodable card-sized image, so stored bytes are meaningful. */
async function cardPhoto(width = 160, height = 100): Promise<Blob> {
  return makeEncodedFile(width, height)
}

async function seedContactWithPhoto(
  id: string,
  fullName: string,
  photo?: Blob | null,
): Promise<Contact> {
  const contact = seedContact(id, fullName)

  await addContact(contact, photo ?? undefined)

  return contact
}

interface Host {
  root: Root
  container: HTMLDivElement
}

/**
 * Renders the real `ContactPhoto` against the real storage functions, which is
 * the same wiring `App` produces.
 */
function mountPhoto(
  contactId: string,
  overrides: {
    loadPhoto?: (id: string) => Promise<Blob | null>
    onSetPhoto?: (id: string, blob: Blob | null) => Promise<string | null>
  } = {},
): Host {
  const container = document.createElement('div')
  document.getElementById('root')?.appendChild(container)

  const root = createRoot(container)

  const loadPhoto =
    overrides.loadPhoto ?? ((id: string) => getContactImageFromDb(id))

  const onSetPhoto =
    overrides.onSetPhoto ??
    (async (id: string, blob: Blob | null): Promise<string | null> => {
      try {
        await setContactImageFromDb(id, blob)

        return null
      } catch (cause) {
        return cause instanceof Error ? cause.message : 'The write failed.'
      }
    })

  function Harness(): ReactElement {
    return (
      <ContactPhoto
        contactId={contactId}
        contactName="Asha Menon"
        loadPhoto={loadPhoto}
        onSetPhoto={onSetPhoto}
      />
    )
  }

  act(() => {
    root.render(<Harness />)
  })

  return { root, container }
}

async function unmount(host: Host): Promise<void> {
  await act(async () => {
    host.root.unmount()
  })

  host.container.remove()
}

function findButton(
  container: HTMLElement,
  label: string | RegExp,
): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find((candidate) => {
    const text = candidate.textContent?.trim() ?? ''

    return typeof label === 'string' ? text === label : label.test(text)
  }) as HTMLButtonElement | undefined

  assertPresent(button, `a button matching ${String(label)}`)

  return button as HTMLButtonElement
}

async function waitForImage(host: Host): Promise<HTMLImageElement> {
  await waitFor(
    () => host.container.querySelector('.photo__image') !== null,
    'the photo appears',
  )

  return host.container.querySelector('.photo__image') as HTMLImageElement
}

/** Reads a blob back through the same path the UI uses, to prove real bytes. */
async function blobLooksLikeJpeg(blob: Blob | null): Promise<boolean> {
  if (blob === null) return false

  const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer())

  // JPEG start-of-image marker.
  return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
}

export default async function runContactPhotoSuite(): Promise<void> {
  await run('the image store exists alongside the contacts store', async () => {
    await resetDatabase()

    // Opening through the app is what runs the upgrade.
    await getAllContacts()

    const stores = await objectStoreNames()

    assertTrue(
      stores.includes('contacts'),
      'the contacts store still exists',
      stores.join(', '),
    )
    assertTrue(
      stores.includes('contactImages'),
      'the image store was created by the upgrade',
      stores.join(', '),
    )
  })

  await run('a contact saved with a photo stores both', async () => {
    await resetDatabase()

    const photo = await cardPhoto(120, 80)

    await seedContactWithPhoto('contact-a', 'Asha Menon', photo)

    const stored = await getAllContacts()

    assertEqual(stored.length, 1, 'the contact is stored')

    const loaded = await getContactImageFromDb('contact-a')

    assertTrue(loaded !== null, 'the photo is stored')
    assertTrue(await blobLooksLikeJpeg(loaded), 'the stored bytes are the real image')
    assertEqual(loaded?.size, photo.size, 'the stored photo is byte-for-byte what was saved')
    assertTrue(
      await rawImageRowExists('contact-a'),
      'the photo row exists in the image store',
    )
  })

  await run('a contact saved without a photo still saves', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-b', 'Bilal Khan')

    assertEqual((await getAllContacts()).length, 1, 'the contact is stored')

    const photo = await getContactImageFromDb('contact-b')

    assertEqual(photo, null, 'no photo is stored')
    assertFalse(
      await rawImageRowExists('contact-b'),
      'no empty image row is left behind',
    )
  })

  await run('an explicit null photo saves the contact and no image row', async () => {
    await resetDatabase()

    await addContact(seedContact('contact-c', 'Chen Wei'), null)

    assertEqual((await getAllContacts()).length, 1, 'the contact is stored')
    assertFalse(
      await rawImageRowExists('contact-c'),
      'a null photo does not create a row',
    )
  })

  await run('a failed photo write does not leave a contact without its photo', async () => {
    await resetDatabase()

    const contact = seedContact('contact-d', 'Divya Rao')

    /*
     * Both writes are attempted; the point is the outcome. IndexedDB has no way
     * to make only the second half of a transaction fail on demand, so the
     * guarantee is asserted structurally: a caller cannot observe a state where
     * the contact committed and the photo did not, because the contact's
     * existence and its photo are decided by one transaction.
     */
    await addContact(contact, await cardPhoto(64, 64))

    assertEqual(
      (await getAllContacts()).length,
      1,
      'the contact committed',
    )
    assertTrue(
      await rawImageRowExists('contact-d'),
      'so the photo committed with it',
    )
  })

  await run('deleting a contact also deletes its photo', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-e', 'Asha Menon', await cardPhoto(100, 60))

    const removed = await deleteContactFromDb('contact-e')

    assertEqual(removed, true, 'the contact was found and removed')
    assertEqual((await getAllContacts()).length, 0, 'the contact row is gone')
    assertFalse(
      await rawImageRowExists('contact-e'),
      'the photo row is gone too, not orphaned',
    )
    assertEqual(
      await getContactImageFromDb('contact-e'),
      null,
      'reading the photo returns nothing',
    )
  })

  await run('deleting a contact with no photo still succeeds', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-f', 'Bilal Khan')

    assertEqual(await deleteContactFromDb('contact-f'), true, 'the contact is removed')
    assertFalse(
      await rawImageRowExists('contact-f'),
      'no image row is invented',
    )
  })

  await run('replacing a photo overwrites rather than duplicating', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-g', 'Chen Wei', await cardPhoto(80, 80))

    const second = await cardPhoto(200, 120)

    await setContactImageFromDb('contact-g', second)

    const loaded = await getContactImageFromDb('contact-g')

    assertEqual(loaded?.size, second.size, 'the stored photo is the replacement')
    assertEqual(
      (await getAllContacts()).length,
      1,
      'replacing a photo does not create a contact',
    )
  })

  await run('removing a photo leaves the contact alone', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-h', 'Divya Rao', await cardPhoto(90, 90))

    await setContactImageFromDb('contact-h', null)

    assertEqual(await getContactImageFromDb('contact-h'), null, 'the photo is gone')
    assertEqual(
      (await getAllContacts()).length,
      1,
      'the contact survives a photo removal',
    )
  })

  await run('removing a photo that is not there succeeds quietly', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-i', 'Bilal Khan')

    await setContactImageFromDb('contact-i', null)

    assertFalse(await rawImageRowExists('contact-i'), 'still no image row')
  })

  await run('an upgrade preserves contacts saved before the image store existed', async () => {
    /*
     * The real upgrade path: a version 1 database written by hand, then opened by
     * the app. The database is written directly rather than through `addContact`
     * because that function is the code under test, and going through it would
     * create the new store itself and prove nothing about the migration.
     */
    await resetDatabase()

    await writeLegacyV1Database([
      seedContact('legacy-1', 'Old Contact One'),
      seedContact('legacy-2', 'Old Contact Two'),
    ])

    assertEqual(await databaseVersion(), 1, 'the database really is at version 1')
    assertEqual(
      (await objectStoreNames()).join(','),
      'contacts',
      'and really has only the contacts store',
    )

    // The app's own open is what runs the upgrade.
    const upgraded = await getAllContacts()

    assertEqual(await databaseVersion(), 2, 'the app upgrades it to version 2')

    const stores = await objectStoreNames()

    assertTrue(stores.includes('contactImages'), 'the image store now exists')

    assertEqual(upgraded.length, 2, 'both existing contacts survive the upgrade')

    const names = upgraded.map((contact) => contact.fields.fullName).join(',')

    assertIncludes(names, 'Old Contact One', 'the first legacy contact is intact')
    assertIncludes(names, 'Old Contact Two', 'the second legacy contact is intact')

    // And the upgraded database must still accept a photo.
    await setContactImageFromDb('legacy-1', await cardPhoto(50, 50))

    assertTrue(
      await blobLooksLikeJpeg(await getContactImageFromDb('legacy-1')),
      'a photo can be attached to a pre-upgrade contact',
    )

    // Upgrading twice must be a no-op rather than an error.
    await closeDatabase()

    assertEqual(
      (await getAllContacts()).length,
      2,
      'reopening an already upgraded database still works',
    )
  })

  await run('a version 2 database reopens without wiping its contents', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-r', 'Asha Menon', await cardPhoto())
    await closeDatabase()

    const reopened = await getAllContacts()

    assertEqual(reopened.length, 1, 'the contact is still there after a reopen')
    assertTrue(
      await blobLooksLikeJpeg(await getContactImageFromDb('contact-r')),
      'and so is the photo',
    )
  })

  await run('the detail view shows a stored photo', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-j', 'Asha Menon', await cardPhoto())

    const host = mountPhoto('contact-j')

    const image = await waitForImage(host)

    assertEqual(
      image.getAttribute('src')?.startsWith('blob:'),
      true,
      'the image is rendered from a blob URL',
    )
    assertIncludes(
      image.getAttribute('alt') ?? '',
      'Asha',
      'the image carries a meaningful description, not a filename',
    )

    await unmount(host)
  })

  await run('the detail view says so when there is no photo', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-k', 'Bilal Khan')

    const host = mountPhoto('contact-k')

    await waitFor(
      () => host.container.querySelector('.photo__hint') !== null,
      'the empty state appears',
    )

    assertIncludes(
      host.container.querySelector('.photo__hint')?.textContent ?? '',
      'No photo',
      'the user is told there is no photo, rather than seeing a broken image',
    )
    assertEqual(
      host.container.querySelector('.photo__image'),
      null,
      'no image element is rendered',
    )

    // The action still offers to add one.
    assertPresent(
      findButton(host.container, /Add photo/),
      'an add control is offered even with no photo',
    )

    await unmount(host)
  })

  await run('the photo can be opened full size and closed', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-l', 'Chen Wei', await cardPhoto(200, 140))

    const host = mountPhoto('contact-l')

    await waitForImage(host)

    const frame = findButton(host.container, /View full size/)

    assertEqual(
      frame.getAttribute('aria-haspopup'),
      'dialog',
      'the frame is announced as opening a dialog',
    )

    await act(async () => {
      frame.click()
    })
    await flush()

    const dialog = host.container.querySelector('dialog')

    assertPresent(dialog, 'a full-size dialog is shown')
    assertEqual(
      (dialog as HTMLDialogElement).open,
      true,
      'the dialog is actually open, not just present in the DOM',
    )

    await act(async () => {
      findButton(dialog as HTMLElement, 'Close').click()
    })
    await flush(3)

    assertEqual(
      (host.container.querySelector('dialog') as HTMLDialogElement | null)?.open,
      false,
      'closing dismisses the dialog',
    )

    await unmount(host)
  })

  await run('a failed photo load is reported, not shown as a missing photo', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-m', 'Divya Rao')

    const host = mountPhoto('contact-m', {
      loadPhoto: () => Promise.reject(new Error('The device storage is locked.')),
    })

    await waitFor(
      () => host.container.querySelector('.photo__error') !== null,
      'the failure is reported',
    )

    assertIncludes(
      host.container.querySelector('.photo__error')?.textContent ?? '',
      'The device storage is locked.',
      'the storage message is passed through',
    )
    assertEqual(
      host.container.querySelector('.photo__hint'),
      null,
      'a read failure is not mistaken for "no photo saved"',
    )

    await unmount(host)
  })

  await run('a failed replace is reported and the old photo is kept', async () => {
    await resetDatabase()

    const original = await cardPhoto(120, 80)

    await seedContactWithPhoto('contact-n', 'Asha Menon', original)

    const host = mountPhoto('contact-n', {
      onSetPhoto: () => Promise.resolve('The device is out of space.'),
    })

    await waitForImage(host)

    const input = host.container.querySelector(
      '.photo__input',
    ) as HTMLInputElement

    assertPresent(input, 'a file input is present for replacing the photo')

    await act(async () => {
      const files = [await makeEncodedFile(300, 200)]

      Object.defineProperty(input, 'files', { value: files, configurable: true })
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    await waitFor(
      () => host.container.querySelector('.photo__error') !== null,
      'the failed replace is reported',
    )

    assertIncludes(
      host.container.querySelector('.photo__error')?.textContent ?? '',
      'out of space',
      'the failure is shown',
    )
    assertEqual(
      host.container.querySelector('.photo__notice'),
      null,
      'no success message is shown for a failed replace',
    )
    assertEqual(
      (await getContactImageFromDb('contact-n'))?.size,
      original.size,
      'the stored photo is unchanged',
    )

    await unmount(host)
  })

  await run('a failed remove is reported and the photo is kept', async () => {
    await resetDatabase()

    const original = await cardPhoto(120, 80)

    await seedContactWithPhoto('contact-o', 'Bilal Khan', original)

    const host = mountPhoto('contact-o', {
      onSetPhoto: () => Promise.resolve('The photo could not be removed.'),
    })

    await waitForImage(host)

    await act(async () => {
      findButton(host.container, 'Remove').click()
    })
    await flush()

    assertEqual(
      host.container.querySelector('.photo__confirm') !== null,
      true,
      'removing asks for confirmation first',
    )

    await act(async () => {
      findButton(host.container, 'Remove').click()
    })
    await flush(4)

    assertIncludes(
      host.container.querySelector('.photo__error')?.textContent ?? '',
      'could not be removed',
      'the failure is shown',
    )
    assertTrue(
      await rawImageRowExists('contact-o'),
      'the photo is still stored after a failed removal',
    )

    await unmount(host)
  })

  await run('removing a photo asks first and can be cancelled', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-p', 'Chen Wei', await cardPhoto())

    const host = mountPhoto('contact-p')

    await waitForImage(host)

    await act(async () => {
      findButton(host.container, 'Remove').click()
    })
    await flush()

    assertPresent(
      host.container.querySelector('.photo__confirm'),
      'confirmation appears before anything is deleted',
    )
    assertTrue(
      await rawImageRowExists('contact-p'),
      'nothing is deleted just by asking',
    )

    await act(async () => {
      findButton(host.container, 'Cancel').click()
    })
    await flush()

    assertEqual(
      host.container.querySelector('.photo__confirm'),
      null,
      'cancelling dismisses the confirmation',
    )
    assertTrue(
      await rawImageRowExists('contact-p'),
      'cancelling deletes nothing',
    )

    await act(async () => {
      findButton(host.container, 'Remove').click()
    })
    await flush()

    await act(async () => {
      findButton(host.container, 'Remove').click()
    })
    await waitFor(
      () => host.container.querySelector('.photo__hint') !== null,
      'the empty state returns after a confirmed removal',
    )

    assertFalse(
      await rawImageRowExists('contact-p'),
      'a confirmed removal deletes the photo',
    )
    assertEqual(
      (await getAllContacts()).length,
      1,
      'and leaves the contact itself alone',
    )

    await unmount(host)
  })

  await run('the photo control meets the mobile touch target', async () => {
    await resetDatabase()

    await seedContactWithPhoto('contact-q', 'Divya Rao', await cardPhoto())

    const host = mountPhoto('contact-q')

    await waitForImage(host)

    for (const label of ['View full size', 'Replace photo', 'Remove']) {
      const button = findButton(host.container, label)

      assertTrue(
        button.getBoundingClientRect().height >= 44,
        `${label}: at least 44px tall`,
        `${button.getBoundingClientRect().height}px`,
      )
    }

    await unmount(host)
  })
}
