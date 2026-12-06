/**
 * Local OCR wrapper around Tesseract.js.
 *
 * Everything runs in a Web Worker inside the browser: the image is decoded and
 * recognised on the device, and no image or recognised text is sent anywhere.
 *
 * The worker script, WASM core and English language model are all served from
 * this origin rather than a CDN, which is what makes OCR work offline. They are
 * copied into `public/ocr/` by hand and cached by the service worker on first
 * use, so see `scripts/` and the PWA notes in the README before upgrading
 * Tesseract.js: the local copies must be refreshed in step with the dependency.
 */

import { withBase } from './paths'
import {
  createEnhancedOcrCanvas,
  detectCardPolarity,
  type OcrEnhanceMode,
} from './image'
import type { OcrLanguageOption } from './ocrAssets'

/**
 * Where the self-hosted engine lives, relative to the deployment base.
 *
 * Tesseract appends the feature-detected filename to `corePath`, so this must
 * be a directory. With `OEM.LSTM_ONLY` it picks between three builds:
 * `tesseract-core-relaxedsimd-lstm.wasm.js`, `tesseract-core-simd-lstm.wasm.js`
 * and `tesseract-core-lstm.wasm.js`, depending on the browser's WASM support.
 * All three are shipped so no device is left without an offline engine.
 */
import * as Tesseract from 'tesseract.js'

const OCR_ASSET_BASE = withBase('ocr')

const OCR_WORKER_PATH = `${OCR_ASSET_BASE}/tesseract-worker.min.js`

const OCR_CORE_PATH = OCR_ASSET_BASE

/** Tesseract appends `/<lang>.traineddata.gz`, matching `public/ocr`. */
const OCR_LANG_PATH = OCR_ASSET_BASE

export type OcrStage =
  | 'preparing'
  | 'engine'
  | 'language'
  | 'recognizing'

export interface OcrProgress {
  stage: OcrStage
  /** Overall completion from 0 to 1, already weighted across phases. */
  progress: number
  label: string
}

export interface OcrLineInfo {
  text: string
  confidence: number
  x0: number
  y0: number
  x1: number
  y1: number
  height: number
  blockIndex: number
}

export interface OcrOutput {
  text: string
  /** Tesseract confidence, 0-100. Null when the engine did not report one. */
  confidence: number | null
  /** Whether inverted polarity was used for a dark card. */
  inverted?: boolean
  /** Line geometry from Tesseract blocks, used for font-size/layout parsing. */
  lines?: OcrLineInfo[]
}

export const OCR_LANGUAGE = 'eng'

/**
 * Business cards are sparse blocks of text in no fixed reading order, and the
 * parser is content-driven rather than order-driven, so auto page segmentation
 * is the safest default. Plain `SINGLE_BLOCK` was tried and merges columns onto
 * shared lines, which corrupts email and phone detection.
 */
const OCR_PAGE_SEGMENTATION = Tesseract.PSM.AUTO

/** Card photos are usually well above 300 DPI once downscaled to OCR size. */
const OCR_USER_DEFINED_DPI = '300'

/** Keeps the gaps between columns, which helps the parser see column breaks. */
const OCR_PRESERVE_SPACES = '1'

const ENGINE_PROGRESS_END = 0.35
const LANGUAGE_PROGRESS_END = 0.6

interface StatusDescriptor {
  stage: OcrStage
  label: string
  start: number
  end: number
}

function describeStatus(status: string): StatusDescriptor {
  const normalized = status.toLowerCase()

  if (normalized.includes('recognizing')) {
    return {
      stage: 'recognizing',
      label: 'Reading text from the card',
      start: LANGUAGE_PROGRESS_END,
      end: 1,
    }
  }

  if (normalized.includes('language')) {
    return {
      stage: 'language',
      label: 'Loading the English language model',
      start: ENGINE_PROGRESS_END,
      end: LANGUAGE_PROGRESS_END,
    }
  }

  return {
    stage: 'engine',
    label: 'Starting the text recognition engine',
    start: 0,
    end: ENGINE_PROGRESS_END,
  }
}

let workerPromise: Promise<Tesseract.Worker> | null = null
let workerLanguage: OcrLanguageOption = 'eng'

/**
 * The worker is created once and reused. Its logger is fixed at creation time,
 * so progress is routed through this mutable bridge instead.
 */
let activeLogger: ((progress: OcrProgress) => void) | null = null

