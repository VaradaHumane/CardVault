/**
 * A very small assertion harness.
 *
 * The repository has no test framework and adding one is out of scope, so this
 * collects results and posts them back to the runner as JSON.
 *
 * Assertions are gathered per test rather than pushed straight to the top
 * level, so one line of output is one behaviour under test. Recording
 * assertions directly would lose the name of every test that passed, leaving a
 * report nobody can read.
 */

export interface TestResult {
  name: string
  passed: boolean
  detail: string
}

const results: TestResult[] = []

/** Failures recorded by the test currently running. */
let failures: string[] = []

function assert(condition: boolean, name: string, detail: string): void {
  if (condition) return

  failures.push(detail === '' ? name : `${name} (${detail})`)
}

export function assertEqual(
  actual: unknown,
  expected: unknown,
  name: string,
): void {
  assert(
    Object.is(actual, expected),
    name,
    `expected ${String(expected)}, got ${String(actual)}`,
  )
}

export function assertTrue(condition: boolean, name: string, detail = ''): void {
  assert(condition, name, detail)
}

export function assertFalse(condition: boolean, name: string, detail = ''): void {
  assert(!condition, name, detail === '' ? 'expected false' : detail)
}

/** Passes when the value is neither `null` nor `undefined`. */
export function assertPresent<T>(value: T, name: string): void {
  assert(value !== null && value !== undefined, name, 'expected a value')
}

/** Structural equality, good enough for the plain objects and arrays used here. */
export function assertDeepEqual(
  actual: unknown,
  expected: unknown,
  name: string,
): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    name,
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  )
}

export function assertIncludes(
  haystack: string,
  needle: string,
  name: string,
): void {
  assert(
    haystack.includes(needle),
    name,
    `expected to find ${JSON.stringify(needle)} in ${JSON.stringify(haystack)}`,
  )
}

export function assertAtLeast(
  actual: number,
  minimum: number,
  name: string,
): void {
  assert(actual >= minimum, name, `expected at least ${minimum}, got ${actual}`)
}

/** Lets pending promise callbacks and a re-render settle before asserting. */
export async function flush(times = 1): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/**
 * Polls until `condition` holds.
 *
 * Storage writes and React renders both settle across several microtasks and
 * sometimes a task, so a single `flush` is not enough to observe the result of
 * an async action. Polling is bounded so a real failure reports instead of
 * hanging the suite until the runner's timeout.
 */
export async function waitFor(
  condition: () => boolean | Promise<boolean>,
  name: string,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    if (await condition()) return

    await new Promise((resolve) => setTimeout(resolve, 20))
  }

  failures.push(`${name} (timed out after ${timeoutMs}ms)`)
}

export async function run(
  name: string,
  body: () => Promise<void> | void,
): Promise<void> {
  failures = []

  try {
    await body()
  } catch (error) {
    failures.push(`threw: ${error instanceof Error ? error.message : String(error)}`)
  }

  results.push({
    name,
    passed: failures.length === 0,
    detail: failures.join('; '),
  })
}

export function report() {
  const failed = results.filter((result) => !result.passed).length

  return { total: results.length, failed, results }
}

export function publish(): void {
  const summary = report()
  const output = document.getElementById('out')

  if (output !== null) {
    output.textContent = JSON.stringify(summary, null, 2)
  }

  document.title = summary.failed === 0 ? 'PASS' : `FAIL:${summary.failed}`

  /*
   * The runner passes a callback URL in the query string and waits for the
   * results rather than scraping the DOM.
   *
   * Chrome's --dump-dom cannot be used here: it fires when the virtual time
   * budget is spent, and virtual time races ahead of real asynchronous work
   * such as encoding a canvas or fetching a module, so the page is dumped before
   * the tests have finished.
   *
   * `text/plain` keeps this a simple cross-origin request, so no preflight is
   * needed and the results server stays a few lines long.
   */
  const callback = new URLSearchParams(location.search).get('results')

  if (callback === null) return

  void fetch(callback, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(summary),
  }).catch(() => undefined)
}