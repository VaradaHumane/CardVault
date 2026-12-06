import { useCallback, useEffect, useRef, useState } from 'react'
import { useScreenFocus } from '../hooks/useScreenFocus'
import { Callout } from '../components/Callout'
import { CardCropper } from '../components/CardCropper'
import { ImageSourcePicker } from '../components/ImageSourcePicker'
import { ProgressBar } from '../components/ProgressBar'
import {
  CameraIcon,
  CheckIcon,
  ImageIcon,
  PlusIcon,
  ScanIcon,
} from '../components/Icon'
import { useOcr } from '../hooks/useOcr'
import {
  buildOcrMeta,
  buildSourceImageMeta,
  createContact,
  isUnreadableImage,
} from '../lib/contact'
import {
  describePrepareFailure,
  encodePreparedImage,
  formatBytes,
  getImageFileError,
  inferImageOrigin,
  prepareImageForOcr,
} from '../lib/image'
import type {
  CardRotation,
  NormalizedCropRect,
  OcrEnhanceMode,
} from '../lib/image'
import {
  getSavedOcrLanguage,
  saveOcrLanguage,
  type OcrLanguageOption,
} from '../lib/ocrAssets'
import { parseContactText } from '../lib/parseContact'
import type { ParsedContact } from '../lib/parseContact'
import { decodeQrFromCanvas } from '../lib/qr'
import { ReviewScreen } from './ReviewScreen'
import {
  emptyContactFields,
  type Contact,
  type ContactFields,
  type ImageOrigin,
} from '../types/contact'
import { asText } from '../lib/text'
import './screens.css'
import './ScanScreen.css'

type Stage = 'idle' | 'preview' | 'processing' | 'review' | 'saved'

const STAGE_COPY: Record<Stage, { heading: string; lede: string }> = {
  idle: {
    heading: 'Scan',
    lede: 'Photograph or upload a business card, or enter details manually.',
  },
  preview: {
    heading: 'Scan',
    lede: 'Rotate or crop if needed, then read the text on this device.',
  },
  processing: {
    heading: 'Reading card',
    lede: 'Checking QR codes and reading text on this device…',
  },
  review: {
    heading: 'Review',
    lede: 'Verify the details and add tags or a star before saving.',
  },
  saved: {
    heading: 'Saved',
    lede: 'The contact has been added to your vault on this device.',
  },
}

interface SelectedImage {
  file: File
  origin: ImageOrigin
  previewUrl: string
  meta: ReturnType<typeof buildSourceImageMeta>
  photo: Blob | null
}

type ScanScreenProps = {
  active?: boolean
  existingContacts?: Contact[]
  manualRequestId?: number
  onSaveContact: (
    contact: Contact,
    photo: Blob | null,
  ) => Promise<string | null>
  onUpdateExistingContact?: (
    existingId: string,
    fields: ContactFields,
    meta: { favorite: boolean; tags: string[] },
  ) => Promise<string | null>
  onOpenContact?: (id: string) => void
  onViewContacts: () => void
}

function mergeQrAndOcr(
  ocrParsed: ParsedContact,
  qrFields: Partial<ContactFields> | null,
): ParsedContact {
  if (qrFields === null) return ocrParsed

  const merged: ContactFields = { ...ocrParsed.fields }
  for (const [key, value] of Object.entries(qrFields) as Array<
    [keyof ContactFields, string | undefined]
  >) {
    if (typeof value === 'string' && value.trim() !== '') {
      merged[key] = value.trim()
    }
  }

  return {
    fields: merged,
    matchedDesignation: ocrParsed.matchedDesignation ?? null,
    matchedPrefix: ocrParsed.matchedPrefix ?? null,
    matchedCredentials: ocrParsed.matchedCredentials ?? null,
    diagnostics: ocrParsed.diagnostics.filter((msg) => {
      if (msg.includes('No name') && merged.fullName !== '') return false
      if (msg.includes('No company') && merged.company !== '') return false
      if (msg.includes('No email') && merged.email !== '') return false
      if (msg.includes('No phone') && merged.phone !== '') return false
      return true
    }),
  }
}

