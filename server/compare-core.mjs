const AUDIENCE_LIMIT = 500

function toSet(value) {
  return new Set(Array.isArray(value) ? value : [])
}

function intersect(sets) {
  if (sets.length === 0) return new Set()
  const [first, ...rest] = sets
  return new Set([...first].filter((item) => rest.every((set) => set.has(item))))
}

function union(sets) {
  const result = new Set()
  for (const set of sets) for (const item of set) result.add(item)
  return result
}

function percent(part, total) {
  return total === 0 ? 0 : Math.round((part / total) * 1000) / 10
}

function audienceMap(profiles, key, minimum = 2) {
  const found = new Map()
  for (const profile of profiles) {
    const values = key === 'mutuals' ? profile.mutualSet : key === 'followers' ? profile.followerSet : profile.followingSet
    for (const handle of values) {
      if (!found.has(handle)) found.set(handle, [])
      found.get(handle).push(profile.handle)
    }
  }
  const entries = [...found.entries()]
    .filter(([, handles]) => handles.length >= minimum)
    .map(([handle, handles]) => ({ handle, profiles: handles.sort() }))
    .sort((a, b) => b.profiles.length - a.profiles.length || a.handle.localeCompare(b.handle))
  return {
    entries: entries.slice(0, AUDIENCE_LIMIT),
    total: entries.length,
    truncated: entries.length > AUDIENCE_LIMIT,
  }
}

export function buildComparison({ handles, profiles }) {
  if (!Array.isArray(handles) || handles.length < 2) throw new Error('Escolha pelo menos dois perfis para comparar.')

  const normalized = [...new Set(handles.map((handle) => String(handle).toLowerCase()))]
  const byHandle = new Map(profiles.map((profile) => [profile.handle, profile]))

  const prepared = normalized.map((handle) => {
    const profile = byHandle.get(handle)
    const lists = profile?.lists ?? { followers: [], following: [] }
    const followerSet = toSet(lists.followers)
    const followingSet = toSet(lists.following)
    const mutualSet = new Set([...followerSet].filter((item) => followingSet.has(item)))
    const fans = new Set([...followerSet].filter((item) => !followingSet.has(item)))
    const notFollowingBack = new Set([...followingSet].filter((item) => !followerSet.has(item)))
    return {
      handle,
      snapshot: profile?.snapshot ?? null,
      lists,
      followerSet,
      followingSet,
      mutualSet,
      fans,
      notFollowingBack,
    }
  })

  const summaries = prepared.map((profile) => ({
    handle: profile.handle,
    capturedAt: profile.snapshot?.capturedAt ?? null,
    followers: profile.followerSet.size,
    following: profile.followingSet.size,
    mutuals: profile.mutualSet.size,
    fans: profile.fans.size,
    notFollowingBack: profile.notFollowingBack.size,
    truncated: Boolean(profile.snapshot?.truncated || profile.snapshot?.limitedByInstagram),
    hasData: Boolean(profile.snapshot),
  }))

  const pairs = []
  for (let left = 0; left < prepared.length; left += 1) {
    for (let right = left + 1; right < prepared.length; right += 1) {
      const a = prepared[left]
      const b = prepared[right]
      const sharedFollowers = intersect([a.followerSet, b.followerSet])
      const sharedFollowing = intersect([a.followingSet, b.followingSet])
      const sharedMutuals = intersect([a.mutualSet, b.mutualSet])
      const unionFollowers = union([a.followerSet, b.followerSet])
      const unionFollowing = union([a.followingSet, b.followingSet])
      const unionMutuals = union([a.mutualSet, b.mutualSet])
      pairs.push({
        a: a.handle,
        b: b.handle,
        sharedFollowers: sharedFollowers.size,
        sharedFollowing: sharedFollowing.size,
        sharedMutuals: sharedMutuals.size,
        unionFollowers: unionFollowers.size,
        unionFollowing: unionFollowing.size,
        overlapFollowers: percent(sharedFollowers.size, unionFollowers.size),
        overlapFollowing: percent(sharedFollowing.size, unionFollowing.size),
        overlapMutuals: percent(sharedMutuals.size, unionMutuals.size),
      })
    }
  }

  const allSharedFollowers = intersect(prepared.map((profile) => profile.followerSet))
  const allSharedFollowing = intersect(prepared.map((profile) => profile.followingSet))
  const allSharedMutuals = intersect(prepared.map((profile) => profile.mutualSet))

  const unique = { followers: {}, following: {} }
  for (const profile of prepared) {
    const othersFollowers = union(prepared.filter((item) => item.handle !== profile.handle).map((item) => item.followerSet))
    const othersFollowing = union(prepared.filter((item) => item.handle !== profile.handle).map((item) => item.followingSet))
    unique.followers[profile.handle] = [...profile.followerSet].filter((item) => !othersFollowers.has(item)).sort()
    unique.following[profile.handle] = [...profile.followingSet].filter((item) => !othersFollowing.has(item)).sort()
  }

  return {
    handles: normalized,
    profiles: summaries,
    pairs,
    sharedAll: {
      followers: [...allSharedFollowers].sort(),
      following: [...allSharedFollowing].sort(),
      mutuals: [...allSharedMutuals].sort(),
    },
    shared: {
      followers: audienceMap(prepared, 'followers'),
      following: audienceMap(prepared, 'following'),
      mutuals: audienceMap(prepared, 'mutuals'),
    },
    unique,
    generatedAt: Date.now(),
  }
}
