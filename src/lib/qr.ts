import jsQR from 'jsqr'
import type { ContactFields } from '../types/contact'
import { emptyContactFields } from '../types/contact'

export interface QrDecodeResult {
  rawValue: string
  fields: Partial<ContactFields>
}

function unescapeVCardText(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim()
}

function unfoldVCardLines(raw: string): string[] {
  const unfolded = raw.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '')
  return unfolded.split(/\r?\n/).filter((line) => line.trim() !== '')
}

function assignQrPhone(fields: Partial<ContactFields>, value: string): void {
  const cleaned = value.trim()
  if (cleaned === '') return
  if (!fields.phone) {
    fields.phone = cleaned
  } else if (!fields.alternatePhone && fields.phone !== cleaned) {
    fields.alternatePhone = cleaned
  }
}

function assignUrl(fields: Partial<ContactFields>, rawUrl: string): void {
  const cleaned = rawUrl.trim()
  if (cleaned === '') return
  if (/linkedin\.com/i.test(cleaned)) {
    if (!fields.linkedin) fields.linkedin = cleaned
  } else if (!fields.website) {
    fields.website = cleaned
  }
}

/**
 * Parses one or more VCARD blocks into ContactFields records.
 * Shared between QR code decoding and `.vcf` file import.
 */
export function parseVcfText(rawVcf: string): ContactFields[] {
  const blocks = rawVcf.match(/BEGIN:VCARD[\s\S]*?END:VCARD/gi)
  if (!blocks) return []

  const contacts: ContactFields[] = []

  for (const block of blocks) {
    const fields = emptyContactFields()
    const lines = unfoldVCardLines(block)
    let preferredPhone = ''
    const otherPhones: string[] = []

    for (const line of lines) {
      const colonIndex = line.indexOf(':')
      if (colonIndex === -1) continue

      const left = line.slice(0, colonIndex)
      const valueRaw = line.slice(colonIndex + 1)
      const parts = left.split(';')
      const propName = parts[0].replace(/^item\d+\./i, '').toUpperCase()
      const paramStr = parts.slice(1).join(';').toUpperCase()

      if (propName === 'FN') {
        fields.fullName = unescapeVCardText(valueRaw)
      } else if (propName === 'N') {
        const [family = '', given = '', additional = '', prefix = '', suffix = ''] = valueRaw
          .split(';')
          .map(unescapeVCardText)
        if (!fields.prefix && prefix) fields.prefix = prefix
        if (!fields.firstName && given) fields.firstName = given
        if (!fields.lastName && family) fields.lastName = family
        if (!fields.credentials && suffix) fields.credentials = suffix
        if (!fields.fullName) {
          const joined = [given, additional, family].filter(Boolean).join(' ')
          if (joined) fields.fullName = joined
        }
      } else if (propName === 'ORG') {
        const [org = '', dept = ''] = valueRaw.split(';').map(unescapeVCardText)
        if (!fields.company && org) fields.company = org
        if (!fields.department && dept) fields.department = dept
      } else if (propName === 'TITLE') {
        if (!fields.designation) fields.designation = unescapeVCardText(valueRaw)
      } else if (propName === 'TEL') {
        const tel = unescapeVCardText(valueRaw)
        if (tel !== '') {
          if (
            preferredPhone === '' &&
            (paramStr.includes('CELL') || paramStr.includes('PREF')) &&
            !paramStr.includes('FAX')
          ) {
            preferredPhone = tel
          } else {
            otherPhones.push(tel)
          }
        }
      } else if (propName === 'EMAIL') {
        if (!fields.email) fields.email = unescapeVCardText(valueRaw)
      } else if (propName === 'URL') {
        assignUrl(fields, unescapeVCardText(valueRaw))
      } else if (propName === 'ADR') {
        // PO;Ext;Street;City;State;Postal;Country
        const comps = valueRaw.split(';').map(unescapeVCardText)
        const streetParts = [comps[1], comps[2]].filter(Boolean).join(', ')
        const postal = comps[5] ?? ''
        const fullStreet = [streetParts, postal].filter(Boolean).join(', ')
        if (!fields.address && fullStreet) fields.address = fullStreet
        if (!fields.city && comps[3]) fields.city = comps[3]
        if (!fields.state && comps[4]) fields.state = comps[4]
        if (!fields.country && comps[6]) fields.country = comps[6]
      } else if (propName === 'NOTE') {
        const note = unescapeVCardText(valueRaw)
        if (note) {
          fields.notes = fields.notes ? `${fields.notes}\n${note}` : note
        }
      }
    }

    if (preferredPhone !== '') {
      fields.phone = preferredPhone
      for (const p of otherPhones) {
        if (p !== preferredPhone && !fields.alternatePhone) {
          fields.alternatePhone = p
        }
      }
    } else {
      for (const p of otherPhones) assignQrPhone(fields, p)
    }

    if (
      fields.fullName === '' &&
      (fields.firstName !== '' || fields.lastName !== '')
    ) {
      fields.fullName = [fields.firstName, fields.lastName].filter(Boolean).join(' ')
    }

    const hasUseful =
      fields.fullName !== '' ||
      fields.company !== '' ||
      fields.email !== '' ||
      fields.phone !== ''

    if (hasUseful) contacts.push(fields)
  }

  return contacts
}

