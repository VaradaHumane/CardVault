import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Callout } from '../components/Callout'
import { ContactPhoto } from '../components/ContactPhoto'
import { FormField } from '../components/FormField'
import {
  BuildingIcon,
  CheckIcon,
  ChevronLeftIcon,
  DownloadIcon,
  GlobeIcon,
  MailIcon,
  MessageIcon,
  PencilIcon,
  PhoneIcon,
  PinIcon,
  StarIcon,
  TrashIcon,
} from '../components/Icon'
import { TagPicker } from '../components/TagPicker'
import { formatDateTime, formatRelativeSave, toSingleLine } from '../lib/format'
import { exportContactsToVcf } from '../lib/export/exportVcf'
import { formatBytes } from '../lib/image'
import { asText } from '../lib/text'
import {
  CONTACT_FIELD_DEFS,
  CONTACT_FIELD_GROUPS,
  contactDisplayName,
  contactDisplayRole,
  contactInitials,
  hasBlockingIssue,
  validateContactFields,
} from '../types/contact'
import type {
  Contact,
  ContactFieldDef,
  ContactFields,
  ContactIssue,
} from '../types/contact'
import './screens.css'
import './ContactDetailScreen.css'

type ContactDetailScreenProps = {
  active?: boolean
  contact: Contact
  onBack: () => void
  onSave: (
    fields: ContactFields,
    meta?: { favorite?: boolean; tags?: string[] },
  ) => Promise<string | null>
  onToggleFavorite?: () => void
  onDelete: () => Promise<string | null>
  onLoadPhoto: (contactId: string) => Promise<Blob | null>
  onSetPhoto: (contactId: string, blob: Blob | null) => Promise<string | null>
}

function buildWhatsAppDigits(rawPhone: string): string | null {
  const digits = rawPhone.replace(/\D/g, '')
  if (digits.length === 10) return `91${digits}`
  if (digits.length >= 11 && digits.length <= 15) return digits
  return null
}

