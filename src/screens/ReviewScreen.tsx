import { useMemo, useRef, useState } from 'react'
import { Callout } from '../components/Callout'
import { FormField } from '../components/FormField'
import {
  CheckIcon,
  GlobeIcon,
  QrCodeIcon,
  RefreshIcon,
  StarIcon,
} from '../components/Icon'
import { TagPicker } from '../components/TagPicker'
import { findDuplicateContacts } from '../lib/duplicates'
import { asText } from '../lib/text'
import {
  CONTACT_FIELD_DEFS,
  CONTACT_FIELD_GROUPS,
  contactDisplayName,
  hasBlockingIssue,
  suggestWebsiteFromEmail,
  validateContactFields,
} from '../types/contact'
import type {
  Contact,
  ContactFieldDef,
  ContactFields,
  ContactIssue,
} from '../types/contact'
import './screens.css'
import './ReviewScreen.css'

type ReviewScreenProps = {
  imageUrl: string | null
  ocrText: string
  ocrConfidence: number | null
  /** True when the engine read almost nothing, so the form starts empty. */
  unreadable: boolean
  diagnostics: string[]
  initialFields: ContactFields
  /** Canonical designation matched from the predefined/custom list, if any. */
  matchedDesignation?: string | null
  /** Prefix extracted from the card (e.g. Dr., Prof.), if any. */
  matchedPrefix?: string | null
  /** Academic/professional qualifications extracted from the card (e.g. PhD, MSc), if any. */
  matchedCredentials?: string | null
  /** True when a QR code on the card populated fields. */
  qrDetected?: boolean
  /** True when creating a contact manually without a card image. */
  manualMode?: boolean
  /** Existing vault contacts, used to warn about duplicates before saving. */
  existingContacts?: Contact[]
  /** Disables the submit button while the contact is being written to storage. */
  isSaving: boolean
  onRetake: () => void
  onSave: (
    fields: ContactFields,
    meta: { favorite: boolean; tags: string[] },
  ) => void
  onUpdateExisting?: (
    existingId: string,
    fields: ContactFields,
    meta: { favorite: boolean; tags: string[] },
  ) => void
  onOpenExisting?: (existingId: string) => void
}

