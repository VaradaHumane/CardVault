/**
 * Predefined & custom honorific prefixes and academic/professional credentials.
 *
 * Cross-checks scanned business cards for prefixes ("Dr.", "Prof.", "CA",
 * "Adv.") and post-nominal qualifications ("PhD", "MSc", "Doctorate", "MBA",
 * "MBBS", "MD")—including normalized dot/space variants ("M.Sc." -> "MSc")
 * and standalone qualification lines printed beneath a person's name.
 */

const CUSTOM_PREFIXES_KEY = 'cardvault-custom-prefixes'
const CUSTOM_CREDENTIALS_KEY = 'cardvault-custom-credentials'

export const PREDEFINED_PREFIXES: readonly string[] = [
  'Dr.',
  'Prof.',
  'CA',
  'CS',
  'CMA',
  'Adv.',
  'Er.',
  'Ar.',
  'Shri',
  'Smt.',
  'Mr.',
  'Mrs.',
  'Ms.',
  'Mx.',
  'Sir',
  'Justice',
  'Hon.',
  'Brig.',
  'Col.',
  'Lt. Col.',
  'Maj.',
  'Capt.',
] as const

export const PREDEFINED_CREDENTIALS: readonly string[] = [
  // Doctoral & Research
  'PhD',
  'Doctorate',
  'D.Phil.',
  'D.Sc.',
  'Ed.D.',
  'Psy.D.',
  'LL.D.',

  // Masters / Postgrad
  'MSc',
  'MS',
  'MBA',
  'MTech',
  'ME',
  'MA',
  'MCom',
  'MCA',
  'M.Phil.',
  'LLM',
  'MD',
  'MDS',
  'DM',
  'MCh',
  'MPT',
  'M.Arch.',

  // Bachelors / Medical
  'BSc',
  'BTech',
  'BE',
  'BA',
  'BCom',
  'BBA',
  'BCA',
  'LLB',
  'MBBS',
  'BDS',
  'BAMS',
  'BHMS',
  'BPT',
  'B.Arch.',

  // Chartered / Fellowships / Certifications
  'FCA',
  'ACA',
  'FCS',
  'ACS',
  'FCMA',
  'CPA',
  'CFA',
  'PMP',
  'FRCS',
  'MRCP',
  'FACS',
  'FACC',
  'Esq.',
] as const

function readStorageList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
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

function saveStorageList(key: string, list: string[]): string[] {
  const deduped: string[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    const cleaned = raw.trim()
    if (cleaned === '') continue
    const k = cleaned.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    deduped.push(cleaned)
  }

  try {
    localStorage.setItem(key, JSON.stringify(deduped))
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return deduped
}

export function getCustomPrefixes(): string[] {
  return readStorageList(CUSTOM_PREFIXES_KEY)
}

export function saveCustomPrefixes(list: string[]): string[] {
  return saveStorageList(CUSTOM_PREFIXES_KEY, list)
}

export function getCustomCredentials(): string[] {
  return readStorageList(CUSTOM_CREDENTIALS_KEY)
}

export function saveCustomCredentials(list: string[]): string[] {
  return saveStorageList(CUSTOM_CREDENTIALS_KEY, list)
}

function mergeUnique(custom: readonly string[], predefined: readonly string[]): string[] {
  const seen = new Set<string>()
  const merged: string[] = []
  for (const item of [...custom, ...predefined]) {
    const key = item.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      merged.push(item)
    }
  }
  return merged
}

export function getAllPrefixes(): string[] {
  return mergeUnique(getCustomPrefixes(), PREDEFINED_PREFIXES)
}

export function getAllCredentials(): string[] {
  return mergeUnique(getCustomCredentials(), PREDEFINED_CREDENTIALS)
}

