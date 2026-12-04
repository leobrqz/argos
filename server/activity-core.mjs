export const ACTIVITY_TYPES = [
  'new-follower',
  'lost-follower',
  'new-following',
  'stopped-following',
  'became-mutual',
  'lost-mutual',
]

function toSet(value) {
  return new Set(Array.isArray(value) ? value : [])
}

function eventId(account, handle, type, at) {
  return `${account}:${type}:${handle}:${at}`
}

function snapshotLists(lists, key) {
  const value = lists instanceof Map ? lists.get(key) : lists?.[key]
  return value && Array.isArray(value.followers) && Array.isArray(value.following) ? value : null
}

export function buildActivityFeed({ accounts = [], snapshots = [], lists = {}, since = 0, account = '', type = '', limit = 500 }) {
  const accountSet = new Set(accounts.map((item) => typeof item === 'string' ? item : item.handle).filter(Boolean))
  const byAccount = new Map()

  for (const snapshot of snapshots) {
    if (!snapshot || typeof snapshot.accountHandle !== 'string') continue
    if (accountSet.size > 0 && !accountSet.has(snapshot.accountHandle)) continue
    if (snapshot.truncated || snapshot.limitedByInstagram) continue
    if (!snapshotLists(lists, snapshot.snapshotKey)) continue
    if (!byAccount.has(snapshot.accountHandle)) byAccount.set(snapshot.accountHandle, [])
    byAccount.get(snapshot.accountHandle).push(snapshot)
  }

  const events = []
  const seen = new Set()

  const push = (targetAccount, handle, eventType, at, previousSnapshotKey, snapshotKey) => {
    if (since && at < since) return
    const id = eventId(targetAccount, handle, eventType, at)
    if (seen.has(id)) return
    seen.add(id)
    events.push({ id, type: eventType, account: targetAccount, handle, at, previousSnapshotKey, snapshotKey })
  }

  for (const [targetAccount, accountSnapshots] of byAccount) {
    accountSnapshots.sort((a, b) => a.capturedAt - b.capturedAt)
    for (let index = 1; index < accountSnapshots.length; index += 1) {
      const previousSnapshot = accountSnapshots[index - 1]
      const snapshot = accountSnapshots[index]
      if (snapshot.capturedAt <= previousSnapshot.capturedAt) continue
      const previous = snapshotLists(lists, previousSnapshot.snapshotKey)
      const current = snapshotLists(lists, snapshot.snapshotKey)
      if (!previous || !current) continue

      const previousFollowers = toSet(previous.followers)
      const previousFollowing = toSet(previous.following)
      const currentFollowers = toSet(current.followers)
      const currentFollowing = toSet(current.following)
      const handles = new Set([
        ...previousFollowers, ...previousFollowing,
        ...currentFollowers, ...currentFollowing,
      ])

      for (const handle of handles) {
        const wasFollower = previousFollowers.has(handle)
        const wasFollowing = previousFollowing.has(handle)
        const isFollower = currentFollowers.has(handle)
        const isFollowing = currentFollowing.has(handle)
        const wasMutual = wasFollower && wasFollowing
        const isMutual = isFollower && isFollowing
        const at = snapshot.capturedAt

        if (!wasMutual && isMutual) {
          push(targetAccount, handle, 'became-mutual', at, previousSnapshot.snapshotKey, snapshot.snapshotKey)
          continue
        }
        if (wasMutual && !isMutual) {
          push(targetAccount, handle, 'lost-mutual', at, previousSnapshot.snapshotKey, snapshot.snapshotKey)
          continue
        }
        if (!wasFollower && isFollower) push(targetAccount, handle, 'new-follower', at, previousSnapshot.snapshotKey, snapshot.snapshotKey)
        if (wasFollower && !isFollower) push(targetAccount, handle, 'lost-follower', at, previousSnapshot.snapshotKey, snapshot.snapshotKey)
        if (!wasFollowing && isFollowing) push(targetAccount, handle, 'new-following', at, previousSnapshot.snapshotKey, snapshot.snapshotKey)
        if (wasFollowing && !isFollowing) push(targetAccount, handle, 'stopped-following', at, previousSnapshot.snapshotKey, snapshot.snapshotKey)
      }
    }
  }

  const baseEvents = events
    .filter((event) => (!account || event.account === account) && (!since || event.at >= since))
    .sort((a, b) => b.at - a.at || a.account.localeCompare(b.account) || a.handle.localeCompare(b.handle))

  const stats = Object.fromEntries(ACTIVITY_TYPES.map((activityType) => [activityType, 0]))
  for (const event of baseEvents) stats[event.type] = (stats[event.type] ?? 0) + 1

  const filtered = type ? baseEvents.filter((event) => event.type === type) : baseEvents

  return {
    events: filtered.slice(0, Math.max(1, limit)),
    total: filtered.length,
    stats,
    generatedAt: Date.now(),
  }
}