export function ReviewScreen({
  imageUrl,
  ocrText,
  ocrConfidence,
  unreadable,
  diagnostics,
  initialFields,
  matchedDesignation = null,
  matchedPrefix = null,
  matchedCredentials = null,
  qrDetected = false,
  manualMode = false,
  existingContacts = [],
  isSaving,
  onRetake,
  onSave,
  onUpdateExisting,
  onOpenExisting,
}: ReviewScreenProps) {
  const [fields, setFields] = useState<ContactFields>(initialFields)
  const [favorite, setFavorite] = useState(false)
  const [tags, setTags] = useState<string[]>([])
  const [submitted, setSubmitted] = useState(false)
  const [allowDuplicate, setAllowDuplicate] = useState(false)
  const [expandedImage, setExpandedImage] = useState(false)

  const issues = useMemo(() => validateContactFields(fields), [fields])
  const blocked = hasBlockingIssue(issues)

  const duplicates = useMemo(
    () => findDuplicateContacts(fields, existingContacts),
    [existingContacts, fields],
  )

  const suggestedWebsite = useMemo(
    () =>
      asText(fields.website).trim() === ''
        ? suggestWebsiteFromEmail(fields.email)
        : null,
    [fields.email, fields.website],
  )

  const issuesByField = useMemo(() => {
    const grouped = new Map<string, ContactIssue[]>()

    for (const issue of issues) {
      if (issue.field === 'general') continue

      const existing = grouped.get(issue.field)

      if (existing === undefined) grouped.set(issue.field, [issue])
      else existing.push(issue)
    }

    return grouped
  }, [issues])

  const generalIssues = issues.filter((issue) => issue.field === 'general')

  const handleChange = (def: ContactFieldDef, value: string) => {
    setFields((current) => ({ ...current, [def.key]: value }))
    setAllowDuplicate(false)
  }

  const summaryRef = useRef<HTMLDivElement>(null)

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSubmitted(true)

    if (blocked) {
      queueMicrotask(() => summaryRef.current?.focus())
      return
    }

    if (duplicates.length > 0 && !allowDuplicate) {
      queueMicrotask(() => summaryRef.current?.focus())
      return
    }

    onSave(fields, { favorite, tags })
  }

  const fillCount = CONTACT_FIELD_DEFS.filter(
    (def) => asText(fields[def.key]).trim() !== '',
  ).length

  const primaryDup = duplicates[0] ?? null

  return (
    <div className="screen">
      {qrDetected && (
        <Callout tone="success" title="QR code read from card">
          <p>
            <QrCodeIcon className="inline-icon" /> Details from the card&apos;s QR
            code were filled in automatically.
          </p>
        </Callout>
      )}

      {!manualMode && unreadable && !qrDetected && (
        <Callout tone="warning" title="Very little text was recognised">
          <p>
            Try rotating, cropping tighter, or switching to <strong>Dark card</strong>{' '}
            contrast on the previous step — or fill the fields in below.
          </p>
        </Callout>
      )}

      {!manualMode && !unreadable && ocrConfidence !== null && (
        <div className="review-meta-bar">
          <span
            className={`confidence-pill ${
              ocrConfidence < 70 ? 'confidence-pill--warn' : 'confidence-pill--ok'
            }`}
          >
            {Math.round(ocrConfidence)}% OCR match
          </span>
          {matchedDesignation !== null && (
            <span className="confidence-pill confidence-pill--ok">
              Designation: {matchedDesignation}
            </span>
          )}
          {matchedPrefix !== null && (
            <span className="confidence-pill confidence-pill--ok">
              Prefix: {matchedPrefix}
            </span>
          )}
          {matchedCredentials !== null && (
            <span className="confidence-pill confidence-pill--ok">
              Qualifications: {matchedCredentials}
            </span>
          )}
          {diagnostics.length > 0 && (
            <span className="review-meta-bar__note">
              {diagnostics.length} {diagnostics.length === 1 ? 'field' : 'fields'}{' '}
              not found — check below
            </span>
          )}
        </div>
      )}

      {imageUrl !== null && (
        <figure
          className={`card-preview review-preview ${
            expandedImage ? 'review-preview--expanded' : 'card-preview--compact'
          }`}
        >
          <button
            type="button"
            className="review-preview__toggle"
            onClick={() => setExpandedImage((v) => !v)}
            aria-expanded={expandedImage}
          >
            <img
              className="card-preview__image"
              src={imageUrl}
              alt="The business card these details were read from"
            />
            <span className="review-preview__hint">
              {expandedImage ? 'Shrink photo' : 'Tap to zoom'}
            </span>
          </button>
          <figcaption className="card-preview__caption">
            {fillCount} of {CONTACT_FIELD_DEFS.length} fields filled
          </figcaption>
        </figure>
      )}

      <form
        className="panel review-form"
        onSubmit={handleSubmit}
        noValidate
        aria-busy={isSaving}
      >
        <div className="review-quick-options">
          <button
            type="button"
            className={`star-toggle ${favorite ? 'star-toggle--active' : ''}`}
            aria-pressed={favorite}
            onClick={() => setFavorite((f) => !f)}
          >
            <StarIcon className="button__icon" filled={favorite} />
            {favorite ? 'Starred contact' : 'Star contact'}
          </button>

          {suggestedWebsite !== null && (
            <button
              type="button"
              className="tag-chip"
              onClick={() =>
                setFields((current) => ({ ...current, website: suggestedWebsite }))
              }
            >
              <GlobeIcon className="tag-chip__icon" />
              Use {suggestedWebsite.replace(/^https:\/\//, '')}
            </button>
          )}
        </div>

        {CONTACT_FIELD_GROUPS.map((group) => {
          const defs = CONTACT_FIELD_DEFS.filter(
            (def) => def.group === group.id,
          )

          if (defs.length === 0) return null

          return (
            <fieldset className="review-group" key={group.id}>
              <legend className="review-group__legend">{group.title}</legend>

              <div className="review-group__fields">
                {defs.map((def) => (
                  <FormField
                    key={def.key}
                    def={def}
                    value={fields[def.key]}
                    onChange={(value) => handleChange(def, value)}
                    issues={issuesByField.get(def.key) ?? []}
                    submitted={submitted}
                  />
                ))}
              </div>
            </fieldset>
          )
        })}

        <fieldset className="review-group">
          <legend className="review-group__legend">Tags</legend>
          <TagPicker tags={tags} onChange={setTags} />
        </fieldset>

        {submitted && blocked && (
          <div ref={summaryRef} tabIndex={-1}>
            <Callout tone="error" title="Fix these before saving" live>
              <ul>
                {generalIssues.map((issue) => (
                  <li key={issue.message}>{issue.message}</li>
                ))}
              </ul>
            </Callout>
          </div>
        )}

        {primaryDup !== null && !allowDuplicate && (
          <div ref={blocked ? undefined : summaryRef} tabIndex={-1}>
            <Callout tone="warning" title="Possible duplicate contact" live>
              <p>
                Matches{' '}
                <strong>
                  {contactDisplayName(primaryDup.fields) || 'an existing contact'}
                </strong>
                {primaryDup.fields.company ? ` (${primaryDup.fields.company})` : ''}.
              </p>
              <div className="duplicate-actions">
                {onUpdateExisting && (
                  <button
                    type="button"
                    className="button-primary"
                    disabled={isSaving}
                    onClick={() =>
                      onUpdateExisting(primaryDup.id, fields, { favorite, tags })
                    }
                  >
                    Update existing
                  </button>
                )}
                <button
                  type="button"
                  className="button-secondary"
                  disabled={isSaving}
                  onClick={() => {
                    setAllowDuplicate(true)
                    onSave(fields, { favorite, tags })
                  }}
                >
                  Save as new anyway
                </button>
                {onOpenExisting && (
                  <button
                    type="button"
                    className="button-ghost"
                    disabled={isSaving}
                    onClick={() => onOpenExisting(primaryDup.id)}
                  >
                    Open existing
                  </button>
                )}
              </div>
            </Callout>
          </div>
        )}

        <div className="review-actions">
          <button type="submit" className="button-primary" disabled={isSaving}>
            <CheckIcon />
            {isSaving ? 'Saving…' : 'Save contact'}
          </button>
          <button
            type="button"
            className="button-secondary"
            onClick={onRetake}
            disabled={isSaving}
          >
            <RefreshIcon />
            {manualMode ? 'Cancel' : 'Retake / another image'}
          </button>
        </div>
      </form>

      {ocrText.trim() !== '' && (
        <details className="raw-text">
          <summary className="raw-text__summary">Raw recognised text</summary>
          <pre className="raw-text__body">{ocrText}</pre>
        </details>
      )}

      <p className="note">
        <span>
          Saved in this browser on this device. Export a backup occasionally from
          Settings.
        </span>
      </p>
    </div>
  )
}
