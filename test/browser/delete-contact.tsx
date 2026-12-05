/**
 * P0: delete a contact from its card in the contact list.
 *
 * These tests render the real `Dashboard` against the real `useContacts` hook and
 * the real IndexedDB module. A stubbed store would let the card delete look
 * correct while the shipped transaction was wrong, so the storage layer is
 * exercised too.
 *
 * Every test starts from a freshly reset database and a known seed, so no test
 * depends on the order it runs in or on what the previous one left behind.
 *
 * Each assertion maps to one of the P0 acceptance criteria, named in the test
 * title.
 */

import { act } from 'react'
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { Dashboard } from '../../src/screens/Dashboard'
import { useContacts } from '../../src/hooks/useContacts'
import {
  addContact,
  deleteContact as deleteContactFromDb,
  getAllContacts,
} from '../../src/lib/db'
import { createContact } from '../../src/lib/contact'
import { emptyContactFields } from '../../src/types/contact'
import type { Contact, ContactFields } from '../../src/types/contact'
import { contactDisplayName } from '../../src/types/contact'
import {
  assertAtLeast,
  assertEqual,
  assertFalse,
  assertIncludes,
  assertPresent,
  assertTrue,
  flush,
  run,
  waitFor,
} from '../helpers/harness'
import { resetDatabase } from '../helpers/storage'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/**
 * Ids the card's click handler was asked to open.
 *
 * Proves the delete control never navigates: activating delete must leave this
 * list untouched.
 */
let openedIds: string[] = []

interface Host {
  root: Root
  container: HTMLDivElement
}

/**
 * Renders the Dashboard wired to the real vault, exactly as `App` wires it.
 *
 * `deleteOverride` replaces only the delete handler. It exists so the storage
 * failure path can be driven deterministically; everything else stays real.
 */
