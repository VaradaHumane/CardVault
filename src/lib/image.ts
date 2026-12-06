import type { ImageOrigin } from '../types/contact'
import {
  HEADER_READ_BYTES,
  readImageDimensions,
  type ImageDimensions,
} from './imageDimensions'

/** Formats the OCR engine reliably recognises (plus HEIC where the browser can decode it). */
export const ACCEPTED_IMAGE_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
] as const

/** Mirrors ACCEPTED_IMAGE_TYPES for the `accept` attribute on the file inputs. */
export const IMAGE_ACCEPT_ATTRIBUTE = [
  ...ACCEPTED_IMAGE_TYPES,
  'image/*',
].join(',')

/**
 * `image/*` is included above so iOS Safari offers the camera and the photo
 * library rather than a restricted list -- a tight `accept` removes the camera
 * option entirely on iOS.
 *
 * These extensions are a fallback for files whose MIME type is missing or
 * generic, such as `application/octet-stream`. They are not a claim that HEIC is
 * converted: Tesseract cannot decode HEIC, so a `.heic` chosen from Files is
 * rejected. Photos captured through the in-page camera arrive as JPEG.
 */
export const ACCEPTED_IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.heic',
  '.heif',
] as const

export const MAX_FILE_BYTES = 20 * 1024 * 1024

/**
 * OCR is run on a downscaled copy. Tesseract is happiest around 300 DPI, so
 * capping the longest edge keeps large phone photos fast without starving small
 * card images of detail.
 */
export const MAX_OCR_DIMENSION = 2200

/**
 * Ceiling on the pixel count of a source image.
 *
 * This is a pre-decode guard, so it is the last line of defence before the
 * browser expands a file into a bitmap at roughly four bytes per pixel. A
 * bitmap is what kills a phone tab, not the compressed file: a 68-megapixel
 * photo is a 4MB JPEG but about 270MB once decoded, which exceeds the per-tab
 * budget and terminates the tab with no error, no message and no way back for
 * the user.
 *
 * The limit is deliberately generous. 80 megapixels is comfortably above any
 * camera capture the app will meet -- a 4MB phone photo lands around 68
 * megapixels -- and it still rejects the pathological inputs, such as a
 * stitched panorama or a decompression-bomb fixture, before they are decoded.
 *
 * `MAX_FILE_BYTES` remains the first filter. Together they bound both the
 * download and the decode: a file has to be under 20MB *and* under 80
 * megapixels to be considered.
 *
 * Reading the dimensions out of the file header, rather than from
 * `naturalWidth`, is what makes this a guard instead of a report: the width is
 * only known once decoding has already finished. See `imageDimensions.ts`.
 */
export const MAX_SOURCE_PIXELS = 80_000_000

/**
 * Why an image could not be prepared for OCR.
 *
 * Carried on `ImagePrepareError` so the screen can say something useful. These
 * are different problems with different remedies, and collapsing them into one
 * generic message is what made the production image-size bug look like a
 * corrupt-file bug.
 */
export type ImagePrepareReason =
  | 'too-many-pixels'
  | 'decode-failed'
  | 'empty-dimensions'
  | 'no-canvas'

/**
 * An image that cannot be prepared, tagged with why.
 *
 * The message on the error is for logs and tests. The screen renders copy
 * based on `reason` and never shows the raw message, so nothing internal or
 * stack-shaped reaches the user.
 */
export class ImagePrepareError extends Error {
  readonly reason: ImagePrepareReason

  constructor(reason: ImagePrepareReason, message: string) {
    super(message)
    this.name = 'ImagePrepareError'
    this.reason = reason
  }
}

export type CardRotation = 0 | 90 | 180 | 270

/** Normalized crop rectangle in 0..1 coordinates of the source image. */
export interface NormalizedCropRect {
  x: number
  y: number
  width: number
  height: number
}

export type CardPolarity = 'light' | 'dark'
export type OcrEnhanceMode = 'auto' | 'standard' | 'invert'

export interface ImagePrepareOptions {
  rotationDeg?: CardRotation
  crop?: NormalizedCropRect | null
}

