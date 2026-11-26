export const DEFAULT_LIMIT = 5000
export const MAX_LIMIT = 50000
export const PAGE_SIZE = 50

export class ScanError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ScanError'
    this.code = code
  }
}

export function normalizeUsername(value) {
  if (typeof value !== 'string') return null
  let candidate = value.trim()
  if (!candidate) return null

  if (/^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i.test(candidate)) {
    try {
      const url = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`)
      const segments = url.pathname.split('/').filter(Boolean)
      const first = segments[0]?.toLowerCase()
      const segment = first === '_u' && segments[1] ? segments[1] : first ?? ''
      if (!segment) return null
      candidate = segment
    } catch {
      return null
    }
  }

  candidate = candidate.replace(/^@+/, '').replace(/\/+$/, '').toLowerCase()
  if (!/^[a-z0-9._]{1,30}$/.test(candidate)) return null
  if (['about', 'accounts', 'developer', 'direct', 'explore', 'p', 'reel', 'reels', 'stories'].includes(candidate)) return null
  return candidate
}

export function normalizeLimit(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(parsed)))
}

export function extractProfileUser(payload, targetUsername) {
  const wanted = String(targetUsername ?? '').toLowerCase()
  const queue = [payload]
  const seen = new Set()
  let depth = 0

  while (queue.length > 0 && depth < 5000) {
    const node = queue.shift()
    depth += 1
    if (!node || typeof node !== 'object' || seen.has(node)) continue
    seen.add(node)

    const pk = node.pk ?? node.id
    const username = typeof node.username === 'string' ? node.username : null
    if (pk !== undefined && pk !== null && username && (!wanted || username.toLowerCase() === wanted)) {
      return {
        id: String(pk),
        username,
        isPrivate: Boolean(node.is_private),
        followerCount: node.edge_followed_by?.count ?? node.follower_count ?? node.followers_count ?? null,
        followingCount: node.edge_follow?.count ?? node.following_count ?? null,
      }
    }

    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') queue.push(value)
    }
  }

  return null
}

export function parseConnectionsPage(payload) {
  const users = Array.isArray(payload?.users) ? payload.users : []
  const usernames = []
  const seen = new Set()

  for (const user of users) {
    const raw = typeof user?.username === 'string' ? user.username.trim().toLowerCase() : ''
    if (!/^[a-z0-9._]{1,30}$/.test(raw) || seen.has(raw)) continue
    seen.add(raw)
    usernames.push(raw)
  }

  return {
    usernames,
    nextMaxId: payload?.next_max_id !== undefined && payload?.next_max_id !== null ? String(payload.next_max_id) : null,
    hasMore: Boolean(payload?.has_more),
    limitedByInstagram: Boolean(payload?.should_limit_list_of_followers || payload?.should_limit_list_of_followings),
    status: payload?.status ?? null,
    message: typeof payload?.message === 'string' ? payload.message : '',
  }
}

export async function collectConnections({ fetchPage, limit, onProgress, sleep, maxPages = 1200 }) {
  const handles = new Set()
  let maxId = null
  let previousMaxId = null
  let page = 0
  let truncated = false
  let limitedByInstagram = false

  while (page < maxPages) {
    const payload = await fetchPage(maxId)
    const parsed = parseConnectionsPage(payload)
    page += 1
    limitedByInstagram ||= parsed.limitedByInstagram

    const remaining = Math.max(0, limit - handles.size)
    const accepted = parsed.usernames.slice(0, remaining)
    for (const username of accepted) handles.add(username)

    onProgress?.({ loaded: handles.size, page })

    if (handles.size >= limit) {
      truncated = parsed.usernames.length > accepted.length || parsed.hasMore
      break
    }

    if (!parsed.hasMore || !parsed.nextMaxId || parsed.usernames.length === 0) break
    if (parsed.nextMaxId === maxId || parsed.nextMaxId === previousMaxId) break

    previousMaxId = maxId
    maxId = parsed.nextMaxId
    await sleep()
  }

  if (page >= maxPages) truncated = true

  return {
    usernames: [...handles].sort((a, b) => a.localeCompare(b)),
    truncated,
    limitedByInstagram,
    pages: page,
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