function normalizeCompact(value: string): string {
  return value.toLowerCase().replace(/[.\s]/g, '').replace(/[^a-z0-9]/g, '')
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

export function matchPrefixToken(
  token: string,
  prefixes: readonly string[] = getAllPrefixes(),
): string | null {
  const norm = normalizeCompact(token)
  if (norm === '') return null

  for (const entry of prefixes) {
    const entryNorm = normalizeCompact(entry)
    if (entryNorm === norm) return entry
  }

  // Handle common OCR / long aliases
  if (norm === 'doctor') return 'Dr.'
  if (norm === 'professor') return 'Prof.'
  if (norm === 'advocate') return 'Adv.'
  if (norm === 'engineer') return 'Er.'
  if (norm === 'architect') return 'Ar.'

  return null
}

export function matchCredentialToken(
  token: string,
  credentials: readonly string[] = getAllCredentials(),
): string | null {
  const norm = normalizeCompact(token)
  if (norm.length < 2) return null

  for (const entry of credentials) {
    if (normalizeCompact(entry) === norm) return entry
  }

  // Mild 1-char OCR typo tolerance on longer degree names (e.g. "Doctorat" / "Doctarate")
  if (norm.length >= 6) {
    for (const entry of credentials) {
      const entryNorm = normalizeCompact(entry)
      if (entryNorm.length >= 6 && editDistanceAtMostOne(norm, entryNorm)) {
        return entry
      }
    }
  }

  return null
}

export interface TitleExtraction {
  prefixes: string[]
  credentials: string[]
  cleanName: string
}

/**
 * Extracts leading honorific prefixes and trailing/comma-separated degrees
 * from a name line (e.g. "Dr. Prof. Ananya Verma, PhD, M.Sc." ->
 * prefix: "Dr. Prof.", cleanName: "Ananya Verma", credentials: ["PhD", "MSc"]).
 */
export function extractTitlesFromLine(
  lineText: string,
  prefixes: readonly string[] = getAllPrefixes(),
  credentials: readonly string[] = getAllCredentials(),
): TitleExtraction {
  const trimmed = lineText.trim()
  if (trimmed === '') {
    return { prefixes: [], credentials: [], cleanName: '' }
  }

  // Split out parenthesized credential suffixes like "Ananya Verma (Ph.D, MSc)"
  let working = trimmed
  const foundCredentials: string[] = []

  working = working.replace(/\(([^)]+)\)/g, (full, inner: string) => {
    const innerParts = inner
      .split(/[,/;&]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    const matched = innerParts
      .map((part) => matchCredentialToken(part, credentials))
      .filter((m): m is string => m !== null)

    if (matched.length > 0 && matched.length === innerParts.length) {
      foundCredentials.push(...matched)
      return ' '
    }
    return full
  })

  // Split comma-separated segments: "Dr. Ananya Verma, Ph.D., M.Sc."
  const commaParts = working
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)

  while (commaParts.length > 1) {
    const tail = commaParts[commaParts.length - 1]
    const tailTokens = tail.split(/\s+/).filter(Boolean)
    const tailMatches = tailTokens
      .map((t) => matchCredentialToken(t, credentials))
      .filter((m): m is string => m !== null)

    if (tailMatches.length > 0 && tailMatches.length === tailTokens.length) {
      foundCredentials.unshift(...tailMatches)
      commaParts.pop()
    } else {
      break
    }
  }

  const remainingWords = commaParts
    .join(', ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)

  // Peel leading prefixes (supports multi-word like "Lt. Col." first, then single tokens).
  const foundPrefixes: string[] = []
  while (remainingWords.length >= 2) {
    if (remainingWords.length >= 3) {
      const twoWord = `${remainingWords[0]} ${remainingWords[1]}`
      const twoHit = matchPrefixToken(twoWord, prefixes)
      if (twoHit !== null) {
        foundPrefixes.push(twoHit)
        remainingWords.splice(0, 2)
        continue
      }
    }

    const oneHit = matchPrefixToken(remainingWords[0], prefixes)
    if (oneHit !== null) {
      foundPrefixes.push(oneHit)
      remainingWords.shift()
      continue
    }

    break
  }

  // Peel trailing credentials even without a comma (e.g. "Ananya Verma PhD MSc").
  const trailingCreds: string[] = []
  while (remainingWords.length >= 2) {
    const last = remainingWords[remainingWords.length - 1]
    const credHit = matchCredentialToken(last, credentials)
    if (credHit !== null) {
      trailingCreds.unshift(credHit)
      remainingWords.pop()
    } else {
      break
    }
  }

  const allCreds = [...new Set([...trailingCreds, ...foundCredentials])]

  return {
    prefixes: [...new Set(foundPrefixes)],
    credentials: allCreds,
    cleanName: remainingWords.join(' ').replace(/[,\s]+$/, '').trim(),
  }
}

/**
 * Checks if an entire standalone line represents qualifications/degrees
 * (e.g. "MBBS, MD (Medicine)" or "Ph.D., M.Sc."), so Indian doctor/academic
 * cards store them under `credentials` instead of `company` or `notes`.
 */
export function matchStandaloneCredentialsLine(
  lineText: string,
  credentials: readonly string[] = getAllCredentials(),
): string[] | null {
  const cleaned = lineText.trim()
  if (cleaned === '' || /@/.test(cleaned) || /\d{4,}/.test(cleaned)) return null

  // Strip optional parenthesized specialization e.g. "MBBS, MD (Cardiology)"
  const withoutParens = cleaned.replace(/\([^)]*\)/g, ' ')
  const rawTokens = withoutParens
    .split(/[\s,/;&|]+/)
    .map((t) => t.trim())
    .filter(Boolean)

  if (rawTokens.length === 0 || rawTokens.length > 6) return null

  const matched: string[] = []
  for (const tok of rawTokens) {
    const hit = matchCredentialToken(tok, credentials)
    if (hit === null) return null
    matched.push(hit)
  }

  return [...new Set(matched)]
}