export interface PreparedImage {
  /** Cropped, rotated, white-backed bitmap used for storage & OCR preparation. */
  canvas: HTMLCanvasElement
  width: number
  height: number
  originalWidth: number
  originalHeight: number
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`

  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unitIndex = 0

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }

  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`
}

/** JPEG quality for the stored card photo. */
const STORED_IMAGE_QUALITY = 0.82

/**
 * Encodes the prepared bitmap for storage.
 *
 * This stores the OCR bitmap rather than the untouched source file, which is a
 * deliberate trade. At the 2200px cap every line of text on a business card is
 * still legible, and a card photo encoded this way is on the order of a few
 * hundred kilobytes instead of up to 20 MB. That ratio is the deciding factor:
 * the photo is written to IndexedDB for every contact, and a phone's per-origin
 * quota is the binding limit, so storing raw sources would start failing saves
 * after a few dozen contacts on a typical device.
 *
 * Encoding also guarantees what was stored is exactly what was recognised. If a
 * later parser fix improves the reading, the stored evidence matches the text.
 *
 * Resolves null when the browser cannot encode. Callers treat the photo as an
 * enhancement and save the contact regardless: losing the contact because an
 * optional attachment failed would be the worse outcome.
 */
export function encodePreparedImage(
  prepared: PreparedImage,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      prepared.canvas.toBlob(
        (blob) => resolve(blob ?? null),
        'image/jpeg',
        STORED_IMAGE_QUALITY,
      )
    } catch {
      resolve(null)
    }
  })
}

function hasAcceptedExtension(fileName: string): boolean {
  const lower = fileName.toLowerCase()

  return ACCEPTED_IMAGE_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

/**
 * Returns a human-readable reason to reject the file, or null when it is fine.
 * Kept separate from the file input so the same rules can be reused later by
 * drag-and-drop or paste handlers.
 */
export function getImageFileError(file: File | null): string | null {
  if (file === null) return 'No file was selected.'

  if (file.size === 0) return 'That file is empty.'

  if (file.size > MAX_FILE_BYTES) {
    return `That image is ${formatBytes(file.size)}. Please choose one under ${formatBytes(MAX_FILE_BYTES)}.`
  }

  const typeIsAccepted = (ACCEPTED_IMAGE_TYPES as readonly string[]).includes(
    file.type,
  )

  // iOS Safari can report an empty or vendor-specific type for camera roll
  // items, so fall back to the extension before rejecting.
  if (!typeIsAccepted && !hasAcceptedExtension(file.name)) {
    return 'Please choose a JPG, PNG, WebP or HEIC image.'
  }

  return null
}

/**
 * Turns a preparation failure into something a person can act on.
 *
 * These are different problems with different remedies, so they get different
 * messages. Reporting every one of them as "that image could not be opened" is
 * what made an oversized photo look like a corrupt file: the user is sent
 * looking for damage that is not there, and the real cause stays invisible.
 *
 * Copy is chosen by `reason`, so the underlying message and its stack never
 * reach the screen. The original is kept on the error for the console.
 *
 * Unsupported file types are not handled here because they never get this far:
 * `getImageFileError` rejects them at selection with its own message.
 */
export function describePrepareFailure(error: unknown): string {
  if (!(error instanceof ImagePrepareError)) {
    return 'That image could not be prepared for scanning. Please choose another one.'
  }

  switch (error.reason) {
    case 'too-many-pixels':
      return 'That image is too large to read on this device. Cropping it or exporting a smaller copy will work — a card only needs a readable photo, not a full-resolution one.'
    case 'decode-failed':
      return 'That image could not be opened. If it is a HEIC photo on a non-Apple browser, save or screenshot it as JPG/PNG and try again.'
    case 'empty-dimensions':
      return 'That image came back empty. Please choose another one.'
    case 'no-canvas':
      return 'This browser could not prepare the image for scanning. Updating the browser, or using another one, usually fixes this.'
  }
}

export function inferImageOrigin(file: File, requested: ImageOrigin): ImageOrigin {
  // Camera captures arrive as "IMG_xxxx.jpg"; anything explicitly named by the
  // user is treated as an upload so the metadata stays honest.
  if (requested === 'camera') return 'camera'

  return /^img[_-]?\d/i.test(file.name) ? 'camera' : 'upload'
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()

    image.onload = () => resolve(image)
    image.onerror = () =>
      reject(
        new ImagePrepareError(
          'decode-failed',
          'The browser could not decode this image.',
        ),
      )
    image.src = src
  })
}

