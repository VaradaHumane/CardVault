/**
 * Browser test entry point.
 *
 * Every suite runs in this one page and a single results POST is sent at the end.
 * Chrome is launched once and the page reports once, so adding a suite costs a
 * file rather than another browser start-up.
 *
 * Suites are ordered so that the ones which need a clean database run first:
 * `resetDatabase` deletes the whole store, so a suite that seeds contacts must
 * not run before another suite has asserted on an empty vault.
 */

import { publish } from '../helpers/harness'
import runCardParsingSuite from './card-parsing'
import runContactPhotoSuite from './contact-photo'
import runDeleteContactSuite from './delete-contact'
import runImagePrepareSuite from './image-prepare'

/** Each suite resets anything global it needs before it starts. */
interface Suite {
  name: string
  run: () => Promise<void>
}

const suites: Suite[] = [
  // Image preparation and card parsing are pure and order independent.
  { name: 'image preparation', run: runImagePrepareSuite },
  { name: 'card parsing and QR', run: runCardParsingSuite },
  // Uses IndexedDB and resets the database, so it runs after the pure suites.
  { name: 'contact deletion', run: runDeleteContactSuite },
  // Uses IndexedDB and resets the database, so it runs last.
  { name: 'contact photo', run: runContactPhotoSuite },
]

async function main(): Promise<void> {
  for (const suite of suites) {
    try {
      await suite.run()
    } catch (error) {
      // A suite that throws outside a `run` block would otherwise abort the page
      // and report nothing at all, which reads as "no tests ran".
      console.error(`suite "${suite.name}" threw:`, error)
    }
  }

  publish()
}

void main()