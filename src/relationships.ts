export type ParsedRelationships = {
  followers: string[]
  following: string[]
  sourceFiles: string[]
  truncated?: boolean
  limitedByInstagram?: boolean
  userId?: string
  officialExportImport?: true
}

const reservedInstagramPaths = new Set([
  'about', 'accounts', 'developer', 'direct', 'explore', 'p', 'reel', 'reels', 'stories',
])

export function normalizeHandle(value: string): string | null {
  let candidate = value.trim()
  if (!candidate) return null

  const looksLikeUrl = /^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i.test(candidate)
  if (looksLikeUrl) {
    try {
      const url = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`)
      if (url.hostname && !url.hostname.toLowerCase().endsWith('instagram.com')) return null
      const segments = url.pathname.split('/').filter(Boolean)
      const first = segments[0]?.toLowerCase()
      candidate = first === '_u' && segments[1] ? segments[1] : first ?? ''
    } catch {
      return null
    }
  }

  candidate = candidate.replace(/^@+/, '').replace(/\/+$/, '').toLowerCase()
  if (!/^[a-z0-9._]{1,30}$/.test(candidate)) return null
  if (reservedInstagramPaths.has(candidate)) return null
  return candidate
}

export function normalizeRelationshipList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.flatMap((item) => {
    if (typeof item !== 'string') return []
    const handle = normalizeHandle(item)
    return handle ? [handle] : []
  }))].sort((a, b) => a.localeCompare(b))
}