/**
 * Reads the pixel dimensions out of the file itself.
 *
 * Only a prefix of the file is read, so this stays cheap on a large photo. A
 * null result means the header was not recognised -- a format the parser does
 * not cover, or a malformed one -- and the caller falls back to measuring the
 * image after decoding, which is the behaviour this module replaced.
 */
async function readHeaderDimensions(
  file: File,
): Promise<ImageDimensions | null> {
  try {
    const head = await file.slice(0, HEADER_READ_BYTES).arrayBuffer()

    return readImageDimensions(new Uint8Array(head))
  } catch {
    // Reading a prefix can fail on an exotic File implementation. Not knowing
    // the dimensions is survivable, so this must not become an error.
    return null
  }
}

function exceedsPixelLimit(dimensions: ImageDimensions): boolean {
  return dimensions.width * dimensions.height > MAX_SOURCE_PIXELS
}

/**
 * Computes the OCR bitmap size, preserving the aspect ratio and capping the
 * longest edge at `MAX_OCR_DIMENSION`. Tesseract is happiest around 300 DPI, so
 * there is nothing to gain from a larger bitmap than this.
 */
export function getOcrTargetSize(
  originalWidth: number,
  originalHeight: number,
): { width: number; height: number } {
  const longestEdge = Math.max(originalWidth, originalHeight)
  const scale =
    longestEdge > MAX_OCR_DIMENSION ? MAX_OCR_DIMENSION / longestEdge : 1

  return {
    width: Math.max(1, Math.round(originalWidth * scale)),
    height: Math.max(1, Math.round(originalHeight * scale)),
  }
}

/**
 * Decodes the file and produces an OCR-ready bitmap.
 *
 * Drawing through an `<img>` element means the browser has already applied the
 * EXIF orientation, which matters for photos taken on iPhone. Transparent PNGs
 * and WebPs are flattened onto white first, because alpha confuses the OCR
 * binarisation step.
 *
 * The pixel budget is enforced twice on purpose. When the header can be read it
 * is checked before anything is decoded, which is the only point where refusing
 * actually saves memory. The same limit is re-checked afterwards for the case
 * where the header was unreadable, so an image that slipped past the cheap check
 * still cannot take the tab down.
 */
function clampCrop(
  crop: NormalizedCropRect | null | undefined,
  originalWidth: number,
  originalHeight: number,
): { sx: number; sy: number; sw: number; sh: number } {
  if (crop === null || crop === undefined) {
    return { sx: 0, sy: 0, sw: originalWidth, sh: originalHeight }
  }

  const x = Math.min(0.95, Math.max(0, crop.x))
  const y = Math.min(0.95, Math.max(0, crop.y))
  const w = Math.min(1 - x, Math.max(0.05, crop.width))
  const h = Math.min(1 - y, Math.max(0.05, crop.height))

  return {
    sx: Math.round(x * originalWidth),
    sy: Math.round(y * originalHeight),
    sw: Math.max(1, Math.round(w * originalWidth)),
    sh: Math.max(1, Math.round(h * originalHeight)),
  }
}