export function ContactDetailScreen({
  active = true,
  contact,
  onBack,
  onSave,
  onToggleFavorite,
  onDelete,
  onLoadPhoto,
  onSetPhoto,
}: ContactDetailScreenProps) {
  const [isEditing, setIsEditing] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [vcfStatus, setVcfStatus] = useState<{
    kind: 'success' | 'error'
    message: string
  } | null>(null)

  const headingRef = useRef<HTMLHeadingElement>(null)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const deleteButtonRef = useRef<HTMLButtonElement>(null)
  const cancelDeleteRef = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)

  useEffect(() => {
    if (isEditing) {
      headingRef.current?.focus()
    } else if (wasEditing.current) {
      editButtonRef.current?.focus()
    }

    wasEditing.current = isEditing
  }, [isEditing])

  useEffect(() => {
    if (active) headingRef.current?.focus()
  }, [active])

  const openDeleteConfirm = useCallback(() => {
    setActionError(null)
    setConfirmingDelete(true)
  }, [])

  const cancelDelete = useCallback(() => {
    setConfirmingDelete(false)
    setActionError(null)
    deleteButtonRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!confirmingDelete) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setConfirmingDelete(false)
      setActionError(null)
      deleteButtonRef.current?.focus()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmingDelete])

  useEffect(() => {
    if (confirmingDelete) cancelDeleteRef.current?.focus()
  }, [confirmingDelete])

  const name = contactDisplayName(contact.fields)
  const prefix = asText(contact.fields.prefix).trim()
  const credentials = asText(contact.fields.credentials).trim()
  const title = name === '' ? 'Unnamed contact' : name
  const displayTitle =
    name === ''
      ? 'Unnamed contact'
      : `${[prefix, name].filter(Boolean).join(' ')}${credentials !== '' ? `, ${credentials}` : ''}`
  const role = contactDisplayRole(contact.fields)
  const company = asText(contact.fields.company).trim()
  const subtitle = [role, company !== '' && company !== name ? company : '']
    .filter(Boolean)
    .join(' · ')
  const initials = contactInitials(contact.fields)
  const isFav = contact.favorite === true
  const tags = contact.tags ?? []

  const phone = asText(contact.fields.phone).trim()
  const telHref = phone !== '' ? `tel:${phone.replace(/[^\d+]/g, '')}` : null
  const waDigits = phone !== '' ? buildWhatsAppDigits(phone) : null
  const email = asText(contact.fields.email).trim()
  const website = asText(contact.fields.website).trim()
  const websiteHref =
    website !== ''
      ? /^[a-z][a-z0-9+.-]*:/i.test(website)
        ? website
        : `https://${website}`
      : null

  const groupedFields = useMemo(
    () =>
      CONTACT_FIELD_GROUPS.map((group) => ({
        group,
        defs: CONTACT_FIELD_DEFS.filter(
          (def) =>
            def.group === group.id && asText(contact.fields[def.key]).trim() !== '',
        ),
      })).filter((entry) => entry.defs.length > 0),
    [contact.fields],
  )

  const rawText = contact.ocr.rawText.trim()

  const handleSave = async (
    fields: ContactFields,
    meta: { favorite: boolean; tags: string[] },
  ) => {
    setIsBusy(true)
    setActionError(null)

    const error = await onSave(fields, meta)

    setIsBusy(false)

    if (error !== null) {
      setActionError(error)
      return
    }

    setIsEditing(false)
    setNotice('Changes saved.')
  }

  const handleDelete = async () => {
    setIsBusy(true)
    setActionError(null)

    const error = await onDelete()

    setIsBusy(false)

    if (error !== null) {
      setActionError(error)
      return
    }
  }

  const handleVcfExport = async () => {
    setVcfStatus(null)

    try {
      const result = await exportContactsToVcf({
        contacts: [contact],
        scope: 'all',
        label: name,
      })

      setVcfStatus({
        kind: 'success',
        message:
          result.delivery === 'cancelled'
            ? 'Export cancelled, so nothing was saved. Select export again to try once more.'
            : result.delivery === 'shared'
              ? `Shared as ${result.fileName}. Choose Contacts or Save to Files.`
              : `${result.fileName} downloaded.`,
      })
    } catch (error) {
      setVcfStatus({
        kind: 'error',
        message:
          error instanceof Error && error.message !== ''
            ? error.message
            : 'The contact file could not be created. Please try again.',
      })
    }
  }

  return (
    <div className="screen">
      <button
        type="button"
        className="back-link"
        onClick={onBack}
        disabled={isBusy}
      >
        <ChevronLeftIcon />
        All contacts
      </button>

      <header className="panel detail-hero">
        <div className="detail-hero__top">
          <span className="detail-hero__avatar" aria-hidden="true">
            {initials}
          </span>
          <div className="detail-hero__info">
            <h1 className="screen__heading" ref={headingRef} tabIndex={-1}>
              {displayTitle}
            </h1>
            {subtitle !== '' && <p className="detail-hero__subtitle">{subtitle}</p>}
            <p className="screen__lede">
              {formatRelativeSave(contact.createdAt, contact.updatedAt)}
            </p>
          </div>
          {onToggleFavorite && (
            <button
              type="button"
              className={`detail-hero__star ${
                isFav ? 'detail-hero__star--active' : ''
              }`}
              onClick={onToggleFavorite}
              aria-label={isFav ? `Unstar ${title}` : `Star ${title}`}
              aria-pressed={isFav}
            >
              <StarIcon filled={isFav} />
            </button>
          )}
        </div>

        {tags.length > 0 && (
          <div className="detail-hero__tags">
            {tags.map((tag) => (
              <span key={tag} className="contact-tag-pill">
                {tag}
              </span>
            ))}
          </div>
        )}

        {!isEditing && (
          <div className="detail-quick-bar">
            {telHref !== null && (
              <a className="quick-pill quick-pill--primary" href={telHref}>
                <PhoneIcon className="button__icon" />
                Call
              </a>
            )}
            {waDigits !== null && (
              <a
                className="quick-pill"
                href={`https://wa.me/${waDigits}`}
                target="_blank"
                rel="noreferrer noopener"
              >
                <MessageIcon className="button__icon" />
                WhatsApp
              </a>
            )}
            {email !== '' && (
              <a className="quick-pill" href={`mailto:${email}`}>
                <MailIcon className="button__icon" />
                Email
              </a>
            )}
            {websiteHref !== null && (
              <a
                className="quick-pill"
                href={websiteHref}
                target="_blank"
                rel="noreferrer noopener"
              >
                <GlobeIcon className="button__icon" />
                Website
              </a>
            )}
            <button
              type="button"
              className="quick-pill"
              onClick={handleVcfExport}
              disabled={isBusy}
            >
              <DownloadIcon className="button__icon" />
              Save to Contacts
            </button>
          </div>
        )}
      </header>

      {actionError !== null && (
        <Callout tone="error" title="That change was not saved" live>
          {actionError}
        </Callout>
      )}

      {notice !== null && !isEditing && (
        <Callout tone="success" title={notice} live>
          <p>The contact list and this page both show the stored version.</p>
        </Callout>
      )}

      {vcfStatus !== null && (
        <Callout
          tone={vcfStatus.kind === 'success' ? 'success' : 'error'}
          title={
            vcfStatus.kind === 'success' ? 'Contact file exported' : 'Export failed'
          }
          live
        >
          <p>{vcfStatus.message}</p>
        </Callout>
      )}

      {isEditing ? (
        <ContactEditor
          key={`${contact.id}:${contact.updatedAt}`}
          contact={contact}
          isBusy={isBusy}
          onCancel={() => {
            setIsEditing(false)
            setActionError(null)
          }}
          onSave={handleSave}
        />
      ) : (
        <>
          {groupedFields.length === 0 ? (
            <Callout tone="warning" title="This contact has no details">
              <p>
                The card could not be read and nothing was typed in. You can add
                the details now.
              </p>
            </Callout>
          ) : (
            groupedFields.map(({ group, defs }) => (
              <section
                className="panel"
                key={group.id}
                aria-labelledby={`detail-${group.id}`}
              >
                <h2 className="section-title" id={`detail-${group.id}`}>
                  {group.title}
                </h2>

                <dl className="detail-fields">
                  {defs.map((def) => {
                    const icon = fieldIcon(def)

                    return (
                      <div className="detail-fields__row" key={def.key}>
                        <dt className="detail-fields__term">
                          {icon !== null && (
                            <span className="detail-fields__icon" aria-hidden="true">
                              {icon}
                            </span>
                          )}
                          {def.label}
                        </dt>
                        <dd className="detail-fields__value">
                          <FieldValue def={def} value={contact.fields[def.key]} />
                        </dd>
                      </div>
                    )
                  })}
                </dl>
              </section>
            ))
          )}

          <ContactPhoto
            key={contact.id}
            contactId={contact.id}
            contactName={contactDisplayName(contact.fields)}
            loadPhoto={onLoadPhoto}
            onSetPhoto={onSetPhoto}
          />

          {rawText !== '' && (
            <details className="raw-text">
              <summary className="raw-text__summary">
                Text recognised from the card
                {contact.ocr.confidence !== null &&
                  ` · ${Math.round(contact.ocr.confidence)}% confidence`}
              </summary>
              <pre className="raw-text__body">{contact.ocr.rawText}</pre>
              {contact.ocr.processedAt !== '' && (
                <p className="raw-text__meta">
                  Recognised {formatDateTime(contact.ocr.processedAt)}
                </p>
              )}
            </details>
          )}

          {contact.sourceImage !== null && (
            <details className="raw-text">
              <summary className="raw-text__summary">Source card image</summary>
              <dl className="detail-list detail-list--tight">
                <div className="detail-list__row">
                  <dt className="detail-list__term">File</dt>
                  <dd className="detail-list__value">
                    {contact.sourceImage.fileName}
                  </dd>
                </div>
                <div className="detail-list__row">
                  <dt className="detail-list__term">Size</dt>
                  <dd className="detail-list__value">
                    {formatBytes(contact.sourceImage.sizeBytes)}
                  </dd>
                </div>
                {contact.sourceImage.width !== null &&
                  contact.sourceImage.height !== null && (
                    <div className="detail-list__row">
                      <dt className="detail-list__term">Dimensions</dt>
                      <dd className="detail-list__value">
                        {contact.sourceImage.width} × {contact.sourceImage.height}
                      </dd>
                    </div>
                  )}
                <div className="detail-list__row">
                  <dt className="detail-list__term">Captured</dt>
                  <dd className="detail-list__value">
                    {formatDateTime(contact.sourceImage.capturedAt)}
                  </dd>
                </div>
              </dl>
            </details>
          )}

          <div className="detail-actions">
            <button
              type="button"
              className="button-primary"
              ref={editButtonRef}
              onClick={() => {
                setActionError(null)
                setNotice(null)
                setIsEditing(true)
              }}
            >
              <PencilIcon />
              Edit contact
            </button>

            <button
              type="button"
              className="button-secondary"
              onClick={handleVcfExport}
              disabled={isBusy}
            >
              <DownloadIcon />
              Save as vCard
            </button>

            {confirmingDelete ? (
              <div
                className="confirm"
                role="group"
                aria-labelledby="confirm-delete-title"
              >
                <p className="confirm__title" id="confirm-delete-title">
                  Delete {title}?
                </p>
                <p className="confirm__body">
                  This removes the contact from this device. It cannot be undone.
                </p>
                <div className="confirm__actions">
                  <button
                    type="button"
                    className="button-secondary"
                    ref={cancelDeleteRef}
                    onClick={cancelDelete}
                    disabled={isBusy}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="button-danger"
                    onClick={() => void handleDelete()}
                    disabled={isBusy}
                  >
                    <TrashIcon />
                    {isBusy ? 'Deleting…' : 'Delete contact'}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="button-secondary"
                ref={deleteButtonRef}
                onClick={openDeleteConfirm}
                disabled={isBusy}
              >
                <TrashIcon />
                Delete
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function fieldIcon(def: ContactFieldDef) {
  if (def.group === 'work') return <BuildingIcon />
  if (def.group === 'location') return <PinIcon />

  return null
}

function FieldValue({ def, value }: { def: ContactFieldDef; value: string }) {
  const text = value.trim()

  if (text === '') return <span className="detail-fields__empty">Not set</span>

  if (def.type === 'email') {
    return (
      <a className="detail-fields__link" href={`mailto:${text}`}>
        {text}
      </a>
    )
  }

  if (def.type === 'tel') {
    return (
      <a className="detail-fields__link" href={`tel:${text.replace(/[^\d+]/g, '')}`}>
        {text}
      </a>
    )
  }

  if (def.type === 'url') {
    const href = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`

    return (
      <a
        className="detail-fields__link"
        href={href}
        target="_blank"
        rel="noreferrer noopener"
      >
        {toSingleLine(text).replace(/^https?:\/\//, '')}
      </a>
    )
  }

  return <span className="detail-fields__text">{text}</span>
}

type ContactEditorProps = {
  contact: Contact
  isBusy: boolean
  onCancel: () => void
  onSave: (
    fields: ContactFields,
    meta: { favorite: boolean; tags: string[] },
  ) => Promise<void>
}

function ContactEditor({ contact, isBusy, onCancel, onSave }: ContactEditorProps) {
  const [fields, setFields] = useState<ContactFields>(contact.fields)
  const [favorite, setFavorite] = useState(contact.favorite === true)
  const [tags, setTags] = useState<string[]>(contact.tags ?? [])
  const [submitted, setSubmitted] = useState(false)

  const issues = useMemo(() => validateContactFields(fields), [fields])
  const blocked = hasBlockingIssue(issues)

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
  }

  const summaryRef = useRef<HTMLDivElement>(null)

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSubmitted(true)

    if (blocked) {
      queueMicrotask(() => summaryRef.current?.focus())
      return
    }

    void onSave(fields, { favorite, tags })
  }

  return (
    <form
      className="panel review-form"
      onSubmit={handleSubmit}
      noValidate
      aria-busy={isBusy}
    >
      <h2 className="section-title">Edit details</h2>
      <p className="section-note">
        The recognised text and the original card image are preserved.
      </p>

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
      </div>

      {CONTACT_FIELD_GROUPS.map((group) => {
        const defs = CONTACT_FIELD_DEFS.filter((def) => def.group === group.id)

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

      <div className="review-actions">
        <button
          type="submit"
          className="button-primary"
          disabled={isBusy}
        >
          <CheckIcon />
          {isBusy ? 'Saving…' : 'Save changes'}
        </button>
        <button
          type="button"
          className="button-secondary"
          onClick={onCancel}
          disabled={isBusy}
        >
          Cancel
        </button>
      </div>
    </form>
  )
}
