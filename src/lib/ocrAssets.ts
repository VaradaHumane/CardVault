import { withBase } from './paths'

/**
 * Reports and prepares the self-hosted OCR engine for offline use.
 *
 * The engine, its WASM core and the language model are too large to precache at
 * install time, so they are fetched the first time somebody scans a card. That
 * works, but it means a first scan with no connection fails.
 *
 * This module exposes the state of those files so the Settings screen can say
 * honestly whether offline OCR is ready, and can offer a way to make it ready
 * deliberately. It never inspects the Cache API for contacts or exports.
 */

const OCR_BASE = withBase('ocr')

/** Must stay in step with the copy step documented in the README. */
export const OCR_WORKER_URL = `${OCR_BASE}/tesseract-worker.min.js`

export const OCR_LANGUAGE_URL = `${OCR_BASE}/eng.traineddata.gz`
export const OCR_HINDI_URL = `${OCR_BASE}/hin.traineddata.gz`

export type OcrLanguageOption = 'eng' | 'eng+hin'

const LANGUAGE_STORAGE_KEY = 'cardvault-ocr-lang'

export function getSavedOcrLanguage(): OcrLanguageOption {
  try {
    const raw = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    return raw === 'eng+hin' ? 'eng+hin' : 'eng'
  } catch {
    return 'eng'
  }
}

export function saveOcrLanguage(lang: OcrLanguageOption): void {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang)
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

/**
 * All three core builds are shipped because Tesseract feature-detects WASM
 * SIMD support at runtime and will only ever load one of them.
 */
export const OCR_CORE_URLS = [
  `${OCR_BASE}/tesseract-core-relaxedsimd-lstm.wasm.js`,
  `${OCR_BASE}/tesseract-core-simd-lstm.wasm.js`,
  `${OCR_BASE}/tesseract-core-lstm.wasm.js`,
]

export const OCR_ASSET_URLS = [OCR_WORKER_URL, OCR_LANGUAGE_URL, ...OCR_CORE_URLS]

/** Must match the `cacheName` of the OCR runtime rule in vite.config.ts. */
const OCR_CACHE_NAME = 'cardvault-ocr'

export type OcrAssetState = 'ready' | 'partial' | 'missing' | 'unsupported'

export interface OcrAssetStatus {
  state: OcrAssetState
  /** How many of the expected files are already stored locally. */
  cached: number
  total: number
  /** Whether the optional Hindi language pack is cached locally. */
  hindiCached: boolean
}

/**
 * True when this browser exposes a service worker, which is what makes the
 * cache persistent. Without one the files can still be fetched, but only for
 * the life of the page.
 */
export function supportsOfflineCache(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator
}

async function readCachedUrls(): Promise<Set<string>> {
  if (!supportsOfflineCache() || typeof caches === 'undefined') return new Set()

  try {
    const cache = await caches.open(OCR_CACHE_NAME)
    const keys = await cache.keys()

    return new Set(keys.map((request) => new URL(request.url).pathname))
  } catch {
    // A blocked or unavailable Cache API just means "not cached".
    return new Set()
  }
}

/** Reports which OCR files are already stored on the device. */
export async function getOcrAssetStatus(): Promise<OcrAssetStatus> {
  const cached = await readCachedUrls()
  const total = OCR_ASSET_URLS.length

  // Only the core this browser will actually load is required; the other two
  // exist for devices with different WASM support.
  const present = OCR_ASSET_URLS.filter((url) => cached.has(url)).length
  const ready = cached.has(OCR_WORKER_URL) &&
    cached.has(OCR_LANGUAGE_URL) &&
    OCR_CORE_URLS.some((url) => cached.has(url))

  const state: OcrAssetState = !supportsOfflineCache()
    ? 'unsupported'
    : ready
      ? 'ready'
      : present > 0
        ? 'partial'
        : 'missing'

  return { state, cached: present, total, hindiCached: cached.has(OCR_HINDI_URL) }
}

/**
 * Downloads the OCR files so a later scan works with no connection.
 *
 * The response is only read to completion and discarded: the point is the
 * service-worker cache, and holding ~15 MB in memory would risk the tab being
 * killed on a phone. Failures are reported per file so one unavailable core
 * does not look like a total failure.
 */
export async function prepareOcrAssets(
  onProgress?: (done: number, total: number) => void,
  options: { includeHindi?: boolean } = {},
): Promise<OcrAssetStatus> {
  const urls = options.includeHindi
    ? [...OCR_ASSET_URLS, OCR_HINDI_URL]
    : OCR_ASSET_URLS
  const total = urls.length
  let completed = 0
  const needsManualCache =
    supportsOfflineCache() &&
    typeof caches !== 'undefined' &&
    navigator.serviceWorker.controller === null
  const cache = needsManualCache ? await caches.open(OCR_CACHE_NAME) : null

  const results = await Promise.allSettled(
    urls.map(async (url) => {
      const response = await fetch(url, { cache: 'reload' })

      if (!response.ok) throw new Error(`Could not download ${url}`)

      if (cache !== null && response.status === 200) {
        // On the very first load (`clientsClaim: false`), the newly activated
        // service worker does not control this page yet, so fetches bypass its
        // runtime caching rule. Write directly to the same Workbox cache so
        // "Prepare for offline use" works without requiring a manual reload.
        const absoluteUrl = new URL(url, window.location.href).href
        await cache.put(absoluteUrl, response)
      } else {
        // Draining the body is what lets the service worker store the response.
        await response.arrayBuffer()
      }

      completed += 1
      onProgress?.(completed, total)

      return url
    }),
  )

  const failed = results.filter((result) => result.status === 'rejected')

  if (failed.length === total) {
    /*
     * Previously the rejections were discarded, so tapping this button with no
     * connection reset the label to "Not stored yet" and reported nothing. A
     * total failure has to be an error, not a status.
     */
    const offline =
      typeof navigator !== 'undefined' && navigator.onLine === false

    throw new Error(
      offline
        ? 'You appear to be offline. Reconnect and try again.'
        : 'None of the recognition files could be downloaded. Check your connection and try again.',
    )
  }

  return getOcrAssetStatus()
}

/** Approximate download size, used to warn before a large one-off download. */
export const OCR_PREPARE_SIZE_LABEL = 'About 15 MB'