export async function prepareImageForOcr(
  file: File,
  options: ImagePrepareOptions = {},
): Promise<PreparedImage> {
  const declared = await readHeaderDimensions(file)

  if (declared !== null && exceedsPixelLimit(declared)) {
    throw new ImagePrepareError(
      'too-many-pixels',
      `Source image is ${declared.width}x${declared.height}, above the ${MAX_SOURCE_PIXELS} pixel limit.`,
    )
  }

  const objectUrl = URL.createObjectURL(file)

  try {
    const image = await loadImageElement(objectUrl)
    const originalWidth = image.naturalWidth
    const originalHeight = image.naturalHeight

    if (originalWidth === 0 || originalHeight === 0) {
      throw new ImagePrepareError(
        'empty-dimensions',
        'Decoded image reported no dimensions.',
      )
    }

    if (originalWidth * originalHeight > MAX_SOURCE_PIXELS) {
      throw new ImagePrepareError(
        'too-many-pixels',
        `Source image is ${originalWidth}x${originalHeight}, above the ${MAX_SOURCE_PIXELS} pixel limit.`,
      )
    }

    const rotationDeg: CardRotation = options.rotationDeg ?? 0
    const { sx, sy, sw, sh } = clampCrop(options.crop, originalWidth, originalHeight)
    const rotated = rotationDeg === 90 || rotationDeg === 270
    const orientedWidth = rotated ? sh : sw
    const orientedHeight = rotated ? sw : sh

    const { width, height } = getOcrTargetSize(orientedWidth, orientedHeight)

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height

    const context = canvas.getContext('2d')

    if (context === null) {
      throw new ImagePrepareError(
        'no-canvas',
        'The browser refused a 2D canvas context.',
      )
    }

    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)

    if (rotationDeg === 0) {
      context.drawImage(image, sx, sy, sw, sh, 0, 0, width, height)
    } else {
      context.save()
      context.translate(width / 2, height / 2)
      context.rotate((rotationDeg * Math.PI) / 180)
      const drawWidth = rotated ? height : width
      const drawHeight = rotated ? width : height
      context.drawImage(
        image,
        sx,
        sy,
        sw,
        sh,
        -drawWidth / 2,
        -drawHeight / 2,
        drawWidth,
        drawHeight,
      )
      context.restore()
    }

    return { canvas, width, height, originalWidth, originalHeight }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * Estimates whether a card has a dark background (e.g., black/navy/charcoal
 * card with light or metallic text) by sampling pixel luminance across the
 * canvas. Dark cards fail Tesseract's default binarization unless inverted.
 */
export function detectCardPolarity(canvas: HTMLCanvasElement): CardPolarity {
  const context = canvas.getContext('2d')
  if (context === null || canvas.width === 0 || canvas.height === 0) {
    return 'light'
  }

  const { width, height } = canvas
  const data = context.getImageData(0, 0, width, height).data
  const stepX = Math.max(1, Math.floor(width / 48))
  const stepY = Math.max(1, Math.floor(height / 48))

  let darkCount = 0
  let totalCount = 0
  let luminanceSum = 0

  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const offset = (y * width + x) * 4
      const lum =
        0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2]
      luminanceSum += lum
      if (lum < 115) darkCount += 1
      totalCount += 1
    }
  }

  if (totalCount === 0) return 'light'

  const mean = luminanceSum / totalCount
  const darkFraction = darkCount / totalCount

  return mean < 118 && darkFraction > 0.55 ? 'dark' : 'light'
}

/**
 * Fast local illumination estimate via a 1/16th-scale box-blurred luminance map.
 * Removes uneven phone shadows and warm room gradients across paper cards
 * without using Canvas `ctx.filter` (which older iOS Safari ignores).
 */
