/**
 * Predefined & custom designations dictionary and matcher.
 *
 * Cards are cross-checked against this list (longest / multi-word titles
 * first, with abbreviation expansion and mild OCR typo tolerance) so
 * "Asst. Manager", "Assistant Manager", "Dy. General Manager", etc. are
 * reliably detected and stored cleanly even when OCR drops a letter.
 */

const CUSTOM_DESIGNATIONS_KEY = 'cardvault-custom-designations'

export const PREDEFINED_DESIGNATIONS: readonly string[] = [
  // Executive & Board
  'Chairman & Managing Director',
  'Chief Executive Officer',
  'Chief Operating Officer',
  'Chief Financial Officer',
  'Chief Technology Officer',
  'Chief Information Officer',
  'Chief Marketing Officer',
  'Chief Human Resources Officer',
  'Chief Information Security Officer',
  'Chief Business Officer',
  'Chief Revenue Officer',
  'Chief Product Officer',
  'Chief Commercial Officer',
  'Managing Director',
  'Executive Director',
  'Whole-Time Director',
  'Independent Director',
  'Joint Managing Director',
  'Non-Executive Director',
  'Vice Chairman',
  'Managing Partner',
  'Senior Partner',
  'Co-Founder',
  'Chairman',
  'Chairwoman',
  'Founder',
  'Proprietor',
  'Partner',
  'President',
  'Senior Vice President',
  'Executive Vice President',
  'Assistant Vice President',
  'Vice President',
  'Director',

  // General & Senior Management
  'Deputy General Manager',
  'Assistant General Manager',
  'Joint General Manager',
  'General Manager',
  'Country Head',
  'Business Head',
  'Division Head',
  'Department Head',
  'Branch Head',
  'Unit Head',
  'Plant Head',
  'Head of Sales',
  'Head of Marketing',
  'Head of Operations',
  'Head of Engineering',
  'Head of Finance',
  'Head of HR',
  'Head of Business Development',

  // Management Hierarchy (ordered longest-first inside matching)
  'Business Development Manager',
  'Key Account Manager',
  'Client Relationship Manager',
  'Customer Success Manager',
  'Supply Chain Manager',
  'Regional Sales Manager',
  'Area Sales Manager',
  'Zonal Sales Manager',
  'Territory Sales Manager',
  'National Sales Manager',
  'Senior Project Manager',
  'Senior Product Manager',
  'Assistant Manager',
  'Deputy Manager',
  'Associate Manager',
  'Senior Manager',
  'Project Manager',
  'Product Manager',
  'Program Manager',
  'Account Manager',
  'Sales Manager',
  'Marketing Manager',
  'Operations Manager',
  'Finance Manager',
  'Accounts Manager',
  'HR Manager',
  'Purchase Manager',
  'Procurement Manager',
  'Logistics Manager',
  'Quality Manager',
  'Production Manager',
  'Plant Manager',
  'Branch Manager',
  'Store Manager',
  'Facility Manager',
  'Office Manager',
  'Relationship Manager',
  'Portfolio Manager',
  'Wealth Manager',
  'Regional Manager',
  'Zonal Manager',
  'Area Manager',
  'Territory Manager',
  'Manager',

  // Executives, Officers & Leads
  'Business Development Executive',
  'Senior Executive',
  'Sales Executive',
  'Marketing Executive',
  'Account Executive',
  'Accounts Executive',
  'Operations Executive',
  'HR Executive',
  'Admin Executive',
  'Executive',
  'Chief Compliance Officer',
  'Compliance Officer',
  'Technical Officer',
  'Administrative Officer',
  'Senior Officer',
  'Officer',
  'Engineering Lead',
  'Tech Lead',
  'Team Lead',
  'Lead Engineer',

  // Engineering, IT & Product
  'Principal Architect',
  'Solutions Architect',
  'Software Architect',
  'Principal Engineer',
  'Senior Software Engineer',
  'Software Engineer',
  'Senior Engineer',
  'Project Engineer',
  'Site Engineer',
  'Civil Engineer',
  'Mechanical Engineer',
  'Electrical Engineer',
  'Quality Engineer',
  'Design Engineer',
  'Service Engineer',
  'Engineer',
  'Senior Developer',
  'Full Stack Developer',
  'Web Developer',
  'Developer',
  'UI/UX Designer',
  'Product Designer',
  'Graphic Designer',
  'Interior Designer',
  'Architect',
  'Designer',

  // Consulting, Finance, Legal & Medical (very common on Indian cards)
  'Chartered Accountant',
  'Company Secretary',
  'Management Consultant',
  'Financial Consultant',
  'Tax Consultant',
  'IT Consultant',
  'Property Consultant',
  'Senior Consultant',
  'Principal Consultant',
  'Consultant',
  'Financial Advisor',
  'Investment Advisor',
  'Insurance Advisor',
  'Legal Advisor',
  'Advisor',
  'Senior Analyst',
  'Business Analyst',
  'Financial Analyst',
  'Data Analyst',
  'Analyst',
  'Advocate',
  'Solicitor',
  'Attorney',
  'Physician',
  'Surgeon',
  'Dentist',
  'Dental Surgeon',
  'Orthodontist',
  'Dermatologist',
  'Cardiologist',
  'Pediatrician',
  'Pharmacist',
  'Doctor',
  'Assistant Professor',
  'Associate Professor',
  'Professor',
  'Lecturer',
  'Principal',
  'Dean',

  // Trade, Retail & Field Roles
  'Authorised Distributor',
  'Authorized Distributor',
  'Authorised Dealer',
  'Authorized Dealer',
  'Managing Trustee',
  'Trustee',
  'Supervisor',
  'Superintendent',
  'Coordinator',
  'Specialist',
  'Administrator',
  'Technician',
  'Distributor',
  'Stockist',
  'Dealer',
  'Broker',
  'Real Estate Agent',
  'Contractor',
  'Builder',
  'Developer',
  'Franchisee',
  'Photographer',
  'Journalist',
  'Editor',
  'Trainee',
  'Intern',

  // Common Short Forms / Acronyms
  'CEO', 'COO', 'CFO', 'CTO', 'CIO', 'CMO', 'CHRO', 'CISO', 'CBO',
  'CMD', 'MD', 'SVP', 'EVP', 'AVP', 'VP', 'DGM', 'AGM', 'JGM', 'GM',
  'ASM', 'RSM', 'ZSM', 'TSM', 'BDM', 'BDE', 'PM',
] as const

