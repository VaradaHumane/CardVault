import { useCallback, useEffect, useState } from 'react'
import {
  OCR_PREPARE_SIZE_LABEL,
  getOcrAssetStatus,
  prepareOcrAssets,
} from '../lib/ocrAssets'
import type { OcrAssetStatus } from '../lib/ocrAssets'

const STATUS_TEXT: Record<OcrAssetStatus['state'], string> = {
  ready: 'Ready — works offline',
  partial: 'Partly stored',
  missing: 'Not stored yet',
  unsupported: 'Not available in this browser',
}

export function OfflineOcrStatus() {
  const [status, setStatus] = useState<OcrAssetStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  useEffect(() => {
    let cancelled = false

    void getOcrAssetStatus().then((next) => {
      if (!cancelled) setStatus(next)
    })

    return () => {
      cancelled = true
    }
  }, [])

  const handlePrepare = useCallback(async (includeHindi = false) => {
    setBusy(true)
    setError(null)
    setProgress(null)

    try {
      setStatus(
        await prepareOcrAssets(
          (done, total) => setProgress({ done, total }),
          { includeHindi },
        ),
      )
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'The text recognition files could not be downloaded.',
      )
    } finally {
      setBusy(false)
    }
  }, [])

  return (
    <>
      <dl className="detail-list">
        <div className="detail-list__row">
          <dt className="detail-list__term">Offline text recognition</dt>
          <dd className="detail-list__value" role="status">
            {status === null ? 'Checking…' : STATUS_TEXT[status.state]}
          </dd>
        </div>
        <div className="detail-list__row">
          <dt className="detail-list__term">Hindi (हिन्दी) offline pack</dt>
          <dd className="detail-list__value">
            {status === null
              ? 'Checking…'
              : status.hindiCached
                ? 'Ready — works offline'
                : 'Not downloaded (1.3 MB)'}
          </dd>
        </div>
      </dl>

      {busy && progress !== null && (
        <p className="note" role="status">
          Downloaded {progress.done} of {progress.total} recognition files…
        </p>
      )}

      {status === null ? (
        <p className="note">Checking what is stored on this device…</p>
      ) : status.state === 'ready' ? (
        <>
          <p className="note">
            The English recognition engine is stored on this device, so scanning
            works with no connection.
          </p>
          {!status.hindiCached && (
            <div className="export-actions">
              <button
                type="button"
                className="button-secondary"
                onClick={() => void handlePrepare(true)}
                disabled={busy}
              >
                {busy ? 'Downloading…' : 'Also download Hindi pack (1.3 MB)'}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="note">
            Scanning a card needs the recognition engine and English language model
            ({OCR_PREPARE_SIZE_LABEL}). Download once so scanning works offline.
          </p>
          <div className="export-actions">
            <button
              type="button"
              className="button-primary"
              onClick={() => void handlePrepare(false)}
              disabled={busy || status?.state === 'unsupported'}
            >
              {busy ? 'Preparing…' : 'Prepare for offline use'}
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={() => void handlePrepare(true)}
              disabled={busy || status?.state === 'unsupported'}
            >
              {busy ? 'Preparing…' : 'Prepare English + Hindi offline'}
            </button>
          </div>
          {status?.state === 'unsupported' && (
            <p className="note">
              This browser does not store files for offline use. Scans will still
              work, but only while connected.
            </p>
          )}
        </>
      )}

      {error !== null && (
        <p className="note note--error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