function removeShadowsLightCard(
  luminances: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const step = 16
  const gw = Math.max(2, Math.ceil(width / step))
  const gh = Math.max(2, Math.ceil(height / step))
  const grid = new Float32Array(gw * gh)

  for (let gy = 0; gy < gh; gy += 1) {
    const sy = Math.min(height - 1, gy * step)
    const ey = Math.min(height, sy + step)
    for (let gx = 0; gx < gw; gx += 1) {
      const sx = Math.min(width - 1, gx * step)
      const ex = Math.min(width, sx + step)
      // Pick the 75th-percentile-like bright sample (max of 4 corners/center)
      // so dark text strokes never pull the local background estimate down.
      let bright = 0
      for (let y = sy; y < ey; y += 4) {
        const row = y * width
        for (let x = sx; x < ex; x += 4) {
          const v = luminances[row + x]
          if (v > bright) bright = v
        }
      }
      grid[gy * gw + gx] = Math.max(40, bright)
    }
  }

  // Smooth the background grid (3x3 box pass) so tile boundaries are invisible.
  const smoothed = new Float32Array(gw * gh)
  for (let gy = 0; gy < gh; gy += 1) {
    for (let gx = 0; gx < gw; gx += 1) {
      let sum = 0
      let count = 0
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = gy + dy
        if (ny < 0 || ny >= gh) continue
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = gx + dx
          if (nx < 0 || nx >= gw) continue
          sum += grid[ny * gw + nx]
          count += 1
        }
      }
      smoothed[gy * gw + gx] = sum / count
    }
  }

  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    const fy = (y / Math.max(1, height - 1)) * (gh - 1)
    const y0 = Math.floor(fy)
    const y1 = Math.min(gh - 1, y0 + 1)
    const wy = fy - y0
    const row = y * width

    for (let x = 0; x < width; x += 1) {
      const fx = (x / Math.max(1, width - 1)) * (gw - 1)
      const x0 = Math.floor(fx)
      const x1 = Math.min(gw - 1, x0 + 1)
      const wx = fx - x0

      const top = smoothed[y0 * gw + x0] * (1 - wx) + smoothed[y0 * gw + x1] * wx
      const bot = smoothed[y1 * gw + x0] * (1 - wx) + smoothed[y1 * gw + x1] * wx
      const bg = top * (1 - wy) + bot * wy

      const normalized = (luminances[row + x] / bg) * 242
      out[row + x] = Math.min(255, Math.max(0, Math.round(normalized)))
    }
  }

  return out
}

/**
 * Produces a contrast-normalized grayscale bitmap for Tesseract.
 *
 * Light cards use local shadow removal + contrast stretch; dark cards use
 * percentile contrast stretch + inversion so white/gold text becomes crisp black
 * on white paper. Small canvases (<1100px) are gently upscaled so fine print
 * stays readable by Tesseract's LSTM model.
 */
export function createEnhancedOcrCanvas(
  source: HTMLCanvasElement,
  options: { invert: boolean },
): HTMLCanvasElement {
  const longest = Math.max(source.width, source.height)
  const upscale = longest > 0 && longest < 1100 ? Math.min(2, 1400 / longest) : 1
  const outWidth = Math.max(1, Math.round(source.width * upscale))
  const outHeight = Math.max(1, Math.round(source.height * upscale))

  const canvas = document.createElement('canvas')
  canvas.width = outWidth
  canvas.height = outHeight

  const targetContext = canvas.getContext('2d')
  const sourceContext = source.getContext('2d')

  if (targetContext === null || sourceContext === null) {
    return source
  }

  targetContext.imageSmoothingEnabled = true
  targetContext.imageSmoothingQuality = 'high'
  targetContext.drawImage(source, 0, 0, outWidth, outHeight)

  const imageData = targetContext.getImageData(0, 0, outWidth, outHeight)
  const { data } = imageData
  const pixelCount = outWidth * outHeight
  const rawLuminances = new Uint8Array(pixelCount)

  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4
    rawLuminances[i] = Math.min(
      255,
      Math.max(
        0,
        Math.round(
          0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2],
        ),
      ),
    )
  }

  const baseLuminances = options.invert
    ? rawLuminances
    : removeShadowsLightCard(rawLuminances, outWidth, outHeight)

  const histogram = new Uint32Array(256)
  for (let i = 0; i < pixelCount; i += 1) {
    histogram[baseLuminances[i]] += 1
  }

  const lowTarget = Math.floor(pixelCount * 0.02)
  const highTarget = Math.floor(pixelCount * 0.98)
  let cumulative = 0
  let low = 0
  let high = 255

  for (let bin = 0; bin < 256; bin += 1) {
    cumulative += histogram[bin]
    if (cumulative <= lowTarget) low = bin
    if (cumulative <= highTarget) high = bin
  }

  const span = Math.max(24, high - low)

  for (let i = 0; i < pixelCount; i += 1) {
    const stretched = Math.min(
      255,
      Math.max(0, Math.round(((baseLuminances[i] - low) * 255) / span)),
    )
    const value = options.invert ? 255 - stretched : stretched
    const offset = i * 4
    data[offset] = value
    data[offset + 1] = value
    data[offset + 2] = value
    data[offset + 3] = 255
  }

  targetContext.putImageData(imageData, 0, 0)
  return canvas
}