const ABBREVIATION_RULES: Array<[RegExp, string]> = [
  [/\basst\.?\b/gi, 'assistant'],
  [/\bdy\.?\b/gi, 'deputy'],
  [/\bsr\.?\b/gi, 'senior'],
  [/\bjr\.?\b/gi, 'junior'],
  [/\bmgr\.?\b/gi, 'manager'],
  [/\bexec\.?\b/gi, 'executive'],
  [/\bdir\.?\b/gi, 'director'],
  [/\bgen\.?\b/gi, 'general'],
  [/\bengg\.?\b/gi, 'engineer'],
  [/\bassoc\.?\b/gi, 'associate'],
  [/\bprop\.?\b/gi, 'proprietor'],
  [/\badv\.?\b/gi, 'advocate'],
  [/\bdept\.?\b/gi, 'department'],
]

export function getCustomDesignations(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_DESIGNATIONS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      .map((item) => item.trim())
  } catch {
    return []
  }
}

export function saveCustomDesignations(list: string[]): string[] {
  const deduped: string[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    const cleaned = raw.trim()
    if (cleaned === '') continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(cleaned)
  }

  try {
    localStorage.setItem(CUSTOM_DESIGNATIONS_KEY, JSON.stringify(deduped))
  } catch {
    // Ignore storage errors in restricted environments.
  }

  return deduped
}

export function getAllDesignations(): string[] {
  const custom = getCustomDesignations()
  const seen = new Set(custom.map((d) => d.toLowerCase()))
  const merged = [...custom]
  for (const item of PREDEFINED_DESIGNATIONS) {
    if (!seen.has(item.toLowerCase())) {
      seen.add(item.toLowerCase())
      merged.push(item)
    }
  }
  return merged
}

function normalizeForMatch(value: string): string {
  let text = value
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[.,/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  for (const [pattern, replacement] of ABBREVIATION_RULES) {
    text = text.replace(pattern, replacement)
  }

  return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false

  let i = 0
  let j = 0
  let edits = 0

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1
      j += 1
    } else {
      edits += 1
      if (edits > 1) return false
      if (a.length > b.length) i += 1
      else if (b.length > a.length) j += 1
      else {
        i += 1
        j += 1
      }
    }
  }

  if (i < a.length || j < b.length) edits += 1
  return edits <= 1
}