async function createOcrWorker(language: OcrLanguageOption): Promise<Tesseract.Worker> {
  const worker = await Tesseract.createWorker(
    language,
    Tesseract.OEM.LSTM_ONLY,
    {
      // Self-hosted so a cached app can recognise text with no network at all.
      workerPath: OCR_WORKER_PATH,
      corePath: OCR_CORE_PATH,
      langPath: OCR_LANG_PATH,
      // Worker script is same-origin; skipping the blob wrapper lets the
      // service worker intercept it directly and avoids leaking a blob URL.
      workerBlobURL: false,
      logger: (message: Tesseract.LoggerMessage) => {
        if (activeLogger === null) return

        const descriptor = describeStatus(message.status)
        const span = descriptor.end - descriptor.start
        const ratio = Math.min(1, Math.max(0, message.progress))

        activeLogger({
          stage: descriptor.stage,
          progress: descriptor.start + span * ratio,
          label: descriptor.label,
        })
      },
    },
  )

  await worker.setParameters({
    tessedit_pageseg_mode: OCR_PAGE_SEGMENTATION,
    user_defined_dpi: OCR_USER_DEFINED_DPI,
    preserve_interword_spaces: OCR_PRESERVE_SPACES,
  })

  return worker
}

async function getWorker(language: OcrLanguageOption = 'eng'): Promise<Tesseract.Worker> {
  if (workerPromise !== null && workerLanguage !== language) {
    await shutdownOcr()
  }

  if (workerPromise === null) {
    workerLanguage = language
    workerPromise = createOcrWorker(language).catch((error: unknown) => {
      // Let the next attempt retry from scratch.
      workerPromise = null
      throw error
    })
  }

  return workerPromise
}

/** Releases the worker. Mainly useful for tests and for freeing memory. */
export async function shutdownOcr(): Promise<void> {
  const pending = workerPromise

  workerPromise = null
  activeLogger = null

  if (pending === null) return

  try {
    const worker = await pending
    await worker.terminate()
  } catch {
    // Nothing to clean up if the worker never finished starting.
  }
}

/**
 * Turns engine failures into something a person can act on. The original error
 * is kept on `cause` for debugging but is never shown as-is.
 */
function describeOcrFailure(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  const lower = message.toLowerCase()

  if (
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('load timeout')
  ) {
    return new Error(
      'The text recognition engine is not on this device yet. Open Settings and use "Prepare for offline use" while online, then try again.',
      { cause: error },
    )
  }

  if (lower.includes('out of memory') || lower.includes('abort')) {
    return new Error(
      'This image was too large to process. Try a smaller photo, or close other tabs and retry.',
      { cause: error },
    )
  }

  if (lower.includes('tesseractcore') || lower.includes('wasm')) {
    return new Error(
      'This browser could not start the text recognition engine.',
      { cause: error },
    )
  }

  return new Error(
    'The card could not be read. Please try another photo.',
    { cause: error },
  )
}

export async function runOcr(
  image: HTMLCanvasElement,
  onProgress: (progress: OcrProgress) => void,
): Promise<OcrOutput> {
  return runSmartOcr(image, { enhanceMode: 'standard', language: 'eng' }, onProgress)
}

function extractLinesFromPage(page: Tesseract.Page): OcrLineInfo[] {
  if (!Array.isArray(page.blocks)) return []

  const extracted: OcrLineInfo[] = []
  page.blocks.forEach((block, blockIndex) => {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const text = (line.text ?? '').replace(/\s+/g, ' ').trim()
        if (text === '') continue

        const alnumCount = (text.match(/[\p{L}\p{N}]/gu) ?? []).length
        if (alnumCount < 2 && line.confidence < 60) continue
        if (line.confidence < 18 && alnumCount < 4) continue

        const height = Math.max(1, line.bbox.y1 - line.bbox.y0)
        extracted.push({
          text,
          confidence: line.confidence,
          x0: line.bbox.x0,
          y0: line.bbox.y0,
          x1: line.bbox.x1,
          y1: line.bbox.y1,
          height,
          blockIndex,
        })
      }
    }
  })

  return extracted
}

function scoreOcrCandidate(
  text: string,
  confidence: number | null,
  lines: OcrLineInfo[],
): number {
  const compact = text.replace(/\s+/g, '')
  if (compact.length === 0) return -1

  const conf = confidence ?? 30
  const hasEmail = /@/.test(text) ? 20 : 0
  const hasDigits = /\d{7,}/.test(text.replace(/[\s.-]/g, '')) ? 15 : 0
  const readableWords = (text.match(/[\p{L}]{3,}/gu) ?? []).length
  const wordBonus = Math.min(30, readableWords * 3)
  const lineBonus = Math.min(20, lines.length * 3)

  return conf + hasEmail + hasDigits + wordBonus + lineBonus
}

