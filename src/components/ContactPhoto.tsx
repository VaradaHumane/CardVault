import { useCallback, useEffect, useRef, useState } from 'react'
import { ImageIcon, TrashIcon } from './Icon'
import {
  describePrepareFailure,
  encodePreparedImage,
  formatBytes,
  getImageFileError,
  IMAGE_ACCEPT_ATTRIBUTE,
  prepareImageForOcr,
} from '../lib/image'

type ContactPhotoProps = {
  contactId: string
  /**
   * Used in the image description.
   *
   * Without it the only text available is the byte size, and "the scanned card,
   * 2.5 KB" tells a screen reader user nothing about which contact they are
   * looking at.
   */
  contactName: string
  /** Reads the stored photo. Resolves null when the contact has none. */
  loadPhoto: (contactId: string) => Promise<Blob | null>
  /**
   * Replaces the stored photo, or removes it when given null. Resolves with null
   * on success or a message to show on failure.
   */
  onSetPhoto: (contactId: string, blob: Blob | null) => Promise<string | null>
}

/**
 * Validates and re-encodes a chosen image into the stored format.
 *
 * Split out so the caller gets one result object with the two failure modes
 * named, rather than a partially assigned variable.
 */
async function prepareStoredPhoto(
  file: File,
): Promise<{ blob: Blob } | { blob: null } | { error: string }> {
  try {
    const encoded = await encodePreparedImage(await prepareImageForOcr(file))

    return encoded === null ? { blob: null } : { blob: encoded }
  } catch (cause) {
    return { error: describePrepareFailure(cause) }
  }
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; url: string; bytes: number }
  | { status: 'absent' }
  | { status: 'error'; message: string }

/**
 * Shows the contact's stored card photo and lets it be replaced or removed.
 *
 * The photo is fetched by id rather than passed in, because the bytes live in a
 * separate object store and keeping them out of the contact record is what stops
 * every export and every list render from reading megabytes of JPEG.
 *
 * Object URLs are created here and revoked on every change and on unmount. They
 * pin the underlying blob in memory until revoked, so a detail screen opened
 * repeatedly without cleanup is a slow leak on exactly the low-memory devices
 * that most need to store photos at all.
 */