export interface DesignationMatch {
  /** Canonical designation from the predefined/custom list. */
  canonical: string
  /** Whether the line is mostly/entirely this designation (vs. "Name - Designation"). */
  coversLine: boolean
  /** Leftover text on the line when the designation is removed (e.g. a person's name). */
  remainder: string
  /** Match quality score (higher = stronger/longer match). */
  score: number
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Cross-checks a card line against the predefined + custom designation list.
 *
 * Checks longest titles first so "Assistant Manager" always beats "Manager",
 * handles abbreviations ("Asst. Mgr"), and tolerates single-character OCR typos
 * on longer words ("Asistant Manager", "Direct0r").
 */
export function matchDesignationInLine(
  lineText: string,
  designations: readonly string[] = getAllDesignations(),
): DesignationMatch | null {
  const cleanedLine = lineText.trim()
  if (cleanedLine === '') return null
  if (/@/.test(cleanedLine)) return null

  const normalizedLine = normalizeForMatch(cleanedLine)
  if (normalizedLine === '') return null

  const sorted = [...designations].sort((a, b) => {
    const wordsDiff = b.split(/\s+/).length - a.split(/\s+/).length
    return wordsDiff !== 0 ? wordsDiff : b.length - a.length
  })

  let bestCandidate: DesignationMatch | null = null

  // 1. Exact / abbreviation-normalized phrase match (longest first).
  for (const entry of sorted) {
    const normEntry = normalizeForMatch(entry)
    if (normEntry === '') continue

    // Short 2-4 char acronyms (MD, VP, GM, PM, CEO) must match uppercase or as a standalone line/segment.
    const isShortAcronym = /^[A-Z]{2,4}$/.test(entry)
    if (isShortAcronym) {
      const acronymRe = new RegExp(
        `(^|[\\s,|/&-])(${escapeRegExp(entry)})(?=$|[\\s,|/&-])`,
      )
      const hit = acronymRe.exec(cleanedLine)
      if (hit === null) continue

      const remainder = cleanedLine
        .replace(hit[0], hit[1])
        .replace(/^[\s,|/&-]+|[\s,|/&-]+$/g, '')
        .trim()

      const matchObj: DesignationMatch = {
        canonical: entry,
        coversLine: remainder.length <= 3,
        remainder,
        score: entry.length + 10,
      }
      if (matchObj.coversLine) return matchObj
      if (bestCandidate === null || matchObj.score > bestCandidate.score) {
        bestCandidate = matchObj
      }
      continue
    }

    const pattern = new RegExp(
      `(^|\\s)(${escapeRegExp(normEntry)})(?=\\s|$)`,
      'i',
    )
    const match = pattern.exec(normalizedLine)
    if (match === null) continue

    const origWords = cleanedLine.split(/\s+/)
    const normLineWords = normalizedLine.split(' ')
    const targetWords = normEntry.split(' ')
    const startWordIdx = normalizedLine
      .slice(0, match.index + match[1].length)
      .trim()
      .split(/\s+/)
      .filter(Boolean).length

    const remainder =
      origWords.length === normLineWords.length
        ? [
          ...origWords.slice(0, startWordIdx),
          ...origWords.slice(startWordIdx + targetWords.length),
        ]
          .join(' ')
          .replace(/^[\s,|/&-]+|[\s,|/&-]+$/g, '')
          .trim()
        : normalizedLine
          .replace(pattern, '$1')
          .replace(/\s+/g, ' ')
          .trim()

    const matchObj: DesignationMatch = {
      canonical: entry,
      coversLine: remainder.length <= 3,
      remainder,
      score: normEntry.length + targetWords.length * 10,
    }
    if (matchObj.coversLine) return matchObj
    if (bestCandidate === null || matchObj.score > bestCandidate.score) {
      bestCandidate = matchObj
    }
  }

  // 2. Mild OCR-typo tolerance on multi-char words (>= 5 chars).
  // Still runs if Phase 1 only partially matched (e.g. "Manager" inside "Asistant Manager")
  // so a longer multi-word fuzzy match ("Assistant Manager") can beat a partial match!
  const lineWords = normalizedLine.split(' ')
  for (const entry of sorted) {
    if (entry.length < 6 || /^[A-Z]{2,4}$/.test(entry)) continue
    const targetWords = normalizeForMatch(entry).split(' ')
    if (targetWords.length > lineWords.length) continue

    for (let start = 0; start <= lineWords.length - targetWords.length; start += 1) {
      let allClose = true
      for (let k = 0; k < targetWords.length; k += 1) {
        const tw = targetWords[k]
        const lw = lineWords[start + k]
        if (tw.length < 5) {
          if (tw !== lw) {
            allClose = false
            break
          }
        } else if (!editDistanceAtMostOne(tw, lw)) {
          allClose = false
          break
        }
      }

      if (allClose) {
        const remainder = [
          ...lineWords.slice(0, start),
          ...lineWords.slice(start + targetWords.length),
        ]
          .join(' ')
          .trim()

        const matchObj: DesignationMatch = {
          canonical: entry,
          coversLine: remainder.length <= 3,
          remainder,
          score: entry.length + targetWords.length * 9,
        }
        if (bestCandidate === null || matchObj.score > bestCandidate.score) {
          bestCandidate = matchObj
        }
        break
      }
    }
  }

  return bestCandidate
}
