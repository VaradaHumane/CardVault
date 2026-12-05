import { useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { CardRotation, NormalizedCropRect } from '../lib/image'
import { CropIcon, RotateRightIcon } from './Icon'

type CardCropperProps = {
  imageUrl: string
  fileName: string
  fileSizeLabel: string
  rotationDeg: CardRotation
  crop: NormalizedCropRect | null
  onRotate: () => void
  onChangeCrop: (next: NormalizedCropRect | null) => void
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se'

const DEFAULT_CROP: NormalizedCropRect = {
  x: 0.06,
  y: 0.12,
  width: 0.88,
  height: 0.76,
}

const MIN_CROP_SIZE = 0.18

/**
 * Lightweight crop & rotate control for the Scan preview stage.
 *
 * Rotation is shown visually in CSS and applied cleanly in `prepareImageForOcr`.
 * When cropping is enabled, drag corners or the frame to exclude desk clutter
 * around the card before OCR runs.
 */
export function CardCropper({
  imageUrl,
  fileName,
  fileSizeLabel,
  rotationDeg,
  crop,
  onRotate,
  onChangeCrop,
}: CardCropperProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    handle: DragHandle
    startX: number
    startY: number
    initial: NormalizedCropRect
  } | null>(null)
  const [dragging, setDragging] = useState(false)

  const handlePointerDown = (
    handle: DragHandle,
    event: ReactPointerEvent<HTMLElement>,
  ) => {
    if (crop === null) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      handle,
      startX: event.clientX,
      startY: event.clientY,
      initial: crop,
    }
    setDragging(true)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const active = dragRef.current
    const box = stageRef.current?.getBoundingClientRect()
    if (!active || !box || box.width === 0 || box.height === 0) return

    const screenDx = event.clientX - active.startX
    const screenDy = event.clientY - active.startY

    // Map screen pointer delta into the unrotated image's 0..1 coordinates.
    let dx: number
    let dy: number
    if (rotationDeg === 0) {
      dx = screenDx / box.width
      dy = screenDy / box.height
    } else if (rotationDeg === 90) {
      dx = screenDy / box.height
      dy = -screenDx / box.width
    } else if (rotationDeg === 180) {
      dx = -screenDx / box.width
      dy = -screenDy / box.height
    } else {
      dx = -screenDy / box.height
      dy = screenDx / box.width
    }

    const orig = active.initial
    let next = { ...orig }

    if (active.handle === 'move') {
      next.x = Math.min(1 - orig.width, Math.max(0, orig.x + dx))
      next.y = Math.min(1 - orig.height, Math.max(0, orig.y + dy))
    } else {
      let left = orig.x
      let top = orig.y
      let right = orig.x + orig.width
      let bottom = orig.y + orig.height

      if (active.handle.includes('w')) {
        left = Math.min(right - MIN_CROP_SIZE, Math.max(0, orig.x + dx))
      }
      if (active.handle.includes('e')) {
        right = Math.max(left + MIN_CROP_SIZE, Math.min(1, orig.x + orig.width + dx))
      }
      if (active.handle.includes('n')) {
        top = Math.min(bottom - MIN_CROP_SIZE, Math.max(0, orig.y + dy))
      }
      if (active.handle.includes('s')) {
        bottom = Math.max(top + MIN_CROP_SIZE, Math.min(1, orig.y + orig.height + dy))
      }

      next = {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      }
    }

    onChangeCrop(next)
  }

  const handlePointerUp = () => {
    dragRef.current = null
    setDragging(false)
  }

  return (
    <div className="cropper">
      <div className="cropper__toolbar">
        <button type="button" className="button-secondary cropper__tool" onClick={onRotate}>
          <RotateRightIcon className="button__icon" />
          Rotate {rotationDeg > 0 ? `(${rotationDeg}°)` : '90°'}
        </button>

        <button
          type="button"
          className="button-secondary cropper__tool"
          aria-pressed={crop !== null}
          onClick={() => onChangeCrop(crop === null ? DEFAULT_CROP : null)}
        >
          <CropIcon className="button__icon" />
          {crop !== null ? 'Full image' : 'Crop card'}
        </button>
      </div>

      <figure className="card-preview">
        <div className="cropper__viewport">
          <div
            ref={stageRef}
            className="cropper__stage"
            style={{
              transform: rotationDeg === 0 ? undefined : `rotate(${rotationDeg}deg)`,
            }}
          >
            <img
              className="card-preview__image cropper__image"
              src={imageUrl}
              alt="The business card you selected, ready to be read"
              draggable={false}
            />

            {crop !== null && (
              <div
                className={`cropper__box ${dragging ? 'cropper__box--dragging' : ''}`}
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.width * 100}%`,
                  height: `${crop.height * 100}%`,
                }}
                onPointerDown={(e) => handlePointerDown('move', e)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                role="region"
                aria-label="Card crop frame"
              >
                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                  <span
                    key={corner}
                    className={`cropper__handle cropper__handle--${corner}`}
                    onPointerDown={(e) => handlePointerDown(corner, e)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <figcaption className="card-preview__caption">
          {fileName} · {fileSizeLabel}
          {crop !== null && ' · Drag corners to frame the card'}
        </figcaption>
      </figure>
    </div>
  )
}