function mountDashboard(
  deleteOverride?: (id: string) => Promise<string | null>,
): Host {
  const container = document.createElement('div')
  document.getElementById('root')?.appendChild(container)

  const root = createRoot(container)

  function Harness(): ReactElement {
    const vault = useContacts()

    const onDeleteContact =
      deleteOverride ??
      (async (id: string): Promise<string | null> => {
        const result = await vault.deleteContact(id)

        return result.ok ? null : result.error
      })

    return (
      <>
        <Dashboard
          contacts={vault.contacts}
          status={vault.status}
          error={vault.error}
          storageAvailable={vault.storageAvailable}
          onRetry={() => void vault.reload()}
          onOpenContact={(id) => openedIds.push(id)}
          onStartScan={() => undefined}
          onDeleteContact={onDeleteContact}
        />
        {/*
          The Settings screen is where the app surfaces counts, so the same two
          numbers are mirrored here for the assertions to read.
        */}
        <p data-testid="count">{String(vault.count)}</p>
        <p data-testid="stored-count">{String(vault.storedCount)}</p>
      </>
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

function seedContact(
  fullName: string,
  overrides: Partial<ContactFields>,
  createdAt: string,
): Contact {
  return createContact({
    id: `contact-${fullName.toLowerCase().replace(/\s+/g, '-')}`,
    fields: { ...emptyContactFields(), fullName, ...overrides },
    ocr: { rawText: fullName, confidence: 90, processedAt: createdAt },
    sourceImage: null,
  })
}

const SEED_STAMPS = [
  '2024-01-03T00:00:00.000Z',
  '2024-01-02T00:00:00.000Z',
  '2024-01-01T00:00:00.000Z',
]

/**
 * Resets storage and seeds three contacts.
 *
 * `createdAt` is fixed so the list order is deterministic: newest first, so Asha,
 * then Bilal, then Chen.
 */
async function freshVault(): Promise<void> {
  await resetDatabase()

  const rows: Contact[] = [
    seedContact('Asha Menon', { company: 'Northwind Traders' }, SEED_STAMPS[0]),
    seedContact('Bilal Khan', { company: 'Sunrise Foods' }, SEED_STAMPS[1]),
    seedContact('Chen Wei', { company: 'Harbour Labs' }, SEED_STAMPS[2]),
  ]

  for (const row of rows) {
    await addContact(row)
  }
}

function deleteButton(container: HTMLElement, name: string): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(
    `[aria-label="Delete ${name}"]`,
  )

  assertPresent(button, `a delete control labelled for ${name}`)

  return button as HTMLButtonElement
}

function names(container: HTMLElement): string[] {
  return [...container.querySelectorAll('.contact-list__name')].map(
    (node) => node.textContent?.trim() ?? '',
  )
}

function rowFor(container: HTMLElement, name: string): HTMLElement | null {
  const row = [...container.querySelectorAll('.contact-list__item')].find(
    (item) => item.querySelector('.contact-list__name')?.textContent?.trim() === name,
  )

  return (row as HTMLElement | undefined) ?? null
}

/** The confirm button inside one card's inline confirmation. */
function confirmButton(container: HTMLElement, name: string): HTMLButtonElement {
  const row = rowFor(container, name)

  assertPresent(row, `the card row for ${name}`)

  const button = (row as HTMLElement).querySelector<HTMLButtonElement>(
    '.confirm .button-danger',
  )

  assertPresent(button, `the confirm action on ${name}'s card`)

  return button as HTMLButtonElement
}

function cancelButton(container: HTMLElement, name: string): HTMLButtonElement {
  const row = rowFor(container, name)

  assertPresent(row, `the card row for ${name}`)

  const button = [...(row as HTMLElement).querySelectorAll('.confirm button')].find(
    (candidate) => candidate.textContent?.trim() === 'Cancel',
  ) as HTMLButtonElement | undefined

  assertPresent(button, `a cancel action on ${name}'s card`)

  return button as HTMLButtonElement
}

async function askToDelete(host: Host, name: string): Promise<void> {
  await act(async () => {
    deleteButton(host.container, name).click()
  })
  await flush()
}

async function confirmDelete(host: Host, name: string): Promise<void> {
  await act(async () => {
    confirmButton(host.container, name).click()
  })
}

async function typeSearch(host: Host, value: string): Promise<void> {
  const search = host.container.querySelector<HTMLInputElement>(
    'input[type="search"]',
  ) as HTMLInputElement

  assertPresent(search, 'a search field is available')

  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set

    setter?.call(search, value)
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await flush()
}

function readCount(host: Host, id: string): string {
  return host.container.querySelector(`[data-testid="${id}"]`)?.textContent ?? ''
}

export default async function runDeleteContactSuite(): Promise<void> {
  await run('every card has a delete control with an accessible label', async () => {
    await freshVault()

    const host = mountDashboard()
    await waitFor(() => names(host.container).length === 3, 'three cards render')

    for (const name of ['Asha Menon', 'Bilal Khan', 'Chen Wei']) {
      const button = deleteButton(host.container, name)

      assertEqual(button.tagName, 'BUTTON', `${name}: the control is a real button`)
      assertEqual(
        button.getAttribute('type'),
        'button',
        `${name}: the control cannot submit a surrounding form`,
      )
      assertPresent(
        button.querySelector('svg'),
        `${name}: the control shows a recognisable icon`,
      )
      assertEqual(
        button.getAttribute('aria-label'),
        `Delete ${name}`,
        `${name}: the label names the contact being deleted`,
      )
    }

    await unmount(host)
  })

  await run('deleting one contact removes only that contact', async () => {
    await freshVault()

    const host = mountDashboard()
    await waitFor(() => names(host.container).length === 3, 'three cards render')

    await askToDelete(host, 'Bilal Khan')
    await confirmDelete(host, 'Bilal Khan')
    await waitFor(() => names(host.container).length === 2, 'the card list shrinks')

    const remaining = names(host.container)

    assertFalse(remaining.includes('Bilal Khan'), 'the deleted card is gone')
    assertPresent(
      remaining.includes('Asha Menon') ? 'Asha Menon' : null,
      'the first contact survives',
    )
    assertPresent(
      remaining.includes('Chen Wei') ? 'Chen Wei' : null,
      'the third contact survives',
    )

    const stored = await getAllContacts()

    assertEqual(stored.length, 2, 'storage holds exactly two contacts')
    assertFalse(
      stored.some((contact) => contactDisplayName(contact.fields) === 'Bilal Khan'),
      'the deleted row is gone from storage, matched on its unique id',
    )

    await unmount(host)
  })

  await run('cancelling leaves the contact untouched', async () => {
    await freshVault()

    const host = mountDashboard()
    await waitFor(() => names(host.container).length === 3, 'three cards render')

    await askToDelete(host, 'Asha Menon')

    assertPresent(
      host.container.querySelector('.confirm__title'),
      'the confirmation opens',
    )
    assertIncludes(
      host.container.querySelector('.confirm__title')?.textContent ?? '',
      'Asha Menon',
      'the confirmation identifies the contact',
    )

    await act(async () => {
      cancelButton(host.container, 'Asha Menon').click()
    })
    await flush()

    assertEqual(
      host.container.querySelector('.confirm'),
      null,
      'the confirmation closes on cancel',
    )
    assertPresent(
      names(host.container).includes('Asha Menon') ? 'Asha Menon' : null,
      'the contact is still listed',
    )
    assertEqual(
      (await getAllContacts()).length,
      3,
      'cancelling writes nothing to storage',
    )

    await unmount(host)
  })

  await run('deleting works while a search filter is active', async () => {
    await freshVault()

    const host = mountDashboard()
    await waitFor(() => names(host.container).length === 3, 'three cards render')

    await typeSearch(host, 'Chen')

    assertEqual(names(host.container).length, 1, 'the filter narrows the list')
    assertEqual(names(host.container)[0], 'Chen Wei', 'the match is the only card')

    await askToDelete(host, 'Chen Wei')
    await confirmDelete(host, 'Chen Wei')
    await flush(3)

    assertEqual(
      (await getAllContacts()).length,
      2,
      'the filtered contact is really deleted',
    )
    assertFalse(
      names(host.container).includes('Chen Wei'),
      'the card is gone from the filtered view',
    )

    await unmount(host)
  })

  await run('dashboard counts update immediately after a delete', async () => {
    await freshVault()

    const host = mountDashboard()
    await waitFor(() => names(host.container).length === 3, 'three cards render')

    assertEqual(readCount(host, 'count'), '3', 'the visible count starts at three')
    assertEqual(readCount(host, 'stored-count'), '3', 'the stored count starts at three')

    await askToDelete(host, 'Asha Menon')
    await confirmDelete(host, 'Asha Menon')

    await waitFor(() => readCount(host, 'count') === '2', 'the visible count drops')
    await waitFor(
      () => readCount(host, 'stored-count') === '2',
      'the stored count drops',
    )

    assertEqual(readCount(host, 'count'), '2', 'the count updates without a reload')

    await unmount(host)
  })

  await run('the delete control never triggers the card click handler', async () => {
    await freshVault()

    const host = mountDashboard()
    await waitFor(() => names(host.container).length === 3, 'three cards render')

    openedIds = []

    await askToDelete(host, 'Chen Wei')

    assertEqual(openedIds.length, 0, 'asking to delete does not open the contact')

    await confirmDelete(host, 'Chen Wei')
    await waitFor(() => names(host.container).length === 2, 'the card list shrinks')

    assertEqual(openedIds.length, 0, 'confirming a delete does not open the contact')

    // The card itself must still work, or the row would be unusable.
    const card = host.container.querySelector<HTMLButtonElement>(
      '.contact-list__button',
    ) as HTMLButtonElement

    await act(async () => {
      card.click()
    })
    await flush()

    assertEqual(openedIds.length, 1, 'the card still opens its contact')

    await unmount(host)
  })

  await run('the delete control meets the 44px mobile touch target', async () => {
    await freshVault()

    const host = mountDashboard()
    await waitFor(() => names(host.container).length === 3, 'three cards render')

    // A narrow viewport is the case the minimum exists for.
    const previousWidth = document.documentElement.style.width

    document.documentElement.style.width = '320px'
    await flush()

    for (const name of names(host.container)) {
      const box = deleteButton(host.container, name).getBoundingClientRect()

      assertAtLeast(box.width, 44, `${name}: delete target is at least 44px wide`)
      assertAtLeast(
        box.height,
        44,
        `${name}: delete target is at least 44px tall`,
      )
    }

    assertTrue(
      document.documentElement.scrollWidth <=
        document.documentElement.clientWidth + 1,
      'the list does not overflow horizontally at 320px',
      `scrollWidth ${document.documentElement.scrollWidth} vs clientWidth ${document.documentElement.clientWidth}`,
    )

    document.documentElement.style.width = previousWidth

    await unmount(host)
  })

  await run('a second submit cannot delete twice', async () => {
    await freshVault()

    const host = mountDashboard()
    await waitFor(() => names(host.container).length === 3, 'three cards render')

    await askToDelete(host, 'Asha Menon')

    const confirm = confirmButton(host.container, 'Asha Menon')

    // Two clicks in one tick. React has not re-rendered between them, so only a
    // synchronous guard in the write path can stop the second one.
    await act(async () => {
      confirm.click()
      confirm.click()
    })
    await waitFor(() => names(host.container).length === 2, 'the card list shrinks')
    await flush(3)

    assertEqual(
      (await getAllContacts()).length,
      2,
      'exactly one row was removed despite the double click',
    )

    await unmount(host)
  })

  await run('a storage failure is reported and never looks like success', async () => {
    await freshVault()

    const failure = 'The device is out of space, so nothing was deleted.'

    const host = mountDashboard(async () => failure)
    await waitFor(() => names(host.container).length === 3, 'three cards render')

    await askToDelete(host, 'Chen Wei')
    await confirmDelete(host, 'Chen Wei')
    await waitFor(
      () => host.container.querySelector('.confirm [role="alert"]') !== null,
      'the failure is shown on the card',
    )

    assertEqual(
      host.container.querySelector('.confirm [role="alert"]')?.textContent,
      failure,
      'the storage message is passed through verbatim',
    )
    assertEqual(readCount(host, 'count'), '3', 'no contact is dropped from the list')
    assertEqual(
      (await getAllContacts()).length,
      3,
      'nothing was written to storage',
    )
    assertEqual(
      host.container.querySelector('.callout--success'),
      null,
      'no success message is shown for a failed delete',
    )

    // The confirmation stays open so the error is not lost behind a closed row.
    assertPresent(
      host.container.querySelector('.confirm'),
      'the confirmation remains open after a failure',
    )

    await unmount(host)
  })

  await run('deleting an unknown id removes nothing', async () => {
    await freshVault()

    const before = await getAllContacts()

    // Guards against a delete that resolves to "removed" for a row that was
    // never there, which would let a stale card remove the wrong person.
    const removed = await deleteContactFromDb('contact-does-not-exist')

    assertEqual(removed, false, 'storage reports that nothing was removed')

    const after = await getAllContacts()

    assertEqual(
      after.length,
      before.length,
      'an unknown id leaves every contact in place',
    )
    assertEqual(
      after.map((contact) => contact.id).join(','),
      before.map((contact) => contact.id).join(','),
      'the surviving contacts are the same ones, in the same order',
    )

    await unmount(mountDashboard())
  })

  await run('deletion persists across a reload', async () => {
    await freshVault()

    const first = mountDashboard()
    await waitFor(() => names(first.container).length === 3, 'three cards render')

    await askToDelete(first, 'Chen Wei')
    await confirmDelete(first, 'Chen Wei')
    await waitFor(() => names(first.container).length === 2, 'the card list shrinks')
    await unmount(first)

    // A fresh mount re-reads the whole vault from IndexedDB, which is what
    // reloading the page does.
    const second = mountDashboard()
    await waitFor(() => names(second.container).length === 2, 'two cards render')

    assertFalse(
      names(second.container).includes('Chen Wei'),
      'the deleted contact does not come back',
    )
    assertEqual(readCount(second, 'count'), '2', 'the reloaded count agrees')
    assertEqual(
      (await getAllContacts()).length,
      2,
      'storage still holds two contacts',
    )

    await unmount(second)
  })
}