function parseMecard(raw: string): Partial<ContactFields> {
  const fields: Partial<ContactFields> = {}
  const body = raw.replace(/^MECARD:/i, '')
  const entries = body.split(';')

  for (const entry of entries) {
    const idx = entry.indexOf(':')
    if (idx === -1) continue
    const key = entry.slice(0, idx).toUpperCase().trim()
    const val = entry.slice(idx + 1).trim()
    if (!val) continue

    if (key === 'N') {
      const [last = '', first = ''] = val.split(',').map((s) => s.trim())
      if (first) fields.firstName = first
      if (last) fields.lastName = last
      fields.fullName = [first, last].filter(Boolean).join(' ') || val
    } else if (key === 'ORG') {
      fields.company = val
    } else if (key === 'TITLE') {
      fields.designation = val
    } else if (key === 'TEL') {
      assignQrPhone(fields, val)
    } else if (key === 'EMAIL') {
      fields.email = val
    } else if (key === 'URL') {
      assignUrl(fields, val)
    } else if (key === 'ADR') {
      fields.address = val
    } else if (key === 'NOTE') {
      fields.notes = val
    }
  }

  return fields
}

export function parseQrPayload(rawValue: string): QrDecodeResult | null {
  const trimmed = rawValue.trim()
  if (trimmed === '') return null

  if (/BEGIN:VCARD/i.test(trimmed)) {
    const parsed = parseVcfText(trimmed)
    if (parsed.length > 0) {
      return { rawValue: trimmed, fields: parsed[0] }
    }
  }

  if (/^MECARD:/i.test(trimmed)) {
    const fields = parseMecard(trimmed)
    if (Object.keys(fields).length > 0) {
      return { rawValue: trimmed, fields }
    }
  }

  if (/^mailto:/i.test(trimmed)) {
    return {
      rawValue: trimmed,
      fields: { email: trimmed.replace(/^mailto:/i, '').split('?')[0] },
    }
  }

  if (/^tel:/i.test(trimmed)) {
    return {
      rawValue: trimmed,
      fields: { phone: trimmed.replace(/^tel:/i, '') },
    }
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const fields: Partial<ContactFields> = {}
    assignUrl(fields, trimmed)
    return { rawValue: trimmed, fields }
  }

  return null
}

/**
 * Attempts to locate and decode a QR code from a prepared card canvas.
 * Downscales to at most 1200px for fast scanning and checks inverted polarity too.
 */
export function decodeQrFromCanvas(canvas: HTMLCanvasElement): QrDecodeResult | null {
  const maxDim = 1200
  const longest = Math.max(canvas.width, canvas.height)
  if (longest === 0) return null

  const scale = longest > maxDim ? maxDim / longest : 1
  const width = Math.max(1, Math.round(canvas.width * scale))
  const height = Math.max(1, Math.round(canvas.height * scale))

  const probe = document.createElement('canvas')
  probe.width = width
  probe.height = height
  const ctx = probe.getContext('2d')
  if (ctx === null) return null

  ctx.drawImage(canvas, 0, 0, width, height)
  const imageData = ctx.getImageData(0, 0, width, height)

  const decoded = jsQR(imageData.data, width, height, {
    inversionAttempts: 'attemptBoth',
  })

  if (decoded === null || decoded.data.trim() === '') return null

  return parseQrPayload(decoded.data)
}
