export function relationFor(lists, handle) {
  if (!lists) return null
  const followers = Array.isArray(lists.followers) ? lists.followers : []
  const following = Array.isArray(lists.following) ? lists.following : []
  const isFollower = followers.includes(handle)
  const isFollowing = following.includes(handle)
  if (isFollower && isFollowing) return 'mutual'
  if (isFollower) return 'follower'
  if (isFollowing) return 'following'
  return null
}

export function computeRadarPresence(watched, accounts) {
  const normalized = watched.map((handle) => String(handle).toLowerCase())
  const presence = new Map(normalized.map((handle) => [handle, []]))
  for (const account of accounts) {
    for (const handle of normalized) {
      const relation = relationFor(account.lists, handle)
      if (relation) presence.get(handle).push({ account: account.handle, relation })
    }
  }
  for (const entries of presence.values()) entries.sort((a, b) => a.account.localeCompare(b.account))
  return presence
}

export function diffRadarState(previous, current) {
  const previousMap = new Map((Array.isArray(previous) ? previous : []).map((entry) => [entry.account, entry.relation]))
  const currentMap = new Map((Array.isArray(current) ? current : []).map((entry) => [entry.account, entry.relation]))
  const changes = []
  for (const [account, relation] of currentMap) {
    if (!previousMap.has(account)) {
      changes.push({ account, type: 'appeared', from: null, to: relation })
    } else if (previousMap.get(account) !== relation) {
      changes.push({ account, type: 'relation-changed', from: previousMap.get(account), to: relation })
    }
  }
  for (const [account, relation] of previousMap) {
    if (!currentMap.has(account)) changes.push({ account, type: 'disappeared', from: relation, to: null })
  }
  return changes
}

export function relationLabel(relation) {
  if (relation === 'mutual') return 'mútuo'
  if (relation === 'follower') return 'seguidor'
  if (relation === 'following') return 'seguindo'
  return 'nenhuma'
}

export function formatRadarChange(change) {
  if (change.type === 'appeared') return `@${change.account} · ${relationLabel(change.to)}`
  if (change.type === 'disappeared') return `@${change.account} · sumiu (${relationLabel(change.from)})`
  return `@${change.account} · ${relationLabel(change.from)} → ${relationLabel(change.to)}`
}

export function radarPayload({ changes = [], at = Date.now() } = {}) {
  const lines = ['## Radar de handles']
  if (changes.length === 0) lines.push('- Nenhuma mudança.')
  for (const change of changes) {
    lines.push(`- @${change.handle}: ${formatRadarChange(change)}`)
  }
  return {
    event: 'radar.changed',
    sentAt: new Date(at).toISOString(),
    at,
    changes,
    text: lines.join('\n'),
  }
}