async function recognizeWithMode(
  worker: Tesseract.Worker,
  canvas: HTMLCanvasElement,
  psm: Tesseract.PSM,
): Promise<{ text: string; confidence: number | null; lines: OcrLineInfo[] }> {
  await worker.setParameters({
    tessedit_pageseg_mode: psm,
    user_defined_dpi: OCR_USER_DEFINED_DPI,
    preserve_interword_spaces: OCR_PRESERVE_SPACES,
  })
  const result = await worker.recognize(canvas, undefined, {
    text: true,
    blocks: true,
  })
  const confidence =
    typeof result.data.confidence === 'number' &&
    Number.isFinite(result.data.confidence)
      ? result.data.confidence
      : null
  const lines = extractLinesFromPage(result.data)
  const reconstructed =
    lines.length > 0
      ? lines.map((line) => line.text).join('\n')
      : (result.data.text ?? '')

  return { text: reconstructed, confidence, lines }
}

/**
 * Multi-pass OCR for real-world business cards:
 * - Removes lighting shadows on light cards and inverts dark/metallic cards.
 * - Captures per-line bounding boxes (`blocks: true`) so font height and
 *   column layout inform person name vs company detection.
 * - Automatically checks `PSM.SPARSE_TEXT` and inverted contrast when the first
 *   pass looks weak, returning whichever pass reads best.
 */
export async function runSmartOcr(
  image: HTMLCanvasElement,
  options: { enhanceMode?: OcrEnhanceMode; language?: OcrLanguageOption },
  onProgress: (progress: OcrProgress) => void,
): Promise<OcrOutput> {
  let highWaterMark = 0

  const report = (next: OcrProgress): void => {
    highWaterMark = Math.max(highWaterMark, next.progress)
    onProgress(
      highWaterMark === next.progress
        ? next
        : { ...next, progress: highWaterMark },
    )
  }

  activeLogger = report
  report({ stage: 'preparing', progress: 0, label: 'Preparing the image' })

  const enhanceMode = options.enhanceMode ?? 'auto'
  const language = options.language ?? 'eng'

  try {
    const worker = await getWorker(language)
    const detectedDark =
      enhanceMode === 'auto' && detectCardPolarity(image) === 'dark'
    const primaryInvert = enhanceMode === 'invert' || detectedDark
    const primaryCanvas = createEnhancedOcrCanvas(image, { invert: primaryInvert })
    const primary = await recognizeWithMode(worker, primaryCanvas, OCR_PAGE_SEGMENTATION)

    let best: OcrOutput = { ...primary, inverted: primaryInvert }
    let bestScore = scoreOcrCandidate(primary.text, primary.confidence, primary.lines)

    const looksWeak =
      (primary.confidence ?? 0) < 68 ||
      primary.lines.length < 3 ||
      primary.text.replace(/\s+/g, '').length < 28

    if (looksWeak) {
      report({
        stage: 'recognizing',
        progress: 0.8,
        label: 'Checking multi-column & alternate contrast',
      })

      const sparsePrimary = await recognizeWithMode(
        worker,
        primaryCanvas,
        Tesseract.PSM.SPARSE_TEXT,
      )
      const sparseScore = scoreOcrCandidate(
        sparsePrimary.text,
        sparsePrimary.confidence,
        sparsePrimary.lines,
      )

      if (sparseScore > bestScore + 4) {
        best = { ...sparsePrimary, inverted: primaryInvert }
        bestScore = sparseScore
      }

      if (enhanceMode === 'auto' && ((best.confidence ?? 0) < 62 || best.text.length < 28)) {
        const altInvert = !primaryInvert
        const altCanvas = createEnhancedOcrCanvas(image, { invert: altInvert })
        const altPass = await recognizeWithMode(worker, altCanvas, OCR_PAGE_SEGMENTATION)
        const altScore = scoreOcrCandidate(altPass.text, altPass.confidence, altPass.lines)

        if (altScore > bestScore + 4) {
          best = { ...altPass, inverted: altInvert }
          bestScore = altScore
        }

        if ((best.confidence ?? 0) < 60) {
          const altSparse = await recognizeWithMode(
            worker,
            altCanvas,
            Tesseract.PSM.SPARSE_TEXT,
          )
          const altSparseScore = scoreOcrCandidate(
            altSparse.text,
            altSparse.confidence,
            altSparse.lines,
          )
          if (altSparseScore > bestScore + 4) {
            best = { ...altSparse, inverted: altInvert }
          }
        }
      }
    }

    return best
  } catch (error) {
    throw describeOcrFailure(error)
  } finally {
    activeLogger = null
  }
}