export function ContactPhoto({
  contactId,
  contactName,
  loadPhoto,
  onSetPhoto,
}: ContactPhotoProps) {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [confirmingRemove, setConfirmingRemove] = useState(false)
  const [isZoomed, setIsZoomed] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const zoomButtonRef = useRef<HTMLButtonElement>(null)
  const zoomDialogRef = useRef<HTMLDialogElement>(null)

  /**
   * Guards against a stale write. A slow replace that resolves after the user
   * has moved on would otherwise overwrite a newer choice.
   */
  const writeTokenRef = useRef(0)

  /**
   * Reads the photo and puts it on show.
   *
   * Deliberately does not reset the other fields here. The parent remounts this
   * component on `contact.id`, so a change of contact already arrives with a
   * clean slate, and resetting inside this effect would mean setting state
   * before the first await, which cascades an extra render.
   */
  const load = useCallback(
    async (id: string) => {
      const token = ++writeTokenRef.current

      try {
        const blob = await loadPhoto(id)

        // A newer load already started, or the component moved on.
        if (token !== writeTokenRef.current) return

        if (blob === null) {
          setState({ status: 'absent' })
          return
        }

        setState({
          status: 'ready',
          url: URL.createObjectURL(blob),
          bytes: blob.size,
        })
      } catch (cause) {
        if (token !== writeTokenRef.current) return

        setState({
          status: 'error',
          message:
            cause instanceof Error && cause.message !== ''
              ? cause.message
              : 'The photo could not be read from this device.',
        })
      }
    },
    [loadPhoto],
  )

  // Re-read whenever the open contact changes. `load` owns the cleanup of any
  // URL it created, so the revoking happens exactly once per object URL.
  /*
   * Tracks which contact has already been read, so the effect skips the work on
   * re-renders. Keyed by id rather than a boolean: a boolean would quietly stop
   * reloading if the parent ever stopped remounting on `contact.id`, and the
   * symptom would be a detail screen showing the previous contact's photo.
   */
  const loadedIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (loadedIdRef.current === contactId) return

    loadedIdRef.current = contactId
    void load(contactId)
  }, [contactId, load])

  /*
   * Revokes the object URL for whatever is currently on show, on unmount and
   * whenever it is replaced. This is the only thing keeping the blob from being
   * pinned in memory for the lifetime of the page.
   */
  useEffect(() => {
    if (state.status !== 'ready') return

    return () => URL.revokeObjectURL(state.url)
  }, [state])

  useEffect(() => {
    const dialog = zoomDialogRef.current

    if (dialog === null) return

    if (isZoomed && !dialog.open) {
      // Native dialog gives focus trapping, Escape, and inert background for
      // free, which a hand-rolled overlay would have to reimplement.
      dialog.showModal()
      return
    }

    if (!isZoomed && dialog.open) {
      dialog.close()

      // Return focus to the control that opened it.
      zoomButtonRef.current?.focus()
    }
  }, [isZoomed])

  const handleReplace = useCallback(
    async (file: File | null) => {
      const selectionError = getImageFileError(file)

      if (selectionError !== null) {
        setError(selectionError)
        setNotice(null)
        return
      }

      const candidate = file as File

      setError(null)
      setNotice(null)
      setIsBusy(true)

      /*
       * Reused rather than storing the file bytes as-is, so a replacement is
       * held to the same 20 MB and 80 megapixel limits as a scan and lands in
       * the same format. Without this a user could sidestep the pixel guard
       * through the replace button and store something the app refuses to scan.
       */
      const outcome = await prepareStoredPhoto(candidate)

      if ('error' in outcome) {
        setIsBusy(false)
        setError(outcome.error)
        return
      }

      if (outcome.blob === null) {
        setIsBusy(false)
        setError('That image could not be stored on this device.')
        return
      }

      const failure = await onSetPhoto(contactId, outcome.blob)

      setIsBusy(false)

      if (failure !== null) {
        setError(failure)
        return
      }

      setNotice('Photo replaced.')
      await load(contactId)
    },
    [contactId, load, onSetPhoto],
  )

  const handleRemove = useCallback(async () => {
    setIsBusy(true)
    setError(null)

    const failure = await onSetPhoto(contactId, null)

    setIsBusy(false)

    if (failure !== null) {
      setError(failure)
      return
    }

    setNotice('Photo removed. The contact and its details are untouched.')
    setConfirmingRemove(false)
    await load(contactId)
  }, [contactId, load, onSetPhoto])

  const openZoom = useCallback(() => {
    setError(null)
    setIsZoomed(true)
  }, [])

  const closeZoom = useCallback(() => {
    setIsZoomed(false)
  }, [])

  return (
    <section className="photo" aria-labelledby="photo-heading">
      <h3 className="photo__heading" id="photo-heading">
        Card photo
      </h3>

      {state.status === 'loading' && (
        <p className="photo__loading" role="status">
          Loading the photo from this device…
        </p>
      )}

      {state.status === 'error' && (
        <p className="photo__error" role="alert">
          {state.message}
        </p>
      )}

      {state.status === 'absent' && (
        <p className="photo__hint">
          No photo is saved with this contact. Add one if you want to keep the
          card itself.
        </p>
      )}

      {state.status === 'ready' && (
        <>
          <button
            type="button"
            className="photo__frame"
            ref={zoomButtonRef}
            onClick={openZoom}
            aria-haspopup="dialog"
          >
            <img
              className="photo__image"
              src={state.url}
              alt={`The scanned card for ${contactName}, ${formatBytes(
                state.bytes,
              )}, stored on this device`}
            />
            <span className="photo__zoom-hint">View full size</span>
          </button>

          <p className="photo__meta">Stored on this device only · {formatBytes(state.bytes)}</p>

          <dialog
            className="photo__dialog"
            ref={zoomDialogRef}
            onClose={closeZoom}
            onClick={(event) => {
              // Clicking the backdrop closes; clicks inside the figure do not.
              if (event.target === event.currentTarget) closeZoom()
            }}
            aria-label="Card photo, full size"
          >
            <figure className="photo__figure">
              <img className="photo__image photo__image--full" src={state.url} alt="" />
              <figcaption className="photo__caption">
                Card photo · stored on this device only
              </figcaption>
            </figure>
            <button type="button" className="button-secondary" onClick={closeZoom}>
              Close
            </button>
          </dialog>
        </>
      )}

      {error !== null && (
        <p className="photo__error" role="alert">
          {error}
        </p>
      )}

      {notice !== null && (
        <p className="photo__notice" role="status">
          {notice}
        </p>
      )}

      <div className="photo__actions">
        <input
          ref={fileInputRef}
          className="photo__input"
          type="file"
          accept={IMAGE_ACCEPT_ATTRIBUTE}
          onChange={(event) => {
            const picked = event.target.files?.[0] ?? null

            // Reset first so re-picking the same file fires another change event.
            event.target.value = ''
            void handleReplace(picked)
          }}
          disabled={isBusy}
        />

        <button
          type="button"
          className="button-secondary"
          onClick={() => fileInputRef.current?.click()}
          disabled={isBusy}
        >
          <ImageIcon className="button__icon" />
          {state.status === 'ready' ? 'Replace photo' : 'Add photo'}
        </button>

        {state.status === 'ready' &&
          (confirmingRemove ? (
            <span className="photo__confirm">
              <span className="photo__confirm-text">Remove the photo?</span>
              <button
                type="button"
                className="button-danger"
                onClick={() => void handleRemove()}
                disabled={isBusy}
              >
                <TrashIcon className="button__icon" />
                Remove
              </button>
              <button
                type="button"
                className="button-ghost"
                onClick={() => setConfirmingRemove(false)}
                disabled={isBusy}
              >
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="button-ghost"
              onClick={() => {
                setError(null)
                setNotice(null)
                setConfirmingRemove(true)
              }}
              disabled={isBusy}
            >
              <TrashIcon className="button__icon" />
              Remove
            </button>
          ))}
      </div>
    </section>
  )
}
