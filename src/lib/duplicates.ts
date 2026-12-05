import type { Contact, ContactFields } from '../types/contact'
import { asText } from './text'

function normalizeEmail(value: string): string {
  return asText(value).trim().toLowerCase()
}

function normalizePhoneTail(value: string): string {
  const digits = asText(value).replace(/\D/g, '')
  if (digits.length < 7) return ''
  // Comparing the last 10 digits matches "+91 98765 43210" with "9876543210"
  // or "09876543210" while avoiding false matches on short strings.
  return digits.length > 10 ? digits.slice(-10) : digits
}

/**
 * Finds existing contacts that appear to represent the same person/company
 * based on email, phone number, or exact full name + company.
 */
export function findDuplicateContacts(
  fields: ContactFields,
  existing: readonly Contact[],
  excludeId?: string,
): Contact[] {
  const targetEmail = normalizeEmail(fields.email)
  const targetPhones = [
    normalizePhoneTail(fields.phone),
    normalizePhoneTail(fields.alternatePhone),
  ].filter((p) => p !== '')
  const targetName = asText(fields.fullName).trim().toLowerCase()
  const targetCompany = asText(fields.company).trim().toLowerCase()

  return existing.filter((candidate) => {
    if (excludeId !== undefined && candidate.id === excludeId) return false

    const candEmail = normalizeEmail(candidate.fields.email)
    if (targetEmail !== '' && candEmail !== '' && targetEmail === candEmail) {
      return true
    }

    if (targetPhones.length > 0) {
      const candPhones = [
        normalizePhoneTail(candidate.fields.phone),
        normalizePhoneTail(candidate.fields.alternatePhone),
      ].filter((p) => p !== '')

      if (targetPhones.some((tp) => candPhones.includes(tp))) {
        return true
      }
    }

    if (
      targetName !== '' &&
      targetCompany !== '' &&
      asText(candidate.fields.fullName).trim().toLowerCase() === targetName &&
      asText(candidate.fields.company).trim().toLowerCase() === targetCompany
    ) {
      return true
    }

    return false
  })
}
