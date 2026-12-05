export type ThemeMode = 'system' | 'light' | 'dark'

const THEME_KEY = 'cardvault-theme'
const LIGHT_THEME_COLOR = '#2f6f4e'
const DARK_THEME_COLOR = '#1b241e'

export function getSavedTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_KEY)
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
    return 'system'
  } catch {
    return 'system'
  }
}

export function applyTheme(mode: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, mode)
  } catch {
    // Ignore storage restrictions.
  }

  if (typeof document === 'undefined') return

  const root = document.documentElement
  if (mode === 'system') {
    root.removeAttribute('data-theme')
  } else {
    root.setAttribute('data-theme', mode)
  }

  const prefersDark =
    mode === 'dark' ||
    (mode === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches)

  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta !== null) {
    meta.setAttribute('content', prefersDark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR)
  }
}