export function ScanScreen({
  active = true,
  existingContacts = [],
  manualRequestId = 0,
  onSaveContact,
  onUpdateExistingContact,
  onOpenContact,
  onViewContacts,
}: ScanScreenProps) {
  const [stage, setStage] = useState<Stage>('idle')
  const [image, setImage] = useState<SelectedImage | null>(null)
  const [manualMode, setManualMode] = useState(false)
  const [qrDetected, setQrDetected] = useState(false)
  const [rotationDeg, setRotationDeg] = useState<CardRotation>(0)
  const [crop, setCrop] = useState<NormalizedCropRect | null>(null)
  const [enhanceMode, setEnhanceMode] = useState<OcrEnhanceMode>('auto')
  const [language, setLanguage] = useState<OcrLanguageOption>(getSavedOcrLanguage)
  const [parsed, setParsed] = useState<ParsedContact | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [savedName, setSavedName] = useState('')
  const [scanId, setScanId] = useState(0)

  const ocr = useOcr()
  const previewUrlRef = useRef<string | null>(null)
  const savingRef = useRef(false)
  const pendingIdRef = useRef<string | null>(null)
  const lastManualRequestRef = useRef(0)

  const replacePreviewUrl = useCallback((url: string | null) => {
    if (previewUrlRef.current !== null) {
      URL.revokeObjectURL(previewUrlRef.current)
    }

    previewUrlRef.current = url
  }, [])

  useEffect(() => replacePreviewUrl(null), [replacePreviewUrl])

  const reset = useCallback(() => {
    replacePreviewUrl(null)
    setImage(null)
    setManualMode(false)
    setQrDetected(false)
    setRotationDeg(0)
    setCrop(null)
    setParsed(null)
    setFileError(null)
    setSaveError(null)
    setIsSaving(false)
    setSavedName('')
    pendingIdRef.current = null
    ocr.reset()
    setStage('idle')
    setScanId((id) => id + 1)
  }, [ocr, replacePreviewUrl])

  const startManualEntry = useCallback(() => {
    replacePreviewUrl(null)
    setImage(null)
    setManualMode(true)
    setQrDetected(false)
    setFileError(null)
    setSaveError(null)
    pendingIdRef.current = null
    ocr.reset()
    setParsed({ fields: emptyContactFields(), diagnostics: [] })
    setStage('review')
    setScanId((id) => id + 1)
  }, [ocr, replacePreviewUrl])

  useEffect(() => {
    if (manualRequestId > 0 && manualRequestId !== lastManualRequestRef.current) {
      lastManualRequestRef.current = manualRequestId
      startManualEntry()
    }
  }, [manualRequestId, startManualEntry])

  const handleLanguageChange = (next: OcrLanguageOption) => {
    setLanguage(next)
    saveOcrLanguage(next)
  }

  const handleSelectImage = useCallback(
    (file: File, requestedOrigin: ImageOrigin) => {
      const error = getImageFileError(file)

      if (error !== null) {
        setFileError(error)
        return
      }

      setFileError(null)

      const previewUrl = URL.createObjectURL(file)
      replacePreviewUrl(previewUrl)

      setImage({
        file,
        origin: inferImageOrigin(file, requestedOrigin),
        previewUrl,
        meta: buildSourceImageMeta(file, requestedOrigin, null),
        photo: null,
      })
      setManualMode(false)
      setQrDetected(false)
      setRotationDeg(0)
      setCrop(null)
      setParsed(null)
      setSaveError(null)
      pendingIdRef.current = null
      ocr.reset()
      setStage('preview')
    },
    [ocr, replacePreviewUrl],
  )

  const handleStartOcr = useCallback(async () => {
    if (image === null) return

    setStage('processing')

    let prepared

    try {
      prepared = await prepareImageForOcr(image.file, { rotationDeg, crop })
    } catch (error) {
      setFileError(describePrepareFailure(error))
      setStage('preview')
      return
    }

    const photo = await encodePreparedImage(prepared)
    const editedPreviewUrl =
      photo !== null && (rotationDeg !== 0 || crop !== null)
        ? URL.createObjectURL(photo)
        : null

    if (editedPreviewUrl !== null) {
      replacePreviewUrl(editedPreviewUrl)
    }

    setImage((current) =>
      current === null
        ? current
        : {
            ...current,
            previewUrl: editedPreviewUrl ?? current.previewUrl,
            meta: buildSourceImageMeta(current.file, current.origin, prepared),
            photo,
          },
    )

    const qrResult = decodeQrFromCanvas(prepared.canvas)
    const result = await ocr.start(prepared.canvas, { enhanceMode, language })

    if (result === null && qrResult === null) {
      setStage('preview')
      return
    }

    setQrDetected(qrResult !== null)
    const ocrParsed = parseContactText(result?.text ?? '', result?.lines)
    setParsed(mergeQrAndOcr(ocrParsed, qrResult?.fields ?? null))
    setStage('review')
  }, [crop, enhanceMode, image, language, ocr, replacePreviewUrl, rotationDeg])

  const handleSave = useCallback(
    async (
      fields: ContactFields,
      meta: { favorite: boolean; tags: string[] } = { favorite: false, tags: [] },
    ) => {
      if ((!manualMode && image === null) || savingRef.current) return

      savingRef.current = true
      setIsSaving(true)
      setSaveError(null)

      const contact = createContact({
        id: pendingIdRef.current ?? undefined,
        fields,
        ocr: buildOcrMeta(
          ocr.output?.text ?? '',
          ocr.output?.confidence ?? null,
        ),
        sourceImage: image?.meta ?? null,
        favorite: meta.favorite,
        tags: meta.tags,
      })

      pendingIdRef.current = contact.id

      const error = await onSaveContact(contact, image?.photo ?? null)

      savingRef.current = false
      setIsSaving(false)

      if (error !== null) {
        setSaveError(error)
        return
      }

      setSavedName(
        asText(fields.fullName).trim() !== ''
          ? asText(fields.fullName).trim()
          : asText(fields.company).trim() !== ''
            ? asText(fields.company).trim()
            : 'The contact',
      )
      setStage('saved')
    },
    [image, manualMode, ocr.output, onSaveContact],
  )

  const handleUpdateExisting = useCallback(
    async (
      existingId: string,
      fields: ContactFields,
      meta: { favorite: boolean; tags: string[] },
    ) => {
      if (!onUpdateExistingContact || savingRef.current) return

      savingRef.current = true
      setIsSaving(true)
      setSaveError(null)

      const error = await onUpdateExistingContact(existingId, fields, meta)

      savingRef.current = false
      setIsSaving(false)

      if (error !== null) {
        setSaveError(error)
        return
      }

      setSavedName(
        asText(fields.fullName).trim() !== ''
          ? asText(fields.fullName).trim()
          : asText(fields.company).trim() !== ''
            ? asText(fields.company).trim()
            : 'The contact',
      )
      setStage('saved')
    },
    [onUpdateExistingContact],
  )

  const unreadable = isUnreadableImage(
    ocr.output?.text ?? '',
    ocr.output?.confidence ?? null,
  )

  const copy = STAGE_COPY[stage]
  const headingRef = useScreenFocus<HTMLHeadingElement>(active)

  useEffect(() => {
    headingRef.current?.focus()
  }, [stage, active, headingRef])

  return (
    <div className="screen">
      <header>
        <h1 className="screen__heading" ref={headingRef} tabIndex={-1}>
          {copy.heading}
        </h1>
        <p className="screen__lede">{copy.lede}</p>
      </header>

      {fileError !== null && (
        <Callout tone="error" title="That image cannot be used" live>
          {fileError}
        </Callout>
      )}

      {ocr.status === 'error' && ocr.error !== null && (
        <Callout tone="error" title="Text recognition failed" live>
          {ocr.error}
        </Callout>
      )}

      {saveError !== null && stage === 'review' && (
        <Callout tone="error" title="This contact was not saved" live>
          <p>{saveError}</p>
          <p>Your corrections are still here, so you can try saving again.</p>
        </Callout>
      )}

      {stage === 'idle' && (
        <>
          <section className="panel" aria-labelledby="scan-start-heading">
            <h2 className="section-title" id="scan-start-heading">
              Add a card
            </h2>

            <div className="empty-state">
              <span className="empty-state__badge" aria-hidden="true">
                <ImageIcon />
              </span>
              <p className="empty-state__title">Choose a business card image</p>
              <p className="empty-state__body">
                Works on light, dark, glossy, and QR business cards. Nothing leaves
                this device.
              </p>
            </div>

            <ImageSourcePicker
              onSelect={handleSelectImage}
              hint="JPG, PNG, WebP or HEIC, up to 20 MB."
            />

            <div className="scan-manual-divider">
              <span>or</span>
            </div>

            <button
              type="button"
              className="button-secondary scan-manual-btn"
              onClick={startManualEntry}
            >
              <PlusIcon className="button__icon" />
              Create contact manually
            </button>
          </section>

          <section className="panel scan-options" aria-labelledby="scan-lang-heading">
            <h2 className="section-title" id="scan-lang-heading">
              Card text language
            </h2>
            <p className="scan-options__hint">
              Choose English + Hindi when scanning bilingual Indian cards.
            </p>
            <div className="pill-group" role="group" aria-label="OCR language">
              <button
                type="button"
                className={`pill-option ${language === 'eng' ? 'pill-option--active' : ''}`}
                aria-pressed={language === 'eng'}
                onClick={() => handleLanguageChange('eng')}
              >
                English
              </button>
              <button
                type="button"
                className={`pill-option ${language === 'eng+hin' ? 'pill-option--active' : ''}`}
                aria-pressed={language === 'eng+hin'}
                onClick={() => handleLanguageChange('eng+hin')}
              >
                English + Hindi (हिन्दी)
              </button>
            </div>
          </section>
        </>
      )}

      {stage === 'preview' && image !== null && (
        <section className="panel" aria-labelledby="scan-preview-heading">
          <h2 className="section-title" id="scan-preview-heading">
            Prepare card image
          </h2>

          <CardCropper
            imageUrl={image.previewUrl}
            fileName={image.file.name}
            fileSizeLabel={formatBytes(image.file.size)}
            rotationDeg={rotationDeg}
            crop={crop}
            onRotate={() =>
              setRotationDeg((deg) => ((deg + 90) % 360) as CardRotation)
            }
            onChangeCrop={setCrop}
          />

          <div className="scan-options">
            <span className="scan-options__label">Card style</span>
            <div className="pill-group" role="group" aria-label="Card contrast mode">
              {(
                [
                  ['auto', 'Auto detect'],
                  ['standard', 'Light card'],
                  ['invert', 'Dark card'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={`pill-option ${
                    enhanceMode === mode ? 'pill-option--active' : ''
                  }`}
                  aria-pressed={enhanceMode === mode}
                  onClick={() => setEnhanceMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="scan-options">
            <span className="scan-options__label">Language</span>
            <div className="pill-group" role="group" aria-label="Card text language">
              <button
                type="button"
                className={`pill-option ${language === 'eng' ? 'pill-option--active' : ''}`}
                aria-pressed={language === 'eng'}
                onClick={() => handleLanguageChange('eng')}
              >
                English
              </button>
              <button
                type="button"
                className={`pill-option ${language === 'eng+hin' ? 'pill-option--active' : ''}`}
                aria-pressed={language === 'eng+hin'}
                onClick={() => handleLanguageChange('eng+hin')}
              >
                English + Hindi
              </button>
            </div>
          </div>

          <div className="scan-actions">
            <button
              type="button"
              className="button-primary"
              onClick={() => void handleStartOcr()}
            >
              <ScanIcon />
              Read text from card
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={reset}
            >
              Choose another image
            </button>
          </div>
        </section>
      )}

      {stage === 'processing' && (
        <section className="panel" aria-labelledby="scan-progress-heading">
          <h2 className="section-title" id="scan-progress-heading">
            Reading the card
          </h2>

          <div className="scan-progress">
            <ProgressBar
              value={ocr.progress?.progress ?? 0}
              label={ocr.progress?.label ?? 'Preparing the image'}
            />
            <p className="scan-progress__note">
              Checking for QR codes and optimising contrast for light or dark cards.
            </p>
          </div>
        </section>
      )}

      {stage === 'review' && parsed !== null && (
        <ReviewScreen
          key={scanId}
          imageUrl={image?.previewUrl ?? null}
          ocrText={ocr.output?.text ?? ''}
          ocrConfidence={ocr.output?.confidence ?? null}
          unreadable={unreadable}
          diagnostics={parsed.diagnostics}
          initialFields={parsed.fields}
          matchedDesignation={parsed.matchedDesignation ?? null}
          matchedPrefix={parsed.matchedPrefix ?? null}
          matchedCredentials={parsed.matchedCredentials ?? null}
          qrDetected={qrDetected}
          manualMode={manualMode}
          existingContacts={existingContacts}
          isSaving={isSaving}
          onRetake={reset}
          onSave={(fields, meta) => void handleSave(fields, meta)}
          onUpdateExisting={
            onUpdateExistingContact
              ? (id, fields, meta) => void handleUpdateExisting(id, fields, meta)
              : undefined
          }
          onOpenExisting={onOpenContact}
        />
      )}

      {stage === 'saved' && (
        <section
          className="panel"
          aria-labelledby="scan-saved-heading"
          role="status"
          aria-live="polite"
        >
          <h2 className="section-title" id="scan-saved-heading">
            Next steps
          </h2>

          <div className="empty-state">
            <span className="empty-state__badge" aria-hidden="true">
              <CheckIcon />
            </span>
            <p className="empty-state__title">Contact saved</p>
            <p className="empty-state__body">
              {savedName} is now stored on this device and will still be here
              after a refresh.
            </p>
          </div>

          <div className="scan-actions">
            <button type="button" className="button-primary" onClick={reset}>
              <CameraIcon />
              Scan another card
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={onViewContacts}
            >
              View contacts
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
